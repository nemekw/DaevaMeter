package main

import (
	"testing"
	"time"
)

func TestFpsOf(t *testing.T) {
	for _, c := range []struct {
		n    int64
		d    time.Duration
		want int
	}{
		{144, time.Second, 144},
		{60, 1010 * time.Millisecond, 59},
		{0, time.Second, 0},
		{5, 0, 0},
		{-3, time.Second, 0},
		{100000, time.Second, 0},
	} {
		if got := fpsOf(c.n, c.d); got != c.want {
			t.Errorf("fpsOf(%d, %v) = %d, want %d", c.n, c.d, got, c.want)
		}
	}
}

func TestRequestFpsKeepsTheLastWord(t *testing.T) {
	for len(fpsKick) > 0 {
		<-fpsKick
	}
	requestFps(true)
	requestFps(false)
	requestFps(true)
	requestFps(false)
	if len(fpsKick) != 1 {
		t.Fatalf("kicks waiting: %d, want 1", len(fpsKick))
	}
	<-fpsKick
	if fpsWanted.Load() {
		t.Fatal("the last word was off")
	}
}
