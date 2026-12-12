package main

import (
	"encoding/binary"
	"testing"
	"time"
)

func TestPresentChain(t *testing.T) {
	for _, is32 := range []bool{true, false} {
		width, id := 8, uint64(0x11223344fedcba98)
		if is32 {
			width, id = 4, 0xfedcba98
		}
		data := make([]byte, width+8)
		binary.LittleEndian.PutUint64(data, id)
		binary.LittleEndian.PutUint32(data[width+4:], 1)
		for n := 0; n < width+4; n++ {
			if _, ok := presentChain(data[:n], is32); ok {
				t.Errorf("accepted %d bytes for width %d", n, width)
			}
		}
		for _, flags := range []uint32{0, 1, 0x200, 0x201} {
			binary.LittleEndian.PutUint32(data[width:], flags)
			if got, ok := presentChain(data, is32); ok != (flags&1 == 0) || ok && got != id {
				t.Errorf("width %d flags %#x: got %#x, %v", width, flags, got, ok)
			}
		}
	}
}

func TestFpsBusiestChain(t *testing.T) {
	var h fpsHistory
	const a, b = 0x1122334455667788, 0x4455667755667788
	for i := int64(0); i < 193; i++ {
		ts := 10*ftSecond + i*ftSecond/193
		h.note(ts, b)
		h.note(ts+3000, a)
	}
	for i := 0; i < 120; i++ {
		h.note(11*ftSecond, a)
		h.note(12*ftSecond, b)
		if i < 30 {
			h.note(12*ftSecond, a)
		}
	}
	for s, want := range map[int64]int64{9: 0, 10: 193, 11: 120, 12: 120, 13: 0} {
		if n := h.take(s); n != want {
			t.Errorf("second %d got %d, want %d", s, n, want)
		}
	}
	for i := uint64(1); i <= 500; i++ {
		h.note(18*ftSecond, i)
	}
	h.note(18*ftSecond, a)
	h.note(18*ftSecond, a)
	h.note(10*ftSecond, b)
	if h.take(10) != 0 || h.take(18) != 2 {
		t.Fatalf("reused bucket: old %d, new %d", h.take(10), h.take(18))
	}
}

func TestFpsOf(t *testing.T) {
	for _, c := range []struct {
		n    int64
		d    time.Duration
		want int
	}{
		{144, time.Second, 144},
		{60, 1010 * time.Millisecond, 59},
		{0, time.Second, 0},
		{5, 0, 0},
		{-3, time.Second, 0},
		{100000, time.Second, 0},
	} {
		if got := fpsOf(c.n, c.d); got != c.want {
			t.Errorf("fpsOf(%d, %v) = %d, want %d", c.n, c.d, got, c.want)
		}
	}
}

func TestRequestFpsKeepsTheLastWord(t *testing.T) {
	for len(fpsKick) > 0 {
		<-fpsKick
	}
	requestFps(true)
	requestFps(false)
	requestFps(true)
	requestFps(false)
	if len(fpsKick) != 1 {
		t.Fatalf("kicks waiting: %d, want 1", len(fpsKick))
	}
	<-fpsKick
	if fpsWanted.Load() {
		t.Fatal("the last word was off")
	}
}
