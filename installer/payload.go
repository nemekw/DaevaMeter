package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
)

func payloadMeta(data []byte) (b []byte, ok bool) {
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, false
	}
	for _, f := range r.File {
		if f.Name != "app-meta.json" {
			continue
		}
		reader, err := f.Open()
		if err != nil {
			return nil, false
		}
		b, err := io.ReadAll(io.LimitReader(reader, 8193))
		reader.Close()
		if err != nil || len(b) > 8192 {
			return nil, false
		}
		return b, true
	}
	return nil, true
}

type appHashes struct{ AsarSha256, HelperSha256 string }

func hashesOf(b []byte) appHashes {
	var h appHashes
	if json.Unmarshal(b, &h) != nil {
		return appHashes{}
	}
	return h
}

func payloadInstalled(p paths, data []byte) bool {
	b, ok := payloadMeta(data)
	if !ok {
		return false
	}
	want := hashesOf(b)
	if want.AsarSha256 == "" || want.HelperSha256 == "" {
		return true
	}
	have, err := os.ReadFile(filepath.Join(p.rt, "resources", "app-meta.json"))
	if err != nil {
		return false
	}
	got := hashesOf(have)
	return got.AsarSha256 == want.AsarSha256 && got.HelperSha256 == want.HelperSha256
}
