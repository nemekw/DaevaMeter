//go:build windows && probe

package main

import (
	"os"
	"sort"
	"sync"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

var probeMu sync.Mutex
var probeByPid = map[uint32]int{}

var probeCb = syscall.NewCallback(func(rec uintptr) uintptr {
	h := (*eventHeaderStart)(unsafe.Pointer(rec))
	if h.ID == dxgiPresentStart && h.ProviderID == dxgiProvider {
		probeMu.Lock()
		probeByPid[h.ProcessID]++
		probeMu.Unlock()
	}
	return 0
})

func TestFpsProbe(t *testing.T) {
	_, w, _ := os.Pipe()
	out := newOutput(w)
	old := fpsCallback
	fpsCallback = probeCb
	defer func() { fpsCallback = old }()
	if err := startFpsLocked(out); err != nil {
		t.Skipf("no session: %s", err.reason)
	}
	time.Sleep(3 * time.Second)
	stopFps()
	probeMu.Lock()
	defer probeMu.Unlock()
	type row struct {
		pid  uint32
		n    int
		name string
	}
	var rows []row
	for p, n := range probeByPid {
		rows = append(rows, row{p, n, processName(p)})
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].n > rows[j].n })
	for _, r := range rows {
		t.Logf("pid %d %s: %d frames in 3 s (%d a second)", r.pid, r.name, r.n, r.n/3)
	}
	if len(rows) == 0 {
		t.Log("no frames from any process (nothing drawing with DXGI now?)")
	}
}

func TestFpsProbeSeconds(t *testing.T) {
	_, w, _ := os.Pipe()
	out := newOutput(w)
	old := fpsCallback
	fpsCallback = probeCb
	if err := startFpsLocked(out); err != nil {
		fpsCallback = old
		t.Skipf("no session: %s", err.reason)
	}
	time.Sleep(2 * time.Second)
	stopFps()
	fpsCallback = old
	probeMu.Lock()
	var top uint32
	best := 0
	for p, n := range probeByPid {
		if n > best {
			top, best = p, n
		}
	}
	probeMu.Unlock()
	if top == 0 {
		t.Skip("nothing drawing with DXGI now")
	}
	gamePid.Store(top)
	defer gamePid.Store(0)
	if err := startFpsLocked(out); err != nil {
		t.Skipf("no session: %s", err.reason)
	}
	time.Sleep(6 * time.Second)
	now := fileTimeNow() / ftSecond
	stopFps()
	for s := now - 6; s <= now-2; s++ {
		t.Logf("pid %d %s, second %d: %d frames", top, processName(top), s-now, fpsTake(s))
	}
}
