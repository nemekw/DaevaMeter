package main

import (
	"encoding/binary"
	"math"
	"testing"
)

func TestParseGrab(t *testing.T) {
	x, y, w, h, err := parseGrab("3000,100,400,450")
	if err != nil || x != 3000 || y != 100 || w != 400 || h != 450 {
		t.Fatalf("got %d %d %d %d %v", x, y, w, h, err)
	}
	if x, y, _, _, err = parseGrab("-3000,-300,200,200"); err != nil || x != -3000 || y != -300 {
		t.Fatalf("negative: %d %d %v", x, y, err)
	}
	for _, bad := range []string{"", "1,2,3", "1,2,3,4,5", "a,b,c,d", "0,0,7,100", "0,0,100,7", "0,0,5000,100", "0,0,100,5000", "200000,0,100,100"} {
		if _, _, _, _, err := parseGrab(bad); err == nil {
			t.Errorf("%q taken", bad)
		}
	}
}

func TestPutGrabHead(t *testing.T) {
	b := make([]byte, grabHead)
	putGrabHead(b, 385, 454, 1730000000123.5)
	if binary.LittleEndian.Uint32(b) != 385 || binary.LittleEndian.Uint32(b[4:]) != 454 || math.Float64frombits(binary.LittleEndian.Uint64(b[8:])) != 1730000000123.5 {
		t.Fatalf("head % x", b)
	}
}

func TestGrayFromBGRA(t *testing.T) {
	src := []byte{
		0, 0, 0, 255,
		255, 255, 255, 255,
		0, 0, 255, 255,
		0, 255, 0, 255,
		255, 0, 0, 255,
		128, 128, 128, 0,
	}
	dst := make([]byte, 6)
	grayFromBGRA(dst, src, 3, 2)
	want := []byte{16, 235, 82, 145, 41, 126}
	for i := range want {
		if d := int(dst[i]) - int(want[i]); d < -1 || d > 1 {
			t.Errorf("pixel %d: %d, want %d", i, dst[i], want[i])
		}
	}
	short := []byte{9}
	grayFromBGRA(short, src, 3, 2)
	if short[0] != 9 {
		t.Errorf("wrote into too small a place")
	}
	grayFromBGRA(dst, src[:4], 3, 2)
}
