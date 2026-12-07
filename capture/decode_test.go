package main

import (
	"bytes"
	"encoding/binary"
	"testing"
	"time"
)

func TestDecodeEthernetTCP(t *testing.T) {
	frame := []byte{
		0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0x08, 0x00,
		0x45, 0, 0, 44, 0, 0, 0x40, 0, 64, 6, 0, 0, 10, 0, 0, 5, 192, 168, 1, 20,
		0x1e, 0x61, 0xc3, 0xcb, 0, 0, 0x10, 0, 0, 0, 0, 0, 0x50, 0x18, 0, 0, 0, 0, 0, 0,
		0x0e, 0x00, 0x36, 1,
		0, 0,
	}
	ip, ok := decodeFrame(dltEN10MB, frame)
	if !ok {
		t.Fatal("frame")
	}
	var s Segment
	if !decodeIP(ip, &s) {
		t.Fatal("ip")
	}
	if s.SPort != 7777 || s.DPort != 50123 || s.Seq != 4096 || len(s.Payload) != 4 || s.Flags != 0x18 {
		t.Fatalf("bad decode %+v", s)
	}
	f := newFlowFilter()
	if !f.allow(&s, 0) {
		t.Fatal("game flow filtered")
	}
	meterPort = 50123
	if f.allow(&s, 0) {
		t.Fatal("own meter connection not filtered")
	}
	meterPort = 0
	s.Payload = []byte{0x16, 0x03, 0x01, 0x02, 0x00}
	if f.allow(&s, 0) || f.allow(&Segment{Src: s.Src, Dst: s.Dst, SPort: s.SPort, DPort: s.DPort, Payload: []byte{1}}, 1) {
		t.Fatal("tls flow not filtered")
	}
}

func TestIsGameTitle(t *testing.T) {
	for _, c := range []struct {
		title string
		want  bool
	}{
		{"AION2  ", true}, {"AION2 | Healer", true}, {"Aion 2", true}, {"  aion2", true}, {"아이온2", true},
		{"AION2 Classes - Google Chrome", true}, {"Discord", false}, {"", false}, {"Aion", false},
	} {
		if got := isGameTitle(c.title); got != c.want {
			t.Errorf("isGameTitle(%q) = %v, want %v", c.title, got, c.want)
		}
	}
}

func TestIsGameWindow(t *testing.T) {
	for _, c := range []struct {
		title, cls, exe string
		want            bool
	}{
		{"AION2 | Healer", "UnrealWindow", "AION2.exe", true},
		{"AION2 | Healer", "UnrealWindow", "", true},
		{"", "", "aion2.exe", true},
		{"AION2-Game-Data", "CabinetWClass", "explorer.exe", false},
		{"AION2 notes.txt - Notepad", "Notepad", "notepad.exe", false},
		{"AION2", "#32770", "WerFault.exe", false},
		{"AION2", "#32770", "", false},
		{"Discord", "UnrealWindow", "", false},
		{"AION2 DPS Meter", "Chrome_WidgetWin_1", "AION2DpsMeter.exe", false},
		{"Fight history", "WindowsForms10", "aion2dpsmeter.exe", false},
		{"", "UnrealWindow", "AION2-Win64-Shipping.exe", true},
	} {
		if got := isGameWindow(c.title, c.cls, c.exe); got != c.want {
			t.Errorf("isGameWindow(%q, %q, %q) = %v, want %v", c.title, c.cls, c.exe, got, c.want)
		}
	}
}

func TestReadCommands(t *testing.T) {
	frame := func(b ...byte) []byte {
		h := make([]byte, 4)
		binary.LittleEndian.PutUint32(h, uint32(len(b)))
		return append(h, b...)
	}
	var in []byte
	in = append(in, frame(cmdWatchClicks, 1)...)
	readCommands(bytes.NewReader(in))
	if !clickWatch.Load() {
		t.Fatal("watch should be on")
	}
	readCommands(bytes.NewReader(frame(cmdWatchClicks, 0)))
	if clickWatch.Load() {
		t.Fatal("watch should be off")
	}
	readCommands(bytes.NewReader([]byte{1, 2}))
}

func TestPPPoEFrame(t *testing.T) {
	ip := []byte{0x45, 0, 0, 40, 0, 0, 0, 0, 64, 6, 0, 0, 10, 0, 0, 1, 10, 0, 0, 2}
	eth := make([]byte, 12)
	frame := append(append(eth, 0x88, 0x64), 0x11, 0x00, 0x12, 0x34, 0x00, 0x2a, 0x00, 0x21)
	frame = append(frame, ip...)
	got, ok := decodeFrame(dltEN10MB, frame)
	if !ok || len(got) != len(ip) || got[0] != 0x45 {
		t.Fatalf("PPPoE IPv4 not decoded: ok=%v len=%d", ok, len(got))
	}
	frame[21] = 0x57
	if _, ok := decodeFrame(dltEN10MB, frame); !ok {
		t.Fatal("PPPoE IPv6 not decoded")
	}
	frame[21] = 0x23
	if _, ok := decodeFrame(dltEN10MB, frame); ok {
		t.Fatal("non-IP PPP protocol accepted")
	}
}

func TestBusyFlowNotDroppedByTLSLookalike(t *testing.T) {
	f := newFlowFilter()
	s := &Segment{Src: []byte{1, 2, 3, 4}, Dst: []byte{5, 6, 7, 8}, SPort: 13328, DPort: 50000, Payload: []byte{0x0e, 0x00, 0x36, 0x01}}
	for i := 0; i < 100; i++ {
		if !f.allow(s, 1000) {
			t.Fatal("game segment dropped")
		}
	}
	s.Payload = []byte{0x16, 0x03, 0x01, 0x00, 0x10}
	if !f.allow(s, 1001) {
		t.Fatal("an established flow was dropped because one segment looked like TLS")
	}
	tls := &Segment{Src: []byte{1, 2, 3, 4}, Dst: []byte{9, 9, 9, 9}, SPort: 443, DPort: 50001, Payload: []byte{0x16, 0x03, 0x01, 0x00, 0x10}}
	if f.allow(tls, 1000) {
		t.Fatal("a new TLS flow was forwarded")
	}
}

func TestIPv4FragmentsAreSkipped(t *testing.T) {
	packet := func(flagsOffset uint16) []byte {
		ip := []byte{
			0x45, 0, 0, 44, 0, 0, 0, 0, 64, 6, 0, 0, 10, 0, 0, 5, 192, 168, 1, 20,
			0x1e, 0x61, 0xc3, 0xcb, 0, 0, 0x10, 0, 0, 0, 0, 0, 0x50, 0x18, 0, 0, 0, 0, 0, 0,
			0x0e, 0x00, 0x36, 1,
		}
		binary.BigEndian.PutUint16(ip[6:8], flagsOffset)
		return ip
	}
	var s Segment
	if !decodeIP(packet(0x4000), &s) {
		t.Fatal("unfragmented packet rejected")
	}
	for _, fo := range []uint16{0x2000, 0x0001, 0x2001} {
		if decodeIP(packet(fo), &s) {
			t.Fatalf("fragment %#04x accepted", fo)
		}
	}
}

func TestStreamUploadIsNeverForwarded(t *testing.T) {
	f := newFlowFilter()
	up := &Segment{Src: []byte{192, 168, 1, 142}, Dst: []byte{52, 223, 0, 10}, SPort: 62601, DPort: 1935, Payload: []byte{0x03, 0x00, 0x00, 0x00, 0x00}}
	down := &Segment{Src: up.Dst, Dst: up.Src, SPort: 1935, DPort: 62601, Payload: []byte{0x02, 0x00}}
	for i := 0; i < 3; i++ {
		if f.allow(up, int64(i)) || f.allow(down, int64(i)) {
			t.Fatal("a stream upload was forwarded")
		}
	}
	game := &Segment{Src: []byte{203, 23, 178, 73}, Dst: []byte{192, 168, 1, 142}, SPort: 25966, DPort: 57284, Payload: []byte{0x0e, 0x00, 0x36, 0x01}}
	if !f.allow(game, 10) {
		t.Fatal("the game's connection was dropped")
	}
}

func TestPacketClock(t *testing.T) {
	now := 1.79e12
	var c packetClock
	if ms, said := c.time(now-3, now); said || ms != now-3 {
		t.Fatalf("a close time: got %v %v", ms, said)
	}
	var b packetClock
	for k := 0.0; k < 11; k++ {
		if ms, said := b.time(now-11000+k*1000, now); said || ms != now-11000+k*1000 {
			t.Fatalf("backlog %v: got %v %v", k, ms, said)
		}
	}
	var f packetClock
	old := now - 5*24*3600*1000
	if ms, _ := f.time(old, now); ms != old {
		t.Fatalf("frozen, at first: got %v", ms)
	}
	if ms, said := f.time(old, now+1000); said || ms != old {
		t.Fatalf("frozen, 1 s: got %v %v", ms, said)
	}
	if ms, said := f.time(old, now+2500); !said || ms != now+2500 {
		t.Fatalf("frozen, 2.5 s: got %v %v", ms, said)
	}
	if ms, said := f.time(old+50, now+3000); said || ms != now+3000 {
		t.Fatalf("frozen for good: got %v %v", ms, said)
	}
	var q packetClock
	q.time(now, now)
	if ms, said := q.time(now, now+3000); said || ms != now {
		t.Fatalf("recent: got %v %v", ms, said)
	}
	var x packetClock
	if ms, said := x.time(0, now); !said || ms != now {
		t.Fatalf("none: got %v %v", ms, said)
	}
	if ms, said := x.time(4.2e12, now); !said || ms != now {
		t.Fatalf("after 2096: got %v %v", ms, said)
	}
	var a packetClock
	for k := 0.0; k < 5; k++ {
		if ms, said := a.time(now+60000+k*1000, now+k*1000); said || ms != now+60000+k*1000 {
			t.Fatalf("ahead %v: got %v %v", k, ms, said)
		}
	}
}

func TestPacketClockSteady(t *testing.T) {
	var c packetClock
	t0 := time.Now()
	ms0 := float64(t0.UnixNano()) / 1e6
	if got := c.steady(t0); got != ms0 {
		t.Fatalf("at the start: got %v, want %v", got, ms0)
	}
	if got := c.steady(t0.Add(2500 * time.Millisecond)); got != ms0+2500 {
		t.Fatalf("2.5 s on: got %v, want %v", got, ms0+2500)
	}
}
