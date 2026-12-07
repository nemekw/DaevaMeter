'use strict';
const { esc, applyTheme, t } = DM;
const api = window.meter;
const $ = (id) => document.getElementById(id);
let S = null;
let A = { known: false };
let hud = false;
let told = false;

const cfg = () => S?.abyss || {};
function look() {
  if (!S) return;
  const c = cfg();
  const k = Math.max(0.6, Math.min(1.6, Number(c.scale) || 1));
  applyTheme(S, { noScale: true, fs: `${(13 * k).toFixed(2)}px`, alpha: String(Math.max(0.3, Math.min(1, Number(c.opacity) || 0.92))) });
  const r = document.documentElement.dataset;
  r.bare = c.style === 'text' ? '1' : '0';
  r.title = c.title === false ? '0' : '1';
  r.ct = c.clickThrough === true ? '1' : '0';
  r.hud = hud ? '1' : '0';
}

const whole = (v) => Math.round(v).toLocaleString('en-US');
function gainHtml(g, bad = false) {
  if (!Number.isFinite(g) || g === 0) return '<span class="g"></span>';
  const up = g > 0;
  return `<span class="g ${up !== bad ? 'up' : 'down'}">${up ? '+' : '−'}${whole(Math.abs(g))}</span>`;
}
function left(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s <= 0) return t('now');
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(x)}` : `${m}:${p(x)}`;
}

function put(el, html) { if (el.dmHtml !== html) { el.dmHtml = html; el.innerHTML = html; } }

function drawHead() {
  const c = cfg();
  const nx = $('nx');
  const next = A.known && A.next > 0 && c.next !== false ? A.next : 0;
  put(nx, next ? esc(t('Update in {t}', { t: left(next - Date.now()) })) : '');
  nx.dataset.tip = next ? t('The game updates these numbers every hour; the numbers in colour are what you gained since') : '';
  const dot = $('dot');
  dot.classList.toggle('live', A.known === true && A.inAbyss === true);
  for (const id of ['bCt', 'bSet', 'bClose']) $(id).hidden = hud;
  const ct = $('bCt');
  ct.classList.toggle('on', c.clickThrough === true);
  const ctTip = t(c.clickThrough === true ? 'Click-through is on: clicks go to the game (only these buttons take them). Click to turn it off' : 'Click-through: let clicks go to the game');
  if (ct.dataset.tip !== ctTip) { ct.dataset.tip = ctTip; ct.setAttribute('aria-label', ctTip); }
  $('head').classList.toggle('fixed', hud || c.clickThrough === true);
}

function drawRows() {
  const c = cfg();
  const rows = [];
  const known = A.known === true;
  const none = '<span class="v none">–</span>';
  if (c.rank !== false) {
    const r = known ? A.rank : null;
    let v = none, g = '<span class="g"></span>';
    if (r && r.pos > 0) {
      const tip = [t('of {n}', { n: whole(r.total || 0) }), A.grade ? t('Grade {n}', { n: A.grade }) : ''].filter(Boolean).join(' · ');
      v = `<span class="v" data-tip="${esc(tip)}">#${whole(r.pos)}</span>`;
      if (r.change) g = `<span class="g ${r.change > 0 ? 'up' : 'down'}" data-tip="${esc(t('At the last update'))}">${r.change > 0 ? '▲' : '▼'}${whole(Math.abs(r.change))}</span>`;
    }
    rows.push(`<span class="k">${esc(t('Rank'))}</span>${v}${g}`);
  }
  const line = (key, name, bad = false) => {
    if (c[key] === false) return;
    const x = known ? A[key] : null;
    rows.push(`<span class="k">${esc(t(name))}</span>${x && Number.isFinite(x.v) ? `<span class="v">${whole(x.v)}</span>` : none}${x ? gainHtml(x.gain, bad) : '<span class="g"></span>'}`);
  };
  line('points', 'Rank points');
  line('kills', 'Kills');
  line('deaths', 'Deaths', true);
  line('assists', 'Assists');
  if (c.title === false && c.next !== false && known && A.next > 0) rows.push(`<span class="k">${esc(t('Time to update'))}</span><span class="v">${esc(left(A.next - Date.now()))}</span><span class="g"></span>`);
  put($('rows'), rows.join(''));
  $('rows').hidden = !rows.length;
}

function render() {
  if (!S) return;
  drawHead();
  drawRows();
  report();
  tickLater();
}

let tickTimer = null;
function tickLater() {
  if (tickTimer || !(A.known && A.next > 0) || cfg().next === false) return;
  tickTimer = setTimeout(() => { tickTimer = null; drawHead(); if (cfg().title === false) drawRows(); report(); tickLater(); }, 1000 - (Date.now() % 1000) + 5);
}

let sizeSaid = '';
let regionsSaid = '';
const rectOf = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil(r.height) } : null; };
function report() {
  const box = $('box');
  const r = box.getBoundingClientRect();
  const size = { width: Math.ceil(r.width), height: Math.ceil(r.height) };
  const key = `${size.width}x${size.height}`;
  if (size.width > 0 && key !== sizeSaid) { sizeSaid = key; api.invoke('abyss-size', size).catch(() => { sizeSaid = ''; }); }
  const regions = [$('bCt'), $('bSet'), $('bClose'), $('grip')].map(rectOf).filter(Boolean);
  const rk = JSON.stringify(regions);
  if (rk !== regionsSaid) { regionsSaid = rk; api.invoke('abyss-regions', regions).catch(() => { regionsSaid = ''; }); }
}

function wire() {
  $('bCt').innerHTML = DM.ICONS.ct;
  $('bCt').onclick = (e) => {
    e.preventDefault();
    api.invoke('set-settings', { abyss: { clickThrough: cfg().clickThrough !== true } }).then((s) => { if (s) { S = s; look(); render(); } }).catch(() => {});
  };
  $('bClose').innerHTML = DM.ICONS.close;
  $('bClose').dataset.tip = t('Close the Abyss stats');
  $('bClose').setAttribute('aria-label', t('Close the Abyss stats'));
  $('bClose').onclick = (e) => { e.preventDefault(); api.invoke('set-settings', { abyss: { on: false } }).catch(() => {}); };
  const gear = $('bSet');
  gear.innerHTML = DM.ICONS.gear;
  gear.dataset.tip = t('Settings');
  gear.setAttribute('aria-label', t('Settings'));
  gear.onclick = (e) => { e.preventDefault(); api.invoke('open-settings', 'abyss').catch(() => {}); };
  const held = new Set();
  const press = (id, down) => {
    if (down) { held.add(id); api.invoke('abyss-press', true).catch(() => {}); return; }
    if (!held.size) return;
    if (id == null) held.clear(); else held.delete(id);
    if (!held.size) api.invoke('abyss-press', false).catch(() => {});
  };
  document.addEventListener('pointerdown', (e) => press(e.pointerId, true));
  document.addEventListener('pointerup', (e) => press(e.pointerId, false));
  document.addEventListener('pointercancel', (e) => press(e.pointerId, false));
  document.addEventListener('lostpointercapture', (e) => press(e.pointerId, false));
  window.addEventListener('blur', () => press(null, false));
  document.addEventListener('pointermove', (e) => { if (held.has(e.pointerId) && e.buttons === 0) press(e.pointerId, false); });
  const g = $('grip');
  let drag = null;
  g.addEventListener('pointerdown', (e) => {
    try { g.setPointerCapture(e.pointerId); } catch {  }
    drag = { id: e.pointerId, x: e.screenX, w: $('box').getBoundingClientRect().width || 1, k: Math.max(0.6, Math.min(1.6, Number(cfg().scale) || 1)), said: null };
  });
  g.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!(e.buttons & 1)) { gripEnd(); return; }
    const k = Math.round(Math.max(0.6, Math.min(1.6, drag.k * ((drag.w + (e.screenX - drag.x)) / drag.w))) * 20) / 20;
    if (k === drag.said) return;
    drag.said = k;
    if (S?.abyss) { S = { ...S, abyss: { ...S.abyss, scale: k } }; look(); render(); }
  });
  function gripEnd() {
    if (!drag) return;
    const k = drag.said;
    drag = null;
    if (k != null) api.invoke('set-settings', { abyss: { scale: k } }).then((s) => { if (s) { S = s; look(); render(); } }).catch(() => {});
  }
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) g.addEventListener(ev, (e) => { if (drag && e.pointerId === drag.id) gripEnd(); });
}

async function init() {
  api.on('piece-over', (over) => { document.documentElement.dataset.over = over ? '1' : '0'; if (!over) window.DMTip?.hide(); });
  api.on('settings', (s) => { S = s; look(); render(); });
  api.on('abyss', (d) => { if (d && typeof d === 'object') { A = d; told = true; render(); } });
  api.on('hud-mode', (m) => { hud = !!m?.on; look(); render(); });
  api.invoke('hud-state').then((m) => { hud = !!m?.on; look(); render(); }).catch(() => {});
  await window.DMI18n?.ready;
  const s = await api.invoke('get-settings').catch(() => null);
  if (s && !S) S = s;
  look();
  window.DMI18n?.apply();
  wire();
  const d = await api.invoke('abyss-get').catch(() => null);
  if (d && typeof d === 'object' && !told) A = d;
  render();
}
init();
