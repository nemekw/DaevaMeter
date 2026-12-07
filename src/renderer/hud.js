'use strict';
const { esc, applyTheme, t, UI } = DM;
const api = window.meter;
const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
let S = null;
let st = { tracking: false, gameRunning: false, display: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }, items: [] };
const boxes = new Map();
let sel = null;
let pickedN = 0;
const open = new Set(['meter']);
function openOnly(id) { open.clear(); if (id) open.add(id); }
let dirty = false;
let drag = null;
let pdrag = null;
let guides = [];
let alt = false;

const get = (path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), S);
function patchFor(path, value) {
  const keys = path.split('.');
  const out = {};
  let o = out;
  keys.forEach((k, i) => { if (i === keys.length - 1) o[k] = value; else { o[k] = {}; o = o[k]; } });
  return out;
}
async function set(path, value, own = false) {
  S = await api.invoke('set-settings', patchFor(path, value));
  if (!own) dirty = true;
  applyTheme(S, { solid: true, noScale: true, rest: true });
}
const snapOn = () => S?.hud?.snap !== false && !alt;
const gridPx = () => ([8, 16, 32].includes(S?.hud?.grid) ? S.hud.grid : S?.hud?.grid === 0 ? 0 : 16);

const NAMES = { meter: 'DPS Meter', tracker: 'Event Tracker', events: 'Reminders', track: 'Node notices', cast: 'Boss casts tracker', alerts: 'Alerts', ring: 'Minimap markers', pets: 'Pet Tracker', petTarget: 'Killed pet', map: 'Interactive map' };
NAMES.chars = 'Character panel';
NAMES.abyss = 'Abyss stats';
NAMES.sys = 'System alerts';
const partOf = (id) => (/^cast[12]$/.test(id) ? 'cast' : id);
function nameOf(id) {
  const m = /^cast([12]?)$/.exec(id);
  if (m && S?.castBar?.layout === 'separate') return t('Boss casts tracker {n}', { n: (Number(m[1]) || 0) + 1 });
  return t(NAMES[partOf(id)] || id);
}
const HANDLES = { xy: ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'], x: ['e', 'w'], scale: ['nw', 'ne', 'sw', 'se'] };

function isFar(id) {
  const b = boxes.get(id);
  if (!b) return false;
  return Math.min(b.x + b.w, window.innerWidth) - Math.max(b.x, 0) < 24 || Math.min(b.y + b.h, window.innerHeight) - Math.max(b.y, 0) < 16;
}
let farSaid = '[]';
function take(state) {
  if (!state || typeof state !== 'object') return;
  st = { ...st, ...state };
  const ox = st.display?.x || 0, oy = st.display?.y || 0;
  const seen = new Set();
  for (const it of Array.isArray(st.items) ? st.items : []) {
    if (!it || typeof it.id !== 'string' || ![it.x, it.y, it.w, it.h].every(Number.isFinite)) continue;
    seen.add(it.id);
    const was = boxes.get(it.id);
    const info = { size: HANDLES[it.size] ? it.size : 'xy', min: it.min || null, max: it.max || null, scale: Number(it.scale) || 1 };
    if (drag && drag.id === it.id && was) boxes.set(it.id, { ...was, ...info });
    else boxes.set(it.id, { x: it.x - ox, y: it.y - oy, w: it.w, h: it.h, ...info });
  }
  for (const id of [...boxes.keys()]) if (!seen.has(id)) { boxes.delete(id); if (drag?.id === id) drag = null; if (sel === id) sel = null; }
  const p = st.pick;
  if (p && typeof p.id === 'string' && NAMES[partOf(p.id)] && p.n !== pickedN && S) {
    pickedN = p.n;
    open.clear();
    sel = null;
    pick(p.id);
  }
  paint();
  syncWidths();
  const far = JSON.stringify([...boxes.keys()].filter(isFar));
  if (far !== farSaid) { farSaid = far; renderFar(); }
}
function renderFar() {
  const parts = [...new Set([...boxes.keys()].filter(isFar).map(partOf))];
  $('far').hidden = !parts.length;
  const host = $('farBtns');
  host.innerHTML = parts.map((id) => `<button class="btn small" data-bring="${esc(id)}">${esc(t(NAMES[id] || id))}</button>`).join('');
  host.querySelectorAll('[data-bring]').forEach((b) => {
    b.onclick = () => {
      dirty = true;
      for (const id of [...boxes.keys()].filter((k) => partOf(k) === b.dataset.bring && isFar(k))) api.invoke('hud-bring', id).catch(() => {});
    };
  });
}

function renderBoxes() {
  const host = $('boxes');
  const order = [...boxes.entries()].sort((a, b) => b[1].w * b[1].h - a[1].w * a[1].h);
  const seen = new Set();
  order.forEach(([id, b], i) => {
    seen.add(id);
    let el = host.querySelector(`.box[data-id="${id}"]`);
    if (!el) {
      el = document.createElement('div');
      el.className = 'box';
      el.dataset.id = id;
      el.innerHTML = '<span class="tag"><span class="nm"></span><small></small></span>';
      host.appendChild(el);
    }
    const hs = HANDLES[b.size].join(',');
    if (el.dataset.hs !== hs) {
      el.querySelectorAll('.hd').forEach((h) => h.remove());
      for (const h of HANDLES[b.size]) { const d = document.createElement('i'); d.className = `hd ${h}`; d.dataset.h = h; el.appendChild(d); }
      el.dataset.hs = hs;
    }
    el.style.left = `${Math.round(b.x)}px`;
    el.style.top = `${Math.round(b.y)}px`;
    el.style.width = `${Math.max(4, Math.round(b.w))}px`;
    el.style.height = `${Math.max(4, Math.round(b.h))}px`;
    el.style.zIndex = String(10 + i);
    el.classList.toggle('sel', id === sel);
    el.classList.toggle('low', b.y < 24);
    el.querySelector('.nm').textContent = nameOf(id);
    el.querySelector('small').textContent = b.size === 'scale' ? t('size {n}%', { n: Math.round(b.scale * (drag?.id === id && drag.k ? drag.k : 1) * 100) }) : `${Math.round(b.w)} × ${Math.round(b.h)}`;
  });
  host.querySelectorAll('.box').forEach((el) => { if (!seen.has(el.dataset.id)) el.remove(); });
  $('guides').innerHTML = guides.map(([a, v]) => `<i class="${a === 'x' ? 'v' : 'h'}" style="${a === 'x' ? 'left' : 'top'}:${Math.round(v)}px"></i>`).join('');
}

function drawGrid() {
  const c = $('grid');
  const dpr = window.devicePixelRatio || 1;
  const W = window.innerWidth, H = window.innerHeight;
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(6, 8, 12, 0.24)';
  g.fillRect(0, 0, W, H);
  const n = gridPx();
  if (n) {
    const lines = (every, style) => {
      g.beginPath();
      for (let x = every; x < W; x += every) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); }
      for (let y = every; y < H; y += every) { g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); }
      g.strokeStyle = style;
      g.lineWidth = 1;
      g.stroke();
    };
    lines(n, 'rgba(255, 255, 255, 0.05)');
    lines(n * 4, 'rgba(255, 255, 255, 0.07)');
  }
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#6fb3ff';
  g.globalAlpha = 0.3;
  g.strokeStyle = accent;
  g.beginPath();
  g.moveTo(Math.round(W / 2) + 0.5, 0); g.lineTo(Math.round(W / 2) + 0.5, H);
  g.moveTo(0, Math.round(H / 2) + 0.5); g.lineTo(W, Math.round(H / 2) + 0.5);
  g.stroke();
  g.globalAlpha = 1;
  for (const b of boxes.values()) {
    g.clearRect(b.x, b.y, b.w, b.h);
    g.fillStyle = 'rgba(0, 0, 0, 0.012)';
    g.fillRect(b.x, b.y, b.w, b.h);
  }
}
let painting = 0;
function paint() {
  if (painting) return;
  painting = requestAnimationFrame(() => { painting = 0; renderBoxes(); drawGrid(); });
}

const SNAP_PX = 6;
function snapLines(axis, skip) {
  const full = axis === 'x' ? window.innerWidth : window.innerHeight;
  const out = [0, full / 2, full];
  for (const [id, b] of boxes) {
    if (id === skip) continue;
    if (axis === 'x') out.push(b.x, b.x + b.w / 2, b.x + b.w);
    else out.push(b.y, b.y + b.h / 2, b.y + b.h);
  }
  return out;
}
const toGrid = (v) => { const g = gridPx(); return g ? Math.round(v / g) * g : Math.round(v); };
function snapEdge(v, axis, skip) {
  if (!snapOn()) return Math.round(v);
  let best = null;
  for (const l of snapLines(axis, skip)) { const d = Math.abs(l - v); if (d <= SNAP_PX && (!best || d < best.d)) best = { d, l }; }
  if (best) { guides.push([axis, best.l]); return Math.round(best.l); }
  return toGrid(v);
}
function snapSide(p, size, axis, skip) {
  if (!snapOn()) return Math.round(p);
  let best = null;
  for (const l of snapLines(axis, skip)) for (const off of [0, size / 2, size]) { const d = Math.abs(l - (p + off)); if (d <= SNAP_PX && (!best || d < best.d)) best = { d, v: l - off, l }; }
  if (best) { guides.push([axis, best.l]); return Math.round(best.v); }
  return toGrid(p);
}
function shape(d, dx, dy) {
  const f = d.from;
  const it = boxes.get(d.id) || f;
  const W = window.innerWidth, H = window.innerHeight;
  let { x, y, w, h } = f;
  const m = d.mode;
  guides = [];
  d.k = 0;
  if (m === 'move') {
    x = clamp(snapSide(f.x + dx, w, 'x', d.id), 24 - w, W - 24);
    y = clamp(snapSide(f.y + dy, h, 'y', d.id), 0, H - 24);
    return { x, y, w, h };
  }
  if (it.size === 'scale') {
    const sign = m.includes('e') ? 1 : -1;
    const k = clamp((f.w + sign * dx) / Math.max(1, f.w), 0.6 / (f.scale || 1), 1.6 / (f.scale || 1));
    d.k = k;
    w = f.w * k;
    h = f.h * k;
    if (m.includes('w')) x = f.x + f.w - w;
    if (m.includes('n')) y = f.y + f.h - h;
    return { x, y, w, h };
  }
  const [minW, minH] = it.min || [40, 30];
  const [maxW, maxH] = it.max || [8000, 8000];
  if (m.includes('e')) w = clamp(snapEdge(f.x + f.w + dx, 'x', d.id) - f.x, minW, maxW);
  if (m.includes('w')) { const right = f.x + f.w; w = clamp(right - snapEdge(f.x + dx, 'x', d.id), minW, maxW); x = right - w; }
  if (it.size === 'xy') {
    if (m.includes('s')) h = clamp(snapEdge(f.y + f.h + dy, 'y', d.id) - f.y, minH, maxH);
    if (m.includes('n')) { const bottom = f.y + f.h; h = clamp(bottom - snapEdge(f.y + dy, 'y', d.id), minH, maxH); y = bottom - h; }
  }
  return { x, y, w, h };
}

let chain = Promise.resolve();
function tell(id, phase, b, sizing = false) {
  const msg = { phase, sizing, x: b.x + (st.display?.x || 0), y: b.y + (st.display?.y || 0), w: b.w, h: b.h };
  const p = chain.then(() => api.invoke('hud-move', id, msg)).catch(() => null);
  chain = p;
  return p;
}
function flush() {
  const d = drag;
  if (!d || d.busy || !d.next) return;
  const b = d.next;
  d.next = null;
  d.busy = true;
  tell(d.id, 'move', b).finally(() => { d.busy = false; if (drag === d) flush(); });
}
function settle(id, r) {
  if (!r || drag?.id === id || !boxes.has(id)) return;
  boxes.set(id, { ...boxes.get(id), x: r.x - (st.display?.x || 0), y: r.y - (st.display?.y || 0), w: r.w, h: r.h });
  paint();
  syncWidths();
}
function put(id, b, sizing = false) {
  const now = boxes.get(id);
  if (!now) return;
  dirty = true;
  boxes.set(id, { ...now, ...b });
  paint();
  tell(id, 'start', now, sizing);
  tell(id, 'end', { ...now, ...b }).then((r) => settle(id, r));
}

function pick(id) {
  if (sel === id) return;
  sel = id;
  if (id) openOnly(partOf(id));
  renderItems();
  paint();
  if (id) $('items').querySelector(`.it[data-id="${partOf(id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (e.target.closest('#panel')) {
    if (e.target.closest('#phead') && !e.target.closest('button')) {
      const r = $('panel').getBoundingClientRect();
      pdrag = { sx: e.clientX, sy: e.clientY, left: r.left, top: r.top };
      e.preventDefault();
    }
    return;
  }
  const el = e.target.closest('.box');
  if (!el || !boxes.has(el.dataset.id)) { pick(null); return; }
  const id = el.dataset.id;
  pick(id);
  const h = e.target.closest('.hd');
  drag = { id, mode: h ? h.dataset.h : 'move', sx: e.clientX, sy: e.clientY, from: { ...boxes.get(id) }, now: null, busy: false, next: null, k: 0 };
  e.preventDefault();
});
document.addEventListener('pointermove', (e) => {
  alt = e.altKey;
  if (pdrag) {
    if (e.buttons === 0) { endPanelDrag(); return; }
    placePanel(pdrag.left + e.clientX - pdrag.sx, pdrag.top + e.clientY - pdrag.sy);
    return;
  }
  const d = drag;
  if (!d) return;
  if (e.buttons === 0) { endDrag(); return; }
  const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
  if (!d.now && Math.abs(dx) + Math.abs(dy) < 3) return;
  if (!d.now) tell(d.id, 'start', d.from, d.mode !== 'move');
  d.now = shape(d, dx, dy);
  boxes.set(d.id, { ...boxes.get(d.id), ...d.now });
  d.next = d.now;
  flush();
  paint();
});
function endDrag() {
  const d = drag;
  if (!d) return;
  drag = null;
  guides = [];
  if (d.now) {
    dirty = true;
    tell(d.id, 'end', d.now).then((r) => settle(d.id, r));
  }
  paint();
}
function endPanelDrag() {
  if (!pdrag) return;
  pdrag = null;
  const r = $('panel').getBoundingClientRect();
  set('hud.panel', { x: Math.round(r.left), y: Math.round(r.top) }, true).catch(() => {});
}
for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => { endDrag(); endPanelDrag(); });
window.addEventListener('blur', () => { endDrag(); endPanelDrag(); noteFocus(); });
window.addEventListener('focus', noteFocus);

document.addEventListener('keydown', (e) => {
  alt = e.altKey;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (drag) {
      const d = drag;
      drag = null;
      guides = [];
      boxes.set(d.id, { ...boxes.get(d.id), x: d.from.x, y: d.from.y, w: d.from.w, h: d.from.h });
      if (d.now) tell(d.id, 'end', d.from).then((r) => settle(d.id, r));
      paint();
    } else if (!$('ask').hidden) $('ask').hidden = true;
    else cancel();
    return;
  }
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!step || !sel || drag || e.target.closest?.('input, select, textarea')) return;
  const b = boxes.get(sel);
  if (!b) return;
  e.preventDefault();
  const n = e.shiftKey ? 10 : 1;
  put(sel, { x: clamp(b.x + step[0] * n, 24 - b.w, window.innerWidth - 24), y: clamp(b.y + step[1] * n, 0, window.innerHeight - 24) });
});
document.addEventListener('keyup', (e) => { alt = e.altKey; });

const pct = (v) => `${Math.round(v * 100)}%`;
const px = (v) => `${v}px`;
const num = (v) => String(v);
const fmts = { pct, px, num };
const row = (label, ctl, cls = '') => `<div class="r${cls ? ` ${cls}` : ''}"><span>${esc(t(label))}</span><div class="c">${ctl}</div></div>`;
const rg = (label, path, min, max, stepBy, fmt) => row(label, UI.range(`data-rg="${path}"`, { min, max, step: stepBy, value: get(path), shown: fmts[fmt](Number(get(path))), label: t(label), fmt }));
const sw = (label, path, { not = false } = {}) => row(label, UI.sw(`data-sw="${path}"${not ? ' data-not="1"' : ''}`, not ? !get(path) : !!get(path), { label: t(label) }));
const pills = (label, path, opts, numeric = false) => row(label, UI.seg(`data-pl="${path}"`, opts.map(([v, l]) => [v, numeric ? l : t(l)]), get(path), { num: numeric }), 'wide');
const tg = (label, opts) => row(label, UI.chips(opts.map(([path, l]) => [DM.showAttr(path, get), t(l), !!get(path)]), 'pills tgs'), 'wide');
const SHAPERS = new Set(['autoHeight', 'events.autoHeight']);
const STYLE_NAMES = { bars: 'Bars only', text: 'Text only' };
const pieceStyle = (path, kind) => pills('Style', path, [['window', 'Window'], [kind, STYLE_NAMES[kind]]]);
const bare = (path) => (get(path) || 'window') !== 'window';
const ANCHORS = ['top-left', '', 'top-right', 'left-center', 'none', 'right-center', 'bottom-left', '', 'bottom-right'];
const sub = (label) => `<div class="sub">${esc(t(label))}</div>`;
const moreOpen = new Set();
const more = (id, rows) => `<div class="more${moreOpen.has(id) ? ' open' : ''}" data-more="${id}"><button class="mh" data-moreh="${id}" aria-expanded="${moreOpen.has(id)}"><i>${moreOpen.has(id) ? '▾' : '▸'}</i>${esc(t('More'))}</button><div class="mb">${rows}</div></div>`;
const anchors = () => row('Snap to screen corner', `<div class="pos">${ANCHORS.map((a) => (a ? `<button data-anchor="${a}" class="${(S.anchor || 'none') === a ? 'on' : ''}" title="${a === 'none' ? esc(t('Free')) : a}">${a === 'none' ? '·' : ''}</button>` : '<span></span>')).join('')}</div>`);
const widthRow = (id, min, max) => { const w = Math.round(boxes.get(id)?.w || min); return row('Width', `<input type="range" data-width="${id}" min="${min}" max="${max}" step="10" value="${w}" aria-label="${esc(t('Width'))}"><output>${w}px</output>`); };
const reset = (id) => `<div class="r"><span></span><div class="c"><button class="btn small" data-reset="${id}">${esc(t('Reset place and size'))}</button></div></div>`;

function parts() {
  const list = [
    {
      id: 'meter', label: 'DPS Meter', on: S.showMeter !== false, tick: 'showMeter',
      set: () => sub('Place & size') + widthRow('meter', 200, 1200) + sw('Fit height to players', 'autoHeight')
        + sw('Lock position', 'locked') + sw('Click-through', 'clickThrough')
        + sub('Look') + pills('Style', 'meterStyle', [['classic', 'Classic'], ['compact', 'Compact'], ['bars', 'Bars only'], ['two', 'Two lines']])
        + rg('Size', 'scale', 0.7, 1.6, 0.05, 'pct')
        + (S.meterStyle === 'bars' ? '' : rg('Background opacity', 'opacity', 0.2, 1, 0.02, 'pct'))
        + sub('What it shows') + tg('Columns', DM.SHOWS.meterColumns) + tg('Parts', DM.SHOWS.meterParts)
        + more('meter', (S.autoHeight ? rg('Max rows', 'maxRows', 3, 24, 1, 'num') : '') + rg('Row height', 'rowHeight', 18, 36, 1, 'px') + rg('Text size', 'fontSize', 10, 18, 1, 'px')
          + anchors() + pills('Class badge', 'classDisplay', [['short', 'Short name'], ['icon', 'Icon']])),
    },
    {
      id: 'tracker', label: 'Event Tracker', on: !!S.tracker, tick: 'tracker',
      set: () => widthRow('tracker', 300, 1600) + sw('Fit height to its list', 'events.autoHeight') + (get('events.autoHeight') ? rg('Max rows', 'events.maxRows', 3, 24, 1, 'num') : '')
        + pieceStyle('events.style', 'text') + rg('Size', 'events.scale', 0.7, 1.6, 0.05, 'pct') + (bare('events.style') ? '' : rg('Background opacity', 'events.opacity', 0.3, 1, 0.02, 'pct')) + sw('Click-through', 'events.clickThrough'),
    },
    {
      id: 'events', label: 'Reminders', on: S.events?.remind !== false, tick: 'events.remind', always: true,
      set: () => pills('Where they show', 'events.toastPlace', [['top', 'Top of the screen'], ['center', 'Middle'], ['meter', 'By the meter'], ['custom', 'Where you put them']])
        + pieceStyle('events.toastStyle', 'text') + rg('Size', 'events.toastScale', 0.6, 1.6, 0.05, 'pct')
        + (S.events?.remind !== false ? sw('Keep reminders on screen', 'events.keep') + sw('Show in dungeons', 'events.quietInDungeons', { not: true }) + sw('Show while AION 2 is closed', 'events.whenClosed') : ''),
    },
    { id: 'sys', label: 'System alerts', on: S.sysAlerts?.show === true, tick: 'sysAlerts.show', set: () => rg('Size', 'sysAlerts.scale', 0.6, 1.6, 0.05, 'pct') },
    {
      id: 'cast', label: 'Boss casts tracker', on: S.castBar?.on !== false, tick: 'castBar.on',
      set: () => pills('Casts', 'castBar.layout', [['group', 'Together'], ['separate', 'Each in its own place']])
        + (get('castBar.layout') !== 'separate' ? pills('Together', 'castBar.dir', [['down', 'One under another'], ['across', 'Side by side']]) + rg('Space between', 'castBar.gap', 0, 60, 1, 'px') : '')
        + tg('What it shows', DM.SHOWS.cast)
        + sw('Only in combat', 'castBar.combatOnly')
        + pieceStyle('castBar.style', 'bars') + rg('Size', 'castBar.scale', 0.6, 1.6, 0.05, 'pct') + rg('Skill name size', 'castBar.nameSize', 1, 2, 0.05, 'pct') + rg('Target name size', 'castBar.targetSize', 1, 2, 0.05, 'pct')
        + (bare('castBar.style') ? '' : rg('Background opacity', 'castBar.opacity', 0.3, 1, 0.02, 'pct')),
    },
    {
      id: 'alerts', label: 'Alerts', on: S.alerts?.on === true, tick: 'alerts.on',
      set: () => tg('What it shows', DM.SHOWS.alerts)
        + sw('Low HP alerts only in combat', 'alerts.combatOnly').replace('<div class="r"', `<div class="r" data-show-when="alerts.lowHp"${get('alerts.lowHp') ? '' : ' hidden'}`)
        + pieceStyle('alerts.style', 'bars') + rg('Size', 'alerts.scale', 0.6, 1.6, 0.05, 'pct') + (bare('alerts.style') ? '' : rg('Background opacity', 'alerts.opacity', 0.3, 1, 0.02, 'pct')),
    },
  ];
  if (st.tracking) {
    list.push({ id: 'track', label: 'Node notices', on: S.trackNotices?.on !== false, tick: 'trackNotices.on',
      set: () => pills('Where they show', 'trackNotices.place', [['events', 'With the reminders'], ['custom', 'Where you put them']])
        + (get('trackNotices.place') === 'custom' ? pieceStyle('trackNotices.style', 'text') + rg('Size', 'trackNotices.scale', 0.6, 1.6, 0.05, 'pct') : '') });
    list.push({ id: 'ring', label: 'Minimap markers', on: S.ring?.on === true, tick: 'ring.on', set: () => row('Put its box on your minimap, its + on you', '', 'hint wide') + tg('What it shows', DM.SHOWS.ring) });
  }
  list.push({ id: 'pets', label: 'Pet Tracker', on: S.pets?.on !== false, tick: 'pets.on', set: () => pieceStyle('pets.style', 'bars') + rg('Size', 'pets.scale', 0.6, 1.6, 0.05, 'pct') + rg('Max rows', 'pets.maxRows', 1, 30, 1, 'num') + (bare('pets.style') ? '' : rg('Background opacity', 'pets.opacity', 0.3, 1, 0.02, 'pct')) + sw('Click-through', 'pets.clickThrough') });
  list.push({ id: 'map', label: 'Interactive map', on: S.map?.on === true, tick: 'map.on', set: () => widthRow('map', 240, 1600) + rg('Size', 'map.scale', 0.7, 1.6, 0.05, 'pct') + rg('Background opacity', 'map.opacity', 0.3, 1, 0.02, 'pct') + sw('Frame', 'map.frame') + sw('Follow me', 'map.follow') + sw('Click-through', 'map.clickThrough') });
  list.push({ id: 'petTarget', label: 'Killed pet', on: S.pets?.target !== false, tick: 'pets.target', set: () => pieceStyle('pets.targetStyle', 'bars') + rg('Size', 'pets.targetScale', 0.6, 1.6, 0.05, 'pct') + (bare('pets.targetStyle') ? '' : rg('Background opacity', 'pets.targetOpacity', 0.3, 1, 0.02, 'pct')) });
  list.push({ id: 'chars', label: 'Character panel', on: S.chars?.on === true, tick: 'chars.on', set: () => pieceStyle('chars.style', 'text') + rg('Size', 'chars.scale', 0.6, 1.6, 0.05, 'pct') + (bare('chars.style') ? '' : rg('Background opacity', 'chars.opacity', 0.3, 1, 0.02, 'pct'))
    + tg('Parts', DM.SHOWS.chars) + sw('Click-through', 'chars.clickThrough') + more('chars', sw('Hide in combat', 'chars.hideInCombat')) });
  list.push({ id: 'abyss', label: 'Abyss stats', on: S.abyss?.on === true, tick: 'abyss.on', set: () => pieceStyle('abyss.style', 'text') + rg('Size', 'abyss.scale', 0.6, 1.6, 0.05, 'pct') + (bare('abyss.style') ? '' : rg('Background opacity', 'abyss.opacity', 0.3, 1, 0.02, 'pct'))
    + tg('Parts', DM.SHOWS.abyss) + sw('Click-through', 'abyss.clickThrough') });
  return list;
}

function renderItems() {
  const list = parts();
  const selPart = sel ? partOf(sel) : null;
  const box = $('items');
  const top = box.scrollTop;
  box.innerHTML = list.map((it) => `<section class="it${open.has(it.id) ? ' open' : ''}${it.on ? '' : ' off'}${it.id === selPart ? ' sel' : ''}" data-id="${it.id}">`
    + `<div class="top"><input type="checkbox" data-tick="${it.id}" ${it.on ? 'checked' : ''} aria-label="${esc(t('{name}: shown', { name: t(it.label) }))}" title="${esc(t('Shown'))}"><button type="button" class="opn" aria-expanded="${open.has(it.id)}"><b>${esc(t(it.label))}</b><i aria-hidden="true">${open.has(it.id) ? '▾' : '▸'}</i></button></div>`
    + (open.has(it.id) && (it.on || it.always) ? `<div class="set">${it.set()}${it.on ? reset(it.id) : ''}</div>` : '') + '</section>').join('');
  box.scrollTop = top;
  for (const [id, on] of [['snap', S.hud?.snap !== false ? '1' : '0'], ['gridPick', String(gridPx())]]) $(id).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === on));
  wire(list);
}

function wire(list) {
  const box = $('items');
  box.querySelectorAll('.it > .top').forEach((top) => {
    top.onclick = (e) => {
      if (e.target.closest('input')) return;
      const id = top.parentElement.dataset.id;
      const keep = () => { if (e.detail === 0) box.querySelector(`.it[data-id="${id}"] .opn`)?.focus(); };
      if (open.has(id)) { open.delete(id); renderItems(); keep(); return; }
      openOnly(id);
      if (boxes.has(id) && sel !== id) { sel = id; paint(); }
      renderItems();
      keep();
    };
  });
  box.querySelectorAll('[data-tick]').forEach((el) => {
    el.onchange = async () => {
      const it = list.find((x) => x.id === el.dataset.tick);
      if (!it) return;
      if (el.checked) openOnly(it.id);
      await set(it.tick, el.checked);
      renderItems();
    };
  });
  box.querySelectorAll('[data-sw]').forEach((el) => { el.onchange = async () => { await set(el.dataset.sw, el.dataset.not ? !el.checked : el.checked); if (SHAPERS.has(el.dataset.sw)) renderItems(); }; });
  box.querySelectorAll('[data-rg]').forEach((el) => {
    el.oninput = () => {
      const v = Number(el.value);
      el.nextElementSibling.textContent = fmts[el.dataset.fmt](v);
      set(el.dataset.rg, v);
    };
  });
  box.querySelectorAll('[data-pl]').forEach((el) => {
    el.querySelectorAll('button').forEach((b) => {
      b.onclick = async () => {
        await set(el.dataset.pl, el.dataset.num ? Number(b.dataset.v) : b.dataset.v);
        renderItems();
      };
    });
  });
  box.querySelectorAll('[data-anchor]').forEach((b) => { b.onclick = async () => { await set('anchor', b.dataset.anchor); renderItems(); }; });
  box.querySelectorAll('[data-moreh]').forEach((b) => { b.onclick = () => { const id = b.dataset.moreh; if (moreOpen.has(id)) moreOpen.delete(id); else moreOpen.add(id); renderItems(); }; });
  box.querySelectorAll('[data-tg]').forEach((b) => {
    b.onclick = async () => {
      await set(b.dataset.tg, !get(b.dataset.tg));
      DM.syncShows(box, get);
    };
  });
  box.querySelectorAll('[data-width]').forEach((w) => {
    w.oninput = () => {
      const id = w.dataset.width;
      const b = boxes.get(id);
      w.nextElementSibling.textContent = `${w.value}px`;
      if (b) put(id, { w: Number(w.value) }, true);
    };
  });
  box.querySelectorAll('[data-reset]').forEach((b) => { b.onclick = () => { dirty = true; api.invoke('hud-reset', b.dataset.reset).catch(() => {}); }; });

}

function syncWidths() {
  const active = document.activeElement;
  document.querySelectorAll('[data-width]').forEach((w) => {
    const b = boxes.get(w.dataset.width);
    if (!b || w === active) return;
    const v = Math.round(b.w);
    if (Number(w.value) !== v) { w.value = v; w.nextElementSibling.textContent = `${v}px`; }
  });
}
function sync(prev) {
  const active = document.activeElement;
  const shapeOf = (s) => JSON.stringify([s.showMeter !== false, !!s.tracker, s.events?.remind !== false, s.castBar?.on !== false, s.castBar?.layout, s.castBar?.most, s.alerts?.on === true, s.trackNotices?.place, s.trackNotices?.on !== false, s.ring?.on === true, s.events?.toastPlace, s.anchor, s.locale, s.hud?.snap, s.hud?.grid, s.pets?.on !== false, s.pets?.target !== false, s.map?.on === true, s.map?.show || [], !!s.autoHeight, !!s.events?.autoHeight]);
  if (!prev || shapeOf(prev) !== shapeOf(S)) { renderItems(); paint(); return; }
  if ((prev.chars?.on === true) !== (S.chars?.on === true)) { renderItems(); paint(); return; }
  if ((prev.abyss?.on === true) !== (S.abyss?.on === true)) { renderItems(); paint(); return; }
  document.querySelectorAll('[data-sw]').forEach((el) => { el.checked = el.dataset.not ? !get(el.dataset.sw) : !!get(el.dataset.sw); });
  DM.syncShows(document, get);
  document.querySelectorAll('[data-rg]').forEach((el) => {
    const v = get(el.dataset.rg);
    if (el === active || v == null) return;
    el.value = v;
    el.nextElementSibling.textContent = fmts[el.dataset.fmt](Number(v));
  });
}

function placePanel(x, y) {
  const p = $('panel');
  const W = window.innerWidth, H = window.innerHeight;
  const w = p.offsetWidth || 360;
  const left = clamp(Math.round(x), 4, Math.max(4, W - w - 4));
  const top = clamp(Math.round(y), 4, Math.max(4, H - 90));
  p.style.left = `${left}px`;
  p.style.top = `${top}px`;
  p.style.maxHeight = `${Math.max(160, H - top - 8)}px`;
}
function homePanel() {
  const at = S?.hud?.panel;
  if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) placePanel(at.x, at.y);
  else placePanel((window.innerWidth - 360) / 2, window.innerHeight * 0.3);
}
function noteFocus() {
  const n = $('note');
  const say = document.hasFocus() ? '' : t('Click anywhere here to use the arrow keys and Esc');
  n.hidden = !say;
  n.textContent = say;
}
function cancel() {
  if (dirty) { $('ask').hidden = false; return; }
  api.invoke('hud-edit', 'cancel').catch(() => {});
}

function save() { chain.then(() => api.invoke('hud-edit', 'done')).catch(() => {}); }
async function init() {
  api.on('hud-save', (n) => { api.invoke('hud-edit', 'saving', n).catch(() => {}); save(); });
  await window.DMI18n?.ready;
  S = await api.invoke('get-settings');
  applyTheme(S, { solid: true, noScale: true, rest: true });
  window.DMI18n?.apply();
  take(await api.invoke('hud-state').catch(() => null));
  renderItems();
  homePanel();
  if (sel) $('items').querySelector(`.it[data-id="${partOf(sel)}"]`)?.scrollIntoView({ block: 'nearest' });
  noteFocus();
  api.on('settings', (s) => {
    const prev = S;
    S = s;
    applyTheme(S, { solid: true, noScale: true, rest: true });
    sync(prev);
  });
  api.on('hud-items', take);
  $('done').onclick = save;
  $('cancel').onclick = cancel;
  $('askNo').onclick = () => { $('ask').hidden = true; };
  $('askYes').onclick = () => api.invoke('hud-edit', 'cancel').catch(() => {});
  $('resetAll').onclick = () => { dirty = true; api.invoke('hud-reset', 'all').catch(() => {}); };
  $('fold').onclick = () => { const f = $('panel').classList.toggle('folded'); $('fold').textContent = f ? '+' : '–'; };
  $('snap').querySelectorAll('button').forEach((b) => { b.onclick = async () => { await set('hud.snap', b.dataset.v === '1', true); renderItems(); }; });
  $('gridPick').querySelectorAll('button').forEach((b) => { b.onclick = async () => { await set('hud.grid', Number(b.dataset.v), true); renderItems(); paint(); }; });
  window.addEventListener('resize', () => { const r = $('panel').getBoundingClientRect(); placePanel(r.left, r.top); paint(); });
}
init();
