package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestHardenFuses(t *testing.T) {
	sentinel := []byte("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX")
	f := filepath.Join(t.TempDir(), "electron.exe")
	b := append(bytes.Repeat([]byte{42}, 4*1024*1024-10), sentinel...)
	b = append(b, 1, 9)
	b = append(b, []byte("101100111")...)
	os.WriteFile(f, b, 0600)
	if err := hardenFuses(f); err != nil {
		t.Fatal(err)
	}
	out, _ := os.ReadFile(f)
	if string(out[len(out)-9:]) != "010011111" {
		t.Fatalf("wrong fuse wire %q", out[len(out)-9:])
	}
	if err := hardenFuses(f); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range [][]byte{[]byte("no table"), append(append([]byte{}, b...), b...), append(append([]byte{}, sentinel...), 2, 0)} {
		os.WriteFile(f, invalid, 0600)
		if hardenFuses(f) == nil {
			t.Fatal("accepted corrupt fuse table")
		}
		got, _ := os.ReadFile(f)
		if !bytes.Equal(got, invalid) {
			t.Fatal("modified invalid binary")
		}
	}
}
