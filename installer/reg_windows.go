package main

import (
	"syscall"
	"unsafe"
)

var (
	pRegCreateKeyExW = advapi32.NewProc("RegCreateKeyExW")
	pRegOpenKeyExW   = advapi32.NewProc("RegOpenKeyExW")
	pRegSetValueExW  = advapi32.NewProc("RegSetValueExW")
	pRegDeleteValueW = advapi32.NewProc("RegDeleteValueW")
	pRegDeleteTreeW  = advapi32.NewProc("RegDeleteTreeW")
	pRegCloseKey     = advapi32.NewProc("RegCloseKey")
	pRegGetValueW    = advapi32.NewProc("RegGetValueW")
)

const (
	hkeyCurrentUser = 0x80000001
	keyRead         = 0x20019
	keyWrite        = 0x20006
	keyAll          = 0xF003F
	regSZ           = 1
	regDWORD        = 4
)

func regCreate(path string) (uintptr, error) {
	var k uintptr
	r, _, _ := pRegCreateKeyExW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(u16(path))), 0, 0, 0, keyWrite, 0, uintptr(unsafe.Pointer(&k)), 0)
	if r != 0 {
		return 0, syscall.Errno(r)
	}
	return k, nil
}

func regOpenWrite(path string) (uintptr, error) {
	var k uintptr
	r, _, _ := pRegOpenKeyExW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(u16(path))), 0, keyAll, uintptr(unsafe.Pointer(&k)))
	if r != 0 {
		return 0, syscall.Errno(r)
	}
	return k, nil
}

func regClose(k uintptr) { pRegCloseKey.Call(k) }

func regSetString(k uintptr, name, val string) error {
	u, _ := syscall.UTF16FromString(val)
	r, _, _ := pRegSetValueExW.Call(k, uintptr(unsafe.Pointer(u16(name))), 0, regSZ, uintptr(unsafe.Pointer(&u[0])), uintptr(len(u)*2))
	if r != 0 {
		return syscall.Errno(r)
	}
	return nil
}

func regSetDword(k uintptr, name string, v uint32) error {
	r, _, _ := pRegSetValueExW.Call(k, uintptr(unsafe.Pointer(u16(name))), 0, regDWORD, uintptr(unsafe.Pointer(&v)), 4)
	if r != 0 {
		return syscall.Errno(r)
	}
	return nil
}

func regDeleteValue(k uintptr, name string) {
	pRegDeleteValueW.Call(k, uintptr(unsafe.Pointer(u16(name))))
}

func regDeleteTree(path string) {
	pRegDeleteTreeW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(u16(path))))
}

func regKeyExists(path string) bool {
	var k uintptr
	r, _, _ := pRegOpenKeyExW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(u16(path))), 0, keyRead, uintptr(unsafe.Pointer(&k)))
	if r != 0 {
		return false
	}
	regClose(k)
	return true
}

func regGetString(path, name string) string {
	const rrfRtRegSz = 0x2 | 0x4
	var size uint32
	pathW, nameW := u16(path), u16(name)
	r, _, _ := pRegGetValueW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(pathW)), uintptr(unsafe.Pointer(nameW)), rrfRtRegSz|0x10000000 , 0, 0, uintptr(unsafe.Pointer(&size)))
	if r != 0 || size < 2 {
		return ""
	}
	buf := make([]uint16, size/2+1)
	r, _, _ = pRegGetValueW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(pathW)), uintptr(unsafe.Pointer(nameW)), rrfRtRegSz|0x10000000, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size)))
	if r != 0 {
		return ""
	}
	return syscall.UTF16ToString(buf)
}

func regGetDword(path, name string) uint32 {
	var v, size uint32 = 0, 4
	pathW, nameW := u16(path), u16(name)
	r, _, _ := pRegGetValueW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(pathW)), uintptr(unsafe.Pointer(nameW)), 0x10 , 0, uintptr(unsafe.Pointer(&v)), uintptr(unsafe.Pointer(&size)))
	if r != 0 {
		return 0
	}
	return v
}
