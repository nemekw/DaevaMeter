'use strict';

const { arenaOf, builtInFloors } = require('./arena');
const { dungeonOfMap, dungeonOfBoss, mapsOf } = require('../shared/records');

const HIT_WINDOW_MS = 4000;
const MIN_R = 200;
const MAX_R = 3000;
const DEFAULT_R = { aim: 800, self: 900, area: 450, move: 220, shot: 120 };
const EVIDENCE = 250;

function posAt(pts, t) {
  if (!pts || !pts.length) return null;
  const n = pts.length / 3;
  if (t <= pts[0]) return [pts[1], pts[2], pts[0] - t];
  if (t >= pts[(n - 1) * 3]) return [pts[(n - 1) * 3 + 1], pts[(n - 1) * 3 + 2], t - pts[(n - 1) * 3]];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid * 3] <= t) lo = mid; else hi = mid; }
  const t0 = pts[lo * 3], t1 = pts[hi * 3];
  const f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
  return [pts[lo * 3 + 1] + (pts[hi * 3 + 1] - pts[lo * 3 + 1]) * f, pts[lo * 3 + 2] + (pts[hi * 3 + 2] - pts[lo * 3 + 2]) * f, Math.min(t - t0, t1 - t)];
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[i];
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const f = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + dx * f), py - (ay + dy * f));
}

const isShot = (m) => !!m[9];

function learnShapes(R, prior = new Map(), o = {}) {
  const fromHit = o.fromHit || 0;
  const bossPts = (id) => R.pos[id]?.pts || R.pos[R.bosses[0]]?.pts;
  const casterAt = (u, t) => (R.pos[u.actor]?.pts ? posAt(R.pos[u.actor].pts, t) : u.x != null && (u.target === u.actor || u.target === undefined) ? [u.x, u.y] : posAt(bossPts(u.actor), t));
  const uses = new Map();
  const add = (skill, u) => { let a = uses.get(skill); if (!a) { a = []; uses.set(skill, a); } a.push(u); };
  for (const [t, actor, skill, target, , x, y, use] of R.casts) add(skill, { t, kind: target === actor || x == null ? 'self' : 'aim', x, y, actor, target, use });
  for (const [t, actor, skill, target, , x, y] of R.windups) add(skill, { t, kind: target === actor || x == null ? 'self' : 'aim', x, y, actor, target, windup: true });
  for (const [t, actor, skill, use, , x, y] of R.aoes) add(skill, { t, kind: 'area', x, y, actor, use });
  const shooting = new Set(R.moves.filter(isShot).map((m) => m[2]));
  for (const m of R.moves) {
    const [t, actor, skill, use, , x, y, x2, y2] = m;
    add(skill, shooting.has(skill) ? { t, kind: 'shot', x, y, actor, use } : { t, kind: 'move', x, y, x2, y2, actor, use });
  }
  for (const list of uses.values()) list.sort((a, b) => a.t - b.t);
  const out = new Map();
  for (const [skill, list] of uses) {
    const kinds = new Set(list.map((u) => u.kind));
    const anchor = ['area', 'move', 'shot', 'aim'].find((k) => kinds.has(k)) || 'self';
    const windup = list.some((u) => u.windup);
    if (anchor === 'shot') { out.set(skill, { anchor, r: DEFAULT_R.shot, n: 0, learned: 'fight', windup }); continue; }
    const anchors = list.filter((u) => u.kind === anchor || (anchor === 'aim' && u.kind === 'self'));
    const dist = [];
    for (let k = fromHit; k < R.hits.length; k++) {
      const [th, actor, hs, target, , use] = R.hits[k];
      if (hs !== skill) continue;
      const p = posAt(R.pos[target]?.pts, th);
      if (!p || p[2] > 1500) continue;
      const near = (u) => u.actor === actor && u.t <= th + 200 && th - u.t <= HIT_WINDOW_MS;
      const its = Number.isInteger(use) ? anchors.filter((u) => near(u) && u.use === use) : [];
      const before = its.length ? its : anchors.filter(near);
      if (!before.length) continue;
      const last = before[before.length - 1];
      let best = Infinity;
      for (const u of anchor === 'area' || anchor === 'move' ? before.filter((v) => last.t - v.t <= 1500) : [last]) {
        let cx = u.x, cy = u.y;
        if (u.kind === 'self') { const b = casterAt(u, u.t); if (!b) continue; [cx, cy] = b; }
        const d = u.kind === 'move' ? segDist(p[0], p[1], u.x, u.y, u.x2, u.y2) : Math.hypot(p[0] - cx, p[1] - cy);
        best = Math.min(best, d);
      }
      if (Number.isFinite(best)) dist.push(best);
    }
    const far = dist.filter((x) => x >= EVIDENCE).sort((a, b) => a - b);
    let r = 0;
    let learned = 'guess';
    let n = far.length;
    if (far.length) {
      r = clamp(quantile(far, far.length >= 5 ? 0.85 : 1) * 1.1 + 80, MIN_R, MAX_R);
      learned = 'fight';
    }
    const was = prior.get(skill);
    if (was && was.anchor === anchor && was.r > 0) {
      if (!far.length) { r = was.r; n = was.n; learned = 'before'; }
      else if (was.n >= 3 && far.length < 3) { const k = Math.min(was.n, 20); r = (r * far.length + was.r * k) / (far.length + k); n = far.length + was.n; }
    }
    out.set(skill, { anchor, r: Math.round(r), n, learned, windup });
  }
  const known = [...out.values()].filter((s) => s.learned !== 'guess' && (s.anchor === 'aim' || s.anchor === 'self')).map((s) => s.r).sort((a, b) => a - b);
  const typical = known.length ? quantile(known, 0.5) : 0;
  for (const s of out.values()) {
    if (s.learned !== 'guess') continue;
    s.r = Math.round(s.anchor === 'aim' || s.anchor === 'self' ? clamp(typical || DEFAULT_R[s.anchor], MIN_R, MAX_R) : DEFAULT_R[s.anchor]);
  }
  return out;
}

function inArea(a, x, y, m) {
  const [kind, p, q, r] = a;
  const d = Math.hypot(x, y);
  const ang = Math.abs((Math.atan2(y, x) * 180) / Math.PI);
  const angIn = (deg) => (d < 1 ? m <= 0 : ang <= deg / 2 - (m / d) * (180 / Math.PI));
  if (kind === 'c') return d <= p - m;
  if (kind === 'r') return d <= p - m && d >= Math.max(0, q) + m;
  if (kind === 'a') return d <= p - m && angIn(Math.min(360, q));
  if (kind === 'ra') return d <= p - m && d >= Math.max(0, q) + m && angIn(Math.min(360, r));
  if (kind === 't') { const w = Math.tan(((Math.min(q, 170) * Math.PI) / 180) / 2) * x; return x >= m && x <= p - m && Math.abs(y) <= w - m; }
  if (kind === 'x') {
    const t = (-(r || 0) * Math.PI) / 180;
    const u = x * Math.cos(t) - y * Math.sin(t), v = x * Math.sin(t) + y * Math.cos(t);
    return u >= m && u <= p - m && Math.abs(v) <= q / 2 - m;
  }
  return false;
}

const AREA_SURE = 100;
const AREA_POS_MS = 300;
const AREA_LATE_MS = 8000;
const AREA_MIN = 2;

function areaTimes(R, gd, prior = new Map()) {
  const out = new Map();
  if (typeof gd?.npcAreas !== 'function') return out;
  const bossPts = (id) => R.pos[id]?.pts || R.pos[R.bosses?.[0]]?.pts;
  const casterAt = (u, t) => (R.pos[u.actor]?.pts ? posAt(R.pos[u.actor].pts, t) : u.x != null && u.target === u.actor ? [u.x, u.y] : posAt(bossPts(u.actor), t));
  const codes = new Set([...R.casts, ...R.windups].map((r) => r[2]));
  for (const code of codes) {
    const areas = gd.npcAreas(code);
    const placed = new Set(gd.npcPlaced?.(code) || []);
    const ringed = !!areas?.some((x) => x[0] === 'r' || x[0] === 'ra');
    const was = mergeTimes(gd.areaSeed?.(code) || null, prior.get(code) || null);
    if (!areas || areas.length < 2) continue;
    const samples = areas.map(() => []);
    const rel = R.casts.filter((c) => c[2] === code).map(([t, actor, , target, ang, x, y, use]) => ({ t, actor, target, ang, x, y, use }));
    for (const w of R.windups) {
      if (w[2] !== code) continue;
      const [t, actor, , target, ang, x, y, ms] = w;
      if (rel.some((c) => c.actor === actor && c.t >= t - 50 && c.t <= t + ms + 1500)) continue;
      rel.push({ t: t + ms, actor, target, ang, x, y });
    }
    rel.sort((a, b) => a.t - b.t);
    for (const h of R.hits) {
      if (h[2] !== code) continue;
      const [th, actor, , target, , use] = h;
      let u = null;
      for (const c of rel) if (c.actor === actor && c.t <= th + 200 && th - c.t <= AREA_LATE_MS && (!Number.isInteger(use) || !Number.isInteger(c.use) || c.use === use)) u = c;
      if (!u) continue;
      const p = posAt(R.pos[target]?.pts, th);
      if (!p || p[2] > AREA_POS_MS || fast(R.pos[target]?.pts, th)) continue;
      if (placed.size && R.aoes.some((o) => o[1] === actor && o[2] === code && Math.abs(o[0] - u.t) <= 1500 && [...placed].some((i) => Math.hypot(p[0] - o[5], p[1] - o[6]) <= areas[i][1] + AREA_SURE))) continue;
      const aimed = u.x != null && u.target !== u.actor;
      const sure = [];
      const near = [];
      for (let i = 0; i < areas.length; i++) {
        if (placed.has(i)) continue;
        const a = areas[i];
        let c = null;
        if (a[6] & 1 && u.target && u.target !== u.actor) { const tp = posAt(R.pos[u.target]?.pts, th); c = tp ? [tp[0], tp[1]] : aimed ? [u.x, u.y] : null; }
        else if ((a[6] & 2 || (!ringed && a[0] === 'c' && a[1] < 3000)) && aimed) c = [u.x, u.y];
        else { const b = casterAt(u, u.t); c = b ? [b[0], b[1]] : null; }
        if (!c) continue;
        const rad = (-(Number(u.ang) || 0) * Math.PI) / 180;
        const dx = p[0] - c[0], dy = p[1] - c[1];
        const x = dx * Math.cos(rad) - dy * Math.sin(rad) - a[5], y = dx * Math.sin(rad) + dy * Math.cos(rad) - a[4];
        if (inArea(a, x, y, AREA_SURE)) sure.push(i);
        if (inArea(a, x, y, -AREA_SURE)) near.push(i);
      }
      if (sure.length === 1 && near.length === 1) samples[sure[0]].push(th - u.t);
    }
    const mid = (v) => { const z = v.slice().sort((x, y) => x - y); return z[z.length >> 1]; };
    const at = areas.map(() => null);
    const atN = areas.map(() => 0);
    let any = false;
    for (let i = 0; i < areas.length; i++) {
      const n = samples[i].length;
      const pa = Array.isArray(was?.at) && Number.isFinite(was.at[i]) ? was.at[i] : null;
      const pn = pa != null && Array.isArray(was?.atN) ? Math.max(1, Math.min(50, Number(was.atN[i]) || 1)) : 0;
      if (n) { const m = mid(samples[i]); at[i] = pn ? Math.round((m * n + pa * pn) / (n + pn)) : Math.round(m); atN[i] = Math.min(50, n + pn); any = true; }
      else if (pa != null) { at[i] = Math.round(pa); atN[i] = pn; any = true; }
    }
    if (any) out.set(code, { at, atN, fresh: samples.map((v) => v.length) });
  }
  return out;
}

function fast(pts, t) {
  if (!pts || pts.length < 6) return false;
  const n = pts.length / 3;
  let i = 0;
  while (i < n - 1 && pts[(i + 1) * 3] < t) i++;
  for (const k of [i - 1, i, i + 1]) {
    if (k < 0 || k + 1 >= n) continue;
    const dt = pts[(k + 1) * 3] - pts[k * 3];
    const d = Math.hypot(pts[(k + 1) * 3 + 1] - pts[k * 3 + 1], pts[(k + 1) * 3 + 2] - pts[k * 3 + 2]);
    if (dt > 0 && pts[(k + 1) * 3] >= t - 1000 && pts[k * 3] <= t + 1000 && (d * 1000) / Math.max(100, dt) > 1200) return true;
  }
  return false;
}
function atOf(tm, leads, placed, areas = null) {
  const skip = new Set(placed || []);
  const kind = (i) => (areas?.[i]?.[0] === 'ra' ? 'r' : areas?.[i]?.[0]);
  const at = tm.at.map((x, i) => (tm.atN[i] >= AREA_MIN && !skip.has(i) ? x : null));
  if (Array.isArray(leads) && leads.length === at.length) {
    const own = at.slice();
    for (let i = 0; i < at.length; i++) {
      if (own[i] != null || skip.has(i)) continue;
      let best = null;
      for (let d = 1; d < at.length && best == null; d++) for (const j of [i - d, i + d]) if (best == null && j >= 0 && j < at.length && own[j] != null && leads[j] === leads[i] && kind(j) === kind(i)) best = own[j];
      at[i] = best;
    }
  }
  return at.some((x) => x != null) ? { at } : {};
}

function deathsFor(engine, enc, R, bosses) {
  const has = (id) => R.pos[id]?.kind === 'player' || bosses.includes(id);
  const out = (R.deaths || []).filter(([, id]) => has(id));
  for (const id of bosses) {
    if (out.some(([, d]) => d === id)) continue;
    const t = enc.targets?.get?.(id);
    const m = typeof engine._entity === 'function' ? engine._entity(enc, id) : engine.world?.mobs?.get?.(id);
    if (t?.killedAt > 0) { out.push([Math.round(t.killedAt - enc.start), id]); continue; }
    if (!(m?.dead || (m?.maxHp > 0 && m?.hp === 0))) continue;
    const last = (R.hp || []).filter((h) => h[1] === id).pop();
    if (last && last[2] <= 20) out.push([last[0], id]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

function buildReplay(engine, enc, gd, prior, floor = null) {
  const R = enc?.replay;
  const bosses = (R?.bosses || []).filter((id) => enc.bossIds.has(id));
  if (!R || !bosses.length) return null;
  const w = engine.world;
  const shapes = learnShapes(R, prior);
  const attacks = new Set([...R.casts, ...R.windups, ...R.aoes, ...R.moves].map((r) => `${r[1]}/${r[2]}`));
  const ents = [];
  for (const [key, e] of Object.entries(R.pos)) {
    const id = Number(key);
    if (e.kind === 'boss') {
      if (!bosses.includes(id)) continue;
      const info = typeof engine._entity === 'function' ? engine._entity(enc, id) : w.mobs.get(id);
      const pic = typeof gd.bossPic === 'function' && info?.code ? gd.bossPic(info.code) : null;
      ents.push({ id, kind: 'boss', name: info?.name || 'Boss', ...(pic ? { pic } : {}), pts: e.pts });
    } else {
      ents.push({ id, kind: 'player', name: engine._rowName(id, enc), cls: engine._rowClass(id, enc) || 0, self: id === enc.selfId, pts: e.pts });
    }
  }
  const skills = {};
  for (const [code, s] of shapes) { const areas = gd.npcAreas?.(code); const kind = gd.npcType?.(code); const how = gd.npcHow?.(code); skills[code] = { name: (gd.monsterSkillName ? gd.monsterSkillName(code) : gd.hitName ? gd.hitName(code) : gd.skillName(code)) || null, ...s, ...(areas ? { areas } : {}), ...(gd.npcBasic?.(code) ? { basic: true } : {}), ...(kind ? { kind } : {}), ...(how ? { how } : {}) }; }
  const times = areaTimes(R, gd, prior);
  for (const [code, sk] of Object.entries(skills)) {
    if (!sk.areas) continue;
    const id = Number(code);
    const leads = gd.npcLeads?.(id);
    const every = gd.npcEvery?.(id);
    const placed = gd.npcPlaced?.(id);
    const tm = times.get(id);
    Object.assign(sk, leads ? { leads } : {}, tm ? atOf(tm, leads, placed, sk.areas) : {}, gd.npcTurns?.(id) ? { turns: true } : {}, every ? { every } : {}, placed ? { placed } : {});
  }
  return {
    v: 1,
    enc: { id: enc.id, name: enc.active ? engine.encounterName(enc) : enc.name, start: enc.start, duration: enc.duration, active: enc.active },
    self: enc.selfId || 0,
    bosses,
    ents,
    skills,
    windups: R.windups,
    casts: R.casts,
    aoes: R.aoes,
    moves: R.moves,
    ends: R.ends,
    hits: R.hits.filter((h) => attacks.has(`${h[1]}/${h[2]}`)),
    taken: R.hits.filter((h) => R.pos[h[3]]?.kind === 'player'),
    takenNames: takenNames(R, skills, gd),
    takenKinds: takenKinds(R, skills, gd),
    takenHows: takenKinds(R, skills, gd, true),
    deaths: deathsFor(engine, enc, R, bosses),
    revives: R.revives || [],
    hp: R.hp.filter((h) => bosses.includes(h[1])),
    php: (R.php || []).filter((h) => R.pos[h[1]]?.kind === 'player'),
    breaks: enc.breaks.map(([ts, id, len]) => [Math.round(ts - enc.start), id, len]),
    allyCasts: R.allyCasts || [],
    allyAoes: R.allyAoes || [],
    allyMoves: R.allyMoves || [],
    allySkills: allySkillNames(R, gd),
    floor: floor ? floor.cells(enc.mapId, R) : null,
    arena: arenaFor(enc, R, bosses, ents, floor),
  };
}

function arenaFor(enc, R, bosses, ents, floor) {
  try {
    const boss = ents.find((e) => e.id === bosses[0]);
    const d = dungeonOfMap(enc.mapId)?.dungeon || dungeonOfBoss(boss?.name);
    if (!d || !boss?.pts?.length) return null;
    const xs = [], ys = [];
    for (let i = 0; i + 2 < boss.pts.length; i += 3) { xs.push(boss.pts[i + 1]); ys.push(boss.pts[i + 2]); }
    const mid = (a) => { a.sort((x, y) => x - y); return a[a.length >> 1]; };
    const cells = floor ? floor.merged(mapsOf(d), R) : new FloorlessCells(R);
    for (const [k, n] of builtInFloors().get(d.id) || []) cells.set(k, (cells.get(k) || 0) + n);
    const dur = Number(enc.duration) || 0;
    const from = Math.min(5000, dur / 4);
    const stood = [];
    for (const e of Object.values(R.pos || {})) { const p = e?.pts || []; for (let i = 0; i + 2 < p.length; i += 3) if (p[i] >= from && p[i] <= dur) stood.push([p[i + 1], p[i + 2]]); }
    return arenaOf(cells, { x: mid(xs), y: mid(ys) }, undefined, stood);
  } catch {
    return null;
  }
}

class FloorlessCells extends Map {
  constructor(R) {
    super();
    for (const e of Object.values(R?.pos || {})) {
      const p = e?.pts || [];
      for (let i = 0; i + 2 < p.length; i += 3) { const k = `${Math.floor(p[i + 1] / 150)},${Math.floor(p[i + 2] / 150)}`; this.set(k, (this.get(k) || 0) + 1); }
    }
  }
}

function takenNames(R, skills, gd) {
  const out = {};
  for (const h of R.hits) if (!(h[2] in skills) && !(h[2] in out) && R.pos[h[3]]?.kind === 'player') out[h[2]] = (gd.monsterSkillName ? gd.monsterSkillName(h[2]) : gd.hitName ? gd.hitName(h[2]) : gd.skillName(h[2])) || null;
  return out;
}

function takenKinds(R, skills, gd, how = false) {
  const out = {};
  for (const h of R.hits) {
    if (h[2] in skills || h[2] in out || R.pos[h[3]]?.kind !== 'player') continue;
    const k = how ? gd.npcHow?.(h[2]) : gd.npcType?.(h[2]);
    if (k) out[h[2]] = k;
  }
  return out;
}

function allySkillNames(R, gd) {
  const out = {};
  for (const list of [R.allyCasts || [], R.allyAoes || [], R.allyMoves || []]) for (const r of list) if (!(r[2] in out)) out[r[2]] = gd.skillName(r[2]) || null;
  return out;
}

function lessons(R, fromHit = 0, gd = null) {
  const out = new Map();
  if (!R || !R.bosses?.length) return out;
  for (const [skill, s] of learnShapes(R, new Map(), { fromHit })) if (s.learned === 'fight' && s.anchor !== 'shot' && s.n > 0) out.set(skill, { anchor: s.anchor, r: s.r, n: s.n });
  if (gd) {
    for (const [skill, t] of areaTimes(fromHit ? { ...R, hits: R.hits.slice(fromHit) } : R, gd)) {
      const at = t.at.map((x, i) => (t.fresh[i] ? x : null));
      if (!at.some((x) => x != null)) continue;
      const o = out.get(skill) || {};
      out.set(skill, { ...o, at, atN: t.fresh.map((n) => Math.min(50, n)) });
    }
  }
  return out;
}

function mergeLessons(prior, fresh, maxSkills = 3000) {
  for (const [skill, s] of fresh) {
    const was = prior.get(skill);
    const times = mergeTimes(was, s);
    if (s.anchor == null) { if (times) prior.set(skill, { ...(was || {}), ...times }); continue; }
    if (!was || was.anchor !== s.anchor) { prior.set(skill, { anchor: s.anchor, r: s.r, n: s.n, ...(times || {}) }); continue; }
    const n = was.n + s.n;
    prior.set(skill, { anchor: s.anchor, r: Math.round((was.r * was.n + s.r * s.n) / n), n: Math.min(50, n), ...(times || {}) });
  }
  while (prior.size > maxSkills) prior.delete(prior.keys().next().value);
  return prior;
}

function mergeTimes(a, b) {
  const A = Array.isArray(a?.at) ? a.at : [], B = Array.isArray(b?.at) ? b.at : [];
  const len = Math.max(A.length, B.length);
  if (!len) return null;
  const at = [], atN = [];
  for (let i = 0; i < len; i++) {
    const x = Number.isFinite(A[i]) ? A[i] : null, y = Number.isFinite(B[i]) ? B[i] : null;
    const nx = x != null ? Math.max(1, Number(a.atN?.[i]) || 1) : 0, ny = y != null ? Math.max(1, Number(b.atN?.[i]) || 1) : 0;
    at.push(nx + ny ? Math.round(((x || 0) * nx + (y || 0) * ny) / (nx + ny)) : null);
    atN.push(Math.min(50, nx + ny));
  }
  return { at, atN };
}

module.exports = { buildReplay, lessons, mergeLessons };
