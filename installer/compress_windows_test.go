package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestCompressTemplateKeepsTheFileAsItWas(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "electron.exe")
	data := bytes.Repeat([]byte("DaevaMeter runtime template "), 80000)
	if err := os.WriteFile(file, data, 0o644); err != nil {
		t.Fatal(err)
	}
	compressTemplate(file)
	if got, err := os.ReadFile(file); err != nil || !bytes.Equal(got, data) {
		t.Fatalf("the file changed (%v)", err)
	}
	cp := filepath.Join(dir, "DaevaMeter.exe")
	if err := copyFile(file, cp); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(cp); !bytes.Equal(got, data) {
		t.Fatal("its copy differs")
	}
	compressTemplate(filepath.Join(dir, "missing.exe"))
}
