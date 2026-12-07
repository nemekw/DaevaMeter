//go:build windows

package main

import (
	"os"
	"strconv"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

func init() {
	setFpsSessionName("DaevaMeter FPS test " + strconv.Itoa(os.Getpid()))
}

func TestFpsTestsNeverUseTheRealSession(t *testing.T) {
	if syscall.UTF16ToString(fpsSessionName) == fpsName() {
		t.Fatal("the tests use the real session's name")
	}
}

func TestFpsRestartLater(t *testing.T) {
	oldWait, oldTimes := fpsRestartWait, fpsRestartTimes
	defer func() { fpsRestartWait, fpsRestartTimes = oldWait, oldTimes; fpsWanted.Store(false) }()
	fpsRestartWait, fpsRestartTimes = 10*time.Millisecond, nil
	fpsWanted.Store(true)
	for len(fpsKick) > 0 {
		<-fpsKick
	}
	for i := 0; i < fpsRestartMost; i++ {
		if !fpsRestartLater() {
			t.Fatalf("restart %d refused", i+1)
		}
	}
	if fpsRestartLater() {
		t.Fatal("more than fpsRestartMost restarts in fpsRestartSpan")
	}
	select {
	case <-fpsKick:
	case <-time.After(2 * time.Second):
		t.Fatal("never asked to start again")
	}
}

func TestTraceStructLayout(t *testing.T) {
	if unsafe.Sizeof(uintptr(0)) != 8 {
		t.Skip("64-bit only")
	}
	check := func(what string, got, want uintptr) {
		if got != want {
			t.Errorf("%s = %d, want %d", what, got, want)
		}
	}
	check("WNODE_HEADER", unsafe.Sizeof(wnodeHeader{}), 48)
	check("EVENT_TRACE_PROPERTIES", unsafe.Sizeof(eventTraceProperties{}), 120)
	check("LoggerThreadId offset", unsafe.Offsetof(eventTraceProperties{}.LoggerThreadID), 104)
	check("the name after the properties", unsafe.Offsetof(tracePropsBuf{}.name), 120)
	check("EVENT_TRACE_LOGFILEW", unsafe.Sizeof(eventTraceLogfile{}), 448)
	check("EventRecordCallback offset", unsafe.Offsetof(eventTraceLogfile{}.EventRecordCallback), 424)
	check("Context offset", unsafe.Offsetof(eventTraceLogfile{}.Context), 440)
	check("ProcessId offset", unsafe.Offsetof(eventHeaderStart{}.ProcessID), 12)
	check("ProviderId offset", unsafe.Offsetof(eventHeaderStart{}.ProviderID), 24)
	check("Id offset", unsafe.Offsetof(eventHeaderStart{}.ID), 40)
	check("UserDataLength offset", eventHeaderSize+unsafe.Offsetof(eventRecordTail{}.UserDataLength), 86)
	check("UserData offset", eventHeaderSize+unsafe.Offsetof(eventRecordTail{}.UserData), 96)
	b := newTraceProps()
	if b.p.Wnode.BufferSize != uint32(unsafe.Sizeof(*b)) || b.p.LoggerNameOffset != 120 || b.p.LogFileMode != eventTraceRealTimeMode {
		t.Errorf("properties: %+v", b.p)
	}
}

func TestFpsStartStopLeavesNothing(t *testing.T) {
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	out := newOutput(w)
	setFpsWatch(true, out)
	started := fpsOn
	setFpsWatch(false, out)
	if fpsOn {
		t.Fatal("still on after off")
	}
	b := newTraceProps()
	q, _, _ := procControlTraceW.Call(0, uintptr(unsafe.Pointer(fpsSessionNameP)), uintptr(unsafe.Pointer(b)), 0)
	if q != 4201 {
		t.Fatalf("a session of ours is left running (query: %d, started: %v)", q, started)
	}
	if !started {
		buf := make([]byte, 4096)
		if n, _ := r.Read(buf); n < 5 || (buf[4] != msgLog && buf[4] != msgFps) {
			t.Fatal("refused, and the meter not told")
		}
	}
}
