package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

func TestSetupRunningFileTellsDaevaMeterWhoIsInstalling(t *testing.T) {
	p := pathsUnder(t.TempDir())
	now := time.UnixMilli(1791141325394)
	if err := writeSetupRunning(p, 4242, now); err != nil {
		t.Fatal(err)
	}
	var got struct {
		PID       int    `json:"pid"`
		Version   string `json:"version"`
		StartedAt int64  `json:"startedAt"`
	}
	data, err := os.ReadFile(setupRunningPath(p))
	if err != nil || json.Unmarshal(data, &got) != nil {
		t.Fatalf("unreadable: %v %s", err, data)
	}
	if got.PID != 4242 || got.StartedAt != now.UnixMilli() || got.Version != version {
		t.Fatalf("got %+v", got)
	}
	if err := writeSetupRunning(p, 4243, now); err != nil {
		t.Fatal(err)
	}
	removeSetupRunning(p)
	if exists(setupRunningPath(p)) || exists(setupRunningPath(p)+".tmp") {
		t.Fatal("left behind")
	}
	removeSetupRunning(p)
}

func TestFailureTextFitsTheWindowAndSaysWhatToDo(t *testing.T) {
	inUse := fmt.Errorf("close DaevaMeter before recovery: %w", &os.LinkError{Op: "rename", Old: `C:\Users\Player\AppData\Local\DaevaMeter\runtime`, New: `C:\Users\Player\AppData\Local\DaevaMeter\runtime.failed`, Err: errors.New("The process cannot access the file because it is being used by another process.")})
	for _, c := range []struct {
		err  error
		want string
	}{
		{inUse, "files were in use"},
		{errors.New(`couldn't replace C:\x\resources (is DaevaMeter still running? quit it from the tray icon): Access is denied.`), "files were in use"},
		{errors.New("couldn't download the app runtime from GitHub (HTTP 503). Check your internet connection and try again"), "couldn't download the app runtime from GitHub (HTTP 503)"},
		{errors.New("DaevaMeter closed right after starting (exit code 1).\n\nIf you use an antivirus, it may have blocked it: allow the folder C:\\x and run Setup again"), "DaevaMeter closed right after starting (exit code 1)."},
		{errors.New(strings.Repeat("a very long reason ", 20)), "…"},
	} {
		got := failureText(c.err)
		if !strings.HasPrefix(got, "Setup didn't finish") || !strings.Contains(got, c.want) {
			t.Errorf("%v -> %q", c.err, got)
		}
		if n := len([]rune(got)); n > 210 || strings.ContainsAny(got, "\r\n") {
			t.Errorf("too long for the window (%d) or more than one paragraph: %q", n, got)
		}
	}
	if !strings.Contains(failureText(inUse), "Close DaevaMeter, then click Try again") {
		t.Error("says what to do")
	}
}
