//go:build windows

package main

import (
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	advapi32           = syscall.NewLazyDLL("advapi32.dll")
	procStartTraceW    = advapi32.NewProc("StartTraceW")
	procControlTraceW  = advapi32.NewProc("ControlTraceW")
	procEnableTraceEx2 = advapi32.NewProc("EnableTraceEx2")
	procOpenTraceW     = advapi32.NewProc("OpenTraceW")
	procProcessTrace   = advapi32.NewProc("ProcessTrace")
	procCloseTrace     = advapi32.NewProc("CloseTrace")
	fpsSessionName, _  = syscall.UTF16FromString(fpsName())
	fpsSessionNameP    = &fpsSessionName[0]
	dxgiProvider       = syscall.GUID{Data1: 0xCA11C036, Data2: 0x0102, Data3: 0x4A2D, Data4: [8]byte{0xA6, 0xAD, 0xF0, 0x3C, 0xFE, 0xD5, 0xD3, 0xC9}}
	fpsMu              sync.Mutex
	fpsOn              bool
	fpsRefusedSaid     bool
	fpsTrace           uint64
	fpsSession         uint64
	fpsStop            chan struct{}
	fpsLogfile         *eventTraceLogfile
	fpsBuckets  [8]struct{ sec, n int64 }
	fpsBucketMu sync.Mutex
)

const ftSecond = 10_000_000

func fileTimeNow() int64 { return time.Now().UnixNano()/100 + 116444736000000000 }

func fpsNote(ts int64) {
	if ts <= 0 {
		return
	}
	s := ts / ftSecond
	fpsBucketMu.Lock()
	b := &fpsBuckets[s&7]
	if b.sec != s {
		b.sec, b.n = s, 0
	}
	b.n++
	fpsBucketMu.Unlock()
}

func fpsTake(s int64) int64 {
	fpsBucketMu.Lock()
	defer fpsBucketMu.Unlock()
	b := &fpsBuckets[s&7]
	if b.sec != s {
		return 0
	}
	return b.n
}

const (
	wnodeFlagTracedGUID         = 0x00020000
	eventTraceRealTimeMode      = 0x00000100
	eventTraceControlStop       = 1
	eventControlEnableProvider  = 1
	traceLevelVerbose           = 5
	processTraceModeRealTime    = 0x00000100
	processTraceModeEventRecord = 0x10000000
	errorAlreadyExists          = 183
	errorAccessDenied           = 5
	dxgiPresentStart            = 42
	invalidProcessTraceHandle   = ^uint64(0)
)

type wnodeHeader struct {
	BufferSize        uint32
	ProviderID        uint32
	HistoricalContext uint64
	TimeStamp         int64
	GUID              syscall.GUID
	ClientContext     uint32
	Flags             uint32
}

type eventTraceProperties struct {
	Wnode               wnodeHeader
	BufferSize          uint32
	MinimumBuffers      uint32
	MaximumBuffers      uint32
	MaximumFileSize     uint32
	LogFileMode         uint32
	FlushTimer          uint32
	EnableFlags         uint32
	AgeLimit            int32
	NumberOfBuffers     uint32
	FreeBuffers         uint32
	EventsLost          uint32
	BuffersWritten      uint32
	LogBuffersLost      uint32
	RealTimeBuffersLost uint32
	LoggerThreadID      uintptr
	LogFileNameOffset   uint32
	LoggerNameOffset    uint32
}

type tracePropsBuf struct {
	p    eventTraceProperties
	name [128]uint16
}

type eventTraceLogfile struct {
	LogFileName         *uint16
	LoggerName          *uint16
	CurrentTime         int64
	BuffersRead         uint32
	ProcessTraceMode    uint32
	CurrentEvent        [88]byte
	LogfileHeader       [280]byte
	BufferCallback      uintptr
	BufferSize          uint32
	Filled              uint32
	EventsLost          uint32
	_                   uint32
	EventRecordCallback uintptr
	IsKernelTrace       uint32
	_                   uint32
	Context             uintptr
}

type eventRecordTail struct {
	BufferContext     uint32
	ExtendedDataCount uint16
	UserDataLength    uint16
	ExtendedData      uintptr
	UserData          uintptr
}

const (
	eventHeaderSize         = 80
	eventHeaderFlag32BitHdr = 0x0020
	dxgiPresentTest         = 0x00000001
)

type eventHeaderStart struct {
	Size          uint16
	HeaderType    uint16
	Flags         uint16
	EventProperty uint16
	ThreadID      uint32
	ProcessID     uint32
	TimeStamp     int64
	ProviderID    syscall.GUID
	ID            uint16
}

func newTraceProps() *tracePropsBuf {
	b := &tracePropsBuf{}
	b.p.Wnode.BufferSize = uint32(unsafe.Sizeof(*b))
	b.p.Wnode.Flags = wnodeFlagTracedGUID
	b.p.Wnode.ClientContext = 1
	b.p.BufferSize = 64
	b.p.MinimumBuffers = 4
	b.p.MaximumBuffers = 16
	b.p.FlushTimer = 1
	b.p.LogFileMode = eventTraceRealTimeMode
	b.p.LoggerNameOffset = uint32(unsafe.Offsetof(b.name))
	return b
}

var fpsCallback = syscall.NewCallback(func(rec uintptr) uintptr {
	if rec == 0 {
		return 0
	}
	h := (*eventHeaderStart)(unsafe.Pointer(rec))
	if h.ID == dxgiPresentStart && h.ProviderID == dxgiProvider {
		if pid := gamePid.Load(); pid != 0 && h.ProcessID == pid {
			tail := (*eventRecordTail)(unsafe.Pointer(rec + eventHeaderSize))
			ptr := uintptr(8)
			if h.Flags&eventHeaderFlag32BitHdr != 0 {
				ptr = 4
			}
			if tail.UserData != 0 && uintptr(tail.UserDataLength) >= ptr+4 {
				if flags := *(*uint32)(unsafe.Pointer(tail.UserData + ptr)); flags&dxgiPresentTest != 0 {
					return 0
				}
			}
			fpsNote(h.TimeStamp)
		}
	}
	return 0
})

func fpsName() string {
	u := strings.Map(func(r rune) rune {
		if r < 32 || r == '\\' || r == '/' {
			return -1
		}
		return r
	}, strings.TrimPrefix(os.Getenv("USERDOMAIN")+"+"+os.Getenv("USERNAME"), "+"))
	if u == "" {
		return "DaevaMeter FPS"
	}
	if len(u) > 96 {
		u = u[:96]
	}
	return "DaevaMeter FPS " + u
}

func setFpsSessionName(s string) {
	fpsSessionName, _ = syscall.UTF16FromString(s)
	fpsSessionNameP = &fpsSessionName[0]
}

var (
	fpsRestartWait  = 5 * time.Second
	fpsRestartMost  = 5
	fpsRestartSpan  = 10 * time.Minute
	fpsRestartTimes []time.Time
)

func fpsRestartLater() bool {
	now := time.Now()
	kept := fpsRestartTimes[:0]
	for _, t := range fpsRestartTimes {
		if now.Sub(t) < fpsRestartSpan {
			kept = append(kept, t)
		}
	}
	fpsRestartTimes = kept
	if len(fpsRestartTimes) >= fpsRestartMost {
		return false
	}
	fpsRestartTimes = append(fpsRestartTimes, now)
	time.AfterFunc(fpsRestartWait, func() {
		if fpsWanted.Load() {
			select {
			case fpsKick <- struct{}{}:
			default:
			}
		}
	})
	return true
}

func stopTraceSession() {
	b := newTraceProps()
	procControlTraceW.Call(0, uintptr(unsafe.Pointer(fpsSessionNameP)), uintptr(unsafe.Pointer(b)), eventTraceControlStop)
}

func fpsCleanStart() { stopTraceSession() }

func setFpsWatch(on bool, out *output) {
	fpsMu.Lock()
	defer fpsMu.Unlock()
	if on == fpsOn {
		return
	}
	if !on {
		stopFpsLocked()
		return
	}
	if err := startFpsLocked(out); err != nil {
		if !fpsRefusedSaid {
			fpsRefusedSaid = true
			out.log("warn", "fps: %s", err.reason)
		}
		out.sendJSON(msgFps, fpsMsg{Err: err.code})
	}
}

type fpsErr struct{ code, reason string }

func startFpsLocked(out *output) *fpsErr {
	b := newTraceProps()
	var session uint64
	r, _, _ := procStartTraceW.Call(uintptr(unsafe.Pointer(&session)), uintptr(unsafe.Pointer(fpsSessionNameP)), uintptr(unsafe.Pointer(b)))
	if r == errorAlreadyExists {
		stopTraceSession()
		b = newTraceProps()
		r, _, _ = procStartTraceW.Call(uintptr(unsafe.Pointer(&session)), uintptr(unsafe.Pointer(fpsSessionNameP)), uintptr(unsafe.Pointer(b)))
	}
	if r == errorAccessDenied {
		return &fpsErr{"admin", "Windows lets only an administrator count frames"}
	}
	if r != 0 {
		return &fpsErr{"start", "Windows refused the frame count (" + strconv.Itoa(int(r)) + ")"}
	}
	r, _, _ = procEnableTraceEx2.Call(uintptr(session), uintptr(unsafe.Pointer(&dxgiProvider)), eventControlEnableProvider, traceLevelVerbose, uintptr(^uint64(0)), 0, 0, 0)
	if r != 0 {
		stopTraceSession()
		return &fpsErr{"enable", "Windows refused the frame events (" + strconv.Itoa(int(r)) + ")"}
	}
	lf := &eventTraceLogfile{LoggerName: fpsSessionNameP, ProcessTraceMode: processTraceModeRealTime | processTraceModeEventRecord, EventRecordCallback: fpsCallback}
	th, _, _ := procOpenTraceW.Call(uintptr(unsafe.Pointer(lf)))
	if uint64(th) == invalidProcessTraceHandle {
		stopTraceSession()
		return &fpsErr{"open", "the frame events couldn't be read"}
	}
	fpsSession, fpsTrace, fpsOn, fpsLogfile = session, uint64(th), true, lf
	fpsBucketMu.Lock()
	fpsBuckets = [8]struct{ sec, n int64 }{}
	fpsBucketMu.Unlock()
	go func(trace uint64) {
		runtime.LockOSThread()
		t := trace
		rc, _, _ := procProcessTrace.Call(uintptr(unsafe.Pointer(&t)), 1, 0, 0)
		procCloseTrace.Call(uintptr(trace))
		fpsMu.Lock()
		if fpsOn && fpsTrace == trace {
			stopFpsLocked()
			if fpsRestartLater() {
				out.log("warn", "fps: the frame count stopped (%d): started again in %d s", rc, int(fpsRestartWait/time.Second))
			} else {
				out.log("warn", "fps: the frame count stopped (%d), again: left stopped", rc)
			}
			out.sendJSON(msgFps, fpsMsg{Err: "stopped"})
		}
		fpsMu.Unlock()
	}(fpsTrace)
	stop := make(chan struct{})
	fpsStop = stop
	go fpsTicker(out, stop)
	return nil
}

func stopFpsLocked() {
	if !fpsOn {
		return
	}
	fpsOn = false
	close(fpsStop)
	b := newTraceProps()
	procControlTraceW.Call(uintptr(fpsSession), 0, uintptr(unsafe.Pointer(b)), eventTraceControlStop)
	fpsSession, fpsTrace, fpsLogfile = 0, 0, nil
}

func stopFps() {
	fpsMu.Lock()
	defer fpsMu.Unlock()
	stopFpsLocked()
}

func fpsTicker(out *output, stop chan struct{}) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	saidAway := false
	for {
		select {
		case <-stop:
			return
		case <-t.C:
			n := fpsTake(fileTimeNow()/ftSecond - 2)
			running := gamePid.Load() != 0
			if running || !saidAway {
				out.sendJSON(msgFps, fpsMsg{Fps: fpsOf(n, time.Second), Running: running})
			}
			saidAway = !running
		}
	}
}
