'use strict';

const { app, BrowserWindow, ipcMain, globalShortcut, screen, Tray, Menu, nativeImage, shell, clipboard, dialog, desktopCapturer, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { Worker } = require('worker_threads');
const { Settings, sanitizePatch, SOUND_KINDS, SOUND_EXTS, soundFileName } = require('./settings');
const { Visibility, NEUTRAL_CLASSES } = require('./visibility');
const { MenuDetector } = require('./menu-detect');
const { setupDataDir, migrateOldData } = require('./datadir');
const { setupRunning } = require('./setup-lock');
const { fileURLToPath } = require('node:url');
const { rectangles, shouldIgnore } = require('./click-through');
const { planMenu } = require('./menu-place');
const { DrawWatch, frontAllAlong } = require('./draw-watch');
const { StreamOverlayServer, publicSettings, newKey } = require('./stream-overlay');
const { NPCAP } = require('../shared/npcap');
const { NpcapInstaller } = require('./npcap');
const { fightsInfo } = require('../core/fight-files');
const { EventsHost } = require('./events-host');
const { Armory } = require('./armory');
const { makeNcFetch } = require('./nc-fetch');
const { serverInfo, asianOf, pickRegion, resetAnchor } = require('../shared/events');
const { lossesOf } = require('../core/resets');
const { FEATURES } = require('../shared/features');
const { soundLine, soundBudget } = require('../shared/soundlog');
const { SysAlerts, sysNotice } = require('../shared/sysalerts');
const RecordsData = require('../shared/records');
const { viewOf: charactersViewOf } = require('../core/charwatch');
const { spawn } = require('node:child_process');

const CAPTURE_MODES = ['auto', 'npcap', 'raw'];



const dataDir = setupDataDir(app);
const userDir = dataDir.dir;
const askedToQuit = process.argv.includes('--quit');
if (!askedToQuit && setupRunning(userDir)) { app.quit(); process.exit(0); }
if (!app.requestSingleInstanceLock() || askedToQuit) { app.quit(); process.exit(0); }
migrateOldData(dataDir);
const RING_PLAIN_FILE = path.join(userDir, 'minimap-plain');
let ringPlain = false;
try { ringPlain = fs.existsSync(RING_PLAIN_FILE); } catch {  }
app.commandLine.appendSwitch('disable-features', `CalculateNativeWinOcclusion,AllowWgcScreenCapturer,SpareRendererForSitePerProcess${ringPlain ? ',DirectXCapturer' : ''}`);
app.commandLine.appendSwitch('disk-cache-size', String(8 << 20));

const ROOT = path.join(__dirname, '..', '..');
const RENDERER = path.join(__dirname, '..', 'renderer');
const settingsNotes = [];
let settingsNote = (level, msg) => { if (settingsNotes.length < 50) settingsNotes.push({ level, msg }); };
const settings = new Settings(userDir, { log: (level, msg) => settingsNote(level, msg) });
let knownObjects = null;
if (FEATURES.tracking) try { knownObjects = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'objects.json'), 'utf8')); } catch {  }
const usedObjects = FEATURES.tracking ? new (require('./used-objects').UsedObjects)({ file: path.join(userDir, 'used-objects.json'), known: knownObjects }) : null;
if (usedObjects) {
  const ticked = Array.isArray(settings.get().track) ? settings.get().track : [];
  const kept = [...new Set(ticked.map((c) => usedObjects.alias.get(c) ?? c))].filter((c) => usedObjects.nodes.has(c));
  if (JSON.stringify(kept) !== JSON.stringify(ticked)) settings.set({ track: kept });
}
const startedWithoutGpu = settings.get().gpu === false;
if (startedWithoutGpu) app.disableHardwareAcceleration();

let overlay = null;
let settingsWin = null;
let mapWin = null;
let streamWin = null;
let streamOverlay = null;
let gameWin = { running: null, title: '', rect: null };
const detailWins = new Set();
let tray = null;
let worker = null;
let lastSnapshot = null;
let replyId = 0;
const pending = new Map();
let quitting = false;
let stoppingWorker = false;
let workerStopPromise = null;
let pruneHeldTo = 0;
let mouseRegions = [];
let mouseIgnored = null;
let meterPressAt = 0;
const hud = { on: false, win: null, loaded: false, before: null, settingsWasUp: false, drag: null, said: '', timer: null, raisedAt: 0, scaledAt: 0, pick: null, pickN: 0, gameTook: 0, tookAt: 0, onlyTo: null, heldBack: false };
function handle(channel, listener) {
  ipcMain.handle(channel, (event, ...args) => {
    let filename = '';
    try { filename = fileURLToPath(event.senderFrame.url); } catch {  }
    const trusted = event.senderFrame === event.sender.mainFrame && path.dirname(filename) === RENDERER && ['overlay.html', 'settings.html', 'details.html', 'stream.html', 'backdrop.html', 'tracker.html', 'toast.html', 'petshop.html', 'castbar.html', 'alerts.html', 'ring.html', 'hud.html', 'pets.html', 'map.html', 'characters.html', 'abyss.html'].includes(path.basename(filename));
    if (!trusted) throw new Error('Untrusted application page.');
    return listener(event, ...args);
  });
}
function stopWorker() {
  if (workerStopPromise) return workerStopPromise;
  if (!worker) return Promise.resolve();
  stoppingWorker = true;
  const current = worker;
  for (const [id, p] of pending) { pending.delete(id); p.reject(new Error('The meter is stopping.')); }
  workerStopPromise = new Promise(resolve => {
    const timer = setTimeout(() => current.terminate().catch(() => {}).finally(resolve), 4000);
    current.once('exit', () => { clearTimeout(timer); resolve(); });
    current.postMessage({ type: 'shutdown' });
  }).finally(() => { workerStopPromise = null; });
  return workerStopPromise;
}
const waitingForGame = process.argv.includes('--autostart');

function helperPath() {
  if (!app.isPackaged && process.env.DAEVAMETER_DEV === '1' && process.env.DAEVAMETER_HELPER) return process.env.DAEVAMETER_HELPER;
  const packed = path.join(process.resourcesPath || '', 'bin', 'a2cap.exe');
  if (fs.existsSync(packed)) {
    const proof = path.join(ROOT, 'config', 'build-integrity.json');
    if (fs.existsSync(proof)) {
      const expected = JSON.parse(fs.readFileSync(proof, 'utf8')).helperSha256;
      if (require('node:crypto').createHash('sha256').update(fs.readFileSync(packed)).digest('hex') !== expected) throw new Error('The capture helper was modified or damaged. Repair DaevaMeter with its verified installer.');
    }
    return packed;
  }
  return path.join(ROOT, 'bin', 'a2cap.exe');
}

function startWorker() {
  if (worker || quitting) return;
  let exePath;
  try { exePath = helperPath(); } catch (e) { broadcast('snapshot', { rows:[],history:[],enc:null,status:{},capture:{error:e.message,failed:true} }); return; }
  worker = new Worker(path.join(__dirname, '..', 'worker', 'engine-worker.js'), {
    workerData: { dataDir: path.join(ROOT, 'data'), exePath, userDir, settings: settings.get(), pruneHeldTo },
  });
  const currentWorker = worker;
  if (castShare.skills) worker.postMessage({ type: 'castShared', skills: castShare.skills });
  for (const n of settingsNotes.splice(0)) worker.postMessage({ type: 'note', level: n.level, msg: n.msg });
  settingsNote = (level, msg) => { if (worker) worker.postMessage({ type: 'note', level, msg }); else if (settingsNotes.length < 50) settingsNotes.push({ level, msg }); };
  worker.on('message', (m) => {
    if (currentWorker !== worker || stoppingWorker) return;
    if (m.type === 'snapshot') {
      if (m.data && !Array.isArray(m.data.history)) m.data.history = lastSnapshot?.history || [];
      lastSnapshot = m.data;
      noteSelfDamage(m.data);
      noteSelfAction(m.data);
      noteServer(m.data);
      broadcast('snapshot', m.data);
      autoHide(m.data);
    } else if (m.type === 'sysAlert') {
      sysAlert(m.data);
    } else if (m.type === 'selfUse') {
      selfUseAt = Date.now();
    } else if (m.type === 'capStats') {
      onCapStats(m.data);
    } else if (m.type === 'focus') {
      onFocus(m.data);
    } else if (m.type === 'gameWindow') {
      gameWin = m.data || gameWin;
      if (ringEyes.on && RING_WAYS[ringEyes.way] === 'window') syncRingEyes();
      if (shop.shown) syncPetShop();
    } else if (m.type === 'click' && m.data?.up) {
      if (m.data.button === 'left') onShopRelease();
    } else if (m.type === 'click' && m.data?.button === 'esc') {
      onShopEsc();
    } else if (m.type === 'click') {
      const menuUp = popOpen || Date.now() - popClosedAt < 400;
      if (!m.data?.button || m.data.button === 'left') onShopPress(menuUp);
      onOutsideClick();
      if (!menuUp) { onNoticePress(m.data); onPetsPress(m.data); }
    } else if (m.type === 'cursor') {
      const p = screen.getCursorScreenPoint();
      menu.setOverOwn(cursorOverOwn(p));
      menu.setParked(cursorParked(p));
      menu.cursor(m.data);
      onShopCursor(m.data);
    } else if (m.type === 'gamePid') {
      vis.setGamePid(m.pid);
      syncCursorWatch();
      syncClickWatch();
      syncVisibility();
    } else if (m.type === 'resumed') {
      for (const w of detailWins) if (!w.isDestroyed()) w.webContents.send('enc-live', m.encId);
    } else if (m.type === 'replayBad') {
      dialog.showMessageBox({ type: 'warning', title: 'DaevaMeter', message: `${m.file} can’t be replayed`, detail: 'It’s empty or damaged. Your fights are still here.' }).catch(() => {});
    } else if (m.type === 'reply') {
      const p = pending.get(m.id);
      if (p) { pending.delete(m.id); m.error ? p.reject(new Error(m.error)) : p.resolve(m.data); }
    } else if (m.type === 'casts') {
      onCasts(m.data);
    } else if (m.type === 'cube') {
      onCube(m.data, m.big);
    } else if (m.type === 'tracked') {
      onTracked(m.data);
    } else if (m.type === 'radar') {
      if (FEATURES.tracking) onRadar(m.data);
    } else if (m.type === 'objectUsed') {
      onObjectUsed(m.data);
    } else if (m.type === 'pets') {
      onPets(m.data);
      syncPetShop();
    } else if (m.type === 'petshop') {
      onPetShop(m.data);
    } else if (m.type === 'characters') {
      onCharacters(m.data);
    } else if (m.type === 'abyss') {
      onAbyss(m.data);
    } else if (m.type === 'worldBoss') {
      onWorldBoss(m.data);
    } else if (m.type === 'worldBossTimes') {
      if (m.data && Array.isArray(m.data.list) && eventsHost.noteTimes(EventsHost.serverOf(settings.get(), listServer(m.data)), m.data.list.slice(0, 64), Number(m.data.at))) {  trackerDirty(); remindersTick(); }
    } else if (m.type === 'mapSchedule') {
      onMapSchedule(m.data);
    } else if (m.type === 'siegeTimes') {
      onSiegeTimes(m.data);
    }
  });
  worker.on('error', (e) => console.error('worker error', e));
  worker.on('exit', (code) => {
    if (worker === currentWorker) {
      worker = null; stoppingWorker = false; syncCursorWatch();
      onCube(null, null); onTracked([]);
      if (lastCasts?.list?.length || AW.rows.length || AW.dist.length) onCasts({ list: [], alerts: [], dist: [] });
      if (lastPets?.gains?.length) onPets({ ...lastPets, gains: [] });
      if (shop.d) onPetShop(null);
    }
    if (!quitting) setTimeout(startWorker, 1000);
    if (code) console.error('worker exited', code);
  });
  syncCursorWatch(true);
}

function ask(msg) {
  return new Promise((resolve, reject) => {
    if (!worker || stoppingWorker) { reject(new Error('The meter is starting. Try again in a moment.')); return; }
    const id = ++replyId;
    pending.set(id, { resolve, reject });
    worker?.postMessage({ ...msg, id });
    setTimeout(() => { if (pending.delete(id)) reject(new Error('timeout')); }, 8000);
  });
}

function pageSettings(s) {
  if (!s || typeof s !== 'object') return s;
  return { ...s, pcClock: pcClock() };
}
let pcClockSaid = null;
function pcClock() {
  if (pcClockSaid === null) {
    try {
      const h12 = new Intl.DateTimeFormat(app.getSystemLocale?.() || app.getLocale?.() || undefined, { hour: 'numeric' }).resolvedOptions().hour12;
      pcClockSaid = h12 === true ? '12' : h12 === false ? '24' : '';
    } catch { pcClockSaid = ''; }
  }
  return pcClockSaid;
}
let overlaySnapMissed = false;
function broadcast(ch, data) {
  if (ch === 'snapshot') { sendSnapshot(data); return; }
  if (ch === 'settings') data = pageSettings(data);
  if (ch === 'settings' && hud.onlyTo) {
    for (const w of hud.onlyTo) if (w && !w.isDestroyed()) w.webContents.send(ch, data);
    hud.heldBack = true;
    return;
  }
  for (const w of [overlay, settingsWin, streamWin, ...detailWins]) {
    if (w && !w.isDestroyed()) w.webContents.send(ch, data);
  }
  if (ch === 'settings') for (const w of [tracker, castWin, notices.win, trackNotices.win, sysNotices.win, hud.win, ...castSlots.map((c) => c.win), petWins.list.win, petWins.target.win, mapWin, AW.win]) if (w && !w.isDestroyed()) w.webContents.send(ch, data);
  if (ch === 'settings' && charsWin && !charsWin.isDestroyed()) charsWin.webContents.send(ch, data);
  if (ch === 'settings' && abyssWin && !abyssWin.isDestroyed()) abyssWin.webContents.send(ch, data);
  if (ch === 'settings' && shop.win && !shop.win.isDestroyed()) shop.win.webContents.send(ch, data);
  if (streamOverlay?.running && ch === 'settings') streamOverlay.push('settings', publicSettings(data));
}
let overlayHistory = null;
let streamHistory = null;
function sendSnapshot(data) {
  const lite = () => { const { history, ...rest } = data; return rest; };
  if (overlay && !overlay.isDestroyed()) {
    if (!overlay.isVisible()) overlaySnapMissed = true;
    else if (data.history === overlayHistory) overlay.webContents.send('snapshot', lite());
    else { overlayHistory = data.history; overlay.webContents.send('snapshot', data); }
  }
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('snapshot', lite());
  if (streamWin && !streamWin.isDestroyed()) {
    if (data.history === streamHistory) streamWin.webContents.send('snapshot', lite());
    else { streamHistory = data.history; streamWin.webContents.send('snapshot', data); }
  }
  if (streamOverlay?.running) streamOverlay.push('snapshot', data);
}
let lastCapStats = null;
function onCapStats(d) {
  lastCapStats = d && typeof d === 'object' ? d : null;
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('cap-stats', lastCapStats);
}

function defaultBounds() {
  const wa = gameDisplay().workArea;
  return { width: 440, height: 260, x: wa.x + wa.width - 460, y: wa.y + Math.round(wa.height * 0.3) };
}

function createOverlay() {
  const s = settings.get();
  const b = s.bounds && visibleOnSomeDisplay(s.bounds) ? s.bounds : defaultBounds();
  overlay = new BrowserWindow({
    ...b,
    show: false,
    minWidth: 200,
    minHeight: 60,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    type: 'toolbar',
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    title: 'DaevaMeter',
    icon: iconImage(),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  askedSize.set(overlay, { width: Math.round(b.width), height: Math.round(b.height) });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.loadFile(path.join(RENDERER, 'overlay.html'));
  overlay.on('moved', () => { if ((settings.get().anchor || 'none') !== 'none') updateSettings({ anchor: 'none' }); saveBounds(); });
  overlay.on('resized', saveBounds);
  overlay.on('closed', () => { overlay = null; });
  overlay.webContents.on('did-start-loading', () => { overlayHistory = null; });
  overlay.webContents.on('did-finish-load', () => {
    applyClickThrough();
    if (lastSnapshot) overlay.webContents.send('snapshot', lastSnapshot);
    sendDrawTrouble();
  });
  overlay.webContents.on('render-process-gone', (_e, d) => {
    console.error('overlay page gone', d?.reason);
    setPopOpen(false);
    const n = pageCrashes();
    if (overlay && !overlay.isDestroyed()) setTimeout(() => { if (overlay && !overlay.isDestroyed()) overlay.webContents.reload(); }, pageBackAfter(n));
  });
  setInterval(() => { if (vis.gameInFront()) raiseAll(); }, 2000);
  if (s.anchor && s.anchor !== 'none') snapTo(s.anchor);
}

function visibleOnSomeDisplay(b) {
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x + 40 < a.x + a.width && b.x + b.width - 40 > a.x && b.y + 20 < a.y + a.height && b.y + 10 > a.y - 10;
  });
}

const askedSize = new WeakMap();
const SIZE_ROUNDING = 4;
function boundsOf(w) {
  const b = w.getBounds();
  const a = askedSize.get(w);
  if (a && Math.abs(b.width - a.width) <= SIZE_ROUNDING) b.width = a.width;
  if (a && Math.abs(b.height - a.height) <= SIZE_ROUNDING) b.height = a.height;
  return b;
}
function setBoundsOf(w, r) {
  w.setBounds(r);
  askedSize.set(w, { width: Math.round(r.width), height: Math.round(r.height) });
}
const meterBounds = () => boundsOf(overlay);
const setMeterBounds = (r) => setBoundsOf(overlay, r);

function saveBounds(byItself = false) {
  if (!overlay || overlay.isDestroyed()) return;
  const b = meterBounds();
  if (byItself === true && pieceHomeGone('meter')) {
    const was = settings.get().bounds;
    if (was) settings.set({ bounds: { ...was, width: b.width, height: popOpen && preMenuBounds ? preMenuBounds.height : b.height } });
    if (hud.on) hudSend();
    return;
  }
  settings.set({ bounds: popOpen && preMenuBounds ? { x: b.x, y: b.y + popLiftPx, width: b.width, height: preMenuBounds.height } : b });
  if (hud.on) hudSend();
}

function snapTo(anchor, byItself = true) {
  if (!overlay) return;
  const b = meterBounds();
  const d = screen.getDisplayMatching(b);
  const wa = d.workArea;
  const m = 12;
  const pos = {
    'top-left': [wa.x + m, wa.y + m],
    'top-right': [wa.x + wa.width - b.width - m, wa.y + m],
    'bottom-left': [wa.x + m, wa.y + wa.height - b.height - m],
    'bottom-right': [wa.x + wa.width - b.width - m, wa.y + wa.height - b.height - m],
    'right-center': [wa.x + wa.width - b.width - m, wa.y + Math.round((wa.height - b.height) / 2)],
    'left-center': [wa.x + m, wa.y + Math.round((wa.height - b.height) / 2)],
  }[anchor];
  if (!pos) return;
  setMeterBounds({ ...b, x: pos[0], y: pos[1] });
  saveBounds(byItself);
}

const PARK_PX = 6;
function cursorParked(p) {
  if (!vis.gameInFront()) return false;
  let g = null;
  const r = gameWin.client || gameWin.rect;
  if (r && r.w > 0 && r.h > 0) { try { g = process.platform === 'win32' ? screen.screenToDipRect(null, { x: r.x, y: r.y, width: r.w, height: r.h }) : { x: r.x, y: r.y, width: r.w, height: r.h }; } catch { g = null; } }
  if (!g) g = screen.getDisplayNearestPoint(p).bounds;
  return Math.abs(p.x - (g.x + g.width / 2)) <= PARK_PX && Math.abs(p.y - (g.y + g.height / 2)) <= PARK_PX;
}
let pointerTick = null;
function cursorPoint() { return pointerTick ? pointerTick.point : screen.getCursorScreenPoint(); }
function parkedAt(p) {
  const t = pointerTick;
  if (!t || p !== t.point) return cursorParked(p);
  if (t.parked === undefined) t.parked = cursorParked(p);
  return t.parked;
}
function piecesOut() {
  for (const w of [overlay, backdrop, tracker, castWin, ...castSlots.map((c) => c.win), notices.win, trackNotices.win, sysNotices.win, petWins.list.win, mapWin, charsWin, abyssWin]) {
    if (w && !w.isDestroyed() && w.isVisible()) return true;
  }
  return false;
}
function mouseTick() {
  if (!piecesOut()) return;
  pointerTick = { point: screen.getCursorScreenPoint(), parked: undefined };
  try {
    applyClickThrough(); applyTrackerClickThrough(); applyCastClickThrough(); for (const C of castSlots) C.applyClickThrough(); for (const N of noticeWins()) N.applyClickThrough(); petWins.list.applyClickThrough(); applyMapClickThrough(); tellPointerOver();
    applyCharsClickThrough();
    applyAbyssClickThrough();
  } finally { pointerTick = null; }
}
function applyClickThrough() {
  if (!overlay) return;
  const pressed = meterPressAt > 0 && Date.now() - meterPressAt < 30000;
  const point = cursorPoint();
  const on = (!hud.on && !popOpen && !pressed && parkedAt(point)) || shouldIgnore({ enabled: !!settings.get().clickThrough && !hud.on, popupOpen: popOpen, pressed, point, bounds: overlay.getBounds(), regions: mouseRegions });
  if (mouseIgnored !== on) { overlay.setIgnoreMouseEvents(on, { forward: true }); mouseIgnored = on; }
  if (!popOpen && backdrop && !backdrop.isDestroyed() && backdrop.isVisible()) hideBackdrop();
}

function present(win, pinned = true) {
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(true, 'screen-saver');
  if (win.isMinimized()) win.restore();
  win.show();
  win.moveTop();
  win.focus();
  if (!pinned) {
    clearTimeout(win.unpinTimer);
    win.unpinTimer = setTimeout(() => { if (!win.isDestroyed() && !(win === settingsWin && castMoving)) win.setAlwaysOnTop(false); }, 500);
  }
}

const pageGone = [];
function pageCrashes() {
  const now = Date.now();
  if (!pageGone.length || now - pageGone[pageGone.length - 1] > 1500) {
    pageGone.push(now);
    while (pageGone.length && now - pageGone[0] > 60000) pageGone.shift();
    if (pageGone.length === 3) noteLog('pages: the page process went 3 times in a minute: Settings and the breakdowns closed, the others come back a little later each time');
  }
  return pageGone.length;
}
const pageBackAfter = (n) => Math.min(30000, 500 * 2 ** Math.max(0, n - 1));

function pageWindow(opts, pinned = true) {
  const w = new BrowserWindow({
    ...opts, icon: iconImage(), show: false,
    backgroundColor: '#15171c', autoHideMenuBar: true, alwaysOnTop: pinned,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  w.setMenu(null);
  w.webContents.on('render-process-gone', () => {
    const n = pageCrashes();
    if (w.isDestroyed()) return;
    if (n >= 3) { w.destroy(); return; }
    setTimeout(() => { if (!w.isDestroyed()) w.webContents.reload(); }, 500);
  });
  if (opts.frame === false) for (const ev of ['maximize', 'unmaximize']) w.on(ev, () => { if (!w.isDestroyed()) w.webContents.send('win-state', { max: w.isMaximized() }); });
  w.once('ready-to-show', () => present(w, pinned));
  if (pinned) {
    stackOnTop(w);
    w.on('focus', () => { if (!w.isDestroyed()) { stackOnTop(w); w.moveTop(); } });
    w.on('closed', () => { const i = pageStack.indexOf(w); if (i >= 0) pageStack.splice(i, 1); });
  }
  return w;
}

handle('win-ctl', (event, what) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  if (!w || w.isDestroyed() || !(w === settingsWin || detailWins.has(w))) return null;
  if (what === 'min') w.minimize();
  else if (what === 'max') { if (w.isMaximized()) w.unmaximize(); else w.maximize(); }
  else if (what === 'close') { setImmediate(() => { if (!w.isDestroyed()) w.close(); }); return null; }
  else if (what !== 'state') return null;
  return { max: w.isMaximized() };
});

const pageStack = [];
function stackOnTop(w) {
  const i = pageStack.indexOf(w);
  if (i >= 0) pageStack.splice(i, 1);
  pageStack.push(w);
}

const SETTINGS_TABS = ['about', 'look', 'window', 'meter', 'fights', 'events', 'tracking', 'pets', 'map', 'chars', 'abyss', 'castbar', 'sysalerts', 'hotkeys', 'capture'];
function openSettings(tab) {
  if (hud.on) hudStop(true);
  const which = SETTINGS_TABS.includes(tab) && (tab !== 'tracking' || FEATURES.tracking) ? tab : castMoving ? 'castbar' : 'about';
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.webContents.send('settings-tab', which); present(settingsWin, false); return; }
  settingsWin = pageWindow({ width: 820, height: 740, minWidth: 520, minHeight: 480, title: 'DaevaMeter — Settings', frame: false }, false);
  settingsWin.loadFile(path.join(RENDERER, 'settings.html'), { query: { tab: which } });
  settingsWin.webContents.on('did-start-loading', () => ringPeekSet(false));
  settingsWin.on('closed', () => { settingsWin = null; ringPeekSet(false); if (hud.on && !quitting) { hud.settingsWasUp = false; hudStop(true); } if (castMoving && !quitting) moveCastBar(false, 'Settings closed'); for (const N of noticeWins()) if (N.moving && !quitting) N.move(false); });
  if (castMoving) settingsWin.once('ready-to-show', () => keepSettingsUp(true));
}


function isGameSourceName(name) {
  const n = String(name || '').replace(/\s+/g, '').toUpperCase();
  if (/(GOOGLECHROME|MICROSOFT\W?EDGE|EDGE|FIREFOX|OPERA|BRAVE|VIVALDI|DISCORD|YOUTUBE)$/.test(n)) return false;
  return n.startsWith('AION2') || n.includes('아이온2');
}
function gameWindowSource(sources) {
  const h = Number(gameWin?.hwnd) || 0;
  if (h > 0) return sources.find((x) => String(x.id || '').split(':')[1] === String(h)) || null;
  if (gameWin?.running === false) return null;
  return sources.find((x) => isGameSourceName(x.name)) || null;
}

async function pickGameSource() {
  const want = !app.isPackaged && process.env.DAEVAMETER_DEV === '1' ? process.env.DAEVAMETER_STREAM_SOURCE : null;
  if (want === 'screen') return (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }))[0] || null;
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
  if (process.env.DAEVAMETER_DEBUG) console.log('[stream] windows:', sources.map((s) => s.name).join(' | '));
  if (want) return sources.find((s) => s.name.includes(want)) || null;
  return gameWindowSource(sources);
}

function streamSend(ch, data) {
  if (streamWin && !streamWin.isDestroyed()) streamWin.webContents.send(ch, data);
}

const closedAway = (w) => gameClosedHides() && !(w && !w.isDestroyed() && w.isVisible());

function streamShowsMeter() {
  return settings.get().showMeter !== false && !vis.userHidden && !vis.waitingForGame && !closedAway(overlay) && !vis.menuHides(visibilityOptions());
}

let streamLayoutSaid = '';
let charsRoomLast = null;
function streamLayout(force = false) {
  if (!streamWin || streamWin.isDestroyed() || !overlay || overlay.isDestroyed()) return;
  const o = overlay.getBounds();
  let game = null;
  const r = gameWin.rect;
  if (r && r.w > 0 && r.h > 0) {
    try { game = process.platform === 'win32' ? screen.screenToDipRect(null, { x: r.x, y: r.y, width: r.w, height: r.h }) : { x: r.x, y: r.y, width: r.w, height: r.h }; } catch { game = null; }
  }
  if (!game) game = screen.getDisplayMatching(o).bounds;
  const meter = popOpen && preMenuBounds ? { ...o, y: o.y + popLiftPx, height: preMenuBounds.height } : o;
  const visible = streamShowsMeter();
  const msg = { overlay: meter, game, visible, pop: popOpen ? popKind : null, layers: streamLayers() };
  const key = JSON.stringify(msg);
  if (!force && key === streamLayoutSaid) return;
  streamLayoutSaid = key;
  streamWin.webContents.send('stream-layout', msg);
}

function streamLayers() {
  const out = { tracker: null, cast: null, alerts: null, toast: null, track: null, sys: null, pets: null, petTarget: null };
  const box = (w) => { const b = w.getBounds(); return { x: b.x, y: b.y, width: b.width, height: b.height }; };
  const ok = !vis.waitingForGame && !vis.menuHides(visibilityOptions());
  const s = settings.get();
  if (ok && !closedAway(tracker) && s.tracker && tracker && !tracker.isDestroyed() && tracker.dmLoaded && !tracker.isMinimized()) out.tracker = box(tracker);
  if (ok && !closedAway(castWin) && castWin && !castWin.isDestroyed() && castLoaded && s.castBar?.on !== false && (castMoving || !!lastCasts?.list?.length)) out.cast = box(castWin);
  if (ok && !closedAway(AW.win) && AW.on() && (hud.on || AW.testing() || AW.rows.length > 0 || AW.dist.length > 0)) { const b = AW.win && !AW.win.isDestroyed() ? box(AW.win) : AW.bounds(); out.alerts = { x: b.x, y: b.y, width: b.width, height: b.height }; }
  for (const C of castSlots) if (ok && !closedAway(C.win) && C.win && !C.win.isDestroyed() && s.castBar?.on !== false && (castMoving || castPart(C.i).list.length > 0)) out[`cast${C.i + 1}`] = box(C.win);
  if (notices.win && !notices.win.isDestroyed() && notices.win.isVisible()) out.toast = box(notices.win);
  if (trackNotices.win && !trackNotices.win.isDestroyed() && trackNotices.win.isVisible()) out.track = box(trackNotices.win);
  if (sysNotices.win && !sysNotices.win.isDestroyed() && sysNotices.win.isVisible()) out.sys = box(sysNotices.win);
  if (ok && (gameRunning() || hud.on)) {
    const v = petsView();
    const at = (P) => (P.win && !P.win.isDestroyed() ? box(P.win) : P.bounds());
    if (petWins.list.on() && v.list.length) out.pets = at(petWins.list);
    if (petWins.target.on() && v.got.length) out.petTarget = at(petWins.target);
  }
  const up = (w) => !!w && !w.isDestroyed() && w.isVisible();
  if (up(charsWin)) out.chars = box(charsWin);
  if (up(abyssWin)) out.abyss = box(abyssWin);
  if (up(shop.win)) out.shop = box(shop.win);
  if (up(mapWin)) out.map = box(mapWin);
  if (up(ringWin)) out.markers = box(ringWin);
  return out;
}

const STREAM_PICTURES = { map: { win: () => mapWin, every: 125 }, markers: { win: () => ringWin, every: 66 } };
const STREAM_PICTURE_PX = 1200000;
function streamPictures(stream) {
  const timers = [];
  for (const [name, P] of Object.entries(STREAM_PICTURES)) {
    let busy = false;
    let last = null;
    const tick = async () => {
      if (busy || streamWin !== stream || stream.isDestroyed()) return;
      const w = P.win();
      if (!w || w.isDestroyed() || !w.isVisible()) { last = null; return; }
      busy = true;
      try {
        let img = await w.webContents.capturePage();
        if (streamWin !== stream || stream.isDestroyed() || img.isEmpty()) return;
        let size = img.getSize();
        const px = size.width * size.height;
        if (px > STREAM_PICTURE_PX) { const k = Math.sqrt(STREAM_PICTURE_PX / px); img = img.resize({ width: Math.floor(size.width * k), height: Math.floor(size.height * k) }); size = img.getSize(); }
        const bgra = img.toBitmap();
        if (last && last.length === bgra.length && last.equals(bgra)) return;
        last = bgra;
        stream.webContents.send('stream-picture', { name, w: size.width, h: size.height, px: bgra });
      } catch {  } finally { busy = false; }
    };
    const t = setInterval(tick, P.every);
    t.unref?.();
    timers.push(t);
    stream.webContents.on('did-finish-load', () => { last = null; });
  }
  return () => { for (const t of timers) clearInterval(t); };
}

function streamOffscreenBounds() {
  const ds = screen.getAllDisplays();
  const right = Math.max(...ds.map((d) => d.bounds.x + d.bounds.width));
  const top = Math.min(...ds.map((d) => d.bounds.y));
  const ref = overlay && !overlay.isDestroyed() ? screen.getDisplayMatching(overlay.getBounds()) : screen.getPrimaryDisplay();
  return { x: right + 200, y: top, width: ref.bounds.width, height: ref.bounds.height };
}

function placeStreamWindow() {
  const w = streamWin;
  if (!w || w.isDestroyed()) return;
  if (w.isFullScreen()) w.setFullScreen(false);
  if (w.isMaximized()) w.unmaximize();
  if (w.isMinimized()) w.restore();
  w.setSkipTaskbar(true);
  w.setBounds(streamOffscreenBounds());
  if (!w.isVisible()) w.showInactive();
}

function openStream() {
  if (streamWin && !streamWin.isDestroyed()) { placeStreamWindow(); return; }
  const w = new BrowserWindow({
    ...streamOffscreenBounds(), title: 'DaevaMeter Stream', icon: iconImage(),
    frame: false, resizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, show: false,
    backgroundColor: '#000000', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  streamWin = w;
  w.setMenu(null);
  w.loadFile(path.join(RENDERER, 'stream.html'));
  const picturesOff = streamPictures(w);
  w.webContents.on('did-finish-load', () => {
    if (streamWin !== w || w.isDestroyed()) return;
    if (charsRoomLast) w.webContents.send('chars-room', charsRoomLast);
    if (shop.sent) w.webContents.send('petshop', JSON.parse(shop.sent));
    w.webContents.send('castbar-mode', { move: castMoving });
    w.webContents.send('alerts', AW.msg());
    if (lastCasts) w.webContents.send('casts', streamCasts());
    if (trackerView) w.webContents.send('tracker-view', trackerView);
    w.webContents.send('pets', petsView());
    for (const N of noticeWins()) {
      w.webContents.send(N.ch.mode, N.mode(N.bounds().at));
      for (const m of N.upNow()) w.webContents.send(N.ch.toast, m);
    }
    streamLayout(true);
    streamHistory = lastSnapshot ? lastSnapshot.history : null;
    if (lastSnapshot) w.webContents.send('snapshot', lastSnapshot);
  });
  placeStreamWindow();
  for (const ev of ['minimize', 'maximize', 'enter-full-screen']) w.on(ev, () => setTimeout(placeStreamWindow, 50));
  const timer = setInterval(streamLayout, 250);
  w.webContents.on('render-process-gone', () => { const n = pageCrashes(); if (!w.isDestroyed()) setTimeout(() => { if (!w.isDestroyed()) w.webContents.reload(); }, pageBackAfter(n)); });
  w.on('closed', () => {
    clearInterval(timer);
    picturesOff();
    if (streamWin === w) streamWin = null;
    if (!w.dmAppClose && !quitting && settings.get().streamWindow) updateSettings({ streamWindow: false });
  });
}

function closeStream() {
  const w = streamWin;
  if (!w || w.isDestroyed()) return;
  w.dmAppClose = true;
  w.close();
}

function applyStreamWindow() {
  if (settings.get().streamWindow) openStream();
  else closeStream();
}

function readLocales() {
  try { const data = JSON.parse(fs.readFileSync(path.join(RENDERER, 'locales', 'en.json'), 'utf8')); return data && data.strings && typeof data.strings === 'object' ? [data] : []; } catch { return []; }
}

let lastLayer = '';
function streamOverlayLayer(force = false) {
  if (!streamOverlay?.running) return;
  const o = overlay && !overlay.isDestroyed() ? overlay.getBounds() : null;
  const meter = o && popOpen && preMenuBounds ? { ...o, height: preMenuBounds.height } : o;
  let scale = 1;
  try { if (o) scale = screen.getDisplayMatching(o).scaleFactor || 1; } catch {  }
  const layer = {
    visible: !!(meter && streamShowsMeter()),
    width: meter?.width || 440, height: meter?.height || 260, scale, pop: popOpen ? popKind : null,
  };
  const key = JSON.stringify(layer);
  streamOverlayPieces(force);
  if (!force && key === lastLayer) return;
  lastLayer = key;
  streamOverlay.push('layer', layer);
}
let lastPieces = '';
let piecesDataAt = 0;
function streamOverlayPieces(force = false) {
  const one = (w, on) => {
    if (!on || !w || w.isDestroyed() || vis.waitingForGame || closedAway(w) || vis.menuHides(visibilityOptions()) || (!w.isVisible() && overGame())) return { visible: false };
    const b = w.getBounds();
    let scale = 1;
    try { scale = screen.getDisplayMatching(b).scaleFactor || 1; } catch {  }
    return { visible: true, width: b.width, height: b.height, scale };
  };
  const s = settings.get();
  const pieces = { tracker: one(tracker, !!s.tracker), characters: one(charsWin, s.chars?.on === true && !(s.chars?.hideInCombat === true && charsInFight())), abyss: one(abyssWin, s.abyss?.on === true && lastAbyss.inAbyss === true) };
  const key = JSON.stringify(pieces);
  if (force || key !== lastPieces) { lastPieces = key; streamOverlay.push('pieces', pieces); }
  if (force || Date.now() - piecesDataAt > 30000) streamOverlayTrackerData();
}
function streamOverlayTrackerData() {
  if (!streamOverlay?.running) return;
  piecesDataAt = Date.now();
  try { streamOverlay.push('tracker-data', eventsHost.data(Date.now(), settings.get(), lastSnapshot?.status?.server)); } catch {  }
}

let streamOverlayTimer = null;
async function startStreamOverlay() {
  let s = settings.get();
  if (!s.streamOverlayKey) s = settings.set({ streamOverlayKey: newKey() });
  if (!streamOverlay) streamOverlay = new StreamOverlayServer({ dir: RENDERER, log: (m) => console.error(m) });
  const url = await streamOverlay.start(s.streamOverlayKey, s.streamOverlayPort || undefined);
  if (quitting || !settings.get().streamOverlay) return url;
  if (streamOverlay.port !== s.streamOverlayPort) settings.set({ streamOverlayPort: streamOverlay.port });
  streamOverlay.push('settings', publicSettings(settings.get()));
  streamOverlay.push('snapshot', lastSnapshot);
  try { streamOverlay.push('locales', readLocales()); } catch {  }
  streamOverlay.push('version', app.getVersion());
  if (trackerView) streamOverlay.push('tracker-view', trackerView);
  streamOverlay.push('characters', lastCharacters);
  if (charsRoomLast) streamOverlay.push('chars-room', charsRoomLast);
  streamOverlay.push('abyss', lastAbyss);
  streamOverlayLayer(true);
  if (!streamOverlayTimer) streamOverlayTimer = setInterval(() => streamOverlayLayer(), 250);
  return url;
}

function stopStreamOverlay() {
  clearInterval(streamOverlayTimer);
  streamOverlayTimer = null;
  lastLayer = '';
  lastPieces = '';
  streamOverlay?.stop().catch(() => {});
}

function applyStreamOverlay() {
  if (settings.get().streamOverlay) startStreamOverlay().catch((e) => console.error(e.message));
  else stopStreamOverlay();
}

async function copyStreamOverlayLink(piece) {
  if (!settings.get().streamOverlay) settings.set({ streamOverlay: true });
  const url = (await startStreamOverlay()) + (['tracker', 'characters', 'abyss'].includes(piece) ? `${piece}/` : '');
  clipboard.writeText(url);
  broadcast('settings', settings.get());
  rebuildTray();
  return url;
}

function openDetails(encId, key) {
  const w = pageWindow({ width: 980, height: 700, minWidth: 640, minHeight: 420, title: 'DaevaMeter — Details', frame: false }, false);
  w.loadFile(path.join(RENDERER, 'details.html'), { query: { enc: String(encId || ''), key: String(key || '') } });
  detailWins.add(w);
  w.on('closed', () => detailWins.delete(w));
  w.on('will-resize', () => { w.dmUserSized = true; });
}
handle('details-fit', (event, need) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  if (!w || w.isDestroyed() || !detailWins.has(w) || w.dmUserSized || w.isMaximized() || w.isFullScreen()) return false;
  if (!Number.isFinite(need) || need <= 0) return false;
  const b = w.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  const height = Math.min(wa.height, b.height + Math.ceil(Math.min(need, 4000)));
  if (height <= b.height) return false;
  const y = Math.max(wa.y, Math.min(b.y, wa.y + wa.height - height));
  w.setBounds({ x: b.x, y, width: b.width, height });
  return true;
});

function overlayWindow(bounds, title, extra = {}, more = {}) {
  const w = new BrowserWindow({
    ...bounds, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
    type: 'toolbar', focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, title, icon: iconImage(),
    ...more,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, ...extra },
  });
  w.setAlwaysOnTop(true, 'screen-saver');
  w.setMenu?.(null);
  return w;
}
function gameDisplay() {
  const r = gameWin.rect;
  if (r && r.w > 0 && r.h > 0 && r.x > -30000 && r.y > -30000) {
    try {
      const b = process.platform === 'win32' ? screen.screenToDipRect(null, { x: r.x, y: r.y, width: r.w, height: r.h }) : { x: r.x, y: r.y, width: r.w, height: r.h };
      return screen.getDisplayMatching(b);
    } catch {  }
  }
  return overlay && !overlay.isDestroyed() ? screen.getDisplayMatching(overlay.getBounds()) : screen.getPrimaryDisplay();
}
function gameClosedHides() {
  return settings.get().hideWhenGameClosed !== false && vis.gameRunning === false;
}
function gameMinimized() {
  const r = gameWin.rect;
  return gameWin.running === true && !!r && r.x <= -30000 && r.y <= -30000;
}
function mapAway() {
  const st = lastSnapshot?.status || {};
  const dungeonAway = !!st.inDungeon && !MAP_DATA.zones?.[String(st.mapId || 0)];
  return dungeonAway || !!st.charSelect || gameMinimized() || vis.gameRunning === false;
}
function ringAwayNow() {
  const st = lastSnapshot?.status || {};
  if (st.charSelect || gameMinimized() || vis.gameRunning !== true) return true;
  if (!st.inDungeon) return false;
  const p = settings.get().pets || {};
  return !(p.inDungeons === true && p.minimap !== false && Array.isArray(p.track) && p.track.length > 0);
}
function overGame() {
  if (hud.on) return true;
  if (gameClosedHides()) return false;
  if (vis.waitingForGame || vis.menuHides(visibilityOptions())) return false;
  return settings.get().onlyOverGame === false || vis.lastFocusOk;
}

const eventsHost = new EventsHost({ dataDir: path.join(ROOT, 'data'), userDir, log: (m) => noteLog(m) });
let tracker = null;
let trackerRegions = [];
let trackerIgnored = null;
let trackerPressAt = 0;
let trackerPeek = undefined;
function trackerDefaultBounds() {
  const wa = gameDisplay().workArea;
  return { width: 440, height: 360, x: wa.x + 40, y: wa.y + Math.round(wa.height * 0.12) };
}
function createTracker() {
  if (quitting) return;
  const s = settings.get();
  const b = s.trackerBounds && visibleOnSomeDisplay(s.trackerBounds) ? s.trackerBounds : trackerDefaultBounds();
  const w = tracker = overlayWindow(b, 'DaevaMeter — Event Tracker');
  askedSize.set(w, { width: Math.round(b.width), height: Math.round(b.height) });
  w.loadFile(path.join(RENDERER, 'tracker.html'));
  w.on('moved', saveTrackerBounds);
  w.on('resized', saveTrackerBounds);
  w.on('closed', () => { if (tracker === w) { tracker = null; trackerIgnored = null; } });
  w.webContents.on('did-finish-load', () => { w.dmLoaded = true; trackerIgnored = null; syncTracker(); });
  w.webContents.on('render-process-gone', () => { const n = pageCrashes(); if (!w.isDestroyed()) setTimeout(() => { if (!w.isDestroyed()) w.webContents.reload(); }, pageBackAfter(n)); });
}
function saveTrackerBounds(byItself = false) {
  if (!tracker || tracker.isDestroyed()) return;
  if (byItself === true && pieceHomeGone('tracker')) { const was = settings.get().trackerBounds, b = boundsOf(tracker); if (was) settings.set({ trackerBounds: { ...was, width: b.width, height: b.height } }); return; }
  settings.set({ trackerBounds: boundsOf(tracker) });
}
function trackerWanted() {
  if (!settings.get().tracker) return false;
  if (hud.on) return true;
  if (trackerPeek !== undefined && vis.lastApp !== trackerPeek) trackerPeek = undefined;
  if (vis.waitingForGame || vis.menuHides(visibilityOptions())) return false;
  if (overGame()) return true;
  return trackerPeek !== undefined;
}
function syncTracker() {
  const on = !!settings.get().tracker;
  if (!on) {
    if (tracker && !tracker.isDestroyed()) tracker.destroy();
    tracker = null;
    trackerPeek = undefined;
    return;
  }
  if (!tracker) createTracker();
  if (!tracker || !tracker.dmLoaded) return;
  const want = trackerWanted();
  if (want && !tracker.isVisible()) { tracker.showInactive(); tracker.setAlwaysOnTop(true, 'screen-saver'); tracker.moveTop(); }
  else if (!want && tracker.isVisible()) tracker.hide();
}
function applyTrackerClickThrough() {
  if (!tracker || tracker.isDestroyed() || !tracker.isVisible()) return;
  const pressed = trackerPressAt > 0 && Date.now() - trackerPressAt < 30000;
  const point = cursorPoint();
  const on = (!hud.on && !pressed && parkedAt(point)) || shouldIgnore({ enabled: !!settings.get().events?.clickThrough && !hud.on, popupOpen: false, pressed, point, bounds: tracker.getBounds(), regions: trackerRegions });
  if (trackerIgnored !== on) { tracker.setIgnoreMouseEvents(on, { forward: true }); trackerIgnored = on; }
}
function toggleTracker() {
  const s = settings.get();
  if (s.tracker && tracker && !tracker.isDestroyed() && tracker.isVisible()) { updateSettings({ tracker: false }); return; }
  trackerPeek = vis.lastApp ?? null;
  if (!s.tracker) updateSettings({ tracker: true });
  else syncTracker();
}
function trackerDirty() {
  if (tracker && !tracker.isDestroyed()) tracker.webContents.send('tracker-dirty');
  streamSend('tracker-dirty');
  streamOverlayTrackerData();
}
function onMapSchedule(d) {
  if (!d || !Array.isArray(d.list)) return;
  const s = settings.get();
  if (eventsHost.noteMapTimes(EventsHost.serverOf(s, listServer(d)), d.map, d.list.slice(0, 64), seenAt(d))) { trackerDirty(); remindersTick(); }
  const sid = EventsHost.serverOf(s, listServer(d));
  const was = EventsHost.groupOf(s.events, sid);
  const g = eventsHost.groupFromMap(s, listServer(d), d.list.slice(0, 64), seenAt(d));
  if (!g) return;
  const patch = {};
  if (sid && Number(s.events?.krGroups?.[String(sid)]) !== g) patch.krGroups = { [String(sid)]: g };
  if ((!sid || sid === EventsHost.serverOf(s, lastSnapshot?.status?.server)) && g !== (s.events?.krGroup || 1)) patch.krGroup = g;
  if (!Object.keys(patch).length) return;
  if (g !== was) noteLog(`events: Abyss time group ${g}, from the game's map (was ${was})`);
  updateSettings({ events: patch });
  remindersTick();
}
function listServer(d) {
  const s = Number(d?.server);
  return s >= 1000 && s <= 2999 ? s : lastSnapshot?.status?.server;
}
function seenAt(d) {
  const t = Number(d?.seen), now = Date.now();
  return t > now - 2 * 3600000 && t <= now ? t : now;
}
function onSiegeTimes(d) {
  if (!d || !Array.isArray(d.list)) return;
  const now = seenAt(d);
  const got = eventsHost.noteSiegeTimes(EventsHost.serverOf(settings.get(), listServer(d)), d.list.slice(0, 8), now);
  if (!got.length) return;
  for (const g of got) noteLog(`events: ${g.name} next at ${new Date(g.at).toISOString().slice(0, 16).replace('T', ' ')} UTC, from the game (in ${Math.round((g.at - now) / 60000)} min)`);
  trackerDirty();
  remindersTick();
}
function onWorldBoss(d) {
  if (!d || typeof d !== 'object' || !Number.isInteger(d.code) || !['dead', 'alive'].includes(d.state) || !Number.isFinite(d.at)) return;
  if (eventsHost.noteBoss(EventsHost.serverOf(settings.get(), listServer(d)), d.code, d.state, d.at)) {
    trackerDirty();
    if (d.state === 'alive') remindersTick();
    else keptTick();
  }
}
const castShare = { skills: null };
try {
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'cast-shared.json'), 'utf8'));
  if (d && d.skills && typeof d.skills === 'object') castShare.skills = d.skills;
} catch {  }
function noteServer(snap) {
  const id = Number(snap?.status?.server) || 0;
  if (!snap || snap.viewing || id < 1000 || id > 2999 || id === settings.get().lastServer) return;
  if (!settings.get().lastServer) eventsHost.adoptKills(0, id);
  const ev = settings.get().events || {}, prev = Number(settings.get().lastServer) || 0;
  const keep = prev >= 1000 && prev <= 2999 && !(Number(ev.krGroups?.[String(prev)]) >= 1) ? { krGroups: { [String(prev)]: ev.krGroup || 1 } } : {};
  const kg = Number(ev.krGroups?.[String(id)]);
  const take = kg >= 1 && kg <= 3 && kg !== (ev.krGroup || 1) ? { krGroup: kg } : {};
  settings.set({ lastServer: id, ...(Object.keys(keep).length || Object.keys(take).length ? { events: { ...keep, ...take } } : {}) });
  broadcast('settings', settings.get());
  trackerDirty();
}

const TOAST_W = 420;
const isTrackNotice = (id) => id === 'cube' || id === 'cube:big' || /^track:/.test(String(id ?? ''));
function trackCfg() {
  const t = settings.get().trackNotices || {};
  return { own: t.place === 'custom', at: t.at || null, scale: Math.max(0.6, Math.min(1.6, Number(t.scale) || 1)) };
}
function remindScale() { return Math.max(0.6, Math.min(1.6, Number(settings.get().events?.toastScale) || 1)); }
function sysCfg() {
  const s = settings.get().sysAlerts || {};
  return { at: s.at || null, scale: Math.max(0.6, Math.min(1.6, Number(s.scale) || 1)) };
}
const trackOwnNow = () => (trackCfg().own && !!trackNotices.spot()) || trackNotices.moving;

function makeNotices(kind) {
  const track = kind === 'track';
  const sys = kind === 'sys';
  const N = {
    kind,
    win: null,
    ready: false,
    queue: [],
    recoveredAt: 0,
    fit: 0,
    moving: false,
    dragFrom: null,
    sizeFrom: null,
    regions: [],
    ignored: null,
    moveAt: 'top',
    now: new Map(),
    ch: track ? { toast: 'track-toast', mode: 'track-mode' } : sys ? { toast: 'sys-toast', mode: 'sys-mode' } : { toast: 'toast', mode: 'toast-mode' },
  };
  N.width = () => Math.round(TOAST_W * (sys ? Math.max(1, sysCfg().scale) : Math.max(1, track || !trackOwnNow() ? trackCfg().scale : 1, track ? 1 : remindScale())));
  N.place = () => (track ? (trackCfg().own && !!N.spot() ? 'custom' : null) : sys ? (N.spot() ? 'custom' : 'own') : settings.get().events?.toastPlace || 'top');
  N.spot = () => {
    const at = track ? trackCfg().at : sys ? sysCfg().at : settings.get().events?.toastAt;
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return null;
    const probe = { x: at.x, y: at.at === 'bottom' ? at.y - 60 : at.y, width: TOAST_W, height: 60 };
    return visibleOnSomeDisplay(probe) ? at : null;
  };
  N.bounds = () => {
    let width = N.width();
    const place = N.place();
    if (track && place !== 'custom' && !N.moving) { const b = notices.bounds(); width = Math.min(width, b.width); return { ...b, x: b.x + Math.round((b.width - width) / 2), width }; }
    const spot = (place === 'custom' || N.moving) ? N.spot() : null;
    const wa = spot ? screen.getDisplayMatching({ x: spot.x, y: spot.at === 'bottom' ? spot.y - 60 : spot.y, width, height: 60 }).workArea : gameDisplay().workArea;
    width = Math.min(width, wa.width);
    const height = Math.min(wa.height, Math.max(300, N.fit));
    const onScreenY = (y) => Math.round(Math.max(wa.y, Math.min(y, wa.y + wa.height - height)));
    if (spot && !N.moving) {
      const x = Math.round(Math.max(wa.x, Math.min(spot.x - (width - TOAST_W) / 2, wa.x + wa.width - width)));
      if (spot.at === 'bottom') return { width, height, x, y: Math.round(Math.max(wa.y, Math.min(spot.y, wa.y + wa.height) - height)), at: 'bottom' };
      return { width, height, x, y: onScreenY(spot.y), at: 'top' };
    }
    if (N.moving && N.win && !N.win.isDestroyed() && N.win.isVisible()) {
      const b = N.win.getBounds();
      return { width, height, x: b.x, y: N.moveAt === 'bottom' ? b.y + b.height - height : b.y, at: N.moveAt };
    }
    if (place === 'meter' && overlay && !overlay.isDestroyed()) {
      const o = overlay.getBounds();
      const below = o.y + o.height + height + 4 <= wa.y + wa.height;
      return { width, height, x: Math.round(Math.max(wa.x, Math.min(o.x + o.width / 2 - width / 2, wa.x + wa.width - width))), y: onScreenY(below ? o.y + o.height + 4 : o.y - height - 4), at: below ? 'top' : 'bottom' };
    }
    if (sys) {
      const mid = (settings.get().events?.toastPlace || 'top') === 'center';
      const x = wa.x + Math.round((wa.width - width) / 2);
      let y = wa.y + Math.round(wa.height * (mid ? 0.06 : 0.32));
      const r = notices.bounds();
      if (x < r.x + r.width && x + width > r.x && y < r.y + r.height && y + height > r.y) {
        const below = r.y + r.height + 4, above = r.y - height - 4;
        const fitsBelow = below + height <= wa.y + wa.height, fitsAbove = above >= wa.y;
        const wantAbove = y + height / 2 < r.y + r.height / 2;
        if (wantAbove ? fitsAbove : !fitsBelow && fitsAbove) y = above;
        else if (fitsBelow) y = below;
      }
      return { width, height, x, y: onScreenY(y), at: 'top' };
    }
    const y = place === 'center' ? wa.y + Math.round(wa.height * 0.32) : wa.y + Math.round(wa.height * 0.06);
    return { width, height, x: wa.x + Math.round((wa.width - width) / 2), y: onScreenY(y), at: 'top' };
  };
  N.ensure = () => {
    if (N.win && !N.win.isDestroyed()) return N.win;
    if (quitting) return null;
    N.ready = false;
    N.ignored = null;
    N.queue = N.upNow();
    const { at, ...b } = N.bounds();
    const w = N.win = overlayWindow(b, track ? 'DaevaMeter — Tracking notices' : sys ? 'DaevaMeter — System alerts' : 'DaevaMeter — Notices', { autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false });
    w.setIgnoreMouseEvents(true);
    N.ignored = true;
    w.loadFile(path.join(RENDERER, 'toast.html'), track || sys ? { query: { kind } } : undefined);
    w.on('closed', () => { if (N.win === w) { N.win = null; N.ready = false; N.ignored = null; N.dragFrom = null; N.sizeFrom = null; N.regions = []; syncClickWatch(); } });
    w.webContents.on('render-process-gone', () => {
      if (w.isDestroyed() || N.win !== w) return;
      const visible = w.isVisible();
      w.destroy();
      const now = Date.now();
      if (quitting || now - N.recoveredAt < 5000 || (!N.moving && !N.upNow().length)) return;
      N.recoveredAt = now;
      const next = N.ensure();
      if (visible && next) { next.showInactive(); next.setAlwaysOnTop(true, 'screen-saver'); next.moveTop(); }
    });
    return w;
  };
  N.show = (n) => {
    const w = N.ensure();
    if (!w) return;
    const { at, ...b } = N.bounds();
    if (!n.op) {
      if (!N.dragFrom && !N.sizeFrom) w.setBounds(b);
      if (!w.isVisible()) w.showInactive();
      w.setAlwaysOnTop(true, 'screen-saver');
      w.moveTop();
    }
    const msg = { ...n, at, ...(n.op === 'remove' ? {} : { scale: sys ? sysCfg().scale : isTrackNotice(n.id) ? trackCfg().scale : remindScale() }) };
    if (N.ready) w.webContents.send(N.ch.toast, msg);
    else { N.queue.push(msg); if (N.queue.length > 20) N.queue.shift(); }
    if (n.op === 'remove') N.now.delete(n.id);
    else if (n.id) {
      const { op, ...rest } = msg;
      const was = N.now.get(n.id);
      const sizeOnly = n.op === 'update' && Object.keys(n).every((k) => k === 'id' || k === 'op' || k === 'scale');
      if (!sizeOnly || was) N.now.set(n.id, { msg: { ...(was?.msg || {}), ...rest }, at: sizeOnly ? was.at : Date.now() });
      if (N.now.size > 20) N.now.delete(N.now.keys().next().value);
    }
    streamSend(N.ch.toast, { ...msg, sound: false });
  };
  N.upNow = () => {
    const now = Date.now();
    const out = [];
    for (const [id, x] of N.now) {
      if (!x.msg.sticky && !x.msg.keep && now - x.at > Math.max(2000, Math.min(60000, Number(x.msg.ttl) || 9000))) { N.now.delete(id); continue; }
      out.push({ ...x.msg, sound: false });
    }
    return out;
  };
  N.mode = (at) => ({ move: N.moving, at, hud: hud.on, scale: track ? trackCfg().scale : sys ? sysCfg().scale : remindScale() });
  N.reseat = () => {
    const w = N.win;
    if (!N.moving || !w || w.isDestroyed()) return;
    N.moving = false;
    const fresh = track && N.place() !== 'custom';
    const { at, ...b } = N.bounds();
    N.moving = true;
    if (fresh) {
      const wa = screen.getDisplayMatching(b).workArea;
      b.y = Math.round(Math.max(wa.y, Math.min(b.y + (at === 'bottom' ? -110 : 110), wa.y + wa.height - b.height)));
    }
    N.moveAt = at === 'bottom' ? 'bottom' : 'top';
    w.setBounds(b);
    N.tellMode(N.moveAt);
    N.moved?.();
  };
  N.hudKeep = () => {
    const w = N.win;
    if (!N.moving || !w || w.isDestroyed()) return;
    const b = w.getBounds();
    const ex = N.regions[0] || { x: 0, y: N.moveAt === 'bottom' ? b.height - 62 : 6, width: b.width, height: 56 };
    const wa = screen.getDisplayMatching(b).workArea;
    const top = b.y + ex.y;
    const bottom = top + ex.height;
    const low = (top + bottom) / 2 > wa.y + wa.height / 2;
    const x = Math.round(b.x + (b.width - TOAST_W) / 2);
    const spot = low ? { x, y: bottom + 6, at: 'bottom' } : { x, y: top - 6, at: 'top' };
    updateSettings(track ? { trackNotices: { place: 'custom', at: spot } } : sys ? { sysAlerts: { at: spot } } : { events: { toastPlace: 'custom', toastAt: spot } });
  };
  N.tellMode = (at) => {
    const mode = N.mode(at);
    if (N.ready && N.win && !N.win.isDestroyed()) N.win.webContents.send(N.ch.mode, mode);
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send(N.ch.mode, mode);
    streamSend(N.ch.mode, mode);
  };
  N.move = (on, save = true) => {
    if (track && !FEATURES.tracking) return false;
    if (quitting) { N.moving = false; return false; }
    const was = N.moving;
    if (!on && !was) return false;
    const w = N.ensure();
    if (!w) { N.moving = false; return false; }
    if (on && !was) {
      const fresh = track && N.place() !== 'custom';
      const { at, ...b } = N.bounds();
      if (fresh) {
        const wa = screen.getDisplayMatching(b).workArea;
        b.y = Math.round(Math.max(wa.y, Math.min(b.y + (at === 'bottom' ? -110 : 110), wa.y + wa.height - b.height)));
      }
      N.moveAt = at === 'bottom' ? 'bottom' : 'top';
      N.moving = true;
      N.regions = [];
      w.setBounds(b);
      if (!w.isVisible()) w.showInactive();
      w.setAlwaysOnTop(true, 'screen-saver');
      w.moveTop();
      if (track) rehomeTracked();
    } else if (!on) {
      N.moving = false;
      N.dragFrom = null;
      N.sizeFrom = null;
      const b = w.getBounds();
      const ex = N.regions[0] || { x: 0, y: N.moveAt === 'bottom' ? b.height - 62 : 6, width: b.width, height: 56 };
      const wa = screen.getDisplayMatching(b).workArea;
      const top = b.y + ex.y;
      const bottom = top + ex.height;
      const low = (top + bottom) / 2 > wa.y + wa.height / 2;
      const x = Math.round(b.x + (b.width - TOAST_W) / 2);
      const spot = low ? { x, y: bottom + 6, at: 'bottom' } : { x, y: top - 6, at: 'top' };
      N.regions = [];
      if (save) updateSettings(track ? { trackNotices: { place: 'custom', at: spot } } : sys ? { sysAlerts: { at: spot } } : { events: { toastPlace: 'custom', toastAt: spot } });
      else if (track) rehomeTracked();
    }
    N.ignored = null;
    N.applyClickThrough();
    if (!N.moving) { w.setIgnoreMouseEvents(true); N.ignored = true; }
    const nb = N.bounds();
    if (!N.moving && w.isVisible()) { const { at, ...b } = nb; w.setBounds(b); }
    N.tellMode(nb.at);
    rebuildTray();
    N.moved?.();
    return N.moving;
  };
  N.placeNow = () => {
    if (!N.win || N.win.isDestroyed() || N.moving) return;
    const { at, ...b } = N.bounds();
    if (N.win.isVisible()) N.win.setBounds(b);
    N.tellMode(at);
    N.moved?.();
  };
  N.moved = null;
  N.applyClickThrough = () => {
    const w = N.win;
    if (!w || w.isDestroyed() || !w.isVisible()) return;
    const b = w.getBounds();
    const point = () => cursorPoint();
    const on = hud.on ? true : !N.moving ? (N.regions.length ? shouldIgnore({ enabled: true, popupOpen: false, pressed: false, point: point(), bounds: b, regions: N.regions }) : true)
      : N.dragFrom || N.sizeFrom ? false
        : shouldIgnore({ enabled: true, popupOpen: false, pressed: false, point: point(), bounds: b, regions: N.regions.length ? N.regions : [{ x: 0, y: 0, width: b.width, height: b.height }] });
    if (N.ignored !== on) { w.setIgnoreMouseEvents(on, !hud.on && (N.moving || N.regions.length) ? { forward: true } : undefined); N.ignored = on; }
  };
  return N;
}
const notices = makeNotices('events');
const trackNotices = makeNotices('track');
const sysNotices = makeNotices('sys');
function sysFollowReminders() {
  if (sysNotices.place() === 'custom') return;
  if (sysNotices.dragFrom || sysNotices.sizeFrom || hud.drag?.id === 'sys') return;
  if (sysNotices.moving) sysNotices.reseat();
  else sysNotices.placeNow();
}
notices.moved = sysFollowReminders;
const noticeWins = () => [notices, trackNotices, sysNotices];
const noticesOf = (sender) => noticeWins().find((N) => N.win && !N.win.isDestroyed() && N.win.webContents === sender) || null;
function notice(n) {
  const to = isTrackNotice(n?.id) && trackOwnNow() ? trackNotices : notices;
  if (n?.id != null && (to === notices ? trackNotices : notices).now.has(n.id)) rehomeTracked();
  to.show(n);
}
function rehomeTracked() {
  const to = trackOwnNow() ? trackNotices : notices;
  const from = to === notices ? trackNotices : notices;
  for (const [id, x] of [...from.now]) {
    if (!isTrackNotice(id)) continue;
    from.show({ id, op: 'remove' });
    const { op, at, ...msg } = x.msg;
    to.show({ ...msg, sound: false });
  }
}
function resizeTracked() {
  const s = trackCfg().scale;
  for (const N of noticeWins()) {
    for (const [id] of N.now) if (isTrackNotice(id)) N.show({ id, op: 'update', scale: s });
    if (N.win && !N.win.isDestroyed() && N.win.isVisible() && !N.dragFrom) { const { at, ...b } = N.bounds(); N.win.setBounds(b); }
    if (N === trackNotices && N.moving) N.tellMode(N.moveAt);
  }
}
function resizeReminders() {
  const N = notices;
  const s = remindScale();
  for (const [id] of N.now) if (!isTrackNotice(id)) N.show({ id, op: 'update', scale: s });
  if (N.win && !N.win.isDestroyed() && N.win.isVisible() && !N.dragFrom) { const { at, ...b } = N.bounds(); N.win.setBounds(b); }
  if (N.moving) N.tellMode(N.moveAt);
}
handle('toast-size', (event, h) => {
  const N = noticesOf(event.sender);
  if (!N || !Number.isFinite(h)) return false;
  const fit = Math.max(0, Math.min(2000, Math.round(h)));
  if (fit === N.fit) return true;
  N.fit = fit;
  if (N.win.isVisible() && !N.dragFrom) { const { at, ...b } = N.bounds(); N.win.setBounds(b); }
  N.moved?.();
  return true;
});
handle('toast-ready', (event) => {
  const N = noticesOf(event.sender);
  if (!N) return false;
  N.ready = true;
  N.win.webContents.send(N.ch.mode, N.mode(N.bounds().at));
  for (const m of N.queue.splice(0)) N.win.webContents.send(N.ch.toast, m);
  return true;
});
handle('toast-dismiss', (event, id) => {
  const N = noticesOf(event.sender);
  if (!N || typeof id !== 'string' || id.length > 200) return false;
  if (!N.now.has(id)) return false;
  N.now.delete(id);
  streamSend(N.ch.toast, { id, op: 'remove' });
  return true;
});
handle('toast-idle', (event) => {
  const N = noticesOf(event.sender);
  if (N && N.win.isVisible() && !N.moving && !N.upNow().length) { N.win.hide(); N.hiddenAt = Date.now(); N.regions = []; syncClickWatch(); }
});
function sweepNotices() {
  for (const N of noticeWins()) {
    const w = N.win;
    if (w && !w.isDestroyed() && !w.isVisible() && !N.moving && !hud.on && N.hiddenAt && Date.now() - N.hiddenAt > 120000 && !N.upNow().length) w.destroy();
  }
}
handle('toast-move', (event, on, which) => (noticesOf(event.sender) || (which === 'track' ? trackNotices : which === 'sys' ? sysNotices : notices)).move(on === true));
handle('toast-regions', (event, value) => {
  const N = noticesOf(event.sender);
  if (!N) return false;
  N.regions = rectangles(value);
  N.applyClickThrough();
  syncClickWatch();
  return true;
});
const keptNoticesUp = () => noticeWins().some((N) => N.win && !N.win.isDestroyed() && !N.moving && N.regions.length > 0);
function onNoticePress(c) {
  if (c && c.button && c.button !== 'left') return;
  if (hud.on) return;
  const p = screen.getCursorScreenPoint();
  if (noticeCovered(p)) return;
  for (const N of noticeWins()) {
    const w = N.win;
    if (!w || w.isDestroyed() || !w.isVisible() || !N.ready || N.moving || !N.regions.length) continue;
    const b = w.getBounds();
    const x = p.x - b.x, y = p.y - b.y;
    if (N.regions.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)) w.webContents.send(N.ch.toast, { op: 'press', x, y });
  }
}
function noticeCovered(p) {
  const never = new Set([ringWin, petWins.target.win, AW.win, ...noticeWins().map((N) => N.win)]);
  if (!castMoving) for (const w of [castWin, ...castSlots.map((C) => C.win)]) never.add(w);
  for (const w of BrowserWindow.getAllWindows()) {
    if (never.has(w) || w.dmNoMouse || w.isDestroyed() || !w.isVisible() || w.isMinimized() || !w.isAlwaysOnTop()) continue;
    const b = w.getBounds();
    if (p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height) return true;
  }
  return false;
}
let trackSizeSaved = 0;
handle('toast-drag', (event, d) => {
  const N = noticesOf(event.sender);
  if (!N || !N.moving || !d || typeof d !== 'object') return false;
  const w = N.win;
  if (d.phase === 'start') { N.dragFrom = w.getBounds(); return true; }
  if (d.phase === 'move') {
    if (!N.dragFrom || !Number.isFinite(d.dx) || !Number.isFinite(d.dy) || Math.abs(d.dx) > 20000 || Math.abs(d.dy) > 20000) return false;
    w.setBounds({ ...N.dragFrom, x: Math.round(N.dragFrom.x + d.dx), y: Math.round(N.dragFrom.y + d.dy) });
    return true;
  }
  if (d.phase === 'end') {
    N.dragFrom = null;
    const { at, ...b } = N.bounds();
    w.setBounds(b);
    if (hud.on) N.hudKeep();
    return true;
  }
  if (N !== trackNotices) return false;
  if (d.phase === 'size-start') { N.sizeFrom = { scale: trackCfg().scale, width: w.getBounds().width }; return true; }
  if (d.phase === 'size' || d.phase === 'size-end') {
    const from = N.sizeFrom;
    if (!from || !Number.isFinite(d.dx) || Math.abs(d.dx) > 20000) { if (d.phase === 'size-end') N.sizeFrom = null; return false; }
    const scale = sizeStep(from.scale * (from.width + 2 * d.dx) / from.width);
    if (d.phase === 'size-end') N.sizeFrom = null;
    const now = Date.now();
    if (scale !== trackCfg().scale && (d.phase === 'size-end' || now - trackSizeSaved > 120)) { trackSizeSaved = now; updateSettings({ trackNotices: { scale } }); }
    return true;
  }
  return false;
});
const sizeStep = (v) => Math.round(Math.max(0.6, Math.min(1.6, Number(v) || 1)) * 20) / 20;

function gameRunning() {
  if (vis.gameRunning === false) return false;
  return vis.gameRunning === true || gameWin.running === true || vis.gamePid > 0;
}
function clockTime(ms, s = settings.get()) {
  const c = s.events?.clock || 'auto';
  const o = { hour: 'numeric', minute: '2-digit' };
  const pc = c === 'auto' ? pcClock() : '';
  if (c === '12' || pc === '12') o.hour12 = true;
  if (c === '24' || pc === '24') o.hourCycle = 'h23';
  try { return new Intl.DateTimeFormat(app.getLocale?.() || undefined, o).format(new Date(ms)); } catch { return new Date(ms).toTimeString().slice(0, 5); }
}
const KEPT_AFTER_MS = 5 * 60000;
const START_SHOWN_MS = 5000;
const BOSS_LATER_MS = 10 * 60000;
function bossDownSince(m, now, s) {
  if (!m.world || !Array.isArray(m.codes) || !m.codes.length) return false;
  const server = lastSnapshot?.status?.server;
  return m.codes.every((code) => {
    const b = eventsHost.bossNow(s, server, code);
    if (!b) return false;
    return m.kind === 'start' ? b.back != null && b.back > m.start + BOSS_LATER_MS : Number.isFinite(m.came) && b.dead > m.came;
  });
}
const ABYSS_PICS = { 'watcher-kaira': 'ut_256_mob_beritrad_01', 'argo-spirit-king': 'ut_256_mob_eleking_01_v02', 'exec-tamasa': 'ut_256_mob_radvima_01', 'exec-argo': 'ut_256_mob_eleking_01_v02', 'exec-kaira': 'ut_256_mob_beritrad_01', 'exec-dramos': 'ut_256_mob_kashapa_01', 'exec-marakha': 'ut_256_mob_nahid_01', 'exec-ducal': 'ut_256_mob_evspirit_02', nahma: 'ut_256_mob_abboss_01', 'nahma-enraged': 'ut_256_mob_abboss_01' };
const eventPics = new Map();
const BOSS_ICON = 'map/field-boss--b6764a53.webp';
let noticeTints = null;
function tintOf(pic) {
  if (typeof pic !== 'string') return null;
  if (!noticeTints) { try { noticeTints = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'notice-tints.json'), 'utf8')); } catch { noticeTints = {}; } }
  const c = Object.hasOwn(noticeTints, pic) ? noticeTints[pic] : null;
  return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : null;
}
function eventPic(id) {
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,60}$/.test(id)) return null;
  if (eventPics.has(id)) return eventPics.get(id);
  let pic = null;
  try {
    const boss = eventsHost.dropsFor(id)?.pic || ABYSS_PICS[id];
    if (typeof boss === 'string' && fs.existsSync(path.join(ROOT, 'assets', BOSS_ICON))) pic = BOSS_ICON;
    else if (fs.existsSync(path.join(ROOT, 'assets', 'events', `${id}.png`))) pic = `events/${id}.png`;
  } catch {  }
  eventPics.set(id, pic);
  return pic;
}
function nodePic(code) {
  const icon = knownObjects?.objects?.[code]?.icon ?? knownObjects?.[code]?.icon;
  return typeof icon === 'string' && /^[A-Za-z0-9_]{1,80}$/.test(icon) && fs.existsSync(path.join(ROOT, 'assets', 'nodes', `${icon}.webp`)) ? `nodes/${icon}.webp` : null;
}
function keptTick(now = Date.now(), s = settings.get()) {
  for (const [id, x] of [...notices.now]) {
    const m = x.msg;
    if (!m.keep || !Number.isFinite(m.start)) continue;
    if (bossDownSince(m, now, s)) { notice({ id, op: 'remove' }); continue; }
    if ((m.world || m.mapEv) && m.server && EventsHost.serverOf(s, lastSnapshot?.status?.server) !== m.server) { notice({ id, op: 'remove' }); continue; }
    if (m.mapEv && m.kind === 'before') { const at = eventsHost.startOf(m.mapEv, m.occ, s, lastSnapshot?.status?.server, now); if (at == null || Math.abs(at - m.start) > 1000) { notice({ id, op: 'remove' }); continue; } }
    if (m.kind === 'before') {
      if (now >= m.start) notice({ id, op: 'remove' });
    } else if (m.kind === 'start') {
      if (Number.isFinite(m.end) ? now >= m.end : now - (Number.isFinite(m.came) ? m.came : m.start) >= START_SHOWN_MS) notice({ id, op: 'remove' });
    } else if (now - m.start >= KEPT_AFTER_MS) notice({ id, op: 'remove' });
  }
}
function remindersTick() {
  syncCube();
  syncTracked();
  keptTick();
  const s = settings.get();
  const st = lastSnapshot?.status || {};
  const quiet = s.events?.remind === false || (gameRunning() && s.events?.quietInDungeons !== false && !!st.inDungeon) || (s.events?.whenClosed === false && !gameRunning());
  let r;
  try { r = eventsHost.tick(Date.now(), s, st.server, quiet); } catch (e) { noteLog(`events: ${e.message}`); return; }
  const rang = new Set();
  for (const d of r.due) {
    const list = [d];
    const moment = `${d.kind}|${d.start}`;
    const sound = s.events?.sound !== false && !rang.has(moment);
    rang.add(moment);
    const hm = clockTime(d.start, s);
    const late = d.kind === 'start' && Date.now() - d.start > 30000;
    const m = Math.max(1, Math.round((d.start - Date.now()) / 60000));
    const kept = s.events?.keep === true;
    const joinedLate = d.kind === 'start' && Date.now() - d.start > 90000;
    const ends = (kept || joinedLate) && d.kind === 'start' && !d.world && Number.isFinite(d.end) && d.end > d.start && d.end > Date.now() ? d.end : null;
    const body = d.kind === 'before' && kept ? { key: d.world ? 'Back in **{c}** · {t}' : 'Starts in **{c}** · {t}', vals: { c: { until: d.start }, t: hm } }
      : ends ? { key: d.join ? 'Sign-up closes in **{c}** · {t}' : 'Ends in **{c}** · {t}', vals: { c: { until: ends }, t: clockTime(ends, s) } }
      : d.world
        ? (d.kind === 'before' ? { key: 'Back in **{m} min** · {t}', vals: { m, t: hm } } : { key: late ? 'Should have come back a moment ago' : '**Should be back now**' })
        : (d.kind === 'before' ? { key: 'Starts in **{m} min** · {t}', vals: { m, t: hm } } : { key: late ? 'Started a moment ago' : '**Starting now**' });
    if (d.kind === 'start') for (const x of list) if (notices.now.has(`${x.key}#before`)) notice({ id: `${x.key}#before`, op: 'remove' });
    const names = list.map((x) => ({ key: x.name }));
    const leadMs = (Number(s.events?.reminders?.[d.id]?.lead) > 0 ? Math.min(1440, Math.round(Number(s.events.reminders[d.id].lead))) : Math.max(1, Math.min(60, Number(s.events?.lead) || 5))) * 60000;
    const spawns = !!d.world || eventPic(d.id) === BOSS_ICON;
    const row = d.kind === 'before' ? { name: names, v: { until: d.start }, sub: { key: spawns ? 'spawns {t}' : 'starts {t}', vals: { t: hm } }, bar: { from: d.start - leadMs, to: d.start }, soon: kept }
      : ends ? { name: names, v: { until: ends }, sub: { key: d.join ? 'sign-up until {t}' : 'until {t}', vals: { t: clockTime(ends, s) } }, bar: { from: d.start, to: ends } }
        : { name: names, v: { key: 'Now' }, sub: hm };
    notice({
      id: `${d.key}#${d.kind}`, title: list.map((x) => ({ key: x.name })), color: tintOf(eventPic(d.id)) || d.color, icon: d.kind === 'start' ? 'start' : 'bell',
      row, pic: eventPic(d.id),
      body, sound, volume: s.events?.volume ?? 0.5, keep: s.events?.keep === true,
      start: d.start, kind: d.kind, world: !!d.world, left: m,
      ...(d.kind === 'start' && kept ? (ends ? { end: ends } : { came: Date.now() }) : {}),
      ...(d.world ? { codes: list.map((x) => x.code).filter(Number.isInteger), came: Date.now() } : {}),
      ...(d.mapList ? { mapEv: d.id, occ: d.key } : {}),
      ...(d.world || d.mapList ? { server: EventsHost.serverOf(s, lastSnapshot?.status?.server) } : {}),
    });
  }
  if (r.done.length) updateSettings({ events: { reminders: Object.fromEntries(r.done.map((id) => [id, { mode: 'off' }])) } });
}

function nearBody(c) {
  const parts = [c.m == null ? { key: 'within about 100 m' }
    : c.stale ? { key: '**{m} m** away (as you last moved)', vals: { m: c.m } }
      : c.age != null ? { key: '**{m} m** away ({s} s ago)', vals: { m: c.m, s: c.age } }
        : { key: '**{m} m** away', vals: { m: c.m } }];
  if (c.dz != null) parts.push(c.level ? { key: 'level with you' } : c.dz > 0 ? { key: '**{m} m above** you', vals: { m: c.dz } } : { key: '**{m} m below** you', vals: { m: -c.dz } });
  if (c.count > 1) parts.push({ key: '{n} more in view', vals: { n: c.count - 1 } });
  return parts;
}
function nearRow(c, name) {
  const v = c.m == null ? { key: 'about 100 m' } : { key: '{m} m', vals: { m: c.m } };
  const sub = [];
  if (c.dz != null) sub.push(c.level ? { key: 'level' } : c.dz > 0 ? { key: '↑ {m} m', vals: { m: c.dz } } : { key: '↓ {m} m', vals: { m: -c.dz } });
  if (c.stale) sub.push({ key: 'as you last moved' });
  else if (c.age != null) sub.push({ key: '{s} s ago', vals: { s: c.age } });
  return { name, n: c.count, v, sub };
}
const nearValid = (c) => c && typeof c === 'object' && Number.isInteger(c.count) && c.count > 0 && (c.m == null || Number.isFinite(c.m)) && (c.dz == null || Number.isFinite(c.dz)) && (c.age == null || Number.isFinite(c.age));
let cubeState = null;
let cubeBigState = null;
const cubeUp = { cube: { shown: false, key: '' }, 'cube:big': { shown: false, key: '' } };
const chimed = new Set();
function chimeOnce(id) {
  if (id == null || chimed.has(id)) return false;
  chimed.add(id);
  if (chimed.size > 200) chimed.delete(chimed.values().next().value);
  return true;
}
function onCube(c, big) {
  cubeState = FEATURES.tracking && nearValid(c) ? c : null;
  cubeBigState = FEATURES.tracking && nearValid(big) ? big : null;
  syncCube();
}
function syncCube() {
  syncCubeOne('cube', cubeState, settings.get().cubeNotice !== false, 'map/hidden-cube.webp', 'Hidden cube');
  syncCubeOne('cube:big', cubeBigState, settings.get().cubeBigNotice !== false, 'map/large-hidden-cube.webp', 'Large hidden cube');
}
function syncCubeOne(id, state, on, pic, fallback) {
  const s = settings.get();
  const up = cubeUp[id];
  const c = s.trackNotices?.on === false ? null : state;
  if (!c || !on || !gameRunning() || !overGame() || hud.on) {
    if (up.shown) notice({ id, op: 'remove' });
    up.shown = false;
    up.key = '';
    return;
  }
  const name = String(c.name || fallback);
  const n = { id, title: { key: c.count > 1 ? '{name}: the nearest of {n}' : '{name} nearby', vals: { name, n: c.count } }, body: nearBody(c), row: nearRow(c, { key: name }), pic, icon: 'cube', color: tintOf(pic) || '#7ed6a5', sticky: true };
  const key = JSON.stringify(n);
  if (!up.shown) notice({ ...n, sound: s.trackNotices?.sound !== false && chimeOnce(`${c.code || 0}:${c.id}`), volume: s.trackNotices?.volume ?? 0.5 });
  else if (key !== up.key) notice({ ...n, op: 'update' });
  up.shown = true;
  up.key = key;
}

const TRACK_COLORS = ['#f0c36d', '#7fb7ff', '#e39bff'];
const TRACK_NOTICES_MAX = 3;
let trackedStates = [];
const trackShown = new Map();
function onTracked(list) {
  const far = (c) => (Number.isFinite(c.m) ? c.m : Infinity);
  trackedStates = FEATURES.tracking && Array.isArray(list) ? list.filter((c) => nearValid(c) && Number.isInteger(c.code)).map((c, i) => [c, i]).sort((a, b) => far(a[0]) - far(b[0]) || a[1] - b[1]).map(([c]) => c).slice(0, TRACK_NOTICES_MAX) : [];
  syncTracked();
}
function trackedName(code) {
  return usedObjects.nameOf(code) || { key: 'Unnamed #{code}', vals: { code } };
}
function syncTracked() {
  const s = settings.get();
  const track = Array.isArray(s.track) && s.trackNotices?.on !== false ? s.track : [];
  const want = new Map();
  if (gameRunning() && overGame() && !hud.on) for (const c of trackedStates) if (track.includes(c.code)) want.set(c.code, c);
  for (const code of [...trackShown.keys()]) {
    if (want.has(code)) continue;
    notice({ id: `track:${code}`, op: 'remove' });
    trackShown.delete(code);
  }
  for (const [code, c] of want) {
    const slot = Math.max(0, track.indexOf(code));
    const nm = trackedName(code);
    const n = { id: `track:${code}`, title: { key: c.count > 1 ? '{name}: the nearest of {n}' : '{name} nearby', vals: { name: nm, n: c.count } }, body: nearBody(c), row: nearRow(c, typeof nm === 'string' ? { key: nm } : nm), pic: nodePic(code), icon: 'find', color: tintOf(nodePic(code)) || TRACK_COLORS[slot % TRACK_COLORS.length], sticky: true };
    const key = JSON.stringify(n);
    const shown = trackShown.get(code);
    if (!shown) notice({ ...n, sound: s.trackNotices?.sound !== false && chimeOnce(`${code}:${c.id}`), volume: s.trackNotices?.volume ?? 0.5 });
    else if (key !== shown.key) notice({ ...n, op: 'update' });
    trackShown.set(code, { key });
  }
}

function onObjectUsed(u) {
  if (!FEATURES.tracking) return;
  const r = usedObjects.add(u && typeof u === 'object' ? u : null);
  if (!r) return;
  trackingChanged();
}
function trackingList() {
  if (!FEATURES.tracking) return { items: [], track: [], cube: false, cubeBig: false, cubes: [] };
  const track = (Array.isArray(settings.get().track) ? settings.get().track : []).filter((c) => usedObjects.nodes.has(c));
  return { items: usedObjects.list(), track, cube: settings.get().cubeNotice !== false, cubeBig: settings.get().cubeBigNotice !== false, cubes: [...usedObjects.cubes] };
}
function trackingChanged() {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('tracking', trackingList());
  syncTracked();
}
const fromSettings = (event) => FEATURES.tracking && !!settingsWin && !settingsWin.isDestroyed() && event.sender === settingsWin.webContents;
handle('tracking-list', (event) => (fromSettings(event) ? trackingList() : null));

const RingMath = FEATURES.tracking ? require(path.join(RENDERER, 'ring-math.js')) : null;
const RingScreens = require(path.join(RENDERER, '..', 'main', 'ring-screens.js'));
const PieceScreens = require(path.join(RENDERER, '..', 'main', 'piece-screens.js'));
let ringWin = null;
let ringLoaded = false;
let lastRadar = null;
let ringDragFrom = null;
let ringAway = false;
let ringOff = false;
let ringGone = false;
let ringOffTold = { w: null, v: null };
let ringSeen = [];
let ringFixes = [];
let ringPairs = [];
let ringLearned = null;
let ringSuspect = false;
let ringMiss = 0;
let ringOdd = 0;
let ringTps = [];
let ringTpFix = null;
let ringLastFix = null;
let mapLive = null;
let ringSources = null;
const ringEyes = { on: false, cfg: null, key: '', busy: false, stats: null, err: null, failedAt: 0, stopTimer: null, told: 0, since: 0, n: 0, way: 0, gotAny: false, noPic: 0, allFailed: false, said: new Set(), gen: 0, flat: 0, flatSaid: false, goodWays: new Set(), freshFrom: 0 };
let ringLayout = '';
const ringLogSaid = { screens: '', screensAt: 0, pic: '', picAt: 0 };
const RING_RESAY_MS = 600000;
let ringPeek = false;
const RING_KEEP_MS = 120000;
const RING_PAIR_MS = 30000;
const RING_PAIR_M = 12;
const RING_PAIRS = 30;
const RING_EYES_RETRY_MS = 60000;
const RING_EYES_LINGER_MS = 30000;
const RING_GRAB_HEAD = 16;
const RING_EYES_SAY_MS = 120000;
const RING_EYES_QUIET_MS = 6000;
let ringPairEnd = null;
let ringPutBackAt = 0;
function ringOnScreen(b) {
  return screen.getAllDisplays().some(({ bounds: a }) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) >= 0.6 * b.width
    && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) >= 0.6 * b.height);
}
function ringDrawn(r) {
  if (!r?.bounds) return null;
  const now = r.screen ? ringOnItsScreen(r) : null;
  if (now?.moved && ringOnScreen(now.bounds)) return now.bounds;
  return ringOnScreen(r.bounds) ? r.bounds : null;
}
const ringScreenGone = (sc) => !!(sc && sc.id) && !screen.getAllDisplays().some((d) => String(d.id) === String(sc.id));
function ringDefault() {
  const wa = gameDisplay().workArea;
  return { x: wa.x + wa.width - 250, y: wa.y + 40, width: 200, height: 200 };
}
function ringPlaceKey(r) {
  const b = ringDrawn(r) || ringDefault();
  let d = null;
  let lay = null;
  try { const ds = screen.getAllDisplays(); d = RingScreens.displayFor(b, ds); lay = RingScreens.layoutKey(ds); } catch { d = null; }
  return JSON.stringify([b, d ? [String(d.id), d.scaleFactor || 1, d.bounds] : null, r?.bounds ?? null, r?.screen?.id ?? null, lay]);
}
function ringBounds() {
  return ringDrawn(settings.get().ring || {}) || ringDefault();
}
function ringGameRect() {
  return RingScreens.gameDip(screen, gameWin?.rect);
}
function ringOnItsScreen(r) {
  const ds = screen.getAllDisplays();
  const g = ringGameRect();
  return RingScreens.frameNow(r.bounds, r.screen, ds, g ? RingScreens.displayFor(g, ds) : null);
}
function ringScreenOf(b) {
  if (!b) return null;
  return RingScreens.screenOf(RingScreens.displayFor(b, screen.getAllDisplays()));
}
function ringScreenFor(pr, br) {
  if ('bounds' in pr) return pr.bounds ? ringScreenOf(pr.bounds) : null;
  if (pr.how !== 'learned' || !br.bounds || !ringWin || ringWin.isDestroyed()) return undefined;
  const at = boundsOf(ringWin);
  if (['x', 'y', 'width', 'height'].some((k) => Math.abs(at[k] - br.bounds[k]) > 1)) return undefined;
  return ringScreenOf(br.bounds) || undefined;
}
function ringFollowItsScreen() {
  const r = settings.get().ring || {};
  if (!r.bounds || !r.screen) return;
  const now = ringOnItsScreen(r);
  if (!now) return;
  if (!now.moved) {
    const sc = RingScreens.screenOf(now.to), was = r.screen;
    const same = String(sc.id) === String(was.id || '') && ['x', 'y', 'width', 'height'].every((k) => sc[k] === was[k]) && Math.abs(sc.scale - (was.scale || 1)) < 0.001;
    if (!same) updateSettings({ ring: { screen: sc } });
    return;
  }
  if (!ringOnScreen(now.bounds)) return;
  noteLog(`minimap markers: its screen is at ${RingScreens.box(now.to.bounds)} now (was ${RingScreens.box(r.screen)}): the frame went with it to ${RingScreens.box(now.bounds)}`);
  updateSettings({ ring: { bounds: now.bounds, screen: RingScreens.screenOf(now.to) } });
}
function ensureRing() {
  if (!FEATURES.tracking || quitting) return null;
  if (ringWin && !ringWin.isDestroyed()) return ringWin;
  ringLoaded = false;
  const at = ringBounds();
  const w = ringWin = overlayWindow(at, 'DaevaMeter — Minimap markers', { backgroundThrottling: false });
  askedSize.set(w, { width: Math.round(at.width), height: Math.round(at.height) });
  w.setIgnoreMouseEvents(true);
  w.loadFile(path.join(RENDERER, 'ring.html'));
  w.on('closed', () => { if (ringWin === w) { ringWin = null; ringLoaded = false; ringDragFrom = null; ringEyesOff(); } });
  w.webContents.on('did-finish-load', () => { ringLoaded = true; ringEyesOff(); ringTell(); ringShownTell(); ringPeekTell(); syncRing(); });
  w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy(); });
  return w;
}
const ringFollowOn = () => FEATURES.tracking && settings.get().ring?.follow !== false;
const ringInDungeon = () => !!lastRadar?.dungeon || ringAway;
const ringFollowHere = () => ringFollowOn() && !ringInDungeon();
let ringDgSaid = false;
let ringDgTell = false;
const ringLearnShown = () => (ringLearned ? (ringLearned.sure ? RingMath.LEARN_N : Math.min(ringLearned.n, RingMath.LEARN_N - 1)) : 0);
function ringHalfH() {
  const h = ringWin && !ringWin.isDestroyed() ? ringWin.getBounds().height : settings.get().ring?.bounds?.height || 200;
  return Math.max(10, h / 2 - 3);
}
function ringChart() {
  if (!lastRadar?.dungeon || lastRadar.replay || !ringFollowOn() || typeof MAP_DATA === 'undefined') return null;
  const map = lastRadar.map, zone = MAP_DATA.zones?.[map];
  if (!zone || !/^dungeons\/[a-z0-9-]+$/.test(zone.pic) || !Array.isArray(zone.img) || zone.img.length !== 4 || !zone.img.every(Number.isFinite)) return null;
  return { map, visit: lastRadar.visit, pic: zone.pic, img: zone.img };
}
function ringView() {
  const r = settings.get().ring || {};
  const me = lastRadar?.me || null;
  const fix = me && lastRadar?.fix && Number.isFinite(lastRadar.fix.x) ? lastRadar.fix : null;
  const chart = ringChart();
  const from = ringHideNow() ? null : fix || me;
  const things = from ? (lastRadar.things || []).map((t) => ({ id: t.id, cube: !!t.cube, ...(t.cube && t.big ? { big: true } : {}), n: t.n, mk: t.cube ? null : nodeMark(t.code), dx: (t.x - from.x) / 100, dy: (t.y - from.y) / 100, dz: me.z != null && t.z != null ? (t.z - me.z) / 100 : null })) : [];
  const origin = from || (chart && (fix || me || lastRadar.origin));
  const pets = origin ? (lastRadar.pets || []).map((p) => ({ pet: p.pet, live: !!p.live, k: p.live && p.id != null ? `l${p.pet}#${p.id}` : `${p.live ? 'l' : 's'}${p.pet}:${p.x}:${p.y}`, dx: (p.x - origin.x) / 100, dy: (p.y - origin.y) / 100 })) : [];
  return {
    rot: r.rot ?? null, rangeM: r.rangeM || 60, flip: r.flip === true,
    me: me && (!chart || from) ? { age: me.age, carried: !!me.carried } : null, things, pets,
    fix: fix && Number.isFinite(fix.wall) ? { wall: fix.wall, at: fix.at, x: fix.x / 100, y: fix.y / 100 } : null,
    carry: me && fix ? { dx: (me.x - fix.x) / 100, dy: (me.y - fix.y) / 100 } : { dx: 0, dy: 0 },
    follow: ringFollowOn(),
    dungeon: ringInDungeon(),
    ...(chart ? { chart, origin: origin && { x: origin.x / 100, y: origin.y / 100 } } : {}),
    edge: Number.isFinite(ringDgEdge) ? ringDgEdge : null,
    tp: Number.isFinite(lastRadar?.tp) ? lastRadar.tp : null,
  };
}
function ringTell() {
  if (ringWin && !ringWin.isDestroyed() && ringLoaded) ringWin.webContents.send('ring-radar', ringView());
}
function ringShownTell() {
  if (ringDgPosition && (!ringWin || ringWin.isDestroyed() || !ringWin.isVisible())) ringDgClear();
  if (ringWin && !ringWin.isDestroyed() && ringLoaded) ringWin.webContents.send('ring-shown', ringWin.isVisible());
}
function ringState() {
  const r = settings.get().ring || {};
  return {
    on: r.on === true, lined: r.rot != null, rangeM: r.rangeM || 60, how: r.rot == null ? null : r.how === 'learned' ? 'learned' : 'walked',
    away: ringAway,
    follow: !ringFollowOn() ? 'off' : ringEyes.err ? 'error' : !ringEyes.on ? 'idle' : ringSuspect ? 'unsure' : ringSeen.length && Date.now() - ringSeen[ringSeen.length - 1][0] < 3000 ? 'on' : 'starting',
    err: ringEyes.err || null,
    blocked: !!ringEyes.allFailed,
    way: RING_WAYS[ringEyes.way] || 'screen',
    learn: { n: ringLearnShown(), need: RingMath.LEARN_N },
  };
}
function ringStateSend() {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('ring-mode', ringState());
}
function ringWanted() {
  if (hud.on) return settings.get().ring?.on === true;
  if (ringAway || ringOff) return false;
  const r = settings.get().ring || {};
  if (r.on !== true || !overGame()) return false;
  if (ringFollowOn() && r.bounds) return true;
  return r.rot != null && !!lastRadar?.me && ((lastRadar.things || []).length > 0 || (lastRadar.pets || []).length > 0);
}
function syncRing() {
  if (!FEATURES.tracking) return;
  if (settings.get().ring?.on !== true) {
    if (ringWin && !ringWin.isDestroyed()) ringWin.destroy();
    ringWin = null;
    ringEyesOff();
    return;
  }
  const w = ensureRing();
  if (!w || !ringLoaded) return;
  const want = ringWanted();
  if (want && !w.isVisible()) { w.showInactive(); w.setAlwaysOnTop(true, 'screen-saver'); w.moveTop(); ringEyes.sawAt = Date.now(); ringShownTell(); }
  else if (!want && w.isVisible()) { w.hide(); ringShownTell(); }
  if (!ringDragFrom && !hud.on) ringFollowItsScreen();
  if (!ringDragFrom && Date.now() - ringPutBackAt > 3000) {
    const at = boundsOf(w), to = ringBounds();
    if (['x', 'y', 'width', 'height'].some((k) => Math.abs(at[k] - to[k]) > 1)) {
      ringPutBackAt = Date.now();
      setBoundsOf(w, to);
      noteLog(`minimap markers: its frame was at ${at.x},${at.y} ${at.width}×${at.height}: put back at ${to.x},${to.y} ${to.width}×${to.height}`);
    }
  }
  syncRingEyes();
}

function ringEyesWanted() {
  const r = settings.get().ring || {};
  return !!ringWin && !ringWin.isDestroyed() && ringLoaded && ringWin.isVisible() && !hud.on && !ringAway && !ringOff && !lastRadar?.replay && ringFollowOn() && r.on === true && !!r.bounds;
}
function syncRingEyes() {
  if (ringEyesWanted()) {
    if (ringEyes.stopTimer) { clearTimeout(ringEyes.stopTimer); ringEyes.stopTimer = null; }
    if (ringEyes.on && ringEyes.sawAt && Date.now() - ringEyes.sawAt > (ringEyes.quiet || RING_EYES_QUIET_MS)) {
      if (!ringEyes.gotAny && ++ringEyes.noPic >= 3) { ringEyesFailed('no picture came'); return; }
      if ((ringEyes.quiet || RING_EYES_QUIET_MS) === RING_EYES_QUIET_MS) noteLog('minimap markers: no picture of the minimap for a while: watching it anew');
      ringEyes.quiet = Math.min(60000, (ringEyes.quiet || RING_EYES_QUIET_MS) * 2);
      ringEyesStop();
    }
    ringEyesStart();
  } else if (ringEyes.on && (hud.on || ringAway || ringGone || lastRadar?.replay || !ringFollowOn() || settings.get().ring?.on !== true)) {
    if (ringEyes.stopTimer) { clearTimeout(ringEyes.stopTimer); ringEyes.stopTimer = null; }
    ringEyesStop();
  } else if (ringEyes.on && !ringEyes.stopTimer) {
    ringEyes.stopTimer = setTimeout(() => { ringEyes.stopTimer = null; if (!ringEyesWanted()) ringEyesStop(); }, RING_EYES_LINGER_MS);
  }
}
const RING_WAYS = ['screen', 'desktop', 'window', 'helper'];
const RING_WAY_SAID = { screen: 'the screen', desktop: 'the whole desktop', window: 'the game\u2019s window', helper: 'the capture helper' };
function ringLayoutCheck() {
  let k;
  try { k = RingScreens.layoutKey(screen.getAllDisplays()); } catch { return false; }
  if (k === ringLayout) return false;
  const was = ringLayout;
  ringLayout = k;
  if (!was) return false;
  ringSources = null;
  ringEyes.key = '';
  if (ringEyes.busy) { ringEyes.gen++; ringEyes.busy = false; }
  ringEyes.way = 0;
  ringEyes.goodWays.clear();
  ringEyes.freshFrom = ringEyes.n + 1;
  ringEyes.failedAt = 0;
  ringEyes.noPic = 0;
  ringEyes.quiet = 0;
  ringEyes.said.clear();
  noteLog('minimap markers: the screens changed: looking for the minimap anew, from the screen');
  return true;
}
function ringWayArea(way, b) {
  const ds = screen.getAllDisplays();
  const layout = RingScreens.layoutKey(ds);
  if (way === 'screen') {
    const d = RingScreens.displayFor(b, ds);
    if (!d) return { err: 'no screen under the frame' };
    return { key: JSON.stringify([way, d.id, b, d.bounds, layout]), d, ds, layout, display: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height } };
  }
  if (way === 'desktop') {
    const got = RingScreens.desktopArea(ds, b, (r) => RingScreens.toPx(screen, r));
    if (got.err) return { err: got.err };
    return { key: JSON.stringify([way, got.display, b, got.px, layout]), display: got.display, px: got.px, ds, layout };
  }
  if (way === 'helper') {
    let px = null;
    try { px = RingScreens.toPx(screen, { x: b.x, y: b.y, width: b.width, height: b.height }); } catch (e) { return { err: `the frame couldn’t be placed (${String(e?.message || e).slice(0, 80)})` }; }
    if (!px || !(px.width >= 8) || !(px.height >= 8)) return { err: 'the frame couldn’t be placed' };
    px = { x: Math.round(px.x), y: Math.round(px.y), width: Math.round(px.width), height: Math.round(px.height) };
    return { key: JSON.stringify([way, b, px, layout]), display: { x: b.x, y: b.y, width: b.width, height: b.height }, px, ds, layout };
  }
  const r = gameWin?.rect, c = gameWin?.client;
  if (!r || !(r.w > 0) || !(r.h > 0)) return { err: 'the game\u2019s window isn\u2019t known' };
  const dip = (q) => (process.platform === 'win32' ? screen.screenToDipRect(null, { x: q.x, y: q.y, width: q.w, height: q.h }) : { x: q.x, y: q.y, width: q.w, height: q.h });
  try {
    const display = dip(r), client = c && c.w > 0 && c.h > 0 ? dip(c) : null;
    return { key: JSON.stringify([way, r, c, b, layout]), display, ds, layout, win: { px: { w: r.w, h: r.h }, cpx: client ? { w: c.w, h: c.h } : null, client } };
  } catch (e) { return { err: `the game\u2019s window couldn\u2019t be placed (${String(e?.message || e).slice(0, 80)})` }; }
}
const RING_THUMB = 96;
function ringSourceOf(s) {
  let thumb = null;
  try {
    const z = s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.getSize() : null;
    if (z && z.width > 0 && z.height > 0) thumb = { w: z.width, h: z.height };
  } catch { thumb = null; }
  return { id: String(s.id), name: String(s.name || '').slice(0, 60), display_id: s.display_id == null ? '' : String(s.display_id), thumb };
}
async function ringWaySource(way, area) {
  const ask = (types, thumb = 0) => Promise.race([desktopCapturer.getSources({ types, thumbnailSize: { width: thumb, height: thumb } }), new Promise((_, no) => { setTimeout(() => no(new Error('no answer in 5 s')), 5000).unref?.(); })]);
  if (way === 'desktop') return { src: { id: 'screen:-1:0' } };
  if (way === 'helper') return { src: { id: 'helper' } };
  if (way === 'window') {
    const src = gameWindowSource(await ask(['window']));
    return src ? { src } : { err: 'the game\u2019s window isn\u2019t in Windows\u2019 list of windows' };
  }
  const d = area.d, ds = area.ds || [d];
  const kept = ringSources && ringSources.layout === area.layout && Date.now() - ringSources.at <= 60000 ? ringSources.list : null;
  let list = kept, fresh = null;
  if (!list) { fresh = (await ask(['screen'])).map(ringSourceOf); list = fresh; }
  let got = RingScreens.pickScreenSource(d, ds, list);
  if (got.err && kept) { fresh = (await ask(['screen'])).map(ringSourceOf); list = fresh; got = RingScreens.pickScreenSource(d, ds, list); }
  if (got.need) { fresh = (await ask(['screen'], RING_THUMB)).map(ringSourceOf); list = fresh; got = RingScreens.pickScreenSource(d, ds, list); }
  if (got.need) got = { err: 'Windows gave no small pictures to tell its screens apart' };
  return got.src ? { src: got.src, by: got.by, fresh } : { err: `no screen to watch for the display at ${d.bounds.x},${d.bounds.y} (${list.length} screens: ${got.err})`, fresh };
}
async function ringEyesStart() {
  ringLayoutCheck();
  if (ringEyes.busy || (ringEyes.failedAt && Date.now() - ringEyes.failedAt < RING_EYES_RETRY_MS)) return;
  const way = RING_WAYS[ringEyes.way] || 'screen';
  const b = ringWin.getBounds();
  const area = ringWayArea(way, b);
  if (area.err) { ringEyesFailed(area.err); return; }
  if (ringEyes.on && ringEyes.key === area.key) return;
  ringEyes.busy = true;
  const gen = ++ringEyes.gen;
  let got;
  try {
    got = await ringWaySource(way, area);
  } catch (e) {
    got = { err: `no ${way === 'window' ? 'windows' : 'screens'} to watch (${String(e?.message || e).slice(0, 120)})` };
  } finally {
    if (gen === ringEyes.gen) ringEyes.busy = false;
  }
  if (gen !== ringEyes.gen) return;
  if (got.fresh) ringSources = { at: Date.now(), list: got.fresh, layout: area.layout };
  if (got.err) { ringEyesFailed(got.err); return; }
  const src = got.src;
  if (!src || !ringEyesWanted() || RING_WAYS[ringEyes.way] !== way) return;
  const nb = ringWin.getBounds();
  if (JSON.stringify(nb) !== JSON.stringify(b)) { ringEyesStart(); return; }
  ringDgClear();
  ringEyes.on = true;
  ringEyes.key = area.key;
  ringEyes.since = Date.now();
  ringEyes.sawAt = Date.now();
  ringEyes.gotAny = false;
  ringMiss = 0;
  ringOdd = 0;
  const a = area.display;
  ringEyes.cfg = { id: src.id, way, display: { x: a.x, y: a.y, width: a.width, height: a.height }, frame: { x: b.x, y: b.y, width: b.width, height: b.height }, ...(area.win ? { win: area.win } : {}), n: ++ringEyes.n };
  ringWin.webContents.send('ring-track', ringEyes.cfg);
  if (way === 'helper') ringGrabStart(area.px, ringEyes.cfg.n); else ringGrabStop();
  ringEyes.flat = 0;
  ringEyes.flatSaid = false;
  ringEyes.picked = { way, id: src.id, name: src.name || '', by: got.by || '' };
  ringScreensSay(ringEyes.picked);
  const where = way === 'screen' ? `the screen at ${a.x},${a.y} ${a.width}×${a.height}, ×${area.d.scaleFactor}, ${src.id}` : way === 'desktop' ? `the whole desktop, ${a.width}×${a.height}` : way === 'helper' ? `the capture helper, ${area.px.x},${area.px.y} ${area.px.width}×${area.px.height}` : `the game\u2019s window at ${a.x},${a.y} ${a.width}×${a.height}`;
  noteLog(`minimap markers: watching the minimap (the frame at ${b.x},${b.y} ${b.width}×${b.height}; ${where})`);
  ringStateSend();
}
let ringGrab = null;
let ringGrabExe = null;
function ringGrabStop() {
  const g = ringGrab;
  ringGrab = null;
  if (!g) return;
  try { g.child.stdin.destroy(); } catch {  }
  try { g.child.kill(); } catch {  }
}
function ringGrabStart(px, n) {
  ringGrabStop();
  const gone = (g, why) => {
    if (ringGrab !== g) return;
    ringGrab = null;
    if (ringEyes.on && ringEyes.cfg?.n === g.n && g.n >= ringEyes.freshFrom) ringEyesFailed(why);
  };
  const refused = (why) => { setImmediate(() => { if (ringEyes.on && ringEyes.cfg?.n === n && n >= ringEyes.freshFrom) ringEyesFailed(why); }); };
  try { ringGrabExe = ringGrabExe || helperPath(); } catch (e) { refused(String(e?.message || e).slice(0, 120)); return; }
  if (!ringGrabExe || !fs.existsSync(ringGrabExe)) { refused('the capture helper isn’t there'); return; }
  const w = px.width, h = px.height, size = RING_GRAB_HEAD + w * h;
  let child;
  try {
    child = spawn(ringGrabExe, ['-grab', `${px.x},${px.y},${w},${h}`], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) { refused(`the capture helper didn’t start (${String(e?.message || e).slice(0, 120)})`); return; }
  const g = ringGrab = { child, n, said: '' };
  const buf = Buffer.allocUnsafeSlow(size);
  let at = 0;
  child.stdout.on('data', (c) => {
    if (ringGrab !== g) return;
    for (let i = 0; i < c.length;) {
      const k = Math.min(size - at, c.length - i);
      c.copy(buf, at, i, i + k);
      at += k;
      i += k;
      if (at < size) continue;
      at = 0;
      if (!ringWin || ringWin.isDestroyed() || !ringLoaded || !ringWin.isVisible()) continue;
      ringWin.webContents.send('ring-gray', { n, w: buf.readUInt32LE(0), h: buf.readUInt32LE(4), t: buf.readDoubleLE(8), g: new Uint8Array(buf.buffer, buf.byteOffset + RING_GRAB_HEAD, w * h) });
    }
  });
  child.stderr.on('data', (c) => {
    const s = String(c).trim().slice(0, 200);
    if (s && s !== g.said) { g.said = s; noteLog(`minimap markers: the capture helper says: ${s}`); }
  });
  for (const p of [child.stdin, child.stdout, child.stderr]) p.on('error', () => {});
  child.on('error', (e) => gone(g, `the capture helper didn’t start (${String(e?.message || e).slice(0, 120)})`));
  child.on('exit', (code) => gone(g, `the capture helper stopped (${g.said || `code ${code}`})`));
}
function ringEyesStop() {
  if (ringEyes.busy) { ringEyes.gen++; ringEyes.busy = false; }
  ringGrabStop();
  if (!ringEyes.on) return;
  ringEyes.on = false;
  ringDgClear();
  ringEyes.key = '';
  if (ringWin && !ringWin.isDestroyed() && ringLoaded) ringWin.webContents.send('ring-track', null);
  ringEyesSum(Date.now() - ringEyes.told >= 30000);
  ringStateSend();
}
function ringEyesOff() {
  ringGrabStop();
  ringDgClear();
  ringEyes.on = false;
  ringEyes.key = '';
  ringEyes.busy = false;
  ringEyes.gen++;
  if (ringEyes.stopTimer) { clearTimeout(ringEyes.stopTimer); ringEyes.stopTimer = null; }
  ringSeen = [];
  ringLastFix = null;
  mapLive = null;
  mapLiveHist = [];
  if (ringTpFix) ringTpFix.s = null;
}
function ringEyesFailed(why) {
  const way = RING_WAYS[ringEyes.way] || 'screen';
  const said = `through ${RING_WAY_SAID[way]}: ${why}`;
  if (!ringEyes.said.has(said)) { ringEyes.said.add(said); ringScreensSay(ringEyes.picked?.way === way ? ringEyes.picked : null); noteLog(`minimap markers: can't watch the minimap ${said}`); }
  ringEyes.err = why;
  ringEyesStop();
  ringEyes.noPic = 0;
  ringEyes.quiet = 0;
  if (ringEyes.way < RING_WAYS.length - 1) {
    ringEyes.way++;
    ringEyes.failedAt = 0;
    const next = `minimap markers: trying ${RING_WAY_SAID[RING_WAYS[ringEyes.way]]} instead`;
    if (!ringEyes.said.has(next)) { ringEyes.said.add(next); noteLog(next); }
    setTimeout(syncRingEyes, 250).unref?.();
  } else {
    ringEyes.way = 0;
    ringEyes.failedAt = Date.now();
    if (!ringEyes.allFailed) {
      noteLog(`minimap markers: no way of watching the minimap worked; its markers and the map go by where the game last said you stood (tried again in a minute)${ringPlain ? ' (plain)' : ''}`);
      if (!ringPlain) {
        try { fs.writeFileSync(RING_PLAIN_FILE, ''); noteLog('minimap markers: another way from the next start: restart the meter'); } catch {  }
      }
    }
    ringEyes.allFailed = true;
  }
  ringStateSend();
}
function ringScreensSay(picked = null) {
  try {
    const line = RingScreens.screensLine(screen.getAllDisplays(), {
      primary: screen.getPrimaryDisplay?.()?.id ?? null, game: ringGameRect(), frame: ringWin && !ringWin.isDestroyed() ? ringWin.getBounds() : null, toPx: (r) => RingScreens.toPx(screen, r),
    });
    const src = picked ? `; ${RING_WAY_SAID[picked.way] || picked.way}: ${picked.id}${picked.name ? ` “${picked.name}”` : ''}${picked.by ? `, by ${picked.by}` : ''}` : '';
    const text = `minimap markers: screens: ${line}${src}`;
    const now = Date.now();
    if (text === ringLogSaid.screens && now - ringLogSaid.screensAt < RING_RESAY_MS) return;
    ringLogSaid.screens = text;
    ringLogSaid.screensAt = now;
    noteLog(text);
  } catch {  }
}
function ringPicSay(p) {
  const n = (v) => (Number.isFinite(v) ? Math.round(v) : '?');
  const way = RING_WAYS[ringEyes.way] || 'screen';
  const text = `minimap markers: first picture through ${RING_WAY_SAID[way]}: ${n(p.vw)}×${n(p.vh)}${typeof p.how === 'string' ? `, ${p.how.slice(0, 12)}` : ''}; the frame's part of it at ${n(p.sx)},${n(p.sy)} ${n(p.sw)}×${n(p.sh)}`;
  const now = Date.now();
  if (text === ringLogSaid.pic && now - ringLogSaid.picAt < RING_RESAY_MS) return;
  ringLogSaid.pic = text;
  ringLogSaid.picAt = now;
  noteLog(text);
}
const RING_FLAT_SAY = 100;
const FLAT_SWITCH_MS = 60000;
function ringEyesSum(now = false) {
  const st = ringEyes.stats;
  if (!st || !st.looks) return;
  if (!now && Date.now() - ringEyes.told < RING_EYES_SAY_MS) return;
  ringEyes.told = Date.now();
  const js = [st.ja, st.jb, st.jc, st.jd].map((v) => (Number.isFinite(v) ? v : 0));
  const jl = (Array.isArray(st.jl) ? st.jl : []).map((e) => `${e[0]}:${e[1] ?? '?'}/${e[2] ?? '?'}/${e[3] ?? '?'}${Number.isFinite(e[5]) && Number.isFinite(e[6]) ? `@${e[5]},${e[6]}` : ''}`);
  const gn = (Number.isFinite(st.gg) ? st.gg : 0) + (Number.isFinite(st.gb) ? st.gb : 0);
  const gl = (Array.isArray(st.gl) ? st.gl : []).map((e) => `${e[0] ?? '?'}/${e[1] ?? '?'}/${e[2] ?? '?'}`);
  const p = st.p;
  const places = p?.frames && ringChart() ? `; p ${p.searches}/${p.accepted} ${Math.round(100 * p.shown / p.frames)}% ${Math.round(100 * p.hidden / p.frames)}%` : '';
  const dg = gn || st.gon || st.goff || st.gt ? `; dg ${st.gg || 0}/${st.gb || 0} +${st.gon || 0} -${st.goff || 0}${st.gt ? ` !${st.gt}` : ''}${gl.length ? ` (${gl.join(' ')})` : ''}` : '';
  noteLog(`minimap markers: watching it: ${st.looks} pictures (${st.size}), ${st.matched} ok${st.q != null ? ` (${Number(st.q).toFixed(2)})` : ''}, ${st.blank} blank, ${st.lost} lost, ${st.found || 0} back; d ${Math.round(st.moved)}; s ${st.still}${st.ms != null ? `; ${Number(st.ms).toFixed(1)} ms a picture` : ''}; j ${js.join('/')} ${Number.isFinite(st.jm) ? st.jm : 0}${jl.length ? ` (${jl.join(' ')}; ${settings.get().ring?.rangeM || 60} m)` : ''}${st.zoomed ? `; z ${st.zoomed}` : ''}; v ${Number.isFinite(st.v) ? st.v : 0}${dg}${places}${ringSuspect ? '; out of step' : ''}`);
  ringEyes.stats = { ...st, p: null, looks: 0, matched: 0, blank: 0, lost: 0, moved: 0, found: 0, ja: 0, jb: 0, jc: 0, jd: 0, jm: 0, zoomed: 0, v: 0, jl: [], gg: 0, gb: 0, gon: 0, goff: 0, gt: 0, gl: [] };
}
handle('ring-moved', (event, d) => {
  if (!FEATURES.tracking || !fromRingWin(event) || !d || typeof d !== 'object' || !ringEyes.cfg || d.n !== ringEyes.cfg.n) return null;
  const now = Date.now();
  if ('loc' in d && ringEyes.on && lastRadar?.dungeon) ringDgUpdate(d.loc, now);
  if (d.unavailable && !ringDgFailed && ringEyes.on && d.unavailable.map === lastRadar?.map && d.unavailable.visit === lastRadar?.visit && ringChart()) {
    ringDgFailed = true;
    noteLog('minimap markers: position unavailable here');
  }
  if (Array.isArray(d.z)) d.z = d.z.filter((z) => !(Array.isArray(z) && Number.isFinite(z[0]) && z[0] <= ringDgEdge));
  if (Array.isArray(d.b)) for (const from of d.b.slice(0, 20)) if (Number.isFinite(from)) ringBack(Math.max(from, ringDgEdge), from <= ringDgEdge);
  if (Array.isArray(d.b) && d.b.length) ringEyes.onBack?.(d.b.slice(0, 20));
  if (Array.isArray(d.z)) for (const z of d.z.slice(0, 20)) if (Array.isArray(z) && Number.isFinite(z[1]) && z[1] > 0.3 && z[1] < 3.5) ringZoom(z[1], Number.isFinite(z[0]) ? z[0] : Infinity, Number.isFinite(z[2]) && Number.isFinite(z[3]) ? [z[2], z[3]] : null);
  if (Array.isArray(d.s)) {
    for (const s of d.s.slice(0, 600)) {
      if (!Array.isArray(s) || s.length < 4 || !s.slice(0, 4).every(Number.isFinite) || Math.abs(s[0] - now) > 60000) continue;
      const last = ringSeen[ringSeen.length - 1];
      if ((last && s[0] <= last[0]) || s[0] <= ringDgEdge) continue;
      ringSeen.push([s[0], s[1], s[2], s[3]]);
    }
    if (ringTpFix && !ringTpFix.s) {
      const s = ringSeen.find((x) => x[0] >= Math.max(ringTpFix.tp, ringTpFix.wall) + RING_TP_SETTLE_MS);
      if (s && s[0] - ringTpFix.wall <= RING_TP_FIRST_MS) ringTpFix.s = s.slice(0, 4);
    }
    let i = 0;
    while (i < ringSeen.length && ringSeen[i][0] < now - RING_KEEP_MS) i++;
    if (i) ringSeen.splice(0, i);
    ringResolve();
    ringLiveMe(now, false);
    mapNudgeIf(now);
  }
  if (d.st && typeof d.st === 'object') {
    const st = d.st;
    if (st.err) { if (ringEyes.on && d.n >= ringEyes.freshFrom) ringEyesFailed(String(st.err).slice(0, 200)); }
    else {
      const num = (v) => (Number.isFinite(v) ? v : 0);
      if (num(st.looks) > 0) { ringEyes.sawAt = now; ringEyes.quiet = 0; }
      if (num(st.looks) > 0 && !ringEyes.gotAny) {
        ringEyes.gotAny = true;
        ringEyes.noPic = 0;
        if (ringEyes.said.size || ringEyes.allFailed || ringEyes.way > 0) noteLog(`minimap markers: pictures of the minimap coming through ${RING_WAY_SAID[RING_WAYS[ringEyes.way]]}`);
        ringEyes.said.clear();
        if (ringEyes.allFailed) { ringEyes.allFailed = false; ringStateSend(); }
      }
      if (st.pic && typeof st.pic === 'object') ringPicSay(st.pic);
      if (num(st.flat) >= RING_FLAT_SAY && !ringEyes.flatSaid) {
        ringEyes.flatSaid = true;
        noteLog(`minimap markers: its pictures through ${RING_WAY_SAID[RING_WAYS[ringEyes.way]] || 'the screen'} are all one colour (${Math.round(num(st.flat))} in a row)`);
      }
      const fromWay = d.n >= ringEyes.freshFrom && ringEyes.cfg.way === (RING_WAYS[ringEyes.way] || 'screen');
      if (st.varied === true && fromWay) ringEyes.goodWays.add(ringEyes.way);
      if (num(st.flatMs) >= FLAT_SWITCH_MS && fromWay && ringEyes.on && ringEyes.way < RING_WAYS.length - 1 && !ringEyes.goodWays.has(ringEyes.way)) {
        ringEyesFailed(`its pictures stayed one colour for ${Math.round(num(st.flatMs) / 1000)} s`);
        return null;
      }
      const was = ringEyes.stats || { looks: 0, matched: 0, blank: 0, lost: 0, moved: 0, found: 0 };
      const first = !ringEyes.stats?.matched && num(st.matched) > 0;
      let p = was.p;
      if (st.p && st.p.map === lastRadar?.map && st.p.visit === lastRadar?.visit && ringChart()) {
        p = p || {};
        for (const k of ['frames', 'searches', 'accepted', 'shown', 'hidden']) p[k] = num(p[k]) + num(st.p[k]);
      }
      ringEyes.stats = {
        looks: was.looks + num(st.looks), matched: was.matched + num(st.matched), blank: was.blank + num(st.blank), lost: was.lost + num(st.lost), moved: was.moved + num(st.moved), found: num(was.found) + num(st.found),
        ja: num(was.ja) + num(st.ja), jb: num(was.jb) + num(st.jb), jc: num(was.jc) + num(st.jc), jd: num(was.jd) + num(st.jd), jm: Math.max(num(was.jm), num(st.jm)), zoomed: num(was.zoomed) + num(st.zoomed),
        v: num(was.v) + num(st.v), ...(p ? { p } : {}),
        jl: [...(Array.isArray(was.jl) ? was.jl : []), ...(Array.isArray(st.jl) ? st.jl.filter((e) => Array.isArray(e) && e.length >= 5).slice(0, 6).map((e) => {
          const v = e.slice(0, 5).map((x) => (Number.isFinite(x) ? x : null));
          const f = v[4] != null ? ringFixes.find((x) => Math.abs(x.wall - v[4]) <= 50) : null;
          return f ? [...v, Math.round(f.x / 100), Math.round(f.y / 100)] : v;
        }) : [])].slice(0, 6),
        gg: num(was.gg) + num(st.gg), gb: num(was.gb) + num(st.gb), gon: num(was.gon) + num(st.gon), goff: num(was.goff) + num(st.goff), gt: num(was.gt) + num(st.gt),
        gl: [...(Array.isArray(was.gl) ? was.gl : []), ...(Array.isArray(st.gl) ? st.gl.filter((e) => Array.isArray(e) && e.length >= 3).map((e) => e.slice(0, 3).map((x) => (Number.isFinite(x) ? x : null))) : [])].slice(0, 6),
        still: num(st.still), q: Number.isFinite(st.q) ? st.q : was.q, ms: Number.isFinite(st.ms) ? st.ms : was.ms, size: typeof st.size === 'string' ? st.size.slice(0, 40) : was.size,
      };
      if (ringEyes.err) { ringEyes.err = null; ringEyes.failedAt = 0; }
      if (first) ringStateSend();
      ringEyesSum();
    }
  }
  return true;
});
function ringLandAt(wall) {
  const s = ringSeen;
  if (!s.length || s[s.length - 1][0] < wall) return undefined;
  let lo = 0, hi = s.length - 1, i = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m][0] <= wall) { i = m; lo = m + 1; } else hi = m - 1; }
  if (i < 0) return null;
  if (s[i][0] === wall) return [s[i][1], s[i][2], s[i][3]];
  const a = s[i], b = s[i + 1];
  if (!b || a[3] !== b[3] || b[0] - a[0] > 500) return null;
  const u = (wall - a[0]) / (b[0] - a[0]);
  return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3]];
}
const RING_LIVE_MS = 1500;
let ringDgEdge = -Infinity;
let ringDgWas = false;
let ringDgPosition = null;
let ringDgFailed = false;
function ringDgClear() {
  if (!ringDgPosition) return;
  ringDgPosition = null;
  worker?.postMessage({ type: 'ringPosition', position: null });
}
function ringDgValid(p, now) {
  if (!p || !lastRadar?.dungeon || lastRadar.replay || !ringEyes.on || !ringEyesWanted() || p.n !== ringEyes.cfg?.n || p.map !== lastRadar.map || p.visit !== lastRadar.visit ||
      !(p.at > ringDgEdge && now - p.at <= 500 && now - p.at >= -100) || (Number.isFinite(lastRadar.tp) && p.at <= lastRadar.tp)) return false;
  const fix = lastRadar.fix;
  if (!Number.isFinite(fix?.wall) || lastRadar.tp > fix.wall + 50 || (Number.isFinite(p.rejected) && p.rejected === fix.at)) return true;
  if (p.hidden) return p.at - fix.wall > 1000;
  return RingMath.dungeonAgrees(Math.hypot(p.x - fix.x, p.y - fix.y) / 100, p.at - fix.wall);
}
function ringDgUpdate(loc, now) {
  const was = ringDgPosition;
  const chart = ringChart();
  ringDgPosition = null;
  if (chart && loc && Number.isFinite(loc.at)) {
    const p = { map: loc.map, visit: loc.visit, n: ringEyes.cfg.n, at: loc.at, x: loc.x, y: loc.y, hidden: loc.hidden === true, rejected: loc.rejected };
    const [x0, y0, x1, y1] = chart.img;
    if (ringDgValid(p, now) && (p.hidden || (Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= x0 * 100 && p.x <= x1 * 100 && p.y >= y0 * 100 && p.y <= y1 * 100))) ringDgPosition = p;
  }
  if (ringDgPosition || was) worker?.postMessage({ type: 'ringPosition', position: ringDgPosition });
}
function ringDgCross() {
  ringDgEdge = Date.now();
  ringGood = null;
  ringAlignHist = [];
  ringSeen = [];
  ringFixes = [];
  ringLastFix = null;
  mapLive = null;
  mapLiveHist = [];
  ringTpFix = null;
  ringDgClear();
  ringDgFailed = false;
  if (ringEyes.stats) delete ringEyes.stats.p;
}
const RING_LIVE_STEP_M = 50, RING_LIVE_SPEED = 40;
function ringStretchStart(stretch) {
  let first = null;
  for (let i = ringSeen.length - 1; i >= 0 && ringSeen[i][3] === stretch; i--) first = ringSeen[i];
  return first;
}
const mapLiveN = { live: 0, a: 0, b: 0, c: 0, since: Date.now() };
const MAP_LIVE_SAY_MS = 10 * 60 * 1000;
function mapLiveSum(force = false) {
  const n = mapLiveN.live + mapLiveN.a + mapLiveN.b + mapLiveN.c;
  if (!n || (!force && Date.now() - mapLiveN.since < MAP_LIVE_SAY_MS)) return;
  const pc = (v) => Math.round((v / n) * 100);
  noteLog(`map: ${n} looks; live ${pc(mapLiveN.live)}%; held a ${pc(mapLiveN.a)}% b ${pc(mapLiveN.b)}% c ${pc(mapLiveN.c)}%`);
  Object.assign(mapLiveN, { live: 0, a: 0, b: 0, c: 0, since: Date.now() });
}
const RING_TP_SETTLE_MS = 300, RING_TP_FIRST_MS = 60000;
function ringTpAnchor() {
  const tp = ringTps[ringTps.length - 1];
  if (!Number.isFinite(tp)) return null;
  let f = ringTpFix && ringTpFix.tp === tp ? ringTpFix : null;
  for (let i = ringFixes.length - 1; i >= 0 && !f; i--) if (ringFixes[i].wall >= tp - 50 && ringFixes[i].wall <= tp + 2000) f = ringFixes[i];
  if (!f || ringFixes.some((x) => x.wall > f.wall)) return null;
  const s = f.s || ringSeen.find((x) => x[0] >= Math.max(tp, f.wall) + RING_TP_SETTLE_MS);
  if (!s || s[0] - f.wall > RING_TP_FIRST_MS) return null;
  return { x: f.x, y: f.y, wall: s[0], d: [s[1], s[2], s[3]], fix: f };
}
let mapLiveHist = [];
function ringLiveKeep() {
  const e = { ...mapLive, d: mapLive.d.slice() };
  if (mapLiveHist.length && mapLiveHist[mapLiveHist.length - 1].wall === e.wall) mapLiveHist[mapLiveHist.length - 1] = e;
  else mapLiveHist.push(e);
  let i = 0;
  while (i < mapLiveHist.length - 1 && (mapLiveHist[i].wall < mapLive.wall - RING_KEEP_MS || mapLiveHist.length - i > 3600)) i++;
  if (i) mapLiveHist.splice(0, i);
}
let ringGood = null;
function ringBack(from, pastDoor = false) {
  let i = ringSeen.length;
  while (i > 0 && ringSeen[i - 1][0] > from) i--;
  ringSeen.length = i;
  for (const f of ringFixes) if (f.wall > from && f.d) f.d = undefined;
  if (ringLastFix && ringLastFix.wall > from) ringLastFix = [...ringFixes].reverse().find((f) => f.d && f.wall <= from) || null;
  const pairs = ringPairs.length;
  ringPairs = ringPairs.filter((p) => !(p.wall > from));
  if (ringGood && ringGood.at > from) ringGood = null;
  if (ringPairs.length !== pairs) {
    ringLearned = null;
    ringPairEnd = null;
    ringMiss = 0;
    ringOdd = 0;
    if (ringSuspect && ringSuspectAt > from) { ringSuspect = false; ringStateSend(); }
  }
  const k = ringInDungeon() || pastDoor ? -1 : ringAlignHist.findIndex((x) => x.wall > from);
  if (pastDoor) {
    ringAlignHist = ringAlignHist.filter((x) => x.wall <= from);
  }
  if (k >= 0) {
    const was = ringAlignHist[k];
    ringAlignHist.length = k;
    updateSettings({ ring: { ...was.was, known: was.was.known.map((x) => ({ ...x })), zones: (was.was.zones || []).map((x) => ({ ...x })) } });
    ringLearnedN = was.n;
    if (ringZoomTimer) { clearTimeout(ringZoomTimer); ringZoomTimer = null; }
    ringZoomSet = null;
    noteLog(`minimap markers: lined up as before (${was.was.rot == null ? 'not yet' : `${Math.round(was.was.rangeM)} m`}), taken back`);
    ringTell();
    ringStateSend();
  }
  if (ringZoneSure && ringZoneSure.at > from && ringZoneSure.zone === ringZone && ringZone > 0) {
    ringZoneSure = null;
    ringZoneUnsure = true;
    ringZoneUnsureSaid = true;
    ringSuspect = true;
    ringSuspectAt = 0;
    ringGood = null;
    noteLog('minimap markers: the move that lined this zone up taken back: shown again once your moves here match');
    ringTell();
    ringStateSend();
  }
  if (ringTpFix?.s && ringTpFix.s[0] > from) ringTpFix.s = null;
  let h = null;
  for (let j = mapLiveHist.length - 1; j >= 0 && !h; j--) if (mapLiveHist[j].wall <= from) h = mapLiveHist[j];
  mapLiveHist = mapLiveHist.filter((x) => x.wall <= from);
  mapLive = h ? { ...h, d: h.d.slice(), bridge: true } : null;
}
let ringAlignHist = [];
let ringSuspectAt = 0;
function ringAlignKeep(wall) {
  const r = settings.get().ring || {};
  ringAlignHist.push({ wall: Number.isFinite(wall) ? wall : Date.now(), was: { rot: r.rot ?? null, rangeM: r.rangeM ?? 60, flip: r.flip === true, how: r.how ?? null, known: (r.known ?? []).map((x) => ({ ...x })), zones: (r.zones ?? []).map((x) => ({ ...x })) }, n: ringLearnedN });
  const cut = Date.now() - RING_KEEP_MS;
  let i = 0;
  while (i < ringAlignHist.length && (ringAlignHist[i].wall < cut || ringAlignHist.length - i > 32)) i++;
  if (i) ringAlignHist.splice(0, i);
}
function ringLiveMe(now = Date.now(), count = true) {
  const N = count ? mapLiveN : { live: 0, a: 0, b: 0, c: 0 };
  if (!FEATURES.tracking || !RingMath) return null;
  const r = settings.get().ring || {};
  const last = ringSeen[ringSeen.length - 1];
  if (ringDgValid(ringDgPosition, now) && !ringDgPosition.hidden) {
    const { x, y, at, map } = ringDgPosition;
    N.live++;
    return { x, y, at, map, rejected: ringDgPosition.rejected, fixWall: at, v: [0, 0] };
  }
  if (r.rot == null || !ringFollowHere()) { N.a++; return null; }
  if (ringHideNow(now)) { N.a++; return null; }
  if (!last || now - last[0] > RING_LIVE_MS) { N.b++; return null; }
  const k = RingMath.scale(r.rangeM, ringHalfH());
  if (!(k > 0)) { N.a++; return null; }
  const f = ringLastFix;
  let a = f?.d && f !== mapLive?.fix && f.d[2] === last[3] && last[0] >= f.wall ? { x: f.x, y: f.y, wall: f.wall, d: f.d, fix: f } : mapLive;
  if (!a || ringTps.some((tp) => tp >= a.wall - 200)) a = ringTpAnchor();
  if (!a) { mapLive = null; N.c++; return null; }
  const from = a.d[2] === last[3] || a.bridge ? a.d : ringStretchStart(last[3])?.slice(1);
  if (!from) { N.c++; return null; }
  N.live++;
  const lx = last[1] - from[0], ly = last[2] - from[1];
  const c = Math.cos(r.rot), s = Math.sin(r.rot);
  const mx = -(c * lx + s * ly) / k, my = -(-s * lx + c * ly) / k;
  const dy = r.flip === true ? -my : my;
  if (!(Math.hypot(mx, dy) <= RING_LIVE_STEP_M + (RING_LIVE_SPEED * Math.max(0, last[0] - a.wall)) / 1000)) {
    mapLive = { x: a.x, y: a.y, wall: last[0], d: [last[1], last[2], last[3]], fix: a.fix };
    ringLiveKeep();
    return { x: a.x, y: a.y, at: last[0], fixWall: a.fix?.wall || 0, v: [0, 0] };
  }
  mapLive = { x: a.x + mx * 100, y: a.y + dy * 100, wall: last[0], d: [last[1], last[2], last[3]], fix: a.fix };
  ringLiveKeep();
  return { x: mapLive.x, y: mapLive.y, at: last[0], fixWall: a.fix?.wall || 0, v: ringLiveVel(r, k) };
}
const RING_LIVE_FIT_MS = 400, RING_LIVE_STEPS = 3, RING_LIVE_STEP_MS = 90;
function ringLiveVel(r, k) {
  const n = ringSeen.length, last = ringSeen[n - 1];
  let i = n - 1;
  while (i > 0 && n - i < 12 && ringSeen[i - 1][3] === last[3] && last[0] - ringSeen[i - 1][0] <= 1500) i--;
  const { vx, vy } = RingMath.landSpeed(ringSeen.slice(i), RING_LIVE_FIT_MS, RING_LIVE_STEPS, RING_LIVE_STEP_MS);
  if (!vx && !vy) return [0, 0];
  const c = Math.cos(r.rot), s = Math.sin(r.rot);
  const mx = -(c * vx + s * vy) / k, my = -(-s * vx + c * vy) / k;
  return [mx * 100, (r.flip === true ? -my : my) * 100];
}
let mapTold = null;
const MAP_NUDGE_MS = 60, MAP_NUDGE_CM = 50, MAP_NUDGE_V = 0.15, MAP_NUDGE_SHARE = 0.5;
function mapNudge(m, now = Date.now()) {
  if (!m || !Array.isArray(m.v)) return false;
  const t = mapTold;
  if (t && now - t.at < MAP_NUDGE_MS) return false;
  const sp = Math.max(Math.hypot(m.v[0], m.v[1]), t ? Math.hypot(t.v[0], t.v[1]) : 0);
  const turned = !t || Math.hypot(m.v[0] - t.v[0], m.v[1] - t.v[1]) > Math.max(MAP_NUDGE_V, MAP_NUDGE_SHARE * sp);
  const went = t && !t.v[0] && !t.v[1] && Math.hypot(m.x - t.x, m.y - t.y) >= MAP_NUDGE_CM;
  if (!turned && !went) return false;
  mapTold = { x: m.x, y: m.y, v: m.v, at: now };
  return true;
}
function mapLiveHeld(gameAt) {
  const L = mapLive, r = settings.get().ring || {};
  if (!L || !Number.isFinite(L.wall) || !(L.wall > gameAt + 100) || Date.now() - L.wall > RING_KEEP_MS) return null;
  if (r.rot == null || !ringFollowHere() || ringTps.some((tp) => tp > L.wall - 200) || ringHideNow()) return null;
  return { x: Math.round(L.x), y: Math.round(L.y), age: 0, carried: true, at: L.wall, t: L.wall, v: [0, 0] };
}
function mapNudgeIf(now) {
  if (!mapWin || mapWin.isDestroyed() || !mapWin.isVisible()) return;
  if (mapNudge(ringLiveMe(now, false), now)) mapWin.webContents.send('map-nudge');
}
function ringResolve() {
  const now = Date.now();
  for (const f of ringFixes) {
    if (f.d !== undefined) continue;
    const d = ringLandAt(f.wall);
    if (d === undefined && now - f.wall < 3000) continue;
    f.d = d || null;
    if (f.d && (!ringLastFix || f.wall > ringLastFix.wall)) ringLastFix = f;
    if (f.d) ringPairUp(f);
  }
  let i = 0;
  while (i < ringFixes.length && ringFixes[i].wall < now - RING_PAIR_MS - 5000) i++;
  if (i) ringFixes.splice(0, i);
}
function ringPairUp(f) {
  if (ringInDungeon()) return;
  if (ringPairEnd && Math.hypot(f.x - ringPairEnd.x, f.y - ringPairEnd.y) / 100 < RING_PAIR_M) return;
  let best = null;
  for (let i = ringFixes.length - 1; i >= 0; i--) {
    const g = ringFixes[i];
    if (g === f || g.wall >= f.wall) continue;
    if (f.wall - g.wall > RING_PAIR_MS) break;
    if (!g.d || g.d[2] !== f.d[2]) continue;
    if (Math.hypot(f.x - g.x, f.y - g.y) / 100 >= RING_PAIR_M) { best = g; break; }
  }
  if (!best) return;
  if (ringTps.some((tp) => best.wall <= tp + 2000 && f.wall >= tp - 200)) return;
  const pair = { wx: (f.x - best.x) / 100, wy: (f.y - best.y) / 100, sx: f.d[0] - best.d[0], sy: f.d[1] - best.d[1], wall: f.wall };
  if (ringHardlyMoved(pair)) return;
  ringPairEnd = { x: f.x, y: f.y };
  ringPairs.push(pair);
  if (ringPairs.length > RING_PAIRS) ringPairs.splice(0, ringPairs.length - RING_PAIRS);
  ringCheck(pair);
  ringLearn();
}
function ringWant(p) {
  const r = settings.get().ring || {};
  return RingMath.place(-p.wx, -p.wy, r.rot, RingMath.scale(r.rangeM, ringHalfH()), 1e9, 1e9, { flip: r.flip === true });
}
const RING_STILL_SHARE = 0.15;
function ringHardlyMoved(p) {
  if (settings.get().ring?.rot == null) return false;
  const want = ringWant(p);
  return Math.hypot(p.sx, p.sy) < RING_STILL_SHARE * Math.hypot(want.x, want.y);
}
function ringCheck(p) {
  const r = settings.get().ring || {};
  if (r.rot == null) return;
  const want = ringWant(p);
  const off = Math.hypot(p.sx - want.x, p.sy - want.y) / Math.max(1, Math.hypot(want.x, want.y));
  ringOdd = off > 0.2 ? ringOdd + 1 : 0;
  if (ringZoneUnsure && off <= 0.2) { ringZoneSureNow(p.wall, 'in step in this zone: shown'); ringSuspect = false; ringTell(); ringStateSend(); }
  if (off <= 0.2 && !ringSuspect) { ringGood = { at: Number.isFinite(p.wall) ? p.wall : Date.now(), rot: r.rot, rangeM: r.rangeM || 60, flip: r.flip === true }; ringZoneKeep(p.wall); }
  if (off <= 0.35) {
    ringMiss = 0;
    if (ringSuspect && !ringZoneUnsure) { ringSuspect = false; noteLog('minimap markers: in step again'); ringStateSend(); }
  } else ringMiss++;
  if ((ringMiss >= 2 || ringOdd >= 3) && ringKnownFits(ringPairs.slice(-Math.min(ringOdd, RING_KNOWN_PAIRS)))) return;
  if (ringMiss >= 3 && !ringSuspect) {
    ringSuspect = true;
    ringGood = null;
    ringSuspectAt = p.wall;
    ringPairs = ringPairs.slice(-ringMiss);
    ringLearned = null;
    noteLog(`minimap markers: out of step (${ringMiss} in a row; ${Math.round(Math.hypot(p.sx, p.sy))}/${Math.round(Math.hypot(p.wx, p.wy))}/${Math.round(Math.hypot(want.x, want.y))}): lining up again`);
    ringStateSend();
  }
}
const RING_KNOWN = 4;
const RING_KNOWN_PAIRS = 6;
function ringKnownList(r = settings.get().ring || {}) {
  const list = Array.isArray(r.known) ? r.known.filter((x) => x && Number.isFinite(x.rot) && Number.isFinite(x.rangeM)) : [];
  return list.length || r.rot == null ? list : [{ rot: r.rot, rangeM: r.rangeM || 60, flip: r.flip === true }];
}
const ringSameLineUp = (a, b) => Math.abs(a.rangeM / b.rangeM - 1) < 0.08 && Math.abs(Math.atan2(Math.sin(a.rot - b.rot), Math.cos(a.rot - b.rot))) < (5 * Math.PI) / 180 && !!a.flip === !!b.flip;
function ringKnownWith(known, x) {
  const list = ringKnownList({ ...(settings.get().ring || {}), known });
  return [{ rot: x.rot, rangeM: x.rangeM, flip: !!x.flip }, ...list.filter((k) => !ringSameLineUp(k, x))].slice(0, RING_KNOWN);
}
function ringKnownFits(pairs) {
  const r = settings.get().ring || {};
  if (!pairs.length) return false;
  const hh = ringHalfH();
  const offAt = (k, p) => {
    const want = RingMath.place(-p.wx, -p.wy, k.rot, RingMath.scale(k.rangeM, hh), 1e9, 1e9, { flip: k.flip });
    return Math.hypot(p.sx - want.x, p.sy - want.y) / Math.max(1, Math.hypot(want.x, want.y));
  };
  const cur = { rot: r.rot, rangeM: r.rangeM || 60, flip: r.flip === true };
  const most = Math.min(0.2, Math.min(...pairs.map((p) => offAt(cur, p))) / 2);
  const fit = ringKnownList(r).filter((x) => !ringSameLineUp(x, cur)).map((x) => ({ x, worst: Math.max(...pairs.map((p) => offAt(x, p))) })).sort((a, b) => a.worst - b.worst);
  if (!fit.length || fit[0].worst > most || (fit.length > 1 && fit[1].worst < fit[0].worst + 0.1)) return false;
  const k = fit[0].x;
  ringAlignKeep(pairs[pairs.length - 1].wall);
  updateSettings({ ring: { rot: k.rot, rangeM: k.rangeM, flip: k.flip, how: 'learned', known: ringKnownWith(r.known, k) } });
  ringGood = { at: pairs[pairs.length - 1].wall, rot: k.rot, rangeM: k.rangeM, flip: !!k.flip };
  ringPairs = pairs.slice();
  ringLearned = null;
  ringLearnedN = 0;
  ringMiss = 0;
  ringOdd = 0;
  const was = ringSuspect;
  ringSuspect = false;
  ringZoneSureNow(pairs[pairs.length - 1].wall);
  noteLog(`minimap markers: lined up as before (${Math.round(k.rangeM)} m)${was ? '' : ' at once'}`);
  ringTell();
  ringStateSend();
  return true;
}
const RING_ZOOM_SETTLE_MS = 600, RING_ZOOM_NEAR = 0.12;
let ringZoomSet = null, ringZoomTimer = null;
function ringZoom(s, wall = Infinity, at = null) {
  if (wall < ringZoneFrom) return;
  if (at) {
    const to = (p) => { p[0] = at[0] + s * (p[0] - at[0]); p[1] = at[1] + s * (p[1] - at[1]); };
    for (const e of ringSeen) if (e[0] < wall) { const p = [e[1], e[2]]; to(p); e[1] = p[0]; e[2] = p[1]; }
    for (const f of ringFixes) if (f.d && f.wall < wall) to(f.d);
    if (ringLastFix?.d && ringLastFix.wall < wall && !ringFixes.includes(ringLastFix)) to(ringLastFix.d);
    if (mapLive?.d && mapLive.wall < wall) to(mapLive.d);
    for (const h of mapLiveHist) if (h.d && h.wall < wall && h.d !== mapLive?.d) to(h.d);
    if (ringTpFix?.s && ringTpFix.s[0] < wall) { const p = [ringTpFix.s[1], ringTpFix.s[2]]; to(p); ringTpFix.s[1] = p[0]; ringTpFix.s[2] = p[1]; }
  }
  ringPairs = [];
  ringPairEnd = null;
  ringLearned = null;
  ringLearnedN = 0;
  ringMiss = 0;
  ringOdd = 0;
  const r = settings.get().ring || {};
  if (r.rot == null) return;
  const rangeM = Math.round(Math.max(RingMath.MIN_RANGE, Math.min(RingMath.MAX_RANGE, (r.rangeM || 60) / s)) * 10) / 10;
  const before = { rot: r.rot, rangeM: r.rangeM || 60, flip: r.flip === true };
  ringAlignKeep(wall);
  updateSettings({ ring: { rangeM } });
  if (ringGood && ringGood.at > (ringTps[ringTps.length - 1] ?? 0) && ringSameLineUp(ringGood, before) && Math.abs(ringGood.rangeM / before.rangeM - 1) < 0.02) ringGood = { ...ringGood, at: Number.isFinite(wall) ? wall : Date.now(), rangeM };
  else ringGood = null;
  ringZoomSet = rangeM;
  if (ringSuspect) { ringSuspect = false; ringStateSend(); }
  ringTell();
  if (ringZoomTimer) clearTimeout(ringZoomTimer);
  ringZoomTimer = setTimeout(ringZoomTake, RING_ZOOM_SETTLE_MS);
  ringZoomTimer.unref?.();
}
function ringZoomTake() {
  ringZoomTimer = null;
  const set = ringZoomSet;
  ringZoomSet = null;
  const r = settings.get().ring || {};
  if (r.rot == null || set == null || r.rangeM !== set) return;
  const cur = { rot: r.rot, flip: r.flip === true };
  const k = ringKnownList(r).filter((x) => !!x.flip === cur.flip && Math.abs(Math.atan2(Math.sin(x.rot - cur.rot), Math.cos(x.rot - cur.rot))) < (5 * Math.PI) / 180)
    .map((x) => ({ x, off: Math.abs(x.rangeM / set - 1) })).filter((x) => x.off < RING_ZOOM_NEAR).sort((a, b) => a.off - b.off)[0]?.x;
  const now = { rot: r.rot, rangeM: k ? k.rangeM : set, flip: cur.flip };
  updateSettings({ ring: { ...now, known: ringKnownWith(r.known, now) } });
  if (ringGood && ringGood.rangeM === set && ringGood.rot === now.rot && ringGood.flip === now.flip) ringGood = { ...ringGood, rangeM: now.rangeM };
  noteLog(`minimap markers: zoom ${Math.round(now.rangeM)} m${k ? ' (as before)' : ''}`);
  ringTell();
}
const RING_ZONES = 64;
let ringZone = 0;
let ringZoneUnsure = false;
let ringZoneUnsureAt = 0;
let ringZoneSure = null;
let ringZoneUnsureSaid = false;
function ringZoneUnsureNow() {
  ringPairs = [];
  ringPairEnd = null;
  ringLearned = null;
  ringLearnedN = 0;
  ringMiss = 0;
  ringOdd = 0;
  ringGood = null;
  ringSuspect = true;
  ringSuspectAt = 0;
  ringZoneUnsure = true;
  ringZoneUnsureAt = Date.now();
  ringZoneSure = null;
  ringZoneUnsureSaid = false;
  noteLog(`minimap markers: a zone not lined up in before (${ringZone}): its markers shown once your moves here match`);
  ringTell();
  ringStateSend();
}
function ringZoneSureNow(at, why) {
  if (!ringZoneUnsure) return;
  ringZoneUnsure = false;
  ringZoneSure = { at: Number.isFinite(at) ? at : Date.now(), zone: ringZone };
  if (why) noteLog(`minimap markers: ${why}`);
}
const RING_UNSURE_MOST_MS = 90000, RING_UNSURE_SEEN_MS = 10000;
function ringHideNow(now = Date.now()) {
  if (!ringZoneUnsure || ringInDungeon()) return false;
  if (now - ringZoneUnsureAt > RING_UNSURE_MOST_MS) {
    if (!ringZoneUnsureSaid) { ringZoneUnsureSaid = true; noteLog(`minimap markers: not lined up in this zone in ${Math.round(RING_UNSURE_MOST_MS / 1000)} s: shown as they are`); }
    return false;
  }
  if (!ringFollowOn() || !ringEyes.on || ringEyes.err) return false;
  const last = ringSeen[ringSeen.length - 1];
  return now - Math.max(ringZoneUnsureAt, last ? last[0] : 0) < RING_UNSURE_SEEN_MS;
}
function ringSiblings(map) {
  const out = new Set(RecordsData.mapsOf(RecordsData.dungeonOfMap(map)?.dungeon));
  try {
    const zs = typeof MAP_DATA !== 'undefined' ? MAP_DATA.zones || {} : {};
    const dg = zs[String(map)]?.dungeon;
    if (dg) for (const [k, z] of Object.entries(zs)) if (z?.dungeon === dg) out.add(Number(k));
  } catch {}
  out.delete(map);
  return out.size ? out : null;
}
let ringZoneFrom = 0;
function ringZoneSee(map) {
  if (!Number.isInteger(map) || map <= 0) { ringZone = 0; return; }
  if (map === ringZone) return;
  const was = ringZone;
  ringZone = map;
  const unsureWas = ringZoneUnsure;
  ringZoneUnsure = false;
  ringZoneSure = null;
  if (unsureWas) { ringSuspect = false; ringTell(); }
  const tpl = ringTps[ringTps.length - 1];
  const tpNow = Number.isFinite(tpl) && Date.now() - tpl < 30000;
  if (tpNow || was > 0) ringZoneFrom = tpNow ? tpl : Date.now();
  const r = settings.get().ring || {};
  const inUse = { rot: r.rot, rangeM: r.rangeM || 60, flip: r.flip === true };
  if (!tpNow && !(was > 0) && !ringSuspect && ringGood && ringGood.at > (Number.isFinite(tpl) ? tpl : 0) && r.rot != null && ringSameLineUp(ringGood, inUse) && Math.abs(ringGood.rangeM / inUse.rangeM - 1) < 0.02) { ringZoneKeep(ringGood.at); return; }
  const zones = Array.isArray(r.zones) ? r.zones : [];
  const own = zones.find((x) => x.map === map);
  const sibs = own ? null : ringSiblings(map);
  const z = own || (sibs ? zones.find((x) => x.map !== map && sibs.has(x.map)) : undefined);
  if (r.rot == null) return;
  if (!z) { if ((tpNow || was > 0) && !ringInDungeon()) ringZoneUnsureNow(); return; }
  const cur = { rot: r.rot, rangeM: r.rangeM || 60, flip: r.flip === true };
  if (ringSameLineUp(z, cur)) return;
  ringAlignKeep(tpNow || was > 0 ? ringZoneFrom : Date.now());
  updateSettings({ ring: { rot: z.rot, rangeM: z.rangeM, flip: z.flip, how: 'learned', known: ringKnownWith(r.known, z) } });
  ringPairs = [];
  ringPairEnd = null;
  ringLearned = null;
  ringLearnedN = 0;
  ringMiss = 0;
  ringOdd = 0;
  if (ringSuspect) ringSuspect = false;
  noteLog(`minimap markers: lined up as before here (${Math.round(z.rangeM)} m${own ? '' : ', as another difficulty of this dungeon'})`);
  ringTell();
  ringStateSend();
}
function ringZoneKeep(wall) {
  if (!(ringZone > 0)) return;
  const r = settings.get().ring || {};
  if (r.rot == null) return;
  const cur = { rot: r.rot, rangeM: r.rangeM || 60, flip: r.flip === true };
  const list = Array.isArray(r.zones) ? r.zones : [];
  if (list[0]?.map === ringZone && ringSameLineUp(list[0], cur) && Math.abs(list[0].rangeM / cur.rangeM - 1) < 0.02) return;
  ringAlignKeep(wall);
  updateSettings({ ring: { zones: [{ map: ringZone, ...cur }, ...list.filter((x) => x.map !== ringZone)].slice(0, RING_ZONES) } });
}
let ringLearnedN = 0;
function ringLearn() {
  const r = settings.get().ring || {};
  const hh = ringHalfH();
  const got = RingMath.learn(ringPairs, r.flip === true, hh / RingMath.MAX_RANGE, hh / RingMath.MIN_RANGE);
  const was = ringLearned;
  ringLearned = got;
  const shown = (g) => (g ? (g.sure ? RingMath.LEARN_N : Math.min(g.n, RingMath.LEARN_N - 1)) : 0);
  if (!got || !got.sure) {
    if (shown(was) !== shown(got)) ringStateSend();
    return;
  }
  const rangeM = Math.max(RingMath.MIN_RANGE, Math.min(RingMath.MAX_RANGE, hh / got.k));
  const turn = r.rot == null ? Infinity : Math.abs(Math.atan2(Math.sin(got.rot - r.rot), Math.cos(got.rot - r.rot)));
  const differs = turn >= (2 * Math.PI) / 180 || Math.abs(rangeM / (r.rangeM || 60) - 1) >= 0.03 || (r.flip === true) !== got.flip;
  const far = turn >= (8 * Math.PI) / 180 || Math.abs(rangeM / (r.rangeM || 60) - 1) >= 0.15 || (r.flip === true) !== got.flip;
  const anew = r.rot == null || ringZoneUnsure || (ringSuspect && far);
  const again = r.how === 'learned' && got.n >= Math.min(2 * ringLearnedN, RING_PAIRS) && differs;
  if (!anew && !again) { if (shown(was) !== shown(got)) ringStateSend(); return; }
  if (!anew && !differs) return;
  const first = r.rot == null;
  const now = { rot: got.rot, rangeM: Math.round(rangeM * 10) / 10, flip: got.flip };
  ringAlignKeep(ringPairs[ringPairs.length - 1]?.wall);
  updateSettings({ ring: { ...now, how: 'learned', known: ringKnownWith(r.known, now) } });
  ringGood = { at: ringPairs[ringPairs.length - 1]?.wall ?? Date.now(), ...now };
  ringLearnedN = got.n;
  const deg = (v) => Math.round((v * 180) / Math.PI);
  noteLog(`minimap markers: lined up (${got.n}/${got.of}; ${deg(got.rot)}${got.snapped ? `~${deg(got.raw)}` : ''}${got.flip ? ' m' : ''}; ${got.k.toFixed(2)}; ${Math.round(rangeM)} m; ${got.spread.toFixed(1)}/${Math.round(got.kSpread * 100)})${first ? '' : r.how === 'learned' ? ' (again)' : ' (was set)'}`);
  ringSuspect = false;
  ringZoneSureNow(ringPairs[ringPairs.length - 1]?.wall);
  ringMiss = 0;
  ringOdd = 0;
  ringTell();
  ringStateSend();
}
function ringForget() {
  ringDgClear();
  ringSeen = [];
  ringFixes = [];
  ringLastFix = null;
  mapLive = null;
  mapLiveHist = [];
  ringTpFix = null;
  ringAlignHist = [];
  ringPairs = [];
  ringPairEnd = null;
  ringLearned = null;
  ringLearnedN = 0;
  ringMiss = 0;
  ringOdd = 0;
  ringSuspect = false;
  ringZoneUnsure = false;
  ringZoneSure = null;
}
function onRadar(d) {
  const away = !!(d && typeof d === 'object' && d.away);
  if (away !== ringAway) {
    ringAway = away;
    if (away || d) noteLog(`minimap markers: ${away ? 'in a dungeon: not shown, the minimap not watched' : 'out of the dungeon: shown again'}`);
    ringStateSend();
  }
  const prior = lastRadar;
  lastRadar = d && typeof d === 'object' && !away ? d : null;
  if (prior?.dungeon && lastRadar?.dungeon && (prior.map !== lastRadar.map || prior.visit !== lastRadar.visit || prior.replay !== lastRadar.replay)) ringDgCross();
  const inDg = ringInDungeon();
  if (inDg !== ringDgWas || ringDgEdge > Date.now() + 5000) { ringDgWas = inDg; ringDgCross(); }
  if (lastRadar && inDg !== ringDgSaid) {
    ringDgSaid = inDg;
    if (inDg) ringDgTell = true;
    else noteLog('minimap markers: out of the dungeon: following the minimap again');
  }
  const tp = lastRadar?.tp;
  if (Number.isFinite(tp) && !ringTps.some((x) => Math.abs(x - tp) <= 50)) {
    ringTps.push(tp);
    if (ringTps.length > 8) ringTps.shift();
    if (ringGood && ringGood.at < tp) ringGood = null;
  }
  if (lastRadar) ringZoneSee(lastRadar.map);
  if (ringDgTell && lastRadar) { ringDgTell = false; noteLog('minimap markers: in a dungeon'); }
  const f = lastRadar?.fix;
  if (f && [f.at, f.wall, f.x, f.y].every(Number.isFinite) && f.wall > ringDgEdge && f.at !== ringFixes[ringFixes.length - 1]?.at) {
    ringFixes.push({ at: f.at, wall: f.wall, x: f.x, y: f.y, d: undefined });
    const tpl = ringTps[ringTps.length - 1];
    if (Number.isFinite(tpl) && f.wall >= tpl - 50 && f.wall <= tpl + 2000 && (ringTpFix?.tp !== tpl || (ringTpFix.wall < tpl && f.wall >= tpl))) ringTpFix = { tp: tpl, x: f.x, y: f.y, wall: f.wall, s: null };
    ringResolve();
  }
  ringTell();
  syncRing();
}
handle('ring-state', (event) => (FEATURES.tracking && fromSettingsWin(event) ? ringState() : null));
const fromRingWin = (event) => !!ringWin && !ringWin.isDestroyed() && event.sender === ringWin.webContents;
handle('ring-peek', (event, on) => {
  if (!FEATURES.tracking || !fromSettingsWin(event)) return null;
  ringPeekSet(on === true);
  return ringPeek;
});
function ringPeekSet(on) {
  if (ringPeek === on) return;
  ringPeek = on;
  ringPeekTell();
}
function ringPeekTell() {
  if (ringWin && !ringWin.isDestroyed() && ringLoaded) ringWin.webContents.send('ring-peek', ringPeek);
}
handle('ring-peek-pic', (event, d) => {
  if (!FEATURES.tracking || !fromRingWin(event) || !d || typeof d !== 'object' || !ringEyes.cfg || d.n !== ringEyes.cfg.n) return null;
  if (!settingsWin || settingsWin.isDestroyed()) { ringPeekSet(false); return null; }
  if (!ringPeek) return null;
  const { w, h, g } = d;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 8 || h < 8 || w > 400 || h > 400 || !ArrayBuffer.isView(g) || g.length !== w * h) return null;
  settingsWin.webContents.send('ring-pic', { w, h, g, way: RING_WAYS[ringEyes.way] || 'screen' });
  return true;
});
function syncClickWatch() {
  worker?.postMessage({ type: 'watchClicks', on: popOpen || keptNoticesUp() || petWins.list.hot || shopWatched() });
}

let castWin = null;
let castLoaded = false;
let lastCasts = null;
let castMoving = false;
let castDragFrom = null;
let castDragMoves = 0;
let castSizeFrom = null;
let castSizeSaved = 0;
let castRegions = [];
let castIgnored = null;
let castFit = 0;
const castSeparate = () => settings.get().castBar?.layout === 'separate';
const castMost = () => { const m = settings.get().castBar?.most; return [1, 2, 3].includes(m) ? m : 3; };
const castScale = () => Math.max(0.6, Math.min(1.6, Number(settings.get().castBar?.scale) || 1));
let castSeqs = [null, null, null];
const castFirstAt = new Map();
function castParts(from = lastCasts) {
  const list = (Array.isArray(from?.list) ? from.list : []).filter((c) => c && Number.isFinite(c.seq)).sort((a, b) => a.seq - b.seq);
  const n = castMost();
  castSeqs = [0, 1, 2].map((i) => (i < n && list[i] ? list[i].seq : null));
  castSeqs.forEach((s, i) => { if (s !== null && !castFirstAt.has(s)) castFirstAt.set(s, i); });
  while (castFirstAt.size > 200) castFirstAt.delete(castFirstAt.keys().next().value);
  return castSeqs.map((s, i) => (s === null ? [] : list.filter((c) => c.seq === s).map((c) => (castFirstAt.get(s) !== i ? { ...c, moved: true } : c))));
}
let castGotAt = 0;
function castsNow() {
  if (!lastCasts || !castGotAt || !Array.isArray(lastCasts.list) || !lastCasts.list.length) return lastCasts;
  const dt = Math.max(0, Date.now() - castGotAt);
  if (!dt) return lastCasts;
  const on = (v) => (v == null || !Number.isFinite(Number(v)) ? v : Number(v) + dt);
  return {
    ...lastCasts,
    list: lastCasts.list.map((c) => (c && typeof c === 'object'
      ? { ...c, age: on(c.age), ...(c.endAge != null ? { endAge: on(c.endAge) } : {}), ...(c.outAge != null ? { outAge: on(c.outAge) } : {}) }
      : c)),
  };
}
function castPart(i) {
  const now = castsNow();
  if (!castSeparate()) return i === 0 ? now : { ...(now || {}), list: [] };
  const parts = castParts(now);
  return { ...(now || {}), list: parts[i] || [], ...(i === 0 ? { all: parts.flat() } : {}) };
}
const castMsg = (i) => ({ ...(castPart(i) || { list: [] }), quiet: !overGame() || castMoving });
const castMsgOn = (i) => (settings.get().castBar?.on === false ? { ...castMsg(i), list: [], all: [] } : castMsg(i));
let castQuietSaid = null;
function castQuietTell() {
  const q = !overGame() || castMoving;
  if (q === castQuietSaid) return;
  castQuietSaid = q;
  if (castWin && !castWin.isDestroyed() && castLoaded) castWin.webContents.send('casts', castMsgOn(0));
  for (const C of castSlots) C.tell();
}
const streamCasts = () => ({ ...(castsNow() || { list: [] }), parts: castSeparate() ? [0, 1, 2].map((i) => castPart(i).list) : null });
const castModeMsg = () => ({ move: castMoving, hud: hud.on });
function makeCastSlot(i) {
  const C = { i, win: null, loaded: false, dragFrom: null, regions: [], ignored: null, fit: 0 };
  C.bounds = () => {
    const scale = castScale();
    const width = Math.round(400 * scale);
    const height = Math.max(Math.round(130 * scale), Math.min(700, C.fit));
    const at = settings.get().castBar?.slots?.[i];
    if (at && visibleOnSomeDisplay({ x: at.x, y: at.y, width, height })) return { x: at.x, y: at.y, width, height };
    const prev = i === 1 ? castBounds() : castSlots[0].bounds();
    const above = i === 1 ? castFit : castSlots[0].fit || 0;
    let under = 0;
    for (const D of castSlots) if (D.i > i && D.win && !D.win.isDestroyed() && D.win.isVisible() && !settings.get().castBar?.slots?.[D.i]) under += Math.max(Math.round(130 * scale), Math.min(700, D.fit)) + Math.round(6 * scale);
    const r = castOnScreen({ x: prev.x, y: prev.y + Math.max(Math.round(112 * scale), above + Math.round(6 * scale)), width, height: height + under });
    return { ...r, height };
  };
  C.ensure = () => {
    if (C.win && !C.win.isDestroyed()) return C.win;
    if (quitting) return null;
    C.loaded = false;
    C.ignored = null;
    const w = C.win = overlayWindow(C.bounds(), `DaevaMeter — Combat Assist ${i + 1}`, { autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false });
    w.setIgnoreMouseEvents(true);
    C.ignored = true;
    w.loadFile(path.join(RENDERER, 'castbar.html'), { query: { slot: String(i) } });
    w.on('closed', () => { if (C.win === w) { C.win = null; C.loaded = false; C.dragFrom = null; C.regions = []; C.ignored = null; } });
    w.webContents.on('did-finish-load', () => { C.loaded = true; C.tell(true); C.sync(); });
    w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy(); });
    return w;
  };
  C.tell = (mode = false) => {
    if (!C.loaded || !C.win || C.win.isDestroyed()) return;
    if (mode) C.win.webContents.send('castbar-mode', castModeMsg());
    C.win.webContents.send('casts', castMsgOn(i));
  };
  C.sync = () => {
    const c = settings.get().castBar || {};
    if (!(castSeparate() && i < castMost() && (c.on !== false || castMoving))) {
      if (C.win && !C.win.isDestroyed()) C.win.destroy();
      C.win = null;
      return;
    }
    const w = C.ensure();
    if (!w || !C.loaded) return;
    const want = castMoving || ((castPart(i).list.length > 0 || castLinger()) && overGame());
    if (want && !w.isVisible()) {
      if (!C.dragFrom) w.setBounds(C.bounds());
      w.showInactive();
      w.setAlwaysOnTop(true, 'screen-saver');
      w.moveTop();
    } else if (!want && w.isVisible()) w.hide();
  };
  C.place = () => { if (C.win && !C.win.isDestroyed() && !C.dragFrom) C.win.setBounds(C.bounds()); };
  C.applyClickThrough = () => {
    const w = C.win;
    if (!w || w.isDestroyed() || !w.isVisible()) return;
    const b = w.getBounds();
    const on = !castMoving || hud.on ? true
      : C.dragFrom ? false
        : shouldIgnore({ enabled: true, popupOpen: false, pressed: false, point: cursorPoint(), bounds: b, regions: C.regions.length ? C.regions : [{ x: 0, y: 0, width: b.width, height: b.height }] });
    if (C.ignored !== on) {
      w.setIgnoreMouseEvents(on, castMoving && !hud.on ? { forward: true } : undefined);
      C.ignored = on;
      if (castMoving && !on && !C.dragFrom) w.moveTop();
    }
  };
  C.save = () => {
    if (!C.win || C.win.isDestroyed()) return;
    const b = C.win.getBounds();
    const slots = [0, 1, 2].map((k) => settings.get().castBar?.slots?.[k] ?? null);
    slots[i] = { x: b.x, y: b.y };
    updateSettings({ castBar: { slots } });
  };
  C.drag = (d) => {
    const w = C.win;
    if (!castMoving || !w || w.isDestroyed() || !d || typeof d !== 'object') return false;
    if (d.phase === 'start') { C.dragFrom = w.getBounds(); return true; }
    if (d.phase === 'move') {
      if (!C.dragFrom || !Number.isFinite(d.dx) || !Number.isFinite(d.dy) || Math.abs(d.dx) > 20000 || Math.abs(d.dy) > 20000) return false;
      w.setBounds({ ...C.dragFrom, x: Math.round(C.dragFrom.x + d.dx), y: Math.round(C.dragFrom.y + d.dy) });
      return true;
    }
    if (d.phase === 'end') { C.dragFrom = null; C.save(); return true; }
    return false;
  };
  return C;
}
const castSlots = [makeCastSlot(1), makeCastSlot(2)];
const castSlotOf = (sender) => castSlots.find((C) => C.win && !C.win.isDestroyed() && C.win.webContents === sender) || null;
function castRelayout() {
  if (castWin && !castWin.isDestroyed() && !castDragFrom) castWin.setBounds(castBounds());
  if (castWin && !castWin.isDestroyed() && castLoaded) castWin.webContents.send('casts', castMsgOn(0));
  for (const C of castSlots) { C.sync(); C.place(); C.tell(); }
  if (lastCasts) streamSend('casts', streamCasts());
}
const castAcross = () => !castSeparate() && settings.get().castBar?.dir === 'across';
const castGap = () => { const g = Number(settings.get().castBar?.gap); return Number.isFinite(g) && g >= 0 && g <= 60 ? Math.round(g) : 6; };
function castBounds() {
  const c = settings.get().castBar || {};
  const scale = Math.max(0.6, Math.min(1.6, Number(c.scale) || 1));
  const width = Math.round((400 + (castAcross() ? (castMost() - 1) * (351 + castGap()) : 0)) * scale);
  const height = Math.max(Math.round(270 * scale), Math.min(1400, castFit));
  if (c.bounds && visibleOnSomeDisplay(c.bounds)) return castOnScreen({ x: c.bounds.x, y: c.bounds.y, width, height });
  const wa = gameDisplay().workArea;
  return castOnScreen({ x: wa.x + Math.round((wa.width - width) / 2), y: wa.y + Math.round(wa.height * 0.16), width, height });
}
function castOnScreen(r) {
  try {
    const wa = screen.getDisplayMatching(r).workArea;
    const bottom = wa.y + wa.height;
    const height = Math.min(r.height, wa.height);
    return r.y + height > bottom || height !== r.height ? { ...r, height, y: Math.max(wa.y, Math.min(r.y, bottom - height)) } : r;
  } catch { return r; }
}
function ensureCastBar() {
  if (castWin && !castWin.isDestroyed()) return castWin;
  if (quitting) return null;
  castLoaded = false;
  castIgnored = null;
  const w = castWin = overlayWindow(castBounds(), 'DaevaMeter — Combat Assist', { autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false });
  w.setIgnoreMouseEvents(true);
  castIgnored = true;
  w.loadFile(path.join(RENDERER, 'castbar.html'));
  w.on('closed', () => { if (castWin === w) { castWin = null; castLoaded = false; castDragFrom = null; castSizeFrom = null; castRegions = []; castIgnored = null; } });
  w.webContents.on('did-finish-load', () => {
    castLoaded = true;
    w.webContents.send('castbar-mode', castModeMsg());
    if (lastCasts) w.webContents.send('casts', castMsgOn(0));
    syncCastBar();
  });
  w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy(); });
  return w;
}
const CAST_LINGER_MS = 4000;
let castLastAt = 0;
let castLingerTimer = null;
const castLinger = () => Date.now() - castLastAt < CAST_LINGER_MS;
const CAST_TEST_MS = 3000;
let castTestMsg = null;
let castTestUntil = 0;
let castTestTimer = null;
const castTesting = () => Date.now() < castTestUntil;
function testCast() {
  castTestMsg = { id: Date.now(), ms: CAST_TEST_MS };
  castTestUntil = Date.now() + CAST_TEST_MS + 1500;
  const w = ensureCastBar();
  if (!w) { castTestUntil = 0; return false; }
  if (castLoaded) w.webContents.send('cast-test', castTestMsg);
  syncCastBar();
  clearTimeout(castTestTimer);
  castTestTimer = setTimeout(() => { castTestTimer = null; syncCastBar(); }, castTestUntil - Date.now() + 50);
  castTestTimer.unref?.();
  return true;
}
function castWanted() {
  if (castMoving || castTesting()) return true;
  const c = settings.get().castBar || {};
  return c.on !== false && (!!lastCasts?.list?.length || castLinger()) && overGame();
}
function syncCastBar() {
  const c = settings.get().castBar || {};
  for (const C of castSlots) C.sync();
  castQuietTell();
  if (c.on === false && !castMoving && !castTesting()) {
    if (castWin && !castWin.isDestroyed()) castWin.destroy();
    castWin = null;
    return;
  }
  const w = ensureCastBar();
  if (!w || !castLoaded) return;
  const want = castWanted();
  if (want && !w.isVisible()) { w.showInactive(); w.setAlwaysOnTop(true, 'screen-saver'); w.moveTop(); }
  else if (!want && w.isVisible()) w.hide();
}
function onCasts(d) {
  const { alerts: al, dist, ...rest } = d && typeof d === 'object' ? d : {};
  AW.take(Array.isArray(al) ? al : [], dist);
  lastCasts = Array.isArray(rest.list) ? rest : { list: [] };
  castGotAt = Date.now();
  if (lastCasts.list.length) castLastAt = Date.now();
  else if (castLastAt && !castLingerTimer) {
    castLingerTimer = setTimeout(() => { castLingerTimer = null; syncCastBar(); }, Math.max(0, castLastAt + CAST_LINGER_MS - Date.now()) + 50);
    castLingerTimer.unref?.();
  }
  streamSend('casts', streamCasts());
  if (settings.get().castBar?.on === false) return;
  const w = ensureCastBar();
  if (!w) return;
  if (castLoaded) w.webContents.send('casts', castMsgOn(0));
  for (const C of castSlots) C.tell();
  syncCastBar();
}
function applyCastClickThrough() {
  if (!castWin || castWin.isDestroyed() || !castWin.isVisible()) return;
  const b = castWin.getBounds();
  const point = castMoving ? cursorPoint() : null;
  const on = !castMoving || hud.on ? true
    : castDragFrom || castSizeFrom ? false
      : shouldIgnore({ enabled: true, popupOpen: false, pressed: false, point, bounds: b, regions: castRegions.length ? castRegions : [{ x: 0, y: 0, width: b.width, height: b.height }] });
  if (castIgnored !== on) {
    castWin.setIgnoreMouseEvents(on, castMoving && !hud.on ? { forward: true } : undefined);
    castIgnored = on;
    if (castMoving && !on && !castDragFrom && !castSizeFrom) {
      castWin.moveTop();
      castTopAt = Date.now();
      castNote(`takes the mouse (pointer at ${point.x - b.x},${point.y - b.y} in it)`, 'takes');
    }
  } else if (castMoving && !on && !castDragFrom && !castSizeFrom && Date.now() - castTopAt > 1000) {
    castWin.moveTop();
    castTopAt = Date.now();
  }
}
let castTopAt = 0;
let castNotes = new Map();
function castNote(m, kind = m, most = 3) {
  const n = castNotes.get(kind) || 0;
  if (n >= most || castNotes.size > 12) return;
  castNotes.set(kind, n + 1);
  noteLog(`cast bar: ${m}`);
}
function moveCastBar(on, by = '', save = true) {
  if (quitting) { castMoving = false; return false; }
  const was = castMoving;
  castMoving = !!on;
  castDragFrom = null;
  castSizeFrom = null;
  if (castMoving !== was) castRegions = [];
  if (castMoving && !was) castNotes = new Map();
  const w = ensureCastBar();
  if (!w) { castMoving = false; return false; }
  const shown = w.isVisible();
  noteLog(`cast bar: ${castMoving ? 'move' : `done moving${by ? ` (${by})` : ''}`} (${JSON.stringify(w.getBounds())}, ${shown ? 'shown' : 'not shown yet'}${castLoaded ? '' : ', loading'})`);
  if (castLoaded) w.webContents.send('castbar-mode', castModeMsg());
  for (const C of castSlots) { C.dragFrom = null; C.regions = []; C.ignored = null; C.tell(true); }
  streamSend('castbar-mode', { move: castMoving });
  if (!castMoving) {
    w.setIgnoreMouseEvents(true);
    castIgnored = true;
    const b = w.getBounds();
    if (save) updateSettings({ castBar: { bounds: { x: b.x, y: b.y, width: b.width, height: b.height } } });
    rebuildTray();
    syncCastBar();
    return false;
  }
  rebuildTray();
  if (!visibleOnSomeDisplay(w.getBounds())) { w.setBounds(castBounds()); castNote(`put back on screen at ${JSON.stringify(w.getBounds())}`, 'onscreen', 1); }
  syncCastBar();
  castIgnored = null;
  applyCastClickThrough();
  if (!w.isDestroyed() && w.isVisible()) { w.setAlwaysOnTop(true, 'screen-saver'); w.moveTop(); }
  return true;
}
function keepSettingsUp(on) {
  if (!settingsWin || settingsWin.isDestroyed()) return;
  clearTimeout(settingsWin.unpinTimer);
  settingsWin.setAlwaysOnTop(!!on, 'floating');
}
handle('castbar-move', (event, on) => moveCastBar(on === true, on === true ? '' : castWin && !castWin.isDestroyed() && event.sender === castWin.webContents ? 'its Done' : 'Settings'));
handle('castbar-regions', (event, value) => {
  const slot = castSlotOf(event.sender);
  if (slot) { slot.regions = rectangles(value); slot.applyClickThrough(); return true; }
  if (!castWin || castWin.isDestroyed() || event.sender !== castWin.webContents) return false;
  const first = castMoving && !castRegions.length;
  castRegions = rectangles(value);
  if (first && castRegions.length) noteLog(`cast bar: the example and Done at ${JSON.stringify(castRegions)} in ${JSON.stringify(castWin.getBounds())}`);
  applyCastClickThrough();
  return true;
});
handle('castbar-size', (event, h) => {
  const slot = castSlotOf(event.sender);
  if (slot) {
    if (!Number.isFinite(h)) return false;
    const fit = Math.max(0, Math.min(700, Math.round(h)));
    if (fit !== slot.fit) { slot.fit = fit; if (!slot.dragFrom) { const b = slot.win.getBounds(); const want = slot.bounds(); if (want.height !== b.height) slot.win.setBounds({ ...b, width: want.width, height: want.height }); } }
    return true;
  }
  if (!castWin || castWin.isDestroyed() || event.sender !== castWin.webContents || !Number.isFinite(h)) return false;
  const fit = Math.max(0, Math.min(1400, Math.round(h)));
  if (fit === castFit) return true;
  castFit = fit;
  if (!castDragFrom) {
    const b = castWin.getBounds();
    const want = castBounds();
    const r = castMoving ? castOnScreen({ ...b, width: want.width, height: want.height }) : { ...b, y: want.y, width: want.width, height: want.height };
    if (r.height !== b.height || r.y !== b.y || r.width !== b.width) castWin.setBounds(r);
  }
  for (const C of castSlots) if (C.win && !C.win.isDestroyed() && !C.dragFrom && !settings.get().castBar?.slots?.[C.i]) { const b = C.win.getBounds(); const want = C.bounds(); if (want.y !== b.y || want.x !== b.x) C.win.setBounds(want); }
  return true;
});
handle('castbar-drag', (event, d) => {
  const slot = castSlotOf(event.sender);
  if (slot) return slot.drag(d);
  if (!castWin || castWin.isDestroyed() || event.sender !== castWin.webContents || !castMoving || !d || typeof d !== 'object') return false;
  if (d.phase === 'start') { castDragFrom = castWin.getBounds(); castDragMoves = 0; castNote('pressed: dragging', 'pressed'); return true; }
  if (d.phase === 'move') {
    if (!castDragFrom || !Number.isFinite(d.dx) || !Number.isFinite(d.dy) || Math.abs(d.dx) > 20000 || Math.abs(d.dy) > 20000) return false;
    castWin.setBounds({ ...castDragFrom, x: Math.round(castDragFrom.x + d.dx), y: Math.round(castDragFrom.y + d.dy) });
    castDragMoves++;
    return true;
  }
  if (d.phase === 'end') {
    const from = castDragFrom;
    castDragFrom = null;
    const b = castWin.getBounds();
    if (from) castNote(`let go: moved ${b.x - from.x},${b.y - from.y} in ${castDragMoves} steps`, 'let go');
    updateSettings({ castBar: { bounds: { x: b.x, y: b.y, width: b.width, height: b.height } } });
    return true;
  }
  if (d.phase === 'size-start') {
    const b = castWin.getBounds();
    if (!settings.get().castBar?.bounds) updateSettings({ castBar: { bounds: { x: b.x, y: b.y, width: b.width, height: b.height } } });
    const gx = Number.isFinite(d.gx) && d.gx >= 20 && d.gx <= b.width ? d.gx : null;
    castSizeFrom = { scale: Math.max(0.6, Math.min(1.6, Number(settings.get().castBar?.scale) || 1)), width: b.width, gx };
    return true;
  }
  if (d.phase === 'size' || d.phase === 'size-end') {
    const from = castSizeFrom;
    if (d.phase === 'size-end') castSizeFrom = null;
    if (!from || !Number.isFinite(d.dx) || Math.abs(d.dx) > 20000) return false;
    const scale = sizeStep(from.gx ? from.scale * (from.gx + d.dx) / from.gx : from.scale * (from.width + 1.25 * d.dx) / from.width);
    const now = Date.now();
    if (scale !== settings.get().castBar?.scale && (d.phase === 'size-end' || now - castSizeSaved > 120)) { castSizeSaved = now; updateSettings({ castBar: { scale } }); }
    return true;
  }
  return false;
});
handle('castbar-ready', (event) => {
  const slot = castSlotOf(event.sender);
  if (slot) { slot.loaded = true; slot.tell(true); return true; }
  if (!castWin || castWin.isDestroyed() || event.sender !== castWin.webContents) return false;
  castWin.webContents.send('castbar-mode', castModeMsg());
  if (lastCasts) castWin.webContents.send('casts', castMsgOn(0));
  if (castTesting() && castTestMsg) castWin.webContents.send('cast-test', castTestMsg);
  return true;
});

const PET_DATA = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'pets.json'), 'utf8')); } catch { return { pets: [] }; } })();
const PET_LEVELS = Array.isArray(PET_DATA.levels) ? PET_DATA.levels : [5, 25, 75];
const petById = new Map((PET_DATA.pets || []).map((p) => [p.id, p]));
const PET_GAIN_MS = 8000;
const PET_GOT_MAX = 5;
let lastPets = null;
function petRow(id, have, gains, now, last) {
  const r = have.get(id) || [0, 0];
  const g = gains.get(id);
  return { id, name: petById.get(id)?.name || `#${id}`, genus: petById.get(id)?.genus || '', level: r[0], souls: r[1], need: PET_LEVELS[r[0]] || 0, gain: g && now - g.at < PET_GAIN_MS ? g.n : 0, last: last.get(id) || 0 };
}
function petsView() {
  const s = settings.get().pets || {};
  const now = Date.now();
  const d = lastPets || {};
  const have = new Map((d.pets || []).map(([id, l, n]) => [id, [l, n]]));
  const gains = new Map((d.gains || []).map(([id, n, at]) => [id, { n, at }]));
  const last = new Map(Array.isArray(d.last) ? d.last : []);
  const maxed = s.untrackMaxed === true ? new Set([...have].filter(([, r]) => r[0] >= PET_LEVELS.length).map(([id]) => id)) : null;
  const track = new Set((s.track || []).filter((id) => petById.has(id) && !maxed?.has(id)));
  const list = [...track].map((id) => petRow(id, have, gains, now, last));
  const got = [...gains].filter(([id, g]) => petById.has(id) && now - g.at < PET_GAIN_MS)
    .sort((a, b) => b[1].at - a[1].at).slice(0, PET_GOT_MAX).map(([id]) => petRow(id, have, gains, now, last));
  if (hud.on) {
    const ex = PET_DATA.pets || [];
    if (!list.length) list.push(...ex.slice(0, 2).map((p, i) => ({ id: p.id, name: p.name, level: i + 1, souls: [12, 40][i], need: PET_LEVELS[i + 1], gain: 0, example: true })));
    if (!got.length && ex[2]) got.push({ id: ex[2].id, name: ex[2].name, genus: ex[2].genus || '', level: 1, souls: 9, need: PET_LEVELS[1], gain: 1, example: true });
  }
  return { hud: hud.on, known: have.size > 0, list, got };
}
function makePetWin(kind) {
  const isList = kind === 'list';
  const P = { kind, win: null, loaded: false, fit: 0, dragFrom: null, hiddenAt: 0, regions: [], heads: [], ignored: null, hot: false, movingAt: 0 };
  P.cfg = () => settings.get().pets || {};
  P.on = () => (isList ? P.cfg().on !== false : P.cfg().target !== false);
  P.scale = () => Math.max(0.6, Math.min(1.6, Number(isList ? P.cfg().scale : P.cfg().targetScale) || 1));
  P.size = () => {
    const k = P.scale();
    return { width: Math.round(240 * k), height: Math.max(Math.round(40 * k), Math.min(1400, P.fit || Math.round((isList ? 120 : 64) * k))) };
  };
  P.spot = () => {
    const at = isList ? P.cfg().at : P.cfg().targetAt;
    const { width, height } = P.size();
    return at && visibleOnSomeDisplay({ x: at.x, y: at.y, width, height }) ? at : null;
  };
  P.placed = () => !!P.spot();
  P.bounds = () => {
    const { width, height } = P.size();
    const at = P.spot();
    if (at) return { x: at.x, y: at.y, width, height };
    const wa = gameDisplay().workArea;
    if (isList) {
      const y = wa.y + Math.round(wa.height * 0.3) + 300;
      return { x: wa.x + wa.width - width - 24, y: Math.max(wa.y, Math.min(y, wa.y + wa.height - height - 8)), width, height };
    }
    return { x: Math.min(wa.x + wa.width - width - 8, wa.x + Math.round(wa.width / 2) + Math.round(TOAST_W / 2) + 20), y: wa.y + Math.round(wa.height * 0.06), width, height };
  };
  P.ensure = () => {
    if (P.win && !P.win.isDestroyed()) return P.win;
    if (quitting) return null;
    P.loaded = false;
    const w = P.win = overlayWindow(P.bounds(), isList ? 'DaevaMeter — Pet Tracker' : 'DaevaMeter — Killed pet');
    w.setIgnoreMouseEvents(true);
    P.ignored = true;
    P.regions = [];
    P.cts = [];
    P.closes = [];
    P.heads = [];
    w.loadFile(path.join(RENDERER, 'pets.html'), { query: { view: kind } });
    w.on('closed', () => {
      if (P.win !== w) return;
      P.win = null; P.loaded = false; P.dragFrom = null; P.regions = []; P.cts = []; P.closes = []; P.heads = []; P.ignored = null;
      if (P.hot) { P.hot = false; syncClickWatch(); }
    });
    w.on('will-move', () => { P.movingAt = Date.now(); });
    w.on('moved', () => {
      if (P.win !== w || hud.on || P.dragFrom) return;
      const b = w.getBounds(), want = P.bounds();
      if (b.x !== want.x || b.y !== want.y) { P.save(); P.place(); }
    });
    w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy(); });
    return w;
  };
  P.wanted = () => {
    if (!P.on()) return false;
    if (hud.on) return true;
    if (!gameRunning() || !overGame()) return false;
    const v = petsView();
    return isList ? v.list.length > 0 : v.got.length > 0;
  };
  P.applyClickThrough = () => {
    const w = P.win && !P.win.isDestroyed() ? P.win : null;
    let over = false, hot = false;
    if (isList && w && P.loaded && !hud.on && w.isVisible() && (P.regions.length || P.heads.length)) {
      const p = cursorPoint();
      const b = w.getBounds();
      const x = p.x - b.x, y = p.y - b.y;
      const on = (list) => list.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
      const gear = on(P.regions);
      const ct = on(P.cts);
      const shut = on(P.closes);
      over = gear || ct || shut || (P.cfg().clickThrough !== true && on(P.heads));
      hot = (gear || ct || shut) && !petGearShared(p, w);
      P.hotOn = gear ? 'gear' : ct ? 'ct' : shut ? 'close' : null;
    }
    if (w && P.ignored !== !over) { w.setIgnoreMouseEvents(!over); P.ignored = !over; }
    if (P.hot !== hot) { P.hot = hot; syncClickWatch(); }
  };
  P.sync = () => {
    const w0 = P.win && !P.win.isDestroyed() ? P.win : null;
    if (!P.on()) { if (w0) w0.destroy(); P.win = null; P.loaded = false; return; }
    if (!P.wanted()) {
      if (w0 && w0.isVisible()) { w0.hide(); P.hiddenAt = Date.now(); }
      if (w0 && !w0.isVisible() && Date.now() - P.hiddenAt > 120000) { w0.destroy(); P.win = null; P.loaded = false; }
      return;
    }
    const w = P.ensure();
    if (!w || !P.loaded) return;
    if (!w.isVisible()) {
      if (!P.dragFrom) w.setBounds(P.bounds());
      w.showInactive();
      w.setAlwaysOnTop(true, 'screen-saver');
      w.moveTop();
    }
  };
  P.tell = () => { if (P.loaded && P.win && !P.win.isDestroyed()) P.win.webContents.send('pets', petsView()); };
  P.place = () => { if (P.win && !P.win.isDestroyed() && !P.dragFrom) P.win.setBounds(P.bounds()); };
  P.save = () => {
    if (!P.win || P.win.isDestroyed()) return;
    const b = P.win.getBounds();
    updateSettings({ pets: { [isList ? 'at' : 'targetAt']: { x: b.x, y: b.y } } });
  };
  return P;
}
const petWins = { list: makePetWin('list'), target: makePetWin('target') };
const AW = (() => {
  const A = { win: null, loaded: false, fit: 0, dragFrom: null, hiddenAt: 0, rows: [], dist: [], testUntil: 0, pendingTest: null };
  A.cfg = () => settings.get().alerts || {};
  A.on = () => A.cfg().on === true;
  A.scale = () => Math.max(0.6, Math.min(1.6, Number(A.cfg().scale) || 1));
  A.size = () => { const k = A.scale(); return { width: Math.round(400 * k), height: Math.max(Math.round(60 * k), Math.min(1400, (A.loaded && A.fit) || Math.round(Math.max(120, (A.rows?.length || 0) * 52 + (A.dist?.length ? A.dist.length * 21 + 22 : 0) + 10) * k))) }; };
  A.spot = () => { const at = A.cfg().at; const { width, height } = A.size(); return at && visibleOnSomeDisplay({ x: at.x, y: at.y, width, height }) ? at : null; };
  A.bounds = () => {
    const { width, height } = A.size();
    const at = A.spot();
    if (at) return castOnScreen({ x: at.x, y: at.y, width, height });
    const cb = castBounds();
    const ck = Math.max(0.6, Math.min(1.6, Number(settings.get().castBar?.scale) || 1));
    return castOnScreen({ x: cb.x + Math.round((cb.width - width) / 2), y: cb.y + Math.round(270 * ck) + 8, width, height });
  };
  A.ensure = () => {
    if (A.win && !A.win.isDestroyed()) return A.win;
    if (quitting) return null;
    A.loaded = false;
    const w = A.win = overlayWindow(A.bounds(), 'DaevaMeter — Alerts', { autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false });
    w.setIgnoreMouseEvents(true);
    w.dmNoMouse = true;
    w.loadFile(path.join(RENDERER, 'alerts.html'));
    w.on('closed', () => { if (A.win === w) { A.win = null; A.loaded = false; A.dragFrom = null; } });
    w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy(); });
    return w;
  };
  A.testing = () => Date.now() < A.testUntil;
  A.wanted = () => {
    if (A.testing()) return true;
    if (!A.on()) return false;
    if (hud.on) return true;
    return (A.rows.length > 0 || A.dist.length > 0) && gameRunning() && overGame();
  };
  A.msg = () => ({ alerts: A.on() ? A.rows : [], dist: A.on() ? A.dist : [], quiet: !overGame() || hud.on, hud: hud.on });
  A.tell = () => {
    if (A.loaded && A.win && !A.win.isDestroyed()) A.win.webContents.send('alerts', A.msg());
    streamSend('alerts', A.msg());
  };
  A.sync = () => {
    const w0 = A.win && !A.win.isDestroyed() ? A.win : null;
    if (!A.on() && !A.testing()) { if (w0) w0.destroy(); A.win = null; A.loaded = false; return; }
    if (!A.wanted()) {
      if (w0 && w0.isVisible()) { w0.hide(); A.hiddenAt = Date.now(); }
      if (w0 && !w0.isVisible() && Date.now() - A.hiddenAt > 120000) { w0.destroy(); A.win = null; A.loaded = false; }
      return;
    }
    const w = A.ensure();
    if (!w || !A.loaded) return;
    if (!w.isVisible()) {
      if (!A.dragFrom) w.setBounds(A.bounds());
      w.showInactive();
      w.setAlwaysOnTop(true, 'screen-saver');
      w.moveTop();
    }
  };
  A.place = () => { if (A.win && !A.win.isDestroyed() && !A.dragFrom) A.win.setBounds(A.bounds()); };
  A.save = () => { if (!A.win || A.win.isDestroyed()) return; const b = A.win.getBounds(); updateSettings({ alerts: { at: { x: b.x, y: b.y } } }); };
  A.take = (list, dist) => { A.rows = Array.isArray(list) ? list : []; A.dist = Array.isArray(dist) ? dist : []; A.sync(); A.tell(); };
  A.test = (kind) => {
    if (kind !== 'lowhp' && kind !== 'mech') return false;
    A.testUntil = Date.now() + 4600;
    A.pendingTest = kind;
    A.sync();
    if (A.loaded && A.win && !A.win.isDestroyed()) { A.win.webContents.send('alerts-test', { kind }); A.pendingTest = null; }
    setTimeout(() => A.sync(), 4700).unref?.();
    return true;
  };
  return A;
})();
handle('alerts-ready', (event) => {
  if (!AW.win || AW.win.isDestroyed() || event.sender !== AW.win.webContents) return false;
  AW.loaded = true;
  AW.tell();
  if (AW.pendingTest && AW.testing()) AW.win.webContents.send('alerts-test', { kind: AW.pendingTest });
  AW.pendingTest = null;
  AW.sync();
  return true;
});
handle('alerts-size', (event, h) => {
  if (!AW.win || AW.win.isDestroyed() || event.sender !== AW.win.webContents || !Number.isFinite(h)) return false;
  const fit = Math.max(0, Math.min(1400, Math.round(h)));
  if (fit === AW.fit) return true;
  AW.fit = fit;
  if (!AW.dragFrom) { const b = AW.win.getBounds(); const want = AW.bounds(); if (want.height !== b.height || want.width !== b.width || want.y !== b.y) AW.win.setBounds(want); }
  return true;
});
handle('test-alert', (event, kind) => (fromSettingsWin(event) ? AW.test(kind) : false));
setInterval(() => {
  if (!worker || !AW.dist.length || !AW.on()) return;
  const m = ringLiveMe(Date.now(), false);
  const age = m ? Date.now() - m.at : Infinity;
  if (m && age <= 1500 && Number.isFinite(m.x) && Number.isFinite(m.y)) worker.postMessage({ type: 'selfLive', x: m.x, y: m.y, age });
}, 500).unref?.();
const petWinOf = (sender) => Object.values(petWins).find((P) => P.win && !P.win.isDestroyed() && P.win.webContents === sender) || null;
function syncPets() { for (const P of Object.values(petWins)) P.sync(); }
function tellPets() {
  for (const P of Object.values(petWins)) P.tell();
  if (streamWin && !streamWin.isDestroyed()) streamSend('pets', petsView());
}
function onPets(d) {
  lastPets = d && typeof d === 'object' ? d : null;
  syncPets();
  tellPets();
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('pets-state', lastPets);
  if (mapWin && !mapWin.isDestroyed()) mapWin.webContents.send('pets-state', lastPets);
}
setInterval(() => { syncPets(); AW.sync(); sweepNotices(); }, 30000).unref?.();
handle('pets-ready', (event) => {
  const P = petWinOf(event.sender);
  if (!P) return null;
  P.loaded = true;
  P.sync();
  return petsView();
});
handle('pets-size', (event, h) => {
  const P = petWinOf(event.sender);
  if (!P || !Number.isFinite(h)) return false;
  const fit = Math.max(0, Math.min(1400, Math.round(h)));
  if (fit !== P.fit) {
    P.fit = fit;
    if (!P.dragFrom && Date.now() - P.movingAt > 400) {
      const b = P.win.getBounds();
      const want = P.bounds();
      const next = P.placed() ? { ...b, width: want.width, height: want.height } : want;
      if (next.height !== b.height || next.width !== b.width || next.x !== b.x || next.y !== b.y) P.win.setBounds(next);
    }
  }
  return true;
});
function petGearShared(p, self) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w === self || w === ringWin || w === petWins.target.win || w.dmNoMouse || w.isDestroyed() || !w.isVisible() || !w.isAlwaysOnTop()) continue;
    const b = w.getBounds();
    if (p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height) return true;
  }
  return false;
}
handle('pets-regions', (event, value) => {
  const P = petWinOf(event.sender);
  if (!P || P !== petWins.list || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  P.regions = rectangles(value.gear);
  P.cts = rectangles(value.ct);
  P.closes = rectangles(value.close);
  P.heads = rectangles(value.head);
  P.applyClickThrough();
  return true;
});
let petsGearAt = 0;
function petsGear() {
  if (hud.on || quitting || Date.now() - petsGearAt < 1000) return false;
  petsGearAt = Date.now();
  openSettings('pets');
  return true;
}
handle('pets-gear', (event) => (petWinOf(event.sender) === petWins.list ? petsGear() : false));
let petsCtAt = 0;
function petsCt() {
  if (hud.on || quitting || Date.now() - petsCtAt < 1000) return false;
  petsCtAt = Date.now();
  updateSettings({ pets: { clickThrough: settings.get().pets?.clickThrough !== true } });
  return true;
}
handle('pets-ct', (event) => (petWinOf(event.sender) === petWins.list ? petsCt() : false));
let petsCloseAt = 0;
function petsClose() {
  if (hud.on || quitting || Date.now() - petsCloseAt < 1000) return false;
  petsCloseAt = Date.now();
  updateSettings({ pets: { on: false } });
  return true;
}
handle('pets-close', (event) => (petWinOf(event.sender) === petWins.list ? petsClose() : false));
function onPetsPress(c) {
  if (c && c.button && c.button !== 'left') return;
  const P = petWins.list;
  P.applyClickThrough();
  if (P.hot) { if (P.hotOn === 'ct') petsCt(); else if (P.hotOn === 'close') petsClose(); else petsGear(); }
}
handle('pets-data', (event) => (fromSettingsWin(event) ? { pets: PET_DATA.pets || [], levels: PET_LEVELS, state: lastPets } : null));

handle('stream-pets-size', (event, view, h) => {
  if (!streamWin || streamWin.isDestroyed() || event.sender !== streamWin.webContents || !Number.isFinite(h)) return false;
  const P = view === 'list' ? petWins.list : view === 'target' ? petWins.target : null;
  if (!P) return false;
  if (!P.win || P.win.isDestroyed()) P.fit = Math.max(0, Math.min(1400, Math.round(h)));
  return true;
});

let mapRegions = [];
let mapIgnored = null;
let mapOver = null;
let mapPressAt = 0;
let mapPeek = undefined;
const PET_SPOTS = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'pet-spots.json'), 'utf8')); } catch { return { spots: {} }; } })();
const MAP_DATA = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'map.json'), 'utf8')); } catch { return { zones: {}, groups: [], kinds: {} }; } })();
const mapBossCodes = () => {
  const out = new Map();
  for (const k of ['field', 'heroic', 'elite']) for (const z of Object.values(MAP_DATA.kinds?.[k] || {})) for (let i = 6; i < (z.e || []).length; i += 7) if (z.e[i]) out.set(z.e[i], k);
  return out;
};
const MAP_BOSSES = (() => {
  const out = {};
  try {
    const D = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'drops.json'), 'utf8'));
    const RANK = { Heroic: 6, Unique: 5, Special: 4, Epic: 3, Rare: 2, Common: 1 };
    const codes = mapBossCodes();
    for (const b of D.bosses || []) {
      const ids = (b.ids || []).filter((id) => codes.has(id));
      if (!ids.length) continue;
      const seen = new Set();
      const drop = (e, own) => { const [i, c] = Array.isArray(e) ? e : [e, null]; const it = D.items[i]; return Array.isArray(it) ? { it, c: own && Number.isFinite(c) ? c : null } : null; };
      const list = [...(b.drops || []).map((e) => drop(e, true)), ...(b.chests || []).flatMap((c) => (c.items || []).map((e) => drop(e, false)))]
        .filter((x) => x && x.it[1] && !seen.has(x.it[0]) && seen.add(x.it[0]))
        .sort((a, c) => (RANK[c.it[3]] || 0) - (RANK[a.it[3]] || 0)).slice(0, 8).map(({ it, c }) => [it[1], it[0], it[3] || '', Number.isFinite(it[2]) ? it[2] : null, c]);
      const one = { ...(typeof b.pic === 'string' ? { pic: b.pic } : {}), ...(list.length ? { drops: list } : {}) };
      if (Object.keys(one).length) for (const id of ids) out[id] = one;
    }
  } catch {  }
  return out;
})();
const MAP_NODES = Object.fromEntries(Object.entries(knownObjects?.objects || knownObjects || {}).filter(([c, o]) => /^\d+$/.test(c) && o?.kind === 'node' && typeof o.name === 'string').map(([c, o]) => [c, o.name]));
const NODE_MARKS = new Map(((MAP_DATA.groups || []).find((g) => g.id === 'gathering')?.kinds || []).map((k) => [k.id, k.icon]));
function nodeMark(code) {
  const n = MAP_NODES[code];
  const icon = n ? NODE_MARKS.get(`g-${n.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`) : null;
  return typeof icon === 'string' && /^[a-z0-9-]+$/i.test(icon) ? icon : null;
}
function mapDefaultBounds() {
  const wa = gameDisplay().workArea;
  return { width: 440, height: 440, x: wa.x + 40, y: wa.y + Math.round(wa.height * 0.25) };
}
function createMap() {
  if (quitting) return;
  const s = settings.get();
  const b = s.mapBounds && visibleOnSomeDisplay(s.mapBounds) ? s.mapBounds : mapDefaultBounds();
  const w = mapWin = overlayWindow(b, 'DaevaMeter — Map');
  askedSize.set(w, { width: Math.round(b.width), height: Math.round(b.height) });
  w.loadFile(path.join(RENDERER, 'map.html'));
  w.on('moved', saveMapBounds);
  w.on('resized', saveMapBounds);
  w.on('closed', () => { if (mapWin === w) { mapWin = null; mapIgnored = null; mapOver = null; } });
  w.webContents.on('did-finish-load', () => { w.dmLoaded = true; mapIgnored = null; mapOver = null; syncMap(); });
  w.webContents.on('render-process-gone', () => { const n = pageCrashes(); if (!w.isDestroyed()) setTimeout(() => { if (!w.isDestroyed()) w.webContents.reload(); }, pageBackAfter(n)); });
}
function saveMapBounds() {
  if (mapWin && !mapWin.isDestroyed()) settings.set({ mapBounds: boundsOf(mapWin) });
}
function mapWanted() {
  if (settings.get().map?.on !== true) return false;
  if (hud.on) return true;
  if (mapAway()) return false;
  if (mapPeek !== undefined && vis.lastApp !== mapPeek) mapPeek = undefined;
  if (vis.waitingForGame || vis.menuHides(visibilityOptions())) return false;
  if (overGame()) return true;
  return mapPeek !== undefined;
}
function syncMap() {
  if (settings.get().map?.on !== true) {
    if (mapWin && !mapWin.isDestroyed()) mapWin.destroy();
    mapWin = null;
    mapPeek = undefined;
    return;
  }
  if (!mapWin) createMap();
  if (!mapWin || !mapWin.dmLoaded) return;
  const want = mapWanted();
  if (want && !mapWin.isVisible()) { mapWin.showInactive(); mapWin.setAlwaysOnTop(true, 'screen-saver'); mapWin.moveTop(); }
  else if (!want && mapWin.isVisible()) mapWin.hide();
}
function applyMapClickThrough() {
  if (!mapWin || mapWin.isDestroyed() || !mapWin.isVisible()) return;
  const pressed = mapPressAt > 0 && Date.now() - mapPressAt < 30000;
  const point = cursorPoint();
  const on = (!hud.on && !pressed && parkedAt(point)) || shouldIgnore({ enabled: settings.get().map?.clickThrough === true && !hud.on, popupOpen: false, pressed, point, bounds: mapWin.getBounds(), regions: mapRegions });
  if (mapIgnored !== on) { mapWin.setIgnoreMouseEvents(on, { forward: true }); mapIgnored = on; }
  const b = mapWin.getBounds();
  const over = !parkedAt(point) && point.x >= b.x && point.x < b.x + b.width && point.y >= b.y && point.y < b.y + b.height;
  if (mapOver !== over) { mapOver = over; mapWin.webContents.send('map-over', over); }
}
const pointerOver = new WeakMap();
function tellPointerOver() {
  const point = cursorPoint();
  const parked = parkedAt(point);
  for (const w of [overlay, tracker, petWins.list.win, charsWin]) {
    if (!w || w.isDestroyed() || !w.isVisible()) continue;
    const b = w.getBounds();
    const over = !parked && point.x >= b.x && point.x < b.x + b.width && point.y >= b.y && point.y < b.y + b.height;
    if (pointerOver.get(w) !== over) { pointerOver.set(w, over); w.webContents.send('piece-over', over); }
  }
}
function toggleMap() {
  const s = settings.get();
  if (s.map?.on && mapWin && !mapWin.isDestroyed() && mapWin.isVisible()) { updateSettings({ map: { on: false } }); return; }
  if (mapAway() && !hud.on) { noteLog(`interactive map: ${s.map?.on ? 'off' : 'on (shown out of the dungeon)'}`); updateSettings({ map: { on: !s.map?.on } }); return; }
  mapPeek = vis.lastApp ?? null;
  if (!s.map?.on) updateSettings({ map: { on: true } });
  else syncMap();
}
const fromMap = (event) => !!mapWin && !mapWin.isDestroyed() && event.sender === mapWin.webContents;
handle('map-data', (event) => {
  if (!fromMap(event)) return null;
  const r = settings.get().ring || {};
  return { zones: MAP_DATA.zones || {}, groups: MAP_DATA.groups || [], kinds: MAP_DATA.kinds || {}, bosses: MAP_BOSSES, nodes: MAP_NODES, pets: PET_DATA.pets || [], levels: PET_LEVELS, state: lastPets, spots: PET_SPOTS.spots || {}, rot: Math.round((r.rot ?? 0) / (Math.PI / 2)) * (Math.PI / 2), flip: r.flip === true };
});
handle('map-where', async (event, o) => {
  if (!fromMap(event) || !mapWin.isVisible()) return null;
  const d = await ask({ type: 'mapWhere', live: o?.live !== false }).catch(() => null);
  const here = d && d.map === ringDgPosition?.map && ringDgValid(ringDgPosition, Date.now());
  if (here && ringDgPosition.hidden && d.me?.age > 1000) d.me = null;
  if (d?.me && lastRadar?.dungeon && lastRadar.map === d.map) d.me.dungeon = true;
  if (d?.me || (here && !ringDgPosition.hidden)) {
    const live = ringLiveMe();
    const conflict = live?.map && d.me && !d.me.carried && !(Number.isFinite(live.rejected) && live.rejected === d.me.at) &&
      !RingMath.dungeonAgrees(Math.hypot(d.me.x - live.x, d.me.y - live.y) / 100, live.at - Date.now() + d.me.age);
    const m = live?.map && (live.map !== d.map || conflict) ? null : live;
    mapLiveSum();
    let fresh = (Number(d.me?.age) || 0) < 3000;
    if (m && (!d.me || !(Date.now() - (Number(d.me.age) || 0) > m.fixWall + (m.map ? 300 : 100)))) { d.me = { ...d.me, ...(m.map ? { dungeon: true } : {}), x: Math.round(m.x), y: Math.round(m.y), age: 0, carried: true, at: m.at, t: m.at, v: m.v }; mapTold = { x: m.x, y: m.y, v: m.v, at: Date.now() }; fresh = true; }
    else if (!m && d.me) { const h = mapLiveHeld(Date.now() - (Number(d.me.age) || 0)); if (h) { d.me = { ...d.me, ...h }; fresh = Date.now() - h.at < 3000; } }
    if (d.me && fresh && Array.isArray(d.live)) d.live = d.live.filter((l) => !l.seen || !(Math.hypot(d.me.x - l.x, d.me.y - l.y) < 3500));
    const tp = ringTps[ringTps.length - 1];
    if (d.me && Number.isFinite(tp)) d.me = { ...d.me, tp };
  }
  return d;
});
handle('map-tracked', (event) => (fromMap(event) ? eventsHost.shownEvents(settings.get(), lastSnapshot?.status?.server).filter((e) => e.world || e.boss).map((e) => ({ code: Number.isInteger(e.code) ? e.code : 0, name: String(e.name || '') })) : []));
handle('map-regions', (event, value) => { if (fromMap(event)) { mapRegions = rectangles(value); applyMapClickThrough(); } });
handle('map-press', (event, down) => { if (fromMap(event)) { mapPressAt = down === true ? Date.now() : 0; applyMapClickThrough(); } });
handle('map-close', (event) => (fromMap(event) ? updateSettings({ map: { on: false } }) && true : false));
handle('map-keys', (event, on) => {
  if (!fromMap(event)) return false;
  mapWin.setFocusable(on === true);
  if (on === true) { mapWin.focus(); mapWin.webContents.focus(); }
  else { if (mapWin.isFocused()) mapWin.blur(); mapWin.setAlwaysOnTop(true, 'screen-saver'); }
  return true;
});
handle('toggle-map', () => { toggleMap(); return true; });
handle('map-size', (event, size) => {
  if (!fromMap(event)) return false;
  if (!size || typeof size !== 'object' || ![size.width, size.height].every(Number.isFinite)) throw new Error('Invalid size.');
  const b = boundsOf(mapWin);
  setBoundsOf(mapWin, { ...b, width: Math.round(Math.max(240, Math.min(1600, size.width))), height: Math.round(Math.max(200, Math.min(1400, size.height))) });
  return true;
});

const HUD_KEYS = ['bounds', 'anchor', 'locked', 'showMeter', 'clickThrough', 'scale', 'fontSize', 'rowHeight', 'maxRows', 'autoHeight', 'opacity', 'tracker', 'trackerBounds',
  'columns', 'showStagger', 'showCombatPower', 'showEquipmentPower', 'showPartyPingLevel', 'showRank', 'highlightSelf', 'showGroupTotal', 'showBossBar', 'showStaggerBar', 'showFooter', 'showFps', 'meterFrame', 'meterStyle', 'styleParts', 'showTabs', 'showColNames', 'classDisplay', 'map', 'mapBounds'];
const hudPick = (o, keys) => Object.fromEntries(keys.filter((k) => o && o[k] !== undefined).map((k) => [k, structuredClone(o[k])]));
function hudRingScreen(o) {
  const r = o?.ring;
  if (r?.bounds) {
    try {
      const at = r.screen ? ringOnItsScreen(r) : null;
      if (at && ringOnScreen(at.bounds)) { r.bounds = at.bounds; r.screen = ringScreenOf(at.bounds); }
      else if (ringScreenGone(r.screen)) { }
      else if (ringOnScreen(r.bounds)) r.screen = ringScreenOf(r.bounds);
    } catch { }
    if (r.screen === undefined) r.screen = null;
  }
  return o;
}
function hudSaveFromPage() {
  if (!hud.on) return;
  const w = hud.win;
  if (!w || w.isDestroyed()) { hudStop(true); return; }
  const n = hud.saveAsk = (hud.saveAsk || 0) + 1;
  w.webContents.send('hud-save', n);
  setTimeout(() => { if (hud.on && hud.win === w && !(hud.saveHeard >= n)) hudStop(true); }, 3000).unref?.();
}
function hudSnapshot() {
  const s = settings.get();
  return hudRingScreen({
    ...hudPick(s, HUD_KEYS),
    events: hudPick(s.events, ['opacity', 'clickThrough', 'autoHeight', 'maxRows', 'scale', 'remind', 'toastPlace', 'toastAt', 'toastScale', 'style', 'toastStyle', 'keep', 'quietInDungeons', 'whenClosed']),
    castBar: hudPick(s.castBar, ['on', 'combatOnly', 'most', 'scale', 'nameSize', 'targetSize', 'opacity', 'bounds', 'layout', 'slots', 'dir', 'gap', 'name', 'time', 'target', 'lethal', 'warnings', 'lands', 'style']),
    alerts: hudPick(s.alerts, ['on', 'at', 'scale', 'opacity', 'style', 'lowHp', 'mech', 'dist', 'combatOnly']),
    ...(FEATURES.tracking ? { trackNotices: hudPick(s.trackNotices, ['on', 'place', 'at', 'scale', 'style']), ring: hudPick(s.ring, ['on', 'bounds', 'screen', 'rangeM', 'follow']) } : {}),
    pets: hudPick(s.pets, ['on', 'at', 'scale', 'opacity', 'target', 'targetAt', 'targetScale', 'targetOpacity', 'clickThrough', 'maxRows', 'style', 'targetStyle', 'minimap', 'inDungeons']),
    chars: hudPick(s.chars, ['on', 'at', 'scale', 'opacity', 'style', 'clickThrough', 'hideInCombat', 'open', 'title']),
    abyss: hudPick(s.abyss, ['on', 'at', 'scale', 'opacity', 'style', 'clickThrough', 'title', 'rank', 'points', 'kills', 'deaths', 'assists', 'next']),
    sysAlerts: hudPick(s.sysAlerts, ['show', 'at', 'scale']),
  });
}
function hudBounds() {
  const d = gameDisplay().bounds;
  return { x: d.x, y: d.y, width: d.width, height: Math.max(200, d.height - 1) };
}
function hudLayer() {
  if (hud.win && !hud.win.isDestroyed()) return hud.win;
  if (quitting) return null;
  hud.loaded = false;
  hud.said = '';
  const w = hud.win = overlayWindow(hudBounds(), 'DaevaMeter — HUD editor', {}, { focusable: true, movable: false });
  w.loadFile(path.join(RENDERER, 'hud.html'));
  w.on('closed', () => { if (hud.win === w) { hud.win = null; hud.loaded = false; if (hud.on && !quitting) hudStop(true); } });
  w.on('blur', () => { hud.blurAt = Date.now(); });
  w.webContents.on('did-finish-load', () => { hud.loaded = true; if (!w.isDestroyed() && hud.on) hudShow(); });
  w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy(); });
  return w;
}
function hudShow() {
  const w = hud.win;
  if (!hud.on || !w || w.isDestroyed() || !hud.loaded) return;
  w.setBounds(hudBounds());
  w.show();
  w.setAlwaysOnTop(true, 'screen-saver');
  w.moveTop();
  w.focus();
  hudSend(true);
  if (hud.settingsWasUp && settingsWin && !settingsWin.isDestroyed()) settingsWin.hide();
  hudFront();
}
function hudFront() {
  let exe = null;
  try { exe = process.platform === 'win32' && gameRunning() ? helperPath() : null; } catch {  }
  if (!exe || !fs.existsSync(exe)) { hudFocus(); return; }
  let out = '';
  let said = false;
  const done = () => {
    if (said) return;
    said = true;
    let r = null;
    try { r = JSON.parse(out.trim().split(/\r?\n/).pop() || 'null'); } catch {  }
    noteLog(`HUD editor: the game's window ${!r || !r.found ? 'wasn\'t found' : r.done === 'already' ? 'was in front already' : r.done === 'front' ? `was ${r.was}: brought to the front` : `was ${r.was}: Windows didn't bring it to the front`}`);
    hudFocus();
  };
  try {
    const child = spawn(exe, ['-front'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.on('data', (d) => { if (out.length < 2000) out += d; });
    child.on('error', done);
    child.on('exit', done);
    setTimeout(() => { try { child.kill(); } catch {  } done(); }, 3000).unref?.();
  } catch { done(); }
}
function hudFocus() {
  let n = 0;
  const go = () => {
    const w = hud.win;
    if (!hud.on || !w || w.isDestroyed() || !w.isVisible()) return;
    w.moveTop();
    if (w.isFocused()) return;
    w.focus();
    if (++n < 8) setTimeout(go, 250);
  };
  go();
}
function hudNoticeBox(N) {
  const w = N.win;
  if (!N.moving || !w || w.isDestroyed() || !w.isVisible()) return null;
  const b = w.getBounds();
  const wide = Math.min(b.width - 12, 325);
  const ex = N.regions[0] || { x: Math.round((b.width - wide) / 2), y: N.moveAt === 'bottom' ? b.height - 62 : 6, width: wide, height: 56 };
  return { x: b.x + ex.x, y: b.y + ex.y, width: ex.width, height: ex.height, ox: ex.x, oy: ex.y };
}
function hudCastBox(w, regions) {
  if (!castMoving || !w || w.isDestroyed() || !w.isVisible()) return null;
  const b = w.getBounds();
  const ex = regions[0] || { x: 0, y: 0, width: b.width, height: Math.min(b.height, Math.round(100 * castScale())) };
  return { x: b.x + ex.x, y: b.y + ex.y, width: ex.width, height: ex.height, ox: ex.x, oy: ex.y };
}
const hudMore = {};
function hudTarget(id) {
  const s = settings.get();
  const whole = (w) => { const b = boundsOf(w); return { ...b, ox: 0, oy: 0 }; };
  const clamp = (v, lo, hi) => Math.round(Math.max(lo, Math.min(hi, v)));
  if (id === 'meter') {
    if (!overlay || overlay.isDestroyed() || s.showMeter === false || !overlay.isVisible()) return null;
    const auto = s.autoHeight !== false;
    return {
      w: overlay, box: () => whole(overlay), size: auto ? 'x' : 'xy', min: [200, 60], max: [1200, 1400],
      put: (g, b) => setMeterBounds({ x: b.x, y: b.y, width: clamp(b.width, 200, 1200), height: auto ? meterBounds().height : clamp(b.height, 60, 1400) }),
      save: () => { if ((settings.get().anchor || 'none') !== 'none') updateSettings({ anchor: 'none' }); saveBounds(); },
    };
  }
  if (id === 'tracker') {
    if (!tracker || tracker.isDestroyed() || !s.tracker || !tracker.isVisible()) return null;
    const auto = s.events?.autoHeight === true;
    return {
      w: tracker, box: () => whole(tracker), size: auto ? 'x' : 'xy', min: [300, 160], max: [1600, 1400],
      put: (g, b) => setBoundsOf(tracker, { x: b.x, y: b.y, width: clamp(b.width, 300, 1600), height: auto ? boundsOf(tracker).height : clamp(b.height, 160, 1400) }),
      save: saveTrackerBounds,
    };
  }
  if (id === 'map') {
    if (!mapWin || mapWin.isDestroyed() || s.map?.on !== true || !mapWin.isVisible()) return null;
    return {
      w: mapWin, box: () => whole(mapWin), size: 'xy', min: [240, 200], max: [1600, 1400],
      put: (g, b) => setBoundsOf(mapWin, { x: b.x, y: b.y, width: clamp(b.width, 240, 1600), height: clamp(b.height, 200, 1400) }),
      save: saveMapBounds,
    };
  }
  if (id === 'events' || (id === 'track' && FEATURES.tracking) || id === 'sys') {
    const N = id === 'track' ? trackNotices : id === 'sys' ? sysNotices : notices;
    if (!hudNoticeBox(N)) return null;
    const scaleNow = () => (id === 'track' ? trackCfg().scale : id === 'sys' ? sysCfg().scale : remindScale());
    return {
      w: N.win, box: () => hudNoticeBox(N), size: 'scale', scale: scaleNow,
      hold: (on, g) => { N.dragFrom = on && !g.sizing ? g.from : null; },
      put: (g, b) => {
        if (g.sizing) {
          const k = sizeStep(g.scale * (b.width / Math.max(1, g.box.width)));
          if (k === scaleNow() || Date.now() - hud.scaledAt < 40) return;
          hud.scaledAt = Date.now();
          const was = N.win.getBounds();
          updateSettings(id === 'track' ? { trackNotices: { scale: k } } : id === 'sys' ? { sysAlerts: { scale: k } } : { events: { toastScale: k } });
          const now = N.win.getBounds();
          if (now.width !== was.width) N.win.setBounds({ ...now, x: was.x - Math.round((now.width - was.width) / 2) });
          return;
        }
        N.win.setBounds({ ...g.from, x: b.x - g.box.ox, y: b.y - g.box.oy });
      },
      save: (g) => { if (!g.sizing) N.hudKeep(); },
    };
  }
  const m = /^cast([12]?)$/.exec(String(id));
  if (m) {
    const C = m[1] ? castSlots[Number(m[1]) - 1] : null;
    const w = C ? C.win : castWin;
    if (!hudCastBox(w, C ? C.regions : castRegions)) return null;
    const keep = () => { const b = castWin.getBounds(); updateSettings({ castBar: { bounds: { x: b.x, y: b.y, width: b.width, height: b.height } } }); };
    return {
      w, box: () => hudCastBox(w, C ? C.regions : castRegions), size: 'scale', scale: castScale,
      hold: (on, g) => { const from = on && !g.sizing ? g.from : null; if (C) C.dragFrom = from; else castDragFrom = from; },
      put: (g, b) => {
        if (g.sizing) {
          const k = sizeStep(g.scale * (b.width / Math.max(1, g.box.width)));
          if (k === castScale() || Date.now() - hud.scaledAt < 40) return;
          hud.scaledAt = Date.now();
          if (!settings.get().castBar?.bounds && castWin && !castWin.isDestroyed()) keep();
          updateSettings({ castBar: { scale: k } });
          return;
        }
        w.setBounds({ ...g.from, x: b.x - g.box.ox, y: b.y - g.box.oy });
      },
      save: (g) => { if (g.sizing) return; if (C) C.save(); else keep(); },
    };
  }
  if (id === 'pets' || id === 'petTarget') {
    const P = id === 'pets' ? petWins.list : petWins.target;
    const w = P.win;
    if (!w || w.isDestroyed() || !P.on() || !w.isVisible()) return null;
    const key = id === 'pets' ? 'scale' : 'targetScale';
    return {
      w, box: () => whole(w), size: 'scale', scale: P.scale,
      hold: (on, g) => { P.dragFrom = on && !g.sizing ? g.from : null; },
      put: (g, b) => {
        if (g.sizing) {
          const k = sizeStep(g.scale * (b.width / Math.max(1, g.box.width)));
          if (k === P.scale() || Date.now() - hud.scaledAt < 40) return;
          hud.scaledAt = Date.now();
          if (!(id === 'pets' ? P.cfg().at : P.cfg().targetAt)) P.save();
          updateSettings({ pets: { [key]: k } });
          return;
        }
        w.setBounds({ ...g.from, x: b.x, y: b.y });
      },
      save: (g) => { if (!g.sizing) P.save(); },
    };
  }
  if (hudMore[id]) return hudMore[id].target(whole);
  if (id === 'ring' && FEATURES.tracking) {
    if (!ringWin || ringWin.isDestroyed() || s.ring?.on !== true || !ringWin.isVisible()) return null;
    return {
      w: ringWin, box: () => whole(ringWin), size: 'xy', min: [80, 60], max: [1200, 1200],
      hold: (on, g) => { ringDragFrom = on ? g.from : null; },
      put: (g, b) => setBoundsOf(ringWin, { x: b.x, y: b.y, width: clamp(b.width, 80, 1200), height: clamp(b.height, 60, 1200) }),
      save: (g) => {
        const b = boundsOf(ringWin);
        const r = settings.get().ring || {};
        const half = (h) => Math.max(10, h / 2 - 3);
        const f = half(b.height) / half(g.from.height), to = (m) => Math.round(Math.max(RingMath.MIN_RANGE, Math.min(RingMath.MAX_RANGE, m * f)) * 10) / 10;
        const range = r.rot != null && b.height !== g.from.height ? { rangeM: Math.max(RingMath.MIN_RANGE, Math.min(RingMath.MAX_RANGE, ((r.rangeM || 60) * half(b.height)) / half(g.from.height))), known: (r.known || []).map((k) => ({ ...k, rangeM: to(k.rangeM) })), zones: (r.zones || []).map((z) => ({ ...z, rangeM: to(z.rangeM) })) } : {};
        if (range.known && hud.on) { hud.ringScale = (hud.ringScale || 1) * f; if (hud.ringOpen) hud.ringOpen.scaled = true; }
        updateSettings({ ring: { bounds: { x: b.x, y: b.y, width: b.width, height: b.height }, ...range } });
        ringTell();
      },
    };
  }
  return null;
}
const hudIds = () => ['meter', 'tracker', 'events', ...(FEATURES.tracking ? ['track'] : []), 'sys', 'cast', 'cast1', 'cast2', 'alerts', ...(FEATURES.tracking ? ['ring'] : []), 'chars', 'abyss', 'pets', 'petTarget', 'map'];
function hudItems() {
  const out = [];
  for (const id of hudIds()) {
    const t = hudTarget(id);
    const b = t && t.box();
    if (!b) continue;
    out.push({ id, x: b.x, y: b.y, w: b.width, h: b.height, size: t.size, ...(t.min ? { min: t.min, max: t.max } : {}), ...(t.scale ? { scale: t.scale() } : {}) });
  }
  return out;
}
function hudState() {
  const w = hud.win;
  return { on: hud.on, tracking: !!FEATURES.tracking, gameRunning: gameRunning(), display: hudBounds(), items: hud.on ? hudItems() : [], focused: !!w && !w.isDestroyed() && w.isFocused(), dragging: hud.drag?.id || null, pick: hud.on && hud.pick ? { id: hud.pick, n: hud.pickN } : null };
}
function hudSend(force = false) {
  const w = hud.win;
  if (!hud.on || !w || w.isDestroyed() || !hud.loaded) return;
  const st = hudState();
  const key = JSON.stringify(st);
  if (!force && key === hud.said) return;
  hud.said = key;
  w.webContents.send('hud-items', st);
}
function hudTick() {
  if (!hud.on) return;
  hudSend();
  const w = hud.win;
  if (!w || w.isDestroyed() || !w.isVisible()) return;
  const now = Date.now();
  const mine = w.isFocused();
  if (hud.drag && !mine && now - (hud.drag.at || 0) > 1500) hudDragDone();
  const f = vis.focus;
  const otherApp = !!f?.pid && f.pid !== process.pid && !vis.gameInFront();
  const justLeft = !mine && now - (hud.blurAt || 0) < 500;
  if (!otherApp && !justLeft && (!hud.drag || !mine) && now - hud.raisedAt > 1000) { hud.raisedAt = now; w.moveTop(); }
}
function hudFlushHeld() {
  if (!hud.heldBack) return;
  hud.heldBack = false;
  broadcast('settings', settings.get());
  rebuildTray();
}
function hudDragDone() {
  const g = hud.drag;
  if (!g) return;
  hud.drag = null;
  const t = hudTarget(g.id);
  t?.hold?.(false, g);
  t?.save(g);
  hudFlushHeld();
  hud.raisedAt = 0;
  hudSend(true);
}
function hudTell() {
  const m = { on: hud.on };
  for (const w of [overlay, tracker, mapWin]) if (w && !w.isDestroyed()) w.webContents.send('hud-mode', m);
  for (const x of Object.values(hudMore)) x.tell?.(m);
}
function hudApply() {
  const s = settings.get();
  hudTell();
  syncVisibility();
  mouseIgnored = null;
  applyClickThrough();
  trackerIgnored = null;
  applyTrackerClickThrough();
  const wantNotes = hud.on && s.events?.remind !== false;
  if (wantNotes !== notices.moving) notices.move(wantNotes, false);
  const wantTrack = hud.on && !!FEATURES.tracking && trackCfg().own && settings.get().trackNotices?.on !== false;
  if (wantTrack !== trackNotices.moving) trackNotices.move(wantTrack, false);
  const wantSys = hud.on && s.sysAlerts?.show === true;
  if (wantSys !== sysNotices.moving) sysNotices.move(wantSys, false);
  const wantCast = hud.on && s.castBar?.on !== false;
  if (wantCast !== castMoving) moveCastBar(wantCast, 'the HUD editor', false);
  syncPets();
  tellPets();
  raiseAll();
  hudSend();
}
function hudStart(pick = null, turnOn = false) {
  if (hud.on || quitting) {
    if (hud.on && !quitting && pick) { hudPickOut(pick, turnOn); hudSend(true); }
    return hud.on;
  }
  if (castMoving) moveCastBar(false, 'the HUD editor');
  for (const N of noticeWins()) if (N.moving) N.move(false);
  hud.on = true;
  hud.ringPlaceOpen = FEATURES.tracking ? ringPlaceKey(settings.get().ring) : null;
  hud.before = hudSnapshot();
  hud.saveHeard = 0;
  hud.settingsGen = settings.gen;
  hud.ringScale = 1;
  const r0 = FEATURES.tracking ? settings.get().ring || {} : null;
  hud.ringOpen = r0 ? { ring: { rot: r0.rot ?? null, rangeM: r0.rangeM ?? 60, flip: r0.flip === true, how: r0.how ?? null, known: structuredClone(r0.known || []), zones: structuredClone(r0.zones || []) }, zone: ringZone, unsure: ringZoneUnsure, scaled: false } : null;
  hud.pick = null;
  hud.drag = null;
  hud.raisedAt = 0;
  hud.scaledAt = 0;
  closeOverlayPop();
  hud.settingsWasUp = !!settingsWin && !settingsWin.isDestroyed() && settingsWin.isVisible();
  hud.gameTook = 0;
  syncCursorWatch();
  hudLayer();
  hudApply();
  if (pick) hudPickOut(pick, turnOn);
  clearInterval(hud.timer);
  hud.timer = setInterval(hudTick, 100);
  hud.timer.unref?.();
  noteLog(`HUD editor: opened${hud.pick ? ` (${hud.pick} picked)` : ''}`);
  rebuildTray();
  return true;
}
function hudPickOut(id, turnOn = false) {
  if (typeof id !== 'string' || !hudIds().includes(id)) return;
  if (turnOn && id === 'ring' && settings.get().ring?.on !== true) updateSettings({ ring: { on: true } });
  if (turnOn && id === 'map' && settings.get().map?.on !== true) updateSettings({ map: { on: true } });
  hudMore[id]?.pick?.();
  hud.pick = id;
  hud.pickN = (hud.pickN || 0) + 1;
}
function hudStop(keep = true) {
  if (!hud.on) return false;
  const before = hud.before;
  const s = settings.get();
  const homesBefore = hud.beforeKept?.homes;
  hud.on = false;
  hud.before = null;
  hud.beforeKept = null;
  hud.pick = null;
  hud.drag = null;
  hud.onlyTo = null;
  hudFlushHeld();
  clearInterval(hud.timer);
  hud.timer = null;
  syncCursorWatch();
  if (FEATURES.tracking) ringDragFrom = null;
  for (const N of noticeWins()) {
    if (!N.moving) continue;
    const own = N.kind === 'track' ? trackCfg().own : N.kind === 'sys' ? false : s.events?.toastPlace === 'custom';
    N.move(false, keep && own && !N.spot());
  }
  if (castMoving) moveCastBar(false, keep ? 'the HUD editor: saved' : 'the HUD editor: cancelled', false);
  const stale = !keep && before && settings.gen !== hud.settingsGen;
  if (stale) { noteLog('HUD editor: cancelled, but the settings were read anew meanwhile: nothing put back'); broadcast('settings', settings.get()); }
  if (!keep && before && !stale) {
    if (homesBefore && s.screens) settings.set({ screens: { key: s.screens.key, was: s.screens.was, homes: { ...s.screens.homes, ...homesBefore } } });
    const open = FEATURES.tracking ? hud.ringOpen : null;
    if (open && before.ring) {
      if (open.scaled) before.ring = { ...before.ring, ...open.ring };
      else if (ringZone !== open.zone) before.ring = { ...before.ring, rangeM: s.ring?.rangeM ?? before.ring.rangeM };
    }
    if (FEATURES.tracking && before.ring?.bounds && before.ring.screen === null && ringOnScreen(before.ring.bounds)) before.ring = { ...before.ring, screen: ringScreenOf(before.ring.bounds) };
    if (FEATURES.tracking && before.ring?.bounds && before.ring.screen) {
      const at = ringOnItsScreen(before.ring);
      if (at && ringOnScreen(at.bounds)) before.ring = { ...before.ring, bounds: at.bounds, screen: RingScreens.screenOf(at.to) };
    }
    updateSettings(before);
    if (open?.scaled) {
      ringForget();
      const now = ringZone;
      ringZone = open.zone;
      if (now !== open.zone) ringZoneSee(now);
      else { ringZoneUnsure = open.unsure === true; ringZoneSure = null; }
      ringAlignHist = [];
    }
    if (overlay && !overlay.isDestroyed() && !before.bounds && (before.anchor || 'none') === 'none') setMeterBounds(defaultBounds());
    if (tracker && !tracker.isDestroyed()) setBoundsOf(tracker, before.trackerBounds && visibleOnSomeDisplay(before.trackerBounds) ? before.trackerBounds : trackerDefaultBounds());
    if (mapWin && !mapWin.isDestroyed()) setBoundsOf(mapWin, before.mapBounds && visibleOnSomeDisplay(before.mapBounds) ? before.mapBounds : mapDefaultBounds());
  } else if ((keep || stale) && FEATURES.tracking) {
    if (hud.ringPlaceOpen !== ringPlaceKey(settings.get().ring)) ringForget();
  }
  const w = hud.win;
  hud.win = null;
  hud.loaded = false;
  if (w && !w.isDestroyed()) w.destroy();
  hudTell();
  syncVisibility();
  mouseIgnored = null;
  applyClickThrough();
  trackerIgnored = null;
  applyTrackerClickThrough();
  castRelayout();
  for (const N of noticeWins()) N.placeNow();
  for (const P of Object.values(petWins)) { P.dragFrom = null; P.place(); }
  for (const x of Object.values(hudMore)) x.stop?.();
  syncPets();
  tellPets();
  noteLog(`HUD editor: ${keep ? 'saved' : 'cancelled'}`);
  rebuildTray();
  if (hud.settingsWasUp && settingsWin && !settingsWin.isDestroyed()) present(settingsWin, false);
  hud.settingsWasUp = false;
  return true;
}
const fromHud = (event) => !!hud.win && !hud.win.isDestroyed() && event.sender === hud.win.webContents;
handle('hud-edit', (event, what, pick) => {
  if (what === true) {
    if (!(fromSettingsWin(event) || (!!overlay && event.sender === overlay.webContents))) return false;
    if (!fromSettingsWin(event)) return hudStart();
    if (pick === 'ring') return hudStart(FEATURES.tracking ? 'ring' : null, true);
    const id = pick && typeof pick === 'object' && typeof pick.pick === 'string' ? pick.pick : null;
    return hudStart(id, id === 'map');
  }
  if (!hud.on || !(fromHud(event) || fromSettingsWin(event))) return false;
  if (what === 'saving') { if (Number.isInteger(pick) && !(hud.saveHeard >= pick)) hud.saveHeard = pick; return true; }
  setImmediate(() => hudStop(what !== 'cancel'));
  return true;
});
handle('hud-state', () => hudState());
handle('hud-move', (event, id, d) => {
  if (!hud.on || !fromHud(event) || !d || typeof d !== 'object' || typeof id !== 'string') return null;
  const t = hudTarget(id);
  if (!t) { if (hud.drag?.id === id) { hud.drag = null; hudFlushHeld(); } return null; }
  const answer = () => { const b = hudTarget(id)?.box(); return b ? { x: b.x, y: b.y, w: b.width, h: b.height } : null; };
  if (d.phase === 'start') {
    hud.drag = { id, from: boundsOf(t.w), box: t.box(), scale: t.scale ? t.scale() : 1, sizing: d.sizing === true && t.size !== 'none', at: Date.now() };
    t.hold?.(true, hud.drag);
    return answer();
  }
  const g = hud.drag;
  if (!g || g.id !== id || (d.phase !== 'move' && d.phase !== 'end')) return null;
  g.at = Date.now();
  if (d.phase === 'end') hud.scaledAt = 0;
  if (['x', 'y', 'w', 'h'].every((k) => Number.isFinite(d[k]) && Math.abs(d[k]) <= 100000) && d.w > 0 && d.h > 0) {
    if (g.sizing && t.size === 'scale') hud.onlyTo = [t.w, ...(/^cast[12]?$/.test(id) ? [castWin, ...castSlots.map((c) => c.win)] : []), hud.win];
    try { t.put(g, { x: Math.round(d.x), y: Math.round(d.y), width: Math.round(d.w), height: Math.round(d.h) }); } finally { hud.onlyTo = null; }
  }
  if (d.phase === 'end') {
    hud.drag = null;
    t.hold?.(false, g);
    (hudTarget(id) || t).save(g);
    hudFlushHeld();
    hud.raisedAt = 0;
    hudSend(true);
  }
  return answer();
});
handle('hud-bring', (event, id) => {
  if (!hud.on || !fromHud(event) || typeof id !== 'string') return false;
  const t = hudTarget(id);
  const b = t?.box();
  if (!t || !b) return false;
  const d = hudBounds();
  const g = { id, from: boundsOf(t.w), box: b, scale: t.scale ? t.scale() : 1, sizing: false, at: Date.now() };
  t.hold?.(true, g);
  t.put(g, { x: d.x + Math.round((d.width - b.width) / 2), y: d.y + Math.round((d.height - b.height) / 3), width: b.width, height: b.height });
  t.hold?.(false, g);
  (hudTarget(id) || t).save(g);
  hudSend(true);
  return true;
});
handle('hud-reset', (event, id) => {
  if (!hud.on || !fromHud(event)) return false;
  const one = (k) => {
    if (k === 'meter') { updateSettings({ anchor: 'none' }); if (overlay && !overlay.isDestroyed()) { const d = defaultBounds(); setMeterBounds(settings.get().autoHeight !== false ? { ...d, height: meterBounds().height } : d); saveBounds(); } }
    else if (k === 'tracker') { if (tracker && !tracker.isDestroyed()) { setBoundsOf(tracker, trackerDefaultBounds()); saveTrackerBounds(); } else settings.set({ trackerBounds: null }); }
    else if (k === 'events') updateSettings({ events: { toastPlace: 'top', toastAt: null, toastScale: 1 } });
    else if (k === 'track' && FEATURES.tracking) updateSettings({ trackNotices: { at: null, scale: 1 } });
    else if (k === 'sys') updateSettings({ sysAlerts: { at: null, scale: 1 } });
    else if (k === 'cast') updateSettings({ castBar: { bounds: null, slots: [null, null, null], scale: 1 } });
    else if (k === 'ring' && FEATURES.tracking) { ringDragFrom = null; updateSettings({ ring: { bounds: null } }); if (ringWin && !ringWin.isDestroyed()) setBoundsOf(ringWin, ringBounds()); }
    else if (k === 'pets') updateSettings({ pets: { at: null, scale: 1 } });
    else if (k === 'petTarget') updateSettings({ pets: { targetAt: null, targetScale: 1 } });
    else if (hudMore[k]) hudMore[k].reset();
    else if (k === 'map') { if (mapWin && !mapWin.isDestroyed()) { setBoundsOf(mapWin, mapDefaultBounds()); saveMapBounds(); } else updateSettings({ mapBounds: null }); }
    else return false;
    return true;
  };
  const ok = id === 'all' ? ['meter', 'tracker', 'events', 'track', 'sys', 'cast', 'ring', 'pets', 'petTarget', 'map', ...Object.keys(hudMore)].map(one).some(Boolean) : one(String(id).replace(/^cast[12]$/, 'cast'));
  hudSend(true);
  return ok;
});

handle('tracker-data', () => eventsHost.data(Date.now(), settings.get(), lastSnapshot?.status?.server));
handle('tracker-drops', (event, id) => (tracker && event.sender === tracker.webContents && typeof id === 'string' && id.length <= 60 ? eventsHost.dropsFor(id) : null));
let trackerView = null;
handle('tracker-view', (event, v) => {
  if (!tracker || tracker.isDestroyed() || event.sender !== tracker.webContents || !v || typeof v !== 'object') return false;
  trackerView = { sel: typeof v.sel === 'string' && v.sel.length <= 40 ? v.sel : null, scroll: Math.max(0, Math.min(100000, Number(v.scroll) || 0)), info: Math.max(0, Math.min(100000, Number(v.info) || 0)), picking: v.picking === true, wb: v.wb === true };
  streamSend('tracker-view', trackerView);
  if (streamOverlay?.running) streamOverlay.push('tracker-view', trackerView);
  return true;
});
handle('world-boss', (_e, q) => {
  if (!q || typeof q !== 'object' || typeof q.id !== 'string' || !['now', 'forget'].includes(q.op)) return false;
  const changed = eventsHost.markBoss(EventsHost.serverOf(settings.get(), lastSnapshot?.capture?.replaying ? 0 : lastSnapshot?.status?.server), q.id, q.op);
  if (changed) { trackerDirty(); keptTick(); }
  return changed;
});
handle('tracker-regions', (event, value) => { if (tracker && event.sender === tracker.webContents) { trackerRegions = rectangles(value); applyTrackerClickThrough(); } });
handle('tracker-press', (event, down) => { if (tracker && event.sender === tracker.webContents) { trackerPressAt = down === true ? Date.now() : 0; applyTrackerClickThrough(); } });
handle('tracker-close', () => updateSettings({ tracker: false }));
handle('toggle-tracker', () => toggleTracker());
handle('tracker-size', (event, size) => {
  if (!tracker || event.sender !== tracker.webContents) return;
  if (!size || typeof size !== 'object' || ![size.width, size.height].every(Number.isFinite)) throw new Error('Invalid size.');
  const b = boundsOf(tracker);
  const fit = settings.get().events?.autoHeight === true;
  setBoundsOf(tracker, { ...b, width: Math.round(Math.max(300, Math.min(1600, size.width))), height: fit ? b.height : Math.round(Math.max(160, Math.min(1400, size.height))) });
  if (size.end === true) saveTrackerBounds();
});
handle('tracker-fit', (event, h) => {
  if (!tracker || tracker.isDestroyed() || event.sender !== tracker.webContents || !Number.isFinite(h)) return false;
  if (settings.get().events?.autoHeight !== true || hud.drag?.id === 'tracker') return false;
  const b = boundsOf(tracker);
  const wa = screen.getDisplayMatching(b).workArea;
  const height = Math.round(Math.max(120, Math.min(1400, wa.height - 20, h)));
  if (height === b.height) return true;
  setBoundsOf(tracker, { ...b, height });
  saveTrackerBounds(true);
  if (hud.on) hudSend();
  return true;
});
const sysAlerts = new SysAlerts();
function sysAlert(d) {
  const s = settings.get().sysAlerts || {};
  const r = sysAlerts.take(d, s, Date.now(), { own: lastSnapshot?.status?.server || d?.own || 0, serverName: (id) => serverInfo(id, eventsHost.servers, { asian: asianService() })?.name || '' });
  if (!r) return;
  noteLog(r.log);
  if (r.remove) sysNotices.show({ id: r.remove, op: 'remove' });
  if (r.notice) sysNotices.show(r.notice);
  else if (r.sound) sysNotices.show({ op: 'sound', sys: r.n.sys, name: r.n.who, volume: r.volume });
}
handle('test-sysalert', () => {
  const s = settings.get().sysAlerts || {};
  const n = sysNotice({ kind: 'invite', name: 'Daeva', cls: 15, level: 45, cp: 213723, gs: 3032 }, { secs: s.secs });
  sysNotices.show({ ...n, id: `sys:test-${Date.now()}`, sys: 'test (Settings)', who: '', sound: s.sound !== false, volume: s.volume ?? 0.5 });
  const ms = Math.max(2, Math.min(60, Number(s.secs) || 5)) * 1000 + 600;
  sysNotices.testUntil = Date.now() + ms;
  setTimeout(syncNoticesShown, ms + 50).unref?.();
  return true;
});
handle('test-notice', () => {
  const s = settings.get();
  const testAt = Date.now() + 5 * 60000;
  notice({ id: `test-${Date.now()}`, title: { key: 'Shugo Festival' }, color: tintOf('events/shugo-festa.png') || '#e8b04a', icon: 'bell', body: { key: 'Starts in **{m} min** · {t}', vals: { m: 5, t: 'a test' } },
    row: { name: { key: 'Shugo Festival' }, v: { until: testAt }, sub: { key: 'a test' }, bar: { from: testAt - 5 * 60000, to: testAt } }, pic: 'events/shugo-festa.png', sound: s.events?.sound !== false, volume: s.events?.volume ?? 0.5, keep: s.events?.keep === true, start: Date.now(), kind: 'test' });
});
handle('test-track-notice', (event) => {
  if (!FEATURES.tracking || !fromSettingsWin(event)) return false;
  const s = settings.get();
  const code = trackingList().track[0];
  const big = code == null && s.cubeNotice === false && s.cubeBigNotice !== false;
  const cube = code == null && (s.cubeNotice !== false || big);
  const name = code != null ? trackedName(code) : big ? 'Large hidden cube' : cube ? 'Hidden cube' : 'Odyle';
  const testPic = code != null ? nodePic(code) : big ? 'map/large-hidden-cube.webp' : cube ? 'map/hidden-cube.webp' : null;
  notice({
    id: `track:test-${Date.now()}`, title: { key: '{name} nearby', vals: { name } }, body: nearBody({ count: 1, m: 42, dz: 6 }),
    row: nearRow({ count: 1, m: 42, dz: 6 }, typeof name === 'string' ? { key: name } : name), pic: testPic,
    icon: cube ? 'cube' : 'find', color: tintOf(testPic) || (cube ? '#7ed6a5' : TRACK_COLORS[0]), sound: s.trackNotices?.sound !== false, volume: s.trackNotices?.volume ?? 0.5,
  });
  trackNotices.testUntil = Date.now() + TRACK_TEST_MS;
  setTimeout(syncNoticesShown, TRACK_TEST_MS + 50).unref?.();
  return true;
});
const TRACK_TEST_MS = 8000;
handle('test-cast', (event) => (fromSettingsWin(event) ? testCast() : false));

let lastCharacters = charactersViewOf(null);
const characterPages = new Set();
let charsRaw = null;
let lossesSaid = '';
function resetAnchorOf(server) {
  try {
    const set = settings.get().events?.region || 'auto';
    const own = serverInfo(server, eventsHost.servers, { asian: asianService() })?.region;
    return resetAnchor(own && eventsHost.servers.regions?.[own] ? own : pickRegion(set, server, eventsHost.servers), eventsHost.servers);
  } catch { return null; }
}
function charactersView(now = Date.now()) {
  const view = charactersViewOf(charsRaw, (id) => serverInfo(id, eventsHost.servers, { asian: asianService() }));
  const losses = lossesOf(view, resetAnchorOf, now, view.current);
  lossesSaid = JSON.stringify(losses);
  return { ...view, chars: view.chars.map((c) => (losses[c.key] ? { ...c, lost: losses[c.key] } : c)) };
}
function onCharacters(d) {
  charsRaw = d;
  lastCharacters = charactersView();
  for (const wc of characterPages) {
    if (wc.isDestroyed()) { characterPages.delete(wc); continue; }
    wc.send('characters', lastCharacters);
  }
  if (streamOverlay?.running) streamOverlay.push('characters', lastCharacters);
  syncChars();
}
const RESET_REMIND_MS = 30 * 60000;
let resetCheckAt = 0;
const resetReminded = new Set(Object.keys(eventsHost.state?.resets || {}).slice(-50));
function resetChecklistTick() {
  const now = Date.now();
  if (now - resetCheckAt < 25000) return;
  resetCheckAt = now;
  const s = settings.get();
  const st = lastSnapshot?.status || {};
  const quiet = s.events?.remind === false || (gameRunning() && s.events?.quietInDungeons !== false && !!st.inDungeon) || (s.events?.whenClosed === false && !gameRunning());
  if (charsRaw) {
    const before = lossesSaid;
    const view = charactersView(now);
    if (lossesSaid !== before) { lastCharacters = view; onCharacters(charsRaw); }
  }
  if (s.chars?.resetRemind !== true) return;
  const by = new Map();
  for (const c of lastCharacters.chars || []) {
    for (const l of c.lost || []) {
      const id = `${l.every}@${l.next}`;
      if (!(l.next > now && l.next - now <= RESET_REMIND_MS) || resetReminded.has(id)) continue;
      let g = by.get(id);
      if (!g) { g = { every: l.every, next: l.next, sums: new Map(), seen: new Set() }; by.set(id, g); }
      const k = `${l.shared ? `s${c.server}|${c.acct || ''}` : c.key}:${l.key}`;
      if (g.seen.has(k)) continue;
      g.seen.add(k);
      g.sums.set(l.name, (g.sums.get(l.name) || 0) + l.lost);
    }
  }
  for (const [id, g] of by) {
    resetReminded.add(id);
    if (resetReminded.size > 50) resetReminded.delete(resetReminded.values().next().value);
    try { const r = (eventsHost.state.resets ||= {}); r[id] = now; for (const k of Object.keys(r)) if (!resetReminded.has(k)) delete r[k]; eventsHost.saveLater(); } catch {  }
    if (quiet) continue;
    const name = { key: g.every === 'week' ? 'Weekly reset' : 'Daily reset' };
    const list = [...g.sums].map(([n, v]) => `${n === 'Dimensional Invasion Keys' ? 'Invasion Keys' : n} ${v}`).join(' · ');
    const pic = eventPic(g.every === 'week' ? 'weekly-reset' : 'daily-reset');
    notice({
      id: `reset#${id}`, title: [name], color: tintOf(pic) || '#8a94a8', icon: 'bell', pic,
      row: { name: [name], v: { until: g.next }, sub: { text: list }, bar: { from: g.next - RESET_REMIND_MS, to: g.next } },
      body: { key: 'Unused before the reset: {list}', vals: { list: { text: list } } },
      sound: s.events?.sound !== false, volume: s.events?.volume ?? 0.5, keep: false, start: g.next, kind: 'before',
    });
  }
}
handle('characters-get', (event) => {
  const wc = event.sender;
  if (!characterPages.has(wc)) {
    characterPages.add(wc);
    wc.once('destroyed', () => characterPages.delete(wc));
  }
  return lastCharacters;
});
handle('characters-remove', (_event, key) => {
  if (typeof key !== 'string' || !lastCharacters.chars.some((c) => c.key === key)) return false;
  worker?.postMessage({ type: 'charRemove', key });
  return true;
});

const PetShopLayout = require(path.join(RENDERER, 'petshop-layout.js'));
const { ShopEnd } = require('../core/petshop');
const SHOP_AWAY_MS = 120000;
const shop = { d: null, gone: 0, why: '', end: new ShopEnd(), timer: null, win: null, loaded: false, shown: false, waiting: false, hiddenAt: 0, sent: '', unknown: new Set(), oddSaid: false, buy: 0, buyPet: false, buyPress: null, view: null, said: 0, away: '' };
function shopBounds() {
  const g = RingScreens.gameDip(screen, gameWin.client || gameWin.rect);
  return g ? { x: Math.round(g.x), y: Math.round(g.y), width: Math.max(1, Math.round(g.width)), height: Math.max(1, Math.round(g.height)) } : null;
}
const SHOP_FIT_AT = [450, 1000];
const SHOP_FIT_SAME = 0.015;
const SHOP_FIT_WAIT_MS = 2500;
const shopFit = { by: new Map(), last: null, gen: 0, busy: false, from: 0, failSaid: false, failed: new Set() };
const shopFitKey = (at) => (at ? `${at.width}x${at.height}` : '');
const shopFitNow = (at) => shopFit.by.get(shopFitKey(at)) || shopFit.last;
const shopCanLook = () => typeof desktopCapturer !== 'undefined' && typeof desktopCapturer?.getSources === 'function' && typeof screen?.getDisplayMatching === 'function';
async function shopLook(at) {
  const d = screen.getDisplayMatching(at);
  if (!d?.bounds) return null;
  const sf = d.scaleFactor || 1;
  const k = Math.min(1, (2 * PetShopLayout.FIT_H) / Math.max(1, at.height * sf));
  const size = { width: Math.max(1, Math.round(d.bounds.width * sf * k)), height: Math.max(1, Math.round(d.bounds.height * sf * k)) };
  const list = await Promise.race([desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size }), new Promise((_, no) => { setTimeout(() => no(new Error('no answer in 4 s')), 4000).unref?.(); })]);
  const src = list.find((s) => s.display_id && String(s.display_id) === String(d.id)) || (list.length === 1 ? list[0] : null);
  if (!src?.thumbnail || src.thumbnail.isEmpty()) throw new Error('no picture of the screen');
  const z = src.thumbnail.getSize();
  const kx = z.width / d.bounds.width, ky = z.height / d.bounds.height;
  const r = { x: Math.round((at.x - d.bounds.x) * kx), y: Math.round((at.y - d.bounds.y) * ky), width: Math.round(at.width * kx), height: Math.round(at.height * ky) };
  const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y), x1 = Math.min(z.width, r.x + r.width), y1 = Math.min(z.height, r.y + r.height);
  if (x1 - x0 < 100 || y1 - y0 < 100) return null;
  const part = src.thumbnail.crop({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  const pz = part.getSize();
  let bmp = part.toBitmap();
  if (pz.width !== r.width || pz.height !== r.height) {
    const full = Buffer.alloc(r.width * r.height * 4);
    for (let y = 0; y < pz.height; y++) {
      const ty = y + y0 - r.y;
      if (ty >= 0 && ty < r.height) bmp.copy(full, (ty * r.width + (x0 - r.x)) * 4, y * pz.width * 4, (y * pz.width + Math.min(pz.width, r.width - (x0 - r.x))) * 4);
    }
    bmp = full;
  }
  return PetShopLayout.fitShop(PetShopLayout.greyOf(bmp, r.width, r.height));
}
function shopFitStart() {
  if (!shopCanLook()) return;
  const gen = ++shopFit.gen;
  shopFit.busy = true;
  shopFit.from = Date.now();
  const got = [];
  const look = async (i) => {
    if (gen !== shopFit.gen) return;
    const at = shopBounds();
    let f = null, why = '', gone = false, broke = false;
    if (!at || !shopLive() || shopHidden() || shop.away) gone = true;
    else { try { f = await shopLook(at); if (!f) why = 'no clear answer in the picture'; } catch (e) { why = String(e?.message || e).slice(0, 80); broke = true; } }
    if (gen !== shopFit.gen) return;
    got.push({ f, key: shopFitKey(at), why, gone, broke });
    if (i + 1 < SHOP_FIT_AT.length) { setTimeout(() => look(i + 1), Math.max(0, SHOP_FIT_AT[i + 1] - (Date.now() - shopFit.from))).unref?.(); return; }
    shopFitDone(got);
  };
  setTimeout(() => look(0), SHOP_FIT_AT[0]).unref?.();
  setTimeout(() => { if (gen === shopFit.gen) syncPetShop(); }, SHOP_FIT_WAIT_MS + 50).unref?.();
}
function shopFitDone(got) {
  shopFit.busy = false;
  const a = got[0], b = got[got.length - 1];
  const had = shopFit.by.get(b.key);
  const same = (p, q) => !!p && !!q && Math.abs(p.s - q.s) <= SHOP_FIT_SAME;
  let f = null;
  if (a.key === b.key && same(a.f, b.f)) f = b.f;
  else if (had && (same(a.f, had) || same(b.f, had))) f = had;
  if (f) {
    const was = shopFit.last;
    const now = { s: f.s, c: f.c };
    shopFit.by.set(b.key, now);
    shopFit.failed.delete(b.key);
    shopFit.last = now;
    if (!was || Math.abs(was.s - now.s) > 0.005 || Math.abs(was.c - now.c) > 0.005) noteLog(`pet shop: drawn at ${Math.round(now.s * 100)} % of the size the labels were first made for`);
  } else {
    const real = got.find((g) => g.broke) || (!got.some((g) => g.gone) ? got.find((g) => !g.f && g.why) : null);
    if (real || !got.some((g) => g.gone)) {
      shopFit.failed.add((real || b).key);
      if (!shopFit.failSaid) {
        shopFit.failSaid = true;
        noteLog(`pet shop: its size on screen not measured (${real?.why || 'the two looks differ'}): ${shopFit.last ? 'the size measured before' : 'the size the labels were first made for'}`);
      }
    }
  }
  syncPetShop();
}
const shopLive = () => !!shop.d?.open && shop.d.seq !== shop.gone;
const shopBuying = () => shopLive() && shop.buy === shop.d.seq;
const shopViewing = () => shopLive() && shop.view?.seq === shop.d.seq;
const shopHidden = () => shopBuying() || shopViewing();
function shopWatched() { return !shop.away && (shop.shown || shop.waiting || shopHidden()); }
function shopLabels(note = {}) {
  note.why = '';
  if (!shopLive()) return [];
  if (lastPets?.here !== true) { note.why = 'which character you play isn’t known yet: the game says it as you log in or enter a dungeon'; return []; }
  const have = new Map((lastPets?.pets || []).map(([id, l, n]) => [id, [l, n]]));
  if (!have.size && lastPets?.fresh !== true) { note.why = 'your pets not read yet: the game sends them as you log in or enter a dungeon'; return []; }
  const cards = shop.d.cards || [];
  if (cards.length !== PetShopLayout.CARDS) {
    if (!shop.oddSaid) { shop.oddSaid = true; noteLog(`pet shop: a list of ${cards.length} cards, not 10: no labels`); }
    note.why = `a list of ${cards.length} cards`;
    return [];
  }
  const out = [];
  for (const c of cards) {
    if (c.pet === 0 && Number.isInteger(c.item) && !shop.unknown.has(c.item) && shop.unknown.size < 50) {
      shop.unknown.add(c.item);
      noteLog(`pet shop: a pet card the meter doesn't know (item ${c.item})`);
    }
    if (!(c.pet > 0) || !petById.has(c.pet) || !(c.slot >= 1 && c.slot <= PetShopLayout.CARDS)) continue;
    out.push({ slot: c.slot, pet: c.pet, genus: petById.get(c.pet).genus || null, ...PetShopLayout.label(have.get(c.pet), PET_LEVELS) });
  }
  return out;
}
function shopClose(why) {
  if (!shopLive()) return;
  shop.gone = shop.d.seq;
  shop.why = why;
  syncPetShop();
}
function onPetShop(d) {
  const was = shopLive();
  const prev = shop.d;
  shop.d = d && typeof d === 'object' && Array.isArray(d.cards) ? d : null;
  if (!shop.d || (prev && shop.d.seq < prev.seq)) { shop.gone = 0; shop.buy = 0; shop.view = null; shop.said = 0; }
  if (shop.d?.open && shop.d.seq !== prev?.seq && !was) {
    shop.end.start(Date.now());
    if (settings.get().pets?.shop !== false) shopFitStart();
  }
  if (!shop.d?.open && prev?.open && was) shop.why = shop.d?.why === 'skill' && Number.isInteger(shop.d.whyId) ? `skill ${shop.d.whyId}` : shop.d?.why || 'engine';
  syncPetShop();
}
function syncPetShop() {
  const on = settings.get().pets?.shop !== false;
  const why = shopLive() ? ShopEnd.away({ hud: hud.on, inFront: vis.gameInFront(), minimized: gameMinimized(), closed: vis.gameRunning === false }) : '';
  if (why === 'game closed') { shop.gone = shop.d.seq; shop.why = why; }
  const wasAway = shop.away;
  shop.away = on && why !== 'game closed' ? why : '';
  if (shop.away && !wasAway) shop.end.start(shop.end.openAt);
  if (!on) { shop.buy = 0; shop.view = null; if (shopLive()) shop.gone = shop.d.seq; }
  const none = {};
  const labels = on && !quitting && !shopHidden() && !shop.away ? shopLabels(none) : [];
  const at = labels.length ? shopBounds() : null;
  const w0 = shop.win && !shop.win.isDestroyed() ? shop.win : null;
  const held = !!(labels.length && at && !shopFitNow(at) && !shopFit.failed.has(shopFitKey(at)) && shopFit.busy && Date.now() - shopFit.from < SHOP_FIT_WAIT_MS && !(w0 && w0.isVisible()));
  shop.waiting = held;
  if (on && !quitting && shopLive() && !shopHidden() && !shop.away && (!labels.length || !at) && shop.said !== shop.d.seq) {
    shop.said = shop.d.seq;
    noteLog(`pet shop: open, no labels (${!labels.length ? none.why || 'no pet card the meter knows on this tab' : 'no game window'})`);
  }
  if (labels.length && at) {
    const w = ensureShopWin();
    if (w && shop.loaded) {
      const b = w.getBounds();
      if (b.x !== at.x || b.y !== at.y || b.width !== at.width || b.height !== at.height) w.setBounds(at);
      const fit = shopFitNow(at);
      const msg = fit ? { labels, w: at.width, h: at.height, fit } : { labels, w: at.width, h: at.height };
      const key = JSON.stringify(msg);
      if (!held && key !== shop.sent) { shop.sent = key; w.webContents.send('petshop', msg); streamSend('petshop', msg); }
      if (!held && !w.isVisible()) {
        w.showInactive();
        w.setAlwaysOnTop(true, 'screen-saver');
        w.moveTop();
        noteLog(`pet shop: labels on ${labels.length} pet card${labels.length === 1 ? '' : 's'} (tab ${shop.d.cat}${lastPets?.lastPlayed ? `; ${lastPets.char} on ${lastPets.server}, played last: the game hasn’t said yet` : ''})`);
      }
      shop.shown = !held;
    }
  } else {
    if (w0 && w0.isVisible()) {
      w0.hide();
      shop.hiddenAt = Date.now();
      noteLog(`pet shop: labels ${shop.away ? `hidden (${shop.away})` : shopViewing() ? 'hidden (preview open)' : shopBuying() ? 'hidden (buy window open)' : `gone (${!on ? 'turned off' : !shopLive() ? shop.why || 'closed' : !labels.length ? none.why || 'no pet card' : 'no game window'})`}`);
    }
    shop.shown = false;
    if (w0 && !w0.isVisible() && Date.now() - shop.hiddenAt > SHOP_AWAY_MS) { w0.destroy(); shop.win = null; shop.loaded = false; shop.sent = ''; }
  }
  syncShopWatch();
}
function ensureShopWin() {
  if (shop.win && !shop.win.isDestroyed()) return shop.win;
  if (quitting) return null;
  shop.loaded = false;
  shop.sent = '';
  const w = shop.win = overlayWindow(shopBounds() || { x: 0, y: 0, width: 800, height: 450 }, 'DaevaMeter — Pet shop labels');
  w.setIgnoreMouseEvents(true);
  w.dmNoMouse = true;
  w.loadFile(path.join(RENDERER, 'petshop.html'));
  w.on('closed', () => { if (shop.win === w) { shop.win = null; shop.loaded = false; shop.shown = false; shop.sent = ''; syncShopWatch(); } });
  w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy(); });
  return w;
}
handle('petshop-ready', (event) => {
  if (!shop.win || shop.win.isDestroyed() || event.sender !== shop.win.webContents) return null;
  shop.loaded = true;
  shop.sent = '';
  syncPetShop();
  return true;
});
let shopWatching = false;
function syncShopWatch() {
  const up = shopWatched();
  if (shopWatching === up) return;
  shopWatching = up;
  if (!shopWatching) { clearTimeout(shop.timer); shop.timer = null; shop.end.pause(); }
  syncCursorWatch();
  syncClickWatch();
}
function onShopCursor(c) {
  if (!shopWatching || !c) return;
  if (shopViewing()) { shop.end.pause(); return; }
  const why = shop.end.cursor(c, Date.now());
  if (why) shopClose(why);
  else shopRecheckLater();
}
function shopRecheckLater() {
  const wait = shop.end.due(Date.now());
  if (!wait || shop.timer) return;
  shop.timer = setTimeout(() => {
    shop.timer = null;
    if (!shopWatching || shopViewing()) return;
    const why = shop.end.check(Date.now());
    if (why) shopClose(why);
    else shopRecheckLater();
  }, wait + 10);
  shop.timer.unref?.();
}
function onShopPress(menuUp = false) {
  if (!shopWatching) return;
  shop.buyPress = null;
  const now = Date.now();
  if (ownTake(ownPresses, now)) return;
  const p = cursorPoint();
  if (cursorOverOwn(p) || (menuUp && popOpen)) { ownPut(ownHelpers, now); return; }
  if (menuUp) { if (shopBuying()) shop.buyPress = { end: '', buy: shop.buy }; return; }
  const b = shopBounds() || (shop.win && !shop.win.isDestroyed() ? shop.win.getBounds() : null);
  if (!b) return;
  const x = p.x - b.x, y = p.y - b.y;
  const fit = shopFitNow(b);
  if (shopViewing()) { if (PetShopLayout.onPreviewBack(x, y, b.width, b.height, fit)) shopViewEnd(); return; }
  if (shopBuying()) {
    const end = PetShopLayout.onBuyEnd(x, y, b.width, b.height, fit);
    shop.buyPress = { end, buy: shop.buy };
    if (!end && shop.buyPet && PetShopLayout.onBuyView(x, y, b.width, b.height, fit)) shopViewStart('buy');
    return;
  }
  if (PetShopLayout.onExit(x, y, b.width, b.height, fit)) { shopClose('Exit or ×'); return; }
  const slot = PetShopLayout.onCard(x, y, b.width, b.height, fit);
  if (!slot) return;
  const card = (shop.d.cards || []).find((c) => c.slot === slot);
  const pet = card != null && card.pet != null;
  if (pet && PetShopLayout.onCardView(x, y, b.width, b.height, fit) === slot) shopViewStart('cards');
  else if (card?.bought) noteLog('pet shop: a press on a card you bought: labels kept');
  else shopBuyStart(pet);
}
function onShopRelease() {
  const pr = shop.buyPress;
  shop.buyPress = null;
  if (!pr || !shopWatching || !shopBuying() || shop.buy !== pr.buy) return;
  const b = shopBounds() || (shop.win && !shop.win.isDestroyed() ? shop.win.getBounds() : null);
  if (!b) return;
  const p = cursorPoint();
  const end = PetShopLayout.onBuyEnd(p.x - b.x, p.y - b.y, b.width, b.height, shopFitNow(b));
  if (end && end === pr.end) { shopBuyEnd(); return; }
  if (pr.end) noteLog('pet shop: let go away from the button: buy window kept');
  if (!shopViewing()) shopBuyCheck();
}
const SHOP_BUY_FIRST_MS = 800;
const SHOP_BUY_LOOKS = 5;
let shopBuyChecks = 0;
function shopBuyCheck() {
  if (!shopCanLook()) return;
  const n = ++shopBuyChecks;
  const buy = shop.buy;
  const alive = () => n === shopBuyChecks && shop.buy === buy && shopBuying() && !shopViewing();
  const again = () => { setTimeout(look, SHOP_VIEW_EVERY_MS).unref?.(); };
  let left = SHOP_BUY_LOOKS;
  let prev = null;
  async function look() {
    if (!alive()) return;
    const at = shopBounds();
    if (!at || shop.away) { prev = null; again(); return; }
    const seen = await shopSeen(at);
    if (!alive()) return;
    if (shopSeenTwice(prev, seen)) { shopBuyEnd('no buy window on screen, the cards still there'); return; }
    prev = seen;
    if (--left > 0) again();
  }
  setTimeout(look, SHOP_BUY_FIRST_MS).unref?.();
}
async function shopSeen(at) {
  let f = null;
  try { f = await shopLook(at); } catch { f = null; }
  const want = shopFitNow(at);
  return f && (!want || Math.abs(f.s - want.s) <= SHOP_FIT_SAME) ? { f, key: shopFitKey(at) } : null;
}
const shopSeenTwice = (a, b) => !!a && !!b && a.key === b.key && Math.abs(a.f.s - b.f.s) <= SHOP_FIT_SAME;
function shopBuyStart(pet = false) {
  if (!shopLive() || shopBuying()) return;
  shop.buy = shop.d.seq;
  shop.buyPet = !!pet;
  syncPetShop();
}
function shopViewStart(back) {
  if (!shopLive() || shopViewing()) return;
  shop.view = { seq: shop.d.seq, back };
  clearTimeout(shop.timer); shop.timer = null; shop.end.pause();
  if (back === 'buy') noteLog('pet shop: preview open (from the buy window)');
  syncPetShop();
  shopViewCheck();
}
const SHOP_VIEW_FIRST_MS = 1000;
const SHOP_VIEW_EVERY_MS = 1500;
const SHOP_VIEW_SLOW_AFTER_MS = 9000;
const SHOP_VIEW_SLOW_MS = 5000;
const SHOP_VIEW_FOR_MS = 60000;
function shopViewCheck() {
  if (!shopCanLook()) return;
  const v = shop.view;
  let last = Date.now();
  let spent = 0;
  let prev = null;
  const next = (rest = false) => {
    const now = Date.now();
    if (!rest) spent += now - last;
    last = now;
    if (spent < SHOP_VIEW_FOR_MS) setTimeout(look, rest || spent < SHOP_VIEW_SLOW_AFTER_MS ? SHOP_VIEW_EVERY_MS : SHOP_VIEW_SLOW_MS).unref?.();
  };
  const look = async () => {
    if (shop.view !== v || !shopViewing()) return;
    const at = shopBounds();
    if (!at || shop.away) { prev = null; next(true); return; }
    const seen = await shopSeen(at);
    if (shop.view !== v || !shopViewing()) return;
    if (shopSeenTwice(prev, seen)) {
      if (v.back === 'buy' && shopBuying()) shop.buy = 0;
      if (!shopFitNow(at) && !shopFit.busy) shopFitStart();
      shopViewEnd(v.back === 'buy' ? 'no preview and no buy window on screen, the cards still there' : 'no preview on screen, the cards still there');
      return;
    }
    prev = seen;
    next();
  };
  setTimeout(look, SHOP_VIEW_FIRST_MS).unref?.();
}
function shopViewEnd(why = '') {
  if (!shopViewing()) return;
  const back = shop.view.back;
  shop.view = null;
  noteLog(why ? `pet shop: ${why}: labels back` : `pet shop: preview closed (back to ${back === 'buy' ? 'the buy window' : 'the cards'})`);
  syncPetShop();
}
const ESC_TWICE_MS = 30;
function onShopEsc() {
  if (!shopWatching) return;
  if (shopViewing()) { shopViewEnd(); shop.escQuiet = Date.now() + ESC_TWICE_MS; }
  else if (shopBuying()) { shopBuyEnd(); shop.escQuiet = Date.now() + ESC_TWICE_MS; }
  else if (!(Date.now() < (shop.escQuiet || 0))) shopClose('Esc');
}
function shopBuyEnd(why = '') {
  if (!shopBuying()) return;
  shop.buy = 0;
  noteLog(why ? `pet shop: ${why}: labels back` : 'pet shop: buy window closed');
  syncPetShop();
}
const OWN_PRESS_MS = 300;
const ownPresses = [];
const ownHelpers = [];
function ownTake(q, now) {
  while (q.length && now - q[0] >= OWN_PRESS_MS) q.shift();
  return q.length > 0 && (q.shift(), true);
}
function ownPut(q, now) {
  q.push(now);
  if (q.length > 8) q.shift();
}
app.on('web-contents-created', (_e, wc) => wc.on('input-event', (_ev, ie) => {
  if (ie.type !== 'mouseDown' || ie.button !== 'left' || !shopWatching) return;
  const now = Date.now();
  if (!ownTake(ownHelpers, now)) ownPut(ownPresses, now);
}));
function shopLandBack(froms) {
  if (!shopWatching) return;
  const why = shop.end.landBack(froms, Date.now());
  if (why) shopClose(why);
}
ringEyes.onBack = shopLandBack;
setInterval(() => { if (shop.win && !shop.shown) syncPetShop(); }, 30000).unref?.();

let charsWin = null;
let charsLoaded = false;
let charsFit = null;
let charsRegions = [];
let charsIgnored = null;
let charsPressAt = 0;
let charsDragFrom = null;
let charsMovingAt = 0;
let charsPeek = undefined;
let charsFightAt = 0;
let charsBackTimer = null;
const CHARS_BACK_MS = 3000;
const charsCfg = () => settings.get().chars || {};
const charsScale = () => Math.max(0.6, Math.min(1.6, Number(charsCfg().scale) || 1));
function charsRoom() {
  const at = charsCfg().at;
  return (at ? screen.getDisplayNearestPoint({ x: at.x, y: at.y }) : gameDisplay()).workArea;
}
let charsRoomSaid = '';
function charsTellRoom() {
  if (!charsWin || charsWin.isDestroyed() || !charsLoaded) return;
  const wa = charsRoom();
  const r = { width: Math.round(wa.width), height: Math.round(wa.height) };
  if (`${r.width}x${r.height}` === charsRoomSaid) return;
  charsRoomSaid = `${r.width}x${r.height}`;
  charsWin.webContents.send('chars-room', r);
  charsRoomLast = r;
  streamSend('chars-room', r);
  if (streamOverlay?.running) streamOverlay.push('chars-room', r);
}
function charsBounds() {
  const k = charsScale();
  const wa = charsRoom();
  const width = Math.round(Math.max(120, Math.min(wa.width, charsFit?.width || 280 * k)));
  const height = Math.round(Math.max(30, Math.min(wa.height, charsFit?.height || 64 * k)));
  const at = charsCfg().at;
  const x = at ? at.x : wa.x + 40, y = at ? at.y : wa.y + Math.round(wa.height * 0.04);
  return { x: Math.max(wa.x, Math.min(x, wa.x + wa.width - width)), y: Math.max(wa.y, Math.min(y, wa.y + wa.height - height)), width, height };
}
function charsPlace() {
  if (!charsWin || charsWin.isDestroyed() || charsDragFrom) return;
  const b = charsBounds(), now = charsWin.getBounds();
  if (b.x !== now.x || b.y !== now.y || b.width !== now.width || b.height !== now.height) charsWin.setBounds(b);
  charsTellRoom();
}
let charsSizeWaiting = false;
let charsSizeTimer = null;
function charsSizeLater() {
  charsSizeWaiting = true;
  if (charsSizeTimer) return;
  charsSizeTimer = setTimeout(() => {
    charsSizeTimer = null;
    if (!charsSizeWaiting) return;
    if (Date.now() - charsMovingAt <= 400) { charsSizeLater(); return; }
    charsSizeWaiting = false;
    charsPlace();
  }, 450);
}
function createChars() {
  if (quitting) return;
  charsLoaded = false;
  charsRegions = [];
  const w = charsWin = overlayWindow(charsBounds(), 'DaevaMeter — Characters');
  charsIgnored = null;
  w.loadFile(path.join(RENDERER, 'characters.html'));
  w.on('will-move', () => { charsMovingAt = Date.now(); });
  w.on('moved', () => {
    if (charsWin !== w || hud.on || charsDragFrom) return;
    if (Date.now() - charsMovingAt <= 3000) {
      const b = w.getBounds(), want = charsBounds();
      if (b.x !== want.x || b.y !== want.y) updateSettings({ chars: { at: { x: b.x, y: b.y } } });
    }
    if (charsSizeWaiting) { charsSizeWaiting = false; charsPlace(); }
  });
  w.on('closed', () => { if (charsWin === w) { charsWin = null; charsLoaded = false; charsIgnored = null; charsRegions = []; charsPressAt = 0; } });
  w.webContents.on('did-finish-load', () => { charsLoaded = true; charsIgnored = null; charsRoomSaid = ''; w.webContents.send('hud-mode', { on: hud.on }); charsTellRoom(); syncChars(); });
  w.webContents.on('render-process-gone', () => { charsPressAt = 0; const n = pageCrashes(); if (!w.isDestroyed()) setTimeout(() => { if (!w.isDestroyed()) w.webContents.reload(); }, pageBackAfter(n)); });
}
function charsInFight() {
  const now = Date.now();
  if (lastSnapshot?.fighting === true) { charsFightAt = now; return true; }
  const left = CHARS_BACK_MS - (now - charsFightAt);
  if (left <= 0) return false;
  if (!charsBackTimer) charsBackTimer = setTimeout(() => { charsBackTimer = null; syncChars(); }, left + 50);
  return true;
}
function charsWanted() {
  const c = charsCfg();
  if (c.on !== true) return false;
  if (hud.on) return true;
  if (charsPeek !== undefined && vis.lastApp !== charsPeek) charsPeek = undefined;
  if (vis.waitingForGame || vis.menuHides(visibilityOptions())) return false;
  if (c.hideInCombat === true && charsInFight()) return false;
  if (overGame()) return true;
  return charsPeek !== undefined;
}
function syncChars() {
  if (charsCfg().on !== true) {
    if (charsWin && !charsWin.isDestroyed()) charsWin.destroy();
    charsWin = null;
    charsPeek = undefined;
    charsPressAt = 0;
    return;
  }
  if (!charsWin) createChars();
  if (!charsWin || !charsLoaded) return;
  const want = charsWanted();
  if (want && !charsWin.isVisible()) { charsPlace(); charsWin.showInactive(); charsWin.setAlwaysOnTop(true, 'screen-saver'); charsWin.moveTop(); }
  else if (!want && charsWin.isVisible()) { charsWin.hide(); charsPressAt = 0; }
}
function applyCharsClickThrough() {
  if (!charsWin || charsWin.isDestroyed() || !charsWin.isVisible()) return;
  const pressed = charsPressAt > 0 && Date.now() - charsPressAt < 30000;
  const point = cursorPoint();
  const on = !pressed && ((!hud.on && parkedAt(point)) || shouldIgnore({ enabled: charsCfg().clickThrough === true && !hud.on, popupOpen: false, pressed, point, bounds: charsWin.getBounds(), regions: charsRegions }));
  if (charsIgnored !== on) { charsWin.setIgnoreMouseEvents(on, { forward: true }); charsIgnored = on; }
}
function toggleChars() {
  const c = charsCfg();
  if (c.on === true && charsWin && !charsWin.isDestroyed() && charsWin.isVisible()) { updateSettings({ chars: { on: false } }); return; }
  charsPeek = vis.lastApp ?? null;
  if (c.on !== true) updateSettings({ chars: { on: true } });
  else syncChars();
}
const fromChars = (event) => !!charsWin && !charsWin.isDestroyed() && event.sender === charsWin.webContents;
handle('chars-size', (event, size) => {
  if (!fromChars(event) || !size || typeof size !== 'object' || ![size.width, size.height].every(Number.isFinite)) return false;
  const next = { width: Math.round(Math.max(0, Math.min(16000, size.width))), height: Math.round(Math.max(0, Math.min(16000, size.height))) };
  if (charsFit && charsFit.width === next.width && charsFit.height === next.height && !charsSizeWaiting) return true;
  charsFit = next;
  if (Date.now() - charsMovingAt > 400) { charsSizeWaiting = false; charsPlace(); } else charsSizeLater();
  if (hud.on) hudSend();
  return true;
});
handle('chars-regions', (event, value) => { if (fromChars(event)) { charsRegions = rectangles(value); applyCharsClickThrough(); } return true; });
handle('chars-press', (event, down) => { if (fromChars(event)) { charsPressAt = down === true ? Date.now() : 0; applyCharsClickThrough(); } return true; });
handle('toggle-chars', () => { toggleChars(); return true; });
hudMore.chars = {
  target(whole) {
    const w = charsWin;
    if (!w || w.isDestroyed() || charsCfg().on !== true || !w.isVisible()) return null;
    const keepAt = () => { const b = w.getBounds(); updateSettings({ chars: { at: { x: b.x, y: b.y } } }); };
    return {
      w, box: () => whole(w), size: 'scale', scale: charsScale,
      hold: (on, g) => { charsDragFrom = on && !g.sizing ? g.from : null; },
      put: (g, b) => {
        if (g.sizing) {
          const k = sizeStep(g.scale * (b.width / Math.max(1, g.box.width)));
          if (k === charsScale() || Date.now() - hud.scaledAt < 40) return;
          hud.scaledAt = Date.now();
          if (!charsCfg().at) keepAt();
          updateSettings({ chars: { scale: k } });
          return;
        }
        w.setBounds({ ...g.from, x: b.x, y: b.y });
      },
      save: (g) => { if (!g.sizing) keepAt(); },
    };
  },
  tell(m) { if (charsWin && !charsWin.isDestroyed()) charsWin.webContents.send('hud-mode', m); },
  pick() { if (charsCfg().on !== true) updateSettings({ chars: { on: true } }); },
  stop() { charsDragFrom = null; charsPlace(); },
  reset() { updateSettings({ chars: { at: null, scale: 1 } }); },
};

let abyssWin = null;
let abyssLoaded = false;
let abyssFit = null;
let abyssRegions = [];
let abyssIgnored = null;
let abyssPressAt = 0;
let abyssDragFrom = null;
let abyssMovingAt = 0;
let lastAbyss = { known: false, inAbyss: false, name: null };
const abyssPages = new Set();
const abyssCfg = () => settings.get().abyss || {};
const abyssScale = () => Math.max(0.6, Math.min(1.6, Number(abyssCfg().scale) || 1));
function onAbyss(d) {
  if (!d || typeof d !== 'object') return;
  lastAbyss = d;
  for (const wc of abyssPages) {
    if (wc.isDestroyed()) { abyssPages.delete(wc); continue; }
    wc.send('abyss', d);
  }
  streamSend('abyss', d);
  if (streamOverlay?.running) streamOverlay.push('abyss', d);
  syncAbyss();
}
function abyssBounds() {
  const k = abyssScale();
  const at = abyssCfg().at;
  const wa = (at ? screen.getDisplayNearestPoint({ x: at.x, y: at.y }) : gameDisplay()).workArea;
  const width = Math.round(Math.max(120, Math.min(wa.width, abyssFit?.width || 220 * k)));
  const height = Math.round(Math.max(30, Math.min(wa.height, abyssFit?.height || 150 * k)));
  const x = at ? at.x : wa.x + 40, y = at ? at.y : wa.y + Math.round(wa.height * 0.04) + Math.round(110 * k);
  return { x: Math.max(wa.x, Math.min(x, wa.x + wa.width - width)), y: Math.max(wa.y, Math.min(y, wa.y + wa.height - height)), width, height };
}
function abyssPlace() {
  if (!abyssWin || abyssWin.isDestroyed() || abyssDragFrom) return;
  const b = abyssBounds(), now = abyssWin.getBounds();
  if (b.x !== now.x || b.y !== now.y || b.width !== now.width || b.height !== now.height) abyssWin.setBounds(b);
}
let abyssPlaceTimer = null;
function abyssPlaceSoon() {
  clearTimeout(abyssPlaceTimer);
  const wait = 400 - (Date.now() - abyssMovingAt);
  if (wait < 0) { abyssPlace(); return; }
  abyssPlaceTimer = setTimeout(abyssPlaceSoon, wait + 50);
  abyssPlaceTimer.unref?.();
}
function createAbyss() {
  if (quitting) return;
  abyssLoaded = false;
  abyssRegions = [];
  const w = abyssWin = overlayWindow(abyssBounds(), 'DaevaMeter — Abyss stats');
  abyssIgnored = null;
  w.loadFile(path.join(RENDERER, 'abyss.html'));
  w.on('will-move', () => { abyssMovingAt = Date.now(); });
  w.on('moved', () => {
    if (abyssWin !== w || hud.on || abyssDragFrom) return;
    if (Date.now() - abyssMovingAt <= 3000) {
      const b = w.getBounds(), want = abyssBounds();
      if (b.x !== want.x || b.y !== want.y) updateSettings({ abyss: { at: { x: b.x, y: b.y } } });
    }
  });
  w.on('closed', () => { if (abyssWin === w) { abyssWin = null; abyssLoaded = false; abyssIgnored = null; abyssRegions = []; abyssPressAt = 0; } });
  w.webContents.on('did-finish-load', () => { abyssLoaded = true; abyssIgnored = null; w.webContents.send('hud-mode', { on: hud.on }); syncAbyss(); });
  w.webContents.on('render-process-gone', () => { abyssPressAt = 0; const n = pageCrashes(); if (!w.isDestroyed()) setTimeout(() => { if (!w.isDestroyed()) w.webContents.reload(); }, pageBackAfter(n)); });
}
function abyssWanted() {
  if (abyssCfg().on !== true) return false;
  if (hud.on) return true;
  if (vis.waitingForGame || vis.menuHides(visibilityOptions())) return false;
  return lastAbyss.inAbyss === true && overGame();
}
function syncAbyss() {
  if (abyssCfg().on !== true) {
    if (abyssWin && !abyssWin.isDestroyed()) abyssWin.destroy();
    abyssWin = null;
    abyssPressAt = 0;
    return;
  }
  if (!abyssWin) createAbyss();
  if (!abyssWin || !abyssLoaded) return;
  const want = abyssWanted();
  if (want && !abyssWin.isVisible()) { abyssPlace(); abyssWin.showInactive(); abyssWin.setAlwaysOnTop(true, 'screen-saver'); abyssWin.moveTop(); }
  else if (!want && abyssWin.isVisible()) { abyssWin.hide(); abyssPressAt = 0; }
}
function applyAbyssClickThrough() {
  if (!abyssWin || abyssWin.isDestroyed() || !abyssWin.isVisible()) return;
  const pressed = abyssPressAt > 0 && Date.now() - abyssPressAt < 30000;
  const point = cursorPoint();
  const on = !pressed && ((!hud.on && parkedAt(point)) || shouldIgnore({ enabled: abyssCfg().clickThrough === true && !hud.on, popupOpen: false, pressed, point, bounds: abyssWin.getBounds(), regions: abyssRegions }));
  if (abyssIgnored !== on) { abyssWin.setIgnoreMouseEvents(on, { forward: true }); abyssIgnored = on; }
}
function toggleAbyss() { updateSettings({ abyss: { on: abyssCfg().on !== true } }); }
const fromAbyss = (event) => !!abyssWin && !abyssWin.isDestroyed() && event.sender === abyssWin.webContents;
handle('abyss-get', (event) => {
  const wc = event.sender;
  if (!abyssPages.has(wc)) { abyssPages.add(wc); wc.once('destroyed', () => abyssPages.delete(wc)); }
  return lastAbyss;
});
handle('abyss-size', (event, size) => {
  if (!fromAbyss(event) || !size || typeof size !== 'object' || ![size.width, size.height].every(Number.isFinite)) return false;
  const next = { width: Math.round(Math.max(0, Math.min(4000, size.width))), height: Math.round(Math.max(0, Math.min(4000, size.height))) };
  if (abyssFit && abyssFit.width === next.width && abyssFit.height === next.height) return true;
  abyssFit = next;
  abyssPlaceSoon();
  if (hud.on) hudSend();
  return true;
});
handle('abyss-regions', (event, value) => { if (fromAbyss(event)) { abyssRegions = rectangles(value); applyAbyssClickThrough(); } return true; });
handle('abyss-press', (event, down) => { if (fromAbyss(event)) { abyssPressAt = down === true ? Date.now() : 0; applyAbyssClickThrough(); } return true; });
handle('toggle-abyss', () => { toggleAbyss(); return true; });
hudMore.abyss = {
  target(whole) {
    const w = abyssWin;
    if (!w || w.isDestroyed() || abyssCfg().on !== true || !w.isVisible()) return null;
    const keepAt = () => { const b = w.getBounds(); updateSettings({ abyss: { at: { x: b.x, y: b.y } } }); };
    return {
      w, box: () => whole(w), size: 'scale', scale: abyssScale,
      hold: (on, g) => { abyssDragFrom = on && !g.sizing ? g.from : null; },
      put: (g, b) => {
        if (g.sizing) {
          const k = sizeStep(g.scale * (b.width / Math.max(1, g.box.width)));
          if (k === abyssScale() || Date.now() - hud.scaledAt < 40) return;
          hud.scaledAt = Date.now();
          if (!abyssCfg().at) keepAt();
          updateSettings({ abyss: { scale: k } });
          return;
        }
        w.setBounds({ ...g.from, x: b.x, y: b.y });
      },
      save: (g) => { if (!g.sizing) keepAt(); },
    };
  },
  tell(m) { if (abyssWin && !abyssWin.isDestroyed()) abyssWin.webContents.send('hud-mode', m); },
  pick() { if (abyssCfg().on !== true) updateSettings({ abyss: { on: true } }); },
  stop() { abyssDragFrom = null; abyssPlace(); },
  reset() { updateSettings({ abyss: { at: null, scale: 1 } }); },
};

hudMore.alerts = {
  target(whole) {
    const w = AW.win;
    if (!w || w.isDestroyed() || !AW.on() || !w.isVisible()) return null;
    return {
      w, box: () => whole(w), size: 'scale', scale: AW.scale,
      hold: (on, g) => { AW.dragFrom = on && !g.sizing ? g.from : null; },
      put: (g, b) => {
        if (g.sizing) {
          const k = sizeStep(g.scale * (b.width / Math.max(1, g.box.width)));
          if (k === AW.scale() || Date.now() - hud.scaledAt < 40) return;
          hud.scaledAt = Date.now();
          if (!AW.cfg().at) AW.save();
          updateSettings({ alerts: { scale: k } });
          return;
        }
        w.setBounds({ ...g.from, x: b.x, y: b.y });
      },
      save: (g) => { if (!g.sizing) AW.save(); },
    };
  },
  tell(m) { if (AW.win && !AW.win.isDestroyed()) AW.win.webContents.send('hud-mode', m); AW.sync(); AW.tell(); },
  pick() { if (!AW.on()) updateSettings({ alerts: { on: true } }); },
  stop() { AW.dragFrom = null; AW.place(); AW.sync(); },
  reset() { updateSettings({ alerts: { at: null, scale: 1 } }); },
};

let armory = null;
const asianService = () => asianOf(settings.get().events?.region);
handle('player-info', (_e, q) => {
  const server = Number.isInteger(q?.server) && q.server ? serverInfo(q.server, eventsHost.servers, { asian: asianService() }) : null;
  return { server };
});

handle('player-profile', async (_e, q) => {
  if (!FEATURES.ncProfile) return { error: 'NC’s character pages aren’t used in this version', code: 'off' };
  if (!armory) return { error: 'not ready yet', code: 'notready' };
  const key = Number(q?.key);
  const who = Number.isSafeInteger(key) ? await ask({ type: 'profileWho', encId: q?.encId ?? null, key }).catch(() => undefined) : null;
  if (who === undefined) return { error: 'the meter is busy: try again in a moment', code: 'busy' };
  if (!who) return { error: 'no name or server known for this player', code: 'noname' };
  try {
    return { profile: await armory.profile(who.name, who.server, { retry: q?.retry === true }), who };
  } catch (e) {
    return { error: e.message, code: e.code || 'error', who };
  }
});
handle('player-profile-items', async (_e, q) => {
  if (!FEATURES.ncProfile || !armory) return { items: {}, error: null };
  const name = typeof q?.name === 'string' ? q.name.slice(0, 40) : '';
  return armory.profileItems(name, Number(q?.server) || 0).catch((e) => ({ items: {}, error: e.message }));
});
handle('player-profile-item', async (_e, q) => {
  if (!FEATURES.ncProfile || !armory) return { error: 'not available', code: 'off' };
  const name = typeof q?.name === 'string' ? q.name.slice(0, 40) : '';
  try {
    return { item: await armory.profileItem(name, Number(q?.server) || 0, { slot: q?.slot, id: q?.id, enchant: q?.enchant }, { now: true, retry: q?.retry === true }) };
  } catch (e) {
    return { error: e.message, code: e.code || 'error' };
  }
});
handle('player-profile-board', async (_e, q) => {
  if (!FEATURES.ncProfile || !armory) return { error: 'not available', code: 'off' };
  const name = typeof q?.name === 'string' ? q.name.slice(0, 40) : '';
  try {
    return { board: await armory.profileBoard(name, Number(q?.server) || 0, Number(q?.id) || 0, { now: true, retry: q?.retry === true }) };
  } catch (e) {
    return { error: e.message, code: e.code || 'error' };
  }
});

let popOpen = false;
let popClosedAt = 0;
let popKind = null;
let backdrop = null;
let awayTimer = null;
let awaySince = 0;
const AWAY_CLOSE_MS = 4000;

function showBackdrop() {
  if (!overlay || overlay.isDestroyed() || !overlay.isVisible()) return;
  const area = screen.getDisplayMatching(overlay.getBounds()).bounds;
  if (!backdrop || backdrop.isDestroyed()) {
    backdrop = new BrowserWindow({
      ...area, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      type: 'toolbar', focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, title: 'DaevaMeter',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    backdrop.loadFile(path.join(RENDERER, 'backdrop.html'));
    backdrop.on('closed', () => { backdrop = null; });
    backdrop.webContents.on('render-process-gone', () => { const b = backdrop; backdrop = null; if (b && !b.isDestroyed()) b.destroy(); });
  }
  backdrop.setBounds(area);
  backdrop.setBounds(area);
  backdrop.setAlwaysOnTop(true, 'screen-saver');
  backdrop.showInactive();
  raiseAll();
}

function hideBackdrop() {
  if (backdrop && !backdrop.isDestroyed() && backdrop.isVisible()) backdrop.hide();
}

let preMenuBounds = null;
let popLiftPx = 0;
let popSession = 0;
function setPopOpen(open) {
  if (open !== popOpen) { clearTimeout(liftedCloseTimer); liftedCloseTimer = null; }
  if (open && !popOpen && overlay && !overlay.isDestroyed()) { preMenuBounds = meterBounds(); popLiftPx = 0; popSession++; }
  if (!open && preMenuBounds && overlay && !overlay.isDestroyed()) {
    const b = meterBounds();
    if (b.height !== preMenuBounds.height || popLiftPx) setMeterBounds({ x: b.x, y: b.y + popLiftPx, width: b.width, height: preMenuBounds.height });
  }
  if (!open) { preMenuBounds = null; popLiftPx = 0; }
  if (popOpen && !open) popClosedAt = Date.now();
  popOpen = open;
  menu.setPopOpen(open);
  syncClickWatch();
  clearInterval(awayTimer);
  awayTimer = null;
  if (open) {
    showBackdrop();
    awaySince = 0;
    awayTimer = setInterval(() => {
      if (!popOpen || !overlay || overlay.isDestroyed()) return;
      if (cursorOverOverlay()) { awaySince = 0; return; }
      if (!awaySince) awaySince = Date.now();
      else if (Date.now() - awaySince > AWAY_CLOSE_MS) closeOverlayPop();
    }, 250);
  } else {
    hideBackdrop();
  }
  applyClickThrough();
}

function closeOverlayPop() {
  if (!popOpen) return;
  const id = popSession;
  hideBackdrop();
  if (overlay && !overlay.isDestroyed() && overlay.isVisible() && !overlay.webContents.isCrashed()) {
    overlay.webContents.send('close-pop', id);
    clearTimeout(liftedCloseTimer);
    liftedCloseTimer = setTimeout(() => {
      liftedCloseTimer = null;
      if (popOpen && popSession === id) { popKind = null; setPopOpen(false); streamLayout(); streamOverlayLayer(); }
    }, 1500);
    return;
  }
  popKind = null;
  setPopOpen(false);
  streamLayout();
  streamOverlayLayer();
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('close-pop', id);
}
let liftedCloseTimer = null;

function cursorOverOverlay() {
  const p = screen.getCursorScreenPoint();
  const b = overlay.getBounds();
  return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
}

function onOutsideClick() {
  if (!popOpen || !overlay || overlay.isDestroyed()) return;
  const inside = cursorOverOverlay();
  if (process.env.DAEVAMETER_DEBUG) console.log(`[menu] press ${inside ? 'inside' : 'outside'} overlay`);
  if (!inside || !overlay.isVisible()) closeOverlayPop();
}

const vis = new Visibility({ ownPid: process.pid, waitingForGame });

function visibilityOptions() {
  const s = settings.get();
  return { onlyOverGame: s.onlyOverGame !== false, hideWhenGameClosed: !!s.hideWhenGameClosed, hideInGameMenus: s.hideInGameMenus === true, ownWindowFocused: !!BrowserWindow.getFocusedWindow() };
}

let menuLogged = 0;
function noteLog(msg) {
  worker?.postMessage({ type: 'note', msg });
  if (process.env.DAEVAMETER_DEBUG) console.log('[game-menu]', msg);
}
const soundsSaid = soundBudget({ say: (line) => noteLog(line) });
handle('sound-played', (event, info) => {
  if (!soundsSaid.take(info?.from === 'cast' || info?.from === 'alert' ? 'cast' : 'notice', Date.now())) return false;
  const w = BrowserWindow.fromWebContents(event.sender);
  const line = soundLine(info, { shown: w && !w.isDestroyed() ? w.isVisible() : undefined, front: vis.gameInFront() });
  if (line) noteLog(line);
  return !!line;
});
const SOUNDS_DIR = path.join(userDir, 'sounds');
const SOUND_MAX_BYTES = 5 * 1024 * 1024;
const soundGoneSaid = new Set();
function soundsPrune() {
  const used = new Set([...Object.values(settings.get().sounds || {}), ...Object.values(settings.beforeReset?.sounds || {})].map((x) => x?.file).filter(Boolean));
  let names = [];
  try { names = fs.readdirSync(SOUNDS_DIR); } catch { return; }
  for (const n of names) {
    if (used.has(n)) continue;
    if (soundFileName(n) || /^(?:cast|lowhp|mech|notice|track|system)-[0-9a-f]{12}\.[a-z0-9]{2,5}\.tmp$/.test(n)) { try { fs.unlinkSync(path.join(SOUNDS_DIR, n)); } catch {  } }
  }
}
setImmediate(soundsPrune);
handle('sound-pick', async (e, kind) => {
  if (!SOUND_KINDS.includes(kind)) return null;
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { properties: ['openFile'], filters: [{ name: 'Sounds', extensions: SOUND_EXTS }] });
  const src = !r.canceled && r.filePaths?.[0];
  if (!src) return null;
  const ext = path.extname(src).slice(1).toLowerCase();
  if (!SOUND_EXTS.includes(ext)) return { error: 'kind' };
  let bytes;
  try {
    const st = fs.statSync(src);
    if (!st.isFile() || !st.size) return { error: 'read' };
    if (st.size > SOUND_MAX_BYTES) return { error: 'big' };
    bytes = fs.readFileSync(src);
  } catch { return { error: 'read' }; }
  return { name: path.basename(src).slice(0, 160), bytes };
});
handle('sound-use', (_e, kind, pick) => {
  if (!SOUND_KINDS.includes(kind) || !pick || typeof pick.name !== 'string') return false;
  const bytes = pick.bytes instanceof Uint8Array ? Buffer.from(pick.bytes) : null;
  if (!bytes || bytes.length < 44 || bytes.length > 2 * 1024 * 1024 || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE') return false;
  const file = `${kind}-${require('node:crypto').createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.wav`;
  try {
    fs.mkdirSync(SOUNDS_DIR, { recursive: true });
    const to = path.join(SOUNDS_DIR, file);
    if (!fs.existsSync(to)) { fs.writeFileSync(`${to}.tmp`, bytes); fs.renameSync(`${to}.tmp`, to); }
  } catch { return false; }
  updateSettings({ sounds: { [kind]: { file, name: pick.name.slice(0, 160) } } });
  settings.save();
  soundGoneSaid.delete(file);
  soundsPrune();
  noteLog(`sound: ${kind} plays your own file (${pick.name.slice(0, 160)})`);
  return true;
});
handle('sound-clear', (_e, kind) => {
  if (!SOUND_KINDS.includes(kind)) return false;
  updateSettings({ sounds: { [kind]: null } });
  settings.save();
  soundsPrune();
  return true;
});
handle('sound-file', (_e, kind) => {
  const s = SOUND_KINDS.includes(kind) ? settings.get().sounds?.[kind] : null;
  if (!s?.file || !soundFileName(s.file, kind)) return null;
  try { return { file: s.file, bytes: fs.readFileSync(path.join(SOUNDS_DIR, s.file)) }; } catch {
    if (!soundGoneSaid.has(s.file)) { soundGoneSaid.add(s.file); noteLog(`sound: your ${kind} sound file is gone from the meter's sounds folder (${s.name}): the built-in sound plays`); }
    return null;
  }
});
const menu = new MenuDetector({
  enabled: settings.get().hideInGameMenus === true,
  mode: settings.get().controlMode,
  onMode: (mode) => {
    settings.set({ controlMode: mode });
    noteLog(mode === 'aion2' ? 'game menus: AION 2 control mode recognised (cursor hidden in play): the meter hides while a game menu is open'
      : mode === 'aion1' ? 'game menus: AION 1 style control mode recognised (cursor always shown): hiding during game menus stays off'
        : `game menus: control mode ${mode}`);
  },
  onChange: (open, reason) => {
    vis.setInGameMenu(open);
    syncVisibility();
    streamLayout();
    streamOverlayLayer();
    if (menuLogged < 400) { menuLogged++; noteLog(`game menu ${open ? 'open: meter hidden' : 'closed: meter shown'} (${reason})`); }
  },
});

let cursorWatchOn = null;
function cursorOverOwn(p = null) {
  if (!cursorWatchOn) return false;
  p = p || screen.getCursorScreenPoint();
  const takes = [[overlay, mouseIgnored], [tracker, trackerIgnored], [mapWin, mapIgnored], [castWin, castIgnored], [petWins.list.win, petWins.list.ignored],
    [charsWin, charsIgnored], [abyssWin, abyssIgnored], ...noticeWins().map((N) => [N.win, N.ignored]), ...castSlots.map((C) => [C.win, C.ignored])];
  return takes.some(([w, ignored]) => {
    if (ignored !== false || !w || w.isDestroyed() || !w.isVisible()) return false;
    const b = w.getBounds();
    return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
  });
}
function syncCursorWatch(force = false) {
  const inFront = vis.gameInFront() && !hud.on;
  menu.setGameInFront(inFront);
  const on = !!(worker && (settings.get().hideInGameMenus === true || shopWatched()) && inFront);
  if (!force && on === cursorWatchOn) return;
  cursorWatchOn = on;
  worker?.postMessage({ type: 'watchCursor', on });
  menu.resetCursor();
}

let gameElevation = null;
function noteGameElevation(f) {
  if (!f?.game || typeof f.elevated !== 'boolean') return;
  const changed = !gameElevation || gameElevation.pid !== f.pid || gameElevation.elevated !== f.elevated || gameElevation.self !== !!f.selfElevated;
  gameElevation = { pid: f.pid, elevated: f.elevated, self: !!f.selfElevated };
  const known = f.elevated ? 'yes' : 'no';
  if (settings.get().gameAdmin !== known) { settings.set({ gameAdmin: known }); broadcast('settings', settings.get()); }
  if (changed && f.elevated) noteLog(f.selfElevated ? 'game menus: the game runs as administrator, and so does the capture: held keys can be seen'
    : 'game menus: the game runs as administrator and the capture doesn’t (Windows’ prompt not answered?), so Windows hides held keys from the meter: hiding during game menus paused until the meter starts as administrator');
  menu.setKeysHidden(f.elevated && !f.selfElevated);
}
function adminNeeded() {
  return gameElevation ? gameElevation.elevated : settings.get().gameAdmin === 'yes';
}
function helperAdmin() {
  return !!(lastSnapshot?.capture?.admin || (gameElevation && gameElevation.self));
}

let selfUseAt = 0;
const fightingNow = (now = Date.now()) => now - selfDmg.at < 2500 && now - selfUseAt < 2500;
let selfDmg = { enc: null, dmg: 0, at: 0 };
function noteSelfDamage(snap) {
  if (!snap || snap.viewing) return;
  const me = (snap.rows || []).find((r) => r.isSelf);
  const enc = snap.enc?.id ?? null;
  const dmg = Number(me?.dmg) || 0;
  if (enc !== null && enc === selfDmg.enc && dmg > selfDmg.dmg) selfDmg.at = Date.now();
  selfDmg = { enc, dmg, at: selfDmg.at };
}
let selfAct = { enc: null, sum: 0, at: 0 };
function noteSelfAction(snap) {
  if (!snap || snap.viewing) return;
  const me = (snap.rows || []).find((r) => r.isSelf);
  const enc = snap.enc?.id ?? null;
  const sum = (Number(me?.dmg) || 0) + (Number(me?.heal) || 0);
  if (enc !== null && enc === selfAct.enc && sum > selfAct.sum) selfAct.at = Date.now();
  selfAct = { enc, sum, at: selfAct.at };
}

function syncVisibility() {
  if (!overlay || overlay.isDestroyed()) return;
  const allowed = hud.on || vis.want(visibilityOptions());
  const want = settings.get().showMeter !== false && allowed;
  if (process.env.DAEVAMETER_DEBUG && want !== overlay.isVisible()) console.log(`[visibility] ${want ? 'show' : 'hide'} focus=${JSON.stringify(vis.focus)} gamePid=${vis.gamePid} seen=${vis.gameSeenInFront} userHidden=${vis.userHidden} peek=${vis.peek} gameMenu=${vis.inGameMenu} menuOverride=${vis.menuOverride}`);
  if (want && !overlay.isVisible()) {
    applyClickThrough();
    overlay.showInactive(); overlayShownAt = Date.now(); overlay.setAlwaysOnTop(true, 'screen-saver'); overlay.moveTop();
    if (overlaySnapMissed && lastSnapshot) { overlaySnapMissed = false; overlayHistory = lastSnapshot.history; overlay.webContents.send('snapshot', lastSnapshot); }
  }
  else if (!want && overlay.isVisible()) { closeOverlayPop(); overlay.hide(); }
  syncTracker();
  syncCastBar();
  syncCube();
  syncTracked();
  if (FEATURES.tracking) {
    ringGone = ringAwayNow();
    ringOff = ringGone || !vis.focusAllows({ onlyOverGame: true, ownWindowFocused: !!BrowserWindow.getFocusedWindow() });
    const pause = !hud.on && (ringOff || !overGame());
    if (worker && (ringOffTold.w !== worker || ringOffTold.v !== pause)) { ringOffTold = { w: worker, v: pause }; worker.postMessage({ type: 'radarPause', on: pause }); }
  }
  syncRing();
  syncPetShop();
  syncPets();
  AW.sync();
  syncChars();
  syncAbyss();
  syncMap();
  syncNoticesShown();
}
function syncNoticesShown() {
  for (const N of [trackNotices, notices, sysNotices]) {
    const w = N.win;
    if (!w || w.isDestroyed() || N.moving || hud.on) continue;
    if (N === notices ? settings.get().events?.whenClosed === false && vis.gameRunning === false : gameClosedHides()) { if (w.isVisible() && !(N.testUntil > Date.now())) { w.hide(); N.hiddenAt = Date.now(); N.closedHid = true; } }
    else if (N.closedHid) { N.closedHid = false; if (!w.isVisible() && N.upNow().length) { w.showInactive(); w.setAlwaysOnTop(true, 'screen-saver'); w.moveTop(); } }
  }
}

function pageWindows() {
  return [];
}
function keepOnTop(w) {
  if (w.dmOnTop && w.isAlwaysOnTop()) return;
  w.setAlwaysOnTop(true, 'screen-saver');
  w.dmOnTop = true;
}
function raiseAll() {
  for (const w of [tracker, castWin, ...castSlots.map((c) => c.win), AW.win, ringWin, petWins.list.win, petWins.target.win, mapWin]) {
    if (w && !w.isDestroyed() && w.isVisible()) { keepOnTop(w); w.moveTop(); }
  }
  if (charsWin && !charsWin.isDestroyed() && charsWin.isVisible()) { keepOnTop(charsWin); charsWin.moveTop(); }
  if (abyssWin && !abyssWin.isDestroyed() && abyssWin.isVisible()) { keepOnTop(abyssWin); abyssWin.moveTop(); }
  if (shop.win && !shop.win.isDestroyed() && shop.win.isVisible()) { keepOnTop(shop.win); shop.win.moveTop(); }
  if (overlay && !overlay.isDestroyed() && overlay.isVisible()) {
    keepOnTop(overlay);
    overlay.moveTop();
  }
  for (const w of pageWindows()) {
    keepOnTop(w);
    w.moveTop();
  }
  if (castMoving && settingsWin && !settingsWin.isDestroyed() && settingsWin.isVisible()) settingsWin.moveTop();
  if (castMoving && castWin && !castWin.isDestroyed() && castWin.isVisible()) castWin.moveTop();
  if (hud.on) {
    for (const w of [notices.win, trackNotices.win, sysNotices.win, castWin, ...castSlots.map((c) => c.win), AW.win, ringWin, petWins.list.win, petWins.target.win, hud.win]) if (w && !w.isDestroyed() && w.isVisible()) { keepOnTop(w); w.moveTop(); }
  }
}

function onFocus(f) {
  const prev = vis.focus;
  const moved = !prev || prev.pid !== f?.pid || (prev.cls || '') !== (f?.cls || '');
  if (popOpen && f && moved && f.pid !== process.pid && !NEUTRAL_CLASSES.has(f.cls || '')) closeOverlayPop();
  vis.setFocus(f || {});
  noteGameFront();
  noteGameElevation(f);
  syncCursorWatch();
  syncVisibility();
  registerHotkeys(false);
  if (vis.gameInFront()) {
    raiseAll();
    setTimeout(raiseAll, 250);
    setTimeout(raiseAll, 1000);
    if (hud.on && Date.now() - (hud.tookAt || 0) > 1500) {
      hud.tookAt = Date.now();
      if (!hud.gameTook++) noteLog('HUD editor: the game came to the front: the editor took the keyboard back');
      hudFocus();
    }
  }
}

function toggleOverlay() {
  if (!overlay) return;
  if (settings.get().showMeter === false) { vis.summon(); updateSettings({ showMeter: true }); return; }
  if (overlay.isVisible()) { updateSettings({ showMeter: false }); return; }
  vis.summon();
  syncVisibility();
}

function autoHide(snap) {
  if (!overlay) return;
  const cap = snap.capture || {};
  const was = vis.gameRunning;
  const st = cap.gameState;
  vis.setGameRunning(cap.replaying || vis.gameInFront() || st === 'running' ? true : st === 'closed' ? false : null);
  if (vis.gameRunning !== was) registerHotkeys(false);
  const broken = !!cap.error && (!cap.helper || cap.failed);
  vis.captureBroken = broken;
  if (!broken) captureBrokenSince = 0;
  else if (!captureBrokenSince) captureBrokenSince = Date.now();
  else if (vis.waitingForGame && Date.now() - captureBrokenSince > 20000) vis.waitingForGame = false;
  syncVisibility();
}
let captureBrokenSince = 0;

let hotkeysFull = null;
const hotkeyErrors = {};
function hotkeysWanted() {
  const f = vis.focus;
  if (vis.gameRunning === false) return (!!f && f.pid === process.pid) || !!BrowserWindow.getFocusedWindow();
  if (!f || !vis.gameSeenInFront) return true;
  return vis.gameInFront(f) || f.pid === process.pid || !!BrowserWindow.getFocusedWindow() || NEUTRAL_CLASSES.has(f.cls || '');
}
function registerHotkeys(force = true) {
  const full = hotkeysWanted();
  if (!force && full === hotkeysFull) return;
  hotkeysFull = full;
  globalShortcut.unregisterAll();
  const hk = settings.get().hotkeys || {};
  for (const k of Object.keys(hotkeyErrors)) delete hotkeyErrors[k];
  const bind = (name, fn) => {
    const acc = hk[name];
    if (!acc) return;
    let ok = false;
    try { ok = globalShortcut.register(acc, fn); } catch {  }
    if (!ok) hotkeyErrors[name] = acc;
  };
  bind('toggle', toggleOverlay);
  bind('settings', () => openSettings());
  bind('clickThrough', () => { updateSettings({ clickThrough: !settings.get().clickThrough }); });
  if (!full) return;
  bind('reset', () => worker?.postMessage({ type: 'reset' }));
  bind('details', () => {
    const me = lastSnapshot?.rows?.find((r) => r.isSelf) || lastSnapshot?.rows?.[0];
    if (me) openDetails(lastSnapshot.enc?.id, me.key);
  });
  bind('tracker', toggleTracker);
  bind('record', toggleRecording);
  bind('castBar', toggleCastBar);
  bind('map', toggleMap);
  bind('chars', toggleChars);
  bind('abyss', toggleAbyss);
}

function toggleRecording() {
  if (!worker) return;
  const on = !lastSnapshot?.capture?.recording;
  worker.postMessage({ type: 'record', on });
  notice({
    id: 'record', icon: on ? 'start' : 'bell', color: on ? '#5fd38d' : '#f06a6a', tone: on ? 'good' : 'bad',
    title: { key: on ? 'Recording started' : 'Recording saved' },
    ...(on ? { body: '' } : { body: { key: 'In Settings > Capture' } }),
    sound: false,
  });
}

function toggleCastBar() {
  const on = settings.get().castBar?.on === false;
  updateSettings({ castBar: { on } });
  notice({
    id: 'castbar-toggle', icon: on ? 'start' : 'bell', color: on ? '#e8a24a' : '#9aa3b3',
    title: { key: on ? 'Boss casts tracker on' : 'Boss casts tracker off' },
    sound: false, ttl: 4000,
  });
}

function applyLoginItem() {
  if (!app.isPackaged && process.env.DAEVAMETER_DEV === '1' && process.env.DAEVAMETER_SHOTS) return;
  if (process.platform !== 'win32') return;
  try {
    app.setLoginItemSettings({ openAtLogin: !!settings.get().startWithWindows, path: process.execPath, args: ['--autostart'], name: 'DaevaMeter' });
  } catch {  }
}

function updateSettings(patch) {
  patch = sanitizePatch(patch);
  const before = settings.get();
  if (patch.ring?.on === true && before.ring?.on !== true && patch.ring.follow === undefined) patch = { ...patch, ring: { ...patch.ring, follow: true } };
  if (patch.ring && ('bounds' in patch.ring || patch.ring.how === 'learned') && !('screen' in patch.ring) && FEATURES.tracking) {
    const sc = ringScreenFor(patch.ring, before.ring || {});
    if (sc !== undefined) patch = { ...patch, ring: { ...patch.ring, screen: sc } };
  }
  if (patch.hideInGameMenus === true && before.captureAdmin !== true) patch = { ...patch, captureAdmin: true };
  if (patch.captureAdmin === false && (patch.hideInGameMenus ?? before.hideInGameMenus) === true) { const { captureAdmin, ...rest } = patch; patch = rest; }
  const s = settings.set(patch);
  if ('startWithWindows' in patch) applyLoginItem();
  worker?.postMessage({ type: 'settings', settings: s });
  if ('clickThrough' in patch) applyClickThrough();
  if ('hotkeys' in patch) registerHotkeys();
  if ('hideInGameMenus' in patch) { menu.setEnabled(s.hideInGameMenus === true); syncCursorWatch(); }
  if ('onlyOverGame' in patch || 'hideWhenGameClosed' in patch || 'hideInGameMenus' in patch || 'showMeter' in patch) syncVisibility();
  if (patch.anchor && patch.anchor !== 'none') snapTo(patch.anchor, !!patch.bounds);
  if ('streamWindow' in patch) applyStreamWindow();
  if (patch.events && 'whenClosed' in patch.events) syncNoticesShown();
  if ('captureAdmin' in patch && !!patch.captureAdmin !== !!before.captureAdmin) worker?.postMessage({ type: 'restartCapture', elevate: !!s.captureAdmin });
  if ('streamOverlay' in patch && !!patch.streamOverlay !== !!before.streamOverlay) applyStreamOverlay();
  if (patch.bounds && overlay && visibleOnSomeDisplay(patch.bounds)) setMeterBounds({ ...meterBounds(), ...patch.bounds });
  if ('tracker' in patch) syncTracker();
  if ('map' in patch) { if (patch.map && 'clickThrough' in patch.map) mapIgnored = null; syncMap(); }
  if ('chars' in patch) { if (patch.chars && 'clickThrough' in patch.chars) charsIgnored = null; if (patch.chars && ('at' in patch.chars || 'scale' in patch.chars)) charsPlace(); syncChars(); }
  if ('abyss' in patch) { if (patch.abyss && 'clickThrough' in patch.abyss) abyssIgnored = null; if (patch.abyss && ('at' in patch.abyss || 'scale' in patch.abyss)) abyssPlace(); syncAbyss(); }
  if (patch.events) {
    if ('toastPlace' in patch.events || 'toastAt' in patch.events) {
      if (hud.on && notices.moving) notices.reseat();
      else if (notices.moving && 'toastPlace' in patch.events && patch.events.toastPlace !== 'custom') notices.move(false, false);
      else notices.placeNow();
    }
    const again = Object.entries(patch.events.reminders || {}).filter(([, r]) => r && r.mode && r.mode !== 'off').map(([id]) => id);
    if (again.length) eventsHost.rearm(again);
    if ('clickThrough' in patch.events) { trackerIgnored = null; applyTrackerClickThrough(); }
    if ('toastScale' in patch.events) resizeReminders();
    if (['region', 'krGroup'].some((k) => k in patch.events)) trackerDirty();
    if ('krGroup' in patch.events && !('krGroups' in patch.events)) {
      const sid = EventsHost.serverOf(s, lastSnapshot?.status?.server);
      const g = s.events?.krGroup || 1;
      if (sid && Number(s.events?.krGroups?.[String(sid)]) !== g) settings.set({ events: { krGroups: { [String(sid)]: g } } });
    }
  }
  if (patch.alerts) { if ('at' in patch.alerts || 'scale' in patch.alerts) AW.place(); AW.sync(); AW.tell(); }
  if (patch.castBar) {
    if ('scale' in patch.castBar && castWin && !castWin.isDestroyed()) castWin.setBounds(castBounds());
    syncCastBar();
    if (['on', 'layout', 'slots', 'most', 'scale', 'dir', 'gap'].some((k) => k in patch.castBar) || ('bounds' in patch.castBar && !castDragFrom && !castSizeFrom)) castRelayout();
  }
  if (patch.trackNotices) {
    const tn = patch.trackNotices;
    if (hud.on) { if (trackNotices.moving && 'at' in tn && trackCfg().own) trackNotices.reseat(); }
    else if (trackNotices.moving && 'place' in tn && tn.place !== 'custom') trackNotices.move(false, false);
    else if ('place' in tn || 'at' in tn) { trackNotices.placeNow(); rehomeTracked(); notices.placeNow(); }
    if ('scale' in tn) resizeTracked();
    if ('on' in tn) { syncCube(); syncTracked(); }
  }
  if (patch.sysAlerts && ('at' in patch.sysAlerts || 'scale' in patch.sysAlerts)) {
    if ('scale' in patch.sysAlerts) for (const { id } of sysNotices.upNow()) sysNotices.show({ id, op: 'update', scale: sysCfg().scale });
    if (hud.on) { if (sysNotices.moving) sysNotices.reseat(); }
    else sysNotices.placeNow();
  }
  if ('cubeNotice' in patch || 'cubeBigNotice' in patch) syncCube();
  if ('track' in patch || 'cubeNotice' in patch || 'cubeBigNotice' in patch) { syncTracked(); if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('tracking', trackingList()); }
  if (patch.ring) {
    if (patch.ring.bounds && ringWin && !ringWin.isDestroyed() && !ringDragFrom) setBoundsOf(ringWin, ringBounds());
    if (patch.ring.follow === false) ringEyesStop();
    syncRing();
    ringTell();
    ringStateSend();
  }
  if (patch.pets) {
    if ('at' in patch.pets || 'scale' in patch.pets) petWins.list.place();
    if ('targetAt' in patch.pets || 'targetScale' in patch.pets) petWins.target.place();
    syncPets();
    tellPets();
    if ('shop' in patch.pets) syncPetShop();
  }
  broadcast('settings', s);
  if (!hud.onlyTo) rebuildTray();
  if (hud.on && ('showMeter' in patch || 'tracker' in patch || (patch.events && 'remind' in patch.events) || (patch.castBar && 'on' in patch.castBar) || (patch.trackNotices && ('place' in patch.trackNotices || 'on' in patch.trackNotices)) || (patch.ring && 'on' in patch.ring) || (patch.pets && ('on' in patch.pets || 'target' in patch.pets)) || (patch.map && 'on' in patch.map) || (patch.alerts && 'on' in patch.alerts) || (patch.sysAlerts && 'show' in patch.sysAlerts))) hudApply();
  else if (hud.on && ((patch.chars && 'on' in patch.chars) || (patch.abyss && 'on' in patch.abyss))) hudApply();
  return s;
}

function iconImage() {
  const f = path.join(ROOT, 'assets', 'icon.png');
  return fs.existsSync(f) ? nativeImage.createFromPath(f) : nativeImage.createEmpty();
}

function trayImage() {
  const ico = path.join(ROOT, 'assets', 'icon.ico');
  if (process.platform === 'win32' && fs.existsSync(ico)) return nativeImage.createFromPath(ico);
  return iconImage().resize({ width: 32, height: 32 });
}

let trayShows = '';
function rebuildTray() {
  if (!tray) return;
  const s = settings.get();
  const shows = JSON.stringify([!!s.clickThrough, !!s.locked, s.onlyOverGame !== false, s.hideInGameMenus === true, !!s.tracker, s.castBar?.on !== false, s.map?.on === true, s.pets?.on !== false, s.chars?.on === true, s.abyss?.on === true,
    hud.on, castMoving && !hud.on, notices.moving && !hud.on, trackNotices.moving && !hud.on, sysNotices.moving && !hud.on, !!s.streamWindow]);
  if (shows === trayShows) return;
  trayShows = shows;
  const items = [
    { label: 'Show / hide meter', click: toggleOverlay },
    { label: 'Reset current fight', click: () => worker?.postMessage({ type: 'reset' }) },
    { label: 'Click-through', type: 'checkbox', checked: !!s.clickThrough, click: (i) => updateSettings({ clickThrough: i.checked }) },
    { label: 'Lock position', type: 'checkbox', checked: !!s.locked, click: (i) => updateSettings({ locked: i.checked }) },
    { label: 'Only show over Aion 2', type: 'checkbox', checked: s.onlyOverGame !== false, click: (i) => updateSettings({ onlyOverGame: i.checked }) },
    { label: 'Hide during game menus', type: 'checkbox', checked: s.hideInGameMenus === true, click: (i) => updateSettings({ hideInGameMenus: i.checked }) },
    { type: 'separator' },
    { label: 'Event Tracker', type: 'checkbox', checked: !!s.tracker, click: (i) => { if (i.checked) trackerPeek = vis.lastApp ?? null; updateSettings({ tracker: i.checked }); } },
    { label: 'Boss casts tracker', type: 'checkbox', checked: s.castBar?.on !== false, click: (i) => updateSettings({ castBar: { on: i.checked } }) },
    { label: 'Alerts', type: 'checkbox', checked: s.alerts?.on === true, click: (i) => updateSettings({ alerts: { on: i.checked } }) },
    { label: 'Interactive map', type: 'checkbox', checked: s.map?.on === true, click: (i) => { if (i.checked) mapPeek = vis.lastApp ?? null; updateSettings({ map: { on: i.checked } }); } },
    { label: 'Pet Tracker', type: 'checkbox', checked: s.pets?.on !== false, click: (i) => updateSettings({ pets: { on: i.checked } }) },
    { label: 'Character panel', type: 'checkbox', checked: s.chars?.on === true, click: (i) => { if (i.checked) charsPeek = vis.lastApp ?? null; updateSettings({ chars: { on: i.checked } }); } },
    { label: 'Abyss stats', type: 'checkbox', checked: s.abyss?.on === true, click: (i) => updateSettings({ abyss: { on: i.checked } }) },
    ...(hud.on ? [{ label: 'Done editing the HUD layout', click: () => hudSaveFromPage() }] : [{ label: 'Edit HUD layout…', click: () => hudStart() }]),
    ...(castMoving && !hud.on ? [{ label: 'Done moving the boss casts tracker', click: () => moveCastBar(false, 'the tray') }] : []),
    ...(notices.moving && !hud.on ? [{ label: 'Done moving the notices', click: () => notices.move(false) }] : []),
    ...(trackNotices.moving && !hud.on ? [{ label: 'Done moving the tracking notices', click: () => trackNotices.move(false) }] : []),
    ...(sysNotices.moving && !hud.on ? [{ label: 'Done moving the system alerts', click: () => sysNotices.move(false) }] : []),
    { label: 'Settings…', click: () => openSettings() },
    { label: 'Stream Window for Discord', type: 'checkbox', checked: !!s.streamWindow, click: (i) => updateSettings({ streamWindow: i.checked }) },
    { label: 'Copy Stream Overlay link (OBS)', click: () => copyStreamOverlayLink().catch((e) => console.error(e.message)) },
    { label: 'Open saved fights folder', click: () => { const d = path.join(userDir, 'fights'); try { fs.mkdirSync(d, { recursive: true }); } catch {  } shell.openPath(d); } },
    { type: 'separator' },
    { label: 'Quit DaevaMeter', click: () => { quitting = true; app.quit(); } },
  ];
  for (const it of items) if (it.click) { const fn = it.click; it.click = (...a) => { trayShows = ''; return fn(...a); }; }
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

let runsElevated = null;
function checkElevated() {
  if (process.platform !== 'win32' || runsElevated !== null) return;
  runsElevated = false;
  try {
    const whoami = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
    require('node:child_process').execFile(whoami, ['/groups', '/fo', 'csv', '/nh'], { windowsHide: true, timeout: 5000 }, (err, out) => {
      if (!err) runsElevated = /S-1-16-(12288|16384)/.test(String(out));
    });
  } catch {  }
}
checkElevated();
function openLink(url) {
  let u = null;
  try { u = new URL(url); } catch { return; }
  if (runsElevated && u.protocol === 'https:') {
    try {
      const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [u.href], { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => shell.openExternal(u.href));
      child.unref();
      return;
    } catch {  }
  }
  shell.openExternal(u.href);
}

handle('interactive-regions', (event, value) => { if (overlay && event.sender === overlay.webContents) { mouseRegions = rectangles(value); applyClickThrough(); } });
handle('meter-press', (event, down) => { if (overlay && event.sender === overlay.webContents) { meterPressAt = down === true ? Date.now() : 0; applyClickThrough(); } });
handle('get-locales', () => readLocales());
handle('get-settings', () => pageSettings(settings.get()));
handle('set-settings', (event, patch) => {
  const { streamOverlayKey, streamOverlayPort, controlMode, gameAdmin, ...rest } = patch && typeof patch === 'object' ? patch : {};
  if ((rest.scope === 'all' || rest.scope === 'party') && rest.scope !== settings.get().scope) noteLog(`meter: players shown: ${rest.scope === 'all' ? 'everyone nearby' : 'my party only'} (from ${event.sender === settingsWin?.webContents ? 'Settings' : 'the meter’s menu'})`);
  if (rest.showMeter === true && fromSettingsWin(event) && (settings.get().showMeter === false || vis.userHidden)) vis.summon();
  return pageSettings(updateSettings(rest));
});
const fromSettingsWin = (event) => !!settingsWin && !settingsWin.isDestroyed() && event.sender === settingsWin.webContents;
const RESET_UNDO_MS = 35000;
handle('reset-settings', (event) => (fromSettingsWin(event) ? settingsReplaced(settings.reset(), RESET_UNDO_MS) : null));
handle('undo-reset-settings', (event) => {
  if (!fromSettingsWin(event)) return null;
  const s = settings.undoReset();
  return s ? settingsReplaced(s, 0) : null;
});
function settingsReplaced(s, holdPrune) {
  if (hud.on) hudStop(true);
  pruneHeldTo = holdPrune > 0 ? Date.now() + holdPrune : 0;
  worker?.postMessage({ type: 'settings', settings: s, holdPrune });
  if (FEATURES.tracking) { syncRing(); ringTell(); }
  registerHotkeys();
  applyClickThrough();
  applyLoginItem();
  applyStreamOverlay();
  applyStreamWindow();
  rebuildTray();
  menu.setEnabled(s.hideInGameMenus === true);
  syncCursorWatch();
  syncVisibility();
  if (castWin && !castWin.isDestroyed()) castWin.setBounds(castBounds());
  castRelayout();
  for (const P of Object.values(petWins)) P.place();
  tellPets();
  for (const N of noticeWins()) if (N.moving) N.move(false, false);
  rehomeTracked();
  for (const N of noticeWins()) N.placeNow();
  onCube(null);
  onTracked([]);
  broadcast('settings', s);
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('tracking', trackingList());
  return pageSettings(s);
}
handle('get-snapshot', () => (lastSnapshot && lastCapStats ? { ...lastSnapshot, capture: { ...lastSnapshot.capture, ...lastCapStats } } : lastSnapshot));
handle('menu-status', () => ({ on: settings.get().hideInGameMenus === true, mode: menu.mode, watching: !!cursorWatchOn, live: menu.live(), cursor: menu.cursorShown, menuOpen: menu.menuOpen, adminNeeded: adminNeeded(), helperAdmin: helperAdmin(), captureAdmin: !!settings.get().captureAdmin, keysHidden: menu.keysHidden, text: menu.diag() }));
const phaseOf = (p) => (p === 1 || p === 2 ? p : 0);
handle('details', (_e, encId, key, phase) => ask({ type: 'details', encId, key, phase: phaseOf(phase) }));
handle('hit-log', (_e, encId, key, from, phase) => ask({ type: 'hitLog', encId, key, from: Number.isSafeInteger(from) && from >= 0 ? from : 0, phase: phaseOf(phase) }));
handle('rotation', (_e, encId, key, phase) => ask({ type: 'rotation', encId, key, phase: phaseOf(phase) }));
handle('combat-replay', (_e, encId) => ask({ type: 'combatReplay', encId }));
handle('diag', () => ask({ type: 'diag' }));
handle('enc-rows', (_e, encId) => ask({ type: 'export', encId }));
handle('view', (_e, encId) => worker?.postMessage({ type: 'view', encId }));
handle('reset', () => worker?.postMessage({ type: 'reset' }));
handle('clear-history', () => worker?.postMessage({ type: 'clearHistory' }));
handle('record', (_e, on) => worker?.postMessage({ type: 'record', on }));
handle('restart-capture', (_e, opts) => worker?.postMessage({ elevate: opts?.elevate === true || !!settings.get().captureAdmin, mode: CAPTURE_MODES.includes(opts?.mode) ? opts.mode : undefined, type: 'restartCapture' }));
handle('hotkey-errors', () => ({ ...hotkeyErrors }));
handle('replay', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { properties: ['openFile'], filters: [{ name: 'DaevaMeter capture', extensions: ['dmcap'] }], defaultPath: path.join(userDir, 'recordings') });
  if (!r.canceled && r.filePaths[0]) worker?.postMessage({ type: 'replay', file: r.filePaths[0], speed: 0 });
});
handle('open-details', (_e, encId, key) => openDetails(encId, key));
handle('open-settings', (_e, tab) => openSettings(typeof tab === 'string' ? tab : undefined));
handle('app-version', () => app.getVersion());
handle('features', () => ({ ...FEATURES }));
handle('copy-stream-overlay-link', (_event, piece) => copyStreamOverlayLink(piece));
handle('pop-state', (event, open) => {
  if (!overlay || event.sender !== overlay.webContents) return null;
  if (open) { clearTimeout(liftedCloseTimer); liftedCloseTimer = null; }
  if (process.env.DAEVAMETER_DEBUG) console.log(`[menu] ${open ? `open (${open})` : 'closed'}`);
  const restore = !open && preMenuBounds ? preMenuBounds.height : null;
  popKind = typeof open === 'string' ? open : open ? 'menu' : null;
  setPopOpen(!!open);
  streamLayout();
  streamOverlayLayer();
  return open ? { id: popSession, meterH: preMenuBounds?.height ?? null } : { height: restore ?? (overlay.isDestroyed() ? null : meterBounds().height) };
});
handle('dismiss-pop', () => {
  if (process.env.DAEVAMETER_DEBUG) console.log('[menu] press on click catcher');
  if (popOpen && overlay && !overlay.isDestroyed() && overlay.isVisible() && cursorOverOverlay()) {
    raiseAll();
    applyClickThrough();
    return;
  }
  closeOverlayPop();
  hideBackdrop();
});
handle('hide', () => { updateSettings({ showMeter: false }); });
handle('quit', () => { quitting = true; app.quit(); });
let npcapInstaller = null;
handle('npcap-install', () => {
  if (process.platform !== 'win32') { openLink(NPCAP.page); return { ok: false }; }
  npcapInstaller ||= new NpcapInstaller({
    dir: app.getPath('temp'),
    onState: (s) => {
      broadcast('npcap-progress', s);
      if (s.phase === 'done') worker?.postMessage({ type: 'restartCapture', elevate: !!settings.get().captureAdmin });
    },
    openPage: () => openLink(NPCAP.page),
  });
  return npcapInstaller.run();
});
handle('fights-info', () => fightsInfo(path.join(userDir, 'fights')));
handle('gpu-state', () => ({ running: !startedWithoutGpu }));
handle('relaunch', (event) => {
  if (event.sender !== settingsWin?.webContents) throw new Error('Restart from Settings.');
  return relaunchApp();
});
function relaunchApp() {
  if (quitting) return false;
  app.relaunch({ args: [...process.argv.slice(1).filter((a) => a !== '--autostart' && a !== '--relaunched'), '--relaunched'] });
  app.quit();
  return true;
}

let overlayShownAt = 0;
const drawWatch = new DrawWatch();
let gameFront = { on: false, since: 0, until: 0 };
function noteGameFront() {
  const on = vis.gameInFront();
  if (on === gameFront.on) return;
  const now = Date.now();
  gameFront = on ? { on, since: now, until: 0 } : { on, since: gameFront.since, until: now };
}
function drawsWithoutGpu() {
  if (startedWithoutGpu) return true;
  try { return !String(app.getGPUFeatureStatus()?.gpu_compositing || '').startsWith('enabled'); } catch { return false; }
}
function sendDrawTrouble() {
  if (overlay && !overlay.isDestroyed() && drawWatch.telling()) overlay.webContents.send('draw-trouble', { worst: drawWatch.worst() });
}
handle('frame-wait', (event, r) => {
  if (!overlay || overlay.isDestroyed() || event.sender !== overlay.webContents) return false;
  if (!overlay.isVisible()) return false;
  noteGameFront();
  const now = Date.now();
  const res = drawWatch.report(r, {
    shownFor: now - overlayShownAt, gameInFront: frontAllAlong(gameFront, Number(r?.wait) || 0, now), fightingAgo: now - selfAct.at, withoutGpu: drawsWithoutGpu(),
  });
  if (res.counted) noteLog(`drawing: the meter's next frame came ${(Number(r.wait) / 1000).toFixed(1)} s late ${r.why === 'menu' ? 'after you opened a menu' : 'while you fought'} (${res.count} time${res.count === 1 ? '' : 's'} in 5 minutes)`);
  else if (process.env.DAEVAMETER_DEBUG) console.log('[drawing] late frame not counted:', res.why, JSON.stringify(r));
  if (res.tell) {
    noteLog(`drawing: the meter isn't being drawn properly on this PC (up to ${(drawWatch.worst() / 1000).toFixed(1)} s late): it suggests drawing without the graphics card`);
    sendDrawTrouble();
  }
  return res.counted;
});
handle('draw-trouble-answer', (event, fix) => {
  if (!overlay || overlay.isDestroyed() || event.sender !== overlay.webContents || !drawWatch.telling()) return false;
  drawWatch.answered();
  if (fix !== true) { noteLog('drawing: Not now'); return true; }
  noteLog('drawing: Fix it: drawing without the graphics card from now on (restarting)');
  updateSettings({ gpu: false });
  return relaunchApp();
});
handle('open-folder', (_e, which) => {
  const d = which === 'recordings' ? path.join(userDir, 'recordings') : which === 'user' ? userDir : which === 'kept' ? path.join(userDir, 'fights') : path.join(userDir, 'fights');
  try { fs.mkdirSync(d, { recursive: true }); } catch {  }
  shell.openPath(d);
});
handle('copy', (_e, text) => clipboard.writeText(String(text)));
handle('set-ignore-mouse', (e, ignore) => {
  if (e.sender === overlay?.webContents) applyClickThrough();
});
handle('overlay-size', (_e, size) => {
  if (!overlay) return;
  if (!size || typeof size !== 'object' || [size.width, size.height].some(v => v != null && !Number.isFinite(v))) throw new Error('Invalid overlay size.');
  const b = meterBounds();
  const w = Math.round(Math.max(200, Math.min(1200, size.width ?? b.width)));
  const h = Math.round(Math.max(60, Math.min(1400, size.height ?? b.height)));
  if (popOpen && preMenuBounds) {
    if (size.height != null) preMenuBounds = { ...preMenuBounds, height: h };
    if (w !== b.width) {
      const wa = screen.getDisplayMatching(b).workArea;
      const anchor = settings.get().anchor || 'none';
      const x = anchor.includes('right') ? b.x + b.width - w : b.x;
      setMeterBounds({ ...b, x: w > b.width ? Math.max(wa.x, Math.min(x, wa.x + wa.width - w)) : x, width: w });
    }
    saveBounds(true);
    return;
  }
  if (w === b.width && h === b.height) return;
  const anchor = settings.get().anchor || 'none';
  const x = anchor.includes('right') ? b.x + b.width - w : b.x;
  const y = anchor.startsWith('bottom') ? b.y + b.height - h : anchor.endsWith('center') ? b.y + Math.round((b.height - h) / 2) : b.y;
  const wa = screen.getDisplayMatching(b).workArea;
  const fx = w > b.width ? Math.max(wa.x, Math.min(x, wa.x + wa.width - w)) : x;
  setMeterBounds({ x: fx, y, width: w, height: h });
  saveBounds(true);
});

function popPlan(need) {
  const b = meterBounds();
  const top = b.y + popLiftPx;
  const meterH = preMenuBounds?.height || b.height;
  const workArea = screen.getDisplayMatching({ x: b.x, y: top, width: b.width, height: meterH }).workArea;
  return planMenu({ top, meterH, workArea, below: need.below, menuH: need.menuH });
}
handle('pop-place', (event, need) => {
  if (!overlay || overlay.isDestroyed() || event.sender !== overlay.webContents || !popOpen) return null;
  if (!need || typeof need !== 'object' || ![need.below, need.menuH].every((v) => Number.isFinite(v) && v >= 0 && v <= 5000)) throw new Error('Invalid menu size.');
  if (need.id != null && need.id !== popSession) return null;
  const p = popPlan(need);
  if (need.apply === true) {
    const b = meterBounds();
    popLiftPx = p.lift;
    if (b.y !== p.y || b.height !== p.height) setMeterBounds({ x: b.x, y: p.y, width: b.width, height: p.height });
    streamLayout();
  }
  return { lift: p.lift, top: p.top, room: p.room, height: p.height };
});

app.on('web-contents-created', (_e, wc) => {
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
});

const PIECE_NOTE_H = 60;
function piecePlaces(s = settings.get()) {
  const pt = (p) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y, width: 1, height: 1 } : null);
  const note = (p) => (pt(p) ? { x: p.x, y: p.at === 'bottom' ? p.y - PIECE_NOTE_H : p.y, width: TOAST_W, height: PIECE_NOTE_H } : null);
  return {
    meter: s.bounds, tracker: s.trackerBounds, map: s.mapBounds, cast: s.castBar?.bounds,
    cast0: pt(s.castBar?.slots?.[0]), cast1: pt(s.castBar?.slots?.[1]), cast2: pt(s.castBar?.slots?.[2]),
    events: note(s.events?.toastAt), track: note(s.trackNotices?.at), pets: pt(s.pets?.at), petTarget: pt(s.pets?.targetAt), chars: pt(s.chars?.at), abyss: pt(s.abyss?.at), alerts: pt(s.alerts?.at),
    sys: note(s.sysAlerts?.at),
  };
}
function piecePatch(m, s = settings.get()) {
  const xy = (p, was) => ({ ...was, x: p.x, y: was?.at === 'bottom' ? p.y + PIECE_NOTE_H : p.y });
  const patch = {};
  if (m.meter) patch.bounds = m.meter;
  if (m.tracker) patch.trackerBounds = m.tracker;
  if (m.map) patch.mapBounds = m.map;
  const cast = {};
  if (m.cast) cast.bounds = m.cast;
  if (m.cast0 || m.cast1 || m.cast2) cast.slots = [0, 1, 2].map((i) => (m[`cast${i}`] ? xy(m[`cast${i}`]) : s.castBar?.slots?.[i] ?? null));
  if (Object.keys(cast).length) patch.castBar = cast;
  if (m.events) patch.events = { toastAt: xy(m.events, s.events?.toastAt) };
  if (m.track) patch.trackNotices = { at: xy(m.track, s.trackNotices?.at) };
  if (m.pets || m.petTarget) patch.pets = { ...(m.pets ? { at: xy(m.pets) } : {}), ...(m.petTarget ? { targetAt: xy(m.petTarget) } : {}) };
  if (m.chars) patch.chars = { at: xy(m.chars) };
  if (m.abyss) patch.abyss = { at: xy(m.abyss) };
  if (m.alerts) patch.alerts = { at: xy(m.alerts) };
  if (m.sys) patch.sysAlerts = { at: xy(m.sys, s.sysAlerts?.at) };
  return patch;
}
function pieceHomeGone(id) {
  try { return PieceScreens.homeGone(id, piecePlaces()[id], settings.get().screens, screen.getAllDisplays()); } catch { return false; }
}
function piecesFollowScreens() {
  let ds;
  try { ds = screen.getAllDisplays(); } catch { return false; }
  const key = RingScreens.layoutKey(ds);
  const kept = settings.get().screens;
  if (kept?.key === key) return false;
  const got = PieceScreens.follow(piecePlaces(), kept, ds);
  if (hud.on && hud.before) {
    const b = hud.beforeKept = PieceScreens.follow(piecePlaces(hud.before), hud.beforeKept || kept, ds);
    const was = piecePatch(b.moves, hud.before);
    for (const [k, v] of Object.entries(was)) hud.before[k] = 'x' in v ? v : { ...hud.before[k], ...v };
  }
  settings.set({ ...piecePatch(got.moves), screens: { key, was: got.was, homes: got.homes } });
  const moved = Object.keys(got.moves);
  if (moved.length) {
    const line = `screens changed: ${moved.join(', ')} kept on their screens`;
    if (worker) noteLog(line); else setTimeout(() => noteLog(line), 5000).unref?.();
  }
  return !!kept;
}

function onDisplaysChanged() {
  closeOverlayPop();
  const changed = piecesFollowScreens();
  const back = (w, saved, dflt, put) => {
    if (changed && w !== (hud.drag ? hudTarget(hud.drag.id)?.w : null) && saved && visibleOnSomeDisplay(saved)) put(saved);
    else if (!visibleOnSomeDisplay(w.getBounds())) put(dflt());
  };
  placeStreamWindow();
  rehomeTracked();
  for (const N of noticeWins()) N.placeNow();
  if (castWin && !castWin.isDestroyed() && !castDragFrom && (changed || !visibleOnSomeDisplay(castWin.getBounds()))) castWin.setBounds(castBounds());
  for (const C of castSlots) C.place();
  if (hud.on && hud.win && !hud.win.isDestroyed()) { hud.win.setBounds(hudBounds()); hudSend(true); }
  if (FEATURES.tracking) ringLayoutCheck();
  if (FEATURES.tracking) { ringSources = null; syncRing(); }
  if (tracker && !tracker.isDestroyed()) back(tracker, settings.get().trackerBounds, trackerDefaultBounds, (r) => setBoundsOf(tracker, r));
  if (mapWin && !mapWin.isDestroyed()) back(mapWin, settings.get().mapBounds, mapDefaultBounds, (r) => setBoundsOf(mapWin, r));
  for (const P of Object.values(petWins)) P.place();
  charsPlace();
  abyssPlace();
  if (!overlay || overlay.isDestroyed()) return;
  const anchor = settings.get().anchor || 'none';
  back(overlay, settings.get().bounds, defaultBounds, setMeterBounds);
  if (anchor !== 'none') snapTo(anchor);
}

app.whenReady().then(async () => {
  app.setAppUserModelId('DaevaMeter');
  Menu.setApplicationMenu(null);
  piecesFollowScreens();
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, () => setTimeout(onDisplaysChanged, 500));
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    let src = null;
    try {
      const main = streamWin && !streamWin.isDestroyed() ? streamWin.webContents.mainFrame : null;
      const f = request.frame;
      const fromStream = !!(main && f && f.processId === main.processId && f.routingId === main.routingId);
      if (fromStream && vis.gameRunning === true) src = await pickGameSource();
    } catch (e) {
      if (process.env.DAEVAMETER_DEBUG) console.log('[stream] source lookup failed', e.message);
    }
    if (process.env.DAEVAMETER_DEBUG) console.log(`[stream] capture request -> ${src ? src.name : 'denied'}`);
    try { if (src) callback({ video: src }); else callback(); } catch (e) {
      if (process.env.DAEVAMETER_DEBUG) console.log('[stream] callback', e.message);
    }
  });
  armory = new Armory({ fetch: makeNcFetch({ fallback: (url, opts) => require('electron').net.fetch(url, opts) }), userDir, version: app.getVersion(), asian: asianService, onDemand: FEATURES.ncProfile });
  createOverlay();
  setTimeout(syncVisibility, 5500).unref?.();
  applyStreamOverlay();
  tray = new Tray(trayImage());
  tray.setToolTip('DaevaMeter');
  tray.on('click', toggleOverlay);
  rebuildTray();
  registerHotkeys();
  applyLoginItem();
  setInterval(mouseTick, 40).unref();
  setInterval(remindersTick, 5000).unref();
  setInterval(resetChecklistTick, 30000).unref();
  setInterval(() => { if (notices.now.size) keptTick(); }, 1000).unref();
  setInterval(() => { if (lastSnapshot) autoHide(lastSnapshot); }, 1000).unref();
  setTimeout(() => { if (settings.get().castBar?.on !== false && !quitting) ensureCastBar(); }, 6000).unref?.();
  setInterval(() => {
    const p = vis.gameInFront() || cursorWatchOn ? screen.getCursorScreenPoint() : null;
    menu.setOverOwn(cursorOverOwn(p)); menu.setParked(!!p && cursorParked(p)); menu.setDealingDamage(fightingNow());
  }, 100).unref();
  try { fs.rmSync(path.join(userDir, 'account-session.json'), { force: true }); } catch {  }
  try {
    const own = path.join(userDir, 'cast-skills-all.json');
    if (!fs.existsSync(own) && !fs.existsSync(path.join(userDir, 'cast-skills.json'))) fs.copyFileSync(path.join(ROOT, 'data', 'cast-skills-seed.json'), own);
  } catch {  }
  startWorker();
  applyStreamWindow();
  if (!app.isPackaged && process.env.DAEVAMETER_DEV === '1') {
  if (process.env.DAEVAMETER_TEST_GRIP) {
    setTimeout(async () => {
      const b = overlay.getBounds();
      console.log(`[grip] before ${b.width}x${b.height}`);
      await overlay.webContents.executeJavaScript(`(async () => {
        const g = document.getElementById('grip');
        const ev = (t, x, y) => g.dispatchEvent(new PointerEvent(t, { pointerId: 7, screenX: x, screenY: y, bubbles: true }));
        ev('pointerdown', 1000, 500);
        const dy = ${Number(process.env.DAEVAMETER_TEST_GRIP_DY || 80)};
        for (let i = 1; i <= 8; i++) { ev('pointermove', 1000 + i * 5, 500 + (i * dy) / 8); await new Promise((r) => setTimeout(r, 30)); }
        ev('pointerup', 1040, 500 + dy);
      })()`);
      setTimeout(() => { const a = overlay.getBounds(); console.log(`[grip] after ${a.width}x${a.height} autoHeight=${settings.get().autoHeight}`); }, 500);
      if (process.env.DAEVAMETER_TEST_FIXED) updateSettings({ autoHeight: false });
    }, Number(process.env.DAEVAMETER_TEST_GRIP));
  }
  if (process.env.DAEVAMETER_TEST_STREAM) setTimeout(openStream, Number(process.env.DAEVAMETER_TEST_STREAM));
  if (process.env.DAEVAMETER_TEST_POP) {
    const t = Number(process.env.DAEVAMETER_TEST_POP);
    const size = (l) => console.log(`[menu-size] ${l} ${overlay.getBounds().height} backdrop=${!!backdrop && !backdrop.isDestroyed() && backdrop.isVisible()} popOpen=${popOpen} autoHeight=${settings.get().autoHeight}`);
    setTimeout(() => size('before'), t - 100);
    setTimeout(() => overlay?.webContents.executeJavaScript("document.getElementById('bMore').click()"), t);
    setTimeout(() => size('open'), t + 500);
    if (process.env.DAEVAMETER_TEST_POP_FIT) {
      setTimeout(() => overlay?.webContents.executeJavaScript("[...document.querySelectorAll('#pop .it')].find((b) => /Fit height/.test(b.textContent)).click()"), t + 800);
      setTimeout(() => size('toggled'), t + 1300);
    }
    setTimeout(() => {
      if (backdrop && !backdrop.isDestroyed() && backdrop.isVisible()) {
        const b = backdrop.getBounds();
        console.log(`[menu] click catcher ${b.width}x${b.height}`);
        backdrop.webContents.sendInputEvent({ type: 'mouseDown', x: 20, y: b.height - 20, button: 'left', clickCount: 1 });
        backdrop.webContents.sendInputEvent({ type: 'mouseUp', x: 20, y: b.height - 20, button: 'left', clickCount: 1 });
      }
    }, t + 1800);
    setTimeout(() => size('after'), t + 2600);
    setTimeout(() => console.log(`[menu-size] saved ${JSON.stringify(settings.get().bounds)}`), t + 3000);
  }
  if (process.env.DAEVAMETER_SHOTS) {
    let n = 0;
    setInterval(async () => {
      n++;
      for (const [name, w] of [['overlay', overlay], ['settings', settingsWin], ['stream', streamWin], ['tracker', tracker], ['castbar', castWin], ['toast', notices.win], ['tracknotices', trackNotices.win], ['sysalerts', sysNotices.win], ...[...detailWins].map((d, i) => [`details${i}`, d])]) {
        if (!w || w.isDestroyed()) continue;
        try { fs.writeFileSync(path.join(process.env.DAEVAMETER_SHOTS, `${name}-${n}.png`), (await w.webContents.capturePage()).toPNG()); } catch {  }
      }
      if (n === 3 && process.env.DAEVAMETER_OPEN) { openSettings(); if (lastSnapshot?.rows?.[0]) openDetails(lastSnapshot.enc?.id, lastSnapshot.rows[0].key); }
    }, Number(process.env.DAEVAMETER_SHOT_MS || 4000));
  }
  }
});

app.on('second-instance', (_e, argv) => {
  if (quitting) return;
  if (Array.isArray(argv) && argv.includes('--quit')) { app.quit(); return; }
  if (settings.get().showMeter === false) { vis.summon(); updateSettings({ showMeter: true }); return; }
  vis.summon(); syncVisibility();
});
app.on('window-all-closed', () => {  });
let closingApp = false;
let shutdownComplete = false;
app.on('before-quit', (event) => {
  quitting = true; settings.save(); usedObjects?.save(); globalShortcut.unregisterAll(); stopStreamOverlay(); eventsHost.save(); eventsHost.saveKills(); eventsHost.saveMap();
  if (shutdownComplete) return;
  event.preventDefault();
  if (closingApp) return;
  closingApp = true;
  Promise.allSettled([stopWorker()]).finally(() => { shutdownComplete = true; app.quit(); });
});
