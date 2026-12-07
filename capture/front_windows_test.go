//go:build windows

package main

import "testing"

func TestOverlapPct(t *testing.T) {
	game := rect{0, 0, 1000, 1000}
	for _, c := range []struct {
		name string
		b    rect
		want int
	}{
		{"all of it", rect{-10, -10, 2000, 2000}, 100},
		{"the left half", rect{0, 0, 500, 1000}, 50},
		{"a corner", rect{900, 900, 1500, 1500}, 1},
		{"beside it", rect{1000, 0, 1500, 1000}, 0},
		{"another screen", rect{2000, 0, 3000, 1000}, 0},
		{"nothing", rect{10, 10, 10, 10}, 0},
	} {
		if got := overlapPct(game, c.b); got != c.want {
			t.Errorf("%s: %d%%, want %d%%", c.name, got, c.want)
		}
	}
	if got := overlapPct(rect{5, 5, 5, 5}, rect{0, 0, 10, 10}); got != 0 {
		t.Errorf("a game window with no size: %d%%, want 0", got)
	}
}

func TestFrontGameWithoutTheGame(t *testing.T) {
	if _, h := gameWindow(); h != 0 {
		t.Skip("the game is running on this PC")
	}
	frontGame()
}
