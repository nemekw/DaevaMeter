package main

import (
	"reflect"
	"testing"
)

func TestClickWatcherReportsEachPressOnce(t *testing.T) {
	c := newClickWatcher(3)
	if p := c.step([]bool{false, false, false}); len(p) != 0 {
		t.Fatalf("nothing held: %v", p)
	}
	if p := c.step([]bool{true, false, true}); !reflect.DeepEqual(p, []int{0, 2}) {
		t.Fatalf("left and middle pressed: %v", p)
	}
	if p := c.step([]bool{true, false, true}); len(p) != 0 {
		t.Fatalf("still held: no press again: %v", p)
	}
	c.step([]bool{false, false, false})
	if p := c.step([]bool{true, false, false}); !reflect.DeepEqual(p, []int{0}) {
		t.Fatalf("let go and pressed again: %v", p)
	}
}

func TestClickWatcherHeldAsWatchingStartsIsNoPress(t *testing.T) {
	c := newClickWatcher(3)
	if p := c.step([]bool{true, true, false}); len(p) != 0 {
		t.Fatalf("held as watching started: %v", p)
	}
	if p := c.step([]bool{true, true, false}); len(p) != 0 {
		t.Fatalf("still held: %v", p)
	}
	c.step([]bool{false, true, false})
	if p := c.step([]bool{true, true, false}); !reflect.DeepEqual(p, []int{0}) {
		t.Fatalf("left let go and pressed again (right still held from before): %v", p)
	}
	c.reset()
	if p := c.step([]bool{true, false, false}); len(p) != 0 {
		t.Fatalf("held as watching started again: %v", p)
	}
	if p := c.step([]bool{true, false, true}); !reflect.DeepEqual(p, []int{2}) {
		t.Fatalf("a new press after the first look: %v", p)
	}
}

func TestClickWatcherReportsEachReleaseOnce(t *testing.T) {
	c := newClickWatcher(3)
	c.step([]bool{false, false, false})
	if p, r := c.stepBoth([]bool{true, false, false}); !reflect.DeepEqual(p, []int{0}) || len(r) != 0 {
		t.Fatalf("pressed: %v %v", p, r)
	}
	if p, r := c.stepBoth([]bool{true, false, false}); len(p) != 0 || len(r) != 0 {
		t.Fatalf("held: %v %v", p, r)
	}
	if p, r := c.stepBoth([]bool{false, false, false}); len(p) != 0 || !reflect.DeepEqual(r, []int{0}) {
		t.Fatalf("let go: %v %v", p, r)
	}
	if p, r := c.stepBoth([]bool{false, false, false}); len(p) != 0 || len(r) != 0 {
		t.Fatalf("still up: %v %v", p, r)
	}
	c.reset()
	if p, r := c.stepBoth([]bool{false, false, false}); len(p) != 0 || len(r) != 0 {
		t.Fatalf("let go while watching was off is no release: %v %v", p, r)
	}
}
