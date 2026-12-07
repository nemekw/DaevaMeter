'use strict';

const MENU_DEBOUNCE = 250;
const MENU_EXIT = 300;
const QUICK_KEY_MS = 1000, RELEASE_GRACE = 150;
const STUCK_MS = 5 * 60000;
const STALE_MS = 3000;

const AION2_CONFIRM = 15000;
const AION1_CONFIRM = 12000;
const MODES = new Set(['unknown', 'aion2', 'aion1']);

class MenuDetector {
  constructor(o = {}) {
    this.enabled = o.enabled !== false;
    this.mode = MODES.has(o.mode) ? o.mode : 'unknown';
    this.onMode = o.onMode || (() => {});
    this.onChange = o.onChange || (() => {});

    this.gameInFront = false;
    this.dealingDamage = false;
    this.popOpen = false;
    this.keysHidden = false;
    this.overOwn = false;
    this.cursorShown = false;
    this.held = false;
    this.alt = false;
    this.altSince = 0;
    this.btn = false;
    this.parked = true;

    this.cursorShownAt = 0;
    this.cursorHiddenAt = 0;
    this.lastReportAt = 0;
    this.heldSince = 0;
    this.releasedAt = 0;
    this.idleSince = 0;

    this.state = 'play';
    this.menuOpen = false;

    this._a2 = 0;
    this._a1 = 0;
    this._lastLearn = 0;
  }

  setEnabled(on, now = Date.now()) { this.enabled = !!on; this._evaluate(now); }
  setGameInFront(on, now = Date.now()) {
    on = !!on;
    if (on !== this.gameInFront) { this.gameInFront = on; this._lastLearn = now; }
    this._evaluate(now);
  }
  setDealingDamage(on, now = Date.now()) { this.dealingDamage = !!on; this._evaluate(now); }
  setPopOpen(on, now = Date.now()) { this.popOpen = !!on; this._evaluate(now); }
  setKeysHidden(on, now = Date.now()) { on = !!on; if (on === this.keysHidden) return; this.keysHidden = on; this._evaluate(now); }
  setOverOwn(on, now = Date.now()) { on = !!on; if (on === this.overOwn) return; this.overOwn = on; this._evaluate(now); }
  setParked(on, now = Date.now()) { on = !!on; if (on === this.parked) return; this.parked = on; this._evaluate(now); }

  cursor(ev, now = Date.now()) {
    const shown = !!(ev && ev.shown);
    const held = !!(ev && ev.held);
    const alt = shown && held && !!(ev && ev.alt);
    this.btn = !shown && !!(ev && ev.btn);
    const appeared = shown && !this.cursorShown;
    this.lastReportAt = now;
    if (shown !== this.cursorShown) {
      this.cursorShown = shown;
      if (shown) this.cursorShownAt = now; else this.cursorHiddenAt = now;
    }
    if (held !== this.held) { this.held = held; if (held) this.heldSince = now; else this.releasedAt = now; } else if (held && appeared) this.heldSince = now;
    if (alt !== this.alt) { this.alt = alt; if (alt) this.altSince = now; } else if (alt && appeared) this.altSince = now;
    this._evaluate(now);
  }

  resetCursor(now = Date.now()) {
    this.cursorShown = false;
    this.held = false;
    this.alt = false;
    this.altSince = 0;
    this.btn = false;
    this.heldSince = 0;
    this.idleSince = 0;
    this.cursorHiddenAt = now;
    this.lastReportAt = 0;
    this.state = 'play';
    this._evaluate(now);
  }

  live(now = Date.now()) { return this.lastReportAt > 0 && now - this.lastReportAt <= STALE_MS; }

  tick(now = Date.now()) { this._evaluate(now); }

  _peek(now) {
    return this.held && now - this.heldSince < STUCK_MS;
  }

  _altPeek(now) {
    return this.alt && this.cursorShown && now - this.altSince < STUCK_MS;
  }

  _evaluate(now) {
    this._learn(now);

    if (!this.live(now)) {
      this.state = 'play';
      this.idleSince = 0;
      return this._output(false, 'no cursor reports');
    }

    if (this.popOpen) {
      this.state = 'play';
      this.idleSince = 0;
      return this._output(false, 'own menu');
    }

    if (this.overOwn && this.cursorShown) {
      this.state = 'play';
      this.idleSince = 0;
      return this._output(false, 'cursor over the meter');
    }

    if (this._altPeek(now)) {
      this.state = 'play';
      this.idleSince = 0;
      return this._output(false, 'Alt held');
    }

    if (!this.cursorShown) {
      this.idleSince = 0;
      if (this.state === 'menu' && now - this.cursorHiddenAt < MENU_EXIT) {
        return this._output(true, 'menu, cursor briefly hidden');
      }
      if (this.state === 'menu' && !this.parked) return this._output(true, 'menu, the game’s own pointer');
      this.state = 'play';
      return this._output(false, 'cursor hidden (gameplay)');
    }

    if (this.state === 'menu') {
      return this._output(true, 'menu open');
    }
    if (this._peek(now)) {
      this.idleSince = 0;
      return this._output(false, 'cursor shown, key held (peek)');
    }

    if (!this.idleSince) this.idleSince = now - this.releasedAt < 50 && now - this.cursorShownAt <= QUICK_KEY_MS ? Math.max(this.cursorShownAt, now - (MENU_DEBOUNCE - RELEASE_GRACE)) : now;
    if (now - this.idleSince >= MENU_DEBOUNCE) {
      this.state = 'menu';
      return this._output(true, 'cursor shown, idle (menu)');
    }
    return this._output(false, 'cursor shown, settling');
  }

  _output(open, reason) {
    const want = !!open && this.enabled && this.mode === 'aion2' && this.gameInFront && !this.keysHidden;
    if (want !== this.menuOpen) {
      this.menuOpen = want;
      const why = want || !open ? reason : !this.enabled ? 'option turned off' : this.mode !== 'aion2' ? `control mode ${this.mode}` : !this.gameInFront ? 'game not in front' : 'keys hidden by Windows';
      this.onChange(want, why);
    }
    return want;
  }

  _learn(now) {
    if (!this._lastLearn) { this._lastLearn = now; return; }
    let dt = now - this._lastLearn;
    this._lastLearn = now;
    if (dt <= 0) return;
    if (dt > 1000) dt = 1000;

    if (!this.gameInFront || !this.live(now)) {
      this._a2 = Math.max(0, this._a2 - dt * 0.05);
      this._a1 = Math.max(0, this._a1 - dt * 0.05);
      return;
    }

    const a2 = !this.cursorShown && !this.btn && this.parked;
    const steering = !this.cursorShown && this.btn;
    const a1 = this.cursorShown && !this.overOwn && this.dealingDamage && !this._altPeek(now) && !this.keysHidden;
    if (a2) {
      this._a2 += dt;
      this._a1 = Math.max(0, this._a1 - dt);
    } else if (steering) {
    } else if (a1) {
      this._a1 += dt;
      this._a2 = Math.max(0, this._a2 - dt);
    } else {
      this._a1 = Math.max(0, this._a1 - dt);
      this._a2 = Math.max(0, this._a2 - dt * 0.02);
    }
    this._a2 = Math.min(this._a2, AION2_CONFIRM * 2);
    this._a1 = Math.min(this._a1, AION1_CONFIRM * 2);

    if (this._a2 >= AION2_CONFIRM && this.mode !== 'aion2') { this._a1 = 0; this._setMode('aion2'); }
    else if (this._a1 >= AION1_CONFIRM && this.mode !== 'aion1') { this._a2 = 0; this._setMode('aion1'); }
  }

  _setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.onMode(mode);
    this._output(this.state === 'menu', 'control mode learned: ' + mode);
  }

  diag() {
    if (!this.enabled) return 'off';
    if (this.keysHidden) return 'paused: Windows hides held keys from DaevaMeter this session';
    const mode = this.mode === 'aion2' ? 'AION 2 mode' : this.mode === 'aion1' ? 'AION 1 mode (feature off)' : 'learning control mode…';
    const cur = this.cursorShown ? 'cursor shown' : 'cursor hidden';
    const where = this.popOpen ? 'own menu' : this.menuOpen ? 'GAME MENU → meter hidden' : 'gameplay';
    return `${mode} · ${cur} · ${where}`;
  }
}

module.exports = { MenuDetector };
