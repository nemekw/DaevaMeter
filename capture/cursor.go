package main

import "time"

const (
	cursorTick      = 15 * time.Millisecond
	cursorHeartbeat = time.Second
)

type cursorMsg struct {
	Shown bool `json:"shown"`
	Held  bool `json:"held"`
	Alt bool `json:"alt"`
	Btn bool `json:"btn"`
}

type cursorReporter struct {
	lastShown, lastHeld, lastAlt, lastBtn, first bool
	lastSent                                     time.Time
	tick                                         int
}

func newCursorReporter() *cursorReporter { return &cursorReporter{first: true} }

func (r *cursorReporter) reset() { *r = cursorReporter{first: true} }

func (r *cursorReporter) step(now time.Time, shown bool, anyHeld, altHeld, mouseHeld func() bool) (cursorMsg, bool) {
	r.tick++
	held, alt, btn := false, false, false
	if shown {
		held, alt = r.lastHeld, r.lastAlt
		if r.first || !r.lastShown || r.tick%2 == 0 {
			held = anyHeld()
			alt = held && altHeld != nil && altHeld()
		}
	} else if mouseHeld != nil {
		btn = r.lastBtn
		if r.first || r.lastShown || r.tick%2 == 0 {
			btn = mouseHeld()
		}
	}
	if r.first || shown != r.lastShown || held != r.lastHeld || alt != r.lastAlt || btn != r.lastBtn || now.Sub(r.lastSent) >= cursorHeartbeat {
		r.lastShown, r.lastHeld, r.lastAlt, r.lastBtn, r.first, r.lastSent = shown, held, alt, btn, false, now
		return cursorMsg{Shown: shown, Held: held, Alt: alt, Btn: btn}, true
	}
	return cursorMsg{}, false
}
