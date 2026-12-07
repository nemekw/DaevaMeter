//go:build windows

package main

import (
	"encoding/json"
	"fmt"
	"unsafe"
)

var (
	procSetForegroundWnd = user32.NewProc("SetForegroundWindow")
	procShowWindowAsync  = user32.NewProc("ShowWindowAsync")
	procIsIconic         = user32.NewProc("IsIconic")
	procGetWindow        = user32.NewProc("GetWindow")
	procGetWindowLongW   = user32.NewProc("GetWindowLongW")
)

const (
	gwHwndPrev    = 3
	gwlExStyle    = ^uintptr(19)
	wsExTopmost   = 0x00000008
	wsExTransp    = 0x00000020
	swRestore     = 9
	dwmwaCloaked  = 14
	frontCoverPct = 5
)

func overlapPct(a, b rect) int {
	w := min(a.Right, b.Right) - max(a.Left, b.Left)
	h := min(a.Bottom, b.Bottom) - max(a.Top, b.Top)
	area := int64(a.Right-a.Left) * int64(a.Bottom-a.Top)
	if w <= 0 || h <= 0 || area <= 0 {
		return 0
	}
	return int(int64(w) * int64(h) * 100 / area)
}

func windowCloaked(h uintptr) bool {
	if procDwmGetWindowAttr.Find() != nil {
		return false
	}
	var v uint32
	hr, _, _ := procDwmGetWindowAttr.Call(h, dwmwaCloaked, uintptr(unsafe.Pointer(&v)), unsafe.Sizeof(v))
	return hr == 0 && v != 0
}

func gameCover(game uintptr, gr rect) string {
	var gamePid uint32
	procGetWindowPid.Call(game, uintptr(unsafe.Pointer(&gamePid)))
	h := game
	for i := 0; i < 2000; i++ {
		h, _, _ = procGetWindow.Call(h, gwHwndPrev)
		if h == 0 {
			return ""
		}
		if v, _, _ := procIsWindowVisible.Call(h); v == 0 {
			continue
		}
		if v, _, _ := procIsIconic.Call(h); v != 0 {
			continue
		}
		ex, _, _ := procGetWindowLongW.Call(h, gwlExStyle)
		if ex&wsExTopmost != 0 || ex&wsExTransp != 0 || windowCloaked(h) {
			continue
		}
		var pid uint32
		procGetWindowPid.Call(h, uintptr(unsafe.Pointer(&pid)))
		if pid == gamePid {
			continue
		}
		r, ok := windowRect(h)
		if !ok || overlapPct(gr, r) < frontCoverPct {
			continue
		}
		cls := windowClass(h)
		if cls == "" {
			cls = "a window"
		}
		return cls
	}
	return ""
}

func frontGame() {
	dpiAware()
	res := map[string]any{"found": false}
	defer func() {
		b, _ := json.Marshal(res)
		fmt.Println(string(b))
	}()
	_, h := gameWindow()
	if h == 0 {
		return
	}
	res["found"] = true
	minimized := false
	if v, _, _ := procIsIconic.Call(h); v != 0 {
		minimized = true
	}
	fg, _, _ := procGetForegroundWnd.Call()
	why := ""
	if minimized {
		why = "minimized"
	} else if fg != h {
		if gr, ok := windowRect(h); ok {
			if c := gameCover(h, gr); c != "" {
				why = "under " + c
			}
		}
	}
	if why == "" {
		res["done"] = "already"
		return
	}
	res["was"] = why
	if minimized {
		procShowWindowAsync.Call(h, swRestore)
	}
	if r, _, _ := procSetForegroundWnd.Call(h); r != 0 {
		res["done"] = "front"
	} else {
		res["done"] = "refused"
	}
}
