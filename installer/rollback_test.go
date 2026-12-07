package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestRuntimeRollbackPreservesUserData(t *testing.T) {
	p := pathsUnder(filepath.Join(t.TempDir(), "DaevaMeter"))
	touch(t, p.exe, "old exe")
	touch(t, filepath.Join(p.rt, "resources", "app.asar"), "old app")
	touch(t, filepath.Join(p.base, "settings.json"), "user settings")
	if err := beginUpdate(p); err != nil {
		t.Fatal(err)
	}
	os.Remove(p.exe)
	touch(t, p.exe, "new exe")
	os.Remove(filepath.Join(p.rt, "resources", "app.asar"))
	touch(t, filepath.Join(p.rt, "resources", "app.asar"), "damaged new app")
	if err := rollbackUpdate(p); err != nil {
		t.Fatal(err)
	}
	for file, want := range map[string]string{p.exe: "old exe", filepath.Join(p.rt, "resources", "app.asar"): "old app", filepath.Join(p.base, "settings.json"): "user settings"} {
		b, e := os.ReadFile(file)
		if e != nil || string(b) != want {
			t.Fatalf("%s = %q (%v)", file, b, e)
		}
	}
	if exists(pendingUpdate(p)) {
		t.Fatal("recovery journal remained")
	}
	if err := beginUpdate(p); err != nil {
		t.Fatal(err)
	}
	if !exists(filepath.Join(p.base, "runtime.rollback", "resources", "app.asar")) {
		t.Fatal("previous version backup missing during the update")
	}
	if err := finishUpdate(p); err != nil {
		t.Fatal(err)
	}
	if exists(pendingUpdate(p)) {
		t.Fatal("journal left after a finished update")
	}
	if !exists(filepath.Join(p.base, "runtime.rollback")) {
		t.Fatal("previous version backup lost")
	}
	for file, want := range map[string]string{p.exe: "old exe", filepath.Join(p.base, "settings.json"): "user settings"} {
		if b, e := os.ReadFile(file); e != nil || string(b) != want {
			t.Fatalf("%s = %q (%v)", file, b, e)
		}
	}
}

func TestFinishedUpdateDropsTheOldReadmeAndSource(t *testing.T) {
	p := pathsUnder(filepath.Join(t.TempDir(), "DaevaMeter"))
	touch(t, p.exe, "old exe")
	touch(t, filepath.Join(p.rt, "resources", "app.asar"), "old app")
	touch(t, filepath.Join(p.rt, "resources", "README.txt"), "how it works")
	touch(t, filepath.Join(p.rt, "resources", "capture-src", "main.go"), "package main")
	if err := beginUpdate(p); err != nil {
		t.Fatal(err)
	}
	old := filepath.Join(p.base, "runtime.rollback", "resources")
	if !exists(filepath.Join(old, "README.txt")) {
		t.Fatal("the copy is whole while the update goes on")
	}
	if err := finishUpdate(p); err != nil {
		t.Fatal(err)
	}
	if exists(filepath.Join(old, "README.txt")) || exists(filepath.Join(old, "capture-src")) {
		t.Fatal("the old readme or source left in the previous version's copy")
	}
	if b, e := os.ReadFile(filepath.Join(old, "app.asar")); e != nil || string(b) != "old app" {
		t.Fatalf("the previous version's app = %q (%v)", b, e)
	}
	q := pathsUnder(filepath.Join(t.TempDir(), "DaevaMeter"))
	if err := finishUpdate(q); err != nil {
		t.Fatal(err)
	}
}

func TestUnusableRecoveryJournalDoesNotBlockInstalls(t *testing.T) {
	for name, prepare := range map[string]func(p paths){
		"backup already restored": func(p paths) { touch(t, pendingUpdate(p), `{"hadRuntime":true}`) },
		"damaged journal":         func(p paths) { touch(t, pendingUpdate(p), ``) },
	} {
		t.Run(name, func(t *testing.T) {
			p := pathsUnder(filepath.Join(t.TempDir(), "DaevaMeter"))
			touch(t, filepath.Join(p.rt, "resources", "app.asar"), "current app")
			touch(t, filepath.Join(p.base, "settings.json"), "user settings")
			prepare(p)
			if err := rollbackUpdate(p); !errors.Is(err, errNothingToRestore) {
				t.Fatalf("rollback: %v", err)
			}
			if err := beginUpdate(p); err != nil {
				t.Fatalf("install refused: %v", err)
			}
			if !exists(filepath.Join(p.base, "runtime.rollback", "resources", "app.asar")) || !exists(pendingUpdate(p)) {
				t.Fatal("new update was not prepared")
			}
			if b, _ := os.ReadFile(filepath.Join(p.base, "settings.json")); string(b) != "user settings" {
				t.Fatal("user data touched")
			}
		})
	}
}

func TestSuccessfulRollbackRemovesTheFailedVersion(t *testing.T) {
	p := pathsUnder(filepath.Join(t.TempDir(), "DaevaMeter"))
	touch(t, filepath.Join(p.rt, "resources", "app.asar"), "old app")
	if err := beginUpdate(p); err != nil {
		t.Fatal(err)
	}
	os.Remove(filepath.Join(p.rt, "resources", "app.asar"))
	touch(t, filepath.Join(p.rt, "resources", "app.asar"), "broken new app")
	if err := rollbackUpdate(p); err != nil {
		t.Fatal(err)
	}
	if exists(filepath.Join(p.base, "runtime.failed")) || exists(pendingUpdate(p)) {
		t.Fatal("leftovers after a successful rollback")
	}
	if b, _ := os.ReadFile(filepath.Join(p.rt, "resources", "app.asar")); string(b) != "old app" {
		t.Fatalf("not restored: %q", b)
	}
}
