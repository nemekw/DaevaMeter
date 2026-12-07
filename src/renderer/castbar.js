'use strict';
const { esc, applyTheme } = DM;
const t = DM.t;
const api = window.meter;
const $ = (id) => document.getElementById(id);

let S = null;
let C = { on: true };
let casts = [];
let soundCasts = [];
const heard = new Set();
let moving = false;
let hudOn = false;
const SLOT = Math.max(0, Math.min(2, Number(new URLSearchParams(location.search).get('slot')) || 0));
let raf = 0;
let ping = 0;

let audio = null;
function chime(volume, notes = [[740, 0], [740, 0.16]], kind = 'cast') {
  const v = Math.max(0, Math.min(1, Number(volume) || 0));
  if (!v) return false;
  try {
    audio ||= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    const len = ring(v, notes, kind, audio.currentTime + 0.02, audio.destination);
    sleepAfter(Math.max(2000, len * 1000 + 800));
    return true;
  } catch { return false;  }
}
function ring(v, notes, kind, now, dest) {
  const own = globalThis.DM?.ownSound?.play(kind, v, audio, now, dest) || 0;
  if (own) return own;
  const out = audio.createGain();
  out.gain.value = v * 0.2;
  const soft = audio.createBiquadFilter();
  soft.type = 'lowpass';
  soft.frequency.value = 2400;
  out.connect(soft);
  soft.connect(dest);
  let len = 0;
  for (const [f, at] of notes) {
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
    len = Math.max(len, at + 0.35);
  }
  return len;
}
const HIT_NOTES = [[740, 0]];
function wake() {
  try {
    audio ||= new AudioContext();
    sleepAfter(2500);
    if (audio.state === 'suspended') return audio.resume();
  } catch {  }
  return null;
}
function audioTimeOf(at) {
  const cur = audio.currentTime;
  let t = null;
  try {
    const ts = audio.getOutputTimestamp?.();
    if (ts && ts.performanceTime > 0 && Number.isFinite(ts.contextTime) && Math.abs(performance.now() - ts.performanceTime) < 150 && Math.abs(cur - ts.contextTime) < 0.15) t = ts.contextTime + (at - ts.performanceTime) / 1000;
  } catch { t = null; }
  if (t == null) t = cur + (at - performance.now()) / 1000 - (Number(audio.outputLatency) || Number(audio.baseLatency) || 0);
  return Math.max(cur, t);
}
function playHit(at) {
  const v = Math.max(0, Math.min(1, Number(C.volume) || 0));
  if (!v) return null;
  try {
    audio ||= new AudioContext();
    const when = audioTimeOf(at);
    const bus = audio.createGain();
    bus.connect(audio.destination);
    const len = ring(v, HIT_NOTES, 'cast', when, bus);
    sleepAfter(Math.max(2000, (when - audio.currentTime + len) * 1000 + 800));
    return { stop() { try { bus.disconnect(); } catch {  } } };
  } catch { return null;  }
}
let audioIdle = 0;
let audioBusyUntil = 0;
function sleepAfter(ms) {
  audioBusyUntil = Math.max(audioBusyUntil, Date.now() + ms);
  clearTimeout(audioIdle);
  audioIdle = setTimeout(() => { audio?.suspend?.().catch(() => {}); }, Math.max(0, audioBusyUntil - Date.now()));
}

function look() {
  C = { on: true, name: true, time: true, target: true, lethal: true, warnings: true, sound: false, soundAt: 'cast', soundLead: 0, pingEarly: false, lands: true, volume: 0.5, scale: 1, nameSize: 1, targetSize: 1, opacity: 0.92, ...(S?.castBar || {}) };
  if (S) applyTheme(S, { noScale: true, alpha: String(Math.max(0.3, Math.min(1, Number(C.opacity) || 0.92))) });
  const r = document.documentElement.style;
  r.setProperty('--s', String(Math.max(0.6, Math.min(1.6, Number(C.scale) || 1))));
  r.setProperty('--nm', String(Math.max(1, Math.min(2, Number(C.nameSize) || 1))));
  r.setProperty('--tg', String(Math.max(1, Math.min(2, Number(C.targetSize) || 1))));
  if (S?.accent) r.setProperty('--accent', S.accent);
  document.documentElement.dataset.bare = C.style === 'bars' ? '1' : '0';
  if (!window.DMEmbed) DM.ownSound?.want(S, ['cast']);
  const gap = Number(C.gap);
  r.setProperty('--gap', String(Number.isFinite(gap) && gap >= 0 && gap <= 60 ? Math.round(gap) : 6));
  $('casts')?.classList.toggle('across', C.layout !== 'separate' && C.dir === 'across');
}

const SAMPLE_NAMES = ['Example skill', 'Area attack', 'Heavy strike'];
const SAMPLE = () => {
  const now = performance.now();
  const ms = 2500;
  const land = C.lands ? 800 : 0;
  const cycle = ms + (land ? land + 500 : 0);
  const apart = C.layout === 'separate';
  const n = hudOn && !apart ? Math.max(1, Math.min(3, Number(C.most) || 3)) : 1;
  return Array.from({ length: n }, (_, i) => {
    const k = apart ? SLOT : i;
    const at = now - ((now + k * 700) % cycle);
    const out = now - at >= ms;
    return {
      seq: -(k + 1), boss: t('Boss'), skill: 0, name: t(SAMPLE_NAMES[k] || SAMPLE_NAMES[0]), age: 0, ms, land: land || null, state: out ? 'out' : 'cast', endAge: out ? now - at - ms : null,
      target: k === 0 ? { you: true } : { name: t('Target name'), area: k === 1 }, aoe: k === 1, hit: k === 0 ? { dmg: 18400, fromYou: true, hp: 15000, max: 21000, lethal: true } : null, at, got: now,
    };
  });
};

let testCast = null;
let testSeen = 0;
let testTimers = [];
const FADE_OUT_MS = 450 + 400;
function castTest(m) {
  if (!m || window.DMEmbed || SLOT > 0 || moving || !m.id || m.id === testSeen) return;
  testSeen = m.id;
  const now = performance.now();
  let ms = Math.max(1000, Math.min(6000, Number(m.ms) || 3000));
  const hits = C.sound && C.soundAt === 'hit' ? [0, 500, 1000] : null;
  if (hits) ms = Math.max(1000, ms - 1000);
  const land = hits && C.lands ? hits[hits.length - 1] : 0;
  testCast = { seq: -100, boss: '', name: t('Example skill'), age: 0, ms, land: hits ? hits[hits.length - 1] : null, ...(hits ? { hits } : {}), state: 'cast', endAge: null, target: { you: true }, aoe: false, hit: null, at: now, got: now };
  for (const x of testTimers) clearTimeout(x);
  testTimers = [
    setTimeout(() => { if (testCast) testCast = { ...testCast, state: 'out', endAge: 0, got: performance.now() }; planSounds(); redraw(); }, ms),
    setTimeout(() => { testCast = null; planSounds(); redraw(); }, ms + (land ? land + 150 + FADE_MS : FADE_OUT_MS) + 100),
  ];
  if (C.sound && C.soundAt !== 'hit' && chime(C.volume)) api.invoke('sound-played', { from: 'cast', test: true, boss: '', name: testCast.name, why: ['at you'] }).catch(() => {});
  planSounds();
  redraw();
}

function staticHtml(c) {
  const youOrAll = (c.target && c.target.you) || c.atYou || c.aoe;
  const lethal = !!(c.hit && c.hit.lethal);
  const parts = [];
  if (C.target) {
    const how = KINDS[c.kind] ? `<span class="tag kind">${esc(t(KINDS[c.kind]))}</span>` : c.target?.area ? `<span class="tag area" data-tip="${esc(t('An area attack: it has hit others beside its target before'))}">${esc(t('AREA'))}</span>` : '';
    if (c.target) parts.push(`<span class="tg${c.target.you ? ' you' : ''}">→ <b>${esc(c.target.you ? t('You') : c.target.none ? t('None') : c.target.name || t('someone'))}</b>${how ? ` ${how}` : ''}</span>`);
    else if (c.aoe) parts.push(`<span class="tg">${esc(t('all around it'))}${KINDS[c.kind] ? ` ${how}` : ''}</span>`);
  }
  if (C.lethal && lethal && youOrAll && !c.brk?.broken) parts.push(`<span class="tag lethal">${esc(t('LETHAL'))}</span>`);
  if (c.brk?.broken) parts.unshift(`<span class="tag broken">${esc(t('BROKEN'))}</span>`);
  else if (c.state === 'stopped') parts.push(`<span class="tag stop">${esc(t('Stopped'))}</span>`);
  else if (c.brk) parts.unshift(`<span class="tag brk" data-tip="${esc(t('Break its stagger bar before the cast ends, or it kills'))}">${esc(t('BREAK'))}<span class="bk"></span></span>`);
  const hs = laterHits(c);
  let bar = '<div class="bar"><i></i></div>';
  if (hs.length) {
    const g = gapGeom(c, hs);
    bar = `<div class="tl${instant(c) ? ' whole' : ''}" style="--cut:${g.cut}%" data-tip="${esc(t(hs.length > 1 ? 'The red part: after it comes out; each diamond, a hit' : 'The red part: after it comes out, up to its hit'))}"><div class="bar wu"><i></i></div><div class="bar win"><i></i></div><span class="dia">${g.at.map((p) => `<b style="left:${p}%"></b>`).join('')}</span></div>`;
  }
  const many = Number(c.n) > 1 ? `<span class="xn">×${Math.round(Number(c.n))}</span>` : '';
  return `<div class="top"><span class="nm">${C.name ? esc(labelOf(c)) + many : ''}</span>${C.time ? `<span class="ph">${esc(t('HIT IN'))}</span><span class="tm"></span>` : ''}</div>`
    + bar + `<div class="sub">${parts.join('')}</div>`;
}

function instant(c) {
  return !(Number(c.ms) > 0);
}

const KINDS = { aoe: 'AOE', circle: 'CIRCLE', cone: 'CONE', line: 'LINE', donut: 'DONUT', cross: 'CROSS' };
const KIND_NAMES = { aoe: 'Room-wide AoE', circle: 'Circle AoE', cone: 'Cone AoE', line: 'Line AoE', donut: 'Donut AoE', cross: 'Cross AoE' };
const HOW_NAMES = { charge: 'Charge (line)', leap: 'Moves, then circle', 'circle-each': 'Circle on each player', 'line-each': 'Line on each player', 'cone-each': 'Cone on each player', 'donut-each': 'Donut on each player', 'cross-each': 'Cross on each player', 'circle-scatter': 'Scattered circles', 'line-scatter': 'Scattered lines', 'cone-scatter': 'Scattered cones', 'donut-scatter': 'Scattered donuts', 'cross-scatter': 'Scattered crosses', 'circle-under': 'Circles under players', 'line-under': 'Lines under players', 'cone-under': 'Cones under players', 'donut-under': 'Donuts under players', 'cross-under': 'Crosses under players' };
function labelOf(c) {
  if (c.name) return c.name;
  if (HOW_NAMES[c.how]) return t(HOW_NAMES[c.how]);
  if (KIND_NAMES[c.how]) return t(KIND_NAMES[c.how]);
  if (KIND_NAMES[c.kind]) return t(KIND_NAMES[c.kind]);
  return c.target?.area || c.aoe ? t('AoE') : t('Unnamed');
}

function hitsOf(c) {
  return Array.isArray(c.hits) ? c.hits.filter((h) => Number.isFinite(h) && h >= 0) : [];
}

function laterHits(c) {
  if (landCut(c) == null) return [];
  const hs = hitsOf(c).filter((h) => h > 0);
  return hs.length ? hs : [c.land];
}

const WIN_MOST = 45, DIA_GAP = 7;
function gapGeom(c, hs) {
  const cast = Math.max(1, endOf(c) - c.at);
  const span = Math.max(Number(c.land) || 0, ...hs, 1);
  let cut = Math.max(100 - WIN_MOST, (cast / (cast + span)) * 100);
  const need = (hs.length - 1) * DIA_GAP + 2;
  if (100 - cut < need) cut = Math.max(100 - WIN_MOST, 100 - need);
  if (instant(c)) cut = 0;
  const s = [...hs].sort((a, b) => a - b);
  const n = s.length, lo = cut + 1;
  const at = s.map((h) => cut + (100 - cut) * (h / span));
  for (let i = 0; i < n; i++) at[i] = Math.max(at[i], i ? at[i - 1] + DIA_GAP : lo);
  for (let i = n - 1; i >= 0; i--) at[i] = Math.min(at[i], i === n - 1 ? 100 : at[i + 1] - DIA_GAP);
  if (n && at[0] < lo) for (let i = 0; i < n; i++) at[i] = n > 1 ? lo + ((100 - lo) * i) / (n - 1) : 100;
  const f = (p) => Math.max(0, Math.min(100, p)).toFixed(3);
  const path = s.map((h, i) => [h, ((at[i] - cut) / Math.max(1e-9, 100 - cut)) * 100]);
  return { cast, span, cut: f(cut), at: at.map(f), path };
}

function fillPath(el, end, path, now, which, anim) {
  const bar = el[which];
  if (!bar) return;
  el[anim]?.cancel();
  el[anim] = null;
  const pts = [[0, 0], ...path];
  const lastP = pts[pts.length - 1];
  const t = now - end;
  let x = lastP[1];
  for (let i = 1; i < pts.length; i++) {
    if (t < pts[i][0]) { const a = pts[i - 1], b = pts[i]; x = a[1] + ((b[1] - a[1]) * Math.max(0, t - a[0])) / Math.max(1, b[0] - a[0]); break; }
  }
  const at = (p) => `translateX(${(p - 100).toFixed(3)}%)`;
  const from = at(x);
  const left = lastP[0] - t;
  if (left <= 0 || typeof bar.animate !== 'function') { bar.style.transform = left <= 0 ? at(lastP[1]) : from; return; }
  bar.style.transform = from;
  const kf = [{ transform: from, offset: 0 }];
  for (const [ms, p] of pts) if (ms > t) kf.push({ transform: at(p), offset: Math.min(1, (ms - t) / left) });
  el[anim] = bar.animate(kf, { duration: left, easing: 'linear', fill: 'both' });
}

function still(el, which, anim, pct) {
  el[anim]?.cancel();
  el[anim] = null;
  if (el[which]) el[which].style.transform = `translateX(${pct}%)`;
}

function endedAt(c) {
  if (c.state === 'cast' || c.endAge == null || !Number.isFinite(Number(c.endAge)) || !Number.isFinite(c.got)) return endOf(c);
  const early = C.pingEarly && ping > 0 ? Math.min(ping, c.ms) : 0;
  return c.got - Number(c.endAge) - early;
}

function landCut(c) {
  if (!C.lands || !(c.land > 0) || c.state === 'stopped') return null;
  const cast = Math.max(1, endOf(c) - c.at);
  return cast / (cast + c.land);
}

function fadeAt(c, landAt) {
  return Math.max(landAt + 150, Number.isFinite(c.outSeen) ? c.outSeen : 0);
}

function endOf(c) {
  const early = C.pingEarly && ping > 0 ? Math.min(ping, c.ms) : 0;
  return c.at + c.ms - early;
}

function glide(el, start, end, now, which = 'dmBar', anim = 'dmAnim') {
  const bar = el[which];
  if (!bar) return;
  el[anim]?.cancel();
  el[anim] = null;
  const left = end - now;
  const f0 = Math.max(0, Math.min(1, (now - start) / Math.max(1, end - start)));
  const from = `translateX(${((f0 - 1) * 100).toFixed(3)}%)`;
  if (left <= 0 || typeof bar.animate !== 'function') { bar.style.transform = left <= 0 ? 'translateX(0%)' : from; return; }
  bar.style.transform = from;
  const delay = Math.max(0, start - now);
  el[anim] = bar.animate([{ transform: from }, { transform: 'translateX(0%)' }], { duration: Math.min(left, end - start), delay, easing: 'linear', fill: 'both' });
}

const nodes = new Map();
const FADE_MS = 400;
function draw() {
  raf = 0;
  const now = performance.now();
  const list = moving ? SAMPLE() : testCast ? [...casts, testCast] : casts;
  const box = $('casts');
  box.classList.toggle('wrap', !moving && !!testCast);
  const seen = new Set();
  for (const c of list) if (!nodes.has(c.seq)) { const el = document.createElement('div'); nodes.set(c.seq, el); box.appendChild(el); }
  const want = list.map((c) => nodes.get(c.seq));
  const has = new Set(want);
  const now0 = [...box.children].filter((el) => has.has(el));
  if (now0.some((el, i) => el !== want[i])) for (const el of want) { box.appendChild(el); el.dmKey = ''; }
  for (const c of list) {
    seen.add(c.seq);
    const el = nodes.get(c.seq);
    const lethal = !!(c.hit && c.hit.lethal);
    const end = endedAt(c);
    const landAt = landCut(c) != null ? end + c.land : 0;
    const coming = c.state === 'cast' || (landAt > 0 && now < landAt);
    const brk = !!c.brk && !c.brk.broken && c.state === 'cast';
    const warn = !brk && C.warnings && coming && c.state !== 'stopped' && ((c.target && c.target.you) || c.atYou || lethal);
    const sinceEnd = c.state === 'cast' ? 0 : (Number(c.endAge) || 0) + (now - c.got);
    const stay = 450 + (Number(c.hold) || 0);
    const done = !moving && c.state !== 'cast' && (landAt > 0 ? now > fadeAt(c, landAt) : sinceEnd > stay);
    const hs = laterHits(c);
    const hitting = hs.length > 0 && now >= end && now < landAt && c.state !== 'stopped';
    const k = hitting ? hs.findIndex((h) => end + h > now) : -1;
    const landed = hs.length > 0 && landAt > 0 && now >= landAt;
    const cls = `cast ${c.state}${warn ? ' warn' : ''}${warn && lethal ? ' lethal' : ''}${brk ? ' brk' : ''}${c.brk?.broken ? ' broken' : ''}${hitting ? ' hitting' : ''}${landed ? ' landed' : ''}${done ? ' done' : ''}`;
    if (el.className !== cls) el.className = cls;
    const gone = done && (landAt > 0 ? now > fadeAt(c, landAt) + FADE_MS : sinceEnd > stay + FADE_MS);
    if (el.hidden !== gone) el.hidden = gone;
    const html = staticHtml(c);
    if (el.dmHtml !== html) {
      el.innerHTML = html;
      el.dmHtml = html;
      el.dmBar = el.querySelector('.bar i');
      el.dmWin = el.querySelector('.bar.win i');
      el.dmPips = [...el.querySelectorAll('.dia b')];
      el.dmTm = el.querySelector('.tm');
      el.dmBk = el.querySelector('.tag.brk .bk');
      el.dmAnim = null;
      el.dmWinAnim?.cancel();
      el.dmWinAnim = null;
      el.dmKey = '';
    }
    const key = hitting ? `h|${Math.round(end)}` : landed ? 'landed' : c.state === 'cast' ? `${Math.round(c.at)}|${Math.round(end)}` : 'end';
    if (el.dmKey !== key) {
      el.dmKey = key;
      if (hitting) { still(el, 'dmBar', 'dmAnim', 0); fillPath(el, end, gapGeom(c, hs).path, now, 'dmWin', 'dmWinAnim'); }
      else if (key === 'landed') { still(el, 'dmBar', 'dmAnim', 0); still(el, 'dmWin', 'dmWinAnim', 0); }
      else if (c.state === 'cast') { glide(el, c.at, end, now); still(el, 'dmWin', 'dmWinAnim', -100); }
      else { still(el, 'dmBar', 'dmAnim', 0); still(el, 'dmWin', 'dmWinAnim', -100); }
    }
    for (let i = 0; i < (el.dmPips?.length || 0); i++) {
      const p = el.dmPips[i];
      const pc = end + hs[i] <= now ? 'gone' : i === k ? 'next' : '';
      if (p.className !== pc) p.className = pc;
    }
    if (el.dmBk) {
      const pct = `${Math.round(Math.max(0, Math.min(1, Number(c.brk?.left) || 0)) * 100)}%`;
      if (el.dmBk.textContent !== pct) el.dmBk.textContent = pct;
    }
    if (el.dmTm) {
      const next = hitting ? end + hs[k] : 0;
      const txt = hitting ? `${(Math.max(0, next - now) / 1000).toFixed(1)} s` : c.state === 'cast' && !landed ? `${(Math.max(0, end - now) / 1000).toFixed(1)} s` : '';
      if (el.dmTm.textContent !== txt) el.dmTm.textContent = txt;
    }
  }
  for (const [seq, el] of nodes) if (!seen.has(seq)) { el.dmAnim?.cancel(); el.dmWinAnim?.cancel(); el.dmLandAnim?.cancel(); el.remove(); nodes.delete(seq); }
  reportLayout();
  if (list.some((c) => c.state === 'cast' || (landCut(c) != null && now < endedAt(c) + c.land + 600) || !nodes.get(c.seq)?.hidden) || moving) raf = requestAnimationFrame(draw);
}

let sizeSaid = -1;
let regionsSaid = '';
function reportLayout() {
  const box = $('casts');
  const mv = $('move');
  const h = Math.ceil(box.getBoundingClientRect().bottom + (moving && !mv.hidden ? mv.getBoundingClientRect().height + 8 : 0));
  if (Math.abs(h - sizeSaid) >= 2) { sizeSaid = h; api.invoke('castbar-size', h).catch(() => {}); }
  let rects = moving ? [box, mv].filter((e) => e && !e.hidden).map((e) => { const r = e.getBoundingClientRect(); return { x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil(r.height) }; }).filter((r) => r.width > 0 && r.height > 0) : [];
  if (moving && hudOn) {
    const cs = [...box.querySelectorAll('.cast')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
    if (cs.length) {
      const l = Math.floor(Math.min(...cs.map((r) => r.left))), tp = Math.floor(Math.min(...cs.map((r) => r.top)));
      rects = [{ x: Math.max(0, l), y: Math.max(0, tp), width: Math.ceil(Math.max(...cs.map((r) => r.right))) - l, height: Math.ceil(Math.max(...cs.map((r) => r.bottom))) - tp }];
    }
  }
  const key = JSON.stringify(rects);
  if (key !== regionsSaid) { regionsSaid = key; api.invoke('castbar-regions', rects).catch(() => {}); }
}
const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };

function take(d) {
  const now = performance.now();
  const list = Array.isArray(d?.list) ? d.list : [];
  if (Number.isFinite(d?.ping)) ping = Math.max(0, Math.min(400, d.ping));
  const prev = new Map(casts.map((c) => [c.seq, c]));
  const RESTART_MS = 250;
  casts = list.map((c) => {
    const fresh = now - Math.max(0, Number(c.age) || 0);
    const was = prev.get(c.seq)?.at;
    const outSeen = c.state !== 'cast' && Number.isFinite(Number(c.outAge)) ? now - Math.max(0, Number(c.outAge)) : null;
    return { ...c, at: was != null && Math.abs(was - fresh) < RESTART_MS ? was : fresh, got: now, ...(outSeen != null ? { outSeen } : {}) };
  });
  for (const c of casts) {
    const k = c.brk && !c.brk.broken ? `brk${c.seq}` : c.seq;
    if (heard.has(k) || c.state !== 'cast') continue;
    heard.add(k);
    heard.add(c.seq);
    if (c.moved || heard.has(`rang${c.seq}`)) continue;
    if (C.sound && C.soundAt !== 'hit' && !d?.quiet && !window.DMEmbed && loud(c)) {
      if (chime(C.volume)) {
        const why = [(c.target && c.target.you) || c.atYou ? 'at you' : '', c.hit && c.hit.lethal ? 'could kill you' : '', c.brk ? 'break check' : ''].filter(Boolean);
        api.invoke('sound-played', { from: 'cast', boss: c.boss || '', name: c.name || '', why }).catch(() => {});
      }
      heard.add(`rang${c.seq}`);
    }
  }
  if (heard.size > 200) {
    const keep = new Set(casts.flatMap((c) => [c.seq, `brk${c.seq}`, `rang${c.seq}`]));
    for (const s of [...heard].slice(0, 100)) if (!keep.has(s)) heard.delete(s);
  }
  soundCasts = Array.isArray(d?.all) ? soundAll(d.all, now) : casts;
  quietNow = !!d?.quiet;
  planSounds();
  redraw();
}
function soundAll(all, now) {
  const mine = new Map(casts.map((c) => [c.seq, c]));
  const before = new Map(soundCasts.map((c) => [c.seq, c]));
  return all.map((c) => {
    if (mine.has(c.seq)) return mine.get(c.seq);
    const fresh = now - Math.max(0, Number(c.age) || 0);
    const was = before.get(c.seq)?.at;
    return { ...c, at: was != null && Math.abs(was - fresh) < 250 ? was : fresh, got: now };
  });
}

function loud(c) {
  return !!((c.target && c.target.you) || c.atYou || (c.hit && c.hit.lethal && c.isBoss !== false) || c.brk);
}

let quietNow = false;
let hitPlan = null;
const loudSeqs = new Set();
function hitTimes(c) {
  if (c.state === 'stopped' || c.brk?.broken) return [];
  return window.DMHitSound.hitsAt(endedAt(c), { later: landCut(c) != null, land: c.land, hits: hitsOf(c) });
}
function planSounds() {
  const HS = window.DMHitSound;
  if (!HS) return;
  if (!C.sound || C.soundAt !== 'hit' || window.DMEmbed || moving || SLOT > 0) { hitPlan?.clear(); return; }
  hitPlan ||= HS.scheduler({
    now: () => performance.now(), later: (fn, ms) => setTimeout(fn, ms), cancel: (x) => clearTimeout(x),
    wake, sound: (at) => playHit(at), quiet: () => quietNow,
    say: (e) => api.invoke('sound-played', { ...e.info, hit: { n: e.i + 1, of: e.n, before: HS.leadOf(C.soundLead) } }).catch(() => {}),
  });
  if (quietNow) hitPlan.hush();
  const lead = HS.leadOf(C.soundLead);
  const keys = new Set();
  for (const c of testCast ? [...soundCasts, testCast] : soundCasts) {
    const test = c === testCast;
    if (!test && (!(Number(c.ms) > 0) || !(loudSeqs.has(c.seq) || loud(c)))) continue;
    if (!test) loudSeqs.add(c.seq);
    const key = test ? 'test' : c.seq;
    keys.add(key);
    const why = test ? ['at you'] : [(c.target && c.target.you) || c.atYou ? 'at you' : '', c.hit && c.hit.lethal ? 'could kill you' : '', c.brk ? 'break check' : ''].filter(Boolean);
    hitPlan.set(key, hitTimes(c).map((at) => at - lead), { test, info: { from: 'cast', ...(test ? { test: true } : {}), boss: c.boss || '', name: c.name || '', why } });
  }
  hitPlan.keep(keys);
  if (hitPlan.list().some((e) => e.state === 'wait')) wake();
  if (loudSeqs.size > 200) { const now = new Set(soundCasts.map((c) => c.seq)); for (const s of [...loudSeqs].slice(0, 100)) if (!now.has(s)) loudSeqs.delete(s); }
}

$('done').onclick = () => api.invoke('castbar-move', false).catch(() => {});

let drag = null;
function dragTo(dx, dy) {
  drag.busy = true;
  api.invoke('castbar-drag', { phase: 'move', dx, dy }).catch(() => {}).finally(() => {
    if (!drag) return;
    drag.busy = false;
    if (drag.next) { const [x, y] = drag.next; drag.next = null; dragTo(x, y); }
  });
}
document.addEventListener('pointerdown', (e) => {
  if (!moving || hudOn || e.button !== 0 || e.target.closest?.('#done')) return;
  const grip = !!e.target.closest?.('#grip');
  drag = { id: e.pointerId, x: e.screenX, y: e.screenY, busy: false, next: null, grip };
  try { document.body.setPointerCapture(e.pointerId); } catch {  }
  api.invoke('castbar-drag', grip ? { phase: 'size-start', gx: e.clientX } : { phase: 'start' }).catch(() => {});
  e.preventDefault();
});
function sizeTo(dx) {
  drag.busy = true;
  api.invoke('castbar-drag', { phase: 'size', dx }).catch(() => {}).finally(() => {
    if (!drag) return;
    drag.busy = false;
    if (drag.next) { const [x] = drag.next; drag.next = null; sizeTo(x); }
  });
}
document.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!(e.buttons & 1)) { dragEnd(e); return; }
  const dx = e.screenX - drag.x, dy = e.screenY - drag.y;
  if (drag.busy) drag.next = [dx, dy];
  else if (drag.grip) sizeTo(dx);
  else dragTo(dx, dy);
});
function dragEnd(e) {
  if (!drag || (e && e.pointerId !== drag.id)) return;
  const last = drag.next;
  const { grip, x: x0 } = drag;
  drag = null;
  if (grip) {
    const dx = e?.type === 'pointerup' && Number.isFinite(e.screenX) ? e.screenX - x0 : last ? last[0] : null;
    api.invoke('castbar-drag', { phase: 'size-end', dx }).catch(() => {});
    return;
  }
  const end = () => api.invoke('castbar-drag', { phase: 'end' }).catch(() => {});
  if (last) api.invoke('castbar-drag', { phase: 'move', dx: last[0], dy: last[1] }).catch(() => {}).finally(end);
  else end();
}
document.addEventListener('pointerup', dragEnd);
document.addEventListener('pointercancel', dragEnd);
window.addEventListener('blur', () => dragEnd());

async function init() {
  await window.DMI18n?.ready;
  S = await api.invoke('get-settings').catch(() => null);
  look();
  window.DMI18n?.apply();
  const moveLook = () => {
    $('done').hidden = hudOn;
    $('grip').hidden = SLOT > 0;
    $('moveLabel').textContent = t('Drag to move the boss casts tracker');
    $('move').hidden = !moving || hudOn;
    document.documentElement.classList.toggle('hud', hudOn);
  };
  api.on('settings', (s) => {
    const was = C.pingEarly;
    S = s;
    look();
    if (C.pingEarly !== was) for (const el of nodes.values()) el.dmKey = '';
    moveLook();
    planSounds();
    redraw();
  });
  api.on('casts', take);
  api.on('cast-test', castTest);
  api.on('castbar-mode', (m) => {
    moving = !!m?.move;
    hudOn = !!m?.hud;
    if (!moving) drag = null;
    document.documentElement.classList.toggle('moving', moving);
    moveLook();
    regionsSaid = '';
    planSounds();
    redraw();
  });
  window.addEventListener('resize', () => { sizeSaid = -1; regionsSaid = ''; redraw(); });
  api.invoke('castbar-ready').catch(() => {});
  setInterval(() => { if (casts.length || nodes.size || moving) redraw(); }, 250);
}
init();
