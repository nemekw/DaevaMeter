package main

type clickWatcher struct {
	down  []bool
	fresh bool
}

func newClickWatcher(n int) *clickWatcher { return &clickWatcher{down: make([]bool, n), fresh: true} }

func (c *clickWatcher) reset() { c.fresh = true }

func (c *clickWatcher) step(held []bool) []int {
	pressed, _ := c.stepBoth(held)
	return pressed
}

func (c *clickWatcher) stepBoth(held []bool) (pressed, released []int) {
	for i, now := range held {
		if i >= len(c.down) {
			break
		}
		if !c.fresh {
			if now && !c.down[i] {
				pressed = append(pressed, i)
			} else if !now && c.down[i] {
				released = append(released, i)
			}
		}
		c.down[i] = now
	}
	c.fresh = false
	return pressed, released
}
