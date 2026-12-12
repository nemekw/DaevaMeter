package main

import (
	"encoding/binary"
	"math"
	"sync/atomic"
	"time"
)

var gamePid atomic.Uint32

const ftSecond = 10_000_000
const dxgiPresentTest = 1

func presentChain(data []byte, is32 bool) (uint64, bool) {
	width := 8
	if is32 {
		width = 4
	}
	if len(data) < width+4 || binary.LittleEndian.Uint32(data[width:])&dxgiPresentTest != 0 {
		return 0, false
	}
	if is32 {
		return uint64(binary.LittleEndian.Uint32(data)), true
	}
	return binary.LittleEndian.Uint64(data), true
}

type fpsBucket struct {
	sec, peak int64
	chains    [32]struct {
		id uint64
		n  int64
	}
}

type fpsHistory [8]fpsBucket

func (h *fpsHistory) note(ts int64, chain uint64) {
	if ts <= 0 {
		return
	}
	s := ts / ftSecond
	b := &h[s%int64(len(h))]
	if s < b.sec {
		return
	}
	if s != b.sec {
		*b = fpsBucket{sec: s}
	}
	slot := &b.chains[0]
	for i := range b.chains {
		c := &b.chains[i]
		if c.n == 0 || c.id == chain {
			slot = c
			break
		}
		if c.n < slot.n {
			slot = c
		}
	}
	if slot.id != chain {
		slot.id, slot.n = chain, 0
	}
	slot.n++
	b.peak = max(b.peak, slot.n)
}

func (h *fpsHistory) take(s int64) int64 {
	if s >= 0 && h[s%int64(len(h))].sec == s {
		return h[s%int64(len(h))].peak
	}
	return 0
}

type fpsMsg struct {
	Fps     int    `json:"fps"`
	Running bool   `json:"running"`
	Err     string `json:"err,omitempty"`
}

func fpsOf(n int64, d time.Duration) int {
	if n <= 0 || d <= 0 {
		return 0
	}
	f := float64(n) / d.Seconds()
	if f > 1000 || math.IsNaN(f) {
		return 0
	}
	return int(math.Round(f))
}

var (
	fpsWanted atomic.Bool
	fpsKick   = make(chan struct{}, 1)
)

func requestFps(on bool) {
	fpsWanted.Store(on)
	select {
	case fpsKick <- struct{}{}:
	default:
	}
}

func fpsWorker(out *output) {
	for range fpsKick {
		setFpsWatch(fpsWanted.Load(), out)
	}
}
