'use strict';
const fs = require('fs');
const path = require('path');
const PieceScreens = require('./piece-screens');
const { SECS: SYS_SECS } = require('../shared/sysalerts');

const DROPPED = new Set(['advisor', 'advisorKeepData', 'records', 'recordsId']);
const DEFAULTS = {
  captureMode: 'auto',
  captureAdmin: false,
  idleSeconds: 6,
  bossIdleSeconds: 30,
  splitBoss: true,
  autoReset: false,
  bossOnlyDungeon: false,
  scope: 'party',
  saveFights: true,
  historyMode: 'count',
  keepFights: 200,
  keepFightsMB: 100,
  theme: 'dark',
  accent: '#6fb3ff',
  classDisplay: 'icon',
  showPartyPingLevel: true,
  showCombatPower: true,
  showEquipmentPower: true,

  customColors: false,
  backgroundColor: '#0f1116',
  textColor: '#e9ecf2',
  secondaryColor: '#9aa3b3',
  themeColors: {},
  classColors: {},
  barStyle: 'gradient',
  colorBy: 'class',
  opacity: 0.82,
  scale: 1,
  fontSize: 13,
  rowHeight: 24,
  maxRows: 10,
  autoHeight: true,
  columns: { dps: true, total: true, share: true, current: false, overheal: true, uptime: true, rdps: false },
  columnOrder: { damage: [], healing: [], taken: [] },
  columnNames: { damage: {}, healing: {}, taken: {} },
  numberFormat: 'short',
  showRank: true,
  showGroupTotal: true,
  highlightSelf: true,
  showBossBar: true,
  showStaggerBar: true,
  showStagger: false,
  rotStagger: false,
  showFooter: true,
  showFps: false,
  meterFrame: true,
  meterStyle: 'classic',
  showTabs: true,
  showColNames: true,
  styleParts: {},
  updatesPerSecond: 4,
  bounds: null,
  streamWindow: false,
  streamOverlay: false,
  streamOverlayKey: '',
  streamOverlayPort: 0,
  anchor: 'none',
  showMeter: true,
  locked: false,
  clickThrough: false,
  hideWhenGameClosed: true,
  onlyOverGame: true,
  hideInGameMenus: false,
  gpu: true,
  controlMode: 'unknown',
  gameAdmin: 'unknown',
  startWithWindows: false,
  tracker: true,
  trackerBounds: null,
  map: { on: false, show: [], pick: {}, pets: { tracked: false, open: false, kinds: [] }, follow: true, opacity: 0.92, scale: 1, clickThrough: false, frame: true, zone: 0, rate: 10 },
  mapBounds: null,
  screens: null,
  chars: { on: false, show: ['kina', 'odyle', 'shugo', 'invasion', 'nightmare', 'abyss'], open: false, hideInCombat: false, at: null, scale: 1, opacity: 0.92, style: 'window', clickThrough: false, title: true, resetRemind: false },
  abyss: { on: false, at: null, scale: 1, opacity: 0.92, style: 'window', clickThrough: false, title: true, rank: true, points: true, kills: true, deaths: true, assists: true, next: true },
  events: { region: 'auto', clock: 'auto', tab: 'next', clickThrough: false, opacity: 0.92, autoHeight: false, maxRows: 8, scale: 1, krGroup: 1, lead: 5, quietInDungeons: true, whenClosed: true, sound: true, volume: 0.5, keep: false, remind: true, reminders: {}, toastPlace: 'top', toastAt: null, toastScale: 1, show: {}, style: 'window', toastStyle: 'window' },
  lastServer: 0,
  castBar: { on: false, combatOnly: true, name: true, time: true, target: true, lethal: true, warnings: true, sound: false, soundAt: 'cast', soundLead: 0, pingEarly: false, lands: true, show: 'all', most: 3, volume: 0.5, scale: 1, nameSize: 1, targetSize: 1, opacity: 0.92, bounds: null, layout: 'group', slots: [null, null, null], dir: 'down', gap: 6, style: 'window' },
  pets: { on: true, track: [], minimap: true, at: null, scale: 1, opacity: 0.92, target: true, targetAt: null, targetScale: 1, targetOpacity: 0.92, clickThrough: false, maxRows: 8, style: 'window', targetStyle: 'window', untrackMaxed: false, shop: true, inDungeons: false },
  cubeNotice: true,
  cubeBigNotice: true,
  trackNotices: { place: 'events', at: null, scale: 1, style: 'window', on: true, sound: true, volume: 0.5 },
  sounds: { cast: null, lowhp: null, mech: null, notice: null, track: null, system: null },
  sysAlerts: { show: false, secs: 5, invite: true, finder: true, friend: true, ready: true, sound: false, volume: 0.5, at: null, scale: 1 },
  alerts: { on: false, combatOnly: true, lowHp: true, lowHpBelow: 30, lowHpSound: true, mech: true, mechSound: true, dist: true, volume: 0.5, at: null, scale: 1, opacity: 0.92, style: 'window' },
  track: [],
  ring: { on: false, rot: null, rangeM: 60, bounds: null, flip: false, follow: true, how: null, known: [], zones: [] },
  hud: { snap: true, grid: 16, panel: null },
  hotkeys: { toggle: 'Ctrl+Shift+D', reset: 'Ctrl+Shift+R', clickThrough: 'Ctrl+Shift+L', details: 'Ctrl+Shift+K', settings: 'Ctrl+Shift+O', tracker: 'Ctrl+Shift+E', record: 'Ctrl+Shift+P', castBar: 'Ctrl+Shift+B', map: 'Ctrl+Shift+M', chars: '', abyss: '' },
  sortBy: { damage: { key: 'dps', asc: false }, healing: { key: 'hps', asc: false }, taken: { key: 'dtps', asc: false } },
  tab: 'damage',
};

const TRACK_MAX = 200;
const PET_TRACK_MAX = 500;

const VERSION = 22;

function migrate(data, from, saved = {}) {
  if (from < 2) Object.assign(data, { showEquipmentPower: true, showPartyPingLevel: true });
  if (from < 3) data.hideInGameMenus = false;
  if (from < 4) data.classDisplay = 'icon';
  if (from < 5) {
    const hk = data.hotkeys || {};
    const mine = accelKey(hk.tracker);
    if (mine && Object.entries(hk).some(([k, v]) => k !== 'tracker' && accelKey(v) === mine)) data.hotkeys = { ...hk, tracker: '' };
  }
  if (from < 6) {
    for (const name of ['record', 'castBar']) {
      const hk = data.hotkeys || {};
      const mine = accelKey(hk[name]);
      if (mine && Object.entries(hk).some(([k, v]) => k !== name && accelKey(v) === mine)) data.hotkeys = { ...hk, [name]: '' };
    }
    const ev = data.events;
    if (ev && typeof ev === 'object') {
      for (const k of ['reminders']) {
        const map = ev[k];
        if (!map || typeof map !== 'object') continue;
        if ('siege-bosses' in map) {
          for (const id of ['exec-tamasa', 'exec-argo', 'exec-kaira']) if (!(id in map)) map[id] = structuredClone(map['siege-bosses']);
          delete map['siege-bosses'];
        }
        delete map.maintenance;
      }
    }
  }
  if (from < 7) {
    data.castBar = { ...(data.castBar || {}), on: false };
    data.tracker = true;
  }
  if (from < 8 && data.hideInGameMenus === true) data.captureAdmin = true;
  if (from < 11) {
    const hk = data.hotkeys || {};
    const mine = accelKey(hk.map);
    if (mine && Object.entries(hk).some(([k, v]) => k !== 'map' && accelKey(v) === mine)) data.hotkeys = { ...hk, map: '' };
  }
  if (from < 12 && data.map?.pets?.tracked === true) data.map = { ...data.map, pets: { ...data.map.pets, tracked: false } };
  if (from < 12 && data.map?.follow === false) data.map = { ...data.map, follow: true };
  if (from < 13) data.hideWhenGameClosed = true;
  if (from < 14 && data.chars && typeof data.chars === 'object') data.chars = { ...data.chars, hideInCombat: false };
  if (from < 14) data.controlMode = 'unknown';
  if (from < 15 && data.ring && typeof data.ring === 'object') data.ring = { ...data.ring, follow: true };
  if (from < 16) {
    data.columns = { ...(data.columns || {}), uptime: (data.meterStyle || 'classic') === 'classic' };
    const kept = data.styleParts;
    if (kept && typeof kept === 'object') {
      for (const [style, look] of Object.entries(kept)) if (look?.columns && typeof look.columns === 'object') kept[style] = { ...look, columns: { ...look.columns, uptime: style === 'classic' } };
    }
  }
  if (from < 17) {
    data.showGroupTotal = (data.meterStyle || 'classic') === 'classic';
    const kept = data.styleParts;
    if (kept && typeof kept === 'object') {
      for (const [style, look] of Object.entries(kept)) if (look && typeof look === 'object' && typeof look.showGroupTotal !== 'boolean') kept[style] = { ...look, showGroupTotal: style === 'classic' };
    }
  }
  if (from < 18 && !Object.keys(data.themeColors || {}).length) {
    const mine = Object.fromEntries(COLOR_KEYS.map((k) => [k, data[k]]));
    if (COLOR_KEYS.some((k) => mine[k] !== DEFAULTS[k])) data.themeColors = { [enums.theme.includes(data.theme) ? data.theme : 'dark']: mine };
  }
  if (from < 19) {
    const ev = data.events;
    if (ev && typeof ev === 'object') {
      for (const k of ['reminders', 'show']) {
        const map = ev[k];
        if (!map || typeof map !== 'object' || !Object.hasOwn(map, 'wb-2600068')) continue;
        if (!Object.hasOwn(map, 'argo-spirit-king')) map['argo-spirit-king'] = structuredClone(map['wb-2600068']);
        delete map['wb-2600068'];
      }
    }
  }
  if (from < 20 && saved && typeof saved === 'object' && !(saved.alerts && typeof saved.alerts === 'object')) {
    const cb = saved.castBar && typeof saved.castBar === 'object' ? saved.castBar : null;
    const al = (data.alerts && typeof data.alerts === 'object') ? data.alerts : (data.alerts = {});
    if (cb) {
      for (const k of ['lowHp', 'lowHpSound', 'combatOnly']) if (typeof cb[k] === 'boolean') al[k] = cb[k];
      if ([20, 30, 40, 50].includes(cb.lowHpBelow)) al.lowHpBelow = cb.lowHpBelow;
      if (cb.on === true) al.on = true;
      if (Number.isFinite(cb.volume) && cb.volume >= 0 && cb.volume <= 1) al.volume = cb.volume;
    }
  }
  if (from < 21) {
    if (data.maxRows === 8) data.maxRows = 10;
    if (data.castBar && typeof data.castBar === 'object' && data.castBar.most === 2) data.castBar.most = 3;
  }
  if (from < 22 && data.ring && typeof data.ring === 'object' && Array.isArray(data.ring.known) && Array.isArray(data.ring.zones) && data.ring.zones.length) {
    const sizes = data.ring.zones.map((z) => (z && Number.isFinite(z.rangeM) ? { r: z.rangeM, flip: z.flip === true } : null)).filter(Boolean);
    data.ring.known = data.ring.known.filter((k) => k && Number.isFinite(k.rangeM) && sizes.some((z) => z.flip === (k.flip === true) && Math.abs(k.rangeM / z.r - 1) <= 0.06));
  }
  if (data.pets && typeof data.pets === 'object' && 'locked' in data.pets) { const { locked, ...rest } = data.pets; data.pets = locked === true ? { ...rest, clickThrough: true } : rest; }
  if (data.chars && typeof data.chars === 'object' && 'frame' in data.chars) { const { frame, ...rest } = data.chars; data.chars = frame === false && rest.style !== 'text' ? { ...rest, style: 'text' } : rest; }
  return data;
}
function accelKey(a) {
  const alias = { control: 'ctrl', cmdorctrl: 'ctrl', commandorcontrol: 'ctrl', option: 'alt' };
  return String(a || '').split('+').map((x) => x.trim().toLowerCase()).filter(Boolean).map((x) => alias[x] || x).sort().join('+');
}

const BACKUP = 'settings.backup.json';
const sleep = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {  } };
const stamp = (t = new Date()) => t.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
function readSettings(file, tries = 10) {
  let text = null;
  for (let i = 0; ; i++) {
    try { text = fs.readFileSync(file, 'utf8'); break; } catch (e) {
      if (e.code === 'ENOENT') return { missing: true };
      if (i + 1 >= tries) return { unreadable: e.code || String(e.message || e).slice(0, 60) };
      sleep(100);
    }
  }
  try {
    const saved = JSON.parse(text.replace(/^\uFEFF/, ''));
    return plain(saved) ? { saved, text } : { broken: true };
  } catch { return { broken: true }; }
}
function writeReplace(file, text) {
  const tmp = file + '.tmp';
  try {
    const buf = Buffer.from(text, 'utf8');
    const fd = fs.openSync(tmp, 'w');
    try {
      for (let off = 0; off < buf.length;) off += fs.writeSync(fd, buf, off, buf.length - off);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); return; } catch (e) {
        if (i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
        sleep(60 + i * 30);
      }
    }
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {  }
    throw e;
  }
}

class Settings {
  constructor(dir, { log } = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'settings.json');
    this.backupFile = path.join(dir, BACKUP);
    this.log = typeof log === 'function' ? log : () => {};
    this.data = structuredClone(DEFAULTS);
    this.version = VERSION;
    this.extra = {};
    this.held = null;
    this.beforeReset = null;
    this._timer = null;
    this._retry = null;
    this._tries = 0;
    this._heldTries = 0;
    const got = readSettings(this.file);
    if (got.saved) {
      this.use(got.saved);
      this.keepCopy((Number(got.saved.settingsVersion) || 0) < VERSION ? this.text() : got.text);
    } else if (got.unreadable) {
      this.held = [];
      const b = readSettings(this.backupFile, 1);
      if (b.saved) this.use(b.saved);
      this.log('warn', `settings.json couldn't be read (${got.unreadable}): ${b.saved ? 'its copy from the last start is used' : 'the usual settings are used'} meanwhile; your changes go on it once it can be read`);
    } else if (got.broken) {
      const aside = path.join(dir, `settings.broken-${stamp()}.json`);
      let kept = false;
      try { fs.copyFileSync(this.file, aside); kept = true; } catch {  }
      const b = readSettings(this.backupFile, 1);
      if (b.saved) { this.use(b.saved); this.save(); }
      this.log('warn', `settings.json was broken${kept ? ` (kept as ${path.basename(aside)})` : ''}: ${b.saved ? 'your settings came back from their copy from the last start' : 'no copy of them: the usual settings'}`);
    }
  }
  use(saved) {
    this.gen = (this.gen || 0) + 1;
    const from = Number(saved.settingsVersion) || 0;
    this.data = migrate(merge(structuredClone(DEFAULTS), sanitizePatch(saved)), from, saved);
    if (typeof saved.castBar?.lands !== 'boolean') this.data.castBar = { ...this.data.castBar, lands: false };
    const tn = saved.trackNotices && typeof saved.trackNotices === 'object' ? saved.trackNotices : {};
    if (typeof tn.sound !== 'boolean') this.data.trackNotices = { ...this.data.trackNotices, sound: this.data.events?.sound !== false };
    if (!Number.isFinite(tn.volume)) this.data.trackNotices = { ...this.data.trackNotices, volume: this.data.events?.volume ?? DEFAULTS.trackNotices.volume };
    const DMG_SORTS = ['dps', 'total', 'share', 'cur', 'adps', 'crit', 'max', 'stagger', 'uptime'];
    if (typeof saved.sort === 'string' && DMG_SORTS.includes(saved.sort) && !(saved.sortBy && typeof saved.sortBy === 'object' && saved.sortBy.damage)) {
      this.data.sortBy = { ...this.data.sortBy, damage: { key: saved.sort, asc: false } };
    }
    this.version = Number.isInteger(from) && from > VERSION && from <= VERSION + 100 ? from : VERSION;
    this.extra = {};
    for (const [k, v] of Object.entries(saved)) if (!Object.hasOwn(DEFAULTS, k) && k !== 'settingsVersion' && k !== '__proto__' && !DROPPED.has(k)) this.extra[k] = v;
  }
  keepCopy(text) {
    try {
      let same = false;
      try { same = fs.readFileSync(this.backupFile, 'utf8') === text; } catch {  }
      if (!same) writeReplace(this.backupFile, text);
      return true;
    } catch { return false; }
  }
  get() { return this.data; }
  set(patch) {
    const clean = themeColorsSwitch(this.data, styleSwitch(this.data, sanitizePatch(patch)));
    this.data = applyPatch(this.data, clean);
    if (this.held) this.held.push(clean);
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.save(), 300);
    return this.data;
  }
  reset() {
    this.beforeReset = structuredClone(this.data);
    try { writeReplace(path.join(this.dir, 'settings.before-reset.json'), this.text()); } catch {  }
    this.data = merge(structuredClone(DEFAULTS), this.kept());
    this.held = null;
    this.save();
    return this.data;
  }
  undoReset() {
    if (!this.beforeReset) return null;
    this.data = merge(this.beforeReset, this.kept());
    this.beforeReset = null;
    this.save();
    return this.data;
  }
  kept() {
    const out = {};
    for (const k of ['bounds', 'screens', 'streamOverlayKey', 'streamOverlayPort', 'controlMode', 'gameAdmin', 'lastServer']) out[k] = structuredClone(this.data[k]);
    const ring = this.data.ring || {};
    out.ring = { rot: ring.rot ?? null, rangeM: ring.rangeM ?? DEFAULTS.ring.rangeM, bounds: structuredClone(ring.bounds ?? null), flip: ring.flip === true, how: ring.how ?? null, known: structuredClone(ring.known ?? []), zones: structuredClone(ring.zones ?? []) };
    if (ring.screen) out.ring.screen = structuredClone(ring.screen);
    return out;
  }
  text() { return JSON.stringify({ ...this.extra, ...this.data, settingsVersion: this.version }, null, 2); }
  save() {
    clearTimeout(this._timer);
    this._timer = null;
    if (this.held) {
      const got = readSettings(this.file, 1);
      if (got.unreadable) {
        if (got.unreadable === 'EBUSY' || ++this._heldTries <= 12) { this.later(); return false; }
        this.held = null;
        this.log('warn', `settings.json still couldn't be read (${got.unreadable}): your settings as they are now are written over it`);
      } else {
        const changes = this.held;
        this.held = null;
        if (got.saved) {
          this.use(got.saved);
          for (const c of changes) this.data = merge(this.data, c);
          this.log('info', 'settings.json can be read again: your changes since the start are on it now');
        } else if (got.broken) {
          try { fs.copyFileSync(this.file, path.join(this.dir, `settings.broken-${stamp()}.json`)); } catch {  }
        }
      }
    }
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      writeReplace(this.file, this.text());
      this._tries = 0;
      return true;
    } catch (e) {
      if (!this._tries) this.log('warn', `settings.json couldn't be saved (${e.code || String(e.message || e).slice(0, 60)}): tried again in a few seconds`);
      this.later();
      return false;
    }
  }
  later() {
    if (this._retry || this._tries >= 12) return;
    this._tries++;
    this._retry = setTimeout(() => { this._retry = null; this.save(); }, 5000);
    this._retry.unref?.();
  }
}

function applyPatch(data, clean) {
  const out = merge(data, clean);
  if (plain(clean?.styleParts)) out.styleParts = structuredClone(clean.styleParts);
  return out;
}
function merge(a, b) {
  const out = Array.isArray(a) ? [...a] : { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && a && typeof a[k] === 'object' && a[k] !== null && !Array.isArray(a[k])) out[k] = merge(a[k], v);
    else out[k] = v;
  }
  return out;
}

const enums = {
  captureMode: ['auto', 'npcap', 'raw'], theme: ['dark', 'daeva', 'glass', 'light', 'contrast'],
  barStyle: ['gradient', 'solid', 'minimal'], meterStyle: ['classic', 'compact', 'bars', 'two'], colorBy: ['class', 'role', 'accent', 'custom'],
  numberFormat: ['short', 'full'], scope: ['party', 'all'], classDisplay: ['short', 'icon'],
  anchor: ['none', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'right-center', 'left-center'],
  tab: ['damage', 'healing', 'taken'], controlMode: ['unknown', 'aion2', 'aion1'], gameAdmin: ['unknown', 'yes', 'no'],
  historyMode: ['count', 'size', 'off'],
};
const PIECE_STYLES = { events: ['window', 'text'], castBar: ['window', 'bars'], pets: ['window', 'bars'], chars: ['window', 'text'], alerts: ['window', 'bars'], abyss: ['window', 'text'] };
const ranges = { idleSeconds:[3,20], bossIdleSeconds:[10,120], keepFights:[1,10000], keepFightsMB:[10,5000], opacity:[0.2,1], scale:[0.7,1.6], fontSize:[10,18], rowHeight:[18,36], maxRows:[1,24], updatesPerSecond:[1,20] };
const whole = new Set(['updatesPerSecond', 'keepFights', 'keepFightsMB']);
const color = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const REGIONS = ['auto', 'KR', 'TW', 'NA-E', 'NA-W', 'EU', 'LATAM', 'ASIA'];
const EVENT_TABS = ['next', 'shugo', 'dimensions', 'bosses', 'world', 'abyss', 'arena', 'resets'];
const CHAR_CURRENCIES = ['kina', 'boundKina', 'abyss', 'oath', 'pass', 'phantasmal', 'centuryroot', 'enhance', 'voucher', 'odyle', 'shugo', 'invasion', 'nightmare', 'awakening'];
const REMINDER_MODES = ['off', 'once', 'daily', 'weekly', 'always'];
const eventId = v => typeof v === 'string' && /^[a-z0-9-]{1,40}$/.test(v);
const clampTo = (v, lo, hi, round) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, round ? Math.round(v) : v)) : undefined);
function boundsOf(v, minW, minH) {
  if (v === null) return null;
  if (plain(v) && ['x','y','width','height'].every(n => Number.isFinite(v[n])) && Math.abs(v.x) <= 100000 && Math.abs(v.y) <= 100000 && v.width >= minW && v.width <= 16000 && v.height >= minH && v.height <= 16000) return Object.fromEntries(['x','y','width','height'].map(n => [n, Math.round(v[n])]));
  return undefined;
}
const TAB_COLUMNS = {
  damage: ['dps', 'rdps', 'cur', 'total', 'share', 'stagger', 'uptime', 'cp', 'ep', 'ping'],
  healing: ['hps', 'total', 'share', 'over', 'uptime', 'cp', 'ep', 'ping'],
  taken: ['dtps', 'total', 'deaths', 'cp', 'ep', 'ping'],
};
const columnName = v => v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 12).trim();
const plain = v => v && typeof v === 'object' && !Array.isArray(v);
const STYLE_PARTS = ['meterFrame', 'showTabs', 'showColNames', 'showFooter', 'showGroupTotal', 'columns', 'showCombatPower', 'showEquipmentPower', 'showPartyPingLevel', 'showStagger'];
const PLAIN_PARTS = { showColNames: false, showFooter: false, showGroupTotal: false, showCombatPower: false, showEquipmentPower: false, showPartyPingLevel: false, showStagger: false };
const STYLE_LOOKS = {
  classic: Object.fromEntries(STYLE_PARTS.map((n) => [n, DEFAULTS[n]])),
  compact: { ...PLAIN_PARTS, meterFrame: true, showTabs: false, columns: { dps: true, total: false, share: true, current: false, overheal: false, uptime: false, rdps: false } },
  bars: { ...PLAIN_PARTS, meterFrame: false, showTabs: false, columns: { dps: true, total: false, share: false, current: false, overheal: false, uptime: false, rdps: false } },
  two: { ...PLAIN_PARTS, meterFrame: true, showTabs: true, columns: { dps: true, total: false, share: true, current: false, overheal: false, uptime: false, rdps: false } },
};
function styleSwitch(before, clean) {
  const to = clean.meterStyle, from = before.meterStyle || 'classic';
  const has = (v) => plain(v) && Object.keys(v).length > 0;
  const restore = plain(clean.styleParts);
  if (!to || to === from) return clean;
  const kept = before.styleParts?.[to];
  const look = structuredClone(has(kept) ? kept : STYLE_LOOKS[to]);
  const own = Object.fromEntries(STYLE_PARTS.filter((n) => Object.hasOwn(clean, n)).map((n) => [n, clean[n]]));
  if (restore) return { ...clean, ...look, ...own };
  const left = Object.fromEntries(STYLE_PARTS.map((n) => [n, structuredClone(before[n])]));
  return { ...clean, ...look, ...own, styleParts: { ...before.styleParts, [from]: left } };
}
const THEME_COLORS = {
  dark: { backgroundColor: '#0f1116', textColor: '#e9ecf2', secondaryColor: '#9aa3b3' },
  daeva: { backgroundColor: '#0e141d', textColor: '#e6ebf1', secondaryColor: '#93a0b2' },
  glass: { backgroundColor: '#080a0e', textColor: '#f2f4f8', secondaryColor: '#b3bac7' },
  light: { backgroundColor: '#f4f5f8', textColor: '#1b1e25', secondaryColor: '#5d6472' },
  contrast: { backgroundColor: '#000000', textColor: '#ffffff', secondaryColor: '#d0d4dc' },
};
const COLOR_KEYS = ['backgroundColor', 'textColor', 'secondaryColor'];
function themeColorsSwitch(before, clean) {
  const theme = enums.theme.includes(clean.theme) ? clean.theme : enums.theme.includes(before.theme) ? before.theme : 'dark';
  const kept = before.themeColors || {};
  const picked = COLOR_KEYS.filter((k) => Object.hasOwn(clean, k));
  if (picked.length) {
    const now = { ...THEME_COLORS[theme], ...kept[theme], ...Object.fromEntries(COLOR_KEYS.map((k) => [k, before[k]])) };
    for (const k of picked) now[k] = clean[k];
    return { ...clean, themeColors: { ...clean.themeColors, [theme]: now } };
  }
  const swapped = Object.hasOwn(clean, 'theme') && clean.theme !== before.theme;
  const turnedOn = clean.customColors === true && before.customColors !== true;
  if (!swapped && !turnedOn) return clean;
  const theirs = { ...kept, ...clean.themeColors }[theme];
  return { ...clean, ...THEME_COLORS[theme], ...theirs };
}
const SOUND_KINDS = ['cast', 'lowhp', 'mech', 'notice', 'track', 'system'];
const SOUND_EXTS = ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'webm'];
const SOUND_NAME = new RegExp(`^(${SOUND_KINDS.join('|')})-[0-9a-f]{12}\\.([a-z0-9]{2,5})$`);
function soundFileName(file, kind) {
  const m = SOUND_NAME.exec(file);
  return !!m && (kind == null || m[1] === kind) && SOUND_EXTS.includes(m[2]);
}

function sanitizePatch(patch) {
  const out = {};
  if (!plain(patch)) return out;
  for (const k of Object.keys(DEFAULTS)) {
    if (!Object.hasOwn(patch, k)) continue;
    const v = patch[k];
    if (typeof DEFAULTS[k] === 'boolean') { if (typeof v === 'boolean') out[k] = v; }
    else if (enums[k]) { if (enums[k].includes(v)) out[k] = v; }
    else if (ranges[k]) { if (Number.isFinite(v)) out[k] = Math.max(ranges[k][0], Math.min(ranges[k][1], whole.has(k) ? Math.round(v) : v)); }
    else if (['accent','backgroundColor','textColor','secondaryColor'].includes(k)) { if (color(v)) out[k] = v.toLowerCase(); }
    else if (k === 'streamOverlayKey') { if (typeof v === 'string' && (v === '' || /^[0-9a-f]{32}$/.test(v))) out[k] = v; }
    else if (k === 'streamOverlayPort') { if (Number.isInteger(v) && (v === 0 || (v >= 1024 && v <= 65535))) out[k] = v; }
    else if (k === 'bounds') {
      if (v === null) out[k] = null;
      else if (plain(v) && ['x','y','width','height'].every(n => Number.isFinite(v[n])) && Math.abs(v.x) <= 100000 && Math.abs(v.y) <= 100000 && v.width >= 200 && v.width <= 16000 && v.height >= 60 && v.height <= 16000) out[k] = Object.fromEntries(['x','y','width','height'].map(n => [n, Math.round(v[n])]));
    } else if (k === 'columns' && plain(v)) {
      out[k] = {}; for (const name of Object.keys(DEFAULTS.columns)) if (typeof v[name] === 'boolean') out[k][name] = v[name];
    } else if (k === 'themeColors' && plain(v)) {
      out[k] = {};
      for (const theme of enums.theme) {
        if (!plain(v[theme])) continue;
        const o = {}; for (const name of COLOR_KEYS) if (color(v[theme][name])) o[name] = v[theme][name].toLowerCase();
        if (COLOR_KEYS.every((name) => o[name])) out[k][theme] = o;
      }
    } else if (k === 'styleParts' && plain(v)) {
      out[k] = {};
      for (const style of enums.meterStyle) if (plain(v[style])) out[k][style] = sanitizePatch(Object.fromEntries(STYLE_PARTS.filter((n) => Object.hasOwn(v[style], n)).map((n) => [n, v[style][n]])));
    } else if (k === 'columnOrder' && (plain(v) || Array.isArray(v))) {
      out[k] = {};
      for (const [tab, keys] of Object.entries(TAB_COLUMNS)) {
        const list = Array.isArray(v) ? v : v[tab];
        if (Array.isArray(list)) out[k][tab] = [...new Set(list.filter(x => keys.includes(x)))];
      }
    } else if (k === 'columnNames' && plain(v)) {
      const flat = Object.values(v).some(x => typeof x === 'string');
      out[k] = {};
      for (const [tab, keys] of Object.entries(TAB_COLUMNS)) {
        const src = flat ? v : v[tab];
        if (!plain(src)) continue;
        out[k][tab] = {};
        for (const name of keys) if (typeof src[name] === 'string') out[k][tab][name] = columnName(src[name]);
      }
    } else if (k === 'hotkeys' && plain(v)) {
      out[k] = {}; for (const name of Object.keys(DEFAULTS.hotkeys)) if (typeof v[name] === 'string' && v[name].length <= 80 && !/[\u0000-\u001f]/.test(v[name])) out[k][name] = v[name];
    } else if (k === 'sortBy' && plain(v)) {
      out[k] = {}; const keys = { damage:['dps','rdps','total','share','cur','adps','crit','max','stagger','uptime','name'], healing:['hps','total','share','over','uptime','name'], taken:['dtps','total','deaths','name'] };
      for (const name of Object.keys(keys)) if (plain(v[name]) && keys[name].includes(v[name].key) && typeof v[name].asc === 'boolean') out[k][name] = { key:v[name].key, asc:v[name].asc };
    } else if (k === 'classColors' && plain(v)) { out[k] = {}; for (let id = 11; id <= 19; id++) if (color(v[id])) out[k][id] = v[id].toLowerCase(); }
    else if (k === 'trackerBounds') { const b = boundsOf(v, 260, 120); if (b !== undefined) out[k] = b; }
    else if (k === 'mapBounds') { const b = boundsOf(v, 240, 200); if (b !== undefined) out[k] = b; }
    else if (k === 'screens') { const c = PieceScreens.clean(v); if (c !== undefined) out[k] = c; }
    else if (k === 'map' && plain(v)) {
      const o = {};
      for (const name of ['on', 'follow', 'clickThrough', 'frame']) if (typeof v[name] === 'boolean') o[name] = v[name];
      if (Number.isInteger(v.zone) && v.zone >= 0 && v.zone < 10000000) o.zone = v.zone;
      if (Array.isArray(v.show)) o.show = [...new Set(v.show.filter((x) => typeof x === 'string' && /^[a-z0-9_-]{1,40}$/.test(x)))].slice(0, 80);
      if (plain(v.pick)) {
        const p = {};
        for (const [kind, list] of Object.entries(v.pick).slice(0, 80)) {
          if (!/^[a-z0-9_-]{1,40}$/.test(kind) || !Array.isArray(list)) continue;
          p[kind] = [...new Set(list.filter((x) => (kind === 'pets' ? Number.isInteger(x) && x >= 1 && x <= 20000 : typeof x === 'string' && x.length >= 1 && x.length <= 80 && !/[\u0000-\u001f\u007f-\u009f]/.test(x))))].slice(0, 2000);
        }
        o.pick = p;
      }
      if (plain(v.pets)) {
        const p = {};
        for (const name of ['tracked', 'open']) if (typeof v.pets[name] === 'boolean') p[name] = v.pets[name];
        if (Array.isArray(v.pets.kinds)) p.kinds = [...new Set(v.pets.kinds.filter((x) => typeof x === 'string' && /^[A-Za-z]{1,20}$/.test(x)))].slice(0, 10);
        o.pets = p;
      }
      for (const [name, lo, hi] of [['opacity', 0.3, 1], ['scale', 0.7, 1.6]]) { const x = clampTo(v[name], lo, hi, false); if (x !== undefined) o[name] = x; }
      { const x = clampTo(v.rate, 5, 20, true); if (x !== undefined) o.rate = x; }
      out[k] = o;
    }
    else if (k === 'chars' && plain(v)) {
      const o = {};
      for (const name of ['on', 'open', 'hideInCombat', 'frame', 'clickThrough', 'title', 'resetRemind']) if (typeof v[name] === 'boolean') o[name] = v[name];
      if (PIECE_STYLES.chars.includes(v.style)) o.style = v.style;
      if (Array.isArray(v.show)) o.show = [...new Set(v.show.filter((x) => CHAR_CURRENCIES.includes(x)))].slice(0, CHAR_CURRENCIES.length);
      if (v.at === null) o.at = null;
      else if (plain(v.at) && Number.isFinite(v.at.x) && Number.isFinite(v.at.y) && Math.abs(v.at.x) <= 100000 && Math.abs(v.at.y) <= 100000) o.at = { x: Math.round(v.at.x), y: Math.round(v.at.y) };
      for (const [name, lo, hi] of [['scale', 0.6, 1.6], ['opacity', 0.3, 1]]) { const x = clampTo(v[name], lo, hi, false); if (x !== undefined) o[name] = x; }
      out[k] = o;
    }
    else if (k === 'abyss' && plain(v)) {
      const o = {};
      for (const name of ['on', 'clickThrough', 'title', 'rank', 'points', 'kills', 'deaths', 'assists', 'next']) if (typeof v[name] === 'boolean') o[name] = v[name];
      if (PIECE_STYLES.abyss.includes(v.style)) o.style = v.style;
      if (v.at === null) o.at = null;
      else if (plain(v.at) && Number.isFinite(v.at.x) && Number.isFinite(v.at.y) && Math.abs(v.at.x) <= 100000 && Math.abs(v.at.y) <= 100000) o.at = { x: Math.round(v.at.x), y: Math.round(v.at.y) };
      for (const [name, lo, hi] of [['scale', 0.6, 1.6], ['opacity', 0.3, 1]]) { const x = clampTo(v[name], lo, hi, false); if (x !== undefined) o[name] = x; }
      out[k] = o;
    }
    else if (k === 'lastServer') { if (Number.isInteger(v) && (v === 0 || (v >= 1000 && v <= 2999))) out[k] = v; }
    else if (k === 'track') { if (Array.isArray(v)) out[k] = [...new Set(v.filter((c) => Number.isInteger(c) && c >= 1_000_000 && c <= 9_999_999))].slice(0, TRACK_MAX); }
    else if (k === 'events' && plain(v)) {
      const o = {};
      if (REGIONS.includes(v.region)) o.region = v.region;
      if (['auto', '12', '24'].includes(v.clock)) o.clock = v.clock;
      if (EVENT_TABS.includes(v.tab)) o.tab = v.tab;
      if (['top', 'center', 'meter', 'custom'].includes(v.toastPlace)) o.toastPlace = v.toastPlace;
      if (PIECE_STYLES.events.includes(v.style)) o.style = v.style;
      if (PIECE_STYLES.events.includes(v.toastStyle)) o.toastStyle = v.toastStyle;
      if (v.toastAt === null) o.toastAt = null;
      else if (plain(v.toastAt) && Number.isFinite(v.toastAt.x) && Number.isFinite(v.toastAt.y) && Math.abs(v.toastAt.x) <= 100000 && Math.abs(v.toastAt.y) <= 100000) o.toastAt = { x: Math.round(v.toastAt.x), y: Math.round(v.toastAt.y), at: v.toastAt.at === 'bottom' ? 'bottom' : 'top' };
      for (const name of ['clickThrough', 'quietInDungeons', 'whenClosed', 'sound', 'keep', 'remind', 'autoHeight']) if (typeof v[name] === 'boolean') o[name] = v[name];
      for (const [name, lo, hi, round] of [['opacity', 0.3, 1, false], ['krGroup', 1, 3, true], ['lead', 1, 1440, true], ['volume', 0, 1, false], ['maxRows', 3, 24, true], ['scale', 0.7, 1.6, false], ['toastScale', 0.6, 1.6, false]]) { const x = clampTo(v[name], lo, hi, round); if (x !== undefined) o[name] = x; }
      if (plain(v.krGroups)) {
        o.krGroups = {};
        for (const [id, g] of Object.entries(v.krGroups).slice(0, 64)) {
          const s = Number(id), x = clampTo(g, 1, 3, true);
          if (Number.isInteger(s) && s >= 1000 && s <= 2999 && x !== undefined) o.krGroups[String(s)] = x;
        }
      }
      if (plain(v.show)) { o.show = {}; for (const [id, on] of Object.entries(v.show).slice(0, 200)) if (eventId(id) && typeof on === 'boolean') o.show[id] = on; }
      if (plain(v.reminders)) {
        o.reminders = {};
        for (const [id, r] of Object.entries(v.reminders).slice(0, 200)) {
          if (!eventId(id) || !plain(r)) continue;
          const x = {};
          if (REMINDER_MODES.includes(r.mode)) x.mode = r.mode;
          for (const name of ['before', 'start']) if (typeof r[name] === 'boolean') x[name] = r[name];
          if (r.lead !== undefined) { const m = clampTo(r.lead, 0, 1440, true); if (m !== undefined) x.lead = m; }
          o.reminders[id] = x;
        }
      }
      out[k] = o;
    } else if (k === 'ring' && plain(v)) {
      const o = {};
      if (typeof v.on === 'boolean') o.on = v.on;
      if (v.rot === null) o.rot = null;
      else if (Number.isFinite(v.rot) && Math.abs(v.rot) <= 7) o.rot = Math.atan2(Math.sin(v.rot), Math.cos(v.rot));
      const r = clampTo(v.rangeM, 10, 2000, false);
      if (r !== undefined) o.rangeM = Math.round(r * 10) / 10;
      if ('bounds' in v) { const b = boundsOf(v.bounds, 60, 60); if (b !== undefined) o.bounds = b; }
      if (v.screen === null) o.screen = null;
      else if (plain(v.screen)) {
        const b = boundsOf(v.screen, 1, 1), sc = clampTo(v.screen.scale, 0.5, 5, false);
        if (b && sc !== undefined) o.screen = { ...b, scale: Math.round(sc * 1000) / 1000, id: typeof v.screen.id === 'string' && /^-?\d{1,24}$/.test(v.screen.id) ? v.screen.id : '' };
      }
      if (typeof v.flip === 'boolean') o.flip = v.flip;
      if (typeof v.follow === 'boolean') o.follow = v.follow;
      if (v.how === null || v.how === 'learned' || v.how === 'walked') o.how = v.how;
      if (Array.isArray(v.known)) {
        o.known = v.known.filter((x) => plain(x) && Number.isFinite(x.rot) && Math.abs(x.rot) <= 7 && Number.isFinite(x.rangeM) && x.rangeM >= 10 && x.rangeM <= 2000)
          .slice(0, 4).map((x) => ({ rot: Math.atan2(Math.sin(x.rot), Math.cos(x.rot)), rangeM: Math.round(x.rangeM * 10) / 10, flip: x.flip === true }));
      }
      if (Array.isArray(v.zones)) {
        const seen = new Set();
        o.zones = v.zones.filter((x) => plain(x) && Number.isInteger(x.map) && x.map > 0 && x.map < 1e9 && Number.isFinite(x.rot) && Math.abs(x.rot) <= 7 && Number.isFinite(x.rangeM) && x.rangeM >= 10 && x.rangeM <= 2000 && !seen.has(x.map) && seen.add(x.map))
          .slice(0, 64).map((x) => ({ map: x.map, rot: Math.atan2(Math.sin(x.rot), Math.cos(x.rot)), rangeM: Math.round(x.rangeM * 10) / 10, flip: x.flip === true }));
      }
      out[k] = o;
    } else if (k === 'hud' && plain(v)) {
      const o = {};
      if (typeof v.snap === 'boolean') o.snap = v.snap;
      if ([0, 8, 16, 32].includes(v.grid)) o.grid = v.grid;
      if (v.panel === null) o.panel = null;
      else if (plain(v.panel) && Number.isFinite(v.panel.x) && Number.isFinite(v.panel.y) && Math.abs(v.panel.x) <= 100000 && Math.abs(v.panel.y) <= 100000) o.panel = { x: Math.round(v.panel.x), y: Math.round(v.panel.y) };
      out[k] = o;
    } else if (k === 'sounds' && plain(v)) {
      const o = {};
      for (const name of SOUND_KINDS) {
        if (!Object.hasOwn(v, name)) continue;
        const x = v[name];
        if (x === null) o[name] = null;
        else if (plain(x) && typeof x.file === 'string' && soundFileName(x.file, name) && typeof x.name === 'string' && x.name.length <= 160) o[name] = { file: x.file, name: x.name };
      }
      out[k] = o;
    } else if (k === 'trackNotices' && plain(v)) {
      const o = {};
      if (['events', 'custom'].includes(v.place)) o.place = v.place;
      if (v.at === null) o.at = null;
      else if (plain(v.at) && Number.isFinite(v.at.x) && Number.isFinite(v.at.y) && Math.abs(v.at.x) <= 100000 && Math.abs(v.at.y) <= 100000) o.at = { x: Math.round(v.at.x), y: Math.round(v.at.y), at: v.at.at === 'bottom' ? 'bottom' : 'top' };
      const x = clampTo(v.scale, 0.6, 1.6, false);
      if (x !== undefined) o.scale = x;
      if (PIECE_STYLES.events.includes(v.style)) o.style = v.style;
      for (const name of ['on', 'sound']) if (typeof v[name] === 'boolean') o[name] = v[name];
      const vol = clampTo(v.volume, 0, 1, false);
      if (vol !== undefined) o.volume = vol;
      out[k] = o;
    } else if (k === 'castBar' && plain(v)) {
      const o = {};
      for (const name of ['on', 'name', 'time', 'target', 'lethal', 'warnings', 'sound', 'pingEarly', 'lands', 'combatOnly']) if (typeof v[name] === 'boolean') o[name] = v[name];
      if (['all', 'meAoe', 'me'].includes(v.show)) o.show = v.show;
      if (['cast', 'hit'].includes(v.soundAt)) o.soundAt = v.soundAt;
      const lead = clampTo(v.soundLead, 0, 1000, true);
      if (lead !== undefined) o.soundLead = lead;
      if (PIECE_STYLES.castBar.includes(v.style)) o.style = v.style;
      if ([1, 2, 3].includes(v.most)) o.most = v.most;
      for (const [name, lo, hi] of [['volume', 0, 1], ['scale', 0.6, 1.6], ['nameSize', 1, 2], ['targetSize', 1, 2], ['opacity', 0.3, 1]]) { const x = clampTo(v[name], lo, hi, false); if (x !== undefined) o[name] = x; }
      if ('bounds' in v) { const b = boundsOf(v.bounds, 160, 36); if (b !== undefined) o.bounds = b; }
      if (['group', 'separate'].includes(v.layout)) o.layout = v.layout;
      if (['down', 'across'].includes(v.dir)) o.dir = v.dir;
      if (Number.isFinite(v.gap) && v.gap >= 0 && v.gap <= 60) o.gap = Math.round(v.gap);
      if (Array.isArray(v.slots) && v.slots.length === 3 && v.slots.every((p) => p === null || (plain(p) && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= 100000 && Math.abs(p.y) <= 100000))) {
        o.slots = v.slots.map((p) => (p === null ? null : { x: Math.round(p.x), y: Math.round(p.y) }));
      }
      out[k] = o;
    }
    else if (k === 'pets' && plain(v)) {
      const o = {};
      for (const name of ['on', 'target', 'clickThrough', 'locked', 'minimap', 'untrackMaxed', 'shop', 'inDungeons']) if (typeof v[name] === 'boolean') o[name] = v[name];
      if (Array.isArray(v.track)) o.track = [...new Set(v.track.filter((id) => Number.isInteger(id) && id >= 1 && id <= 20000))].slice(0, PET_TRACK_MAX);
      for (const name of ['at', 'targetAt']) {
        const p = v[name];
        if (p === null) o[name] = null;
        else if (plain(p) && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= 100000 && Math.abs(p.y) <= 100000) o[name] = { x: Math.round(p.x), y: Math.round(p.y) };
      }
      for (const [name, lo, hi] of [['scale', 0.6, 1.6], ['targetScale', 0.6, 1.6], ['opacity', 0.3, 1], ['targetOpacity', 0.3, 1]]) { const x = clampTo(v[name], lo, hi, false); if (x !== undefined) o[name] = x; }
      { const x = clampTo(v.maxRows, 1, 30, true); if (x !== undefined) o.maxRows = x; }
      for (const name of ['style', 'targetStyle']) if (PIECE_STYLES.pets.includes(v[name])) o[name] = v[name];
      out[k] = o;
    }
    else if (k === 'alerts' && plain(v)) {
      const o = {};
      for (const name of ['on', 'combatOnly', 'lowHp', 'lowHpSound', 'mech', 'mechSound', 'dist']) if (typeof v[name] === 'boolean') o[name] = v[name];
      if ([20, 30, 40, 50].includes(v.lowHpBelow)) o.lowHpBelow = v.lowHpBelow;
      if (v.at === null) o.at = null;
      else if (plain(v.at) && Number.isFinite(v.at.x) && Number.isFinite(v.at.y) && Math.abs(v.at.x) <= 100000 && Math.abs(v.at.y) <= 100000) o.at = { x: Math.round(v.at.x), y: Math.round(v.at.y) };
      for (const [name, lo, hi] of [['volume', 0, 1], ['scale', 0.6, 1.6], ['opacity', 0.3, 1]]) { const x = clampTo(v[name], lo, hi, false); if (x !== undefined) o[name] = x; }
      if (PIECE_STYLES.alerts.includes(v.style)) o.style = v.style;
      out[k] = o;
    }
    else if (k === 'sysAlerts' && plain(v)) {
      const o = {};
      for (const name of ['show', 'invite', 'finder', 'friend', 'ready', 'sound']) if (typeof v[name] === 'boolean') o[name] = v[name];
      if (SYS_SECS.includes(v.secs)) o.secs = v.secs;
      const x = clampTo(v.volume, 0, 1, false);
      if (x !== undefined) o.volume = x;
      if (v.at === null) o.at = null;
      else if (plain(v.at) && Number.isFinite(v.at.x) && Number.isFinite(v.at.y) && Math.abs(v.at.x) <= 100000 && Math.abs(v.at.y) <= 100000) o.at = { x: Math.round(v.at.x), y: Math.round(v.at.y), at: v.at.at === 'bottom' ? 'bottom' : 'top' };
      const sc = clampTo(v.scale, 0.6, 1.6, false);
      if (sc !== undefined) o.scale = sc;
      out[k] = o;
    }
  }
  return out;
}
module.exports = { Settings, sanitizePatch, SOUND_KINDS, SOUND_EXTS, soundFileName };
