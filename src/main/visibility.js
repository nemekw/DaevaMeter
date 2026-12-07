'use strict';

const NEUTRAL_CLASSES = new Set(['Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'NotifyIconOverflowWindow',
  'TopLevelWindowForOverflowXamlIsland', '#32768', 'MultitaskingViewFrame', 'XamlExplorerHostIslandWindow',
  'ForegroundStaging', 'TaskSwitcherWnd', 'TaskSwitcherOverlayWnd', '']);
const FOCUS_WAIT_MS = 5000;
const UNRECOGNISED_MS = 60000;

class Visibility {
  constructor({ ownPid = 0, waitingForGame = false, now = Date.now() } = {}) {
    this.ownPid = ownPid;
    this.waitingForGame = waitingForGame;
    this.startedAt = now;
    this.gameRunningSince = 0;
    this.captureBroken = false;
    this.userHidden = false;
    this.peek = false;
    this.peekFrom = null;
    this.lastApp = null;
    this.gameRunning = null;
    this.focus = null;
    this.gamePid = 0;
    this.lastFocusOk = true;
    this.gameSeenInFront = false;
    this.inGameMenu = false;
    this.menuOverride = false;
  }

  setInGameMenu(open) {
    this.inGameMenu = !!open;
    if (!this.inGameMenu) this.menuOverride = false;
  }

  menuHides(o = {}) {
    return o.hideInGameMenus === true && this.inGameMenu && !this.menuOverride;
  }

  gameInFront(f = this.focus) {
    return !!f && (!!f.game || (this.gamePid > 0 && f.pid === this.gamePid));
  }

  focusAllows(o = {}) {
    const f = this.focus;
    const now = o.now ?? Date.now();
    if (o.onlyOverGame === false) return true;
    if (!f) return now - this.startedAt >= FOCUS_WAIT_MS;
    if (this.gameInFront(f)) { this.gameSeenInFront = true; return true; }
    if (!this.gameSeenInFront) return this.captureBroken || this.unrecognised(now);
    if ((this.ownPid && f.pid === this.ownPid) || o.ownWindowFocused) return true;
    if (NEUTRAL_CLASSES.has(f.cls || '')) return this.lastFocusOk;
    return false;
  }

  want(o = {}) {
    this.lastFocusOk = this.focusAllows(o);
    if (this.userHidden || this.waitingForGame) return false;
    if (this.menuHides(o)) return false;
    if (o.hideWhenGameClosed && this.gameRunning === false && !this.peek) return false;
    return this.lastFocusOk || this.peek;
  }

  setFocus(f) {
    this.focus = f;
    if (NEUTRAL_CLASSES.has(f.cls || '') || (this.ownPid && f.pid === this.ownPid)) return;
    const k = appKey(f);
    this.lastApp = k;
    if (this.peek && k !== this.peekFrom) this.peek = false;
  }

  setGamePid(pid) { this.gamePid = pid > 0 ? pid : 0; }

  unrecognised(now = Date.now()) {
    return !this.gameSeenInFront && !this.gamePid && this.gameRunningSince > 0 && now - this.gameRunningSince >= UNRECOGNISED_MS;
  }

  setGameRunning(running, now = Date.now()) {
    this.gameRunning = running ?? null;
    if (running === true) this.gameRunningSince ||= now;
    else this.gameRunningSince = 0;
    if (this.waitingForGame && running) this.waitingForGame = false;
  }

  toggle(visibleNow) {
    if (visibleNow) this.hide();
    else this.summon();
  }

  hide() { this.userHidden = true; this.peek = false; this.menuOverride = false; }

  summon() {
    this.userHidden = false;
    this.peek = true;
    this.peekFrom = this.lastApp;
    this.waitingForGame = false;
    this.menuOverride = this.inGameMenu;
  }
}

function appKey(f) {
  return `${f.pid}|${f.cls}`;
}

module.exports = { Visibility, NEUTRAL_CLASSES };
