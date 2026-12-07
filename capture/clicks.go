package main

type clickWatcher struct {
	down  []bool
	fresh bool
}

func newClickWatcher(n int) *clickWatcher { return &clickWatcher{down: make([]bool, n), fresh: true} }

func (c *clickWatcher) reset() { c.fresh = true }

func (c *clickWatcher) step(held []bool) []int {
	var pressed []int
	for i, now := range held {
		if i >= len(c.down) {
			break
		}
		if now && !c.down[i] && !c.fresh {
			pressed = append(pressed, i)
		}
		c.down[i] = now
	}
	c.fresh = false
	return pressed
}
