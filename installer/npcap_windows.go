package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"unsafe"
)

var (
	pShellExecuteExW     = shell32.NewProc("ShellExecuteExW")
	pWaitForSingleObject = kernel32.NewProc("WaitForSingleObject")
	pCloseHandle         = kernel32.NewProc("CloseHandle")
)

const (
	seeMaskNoCloseProcess = 0x00000040
	swShowNormal          = 1
	waitInfinite          = 0xFFFFFFFF
	errorCancelled        = 1223
)

type shellExecuteInfo struct {
	cbSize       uint32
	fMask        uint32
	hwnd         uintptr
	lpVerb       *uint16
	lpFile       *uint16
	lpParameters *uint16
	lpDirectory  *uint16
	nShow        int32
	hInstApp     uintptr
	lpIDList     uintptr
	lpClass      *uint16
	hkeyClass    uintptr
	dwHotKey     uint32
	hIcon        uintptr
	hProcess     uintptr
}

func getNpcap(u *ui, p paths) error {
	file := filepath.Join(p.base, "npcap-"+npcapVersion+".exe")
	if !npcapFileOK(file) {
		os.Remove(file)
		u.Status("Downloading Npcap " + npcapVersion + " from npcap.com…")
		logf("downloading %s", npcapURL)
		last := -1
		err := download(npcapURL, file, func(f float64) {
			if pct := int(f * 100); pct/5 != last/5 {
				last = pct
				u.Status(fmt.Sprintf("Downloading Npcap %s from npcap.com… %d%%", npcapVersion, pct))
			}
		})
		if err != nil {
			return fmt.Errorf("couldn't download it from npcap.com (%v)", err)
		}
		if !npcapFileOK(file) {
			os.Remove(file)
			return errors.New("the download isn't the Npcap " + npcapVersion + " installer DaevaMeter is tested with (checksum mismatch)")
		}
	}
	defer os.Remove(file)
	u.Status("Npcap " + npcapVersion + "'s installer is open: install it with the default options…")
	logf("running the Npcap %s installer", npcapVersion)
	return runAndWait(u.hwnd, file)
}

func npcapFileOK(file string) bool {
	fi, err := os.Stat(file)
	return err == nil && fi.Size() == npcapSize && fileHashIs(file, npcapSHA256)
}

func runAndWait(owner uintptr, exe string) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	const coinitApartmentThreaded, coinitDisableOle1DDE = 0x2, 0x4
	if r, _, _ := pCoInitializeEx.Call(0, coinitApartmentThreaded|coinitDisableOle1DDE); int32(r) >= 0 {
		defer pCoUninitialize.Call()
	}
	info := shellExecuteInfo{fMask: seeMaskNoCloseProcess, hwnd: owner, lpVerb: u16("open"), lpFile: u16(exe), nShow: swShowNormal}
	info.cbSize = uint32(unsafe.Sizeof(info))
	r, _, err := pShellExecuteExW.Call(uintptr(unsafe.Pointer(&info)))
	if r == 0 {
		if errno, ok := err.(syscall.Errno); ok && errno == errorCancelled {
			return errors.New("the Windows prompt was cancelled")
		}
		return fmt.Errorf("couldn't start its installer (%v)", err)
	}
	if info.hProcess != 0 {
		pWaitForSingleObject.Call(info.hProcess, waitInfinite)
		pCloseHandle.Call(info.hProcess)
	}
	return nil
}
