package main

import (
	"math"
	"sync/atomic"
	"time"
)

var gamePid atomic.Uint32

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
