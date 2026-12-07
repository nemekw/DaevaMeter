package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPrepareProtectedRuntimeFixture(t *testing.T) {
	dir := os.Getenv("DAEVAMETER_TEST_RUNTIME")
	if dir == "" {
		t.Skip("set DAEVAMETER_TEST_RUNTIME to a disposable copied Electron runtime")
	}
	dir, err := filepath.Abs(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !exists(filepath.Join(dir, ".daevameter-qa-runtime")) {
		t.Fatal("fixture marker missing; refusing to modify this runtime")
	}
	if err := unzipBytes(appZip, filepath.Join(dir, "resources"), nil); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "DaevaMeter-QA.exe")
	if err := copyFile(filepath.Join(dir, "electron.exe"), file); err != nil {
		t.Fatal(err)
	}
	if err := hardenExe(file, paths{rt: dir}); err != nil {
		t.Fatal(err)
	}
	t.Log("Protected fixture prepared:", file)
}
