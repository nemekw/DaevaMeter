'use strict';
const { esc, applyTheme } = DM;
const t = DM.t;
const api = window.meter;
const $ = (id) => document.getElementById(id);

let S = null;
let A = {};
let rows = [];
let dist = [];
let quiet = false;
let hudOn = false;
let test = null;
const NOTES = { lowhp: [[523.25, 0], [392, 0.18]], mech: [[587.33, 0], [880, 0.14]] };
const LOW_CHIME_MS = 20000;
const TEST_MS = 4500;
const lowChimed = new Map();
const heard = new Set();

let audio = null;
let audioIdle = 0;
let audioBusyUntil = 0;
function sleepAfter(ms) {
  audioBusyUntil = Math.max(audioBusyUntil, Date.now() + ms);
  clearTimeout(audioIdle);
  audioIdle = setTimeout(() => { audio?.suspend?.().catch(() => {}); }, Math.max(0, audioBusyUntil - Date.now()));
}
function chime(volume, kind) {
  const v = Math.max(0, Math.min(1, Number(volume) || 0));
  if (!v) return false;
  try {
    audio ||= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    const own = globalThis.DM?.ownSound?.play(kind, v, audio) || 0;
    if (own) { sleepAfter(Math.max(2000, own * 1000 + 800)); return true; }
    const now = audio.currentTime + 0.02;
    const out = audio.createGain();
    out.gain.value = v * 0.2;
    const soft = audio.createBiquadFilter();
    soft.type = 'lowpass';
    soft.frequency.value = 2400;
    out.connect(soft);
    soft.connect(audio.destination);
    for (const [f, at] of NOTES[kind] || NOTES.lowhp) {
      const o = audio.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      const g = audio.createGain();
      g.gain.setValueAtTime(0.0001, now + at);
      g.gain.exponentialRampToValueAtTime(1, now + at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.32);
      o.connect(g);
      g.connect(out);
      o.start(now + at);
      o.stop(now + at + 0.35);
    }
    sleepAfter(2000);
    return true;
  } catch { return false;  }
}

function look() {
  A = { on: false, lowHpSound: true, mechSound: true, volume: 0.5, scale: 1, opacity: 0.92, style: 'window', ...(S?.alerts || {}) };
  if (S) applyTheme(S, { noScale: true, alpha: String(Math.max(0.3, Math.min(1, Number(A.opacity) || 0.92))) });
  const r = document.documentElement.style;
  r.setProperty('--s', String(Math.max(0.6, Math.min(1.6, Number(A.scale) || 1))));
  r.setProperty('--nm', '1');
  r.setProperty('--tg', '1');
  if (S?.accent) r.setProperty('--accent', S.accent);
  document.documentElement.dataset.bare = A.style === 'bars' ? '1' : '0';
  if (!window.DMEmbed) DM.ownSound?.want(S, ['lowhp', 'mech']);
}

function take(d) {
  const now = performance.now();
  quiet = !!d?.quiet;
  if (typeof d?.hud === 'boolean') hudOn = d.hud;
  rows = (Array.isArray(d?.alerts) ? d.alerts : []).filter((a) => a && typeof a.key === 'string' && (a.kind === 'lowhp' || a.kind === 'mech')).map((a) => ({ ...a, at: now - Math.max(0, Number(a.age) || 0) }));
  dist = (Array.isArray(d?.dist) ? d.dist : []).filter((r) => r && typeof r.key === 'string' && DIST_HOW.has(r.how)).slice(0, 10);
  for (const a of rows) {
    const k = `al${a.key}`;
    const whose = a.you ? 'you' : a.who || (a.name ? `n:${a.name}` : a.key);
    const also = !a.you && a.eid && a.eid !== whose ? a.eid : null;
    if (heard.has(k)) {
      if (a.kind === 'lowhp' && !a.you) { const t0 = Math.max(lowChimed.get(whose) ?? -Infinity, also ? lowChimed.get(also) ?? -Infinity : -Infinity); if (Number.isFinite(t0)) { lowChimed.set(whose, t0); if (also) lowChimed.set(also, t0); } }
      continue;
    }
    heard.add(k);
    let on = a.kind === 'mech' ? A.mechSound !== false : A.lowHpSound !== false;
    if (on && a.kind === 'lowhp' && now - Math.max(lowChimed.get(whose) ?? -Infinity, also ? lowChimed.get(also) ?? -Infinity : -Infinity) < LOW_CHIME_MS) on = false;
    if (on && !quiet && !window.DMEmbed && chime(A.volume ?? 0.5, a.kind)) {
      if (a.kind === 'lowhp') { lowChimed.set(whose, now); if (also) lowChimed.set(also, now); }
      api.invoke('sound-played', { from: 'alert', name: a.kind === 'mech' ? `mechanic: ${a.you ? 'you' : a.name || ''} ${(a.cols || []).join(' > ')}` : `low HP: ${a.you ? 'you' : a.name || ''} ${a.pct}%` }).catch(() => {});
    }
  }
  if (heard.size > 200) { const keep = new Set(rows.map((a) => `al${a.key}`)); for (const s of [...heard].slice(0, 100)) if (!keep.has(s)) heard.delete(s); }
  draw();
}

function takeTest(m) {
  if (window.DMEmbed || !m || (m.kind !== 'lowhp' && m.kind !== 'mech')) return;
  test = { kind: m.kind, until: performance.now() + TEST_MS, at: performance.now() };
  if ((m.kind === 'mech' ? A.mechSound !== false : A.lowHpSound !== false) && chime(A.volume ?? 0.5, m.kind)) api.invoke('sound-played', { from: 'alert', name: m.kind === 'mech' ? 'test (mechanic)' : 'test (low HP)' }).catch(() => {});
  draw();
  setTimeout(draw, TEST_MS + 50);
}

const AURA_WORDS = { red: 'RED', blue: 'BLUE', purple: 'PURPLE' };
function mechHtml(a) {
  const cols = (Array.isArray(a.cols) ? a.cols : []).filter((c) => AURA_WORDS[c]);
  const words = cols.map((c) => `<b class="au ${c}">${esc(t(AURA_WORDS[c]))}</b>`).join('<span class="au-to">→</span>');
  const line = esc(t('{name}: {c}')).replace('{name}', `<span class="who">${esc(a.you ? t('You') : a.name || t('The boss'))}</span>`);
  return `<div class="top"><span class="nm mech">${line.replace('{c}', words)}</span></div>`;
}
function rowHtml(a) {
  if (a.kind === 'mech') return mechHtml(a);
  const who = a.you ? t('You') : a.name || t('someone');
  return `<div class="top"><span class="nm"><span class="who">${esc(who)}</span><span class="tag lowhp">${esc(t('LOW HP'))}</span></span><span class="tm low">${a.pct}%</span></div>`
    + `<div class="bar hp"><i style="transform:translateX(${(a.pct - 100).toFixed(1)}%)"></i></div>`;
}

function fitLine(el) {
  const nm = el.querySelector('.nm.mech');
  if (!nm || typeof document.createRange !== 'function') return;
  const w = nm.clientWidth;
  if (!w || el.dmFit === w) return;
  el.dmFit = w;
  nm.style.fontSize = '';
  const r = document.createRange();
  r.selectNodeContents(nm);
  const need = r.getBoundingClientRect().width + 12;
  if (need > w) nm.style.fontSize = `calc(1.08em * var(--nm) * ${Math.max(0.6, w / need).toFixed(3)})`;
}

const DIST_HOW = new Set(['now', 'about', 'none', 'away']);
function distHtml(list) {
  return list.map((r) => {
    const icon = DM.CLASS_ICONS?.[r.cls];
    const arrow = r.dir ? `<svg class="ar ${r.dir === 'up' ? 'up' : 'down'}" viewBox="0 0 10 12" aria-hidden="true"><path d="M5 10.6V1.6M1.6 5 5 1.6 8.4 5"/></svg>` : '';
    const val = r.how === 'away' ? esc(t('Other map'))
      : r.how === 'none' || !Number.isFinite(r.d) ? `${arrow}?`
      : `${arrow}${r.how === 'about' ? '~' : ''}${esc(t('{n} m', { n: r.d }))}`;
    return `<div class="pd"><span class="ci">${icon ? `<img src="${icon}" alt="" draggable="false">` : ''}</span>`
      + `<span class="pn">${esc(r.name || DM.CLASSES?.[r.cls]?.name || t('Party member'))}</span><span class="pv ${r.how}">${val}</span></div>`;
  }).join('');
}
const DIST_EXAMPLE = [
  { key: 'x-d1', name: 'Aria', cls: 16, how: 'now', d: 24, dir: 'up' },
  { key: 'x-d2', name: 'Corvin', cls: 11, how: 'about', d: 61, dir: 'down' },
];
const EXAMPLES = () => [
  { key: 'x-mech', kind: 'mech', you: false, name: 'Thamon', cols: ['purple'] },
  { key: 'x-low', kind: 'lowhp', you: true, pct: 18 },
];
const nodes = new Map();
let sizeSaid = -1;
function draw() {
  const box = $('alerts');
  const now = performance.now();
  if (test && now >= test.until) test = null;
  const dl = dist.length ? dist : hudOn && A.dist !== false && !rows.length ? DIST_EXAMPLE : [];
  let dc = nodes.get('dist');
  if (dl.length) {
    if (!dc) { dc = document.createElement('div'); dc.className = 'cast dist'; nodes.set('dist', dc); }
    const html = distHtml(dl);
    if (dc.dmHtml !== html) { dc.innerHTML = html; dc.dmHtml = html; }
    box.appendChild(dc);
  } else if (dc) { dc.remove(); nodes.delete('dist'); }
  const list = hudOn && !rows.length ? EXAMPLES()
    : [...(test ? [test.kind === 'mech' ? { key: 't-mech', kind: 'mech', you: true, cols: ['blue'] } : { key: 't-low', kind: 'lowhp', you: true, pct: 18 }] : []), ...rows];
  const keep = new Set(list.map((a) => a.key));
  if (dl.length) keep.add('dist');
  for (const [k, el] of nodes) if (!keep.has(k)) { el.remove(); nodes.delete(k); }
  for (const a of list) {
    let el = nodes.get(a.key);
    if (!el) { el = document.createElement('div'); nodes.set(a.key, el); }
    box.appendChild(el);
    const cls = `cast alert ${a.kind}`;
    if (el.className !== cls) el.className = cls;
    const html = rowHtml(a);
    if (el.dmHtml !== html) {
      el.innerHTML = html;
      el.dmHtml = html;
      el.dmFit = 0;
    }
  }
  box.hidden = !list.length && !dl.length;
  for (const a of list) if (a.kind === 'mech') fitLine(nodes.get(a.key));
  const h = box.hidden ? 0 : Math.ceil(box.getBoundingClientRect().bottom + 4);
  if (Math.abs(h - sizeSaid) >= 2) { sizeSaid = h; api.invoke('alerts-size', h).catch(() => {}); }
}

async function init() {
  await window.DMI18n?.ready;
  S = await api.invoke('get-settings').catch(() => null);
  look();
  window.DMI18n?.apply();
  api.on('settings', (s) => { S = s; look(); sizeSaid = -1; draw(); });
  api.on('alerts', take);
  api.on('alerts-test', takeTest);
  api.on('hud-mode', (m) => { hudOn = !!m?.on; draw(); });
  window.addEventListener('resize', () => { sizeSaid = -1; for (const el of nodes.values()) el.dmFit = 0; draw(); });
  document.fonts?.ready?.then(() => { for (const el of nodes.values()) el.dmFit = 0; draw(); }).catch(() => {});
  api.invoke('alerts-ready').catch(() => {});
}
init();
