//go:build windows

package main

import "testing"

func TestGrabberTakesPictures(t *testing.T) {
	g, err := newGrabber(0, 0, 64, 48)
	if err != nil {
		t.Fatal(err)
	}
	defer g.close()
	if len(g.bits) != 64*48*4 {
		t.Fatalf("%d bytes", len(g.bits))
	}
	for i := 0; i < 5; i++ {
		if ok, e := g.grab(); !ok {
			t.Skipf("no desktop to copy from here: %v", e)
		}
	}
	out := make([]byte, 64*48)
	grayFromBGRA(out, g.bits, 64, 48)
	for _, v := range out {
		if v < 16 || v > 235 {
			t.Fatalf("a grey out of range: %d", v)
		}
	}
}
