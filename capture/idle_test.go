package main

import "testing"

func TestGameIdle(t *testing.T) {
	defer gameGoneSince.Store(0)
	gameGoneSince.Store(0)
	if gameIdle(1_000_000) {
		t.Fatal("never idle before a look said none")
	}
	gameGoneSince.Store(1_000_000)
	if gameIdle(1_000_000 + gameIdleAfterMs - 1) {
		t.Fatal("not idle yet")
	}
	if !gameIdle(1_000_000 + gameIdleAfterMs) {
		t.Fatal("idle after the wait")
	}
	gameGoneSince.Store(0)
	if gameIdle(9_000_000) {
		t.Fatal("a game seen: at once not idle")
	}
}
