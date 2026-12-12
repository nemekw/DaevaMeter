package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

var renameFn = os.Rename

var errNothingToRestore = errors.New("nothing to restore")

func pendingUpdate(p paths) string { return filepath.Join(p.base, "update-pending.json") }

func runtimeLeftovers(p paths) []string {
	return []string{p.rt + ".new", p.rt + ".old", filepath.Join(p.base, "runtime.rollback"),
		filepath.Join(p.base, "runtime.rollback.new"), filepath.Join(p.base, "runtime.failed")}
}

func beginUpdate(p paths) error {
	if exists(pendingUpdate(p)) {
		if err := rollbackUpdate(p); err != nil {
			if !errors.Is(err, errNothingToRestore) {
				return err
			}
			if err := os.Remove(pendingUpdate(p)); err != nil && !os.IsNotExist(err) {
				return err
			}
		}
	}
	backup := filepath.Join(p.base, "runtime.rollback")
	stage := backup + ".new"
	if err := os.RemoveAll(stage); err != nil {
		return err
	}
	had := exists(p.rt)
	if had {
		err := filepath.WalkDir(p.rt, func(source string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if entry.Type()&os.ModeSymlink != 0 {
				return fmt.Errorf("runtime contains a symbolic link: %s", source)
			}
			relative, err := filepath.Rel(p.rt, source)
			if err != nil {
				return err
			}
			destination := filepath.Join(stage, relative)
			if entry.IsDir() {
				return os.MkdirAll(destination, 0755)
			}
			if err := os.Link(source, destination); err == nil {
				return nil
			}
			in, err := os.Open(source)
			if err != nil {
				return err
			}
			defer in.Close()
			out, err := os.OpenFile(destination, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
			if err != nil {
				return err
			}
			_, err = io.Copy(out, in)
			closeErr := out.Close()
			if err != nil {
				return err
			}
			return closeErr
		})
		if err != nil {
			return fmt.Errorf("could not preserve previous runtime: %w", err)
		}
		if err := os.RemoveAll(backup); err != nil {
			return err
		}
		if err := renameFn(stage, backup); err != nil {
			return err
		}
	}
	return writeJournal(p, had)
}

func writeJournal(p paths, had bool) error {
	data, _ := json.Marshal(struct {
		HadRuntime bool `json:"hadRuntime"`
	}{had})
	tmp := pendingUpdate(p) + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(tmp)
		return err
	}
	return renameFn(tmp, pendingUpdate(p))
}

func freshInstall(p paths) bool {
	data, err := os.ReadFile(pendingUpdate(p))
	if err != nil {
		return false
	}
	var journal struct {
		HadRuntime bool `json:"hadRuntime"`
	}
	return json.Unmarshal(data, &journal) == nil && !journal.HadRuntime
}

func rollbackUpdate(p paths) error {
	data, err := os.ReadFile(pendingUpdate(p))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var journal struct {
		HadRuntime bool `json:"hadRuntime"`
	}
	if json.Unmarshal(data, &journal) != nil {
		return fmt.Errorf("the update recovery journal is damaged: %w", errNothingToRestore)
	}
	failed := filepath.Join(p.base, "runtime.failed")
	if journal.HadRuntime {
		backup := filepath.Join(p.base, "runtime.rollback")
		if !exists(backup) {
			return fmt.Errorf("the previous version's backup is missing: %w", errNothingToRestore)
		}
		if err := os.RemoveAll(failed); err != nil {
			return err
		}
		if exists(p.rt) {
			if err := renameFn(p.rt, failed); err != nil {
				return fmt.Errorf("close DaevaMeter before recovery: %w", err)
			}
		}
		if err := renameFn(backup, p.rt); err != nil {
			renameFn(failed, p.rt)
			return err
		}
	}
	if err := os.Remove(pendingUpdate(p)); err != nil {
		return err
	}
	os.RemoveAll(failed)
	return nil
}
func finishUpdate(p paths) error {
	old := filepath.Join(p.base, "runtime.rollback", "resources")
	os.Remove(filepath.Join(old, "README.txt"))
	os.RemoveAll(filepath.Join(old, "capture-src"))
	err := os.Remove(pendingUpdate(p))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}
