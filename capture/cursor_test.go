package main

import (
	"encoding/json"
	"testing"
	"time"
)

type cursorRig struct {
	r       *cursorReporter
	now     time.Time
	keyDown bool
	scans   int
	altDown bool
	altLook int
	btnDown bool
	btnLook int
	sent    []cursorMsg
}

func newCursorRig() *cursorRig {
	return &cursorRig{r: newCursorReporter(), now: time.Date(2026, 10, 2, 12, 0, 0, 0, time.UTC)}
}

func (g *cursorRig) look(shown bool) (cursorMsg, bool) {
	g.now = g.now.Add(cursorTick)
	m, ok := g.r.step(g.now, shown, func() bool { g.scans++; return g.keyDown }, func() bool { g.altLook++; return g.altDown }, func() bool { g.btnLook++; return g.btnDown })
	if ok {
		g.sent = append(g.sent, m)
	}
	return m, ok
}

func (g *cursorRig) lookFor(d time.Duration, shown bool) {
	for t := time.Duration(0); t < d; t += cursorTick {
		g.look(shown)
	}
}

func TestCursorFirstLookReportsAtOnce(t *testing.T) {
	g := newCursorRig()
	m, ok := g.look(false)
	if !ok || m.Shown || m.Held {
		t.Fatalf("first look must report the state at once, got %+v %v", m, ok)
	}
	if g.scans != 0 {
		t.Fatal("keys must not be looked at while the cursor is hidden")
	}
}

func TestCursorSteadyPlayIsQuietAndCheap(t *testing.T) {
	g := newCursorRig()
	g.look(false)
	g.sent = nil
	g.keyDown = true
	g.lookFor(10*time.Second, false)
	if g.scans != 0 {
		t.Fatalf("keys looked at %d times during hidden-cursor play; want 0", g.scans)
	}
	if n := len(g.sent); n < 9 || n > 11 {
		t.Fatalf("got %d reports in 10s of play; want ~10 heartbeats", n)
	}
	for _, m := range g.sent {
		if m.Shown || m.Held {
			t.Fatalf("heartbeat during play reported %+v", m)
		}
	}
}

func TestCursorAppearingIsReportedWithAFreshKeyLook(t *testing.T) {
	for _, held := range []bool{false, true} {
		g := newCursorRig()
		g.lookFor(200*time.Millisecond, false)
		g.keyDown = held
		before := g.scans
		m, ok := g.look(true)
		if !ok || !m.Shown || m.Held != held {
			t.Fatalf("held=%v: cursor appearing must be reported at once with the keys as they are now, got %+v %v", held, m, ok)
		}
		if g.scans != before+1 {
			t.Fatalf("held=%v: the keys must be looked at on the very look the cursor appears", held)
		}
	}
}

func TestCursorHeldShowCursorKeyIsReported(t *testing.T) {
	g := newCursorRig()
	g.look(false)
	g.keyDown = true
	m, ok := g.look(true)
	if !ok || !m.Shown || !m.Held {
		t.Fatalf("held must be reported at once, got %+v %v", m, ok)
	}
	g.lookFor(500*time.Millisecond, true)
	g.keyDown = false
	m, ok = g.look(false)
	if !ok || m.Shown || m.Held {
		t.Fatalf("hidden: nothing held, got %+v", m)
	}
}

func TestCursorHeldChangesWhileShownAreReported(t *testing.T) {
	g := newCursorRig()
	g.look(true)
	g.sent = nil
	g.keyDown = true
	g.lookFor(60*time.Millisecond, true)
	g.keyDown = false
	g.lookFor(60*time.Millisecond, true)
	if len(g.sent) != 2 || !g.sent[0].Held || g.sent[1].Held {
		t.Fatalf("a click must be reported as held then released, got %+v", g.sent)
	}
	g.scans = 0
	g.lookFor(300*time.Millisecond, true)
	if g.scans < 9 || g.scans > 11 {
		t.Fatalf("scanned %d times in 20 looks; want every other look", g.scans)
	}
}

func TestCursorHidingReportsNothingHeld(t *testing.T) {
	g := newCursorRig()
	g.keyDown = true
	g.look(true)
	m, ok := g.look(false)
	if !ok || m.Shown || m.Held {
		t.Fatalf("hiding must be reported at once as hidden & nothing held, got %+v %v", m, ok)
	}
}

func TestCursorHeartbeatWhileShown(t *testing.T) {
	g := newCursorRig()
	g.look(true)
	g.sent = nil
	g.lookFor(3*time.Second, true)
	if n := len(g.sent); n < 2 || n > 4 {
		t.Fatalf("got %d reports in 3s of an open menu; want ~3 heartbeats", n)
	}
}

func TestCursorResetReportsAfresh(t *testing.T) {
	g := newCursorRig()
	g.look(true)
	g.look(true)
	g.r.reset()
	if _, ok := g.look(true); !ok {
		t.Fatal("after watching restarts, the first look must report even if nothing changed")
	}
}

func TestCursorMessageJSON(t *testing.T) {
	b, _ := json.Marshal(cursorMsg{Shown: true, Held: false})
	if string(b) != `{"shown":true,"held":false,"alt":false,"btn":false}` {
		t.Fatalf("the meter reads {shown, held, alt, btn}; got %s", b)
	}
}

func TestCursorAltHeldIsReported(t *testing.T) {
	g := newCursorRig()
	g.look(true)
	g.sent = nil
	g.keyDown, g.altDown = true, true
	g.lookFor(30*time.Millisecond, true)
	if len(g.sent) != 1 || !g.sent[0].Held || !g.sent[0].Alt {
		t.Fatalf("Alt held must be reported (held and alt), got %+v", g.sent)
	}
	g.altDown = false
	g.lookFor(30*time.Millisecond, true)
	if len(g.sent) != 2 || !g.sent[1].Held || g.sent[1].Alt {
		t.Fatalf("Alt let go with another key held: held, not alt, got %+v", g.sent)
	}
	g.keyDown = false
	g.altLook = 0
	g.lookFor(300*time.Millisecond, true)
	if g.altLook != 0 {
		t.Fatalf("with nothing held, Alt must not be looked at (looked %d times)", g.altLook)
	}
	g.keyDown, g.altDown = true, true
	m, ok := g.look(false)
	if !ok || m.Alt || m.Held {
		t.Fatalf("hidden: never alt, got %+v %v", m, ok)
	}
	if g.altLook != 0 {
		t.Fatal("Alt must not be looked at while the cursor is hidden")
	}
}

func TestCursorAppearingWithAltReportsAlt(t *testing.T) {
	g := newCursorRig()
	g.lookFor(100*time.Millisecond, false)
	g.keyDown, g.altDown = true, true
	m, ok := g.look(true)
	if !ok || !m.Shown || !m.Held || !m.Alt {
		t.Fatalf("the cursor brought up by Alt: shown, held and alt at once, got %+v %v", m, ok)
	}
}

func TestCursorHiddenWithAButtonHeldIsReported(t *testing.T) {
	g := newCursorRig()
	g.look(false)
	g.sent = nil
	g.btnDown = true
	g.lookFor(30*time.Millisecond, false)
	if len(g.sent) != 1 || g.sent[0].Shown || !g.sent[0].Btn || g.sent[0].Held {
		t.Fatalf("a button held while hidden must be reported (btn), got %+v", g.sent)
	}
	g.btnDown = false
	g.lookFor(30*time.Millisecond, false)
	if len(g.sent) != 2 || g.sent[1].Btn {
		t.Fatalf("let go: reported, got %+v", g.sent)
	}
	if g.scans != 0 {
		t.Fatalf("the keys must not be looked at while the cursor is hidden (looked %d times)", g.scans)
	}
	g.btnLook = 0
	g.lookFor(300*time.Millisecond, false)
	if g.btnLook < 9 || g.btnLook > 11 {
		t.Fatalf("buttons looked at %d times in 20 looks; want every other look", g.btnLook)
	}
}

func TestCursorShownNeverReportsBtn(t *testing.T) {
	g := newCursorRig()
	g.btnDown = true
	g.keyDown = true
	m, ok := g.look(true)
	if !ok || m.Btn || !m.Held {
		t.Fatalf("shown: held, never btn, got %+v", m)
	}
	if g.btnLook != 0 {
		t.Fatal("the mouse buttons must not be looked at while the cursor shows")
	}
}
