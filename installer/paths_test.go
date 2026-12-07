package main

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestVersionLess(t *testing.T) {
	for _, c := range []struct {
		a, b string
		less bool
	}{{"1.0.9", "1.0.14", true}, {"1.0.14", "1.0.9", false}, {"1.0.14", "1.0.14", false}, {"1.1", "1.0.20", false}, {"", "1.0.0", true}, {"2.0.0", "10.0.0", true}} {
		if got := versionLess(c.a, c.b); got != c.less {
			t.Errorf("versionLess(%q,%q)=%v want %v", c.a, c.b, got, c.less)
		}
	}
}

func TestOlderSetupNeverInstallsOverANewerDaevaMeter(t *testing.T) {
	for _, c := range []struct {
		installed, mine string
		older           bool
	}{
		{"1.5.1", "1.5.0", true},
		{"1.5.10", "1.5.9", true},
		{"2.0.0", "1.9.99", true},
		{"1.5.1", "1.5.1", false},
		{"1.5.0", "1.5.1", false},
		{"", "1.5.1", false},
	} {
		if got := olderThanInstalled(c.installed, c.mine); got != c.older {
			t.Errorf("olderThanInstalled(%q, %q) = %v, want %v", c.installed, c.mine, got, c.older)
		}
	}
}

func TestSetupWindowSaysWhichVersions(t *testing.T) {
	for _, c := range []struct {
		installed, mine string
		runtime         bool
		what, button    string
	}{
		{"", "1.5.1", false, "Installs DaevaMeter v1.5.1.", "Install"},
		{"", "1.5.1", true, "Installs DaevaMeter v1.5.1 and downloads the app runtime (about 160 MB) from GitHub.", "Install"},
		{"1.4.3", "1.5.1", false, "Updates DaevaMeter from v1.4.3 to v1.5.1. Your settings and saved fights are kept.", "Update"},
		{"1.5.0", "1.5.10", true, "Updates DaevaMeter from v1.5.0 to v1.5.10 and downloads the app runtime (about 160 MB) from GitHub. Your settings and saved fights are kept.", "Update"},
		{"1.5.1", "1.5.1", false, "Repairs DaevaMeter v1.5.1. Your settings and saved fights are kept.", "Repair"},
	} {
		if got := setupWhat(c.installed, c.mine, c.runtime); got != c.what {
			t.Errorf("setupWhat(%q, %q, %v) = %q, want %q", c.installed, c.mine, c.runtime, got, c.what)
		}
		if got := setupButton(c.installed, c.mine); got != c.button {
			t.Errorf("setupButton(%q, %q) = %q, want %q", c.installed, c.mine, got, c.button)
		}
	}
	if got := setupWhat("1.5.2", "1.5.1", false); got != "DaevaMeter v1.5.2 is installed, newer than this Setup (v1.5.1). The latest Setup is on the DaevaMeter project page." {
		t.Errorf("older Setup: %q", got)
	}
}

func touch(t *testing.T, p string, data string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(data), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestMissingParts(t *testing.T) {
	dir := t.TempDir()
	p := pathsUnder(filepath.Join(dir, "DaevaMeter"))
	sc := filepath.Join(dir, "Start", "DaevaMeter.lnk")

	if m := missingParts(p, "1.0.15", false, sc); len(m) != 5 {
		t.Fatalf("empty install: %v", m)
	}

	touch(t, filepath.Join(p.rt, "electron-"+electronVersion+".txt"), electronVersion)
	for _, f := range runtimeFiles {
		touch(t, filepath.Join(p.rt, f), "x")
	}
	touch(t, p.exe, "x")
	touch(t, filepath.Join(p.app, "package.json"), `{"name":"daevameter","version":"1.0.15"}`)
	for _, f := range []string{"bin/a2cap.exe", "src/main/main.js", "src/worker/engine-worker.js"} {
		touch(t, filepath.Join(p.app, filepath.FromSlash(f)), "x")
	}
	touch(t, p.uninstaller, "x")
	touch(t, sc, "x")
	if m := missingParts(p, "1.0.15", true, sc); len(m) != 0 {
		t.Fatalf("complete install reported missing: %v", m)
	}
	if m := missingParts(p, "1.0.9", true, sc); len(m) != 0 {
		t.Fatalf("newer install reported missing: %v", m)
	}
	if m := missingParts(p, "1.0.16", true, sc); !reflect.DeepEqual(m, []string{"app 1.0.16 (installed: 1.0.15)"}) {
		t.Fatalf("older install: %v", m)
	}
	if m := missingParts(p, "1.0.15", false, sc); !reflect.DeepEqual(m, []string{"uninstall entry"}) {
		t.Fatalf("unregistered: %v", m)
	}
	os.Remove(filepath.Join(p.rt, "ffmpeg.dll"))
	os.Remove(filepath.Join(p.app, "bin", "a2cap.exe"))
	if m := missingParts(p, "1.0.15", true, sc); !reflect.DeepEqual(m, []string{"runtime", "app file " + filepath.Join("bin", "a2cap.exe")}) {
		t.Fatalf("broken install: %v", m)
	}
	if runtimeComplete(p) {
		t.Fatal("runtime with a missing file counted as complete")
	}
}

func TestMissingPartsDetectsADamagedArchiveOrHelper(t *testing.T) {
	dir := t.TempDir()
	p := pathsUnder(filepath.Join(dir, "DaevaMeter"))
	touch(t, filepath.Join(p.rt, "electron-"+electronVersion+".txt"), electronVersion)
	for _, f := range runtimeFiles {
		touch(t, filepath.Join(p.rt, f), "x")
	}
	touch(t, p.exe, "x")
	touch(t, p.uninstaller, "x")
	res := filepath.Join(p.rt, "resources")
	touch(t, filepath.Join(res, "app.asar"), "archive")
	touch(t, filepath.Join(res, "asar-integrity.json"), "[]")
	touch(t, filepath.Join(res, "bin", "a2cap.exe"), "helper")
	sum := func(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:]) }
	touch(t, filepath.Join(res, "app-meta.json"), `{"version":"1.1.1","asarSha256":"`+sum("archive")+`","helperSha256":"`+sum("helper")+`"}`)
	if m := missingParts(p, "1.1.1", true, ""); len(m) != 0 {
		t.Fatalf("intact install reported missing: %v", m)
	}
	touch(t, filepath.Join(res, "bin", "a2cap.exe"), "tampered helper")
	if m := missingParts(p, "1.1.1", true, ""); !reflect.DeepEqual(m, []string{"app file " + filepath.Join("bin", "a2cap.exe") + " (damaged)"}) {
		t.Fatalf("damaged helper: %v", m)
	}
}
