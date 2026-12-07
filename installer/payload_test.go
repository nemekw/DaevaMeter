package main

import (
	"archive/zip"
	"bytes"
	"path/filepath"
	"testing"
)

func zipWithMeta(t *testing.T, meta string) []byte {
	var data bytes.Buffer
	z := zip.NewWriter(&data)
	if meta != "" {
		w, err := z.Create("app-meta.json")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = w.Write([]byte(meta)); err != nil {
			t.Fatal(err)
		}
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}

func TestSameVersionOtherBuildIsNotTakenForThisOne(t *testing.T) {
	p := pathsUnder(filepath.Join(t.TempDir(), "DaevaMeter"))
	mine := zipWithMeta(t, `{"version":"2.5.2","asarSha256":"aa","helperSha256":"bb"}`)
	touch(t, filepath.Join(p.rt, "resources", "app-meta.json"), `{"version":"2.5.2","asarSha256":"aa","helperSha256":"bb"}`)
	if !payloadInstalled(p, mine) {
		t.Fatal("this Setup's own build not recognized")
	}
	touch(t, filepath.Join(p.rt, "resources", "app-meta.json"), `{"version":"2.5.2","asarSha256":"cc","helperSha256":"bb"}`)
	if payloadInstalled(p, mine) {
		t.Fatal("another build's archive taken for this one")
	}
	touch(t, filepath.Join(p.rt, "resources", "app-meta.json"), `{"version":"2.5.2","asarSha256":"aa","helperSha256":"dd"}`)
	if payloadInstalled(p, mine) {
		t.Fatal("another build's capture helper taken for this one")
	}
	touch(t, filepath.Join(p.rt, "resources", "app-meta.json"), `{broken`)
	if payloadInstalled(p, mine) {
		t.Fatal("damaged metadata must not skip repair")
	}
	if !payloadInstalled(p, zipWithMeta(t, `{"version":"2.5.2"}`)) || !payloadInstalled(p, zipWithMeta(t, "")) {
		t.Fatal("a payload without hashes must not force a repair")
	}
	if payloadInstalled(p, []byte("invalid ZIP")) {
		t.Fatal("an unreadable payload must not skip repair")
	}
}
