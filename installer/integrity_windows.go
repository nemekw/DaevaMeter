package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"unsafe"
)

func writeResource(file string, typ, name uintptr, data []byte) error {
	filename := u16(file)
	h, _, e := pBeginUpdateResourceW.Call(uintptr(unsafe.Pointer(filename)), 0)
	runtime.KeepAlive(filename)
	if h == 0 {
		return fmt.Errorf("open resource update: %v", e)
	}
	done := false
	defer func() {
		if !done {
			pEndUpdateResourceW.Call(h, 1)
		}
	}()
	r, _, e := pUpdateResourceW.Call(h, typ, name, 0x0409, uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)))
	runtime.KeepAlive(data)
	if r == 0 {
		return fmt.Errorf("write resource: %v", e)
	}
	r, _, e = pEndUpdateResourceW.Call(h, 0)
	done = true
	if r == 0 {
		return fmt.Errorf("commit resource: %v", e)
	}
	return nil
}
func hardenExe(file string, p paths) error {
	data, err := os.ReadFile(filepath.Join(p.rt, "resources", "asar-integrity.json"))
	if err != nil {
		return err
	}
	var entries []struct {
		File  string `json:"file"`
		Alg   string `json:"alg"`
		Value string `json:"value"`
	}
	if json.Unmarshal(data, &entries) != nil || len(entries) != 1 || entries[0].File != `resources\app.asar` || entries[0].Alg != "sha256" || !regexp.MustCompile(`^[a-f0-9]{64}$`).MatchString(entries[0].Value) {
		return fmt.Errorf("invalid archive integrity metadata")
	}
	typ, name := u16("Integrity"), u16("ElectronAsar")
	err = writeResource(file, uintptr(unsafe.Pointer(typ)), uintptr(unsafe.Pointer(name)), data)
	runtime.KeepAlive(typ)
	runtime.KeepAlive(name)
	if err != nil {
		return err
	}
	return hardenFuses(file)
}
func brandSetup(file string) error {
	if err := brandExe(file, iconICO, version); err != nil {
		return err
	}
	return writeResource(file, 24, 1, setupManifest)
}
