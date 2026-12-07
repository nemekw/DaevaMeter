package main

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"math"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	msgHello   = 0
	msgSegment = 1
	msgLog     = 2
	msgStatus  = 3
	msgWindow  = 4
	msgFocus   = 5
	msgClick   = 6
	msgCursor  = 7
	msgFps     = 8

	cmdWatchClicks = 10
	cmdWatchCursor = 11
	cmdWatchFps    = 12
	cmdPreferPid   = 13
)

var preferPid atomic.Uint32

const gameIdleAfterMs = 20000

var gameGoneSince atomic.Int64

func gameIdle(now int64) bool {
	s := gameGoneSince.Load()
	return s > 0 && now-s >= gameIdleAfterMs
}

type output struct {
	ch      chan []byte
	queued  atomic.Int64
	dropped atomic.Int64
	sent    atomic.Int64
}

const maxQueued = 64 << 20

func newOutput(w io.Writer) *output {
	o := &output{ch: make(chan []byte, 65536)}
	go func() {
		bw := bufio.NewWriterSize(w, 256*1024)
		for msg := range o.ch {
			o.queued.Add(-int64(len(msg)))
			if _, err := bw.Write(msg); err != nil {
				exit(0)
			}
			if len(o.ch) == 0 {
				if err := bw.Flush(); err != nil {
					exit(0)
				}
			}
		}
	}()
	return o
}

func exit(code int) {
	stopFps()
	os.Exit(code)
}

func frame(typ byte, body []byte) []byte {
	b := make([]byte, 5+len(body))
	binary.LittleEndian.PutUint32(b, uint32(1+len(body)))
	b[4] = typ
	copy(b[5:], body)
	return b
}

func (o *output) send(typ byte, body []byte) {
	f := frame(typ, body)
	o.queued.Add(int64(len(f)))
	o.ch <- f
}

func (o *output) sendJSON(typ byte, v any) {
	b, _ := json.Marshal(v)
	o.send(typ, b)
}

func (o *output) log(level, format string, args ...any) {
	o.sendJSON(msgLog, map[string]string{"level": level, "msg": fmt.Sprintf(format, args...)})
}

func (o *output) segment(s *Segment) {
	n := 8 + 2 + 1 + 1 + len(s.Src) + len(s.Dst) + 2 + 2 + 4 + 1 + len(s.Payload)
	b := make([]byte, 5+n)
	binary.LittleEndian.PutUint32(b, uint32(1+n))
	b[4] = msgSegment
	p := 5
	binary.LittleEndian.PutUint64(b[p:], math.Float64bits(s.TsMs))
	p += 8
	binary.LittleEndian.PutUint16(b[p:], s.Dev)
	p += 2
	if s.Loopback {
		b[p] = 1
	}
	p++
	b[p] = s.IPVer
	p++
	p += copy(b[p:], s.Src)
	p += copy(b[p:], s.Dst)
	binary.LittleEndian.PutUint16(b[p:], s.SPort)
	p += 2
	binary.LittleEndian.PutUint16(b[p:], s.DPort)
	p += 2
	binary.LittleEndian.PutUint32(b[p:], s.Seq)
	p += 4
	b[p] = s.Flags
	p++
	copy(b[p:], s.Payload)
	if o.queued.Load()+int64(len(b)) > maxQueued {
		o.dropped.Add(1)
		return
	}
	o.queued.Add(int64(len(b)))
	select {
	case o.ch <- b:
		o.sent.Add(1)
	default:
		o.queued.Add(-int64(len(b)))
		o.dropped.Add(1)
	}
}

type deviceInfo struct {
	Index    int    `json:"index"`
	Name     string `json:"name"`
	Desc     string `json:"desc"`
	Loopback bool   `json:"loopback"`
	Open     bool   `json:"open"`
	Error    string `json:"error,omitempty"`
}

type status struct {
	Mode         string       `json:"mode"`
	Npcap        bool         `json:"npcap"`
	NpcapVersion string       `json:"npcapVersion,omitempty"`
	Admin        bool         `json:"admin"`
	Devices      []deviceInfo `json:"devices"`
	Error        string       `json:"error,omitempty"`
	Version      string       `json:"version"`
}

const version = "1.0.8"

var (
	statusMu  sync.Mutex
	curStatus status
)

func publishStatus(out *output, change func(*status)) {
	statusMu.Lock()
	if change != nil {
		change(&curStatus)
	}
	st := curStatus
	statusMu.Unlock()
	out.sendJSON(msgStatus, st)
}

func main() {
	connect := flag.String("connect", "", "meter address (host:port); stdout when empty")
	token := flag.String("token", "", "session token for the meter")
	mode := flag.String("mode", "auto", "capture back end: auto | npcap | raw")
	list := flag.Bool("list", false, "list capture devices and exit")
	front := flag.Bool("front", false, "bring the game's window to the front if another window covers it, and exit")
	grab := flag.String("grab", "", "x,y,w,h: this part of the screen, as grey pictures on stdout, until stdin closes")
	pid := flag.Uint("pid", 0, "with -front: the process of the game connection the meter follows (two game clients open: its window)")
	flag.Parse()
	if *pid > 0 && *pid <= 0xffffffff {
		preferPid.Store(uint32(*pid))
	}

	if *list {
		listDevices()
		return
	}
	if *front {
		frontGame()
		return
	}
	if *grab != "" {
		os.Exit(grabLoop(*grab))
	}

	var w io.Writer = os.Stdout
	if *connect != "" {
		if _, port, err := net.SplitHostPort(*connect); err == nil {
			if n, err := strconv.Atoi(port); err == nil {
				meterPort = uint16(n)
			}
		}
		conn, err := connectMeter(*connect)
		if err != nil {
			fmt.Fprintln(os.Stderr, "cannot reach meter:", err)
			os.Exit(2)
		}
		if tc, ok := conn.(*net.TCPConn); ok {
			tc.SetNoDelay(true)
		}
		w = conn
	}
	out := newOutput(w)
	fpsCleanStart()
	go fpsWorker(out)
	if r, ok := w.(io.Reader); ok && *connect != "" {
		go func() {
			readCommands(r)
			exit(0)
		}()
	}
	out.send(msgHello, []byte(*token))

	st := startCapture(*mode, out)
	st.Version = version
	st.Admin = isAdmin()
	publishStatus(out, func(s *status) { *s = st })

	go watchGameWindow(out)
	go watchForeground(out)
	go watchClicks(out)
	go watchCursor(out)
	go func() {
		t := time.NewTicker(10 * time.Second)
		var lastDrop int64
		for range t.C {
			if d := out.dropped.Load(); d != lastDrop {
				out.log("warn", "meter fell behind: %d segments dropped so far", d)
				lastDrop = d
			}
		}
	}()
	select {}
}

func isGameTitle(t string) bool {
	n := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(t), " ", ""))
	return strings.HasPrefix(n, "AION2") || strings.Contains(n, "아이온2")
}

func isGameWindow(title, cls, exe string) bool {
	if isGameExe(exe) {
		return true
	}
	return isGameTitle(title) && cls == "UnrealWindow"
}

func isGameExe(exe string) bool {
	n := strings.ToLower(strings.TrimSpace(exe))
	return n == "aion2.exe" || n == "aion2-win64-shipping.exe"
}

var clickWatch atomic.Bool

var cursorWatch atomic.Bool

func readCommands(r io.Reader) {
	br := bufio.NewReader(r)
	hdr := make([]byte, 4)
	for {
		if _, err := io.ReadFull(br, hdr); err != nil {
			return
		}
		n := binary.LittleEndian.Uint32(hdr)
		if n == 0 || n > 1<<16 {
			return
		}
		body := make([]byte, n)
		if _, err := io.ReadFull(br, body); err != nil {
			return
		}
		switch body[0] {
		case cmdWatchClicks:
			clickWatch.Store(len(body) > 1 && body[1] == 1)
		case cmdWatchCursor:
			cursorWatch.Store(len(body) > 1 && body[1] == 1)
		case cmdWatchFps:
			requestFps(len(body) > 1 && body[1] == 1)
		case cmdPreferPid:
			if len(body) >= 5 {
				preferPid.Store(binary.LittleEndian.Uint32(body[1:5]))
			}
		}
	}
}
