//go:build windows

package main

import (
	"fmt"
	"io"
	"os"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

var (
	gdi32            = syscall.NewLazyDLL("gdi32.dll")
	procBitBlt       = gdi32.NewProc("BitBlt")
	procCreateCompDC = gdi32.NewProc("CreateCompatibleDC")
	procCreateDIBSec = gdi32.NewProc("CreateDIBSection")
	procSelectObject = gdi32.NewProc("SelectObject")
	procDeleteObject = gdi32.NewProc("DeleteObject")
	procDeleteDC     = gdi32.NewProc("DeleteDC")
	procGdiFlush     = gdi32.NewProc("GdiFlush")
	procGetDC        = user32.NewProc("GetDC")
	procReleaseDC    = user32.NewProc("ReleaseDC")
)

const (
	grabEveryMs  = 33
	srcCopy      = 0x00CC0020
	captureBlt   = 0x40000000
	dibRGBColors = 0
)

type bitmapInfoHeader struct {
	Size          uint32
	Width         int32
	Height        int32
	Planes        uint16
	BitCount      uint16
	Compression   uint32
	SizeImage     uint32
	XPelsPerMeter int32
	YPelsPerMeter int32
	ClrUsed       uint32
	ClrImportant  uint32
}

type grabber struct {
	screen, mem, bmp, old uintptr
	bits                  []byte
	x, y, w, h            int
}

func newGrabber(x, y, w, h int) (*grabber, error) {
	g := &grabber{x: x, y: y, w: w, h: h}
	var e error
	g.screen, _, e = procGetDC.Call(0)
	if g.screen == 0 {
		return nil, fmt.Errorf("GetDC: %v", e)
	}
	g.mem, _, e = procCreateCompDC.Call(g.screen)
	if g.mem == 0 {
		g.close()
		return nil, fmt.Errorf("CreateCompatibleDC: %v", e)
	}
	bi := bitmapInfoHeader{Width: int32(w), Height: -int32(h), Planes: 1, BitCount: 32}
	bi.Size = uint32(unsafe.Sizeof(bi))
	var p unsafe.Pointer
	g.bmp, _, e = procCreateDIBSec.Call(g.mem, uintptr(unsafe.Pointer(&bi)), dibRGBColors, uintptr(unsafe.Pointer(&p)), 0, 0)
	if g.bmp == 0 || p == nil {
		g.close()
		return nil, fmt.Errorf("CreateDIBSection %d×%d: %v", w, h, e)
	}
	g.old, _, _ = procSelectObject.Call(g.mem, g.bmp)
	g.bits = unsafe.Slice((*byte)(p), w*h*4)
	return g, nil
}

func (g *grabber) grab() (bool, error) {
	r, _, e := procBitBlt.Call(g.mem, 0, 0, uintptr(g.w), uintptr(g.h), g.screen, uintptr(int32(g.x)), uintptr(int32(g.y)), srcCopy|captureBlt)
	if r == 0 {
		return false, e
	}
	procGdiFlush.Call()
	return true, nil
}

func (g *grabber) close() {
	if g.old != 0 {
		procSelectObject.Call(g.mem, g.old)
	}
	if g.bmp != 0 {
		procDeleteObject.Call(g.bmp)
	}
	if g.mem != 0 {
		procDeleteDC.Call(g.mem)
	}
	if g.screen != 0 {
		procReleaseDC.Call(0, g.screen)
	}
}

func grabLoop(area string) int {
	x, y, w, h, err := parseGrab(area)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 2
	}
	dpiAware()
	runtime.LockOSThread()
	g, err := newGrabber(x, y, w, h)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 3
	}
	defer g.close()
	go func() {
		io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	}()
	out := make([]byte, grabHead+w*h)
	said := ""
	for {
		at := time.Now()
		ok, e := g.grab()
		if ok {
			putGrabHead(out, w, h, float64(at.UnixNano())/1e6)
			grayFromBGRA(out[grabHead:], g.bits, w, h)
			if _, werr := os.Stdout.Write(out); werr != nil {
				return 0
			}
		} else if s := fmt.Sprint(e); s != said {
			said = s
			fmt.Fprintln(os.Stderr, "BitBlt:", s)
		}
		if d := grabEveryMs*time.Millisecond - time.Since(at); d > 0 {
			time.Sleep(d)
		}
	}
}
