package main

import (
	"runtime"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

const (
	idInstall = 1
	idCancel  = 2

	msgProgress = wmApp + 1
	msgStatus   = wmApp + 2
	msgDone     = wmApp + 3
	msgRaise    = wmApp + 4
)

type ui struct {
	hwnd, status, progress, install, cancel uintptr
	subtitle                                uintptr
	white, faint                            uintptr
	mu                                      sync.Mutex
	text                                    string
	busy                                    bool
	finished                                bool
	quiet bool
	run *installRun
}

var theUI = &ui{}
var wndProcCb = syscall.NewCallback(wndProc)

func init() { runtime.LockOSThread() }

func (u *ui) Status(s string) {
	u.mu.Lock()
	u.text = s
	u.mu.Unlock()
	pPostMessageW.Call(u.hwnd, msgStatus, 0, 0)
}

func (u *ui) Progress(frac float64) {
	if frac < 0 {
		frac = 0
	}
	if frac > 1 {
		frac = 1
	}
	pPostMessageW.Call(u.hwnd, msgProgress, uintptr(frac*1000), 0)
}

func (u *ui) Raise() {
	pPostMessageW.Call(u.hwnd, msgRaise, 0, 0)
}

func (u *ui) Done(ok bool) {
	v := uintptr(0)
	if ok {
		v = 1
	}
	pPostMessageW.Call(u.hwnd, msgDone, v, 0)
}

func wndProc(hwnd, m, wp, lp uintptr) uintptr {
	u := theUI
	switch m {
	case wmCommand:
		switch wp & 0xffff {
		case idInstall:
			if !u.busy && !u.finished {
				u.busy = true
				pEnableWindow.Call(u.install, 0)
				pEnableWindow.Call(u.cancel, 0)
				pShowWindow.Call(u.progress, 5)
				go runInstall(u)
			}
		case idCancel:
			if !u.busy {
				pDestroyWindow.Call(hwnd)
			}
		}
		return 0
	case msgProgress:
		pSendMessageW.Call(u.progress, pbmSetPos, wp, 0)
		return 0
	case msgStatus:
		u.mu.Lock()
		t := u.text
		u.mu.Unlock()
		setText(u.status, t)
		return 0
	case msgRaise:
		pShowWindow.Call(hwnd, 9)
		pSetForegroundWnd.Call(hwnd)
		return 0
	case msgDone:
		u.busy = false
		if wp != 1 && u.quiet {
			pShowWindow.Call(hwnd, 1)
			pSetForegroundWnd.Call(hwnd)
		}
		if wp == 1 {
			u.finished = true
			go func() {
				time.Sleep(1500 * time.Millisecond)
				pPostMessageW.Call(hwnd, wmClose, 0, 0)
			}()
		} else {
			pShowWindow.Call(u.progress, 0)
			setText(u.install, "Try again")
			setText(u.cancel, "Close")
			pShowWindow.Call(u.install, 5)
			pShowWindow.Call(u.cancel, 5)
			pEnableWindow.Call(u.install, 1)
			pEnableWindow.Call(u.cancel, 1)
		}
		return 0
	case wmCtlColorStatic:
		pSetBkMode.Call(wp, 1)
		if lp == u.subtitle {
			pSetTextColor.Call(wp, 0x00807872)
		} else {
			pSetTextColor.Call(wp, 0x00302220)
		}
		return u.white
	case wmClose:
		if u.busy {
			return 0
		}
		pDestroyWindow.Call(hwnd)
		return 0
	case wmDestroy:
		pPostQuitMessage.Call(0)
		return 0
	}
	r, _, _ := pDefWindowProcW.Call(hwnd, m, wp, lp)
	return r
}

func setupWindowClass() string { return "DaevaMeterSetup " + version }

var setupWindowHandle uintptr

func takeSetupWindow() bool {
	name, err := syscall.UTF16PtrFromString(`Local\DaevaMeter-SetupWindow-` + version)
	if err != nil {
		return true
	}
	h, _, lastErr := pCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(name)))
	if h == 0 {
		return true
	}
	setupWindowHandle = h
	return lastErr != syscall.ERROR_ALREADY_EXISTS
}

func focusSetupWindow(wait time.Duration) bool {
	cls := u16(setupWindowClass())
	deadline := time.Now().Add(wait)
	for {
		if w, _, _ := pFindWindowW.Call(uintptr(unsafe.Pointer(cls)), 0); w != 0 {
			if r, _, _ := pIsIconic.Call(w); r != 0 {
				pShowWindow.Call(w, 9)
			}
			pSetForegroundWnd.Call(w)
			return true
		}
		if !time.Now().Before(deadline) {
			return false
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func runWindow(needRuntime, quiet bool, installed string) {
	u := theUI
	u.quiet = quiet
	type iccex struct{ size, icc uint32 }
	icc := iccex{8, 0x20 | 0x4000}
	pInitCommonControl.Call(uintptr(unsafe.Pointer(&icc)))

	hinst, _, _ := pGetModuleHandleW.Call(0)
	dpi := sysDPI()
	sc := func(v int) int { return v * dpi / 96 }
	bigIcon, _, _ := pLoadImageW.Call(hinst, 1, 1, uintptr(sc(48)), uintptr(sc(48)), 0)
	smallIcon, _, _ := pLoadImageW.Call(hinst, 1, 1, uintptr(sc(16)), uintptr(sc(16)), 0)
	appIcon, _, _ := pLoadImageW.Call(hinst, 1, 1, uintptr(sc(32)), uintptr(sc(32)), 0)
	cursor, _, _ := pLoadCursorW.Call(0, 32512)
	u.white, _, _ = pGetStockObject.Call(0)

	cls := u16(setupWindowClass())
	wc := wndClassEx{
		style: 0x3, lpfnWndProc: wndProcCb, hInstance: hinst, hIcon: appIcon, hCursor: cursor,
		hbrBackground: u.white, lpszClassName: cls, hIconSm: smallIcon,
	}
	wc.cbSize = uint32(unsafe.Sizeof(wc))
	pRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))

	W, H := sc(500), sc(266)
	sw, _, _ := pGetSystemMetrics.Call(0)
	sh, _, _ := pGetSystemMetrics.Call(1)
	title := "DaevaMeter Setup"
	u.hwnd, _, _ = pCreateWindowExW.Call(0, uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(u16(title))),
		wsOverlapped|wsCaption|wsSysMenu|wsMinimizeBox, (sw-uintptr(W))/2, (sh-uintptr(H))/2, uintptr(W), uintptr(H), 0, 0, hinst, 0)

	child := func(class, text string, style uintptr, x, y, w, h int, id uintptr) uintptr {
		hw, _, _ := pCreateWindowExW.Call(0, uintptr(unsafe.Pointer(u16(class))), uintptr(unsafe.Pointer(u16(text))),
			wsChild|wsVisible|style, uintptr(sc(x)), uintptr(sc(y)), uintptr(sc(w)), uintptr(sc(h)), u.hwnd, id, hinst, 0)
		return hw
	}
	fTitle := font(sc(22), 600, "Segoe UI Semibold")
	fText := font(sc(13), 400, "Segoe UI")

	ic := child("STATIC", "", ssIcon, 24, 22, 48, 48, 0)
	pSendMessageW.Call(ic, stmSetIcon, bigIcon, 0)
	t := child("STATIC", "DaevaMeter", ssLeft, 88, 20, 380, 32, 0)
	pSendMessageW.Call(t, wmSetFont, fTitle, 1)
	u.subtitle = child("STATIC", "Combat Analytics  ·  by Nemesis  ·  v"+version, ssLeft, 90, 52, 380, 20, 0)
	pSendMessageW.Call(u.subtitle, wmSetFont, fText, 1)
	what := setupWhat(installed, version, needRuntime)
	u.status = child("STATIC", what, ssLeft, 24, 92, 452, 58, 0)
	pSendMessageW.Call(u.status, wmSetFont, fText, 1)
	u.progress = child("msctls_progress32", "", 0, 24, 158, 452, 14, 0)
	pShowWindow.Call(u.progress, 0)
	pSendMessageW.Call(u.progress, pbmSetRange32, 0, 1000)
	u.install = child("BUTTON", setupButton(installed, version), bsDefPushButton|wsTabStop, 270, 188, 100, 30, idInstall)
	pSendMessageW.Call(u.install, wmSetFont, fText, 1)
	u.cancel = child("BUTTON", "Cancel", wsTabStop, 376, 188, 100, 30, idCancel)
	pSendMessageW.Call(u.cancel, wmSetFont, fText, 1)

	if quiet {
		u.busy = true
		setText(u.hwnd, "Updating DaevaMeter")
		from := ""
		if installed != "" && versionLess(installed, version) {
			from = " from v" + installed
		}
		setText(u.status, "Updating DaevaMeter"+from+" to v"+version+"… It starts again by itself in a moment. Your settings and saved fights are kept.")
		pShowWindow.Call(u.install, 0)
		pShowWindow.Call(u.cancel, 0)
		pEnableWindow.Call(u.install, 0)
		pEnableWindow.Call(u.cancel, 0)
		pShowWindow.Call(u.progress, 5)
		pShowWindow.Call(u.hwnd, 1)
		pUpdateWindow.Call(u.hwnd)
		pSetForegroundWnd.Call(u.hwnd)
		go runInstall(u)
	} else {
		pShowWindow.Call(u.hwnd, 1)
		pUpdateWindow.Call(u.hwnd)
		pSetForegroundWnd.Call(u.hwnd)
	}

	var m msg
	for {
		r, _, _ := pGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			break
		}
		if r2, _, _ := pIsDialogMessageW.Call(u.hwnd, uintptr(unsafe.Pointer(&m))); r2 != 0 {
			continue
		}
		pTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		pDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
	}
}
