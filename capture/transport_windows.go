package main

import (
	"fmt"
	"io"
	"net"
	"os"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	pipeCreateEvent = kernel32.NewProc("CreateEventW")
	pipeGetResult   = kernel32.NewProc("GetOverlappedResult")
)

type meterPipe struct {
	handle          syscall.Handle
	mu              sync.Mutex
	closed          bool
	pending         sync.WaitGroup
	readMu, writeMu sync.Mutex
	closeOnce       sync.Once
	closeError      error
}

func (p *meterPipe) transfer(b []byte, read bool) (int, error) {
	if len(b) == 0 {
		return 0, nil
	}
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return 0, os.ErrClosed
	}
	event, _, err := pipeCreateEvent.Call(0, 1, 0, 0)
	if event == 0 {
		p.mu.Unlock()
		return 0, err
	}
	op := &syscall.Overlapped{HEvent: syscall.Handle(event)}
	defer syscall.CloseHandle(op.HEvent)
	p.pending.Add(1)
	defer p.pending.Done()
	var done uint32
	if read {
		err = syscall.ReadFile(p.handle, b, &done, op)
	} else {
		err = syscall.WriteFile(p.handle, b, &done, op)
	}
	p.mu.Unlock()
	if err == nil || err == syscall.ERROR_IO_PENDING {
		ok, _, resultErr := pipeGetResult.Call(uintptr(p.handle), uintptr(unsafe.Pointer(op)), uintptr(unsafe.Pointer(&done)), 1)
		if ok == 0 {
			err = resultErr
		} else {
			err = nil
		}
	}
	runtime.KeepAlive(b)
	runtime.KeepAlive(op)
	if read && (err == syscall.ERROR_BROKEN_PIPE || (err == nil && done == 0)) {
		err = io.EOF
	}
	if !read && err == nil && int(done) != len(b) {
		err = io.ErrShortWrite
	}
	return int(done), err
}
func (p *meterPipe) Read(b []byte) (int, error) {
	p.readMu.Lock()
	defer p.readMu.Unlock()
	return p.transfer(b, true)
}
func (p *meterPipe) Write(b []byte) (int, error) {
	p.writeMu.Lock()
	defer p.writeMu.Unlock()
	return p.transfer(b, false)
}
func (p *meterPipe) Close() error {
	p.closeOnce.Do(func() {
		p.mu.Lock()
		p.closed = true
		syscall.CancelIoEx(p.handle, nil)
		p.mu.Unlock()
		p.pending.Wait()
		p.closeError = syscall.CloseHandle(p.handle)
	})
	return p.closeError
}

func connectMeter(address string) (io.ReadWriteCloser, error) {
	if strings.HasPrefix(address, `\\.\pipe\DaevaMeter-`) {
		if strings.ContainsAny(strings.TrimPrefix(address, `\\.\pipe\DaevaMeter-`), `\/`) {
			return nil, fmt.Errorf("invalid local pipe")
		}
		name, err := syscall.UTF16PtrFromString(address)
		if err != nil {
			return nil, err
		}
		handle, err := syscall.CreateFile(name, syscall.GENERIC_READ|syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_EXISTING, 0x00110000|syscall.FILE_FLAG_OVERLAPPED, 0)
		if err != nil {
			return nil, err
		}
		return &meterPipe{handle: handle}, nil
	}
	host, _, err := net.SplitHostPort(address)
	if err != nil || (host != "127.0.0.1" && host != "::1") {
		return nil, fmt.Errorf("meter address must be local")
	}
	return net.DialTimeout("tcp", address, 5*time.Second)
}
