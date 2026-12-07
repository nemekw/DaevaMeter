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
	ole32                 = syscall.NewLazyDLL("ole32.dll")
	pCoInitializeEx       = ole32.NewProc("CoInitializeEx")
	pCoUninitialize       = ole32.NewProc("CoUninitialize")
	pCoCreateInstance     = ole32.NewProc("CoCreateInstance")
	pCoTaskMemFree        = ole32.NewProc("CoTaskMemFree")
	pSHGetKnownFolderPath = shell32.NewProc("SHGetKnownFolderPath")
)

type guid struct {
	d1     uint32
	d2, d3 uint16
	d4     [8]byte
}

var (
	folderDesktop      = guid{0xB4BFCC3A, 0xDB2C, 0x424C, [8]byte{0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41}}
	folderPrograms     = guid{0xA77F5D77, 0x2E2B, 0x44C3, [8]byte{0xA6, 0xA2, 0xAB, 0xA6, 0x01, 0x05, 0x4A, 0x51}}
	folderLocalAppData = guid{0xF1B32785, 0x6FBA, 0x4FCF, [8]byte{0x9D, 0x55, 0x7B, 0x8E, 0x7F, 0x15, 0x70, 0x91}}

	clsidShellLink  = guid{0x00021401, 0, 0, [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	iidIShellLinkW  = guid{0x000214F9, 0, 0, [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	iidIPersistFile = guid{0x0000010B, 0, 0, [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
)

func knownFolder(id guid) string {
	if pSHGetKnownFolderPath.Find() != nil {
		return ""
	}
	var p *uint16
	r, _, _ := pSHGetKnownFolderPath.Call(uintptr(unsafe.Pointer(&id)), 0, 0, uintptr(unsafe.Pointer(&p)))
	if p != nil {
		defer pCoTaskMemFree.Call(uintptr(unsafe.Pointer(p)))
	}
	if r != 0 || p == nil {
		return ""
	}
	return utf16PtrToString(p)
}

func init() {
	localAppData = func() string {
		if d := knownFolder(folderLocalAppData); d != "" {
			return d
		}
		return os.Getenv("LOCALAPPDATA")
	}
}

func shortcutPaths() []string {
	var out []string
	for _, id := range []guid{folderDesktop, folderPrograms} {
		if d := knownFolder(id); d != "" {
			out = append(out, filepath.Join(d, appName+".lnk"))
		}
	}
	return out
}

//go:uintptrescapes
func comCall(obj uintptr, index int, args ...uintptr) uintptr {
	vtbl := *(*uintptr)(unsafe.Pointer(obj))
	fn := *(*uintptr)(unsafe.Pointer(vtbl + uintptr(index)*unsafe.Sizeof(uintptr(0))))
	r, _, _ := syscall.SyscallN(fn, append([]uintptr{obj}, args...)...)
	return r
}

func hresult(what string, r uintptr) error {
	if int32(r) < 0 {
		return fmt.Errorf("%s: HRESULT 0x%08X", what, uint32(r))
	}
	return nil
}

func makeShortcut(lnk, exe, dir, icon, desc string) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	const coinitApartmentThreaded = 0x2
	r, _, _ := pCoInitializeEx.Call(0, coinitApartmentThreaded)
	if int32(r) >= 0 {
		defer pCoUninitialize.Call()
	}
	linkP := new(uintptr)
	r, _, _ = pCoCreateInstance.Call(uintptr(unsafe.Pointer(&clsidShellLink)), 0, 1 , uintptr(unsafe.Pointer(&iidIShellLinkW)), uintptr(unsafe.Pointer(linkP)))
	link := *linkP
	if err := hresult("create shell link", r); err != nil {
		return err
	}
	if link == 0 {
		return errors.New("create shell link: no object")
	}
	defer comCall(link, 2)
	exeW, dirW, iconW, descW := u16(exe), u16(dir), u16(icon), u16(desc)
	if err := hresult("set path", comCall(link, 20, uintptr(unsafe.Pointer(exeW)))); err != nil {
		return err
	}
	comCall(link, 9, uintptr(unsafe.Pointer(dirW)))
	comCall(link, 17, uintptr(unsafe.Pointer(iconW)), 0)
	comCall(link, 7, uintptr(unsafe.Pointer(descW)))
	pfP := new(uintptr)
	if err := hresult("persist file", comCall(link, 0, uintptr(unsafe.Pointer(&iidIPersistFile)), uintptr(unsafe.Pointer(pfP)))); err != nil {
		return err
	}
	pf := *pfP
	if pf == 0 {
		return errors.New("persist file: no object")
	}
	defer comCall(pf, 2)
	lnkW := u16(lnk)
	err := hresult("save "+lnk, comCall(pf, 6, uintptr(unsafe.Pointer(lnkW)), 1))
	runtime.KeepAlive(exeW)
	runtime.KeepAlive(dirW)
	runtime.KeepAlive(iconW)
	runtime.KeepAlive(descW)
	runtime.KeepAlive(lnkW)
	return err
}

func makeShortcuts(exe, dir, icon string) error {
	paths := shortcutPaths()
	if len(paths) == 0 {
		return errors.New("no Desktop / Start menu folder found")
	}
	var errs []error
	for _, l := range paths {
		if err := makeShortcut(l, exe, dir, icon, "DaevaMeter - Combat Analytics"); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

func removeShortcuts() {
	for _, l := range shortcutPaths() {
		os.Remove(l)
	}
}
