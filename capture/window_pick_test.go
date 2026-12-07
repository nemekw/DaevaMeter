package main

import (
	"bytes"
	"encoding/binary"
	"testing"
)

func TestPickGameWindow(t *testing.T) {
	a := winCand{title: "AION 2 l A", h: 11, pid: 100, score: 3}
	b := winCand{title: "AION 2 l B", h: 22, pid: 200, score: 3}
	wiki := winCand{title: "AION2 wiki", h: 33, pid: 300, score: 1}

	if p := pickGameWindow([]winCand{wiki, a}, 0); p.h != 11 || p.count != 1 || p.preferred {
		t.Fatalf("one client: %+v", p)
	}
	if p := pickGameWindow([]winCand{b, a}, 0); p.h != 22 || p.count != 2 || p.preferred {
		t.Fatalf("two, none preferred: %+v", p)
	}
	if p := pickGameWindow([]winCand{b, a}, 100); p.h != 11 || p.pid != 100 || p.count != 2 || !p.preferred {
		t.Fatalf("two, A preferred: %+v", p)
	}
	if p := pickGameWindow([]winCand{b, a}, 999); p.h != 22 || p.preferred {
		t.Fatalf("reducer's pid: %+v", p)
	}
	if p := pickGameWindow([]winCand{a, wiki}, 300); p.h != 11 || p.preferred {
		t.Fatalf("a title alone: %+v", p)
	}
}

func TestPreferPidCommand(t *testing.T) {
	defer preferPid.Store(0)
	cmd := func(b ...byte) []byte {
		h := make([]byte, 4)
		binary.LittleEndian.PutUint32(h, uint32(len(b)))
		return append(h, b...)
	}
	readCommands(bytes.NewReader(cmd(cmdPreferPid, 0x39, 0x30, 0, 0)))
	if got := preferPid.Load(); got != 0x3039 {
		t.Fatalf("prefer pid %d", got)
	}
}
