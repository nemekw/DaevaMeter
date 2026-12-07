package main

import (
	"fmt"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"unsafe"

	"daevameter/setup/winres"
)

var (
	pLoadLibraryExW         = kernel32.NewProc("LoadLibraryExW")
	pFreeLibrary            = kernel32.NewProc("FreeLibrary")
	pEnumResourceNamesW     = kernel32.NewProc("EnumResourceNamesW")
	pEnumResourceLanguagesW = kernel32.NewProc("EnumResourceLanguagesW")
	pBeginUpdateResourceW   = kernel32.NewProc("BeginUpdateResourceW")
	pUpdateResourceW        = kernel32.NewProc("UpdateResourceW")
	pEndUpdateResourceW     = kernel32.NewProc("EndUpdateResourceW")
)

const (
	rtIcon      = 3
	rtGroupIcon = 14
	rtVersion   = 16
)

type resName struct {
	id  uintptr
	str string
}

func (n resName) arg() (uintptr, *uint16) {
	if n.str != "" {
		p := u16(n.str)
		return uintptr(unsafe.Pointer(p)), p
	}
	return n.id, nil
}

type resItem struct {
	typ  uintptr
	name resName
	lang uint16
}

var (
	enumNames []resName
	enumLangs []uint16
	nameCb    = syscall.NewCallback(func(h, typ, name, param uintptr) uintptr {
		if name>>16 == 0 {
			enumNames = append(enumNames, resName{id: name})
		} else {
			enumNames = append(enumNames, resName{str: utf16PtrToString((*uint16)(unsafe.Pointer(name)))})
		}
		return 1
	})
	langCb = syscall.NewCallback(func(h, typ, name, lang, param uintptr) uintptr {
		enumLangs = append(enumLangs, uint16(lang))
		return 1
	})
)

func utf16PtrToString(p *uint16) string {
	if p == nil {
		return ""
	}
	var s []uint16
	for ptr := uintptr(unsafe.Pointer(p)); ; ptr += 2 {
		c := *(*uint16)(unsafe.Pointer(ptr))
		if c == 0 {
			break
		}
		s = append(s, c)
	}
	return syscall.UTF16ToString(s)
}

func existing(path string, types ...uintptr) ([]resItem, error) {
	const loadAsDatafile = 0x2 | 0x20
	h, _, err := pLoadLibraryExW.Call(uintptr(unsafe.Pointer(u16(path))), 0, loadAsDatafile)
	if h == 0 {
		return nil, fmt.Errorf("load %s: %v", path, err)
	}
	defer pFreeLibrary.Call(h)
	var out []resItem
	for _, t := range types {
		enumNames = nil
		pEnumResourceNamesW.Call(h, t, nameCb, 0)
		names := enumNames
		for _, n := range names {
			enumLangs = nil
			a, keep := n.arg()
			pEnumResourceLanguagesW.Call(h, t, a, langCb, 0)
			runtime.KeepAlive(keep)
			for _, l := range enumLangs {
				out = append(out, resItem{typ: t, name: n, lang: l})
			}
		}
	}
	return out, nil
}

func parseVersion(v string) [4]uint16 {
	var out [4]uint16
	for i, p := range strings.SplitN(v, ".", 4) {
		n, _ := strconv.Atoi(p)
		out[i] = uint16(n)
	}
	return out
}

func brandExe(path string, ico []byte, ver string) error {
	icons, err := winres.ParseICO(ico)
	if err != nil {
		return err
	}
	old, err := existing(path, rtIcon, rtGroupIcon, rtVersion)
	if err != nil {
		return err
	}
	group := resName{id: 1}
	lang := uint16(0x0409)
	for _, r := range old {
		if r.typ == rtGroupIcon {
			group, lang = r.name, r.lang
			break
		}
	}
	pathW := u16(path)
	h, _, e := pBeginUpdateResourceW.Call(uintptr(unsafe.Pointer(pathW)), 0)
	runtime.KeepAlive(pathW)
	if h == 0 {
		return fmt.Errorf("begin update: %v", e)
	}
	committed := false
	defer func() {
		if !committed {
			pEndUpdateResourceW.Call(h, 1)
		}
	}()
	update := func(typ uintptr, name resName, l uint16, data []byte) error {
		var size uintptr
		var ptr unsafe.Pointer
		if len(data) > 0 {
			ptr, size = unsafe.Pointer(&data[0]), uintptr(len(data))
		}
		na, keep := name.arg()
		r, _, e := pUpdateResourceW.Call(h, typ, na, uintptr(l), uintptr(ptr), size)
		runtime.KeepAlive(keep)
		runtime.KeepAlive(data)
		if r == 0 {
			return e
		}
		return nil
	}
	for _, r := range old {
		if err := update(r.typ, r.name, r.lang, nil); err != nil {
			return fmt.Errorf("remove old resource: %w", err)
		}
	}
	const firstIcon = 1
	for i, ic := range icons {
		if err := update(rtIcon, resName{id: uintptr(firstIcon + i)}, lang, ic.Data); err != nil {
			return fmt.Errorf("icon: %w", err)
		}
	}
	if err := update(rtGroupIcon, group, lang, winres.GroupIcon(icons, firstIcon)); err != nil {
		return fmt.Errorf("icon group: %w", err)
	}
	v := parseVersion(ver)
	vi := winres.VersionInfo(winres.Version{
		File: v, Product: v,
		Strings: [][2]string{
			{"CompanyName", publisher},
			{"FileDescription", appName},
			{"FileVersion", ver},
			{"InternalName", appName},
			{"LegalCopyright", "Copyright (C) 2026 Nemesis. GPL-3.0-or-later."},
			{"OriginalFilename", appName + ".exe"},
			{"ProductName", appName},
			{"ProductVersion", ver},
		},
	})
	if err := update(rtVersion, resName{id: 1}, 0x0409, vi); err != nil {
		return fmt.Errorf("version: %w", err)
	}
	committed = true
	if r, _, e := pEndUpdateResourceW.Call(h, 0); r == 0 {
		return fmt.Errorf("writing resources: %v", e)
	}
	return nil
}

func branded(path string, ico []byte) bool {
	icons, err := winres.ParseICO(ico)
	if err != nil {
		return false
	}
	items, err := existing(path, rtIcon, rtGroupIcon, rtVersion)
	if err != nil {
		return false
	}
	n, g, v := 0, false, false
	for _, r := range items {
		switch r.typ {
		case rtIcon:
			n++
		case rtGroupIcon:
			g = true
		case rtVersion:
			v = true
		}
	}
	return g && v && n == len(icons)
}
