package main

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	pCreateMutexW               = kernel32.NewProc("CreateMutexW")
	pReleaseMutex               = kernel32.NewProc("ReleaseMutex")
	pQueryFullProcessImageNameW = kernel32.NewProc("QueryFullProcessImageNameW")
)

const (
	setupMutexName                 = `Local\DaevaMeter-Setup`
	waitObject0                    = 0x00000000
	waitAbandoned                  = 0x00000080
	processTerminate               = 0x0001
	processQueryLimitedInformation = 0x1000
)

type installLock struct{ h syscall.Handle }

func takeInstallLock(max time.Duration, waiting func()) (*installLock, error) {
	return takeNamedInstallLock(setupMutexName, max, waiting)
}

func takeNamedInstallLock(mutexName string, max time.Duration, waiting func()) (*installLock, error) {
	name, err := syscall.UTF16PtrFromString(mutexName)
	if err != nil {
		return nil, err
	}
	h, _, createErr := pCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(name)))
	if h == 0 {
		return nil, createErr
	}
	mine := func(ev uint32) bool { return ev == waitObject0 || ev == waitAbandoned }
	ev, err := syscall.WaitForSingleObject(syscall.Handle(h), 0)
	if mine(ev) {
		return &installLock{h: syscall.Handle(h)}, nil
	}
	if err != nil {
		syscall.CloseHandle(syscall.Handle(h))
		return nil, err
	}
	if waiting != nil {
		waiting()
	}
	if ev, err = syscall.WaitForSingleObject(syscall.Handle(h), uint32(max/time.Millisecond)); mine(ev) {
		return &installLock{h: syscall.Handle(h)}, nil
	}
	syscall.CloseHandle(syscall.Handle(h))
	if err != nil {
		return nil, err
	}
	return nil, syscall.Errno(ev)
}

func (l *installLock) release() {
	if l == nil || l.h == 0 {
		return
	}
	pReleaseMutex.Call(uintptr(l.h))
	syscall.CloseHandle(l.h)
	l.h = 0
}

func appsRunning(rt string) []uint32 {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil
	}
	defer syscall.CloseHandle(snap)
	prefix := strings.ToLower(filepath.Clean(rt) + string(os.PathSeparator))
	self := uint32(os.Getpid())
	var pids []uint32
	var e syscall.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = syscall.Process32First(snap, &e); err == nil; err = syscall.Process32Next(snap, &e) {
		if e.ProcessID == self {
			continue
		}
		name := strings.ToLower(syscall.UTF16ToString(e.ExeFile[:]))
		if name != "daevameter.exe" && name != "a2cap.exe" {
			continue
		}
		h, oerr := syscall.OpenProcess(processQueryLimitedInformation, false, e.ProcessID)
		if oerr != nil {
			continue
		}
		if strings.HasPrefix(strings.ToLower(imagePath(h)), prefix) {
			pids = append(pids, e.ProcessID)
		}
		syscall.CloseHandle(h)
	}
	return pids
}

func stopProcess(pid uint32) bool {
	h, err := syscall.OpenProcess(processTerminate, false, pid)
	if err != nil {
		return false
	}
	defer syscall.CloseHandle(h)
	return syscall.TerminateProcess(h, 1) == nil
}

const appGrace = 1500 * time.Millisecond

func imagePath(h syscall.Handle) string {
	buf := make([]uint16, 1024)
	n := uint32(len(buf))
	if r, _, _ := pQueryFullProcessImageNameW.Call(uintptr(h), 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&n))); r == 0 {
		return ""
	}
	return syscall.UTF16ToString(buf[:n])
}

type installGuard struct {
	p    paths
	u    *ui
	mu   sync.Mutex
	stop chan struct{}
	done chan struct{}
}

func (g *installGuard) on() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.stop != nil {
		return
	}
	if err := writeSetupRunning(g.p, os.Getpid(), time.Now()); err != nil {
		logf("setup-running.json: %v", err)
	}
	g.stop, g.done = make(chan struct{}), make(chan struct{})
	go func(stop, done chan struct{}) {
		defer close(done)
		seen := map[uint32]time.Time{}
		t := time.NewTicker(250 * time.Millisecond)
		defer t.Stop()
		for {
			select {
			case <-stop:
				return
			case now := <-t.C:
				pids := appsRunning(g.p.rt)
				still := map[uint32]time.Time{}
				for _, pid := range pids {
					first, ok := seen[pid]
					if !ok {
						first = now
						g.u.Raise()
					}
					still[pid] = first
					if now.Sub(first) >= appGrace && stopProcess(pid) {
						logf("stopped DaevaMeter process %d (started while installing)", pid)
					}
				}
				seen = still
			}
		}
	}(g.stop, g.done)
}

func (g *installGuard) off() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.stop == nil {
		return
	}
	close(g.stop)
	<-g.done
	g.stop, g.done = nil, nil
	removeSetupRunning(g.p)
}

type installRun struct {
	guard *installGuard
	lock  *installLock
}

func (r *installRun) end() {
	if r == nil {
		return
	}
	r.guard.off()
	r.lock.release()
}
