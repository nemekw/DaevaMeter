package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func setupRunningPath(p paths) string { return filepath.Join(p.base, "setup-running.json") }

func writeSetupRunning(p paths, pid int, now time.Time) error {
	data, _ := json.Marshal(struct {
		PID       int    `json:"pid"`
		Version   string `json:"version"`
		StartedAt int64  `json:"startedAt"`
	}{pid, version, now.UnixMilli()})
	if err := os.MkdirAll(p.base, 0o755); err != nil {
		return err
	}
	tmp := setupRunningPath(p) + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, setupRunningPath(p)); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

func removeSetupRunning(p paths) {
	os.Remove(setupRunningPath(p))
	os.Remove(setupRunningPath(p) + ".tmp")
}

func failureText(err error) string {
	if err == nil {
		return "Setup didn't finish."
	}
	if filesInUse(err) {
		return "Setup didn't finish: some of DaevaMeter's files were in use (DaevaMeter itself, its capture helper, or an antivirus scanning them). Close DaevaMeter, then click Try again."
	}
	msg := strings.TrimSpace(err.Error())
	if i := strings.IndexAny(msg, "\r\n"); i >= 0 {
		msg = strings.TrimSpace(msg[:i])
	}
	if r := []rune(msg); len(r) > 150 {
		msg = strings.TrimSpace(string(r[:147])) + "…"
	}
	return "Setup didn't finish: " + msg
}

func filesInUse(err error) bool {
	var errno syscall.Errno
	if errors.As(err, &errno) && (errno == 5 || errno == 32 || errno == 33) {
		return true
	}
	s := strings.ToLower(err.Error())
	return strings.Contains(s, "being used by another process") || strings.Contains(s, "access is denied") ||
		strings.Contains(s, "still running")
}
