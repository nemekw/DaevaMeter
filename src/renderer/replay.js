(() => {
'use strict';
const { esc, fmtTime, classInfo, CLASS_ICONS } = window.DM;
const t = (k, v) => window.DM.t(k, v);

const SPEEDS = [0.5, 1, 2, 4];
const FLASH_MS = 650;
const HIT_MS = 750;
const UNSURE_MS = 2500;
const LINGER_MS = 2500;
const SHOT_MS = 700;
const STEP_MS = 550;
const WARN = '255,176,64';
const HIT = '255,86,86';
const BOSS = '214,70,70';
const ALLY_AREA_MS = 1500;
const ALLY_SHOT_MS = 700;
const ALLY_R = 300;
const MOMENT_BEFORE_MS = 3000;
const DEATH_HITS_MS = 6000;
const MANY_HIT = 3;
const BIG_AREA = 3000;
const ALLY_REACH = 6000;
const BOSS_PICS = () => (typeof window.DMReplayBossPics === 'string' ? window.DMReplayBossPics : '../../assets/bosses/');
const bossImgs = new Map();
function bossImage(pic) {
  if (typeof pic !== 'string' || !/^[a-z0-9_]{1,80}$/i.test(pic)) return null;
  let img = bossImgs.get(pic);
  if (!img) { img = new Image(); img.onload = () => dirty(); img.src = `${BOSS_PICS()}${pic}.webp`; bossImgs.set(pic, img); }
  return img.complete && img.naturalWidth ? img : null;
}

let st = null;
let memo = null;

const icons = new Map();
function classImage(cls) {
  if (!CLASS_ICONS?.[cls]) return null;
  let img = icons.get(cls);
  if (!img) { img = new Image(); img.src = CLASS_ICONS[cls]; img.onload = () => dirty(); icons.set(cls, img); }
  return img;
}

const JUMP = 1000;
const JUMP_SPEED = 1500;
const TWINS_MS = 300;
const KIND_NAMES = { aoe: 'Room-wide AoE', circle: 'Circle AoE', cone: 'Cone AoE', line: 'Line AoE', donut: 'Donut AoE', cross: 'Cross AoE' };
const HOW_NAMES = { charge: 'Charge (line)', leap: 'Moves, then circle', 'circle-each': 'Circle on each player', 'line-each': 'Line on each player', 'cone-each': 'Cone on each player', 'donut-each': 'Donut on each player', 'cross-each': 'Cross on each player', 'circle-scatter': 'Scattered circles', 'line-scatter': 'Scattered lines', 'cone-scatter': 'Scattered cones', 'donut-scatter': 'Scattered donuts', 'cross-scatter': 'Scattered crosses', 'circle-under': 'Circles under players', 'line-under': 'Lines under players', 'cone-under': 'Cones under players', 'donut-under': 'Donuts under players', 'cross-under': 'Crosses under players' };
const twinsOf = (w) => (w.twins > 1 ? ` ×${w.twins}` : '');
function posAt(pts, tm) {
  if (!pts || !pts.length) return null;
  const n = pts.length / 3;
  if (tm <= pts[0]) return [pts[1], pts[2], pts[0] - tm];
  if (tm >= pts[(n - 1) * 3]) return [pts[(n - 1) * 3 + 1], pts[(n - 1) * 3 + 2], tm - pts[(n - 1) * 3]];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid * 3] <= tm) lo = mid; else hi = mid; }
  const t0 = pts[lo * 3], t1 = pts[hi * 3];
  const jump = Math.hypot(pts[hi * 3 + 1] - pts[lo * 3 + 1], pts[hi * 3 + 2] - pts[lo * 3 + 2]);
  if (jump > JUMP && (jump * 1000) / Math.max(1, t1 - t0) > JUMP_SPEED) return [pts[lo * 3 + 1], pts[lo * 3 + 2], Math.min(tm - t0, t1 - tm)];
  const f = t1 > t0 ? (tm - t0) / (t1 - t0) : 0;
  return [pts[lo * 3 + 1] + (pts[hi * 3 + 1] - pts[lo * 3 + 1]) * f, pts[lo * 3 + 2] + (pts[hi * 3 + 2] - pts[lo * 3 + 2]) * f, Math.min(tm - t0, t1 - tm)];
}

const FLICK = 500;
const SAME = 30;
const RUN = 900;
const FLICK_EXACT = 100;
const FLICK_NEAR = 250;
function steady(pts) {
  if (!Array.isArray(pts) || pts.length < 9) return pts;
  const n = Math.floor(pts.length / 3);
  const keep = new Array(n).fill(true);
  const d = (a, b) => Math.hypot(pts[a * 3 + 1] - pts[b * 3 + 1], pts[a * 3 + 2] - pts[b * 3 + 2]);
  const v = (a, b) => d(a, b) / Math.max(0.05, (pts[b * 3] - pts[a * 3]) / 1000);
  const back = (p, i, out, exact) => {
    let j = i;
    while (j < n && j - i < 3 && d(p, j) >= out) j++;
    if (!(j > i && j < n && pts[j * 3] - pts[p * 3] <= 6000)) return 0;
    if (d(p, j) < 1 || (!exact && d(p, j) <= SAME && (v(p, i) > RUN || v(j - 1, j) > RUN))) return j;
    return 0;
  };
  let i = 1;
  while (i < n - 1) {
    const p = i - 1;
    const j = back(p, i, FLICK, false) || back(p, i, FLICK_NEAR, false) || back(p, i, FLICK_EXACT, true);
    if (j) {
      for (let k = i; k < j; k++) keep[k] = false;
      i = j + 1;
    } else i++;
  }
  if (keep.every(Boolean) && n * 3 === pts.length) return pts;
  const out = [];
  for (let k = 0; k < n; k++) if (keep[k]) out.push(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]);
  return out;
}

function partyDeaths(R) {
  const deaths = (Array.isArray(R.deaths) ? R.deaths : []).slice();
  const revives = (Array.isArray(R.revives) ? R.revives : []).slice();
  const php = Array.isArray(R.php) ? R.php : [];
  const taken = Array.isArray(R.taken) ? R.taken : Array.isArray(R.hits) ? R.hits : [];
  const last = new Map();
  const lastPm = new Map();
  const down = new Map();
  for (const [tm, id, pm] of php.slice().sort((a, b) => a[0] - b[0])) {
    const prev = last.get(id);
    const prevPm = lastPm.get(id);
    last.set(id, tm);
    lastPm.set(id, pm);
    if (pm <= 0) {
      if (down.has(id)) continue;
      const from = prev ?? tm - 1500;
      const blow = taken.filter((h) => h[3] === id && h[0] > from && h[0] <= tm + 100).pop();
      if (!(blow && tm - blow[0] <= 1500) && !(prevPm > 0 && prev != null && tm - prev <= 4000)) continue;
      const at = blow ? blow[0] : tm;
      down.set(id, at);
      if (!deaths.some(([dt, did]) => did === id && dt >= at - 3000 && dt <= tm + 1000)) deaths.push([at, id]);
    } else if (down.has(id)) {
      const at = down.get(id);
      down.delete(id);
      if (!revives.some(([rt, rid]) => rid === id && rt > at && rt <= tm + 1000)) revives.push([tm, id]);
    }
  }
  return { deaths: deaths.sort((a, b) => a[0] - b[0]), revives: revives.sort((a, b) => a[0] - b[0]) };
}

function prepare(R) {
  R = { ...R, ...partyDeaths(R) };
  const skill = (code) => R.skills[code] || { name: null, anchor: 'aim', r: 600, learned: 'guess' };
  const name = (code) => {
    const n = skill(code).name || R.takenNames?.[code];
    if (n && n !== 'Attack') return n;
    const h = skill(code).how || R.takenHows?.[code];
    if (HOW_NAMES[h] || KIND_NAMES[h]) return t(HOW_NAMES[h] || KIND_NAMES[h]);
    const k = skill(code).kind || R.takenKinds?.[code];
    return KIND_NAMES[k] ? t(KIND_NAMES[k]) : t('Unnamed attack');
  };
  const whole = (p) => (Array.isArray(p) && p.length % 3 ? p.slice(0, p.length - (p.length % 3)) : p);
  const ents = R.ents.map((e) => { const raw = whole(e.pts); return { ...e, raw, pts: e.kind === 'player' ? steady(raw) : raw, info: e.kind === 'player' ? classInfo(e.cls) : null }; });
  const byId = new Map(ents.map((e) => [e.id, e]));
  const order = R.bosses || [];
  const bosses = ents.filter((e) => e.kind === 'boss').sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const players = ents.filter((e) => e.kind === 'player').sort((a, b) => (b.self ? 1 : 0) - (a.self ? 1 : 0));
  const facing = new Map();
  for (const [tm, actor, , , ang] of [...R.windups, ...R.casts]) { let a = facing.get(actor); if (!a) facing.set(actor, a = []); a.push([tm, ang]); }
  for (const a of facing.values()) a.sort((x, y) => x[0] - y[0]);
  const windups = R.windups.map(([tm, actor, code, target, ang, x, y, ms]) => ({ t: tm, end: tm + ms, actor, code, target, ang, x, y, ms }));
  const releases = R.casts.map(([tm, actor, code, target, ang, x, y, use]) => ({ t: tm, actor, code, target, ang, x, y, use }));
  for (const w of windups) {
    const rel = releases.find((c) => c.code === w.code && c.actor === w.actor && c.t >= w.t - 50 && c.t <= w.end + 1500 && !c.windup);
    if (rel) { rel.windup = w; w.end = Math.max(w.t + 100, rel.t); w.out = rel; }
  }
  const hits = R.hits.map(([tm, actor, code, target, dmg, use]) => ({ t: tm, actor, code, target, dmg, use }));
  const taken = Array.isArray(R.taken) ? R.taken.map(([tm, actor, code, target, dmg, use]) => ({ t: tm, actor, code, target, dmg, use })) : hits;
  const same = (a, b) => !Number.isInteger(a.use) || !Number.isInteger(b.use) || a.use === b.use;
  const own = new Set(bosses.map((b) => b.id));
  const family = new Set(R.casts.filter((c) => own.has(c[1])).map((c) => Math.floor(c[2] / 1000)));
  const bossSide = (actor, code) => own.has(actor) || family.has(Math.floor(code / 1000));
  for (const w of windups) {
    if (w.out || !bossSide(w.actor, w.code)) continue;
    if (!hits.some((h) => h.actor === w.actor && h.code === w.code && h.t >= w.end - 200 && h.t - w.end <= 4000)) continue;
    const rel = { t: w.end, actor: w.actor, code: w.code, target: w.target, ang: w.ang, x: w.x, y: w.y, use: undefined, windup: w, unseen: true };
    releases.push(rel);
    w.out = rel;
  }
  {
    const unnamed = t('Unnamed attack');
    const before = (code) => { const n = skill(code).name || R.takenNames?.[code]; return n && n !== 'Attack' ? n : unnamed; };
    const byName = new Map();
    for (const w of [...windups].sort((a, b) => a.t - b.t)) {
      const k = before(w.code);
      w.shown = name(w.code);
      const list = byName.get(k) || [];
      const lead = list.find((l) => Math.abs(l.t - w.t) <= TWINS_MS && Math.abs(l.end - w.end) <= TWINS_MS);
      if (lead) { w.twinOf = lead; lead.twins = (lead.twins || 1) + 1; if (lead.shown !== w.shown) lead.shown = unnamed; } else list.push(w);
      byName.set(k, list);
    }
  }
  releases.sort((a, b) => a.t - b.t);
  for (const h of hits) {
    let best = null;
    for (const c of releases) if (c.actor === h.actor && c.code === h.code && same(c, h) && c.t <= h.t + 200 && h.t - c.t <= 4000 && (!best || c.t > best.t)) best = c;
    if (best) { (best.hits ||= []).push(h); best.lastHit = Math.max(best.lastHit || 0, Math.min(h.t, best.t + 3000)); }
  }
  const batches = new Map();
  for (const [tm, actor, code, use, , x, y, ang] of R.aoes) {
    const k = `${actor}/${code}/${use}`;
    let b = batches.get(k);
    if (!b || tm - b.t > 4000) { b = { t: tm, actor, code, use, spots: [], end: 0 }; batches.set(k + '/' + tm, b); batches.set(k, b); }
    b.spots.push({ x, y, ang });
  }
  const areas = [...new Set(batches.values())];
  for (const b of areas) {
    const end = R.ends.find(([tm, actor, code, use]) => actor === b.actor && code === b.code && use === b.use && tm >= b.t && tm - b.t <= 30000);
    const lastHit = hits.filter((h) => h.actor === b.actor && h.code === b.code && same(h, b) && h.t >= b.t && h.t - b.t < 8000).reduce((m, h) => Math.max(m, h.t), 0);
    b.end = Math.max(b.t + LINGER_MS, end ? end[0] : 0, lastHit + 400);
    b.hits = hits.filter((h) => h.actor === b.actor && h.code === b.code && same(h, b) && h.t >= b.t - 100 && h.t <= b.end);
  }
  const steps = [];
  const shots = [];
  for (const [tm, actor, code, use, , x, y, x2, y2, target] of R.moves) {
    if (target) {
      const hit = hits.find((h) => h.actor === actor && h.code === code && same(h, { use }) && h.target === target && h.t >= tm && h.t - tm < 3000);
      shots.push({ t: tm, end: hit ? hit.t : tm + SHOT_MS, actor, code, target, x, y, hit: !!hit, hits: hits.filter((h) => h.actor === actor && h.code === code && same(h, { use }) && h.t >= tm && h.t - tm < 3000) });
    } else steps.push({ t: tm, actor, code, x, y, x2, y2 });
  }
  const down = new Map();
  const usedRev = new Set();
  for (const [tm, id] of [...R.deaths].sort((x, y) => x[0] - y[0])) {
    const e = byId.get(id);
    if (!e) continue;
    const at = posAt(e.raw, tm);
    let back = Infinity;
    if (at) for (let i = 0; i < e.raw.length; i += 3) if (e.raw[i] > tm + 1000 && Math.hypot(e.raw[i + 1] - at[0], e.raw[i + 2] - at[1]) > 150) { back = e.raw[i]; break; }
    for (const r of R.revives || []) { const [rt, rid] = r; if (rid === id && (rt > tm || (rt === tm && tm === 0)) && rt <= back && !usedRev.has(r)) { back = rt; usedRev.add(r); break; } }
    let a = down.get(id);
    if (!a) down.set(id, a = []);
    a.push([tm, back]);
  }
  const hp = new Map();
  for (const [tm, id, pm] of R.hp) { let a = hp.get(id); if (!a) hp.set(id, a = []); a.push([tm, pm]); }
  for (const [tm, id, pm] of Array.isArray(R.php) ? R.php : []) { if (!byId.has(id)) continue; let a = hp.get(id); if (!a) hp.set(id, a = []); a.push([tm, pm]); }
  let first = 0;
  let last = R.enc.duration;
  for (const e of ents) if (e.pts.length) first = Math.min(first, e.pts[0]);
  for (const list of [R.windups, R.casts, R.hits, R.deaths]) for (const r of list) last = Math.max(last, r[0]);
  const t0 = Math.max(first, -5000);
  const allyName = (code) => R.allySkills?.[code] || t('Skill {id}', { id: code });
  const allyShots = (R.allyCasts || []).map(([tm, actor, code, , , x, y]) => ({ t: tm, actor, code, x, y }));
  const allyAreas = (R.allyAoes || []).map(([tm, actor, code, , , x, y]) => ({ t: tm, actor, code, x, y }));
  const allyFly = (R.allyMoves || []).map(([tm, actor, code, , , x, y, x2, y2, target]) => ({ t: tm, actor, code, x, y, x2, y2, target }));
  const arena = Array.isArray(R.arena) && R.arena.length >= 16 && R.arena.every(Number.isFinite) ? R.arena : null;
  const P = { R, skill, name, ents, byId, bosses, players, facing, windups, releases, hits, taken, areas, steps, shots, down, hp, t0, t1: last + 2000, breaks: R.breaks || [], allyName, allyShots, allyAreas, allyFly, arena, bossSide };
  P.uses = attackUses(P);
  P.moments = moments(P);
  return P;
}

function sameUse(a, b) {
  return a.actor === b.actor && a.code === b.code && (!Number.isInteger(a.use) || !Number.isInteger(b.use) ? Math.abs(a.t - b.t) < 3000 : a.use === b.use && Math.abs(a.t - b.t) < 30000);
}
function attackUses(P) {
  const uses = [];
  for (const c of P.releases) uses.push({ t: c.t, actor: c.actor, code: c.code, use: c.use, hits: [...(c.hits || [])], release: c });
  for (const b of P.areas) {
    const u = uses.find((x) => sameUse(x, b));
    if (u) { u.hits.push(...(b.hits || [])); u.t = Math.min(u.t, b.t); } else uses.push({ t: b.t, actor: b.actor, code: b.code, use: b.use, hits: [...(b.hits || [])], area: b });
  }
  for (const m of P.shots || []) {
    if (!m.hits?.length || (P.bossSide && !P.bossSide(m.actor, m.code))) continue;
    const u = uses.find((x) => x.shot && x.code === m.code && Math.abs(x.t - m.t) < 1500);
    const fresh = (u ? m.hits.filter((h) => !u.hits.includes(h)) : m.hits);
    if (u) u.hits.push(...fresh); else uses.push({ t: m.t, actor: m.actor, code: m.code, hits: [...fresh], shot: true });
  }
  return uses;
}

function moments(P) {
  const out = [];
  const nm = (id) => P.byId.get(id)?.name || '?';
  const killed = new Set();
  const taken = P.taken || P.hits;
  for (const [dt, id] of P.R.deaths) { const last = blowOf(taken, id, dt); if (last) killed.add(last); }
  const uses = P.uses;
  for (const u of uses) {
    if (P.skill(u.code).basic) continue;
    const who = [...new Set(u.hits.filter((h) => !killed.has(h)).map((h) => h.target).filter((id) => P.byId.get(id)?.kind === 'player'))];
    if (!who.length) continue;
    out.push({ t: u.t, kind: 'hit', code: u.code, skill: P.name(u.code), nm, text: t('{skill} hit {names}', { skill: P.name(u.code), names: andList(who.map(nm)) }), ids: who, red: who.length >= MANY_HIT });
  }
  for (const [bt] of P.breaks) out.push({ t: bt, kind: 'break', text: t('Stagger broken'), ids: [] });
  for (const [dt, id] of P.R.deaths) {
    const e = P.byId.get(id);
    if (!e) continue;
    if (e.kind === 'boss') { out.push({ t: dt, kind: 'kill', text: t('{boss} defeated', { boss: e.name }), ids: [] }); continue; }
    const last = blowOf(taken, id, dt, lastRevive(P, id, dt));
    out.push({ t: dt, kind: 'death', text: last ? t('{name} died to {skill} · {dmg}', { name: e.name, skill: P.name(last.code), dmg: fmtNum(last.dmg) }) : t('{name} died', { name: e.name }), ids: [id], red: true, death: id });
  }
  return mergeMoments(out.sort((a, b) => a.t - b.t));
}
function lastRevive(P, id, t) {
  let rev = -Infinity;
  for (const [rt, rid] of P.R.revives || []) if (rid === id && rt <= t && rt > rev) rev = rt;
  return rev;
}
function blowOf(taken, id, dt, from = -Infinity) {
  let best = null;
  for (const h of taken) if (h.target === id && h.t >= from && h.t <= dt + 200 && dt - h.t <= 3000 && (!best || h.t > best.t || (h.t === best.t && h.dmg > best.dmg))) best = h;
  return best;
}
function andList(names) {
  if (names.length <= 1) return names[0] || '';
  if (names.length <= 3) return t('{list} and {last}', { list: names.slice(0, -1).join(', '), last: names.at(-1) });
  return t('{list} and {n} more', { list: names.slice(0, 3).join(', '), n: names.length - 3 });
}
function fmtNum(n) {
  const v = Math.abs(Number(n) || 0);
  return v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 1 : 2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e5 ? 0 : 1)}k` : String(Math.round(v));
}

function fitBounds(P) {
  const bx = [];
  const by = [];
  for (const e of P.bosses) for (let i = 0; i < e.pts.length; i += 3) { bx.push(e.pts[i + 1]); by.push(e.pts[i + 2]); }
  bx.sort((a, b) => a - b);
  by.sort((a, b) => a - b);
  const mid = bx.length ? [bx[bx.length >> 1], by[by.length >> 1]] : null;
  const close = (x, y) => !mid || Math.hypot(x - mid[0], y - mid[1]) <= 6000;
  const xs = [];
  const ys = [];
  const q0 = (a, f) => a[Math.min(a.length - 1, Math.max(0, Math.round(f * (a.length - 1))))];
  for (const e of P.ents) {
    const ex = [];
    const ey = [];
    for (let i = 0; i < e.pts.length; i += 3) {
      if (e.pts[i] < 0 || e.pts[i] > P.t1 || !close(e.pts[i + 1], e.pts[i + 2])) continue;
      ex.push(e.pts[i + 1]);
      ey.push(e.pts[i + 2]);
    }
    if (!ex.length) continue;
    ex.sort((a, b) => a - b);
    ey.sort((a, b) => a - b);
    xs.push(q0(ex, 0.05), q0(ex, 0.95));
    ys.push(q0(ey, 0.05), q0(ey, 0.95));
  }
  for (const w of P.windups) if (w.x != null && close(w.x, w.y)) { xs.push(w.x); ys.push(w.y); }
  if (!xs.length) for (const e of P.ents) for (let i = 0; i < e.pts.length; i += 3) { xs.push(e.pts[i + 1]); ys.push(e.pts[i + 2]); }
  if (!xs.length) return null;
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  let x0 = xs[0], x1 = xs[xs.length - 1], y0 = ys[0], y1 = ys[ys.length - 1];
  for (const e of P.bosses) {
    for (let i = 0; i < e.pts.length; i += 3) {
      const [tm, x, y] = [e.pts[i], e.pts[i + 1], e.pts[i + 2]];
      if (tm < 0 || tm > P.t1 || !close(x, y)) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  const grow = (a, b) => { const need = (FIT_MIN - (b - a)) / 2; return need > 0 ? [a - need, b + need] : [a, b]; };
  [x0, x1] = grow(x0, x1);
  [y0, y1] = grow(y0, y1);
  const pad = Math.max(600, 0.1 * Math.max(x1 - x0, y1 - y0));
  return { x0: x0 - pad, x1: x1 + pad, y0: y0 - pad, y1: y1 + pad };
}
const FIT_MIN = 3000;

const MERGE_MS = 1500;
function mergeMoments(list) {
  const out = [];
  for (const m of list) {
    const prev = [...out].reverse().find((x) => x.kind === m.kind && m.t - x.t <= (m.kind === 'break' ? 1000 : MERGE_MS) && (m.kind === 'break' || (m.kind === 'hit' && x.code === m.code)));
    if (prev && m.kind === 'break') continue;
    if (prev && m.kind === 'hit') {
      for (const id of m.ids) if (!prev.ids.includes(id)) prev.ids.push(id);
      prev.text = t('{skill} hit {names}', { skill: prev.skill, names: andList(prev.ids.map(prev.nm)) });
      prev.red = prev.ids.length >= MANY_HIT;
      continue;
    }
    out.push(m);
  }
  return out;
}

function show(host, opts) {
  if (st && st.host === host && st.encId === opts.encId && host.contains(st.root)) {
    st.key = opts.key;
    st.S = opts.S;
    dirty();
    return;
  }
  hide();
  st = {
    host, api: opts.api, encId: opts.encId, key: opts.key, S: opts.S,
    P: null, tm: 0, playing: false, speed: 1, view: null, fitted: null, raf: 0, lastFrame: 0, dirty: true,
    names: pref('names', true), allies: pref('allies', true), drag: null, hover: null, loading: null, follow: false,
    focus: 0, filter: 'all', card: 0, stopAt: null, sideKey: '', listKey: '', drawn: [],
  };
  host.innerHTML = `<div class="rp" id="rp">
    <div class="rpbar">
      <button class="rpplay" id="rpPlay" title="${esc(t('Play / pause (Space)'))}"></button>
      <span class="rptime" id="rpTime">0:00</span>
      <div class="rptl" id="rpTl"><canvas id="rpTlc"></canvas></div>
      <div class="seg rpspeed" id="rpSpeed">${SPEEDS.map((s) => `<button data-s="${s}" class="${s === 1 ? 'on' : ''}">${s === 0.5 ? '½' : s}×</button>`).join('')}</div>
      <label class="rpopt" title="${esc(t('Names under the players'))}"><input type="checkbox" id="rpNames"> ${esc(t('Names'))}</label>
      <label class="rpopt" title="${esc(t('Your group’s skills aimed at a spot, the areas they put down and what they sent flying, in their class colour'))}"><input type="checkbox" id="rpAllies"> ${esc(t('Group skills'))}</label>
      <button class="rpfit" id="rpFit" title="${esc(t('Fit the map (double-click)'))}">⤢</button>
    </div>
    <div class="rpbody">
      <div class="rpmap" id="rpMap"><canvas id="rpc"></canvas><div class="rpmsg" id="rpMsg">${esc(t('Loading…'))}</div></div>
      <div class="rpside" id="rpSide" hidden>
        <div class="rpboss" id="rpBoss"></div>
        <div class="rpgroup" id="rpGroup"></div>
        <div class="rpmoments" id="rpMoments">
          <div class="rpfilt" id="rpFilt" role="tablist">${[['all', 'All'], ['death', 'Deaths'], ['hit', 'Hits'], ['break', 'Breaks']].map(([k, l]) => `<button data-f="${k}" class="${k === 'all' ? 'on' : ''}" role="tab">${esc(t(l))}</button>`).join('')}</div>
          <div class="rplist" id="rpList"></div>
        </div>
        <div class="rpdeath" id="rpDeath" hidden></div>
      </div>
    </div>
    <div class="rpfoot"><span class="rpkey"><span><i class="w"></i>${esc(t('Winding up'))}</span><span><i class="h"></i>${esc(t('Hit'))}</span><span><i class="d"></i>${esc(t('Dodged by all'))}</span><span><i class="g"></i>${esc(t('Size guessed'))}</span><span><i class="u"></i>${esc(t('Last seen here'))}</span><span><i class="x">✕</i>${esc(t('Died'))}</span></span></div>
  </div>`;
  st.root = host.querySelector('#rp');
  wire();
  load();
}

function hide() {
  if (!st) return;
  if (st.P) memo = { encId: st.encId, tm: st.tm, view: st.view && { ...st.view }, speed: st.speed, w: st.w, h: st.h, moved: !!st.moved };
  cancelAnimationFrame(st.raf);
  st.resize?.disconnect();
  clearInterval(st.refresh);
  window.removeEventListener('keydown', st.onKey);
  st = null;
}

function pref(k, fallback) {
  try { const v = localStorage.getItem(`dm.replay.${k}`); return v == null ? fallback : v === '1'; } catch { return fallback; }
}
function setPref(k, v) {
  try { localStorage.setItem(`dm.replay.${k}`, v ? '1' : '0'); } catch {  }
}

async function load() {
  const s = st;
  if (!s || s.loading) return;
  s.loading = (async () => {
    let R = null;
    let failed = false;
    try { R = await s.api.invoke('combat-replay', s.encId); } catch { failed = true;  }
    if (st !== s) return;
      if (!R) {
      if (!s.P && !failed) message(t('No replay for this fight. The combat replay is recorded for boss fights inside a dungeon: Expeditions, Ascension and Nightmare.'));
      return;
    }
    const atEnd = s.P && s.tm >= s.P.t1 - 1500;
    s.P = prepare(R);
    s.sideKey = '';
    s.listKey = ''; s.listBuilt = '';
    if (!s.P.ents.some((e) => e.pts.length)) { message(t('No positions were recorded in this fight.')); return; }
    message(null);
    const live = !!s.P.R?.enc?.active;
    if (s.fitted && !s.moved && (live || s.wasLive)) fitView();
    s.wasLive = live;
    if (!s.fitted) {
      s.fitted = fitBounds(s.P);
      s.tm = s.P.t0;
      fitView();
      if (memo && memo.encId === s.encId) {
        s.tm = memo.tm;
    if (memo.view && memo.moved && memo.w === s.w && memo.h === s.h) { s.view = memo.view; s.moved = true; }
        setSpeed(memo.speed);
      }
    }
    if (R.enc.active && atEnd && s.playing) s.tm = s.P.t1 - 1000;
    s.tm = Math.max(s.P.t0, Math.min(s.P.t1, s.tm));
    drawTimeline();
    dirty();
    if (s.jumpTo) jump(s.jumpTo.t, s.jumpTo.id);
  })().finally(() => { if (s) s.loading = null; });
  if (!s.refresh) s.refresh = setInterval(() => { if (st === s && (!s.P || s.P.R.enc.active) && document.visibilityState === 'visible') load(); }, 2000);
}

function message(text) {
  const el = st.root.querySelector('#rpMsg');
  el.hidden = !text;
  if (text) el.textContent = text;
}

function wire() {
  const s = st;
  const $ = (id) => s.root.querySelector(id);
  const play = $('#rpPlay');
  const paint = () => { play.innerHTML = s.playing ? '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg>'; };
  s.paintPlay = paint;
  paint();
  play.onclick = () => togglePlay();
  $('#rpSpeed').querySelectorAll('button').forEach((b) => { b.onclick = () => setSpeed(Number(b.dataset.s)); });
  const names = $('#rpNames');
  names.checked = s.names;
  names.onchange = () => { s.names = names.checked; setPref('names', s.names); dirty(); };
  const allies = $('#rpAllies');
  allies.checked = s.allies;
  allies.onchange = () => { s.allies = allies.checked; setPref('allies', s.allies); dirty(); };
  $('#rpFit').onclick = () => { s.moved = false; fitView(); dirty(); };
  $('#rpFilt').addEventListener('click', (e) => { const b = e.target.closest('button[data-f]'); if (!b) return; s.filter = b.dataset.f; s.listKey = ''; s.listBuilt = ''; dirty(); });
  $('#rpList').addEventListener('click', (e) => {
    const row = e.target.closest('[data-i]');
    const m = row && s.P?.moments[Number(row.dataset.i)];
    if (!m) return;
    if (m.death) { s.card = `${m.t}:${m.death}`; s.sideKey = ''; }
    s.tm = Math.max(s.P.t0, m.t - MOMENT_BEFORE_MS);
    s.stopAt = m.t + 150;
    if (!s.playing) togglePlay();
    dirty();
  });
  $('#rpGroup').addEventListener('click', (e) => { const row = e.target.closest('[data-id]'); if (row) follow(Number(row.dataset.id)); });
  $('#rpDeath').addEventListener('click', (e) => { if (e.target.closest('[data-act="back"]')) { s.card = 0; s.sideKey = ''; dirty(); } });
  const map = $('#rpMap');
  const c = $('#rpc');
  s.canvas = c;
  s.ctx = c.getContext('2d');
  s.tl = $('#rpTlc');
  s.tlctx = s.tl.getContext('2d');
  s.resize = new ResizeObserver(() => { sizeCanvases(); dirty(); drawTimeline(); });
  s.resize.observe(map);
  s.resize.observe($('#rpTl'));
  sizeCanvases();
  c.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; c.setPointerCapture(e.pointerId); s.drag = { x: e.clientX, y: e.clientY, cx: s.view?.cx, cy: s.view?.cy }; c.classList.add('drag'); });
  c.addEventListener('pointermove', (e) => {
    const r = c.getBoundingClientRect();
    s.hover = { x: e.clientX - r.left, y: e.clientY - r.top, cx: e.clientX, cy: e.clientY };
    if (s.drag && s.view) {
      if (Math.hypot(e.clientX - s.drag.x, e.clientY - s.drag.y) >= 4) s.moved = true;
      s.view.cx = s.drag.cx - (e.clientX - s.drag.x) / s.view.k;
      s.view.cy = s.drag.cy - (e.clientY - s.drag.y) / s.view.k;
    }
    dirty();
  });
  const end = () => { s.drag = null; c.classList.remove('drag'); };
  c.addEventListener('pointerup', (e) => {
    const d = s.drag;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) {
      const r = c.getBoundingClientRect();
      const hit = s.drawn.find((h) => h.e.kind === 'player' && Math.hypot(e.clientX - r.left - h.x, e.clientY - r.top - h.y) <= h.r + 3);
      follow(hit ? hit.e.id : 0);
    }
  });
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
  c.addEventListener('pointerleave', () => { s.hover = null; tip(null); dirty(); });
  c.addEventListener('dblclick', () => { s.moved = false; fitView(); dirty(); });
  c.addEventListener('wheel', (e) => {
    if (!s.view) return;
    e.preventDefault();
    const r = c.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const wx = s.view.cx + (px - s.w / 2) / s.view.k, wy = s.view.cy + (py - s.h / 2) / s.view.k;
    const k = Math.max(s.view.min / 4, Math.min(s.view.min * 12, s.view.k * Math.pow(1.0018, -e.deltaY * (e.deltaMode === 1 ? 33 : 1))));
    s.view.k = k;
    s.moved = true;
    s.view.cx = wx - (px - s.w / 2) / k;
    s.view.cy = wy - (py - s.h / 2) / k;
    dirty();
  }, { passive: false });
  const tl = $('#rpTl');
  const seekAt = (e) => { const r = s.tl.getBoundingClientRect(); seek(s.P ? s.P.t0 + ((e.clientX - r.left - 6) / Math.max(1, r.width - 12)) * (s.P.t1 - s.P.t0) : 0); };
  tl.addEventListener('pointerdown', (e) => { if (!s.P) return; tl.setPointerCapture(e.pointerId); s.scrub = true; seekAt(e); });
  tl.addEventListener('pointermove', (e) => { if (s.scrub) seekAt(e); else tlHover(e); });
  tl.addEventListener('pointerup', () => { s.scrub = false; });
  tl.addEventListener('pointercancel', () => { s.scrub = false; });
  tl.addEventListener('pointerleave', () => { if (!s.scrub) tip(null); });
  s.onKey = (e) => {
    if (st !== s || !s.root.isConnected || e.target.closest?.('input, select, textarea')) return;
    if (e.code === 'Space') { if (e.target.closest?.('button')) return; e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(s.tm - 5000); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); seek(s.tm + 5000); }
    else if (e.key === 'Home') { e.preventDefault(); seek(s.P?.t0 ?? 0); }
    else if (e.key === 'Escape' && (s.focus || s.card)) { e.preventDefault(); s.card = 0; follow(0); }
  };
  window.addEventListener('keydown', s.onKey);
  s.raf = requestAnimationFrame(frame);
}

function follow(id) {
  const s = st;
  if (!s) return;
  s.focus = id && id !== s.focus ? id : 0;
  s.sideKey = '';
  s.listKey = ''; s.listBuilt = '';
  drawTimeline();
  dirty();
}

function setSpeed(v) {
  const s = st;
  if (!s || !SPEEDS.includes(v)) return;
  s.speed = v;
  s.root.querySelectorAll('#rpSpeed button').forEach((x) => x.classList.toggle('on', Number(x.dataset.s) === v));
}

function togglePlay() {
  const s = st;
  if (!s?.P) return;
  if (!s.playing && s.tm >= s.P.t1 - 50) s.tm = s.P.t0;
  s.playing = !s.playing;
  s.lastFrame = 0;
  s.paintPlay();
  dirty();
}

function jump(t, id) {
  const s = st;
  if (!s) return;
  if (!s.P) { s.jumpTo = { t, id }; return; }
  s.jumpTo = null;
  const m = s.P.moments.filter((x) => x.death && Math.abs(x.t - t) <= 1500 && (id == null || Number(x.death) === Number(id))).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  if (m) { s.card = `${m.t}:${m.death}`; s.sideKey = ''; }
  s.tm = Math.max(s.P.t0, Math.min(s.P.t1, (m ? m.t : t) - MOMENT_BEFORE_MS));
  s.stopAt = (m ? m.t : t) + 150;
  if (!s.playing) togglePlay();
  dirty();
}

function seek(tm) {
  const s = st;
  if (!s?.P) return;
  s.stopAt = null;
  s.tm = Math.max(s.P.t0, Math.min(s.P.t1, tm));
  dirty();
}

function dirty() { if (st) st.dirty = true; }

function sizeCanvases() {
  const s = st;
  const dpr = window.devicePixelRatio || 1;
  const map = s.canvas.parentElement.getBoundingClientRect();
  const w = Math.max(200, Math.floor(map.width));
  const h = Math.max(160, Math.floor(map.height));
  if (s.w !== w || s.h !== h || s.dpr !== dpr) {
    const was = s.w;
    s.w = w; s.h = h; s.dpr = dpr;
    s.canvas.width = Math.round(w * dpr);
    s.canvas.height = Math.round(h * dpr);
    s.canvas.style.width = `${w}px`;
    s.canvas.style.height = `${h}px`;
    if (s.view && was && !s.moved) fitView();
    else if (s.view && was) { const f = Math.min(w, h) / Math.min(was, s.lastH || h); if (Number.isFinite(f) && f > 0) { s.view.k *= f; s.view.min *= f; } }
    s.lastH = h;
  }
  const tr = s.tl.parentElement.getBoundingClientRect();
  s.tw = Math.max(100, Math.floor(tr.width));
  s.th = 30;
  s.tl.width = Math.round(s.tw * dpr);
  s.tl.height = Math.round(s.th * dpr);
  s.tl.style.width = `${s.tw}px`;
  s.tl.style.height = `${s.th}px`;
}

function fitView() {
  const s = st;
  if (s.P) s.fitted = fitBounds(s.P) || s.fitted;
  const b = s.fitted;
  if (!b || !s.w) return;
  const k = Math.min(s.w / (b.x1 - b.x0), s.h / (b.y1 - b.y0));
  s.view = { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, k, min: k };
}

function frame(now) {
  const s = st;
  if (!s) return;
  s.raf = requestAnimationFrame(frame);
  if (!s.root.isConnected) { hide(); return; }
  if (s.playing && s.P) {
    if (s.lastFrame) s.tm += (now - s.lastFrame) * s.speed;
    s.lastFrame = now;
    if (s.stopAt != null && s.tm >= s.stopAt) { s.tm = s.stopAt; s.stopAt = null; s.playing = false; s.paintPlay(); }
    if (s.tm >= s.P.t1) {
      s.tm = s.P.t1;
      if (!s.P.R.enc.active) { s.playing = false; s.paintPlay(); }
    }
    s.dirty = true;
  }
  if (!s.dirty) return;
  s.dirty = false;
  draw();
  drawPlayhead();
}

function css(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function draw() {
  const s = st;
  const g = s.ctx;
  const P = s.P;
  g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
  g.clearRect(0, 0, s.w, s.h);
  labelsDrawn.length = 0;
  const nowMs = performance.now();
  if (!s.colorsAt || nowMs - s.colorsAt > 1000) { s.colorsAt = nowMs; s.colorsRead = { line: css('--line', 'rgba(255,255,255,0.08)'), sub: css('--sub', '#9aa3b3'), fg: css('--fg', '#e9ecf2'), panel: css('--panel', '#1b1e25'), accent: css('--accent', '#6fb3ff') }; }
  const colors = s.colorsRead;
  s.colors = colors;
  if (!P || !s.view) { updateTime(); return; }
  const v = s.view;
  const X = (x) => (x - v.cx) * v.k + s.w / 2;
  const Y = (y) => (y - v.cy) * v.k + s.h / 2;
  const T = s.tm;
  arena(g, P, v, colors);
  grid(g, v, colors);

  if (s.allies) {
    const rgb = (actor) => { const e = P.byId.get(actor); return hexRgb(e?.info?.color) || '140,170,220'; };
    for (const a of P.allyAreas) {
      if (T < a.t || T - a.t > ALLY_AREA_MS) continue;
      if (s.focus && a.actor !== s.focus) continue;
      const f = 1 - (T - a.t) / ALLY_AREA_MS;
      g.beginPath();
      g.arc(X(a.x), Y(a.y), Math.max(5, ALLY_R * v.k), 0, Math.PI * 2);
      g.fillStyle = `rgba(${rgb(a.actor)},${0.16 * f})`;
      g.strokeStyle = `rgba(${rgb(a.actor)},${0.65 * f})`;
      g.lineWidth = 1.5;
      g.fill();
      g.stroke();
    }
    for (const a of P.allyShots) {
      if (T < a.t || T - a.t > ALLY_SHOT_MS) continue;
      if (s.focus && a.actor !== s.focus) continue;
      const f = 1 - (T - a.t) / ALLY_SHOT_MS;
      const from = entAt(P, a.actor, a.t);
      if (from && Math.hypot(a.x - from[0], a.y - from[1]) > ALLY_REACH) continue;
      if (from) aimLine(g, X(from[0]), Y(from[1]), X(a.x), Y(a.y), 0.7 * f, rgb(a.actor));
      dot(g, X(a.x), Y(a.y), 4, `rgba(${rgb(a.actor)},${0.9 * f})`);
      const here = entAt(P, a.actor, T) || from;
      if (T - a.t < 900 && s.names) label(g, here ? X(here[0]) : X(a.x), (here ? Y(here[1]) : Y(a.y)) - 16, P.allyName(a.code), colors, 0.8 * f, LABEL_ALLY, rgb(a.actor));
    }
    for (const m of P.allyFly) {
      if (T < m.t || T - m.t > STEP_MS) continue;
      if (s.focus && m.actor !== s.focus) continue;
      const k = Math.min(1, (T - m.t) / STEP_MS);
      let x2 = m.x2, y2 = m.y2;
      if (m.target && m.x2 === m.x && m.y2 === m.y) { const b = bossAt(P, m.target, T); if (b) { x2 = b[0]; y2 = b[1]; } }
      dot(g, X(m.x + (x2 - m.x) * k), Y(m.y + (y2 - m.y) * k), 3.5, `rgba(${rgb(m.actor)},${0.95 * (1 - k * 0.6)})`);
    }
  }

  for (const b of P.areas) {
    if (T < b.t || T > b.end + FLASH_MS) continue;
    const sk = P.skill(b.code);
    const r = (sk.r || 450) * v.k;
    const flash = b.hits.filter((h) => T >= h.t && T - h.t < FLASH_MS).length ? 1 - Math.min(...b.hits.filter((h) => T >= h.t).map((h) => T - h.t)) / FLASH_MS : 0;
    const fade = T > b.end ? 1 - (T - b.end) / FLASH_MS : 1;
    const each = b.spots.length > 8 ? 0.55 : 1;
    const all = gameAreas(sk);
    const own = all.length === 1 ? all : [];
    if (!own.length && Array.isArray(sk.placed) && sk.placed.length === 1 && all[sk.placed[0]] && all.length === (sk.areas || []).length) own.push(all[sk.placed[0]]);
    for (const p of b.spots) {
      if (own.length) shapeAreas(g, P, own, [[p.x, p.y]], p.ang, X, Y, v.k, { warn: 0.55 * fade * each, flash: flash * each });
      else area(g, X(p.x), Y(p.y), r, { warn: 0.55 * fade * each, flash: flash * each, guess: sk.learned === 'guess' });
    }
    const top = own.length ? areasReach(own) * v.k : r;
    if (T - b.t < 2500) label(g, X(b.spots[0].x), Y(b.spots[0].y) - top - 6, P.name(b.code), colors, 1 - Math.max(0, (T - b.t - 1800) / 700));
  }
  for (const w of P.windups) {
    const sk = P.skill(w.code);
    const tm = hasArea(sk, w) ? timing(sk, w) : null;
    if (tm) { timed(g, P, sk, w, tm, T, X, Y, v, colors); continue; }
    if (T < w.t || T > w.end) continue;
    const prog = Math.max(0, Math.min(1, (T - w.t) / Math.max(1, w.end - w.t)));
    const bp = casterAt(P, w, T);
    const text = `${w.shown || P.name(w.code)}${twinsOf(w)} · ${((w.end - T) / 1000).toFixed(1)} s`;
    if (!hasArea(sk, w)) {
      if (!bp) continue;
      castRing(g, X(bp[0]), Y(bp[1]), prog);
      if (!w.twinOf) label(g, X(bp[0]), Y(bp[1]) - 30, text, colors, 1);
      continue;
    }
    const own = ownAreas(sk);
    if (own.length) {
      const [list, places] = spread(P, sk, w, own, T, T);
      const c0 = places.find(Boolean);
      if (!c0) continue;
      if (bp && w.x != null && w.target !== w.actor && (c0[0] !== bp[0] || c0[1] !== bp[1])) aimLine(g, X(bp[0]), Y(bp[1]), X(c0[0]), Y(c0[1]), 0.55);
      shapeAreas(g, P, list, places, facingNow(P, sk, w, T), X, Y, v.k, { warn: 1, progress: prog });
      if (!w.twinOf) label(g, X(c0[0]), Y(c0[1]) - areasReach(own) * v.k - 6, text, colors, 1);
      continue;
    }
    const c = center(P, w, T);
    if (!c) continue;
    if (bp && sk.anchor === 'aim' && w.x != null && w.target !== w.actor) aimLine(g, X(bp[0]), Y(bp[1]), X(c[0]), Y(c[1]), 0.55);
    area(g, X(c[0]), Y(c[1]), (sk.r || 700) * v.k, { warn: 1, progress: prog, guess: sk.learned === 'guess' });
    if (!w.twinOf) label(g, X(c[0]), Y(c[1]) - (sk.r || 700) * v.k - 6, text, colors, 1);
  }
  for (const c of P.releases) {
    const sk = P.skill(c.code);
    if (c.windup && hasArea(sk, c.windup) && timing(sk, c.windup)) continue;
    if (!c.windup && hasArea(sk, c)) { const u = { t: c.t, end: c.t, out: c, actor: c.actor, code: c.code, target: c.target, ang: c.ang, x: c.x, y: c.y }; const tm = timing(sk, u); if (tm) { timed(g, P, sk, u, tm, T, X, Y, v, colors); continue; } }
    const until = c.t + Math.max(FLASH_MS, c.lastHit ? c.lastHit - c.t + 350 : 0);
    if (T < c.t || T > until) continue;
    const a = Math.max(1 - (T - c.t) / FLASH_MS, T < until - 350 ? 0.35 : (until - T) / 350 * 0.35);
    const strong = !!c.windup || sk.windup;
    const own = ownAreas(sk);
    if (own.length && hasArea(sk, c)) {
      if (Array.isArray(sk.every) && own.some((ar) => ar[6] & 1)) { const [list, places] = spread(P, sk, c, own, Math.min(T, c.lastHit || T), c.t); shapeAreas(g, P, list, places, c.ang, X, Y, v.k, { flash: a * (strong ? 1 : 0.55) }); continue; }
      shapeAreas(g, P, own, own.map((ar) => areaAt(P, c, ar, Math.min(T, c.lastHit || T), c.t)), c.ang, X, Y, v.k, { flash: a * (strong ? 1 : 0.55) });
      continue;
    }
    if (c.x == null && c.target && c.target !== c.actor) {
      if (s.focus && c.target !== s.focus) continue;
      const bp = casterAt(P, c, c.t);
      const tp = entAt(P, c.target, c.t);
      if (bp && tp) { aimLine(g, X(bp[0]), Y(bp[1]), X(tp[0]), Y(tp[1]), a, HIT); dot(g, X(tp[0]), Y(tp[1]), 5, `rgba(${HIT},${0.8 * a})`); }
      continue;
    }
    if (!hasArea(sk, c)) continue;
    const ctr = center(P, c, c.t);
    if (!ctr) continue;
    area(g, X(ctr[0]), Y(ctr[1]), (sk.r || 600) * v.k, { flash: a * (strong ? 1 : 0.55), guess: sk.learned === 'guess' });
  }
  for (const m of P.steps) {
    if (T < m.t || T - m.t > STEP_MS) continue;
    const f = Math.min(1, (T - m.t) / 150);
    const a = 1 - (T - m.t) / STEP_MS;
    const sk = P.skill(m.code);
    const r = (sk.anchor === 'move' ? Math.min(sk.r || 220, 600) : 140) * v.k;
    area(g, X(m.x + (m.x2 - m.x) * f), Y(m.y + (m.y2 - m.y) * f), r, { warn: 0.8 * a, fill: 0.6 });
  }
  for (const m of P.shots) {
    if (T < m.t || T > m.end + 250) continue;
    if (s.focus && m.target !== s.focus) continue;
    const tp = entAt(P, m.target, Math.min(T, m.end));
    if (!tp) continue;
    const f = Math.max(0, Math.min(1, (T - m.t) / Math.max(1, m.end - m.t)));
    const x = m.x + (tp[0] - m.x) * f, y = m.y + (tp[1] - m.y) * f;
    aimLine(g, X(m.x), Y(m.y), X(tp[0]), Y(tp[1]), 0.25);
    dot(g, X(x), Y(y), 4.5, `rgba(${WARN},0.95)`);
  }
  const hover = [];
  for (const e of P.bosses) {
    const p = posAt(e.pts, T);
    if (!p) continue;
    const x = X(p[0]), y = Y(p[1]);
    const dead = isDown(P, e.id, T);
    drawBoss(g, x, y, e, facingAt(P, e, T), hpAt(P, e.id, T), dead, colors);
    hover.push({ e, x, y, r: 17, p });
  }
  for (const e of P.players) {
    if (s.focus && s.focus !== e.id) continue;
    const p = posAt(e.pts, T);
    if (!p) continue;
    const x = X(p[0]), y = Y(p[1]);
    const down = isDown(P, e.id, T);
    drawPlayer(g, x, y, e, { down, unsure: p[2] > UNSURE_MS, mine: e.id === s.key, colors, names: s.names, faded: false });
    for (const h of P.hits) {
      if (h.target !== e.id || T < h.t || T - h.t > HIT_MS) continue;
      const f = (T - h.t) / HIT_MS;
      g.beginPath();
      g.arc(x, y, 13 + 9 * f, 0, Math.PI * 2);
      g.strokeStyle = `rgba(${HIT},${0.9 * (1 - f)})`;
      g.lineWidth = 2.5;
      g.stroke();
    }
    hover.push({ e, x, y, r: 13, p, down });
  }
  drawLabels(g, colors, placeNames(g, colors));
  scaleBar(g, v, colors);
  s.drawn = hover;
  updateTime();
  updateSide();
  let over = null;
  if (s.hover && !s.drag) for (const h of hover) if (Math.hypot(s.hover.x - h.x, s.hover.y - h.y) <= h.r + 3) over = h;
  if (over) tip(entityTip(P, over, T), s.hover); else if (s.hover) tip(null);
}

function arena(g, P, v, colors) {
  const A = P.arena;
  if (!A) return;
  const s = st;
  g.beginPath();
  for (let i = 0; i + 1 < A.length; i += 2) {
    const x = (A[i] - v.cx) * v.k + s.w / 2, y = (A[i + 1] - v.cy) * v.k + s.h / 2;
    if (i) g.lineTo(x, y); else g.moveTo(x, y);
  }
  g.closePath();
  const rgb = hexRgb(colors.fg) || '233,236,242';
  g.fillStyle = `rgba(${rgb},0.05)`;
  g.fill();
  g.strokeStyle = `rgba(${rgb},0.35)`;
  g.lineWidth = 2;
  g.lineJoin = 'round';
  g.stroke();
}

function hexRgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || '').trim());
  return m ? `${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)}` : null;
}

function grid(g, v, colors) {
  const s = st;
  let step = 500;
  for (const c of [500, 1000, 2000, 5000, 10000, 20000]) { step = c; if (c * v.k >= 48) break; }
  s.gridStep = step;
  const x0 = v.cx - s.w / 2 / v.k, x1 = v.cx + s.w / 2 / v.k, y0 = v.cy - s.h / 2 / v.k, y1 = v.cy + s.h / 2 / v.k;
  g.beginPath();
  for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { const px = Math.round((x - v.cx) * v.k + s.w / 2) + 0.5; g.moveTo(px, 0); g.lineTo(px, s.h); }
  for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) { const py = Math.round((y - v.cy) * v.k + s.h / 2) + 0.5; g.moveTo(0, py); g.lineTo(s.w, py); }
  g.strokeStyle = colors.line;
  g.lineWidth = 1;
  g.stroke();
}

function scaleBar(g, v, colors) {
  const s = st;
  const len = s.gridStep * v.k;
  const x = 12, y = s.h - 12;
  g.beginPath();
  g.moveTo(x, y - 4); g.lineTo(x, y); g.lineTo(x + len, y); g.lineTo(x + len, y - 4);
  g.strokeStyle = colors.sub;
  g.lineWidth = 1.5;
  g.stroke();
  g.fillStyle = colors.sub;
  g.font = '11px "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'bottom';
  g.fillText(`${s.gridStep / 100} m`, x + len + 6, y + 1);
}

function area(g, x, y, r, o) {
  if (!(r > 0)) return;
  const big = st?.view?.k > 0 && r / st.view.k >= BIG_AREA;
  if (o.warn) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = `rgba(${WARN},${big ? 0 : 0.09 * o.warn})`;
    g.fill();
    const fill = o.progress ?? o.fill;
    if (fill > 0 && !big) {
      g.beginPath();
      g.arc(x, y, r * fill, 0, Math.PI * 2);
      g.fillStyle = `rgba(${WARN},${0.2 * o.warn})`;
      g.fill();
    }
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.setLineDash(o.guess ? [6, 5] : []);
    g.strokeStyle = `rgba(${WARN},${0.75 * o.warn})`;
    g.lineWidth = 1.5;
    g.stroke();
    g.setLineDash([]);
  }
  if (o.flash) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = `rgba(${HIT},${big ? 0 : 0.3 * o.flash})`;
    g.fill();
    g.setLineDash(o.guess ? [6, 5] : []);
    g.strokeStyle = `rgba(${HIT},${0.85 * o.flash})`;
    g.lineWidth = 1.5;
    g.stroke();
    g.setLineDash([]);
  }
}

const AREA_KINDS = new Set(['c', 'a', 'r', 'ra', 't', 'x']);
const ROUND = new Set(['c', 'r']);
function gameAreas(sk) {
  const list = Array.isArray(sk?.areas) ? sk.areas : [];
  return list.filter((a) => Array.isArray(a) && a.length === 7 && AREA_KINDS.has(a[0]) && a.slice(1).every((v) => Number.isFinite(v) && Math.abs(v) <= 100000) && a[1] > 0);
}

function areaAt(P, u, a, tm, at = tm) {
  const aimed = u.x != null && u.target !== u.actor;
  const sk = typeof P.skill === 'function' ? P.skill(u.code) : null;
  const ringed = !!sk && gameAreas(sk).some((x) => x[0] === 'r' || x[0] === 'ra');
  if (a[6] & 1 && u.target && u.target !== u.actor) {
    const tp = entAt(P, u.target, tm);
    if (tp) return [tp[0], tp[1]];
    if (aimed) return [u.x, u.y];
  }
  if ((a[6] & 2 || (!ringed && ROUND.has(a[0]) && a[1] < 3000)) && aimed) return [u.x, u.y];
  return casterAt(P, u, at);
}

function ownAreas(sk) {
  const all = gameAreas(sk);
  const skip = Array.isArray(sk?.placed) && all.length === (sk.areas || []).length ? new Set(sk.placed) : null;
  return skip ? all.filter((a, i) => !skip.has(i)) : all;
}

function everyAt(P, u, sk, tm, at = tm) {
  const [radius, most] = sk.every;
  const c = casterAt(P, u, at);
  const hit = new Set(((u.out || u).hits || []).map((h) => h.target));
  const list = [];
  for (const e of P.players) {
    if (isDown(P, e.id, tm)) continue;
    const p = posAt(e.pts, tm);
    if (!p) continue;
    const d = c ? Math.hypot(p[0] - c[0], p[1] - c[1]) : 0;
    if (d > radius) continue;
    list.push({ p, rank: e.id === u.target ? 0 : hit.has(e.id) ? 1 : 2, d });
  }
  list.sort((x, y) => x.rank - y.rank || x.d - y.d);
  return list.slice(0, Math.max(1, most)).map((x) => [x.p[0], x.p[1]]);
}

function spread(P, sk, u, own, tm, at) {
  const list = [], places = [];
  for (const a of own) {
    if (a[6] & 1 && Array.isArray(sk.every) && u.target && u.target !== u.actor) {
      const each = everyAt(P, u, sk, tm, at);
      if (each.length) { for (const p of each) { list.push(a); places.push(p); } continue; }
    }
    list.push(a);
    places.push(areaAt(P, u, a, tm, at));
  }
  return [list, places];
}

function facingNow(P, sk, w, tm) {
  if (w.out && !w.out.unseen && tm >= w.out.t) return w.out.ang;
  if (sk.turns && w.target && w.target !== w.actor) {
    const tp = entAt(P, w.target, tm);
    const bp = casterAt(P, w, Math.min(tm, w.out ? w.out.t : w.end));
    if (tp && bp && Math.hypot(tp[0] - bp[0], tp[1] - bp[1]) > 50) return (Math.atan2(tp[1] - bp[1], tp[0] - bp[0]) * 180) / Math.PI;
  }
  return w.ang;
}

function timing(sk, w) {
  const all = gameAreas(sk);
  if (!all.length || all.length !== (sk.areas || []).length) return null;
  const skip = new Set(Array.isArray(sk.placed) ? sk.placed : []);
  const mine = all.map((a, i) => i).filter((i) => !skip.has(i));
  if (mine.length < 2) return null;
  const leads = Array.isArray(sk.leads) && sk.leads.length === all.length && sk.leads.every(Number.isFinite) ? sk.leads.map((x) => (x > 0 ? x : Infinity)) : null;
  const at = Array.isArray(sk.at) && sk.at.length === all.length ? sk.at : null;
  const known = !!at && mine.some((i) => Number.isFinite(at[i]));
  if (!known && !(leads && mine.some((i) => leads[i] !== leads[mine[0]]))) return null;
  const rel = w.out ? w.out.t : w.end;
  return all.map((a, i) => {
    const hit = rel + (Number.isFinite(at?.[i]) ? Math.max(0, Math.min(10000, at[i])) : 0);
    const lead = leads ? leads[i] : Infinity;
    return { hit, show: Math.max(w.t, hit - lead) };
  });
}

function timed(g, P, sk, w, tm, T, X, Y, v, colors) {
  const rel = w.out ? w.out.t : w.end;
  const all = gameAreas(sk);
  const skip = Array.isArray(sk.placed) ? new Set(sk.placed) : new Set();
  let first = Infinity, last = -Infinity;
  for (let i = 0; i < all.length; i++) if (!skip.has(i)) { first = Math.min(first, tm[i].show); last = Math.max(last, tm[i].hit); }
  const out = !!w.out;
  if (!Number.isFinite(first) || T < w.t || T > (out ? Math.max(last, rel) + FLASH_MS : w.end)) return;
  const bp = casterAt(P, w, Math.min(T, rel));
  const strong = !!w.ms || !!sk.windup;
  let lab = null, next = Infinity;
  for (let i = 0; i < all.length; i++) {
    if (skip.has(i)) continue;
    const { show, hit } = tm[i];
    const a = all[i];
    if (T >= show && T < hit && (out || show < w.end)) {
      const [list, places] = spread(P, sk, w, [a], T, Math.min(T, rel));
      shapeAreas(g, P, list, places, facingNow(P, sk, w, T), X, Y, v.k, { warn: 1, progress: Math.max(0, Math.min(1, (T - show) / Math.max(1, hit - show))) });
      if (!lab && places[0]) lab = [places[0], a];
      next = Math.min(next, hit);
    } else if (out && T >= hit && T < hit + FLASH_MS) {
      const [list, places] = spread(P, sk, w, [a], hit, Math.min(hit, rel));
      shapeAreas(g, P, list, places, facingNow(P, sk, w, hit), X, Y, v.k, { flash: (1 - (T - hit) / FLASH_MS) * (strong ? 1 : 0.55) });
    }
  }
  if (T < rel && T < first) {
    if (!bp) return;
    castRing(g, X(bp[0]), Y(bp[1]), Math.max(0, Math.min(1, (T - w.t) / Math.max(1, rel - w.t))));
    if (!w.twinOf) label(g, X(bp[0]), Y(bp[1]) - 30, `${w.shown || P.name(w.code)}${twinsOf(w)} · ${((rel - T) / 1000).toFixed(1)} s`, colors, 1);
    return;
  }
  if (!lab) return;
  const [c0, a0] = lab;
  if (bp && T < rel && w.x != null && w.target !== w.actor && (c0[0] !== bp[0] || c0[1] !== bp[1])) aimLine(g, X(bp[0]), Y(bp[1]), X(c0[0]), Y(c0[1]), 0.55);
  if (!w.twinOf) label(g, X(c0[0]), Y(c0[1]) - areasReach([a0]) * v.k - 6, `${w.shown || P.name(w.code)}${twinsOf(w)} · ${(((T < rel ? rel : next) - T) / 1000).toFixed(1)} s`, colors, 1);
}

function areaPath(g, a, k, s = 1) {
  const [kind, p, q, r] = a;
  const K = k * s;
  const rad = (d) => (d * Math.PI) / 180;
  g.beginPath();
  if (kind === 'c') g.arc(0, 0, p * K, 0, Math.PI * 2);
  else if (kind === 'a') { g.moveTo(0, 0); g.arc(0, 0, p * K, -rad(q) / 2, rad(q) / 2); g.closePath(); }
  else if (kind === 'r') { const qi = Math.max(0, q); g.arc(0, 0, (qi + (p - qi) * s) * k, 0, Math.PI * 2); if (qi > 0) { g.moveTo(qi * k, 0); g.arc(0, 0, qi * k, 0, Math.PI * 2, true); } }
  else if (kind === 'ra') { const qi = Math.max(0, q); g.arc(0, 0, (qi + (p - qi) * s) * k, -rad(r) / 2, rad(r) / 2); g.arc(0, 0, qi * k, rad(r) / 2, -rad(r) / 2, true); g.closePath(); }
  else if (kind === 't') { const w = Math.tan(rad(Math.min(q, 170)) / 2) * p * K; g.moveTo(0, 0); g.lineTo(p * K, w); g.lineTo(p * K, -w); g.closePath(); }
  else if (kind === 'x') { g.rotate(rad(r)); g.rect(0, (-q / 2) * K, p * K, q * K); }
}

function shapeAreas(g, P, list, places, ang, toX, toY, k, o) {
  for (let i = 0; i < list.length; i++) {
    const a = list[i], at = places[i];
    if (!at) continue;
    g.save();
    g.translate(toX(at[0]), toY(at[1]));
    g.rotate(((Number(ang) || 0) * Math.PI) / 180);
    g.translate(a[5] * k, a[4] * k);
    const paint = (s, fill, stroke, width) => { g.save(); areaPath(g, a, k, s); if (fill) { g.fillStyle = fill; g.fill('evenodd'); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = width; g.stroke(); } g.restore(); };
    const big = ((a[0] === 'c' || a[0] === 'a' || a[0] === 'r') && a[1] >= BIG_AREA) || (a[0] === 'x' && a[2] >= BIG_AREA);
    if (o.warn) {
      if (!big) paint(1, `rgba(${WARN},${0.09 * o.warn})`, null);
      const fill = o.progress ?? o.fill;
      if (fill > 0 && !big) paint(fill, `rgba(${WARN},${0.2 * o.warn})`, null);
      paint(1, null, `rgba(${WARN},${(big ? 0.5 : 0.75) * o.warn})`, 1.5);
    }
    if (o.flash) paint(1, big ? null : `rgba(${HIT},${0.3 * o.flash})`, `rgba(${HIT},${0.85 * o.flash})`, big ? 2 : 1.5);
    g.restore();
  }
}

function areasReach(list) {
  return list.reduce((m, a) => Math.max(m, a[0] === 'x' || a[0] === 't' || a[1] >= 3000  ? Math.min(a[1] + Math.hypot(a[4], a[5]), 600) : a[1] + Math.hypot(a[4], a[5])), 0);
}

function hasArea(sk, u) {
  if (Array.isArray(sk.placed) && ownAreas(sk).length) return true;
  if (sk.anchor === 'area' || sk.anchor === 'move' || sk.anchor === 'shot') return false;
  if (gameAreas(sk).length) return true;
  if (sk.anchor === 'self' || u.x == null || u.target === u.actor) return sk.learned !== 'guess';
  return true;
}

function castRing(g, x, y, prog) {
  g.beginPath();
  g.arc(x, y, 21, 0, Math.PI * 2);
  g.strokeStyle = `rgba(${WARN},0.25)`;
  g.lineWidth = 3;
  g.stroke();
  g.beginPath();
  g.arc(x, y, 21, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
  g.strokeStyle = `rgba(${WARN},0.95)`;
  g.stroke();
}

function aimLine(g, x1, y1, x2, y2, a, rgb = WARN) {
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.setLineDash([4, 4]);
  g.strokeStyle = `rgba(${rgb},${0.6 * a})`;
  g.lineWidth = 1.2;
  g.stroke();
  g.setLineDash([]);
}

function dot(g, x, y, r, fill) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
}

const labelsDrawn = [];
const LABEL_H = 13;
const LABEL_BOSS = 2, LABEL_ALLY = 1;

function label(g, x, y, text, colors, a, prio = LABEL_BOSS, rgb = null) {
  if (!(a > 0)) return;
  labelsDrawn.push({ x, y: Math.max(14, y), text, a: Math.min(1, a), prio, n: labelsDrawn.length, rgb });
}

const namesDrawn = [];
function placeNames(g, colors) {
  const placed = [];
  g.textAlign = 'center';
  g.textBaseline = 'bottom';
  const covers = (x, y, w) => placed.some((r) => Math.abs(r.x - x) < (r.w + w) / 2 && Math.abs(r.y - y) < LABEL_H);
  for (const n of namesDrawn.slice().sort((a, b) => (b.self ? 1 : 0) - (a.self ? 1 : 0))) {
    g.font = `${n.self ? 600 : 400} 11px "Segoe UI", system-ui, sans-serif`;
    const w = g.measureText(n.text).width + 6;
    let at = n.y + LABEL_H;
    for (let i = 0; i < 3 && covers(n.x, at, w); i++) at += LABEL_H;
    if (covers(n.x, at, w)) continue;
    placed.push({ x: n.x, y: at, w });
    g.globalAlpha = n.a;
    g.lineWidth = 3;
    g.strokeStyle = colors.panel;
    g.strokeText(n.text, n.x, at);
    g.fillStyle = n.self ? colors.fg : colors.sub;
    g.fillText(n.text, n.x, at);
  }
  g.globalAlpha = 1;
  namesDrawn.length = 0;
  return placed;
}

function drawLabels(g, colors, placed = []) {
  g.font = '11px "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'bottom';
  const covers = (x, y, w) => placed.some((r) => Math.abs(r.x - x) < (r.w + w) / 2 && Math.abs(r.y - y) < LABEL_H);
  for (const l of labelsDrawn.slice().sort((p, q) => q.prio - p.prio || q.a - p.a || p.n - q.n)) {
    const w = g.measureText(l.text).width + 6;
    let at = l.y;
    if (l.prio < LABEL_BOSS) {
      if (covers(l.x, at, w)) continue;
    } else {
      for (let i = 0; i < 4 && covers(l.x, at, w); i++) at -= LABEL_H;
      if (at < 14) { at = l.y + LABEL_H; for (let i = 0; i < 4 && covers(l.x, at, w); i++) at += LABEL_H; }
    }
    placed.push({ x: l.x, y: at, w });
    g.globalAlpha = l.a;
    g.lineWidth = 3;
    g.strokeStyle = colors.panel;
    g.strokeText(l.text, l.x, at);
    g.fillStyle = `rgb(${l.rgb || WARN})`;
    g.fillText(l.text, l.x, at);
  }
  g.globalAlpha = 1;
  labelsDrawn.length = 0;
}

const picOf = (e) => e.pic || (typeof window.DMReplayBossPicByName === 'function' ? window.DMReplayBossPicByName(e.name) || null : null);
function drawBoss(g, x, y, e, ang, hp, dead, colors) {
  const pic = picOf(e);
  const r = pic ? 17 : 15;
  g.save();
  if (dead) g.globalAlpha = 0.45;
  if (ang != null) {
    const a = (ang * Math.PI) / 180;
    g.beginPath();
    g.moveTo(x + Math.cos(a) * (r + 9), y + Math.sin(a) * (r + 9));
    g.lineTo(x + Math.cos(a + 0.42) * (r + 1), y + Math.sin(a + 0.42) * (r + 1));
    g.lineTo(x + Math.cos(a - 0.42) * (r + 1), y + Math.sin(a - 0.42) * (r + 1));
    g.closePath();
    g.fillStyle = `rgba(${BOSS},0.95)`;
    g.fill();
  }
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = 'rgba(70,18,22,0.92)';
  g.fill();
  const img = bossImage(pic);
  if (img) {
    g.save();
    g.beginPath();
    g.arc(x, y, r - 1, 0, Math.PI * 2);
    g.clip();
    const k = Math.max((2 * r) / img.naturalWidth, (2 * r) / img.naturalHeight);
    const w = img.naturalWidth * k, h = img.naturalHeight * k;
    g.drawImage(img, x - w / 2, y - h / 2, w, h);
    g.restore();
  }
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.lineWidth = 2.5;
  g.strokeStyle = `rgb(${BOSS})`;
  g.stroke();
  if (!img) {
    g.beginPath();
    g.arc(x, y, 4, 0, Math.PI * 2);
    g.fillStyle = `rgba(${BOSS},0.9)`;
    g.fill();
  }
  void hp;
  g.restore();
}

function drawPlayer(g, x, y, e, o) {
  const r = 11;
  g.save();
  if (o.down) g.globalAlpha = 0.5;
  else if (o.unsure) g.globalAlpha = 0.6;
  if (o.faded) g.globalAlpha *= 0.4;
  const ring = e.self ? o.colors.accent : e.info?.color || '#8b93a3';
  if (o.mine) {
    g.beginPath();
    g.arc(x, y, r + 5, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.fill();
  }
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = 'rgba(12,14,18,0.9)';
  g.fill();
  const img = classImage(e.cls);
  if (img && img.complete && img.naturalWidth) {
    const s = 16;
    g.drawImage(img, x - s / 2, y - s / 2 - 0.5, s, s * (img.naturalHeight / img.naturalWidth));
  } else {
    g.fillStyle = ring;
    g.font = '600 9px "Segoe UI", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(e.info?.short || '?', x, y + 0.5);
  }
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.setLineDash(o.unsure && !o.down ? [3, 3] : []);
  g.lineWidth = e.self ? 2.5 : 2;
  g.strokeStyle = ring;
  g.stroke();
  g.setLineDash([]);
  if (o.down) {
    g.globalAlpha = 1;
    g.strokeStyle = `rgba(${HIT},0.95)`;
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(x - 6, y - 6); g.lineTo(x + 6, y + 6); g.moveTo(x + 6, y - 6); g.lineTo(x - 6, y + 6);
    g.stroke();
  }
  if (o.names) namesDrawn.push({ x, y: y + r + 3, text: e.name, self: !!e.self, a: (o.down || o.unsure ? 0.6 : 1) * (o.faded ? 0.4 : 1) });
  g.restore();
}

function entAt(P, id, tm) {
  const e = P.byId.get(id);
  return e ? posAt(e.pts, tm) : null;
}
function bossAt(P, id, tm) {
  return entAt(P, id, tm) || (P.bosses[0] ? posAt(P.bosses[0].pts, tm) : null);
}
function casterAt(P, u, tm) {
  const own = entAt(P, u.actor, tm);
  if (own) return own;
  if (u.target === u.actor && u.x != null) return [u.x, u.y];
  return P.bosses[0] ? posAt(P.bosses[0].pts, tm) : null;
}
function center(P, u, tm) {
  const sk = P.skill(u.code);
  if (sk.anchor === 'self' || u.x == null || u.target === u.actor) return casterAt(P, u, tm);
  return [u.x, u.y];
}
function facingAt(P, e, tm) {
  const list = P.facing.get(e.id);
  let ang = null;
  if (list) for (const [ft, a] of list) { if (ft > tm) break; if (tm - ft <= 3000) ang = a; }
  if (ang != null) return ang;
  const a = posAt(e.pts, tm - 400), b = posAt(e.pts, tm);
  if (a && b && Math.hypot(b[0] - a[0], b[1] - a[1]) > 40) return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  if (list) { let last = null; for (const [ft, a2] of list) { if (ft > tm) break; last = a2; } return last; }
  return null;
}
function hpAt(P, id, tm) {
  const list = P.hp.get(id);
  if (!list) return null;
  let v = null;
  for (const [ht, pm] of list) { if (ht > tm) break; v = pm / 1000; }
  return v ?? list[0][1] / 1000;
}
function isDown(P, id, tm) {
  return !!P.down.get(id)?.some(([a, b]) => tm >= a && tm < b);
}

function updateTime() {
  const s = st;
  const el = s.root.querySelector('#rpTime');
  const txt = s.P ? `${clock(s.tm)} / ${clock(s.P.t1)}` : '';
  if (el.textContent !== txt) el.textContent = txt;
}
function clock(ms) {
  return ms < 0 ? `−${fmtTime(-ms)}` : fmtTime(ms);
}

function updateSide() {
  const s = st;
  const P = s.P;
  const T = s.tm;
  const side = s.root.querySelector('#rpSide');
  if (side.hidden) side.hidden = false;
  const alive = P.bosses.filter((b) => !isDown(P, b.id, T));
  const lastAct = (b) => [...P.windups, ...P.releases].reduce((m, x) => (x.actor === b.id && x.t <= T && x.t > m ? x.t : m), -Infinity);
  const boss = alive.length > 1 ? alive.reduce((a, b) => (lastAct(b) > lastAct(a) ? b : a)) : alive[0] || P.bosses[0];
  let bossHtml = '';
  if (boss) {
    const hp = hpAt(P, boss.id, T);
    const w = P.windups.filter((x) => x.actor === boss.id && T >= x.t && T <= x.end).pop();
    const broken = P.breaks.some(([bt, id, len]) => id === boss.id && T >= bt && T < bt + len);
    const cast = w ? `<b class="w">${esc(P.name(w.code))}</b> ${esc(t('in {s} s', { s: ((w.end - T) / 1000).toFixed(1) }))}` : broken ? `<b class="brk">${esc(t('Broken'))}</b>` : '';
    bossHtml = `<div class="nm"><b>${esc(boss.name)}</b><span>${hp != null ? `${Math.round(hp * 100)}%` : ''}</span></div><div class="hpb"><i style="width:${hp != null ? (hp * 100).toFixed(1) : 0}%"></i></div><div class="cast">${cast}</div>`;
  }
  const rows = P.players.map((e) => {
    const deadAt = P.R.deaths.filter(([dt, id]) => id === e.id && dt <= T).map(([dt]) => dt).pop();
    const down = isDown(P, e.id, T);
    const hpList = P.hp.get(e.id);
    const hp = hpList && hpList.length && hpList[0][0] <= T ? hpAt(P, e.id, T) : null;
    const v = down && deadAt != null ? esc(t('died {t}', { t: clock(deadAt) })) : hp != null ? `${Math.round(hp * 100)}%` : '';
    const img = CLASS_ICONS?.[e.cls] ? `<img src="${CLASS_ICONS[e.cls]}" alt="">` : '<span class="ci"></span>';
    return `<div class="mem${down ? ' dead' : ''}${s.focus === e.id ? ' on' : ''}${s.focus && s.focus !== e.id ? ' faded' : ''}" data-id="${e.id}" title="${esc(t('Follow {name}', { name: e.name }))}">${img}<div class="who"><b style="color:${esc(e.info?.color || 'inherit')}">${esc(e.name)}</b>${hp != null && !down ? `<div class="hpb${hp < 0.3 ? ' low' : ''}"><i style="width:${(hp * 100).toFixed(1)}%"></i></div>` : ''}</div><span class="v">${v}</span></div>`;
  }).join('');
  const key = bossHtml + rows + s.card;
  if (key !== s.sideKey) {
    s.sideKey = key;
    const put = (el, html) => { if (el.dmHtml !== html) { el.dmHtml = html; el.innerHTML = html; } };
    put(s.root.querySelector('#rpBoss'), bossHtml);
    put(s.root.querySelector('#rpGroup'), rows);
    const card = s.root.querySelector('#rpDeath');
    const list = s.root.querySelector('#rpMoments');
    const d = s.card ? P.moments.find((m) => m.death && `${m.t}:${m.death}` === s.card) : null;
    if (card.hidden !== !d) card.hidden = !d;
    if (list.hidden !== !!d) list.hidden = !!d;
    if (d) {
      const e = P.byId.get(d.death);
      const rev = lastRevive(P, d.death, d.t);
      const hits = (P.taken || P.hits).filter((h) => h.target === d.death && h.t >= rev && h.t <= d.t + 200 && d.t - h.t <= DEATH_HITS_MS);
      put(card, `<div class="dh"><b>${esc(t('{name}’s death', { name: e?.name || '?' }))}</b><button class="btn" data-act="back">${esc(t('Back'))}</button></div>`
        + (hits.length ? hits.map((h, i) => `<div class="dl${i === hits.length - 1 ? ' last' : ''}"><span class="t">${esc(clock(h.t))}</span><span class="d">${esc(P.name(h.code))}</span><span class="n">${esc(fmtNum(h.dmg))}</span></div>`).join('') : `<div class="dl"><span class="d muted">${esc(t('No boss hits on them just before'))}</span></div>`));
    }
  }
  if (s.card) return;
  if (s.listShownFor !== s.card) { s.listShownFor = s.card; s.listKey = ''; s.listBuilt = ''; }
  const shown = P.moments.map((m, i) => [m, i]).filter(([m]) => (s.filter === 'all' || m.kind === s.filter || (s.filter === 'death' && m.kind === 'kill')) && (!s.focus || !m.ids.length || m.ids.includes(s.focus)));
  let cur = -1;
  for (const [m, i] of shown) if (m.t <= T + 50) cur = i;
  const lkey = `${s.filter}|${s.focus}|${cur}|${shown.length}`;
  if (lkey === s.listKey) return;
  const el = s.root.querySelector('#rpList');
  const bkey = `${s.filter}|${s.focus}|${shown.length}|${P.moments.length}`;
  s.listKey = lkey;
  if (bkey !== s.listBuilt || !el.firstElementChild) {
    s.listBuilt = bkey;
    el.innerHTML = shown.length ? shown.map(([m, i]) => `<div class="mo ${m.kind}${m.red ? ' red' : ''}" data-i="${i}"><span class="t">${esc(clock(m.t))}</span><span class="d">${esc(m.text)}</span></div>`).join('') : (s.filter === 'all' ? '' : `<div class="mo none"><span class="d">${esc(t({ death: 'No deaths', hit: 'No hits', break: 'No breaks' }[s.filter]))}</span></div>`);
  }
  for (const node of el.children) {
    const i = Number(node.dataset.i);
    if (!Number.isInteger(i)) continue;
    node.classList.toggle('now', i === cur);
    node.classList.toggle('later', P.moments[i].t > T + 50);
  }
  const now = el.querySelector('.mo.now');
  if (now && el.scrollHeight > el.clientHeight) {
    const nr = now.getBoundingClientRect(), br = el.getBoundingClientRect();
    if (nr.top < br.top) el.scrollTop -= br.top - nr.top;
    else if (nr.bottom > br.bottom) el.scrollTop += nr.bottom - br.bottom;
  }
  s.root.querySelectorAll('#rpFilt button').forEach((b) => b.classList.toggle('on', b.dataset.f === s.filter));
}

function entityTip(P, h, T) {
  const e = h.e;
  if (e.kind === 'boss') {
    const hp = hpAt(P, e.id, T);
    return `<b>${esc(e.name)}</b>${hp != null ? `<br><span class="muted">${esc(t('HP {pct}', { pct: `${(hp * 100).toFixed(hp < 0.1 ? 1 : 0)}%` }))}</span>` : ''}`;
  }
  const lines = [`<b>${esc(e.name)}</b> <span class="muted">${esc(t(e.info?.name || 'Player'))}${e.self ? ` · ${esc(t('you'))}` : ''}</span>`];
  if (h.down) lines.push(`<span class="brkt">${esc(t('Dead'))}</span>`);
  if (h.p[2] > UNSURE_MS) lines.push(`<span class="muted">${esc(t('Position about here (last seen {s} s away)', { s: (h.p[2] / 1000).toFixed(1) }))}</span>`);
  return lines.join('<br>');
}

function tip(html, at) {
  const el = document.getElementById('tip');
  if (!el) return;
  if (!html) { if (el.dataset.rp) { el.hidden = true; el.dataset.rp = ''; } return; }
  el.classList.remove('rich');
  el.dataset.rp = '1';
  if (el.innerHTML !== html) el.innerHTML = html;
  el.hidden = false;
  const w = el.offsetWidth, hgt = el.offsetHeight;
  let x = at.cx + 14, y = at.cy + 14;
  if (x + w > window.innerWidth - 6) x = Math.max(6, at.cx - w - 10);
  if (y + hgt > window.innerHeight - 6) y = Math.max(6, at.cy - hgt - 10);
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
}

function drawTimeline() {
  const s = st;
  if (!s?.tl || !s.P) return;
  const P = s.P;
  if (!s.tlLayer) s.tlLayer = document.createElement('canvas');
  s.tlLayer.width = s.tl.width;
  s.tlLayer.height = s.tl.height;
  const g = s.tlLayer.getContext('2d');
  const W = s.tw, H = s.th;
  g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const x = (tm) => 6 + ((tm - P.t0) / (P.t1 - P.t0)) * (W - 12);
  s.tlx = x;
  g.fillStyle = 'rgba(127,127,127,0.12)';
  roundRect(g, 0, 0, W, H, 6);
  g.fill();
  for (const [bt, , len] of P.breaks) {
    g.fillStyle = 'rgba(139,108,255,0.22)';
    g.fillRect(x(bt), 2, Math.max(2, x(bt + len) - x(bt)), H - 4);
  }
  const hp = P.hp.get(P.bosses[0]?.id);
  if (hp?.length) {
    g.beginPath();
    hp.forEach(([ht, pm], i) => { const px = x(ht), py = 3 + (1 - pm / 1000) * (H - 6); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
    g.strokeStyle = `rgba(${BOSS},0.45)`;
    g.lineWidth = 1.2;
    g.stroke();
  }
  const marks = [];
  const hitWho = (list) => [...new Set((list || []).map((h) => h.target))];
  const useOf = (x) => P.uses.find((u) => u.release === x || u.area === x || (x && sameUse(u, x)));
  const areaUse = (w) => P.uses.find((u) => u.area && u.actor === w.actor && u.code === w.code && u.t >= w.t - 50 && u.t - w.end <= 3000);
  for (const w of P.windups) marks.push({ t: w.t, who: hitWho(w.out ? useOf(w.out)?.hits || w.out.hits : areaUse(w)?.hits) });
  for (const b of P.areas) if (!P.windups.some((w) => w.code === b.code && Math.abs(w.t - b.t) < 3000)) marks.push({ t: b.t, who: hitWho(useOf(b)?.hits || b.hits) });
  for (const m of marks) {
    const hit = s.focus ? m.who.includes(s.focus) : m.who.length > 0;
    g.beginPath();
    g.arc(x(m.t), 10, 3.2, 0, Math.PI * 2);
    if (hit) { g.fillStyle = `rgba(${HIT},0.95)`; g.fill(); } else { g.strokeStyle = s.focus && m.who.length ? 'rgba(160,168,184,0.35)' : 'rgba(160,168,184,0.85)'; g.lineWidth = 1.4; g.stroke(); }
  }
  g.lineWidth = 1.8;
  for (const [dt, id] of P.R.deaths) {
    if (P.byId.get(id)?.kind === 'boss') continue;
    g.strokeStyle = `rgba(${HIT},${s.focus && s.focus !== id ? 0.3 : 0.95})`;
    const px = x(dt), py = H - 9;
    g.beginPath(); g.moveTo(px - 3.5, py - 3.5); g.lineTo(px + 3.5, py + 3.5); g.moveTo(px + 3.5, py - 3.5); g.lineTo(px - 3.5, py + 3.5); g.stroke();
  }
  s.tlDrawn = true;
  drawPlayhead();
}

function drawPlayhead() {
  const s = st;
  if (!s?.tlDrawn || !s.P || !s.tlx) return;
  const g = s.tlctx;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, s.tl.width, s.tl.height);
  g.drawImage(s.tlLayer, 0, 0);
  g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
  const px = s.tlx(s.tm);
  g.fillStyle = s.colors?.accent || '#6fb3ff';
  g.fillRect(Math.round(px) - 1, 0, 2, s.th);
  g.beginPath();
  g.arc(px, 3, 3.5, 0, Math.PI * 2);
  g.fill();
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function tlHover(e) {
  const s = st;
  if (!s?.P || !s.tlx) return;
  const r = s.tl.getBoundingClientRect();
  const P = s.P;
  const tm = P.t0 + ((e.clientX - r.left - 6) / Math.max(1, r.width - 12)) * (P.t1 - P.t0);
  const near = (a) => Math.abs(s.tlx(a) - s.tlx(tm)) <= 4;
  const lines = [`<b>${esc(clock(tm))}</b>`];
  const w = P.windups.find((x) => near(x.t));
  if (w) {
    const who = [...new Set((w.out?.hits || []).map((h) => P.byId.get(h.target)?.name).filter(Boolean))];
    lines.push(`<span class="w">${esc(P.name(w.code))}</span> ${esc(who.length ? t('hit {names}', { names: who.join(', ') }) : t('hit nobody'))}`);
  }
  const hits = P.hits.filter((h) => near(h.t));
  if (hits.length && !w) lines.push(esc(t('{skill} hit {names}', { skill: P.name(hits[0].code), names: [...new Set(hits.map((h) => P.byId.get(h.target)?.name).filter(Boolean))].join(', ') })));
  for (const [dt, id] of P.R.deaths) if (near(dt)) lines.push(`<span class="brkt">${esc(t('{name} died', { name: P.byId.get(id)?.name || '?' }))}</span>`);
  tip(lines.join('<br>'), { cx: e.clientX, cy: e.clientY });
}

function state() {
  const s = st;
  return s && s.P ? { tm: s.tm, t0: s.P.t0, t1: s.P.t1, playing: s.playing, speed: s.speed, names: s.names, ents: s.P.ents.length, view: s.view && { ...s.view } } : null;
}

const wake = (encId) => { if (st && String(st.encId) === String(encId)) load(); };
window.DMReplay = { show, hide, wake, seek, jump, state, prepare, posAt, steady };
})();
