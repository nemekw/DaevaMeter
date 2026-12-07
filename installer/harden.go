package main

import (
	"bytes"
	"fmt"
	"io"
	"os"
)

func hardenFuses(file string) error {
	f, err := os.OpenFile(file, os.O_RDWR, 0)
	if err != nil {
		return err
	}
	defer f.Close()
	sentinel := []byte("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX")
	buffer := make([]byte, 4*1024*1024+len(sentinel)-1)
	var offset int64
	var found []int64
	for {
		n, e := f.ReadAt(buffer, offset)
		for at := 0; at < n; {
			i := bytes.Index(buffer[at:n], sentinel)
			if i < 0 {
				break
			}
			pos := offset + int64(at+i)
			if len(found) == 0 || found[len(found)-1] != pos {
				found = append(found, pos)
			}
			at += i + len(sentinel)
		}
		if e == io.EOF {
			break
		}
		if e != nil {
			return e
		}
		offset += 4 * 1024 * 1024
	}
	if len(found) != 1 {
		return fmt.Errorf("unexpected Electron fuse table count: %d", len(found))
	}
	header := make([]byte, 2)
	pos := found[0] + int64(len(sentinel))
	if _, err = f.ReadAt(header, pos); err != nil {
		return err
	}
	if header[0] != 1 || header[1] < 6 {
		return fmt.Errorf("unsupported Electron fuse format")
	}
	wire := make([]byte, int(header[1]))
	if _, err = f.ReadAt(wire, pos+2); err != nil {
		return err
	}
	for i := 0; i < 6; i++ {
		if wire[i] != '0' && wire[i] != '1' {
			return fmt.Errorf("required Electron fuse %d is unavailable", i)
		}
	}
	copy(wire, []byte("010011"))
	if _, err = f.WriteAt(wire, pos+2); err != nil {
		return err
	}
	return f.Sync()
}
