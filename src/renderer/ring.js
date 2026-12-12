'use strict';
const api = window.meter;
const $ = (id) => document.getElementById(id);
const COLORS = ['#3ee0c8', '#ff6fb1', '#7fb8ff', '#f5c451', '#b98cff', '#7ee08a', '#ff9f6a', '#e8eef5'];
const MARK = (mk) => `../../assets/map/${mk}.webp`;
const okMark = (mk) => typeof mk === 'string' && /^[a-z0-9-]+$/i.test(mk);
const ARROW = '#e8eef5';
const CUBE = '#ffcc33';
const CUBE_PIC = '../../assets/map/hidden-cube.webp';
const CUBE_MARK = `<rect x="-6.5" y="-6.5" width="13" height="13" rx="2" transform="rotate(45)" class="cbx"/><rect x="-9" y="-9" width="18" height="18" rx="3" transform="rotate(45)" class="cglow"/><image href="${CUBE_PIC}" x="-5.5" y="-5.5" width="11" height="11"/>`;
const CUBE_R = 14;
const CUBE_BIG_PIC = '../../assets/map/large-hidden-cube.webp';
const CUBE_BIG_MARK = `<rect x="-8.5" y="-8.5" width="17" height="17" rx="2.5" transform="rotate(45)" class="cbx"/><rect x="-11.5" y="-11.5" width="23" height="23" rx="3.5" transform="rotate(45)" class="cglow"/><image href="${CUBE_BIG_PIC}" x="-7.5" y="-7.5" width="15" height="15"/>`;
const CUBE_BIG_R = 18;
const PAD = 7;
let view = { rot: null, rangeM: 60, flip: false, me: null, things: [], pets: [], fix: null, carry: { dx: 0, dy: 0 }, follow: false, dungeon: false, tp: null };
const PET_R = 7, PET_LIVE_R = 10;
const PET_VIEW_M = 70;
const petSrc = (id) => `../../assets/pets/${Number(id)}.webp`;

function size() {
  const w = window.innerWidth, h = window.innerHeight;
  return { w, h, cx: w / 2, cy: h / 2, hw: Math.max(10, w / 2 - 3), hh: Math.max(10, h / 2 - 3) };
}

const NS = 'http://www.w3.org/2000/svg';
const marks = new Map();
let layers = null;
let drawN = 0;
function svgLayers(svg) {
  if (layers && layers.svg === svg && layers.spot.isConnected) return layers;
  svg.innerHTML = '<defs><clipPath id="petClip" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath></defs><g id="lSpot"></g><g id="lLive"></g><g id="lThing"></g><g id="lCube"></g>';
  marks.clear();
  layers = { svg, spot: $('lSpot'), live: $('lLive'), thing: $('lThing'), cube: $('lCube') };
  return layers;
}
function mark(layer, key, sig, inner, cls = '') {
  let m = marks.get(key);
  if (m && (m.sig !== sig || m.el.parentNode !== layer)) { m.el.remove(); m = null; }
  if (!m) {
    const el = document.createElementNS(NS, 'g');
    if (cls) el.setAttribute('class', cls);
    el.innerHTML = inner;
    layer.appendChild(el);
    m = { el, sig, at: '' };
    marks.set(key, m);
  }
  m.used = drawN;
  return m;
}
function put(m, x, y) {
  const at = `translate(${x.toFixed(1)} ${y.toFixed(1)})`;
  if (m.at !== at) { m.at = at; m.el.setAttribute('transform', at); }
}
function part(m, el, name, v) {
  if (!el || m[name] === v) return;
  m[name] = v;
  el.setAttribute('transform', v);
}

function probe() {
  const out = new Map();
  if (!view.me || view.rot == null) return out;
  const { hw, hh } = size();
  const o = landMoved(true);
  const k = DMRing.scale(view.rangeM, hh);
  const off = o ? { x: o.x, y: o.y, flip: view.flip } : { flip: view.flip };
  const at = (dx0, dy0) => DMRing.place(o ? dx0 : dx0 - (view.carry?.dx || 0), o ? dy0 : dy0 - (view.carry?.dy || 0), view.rot, k, hw - PAD, hh - PAD, off);
  for (const th of view.things || []) if (Number.isFinite(th.id) && Number.isFinite(th.dx)) { const p = at(th.dx, th.dy); if (!p.edge) out.set(`t${th.id}`, p); }
  for (const pt of view.pets || []) if (!pt.live && typeof pt.k === 'string' && Number.isFinite(pt.dx)) { const p = at(pt.dx, pt.dy); if (!p.edge) out.set(`p${pt.k}`, p); }
  return out;
}
function bigJump(old, px) {
  if (!old?.fix || tally.jl.length >= 6 || !seen.length) return;
  const was = new Map();
  for (const pt of old.pets || []) if (!pt.live && typeof pt.k === 'string' && Number.isFinite(pt.dx)) was.set(`p${pt.k}`, pt);
  for (const th of old.things || []) if (Number.isFinite(th.id) && Number.isFinite(th.dx)) was.set(`t${th.id}`, th);
  let g = null;
  for (const pt of view.pets || []) { const o = !pt.live && typeof pt.k === 'string' ? was.get(`p${pt.k}`) : null; if (o && Number.isFinite(pt.dx)) { g = Math.hypot(o.dx - pt.dx, o.dy - pt.dy); break; } }
  if (g == null) for (const th of view.things || []) { const o = Number.isFinite(th.id) ? was.get(`t${th.id}`) : null; if (o && Number.isFinite(th.dx)) { g = Math.hypot(o.dx - th.dx, o.dy - th.dy); break; } }
  const a = landAt(old.fix.wall), b = landAt(view.fix.wall);
  const k = DMRing.scale(view.rangeM, size().hh);
  if (!a || !b || !(k > 0)) return;
  const r1 = (v) => Math.round(v * 10) / 10;
  tally.jl.push([Math.round(px), g == null ? null : r1(g), r1(Math.hypot(b[0] - a[0], b[1] - a[1]) / k), r1((view.fix.wall - old.fix.wall) / 1000), Math.round(view.fix.wall)]);
}
function anchorMoved(before, old) {
  const after = probe();
  const xs = [], ys = [];
  for (const [key, a] of before) { const b = after.get(key); if (b) { xs.push(b.x - a.x); ys.push(b.y - a.y); } }
  if (!xs.length) return;
  const med = (l) => { const s = l.sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2; };
  const sx = med(xs), sy = med(ys), d = Math.hypot(sx, sy);
  jumped('a', d);
  if (d >= PLACE_SNAP_PX) bigJump(old, d);
  const now = performance.now();
  const left = moveInAt(now) || { x: 0, y: 0 };
  moveIn = d >= placeSnap() ? null : { x: left.x - sx, y: left.y - sy, t: now };
}
function guardSee(old, lined) {
  if (!view.dungeon || !old.dungeon || !lined || view.rot == null) { guardLost(); return; }
  if (Number.isFinite(view.tp) && !(Number.isFinite(old.tp) && Math.abs(view.tp - old.tp) <= 50)) { guardLost(); return; }
  const fx = view.fix;
  if (!fx || ![fx.wall, fx.x, fx.y].every(Number.isFinite) || fx.wall < guardFrom || (Number.isFinite(view.tp) && fx.wall <= view.tp + 40)) return;
  const last = guardPlaces[guardPlaces.length - 1];
  if (last && sameFix(fx, last)) return;
  guardPlaces.push(fx);
  guardEval();
  while (guardPlaces.length > 2 && guardPlaces[0].wall < guardKeep) guardLand.delete(guardPlaces.shift());
  if (guardPlaces.length > GUARD_PLACES) {
    const j = guardAnchor ? guardPlaces.indexOf(guardAnchor) : -1;
    const P = guardPlaces, id = (pa, pb) => `${pa.at ?? pa.wall}|${pb.at ?? pb.wall}`, ok = (e) => e && e.state === 'done' && e.c && e.c.agree;
    if (j >= 0 && j + 2 < P.length - 1 && ok(guardChecks.m.get(id(P[j], P[j + 1]))) && ok(guardChecks.m.get(id(P[j + 1], P[j + 2])))) {
      const pa = P[j], pb = P[j + 2];
      guardChecks.m.set(id(pa, pb), { state: 'done', c: { err: 0, move: Math.hypot(pb.x - pa.x, pb.y - pa.y), agree: true, counts: false } });
      guardLand.delete(P[j + 1]);
      P.splice(j + 1, 1);
      guardMemo = null;
    } else if (P.length > GUARD_PLACES_MOST) guardLand.delete(P.shift());
  }
  guardPrune();
}

function draw() {
  const { w, h, cx, cy, hw, hh } = size();
  const svg = $('ring');
  if (svg.dmW !== w || svg.dmH !== h) {
    svg.dmW = w;
    svg.dmH = h;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
  }
  const L = svgLayers(svg);
  drawN++;
  const boxes = [];
  const point = view.origin && dungeonPoint(true);
  const me = point || view.me;
  const rot = point ? point.rot : view.rot;
  const flip = point ? point.flip : view.flip;
  const k = point ? point.k : DMRing.scale(view.rangeM, hh);
  const o = point ? DMRing.place(view.origin.x - point.x, view.origin.y - point.y, rot, k, Infinity, Infinity, { x: point.ox, y: point.oy, flip }) : landMoved(true);
  const off = o ? { x: o.x, y: o.y, flip } : { flip };
  if (me && rot != null) {
    view.things.forEach((th, i) => {
      const dx = o ? th.dx : th.dx - (view.carry?.dx || 0), dy = o ? th.dy : th.dy - (view.carry?.dy || 0);
      const p = DMRing.place(dx, dy, rot, k, hw - PAD, hh - PAD, off);
      const pic = !th.cube && okMark(th.mk);
      const color = th.cube ? CUBE : pic ? ARROW : COLORS[Math.max(0, Number(th.n) || 0) % COLORS.length];
      const key = `t${Number.isFinite(th.id) ? th.id : `#${i}`}`;
      const layer = th.cube ? L.cube : L.thing;
      if (p.edge) {
        const a = Math.atan2(p.y, p.x), ux = Math.cos(a), uy = Math.sin(a);
        const tip = DMRing.toEdge(a, hw - 1, hh - 1);
        const m = mark(layer, `${key}e`, `a|${color}|${pic ? th.mk : ''}`, `<polygon points="0,0 -13,6.5 -13,-6.5" fill="${color}" class="mk"/>${pic ? `<g><circle r="6.5" class="pb"/><image href="${MARK(th.mk)}" x="-6" y="-6" width="12" height="12"/></g>` : ''}`);
        put(m, cx + ux * tip, cy + uy * tip);
        part(m, m.el.firstChild, 'turn', `rotate(${(a * 180 / Math.PI).toFixed(1)})`);
        if (pic) part(m, m.el.lastChild, 'pic', `translate(${(-20 * ux).toFixed(1)} ${(-20 * uy).toFixed(1)})`);
        const ex = cx + ux * (tip - 6.5), ey = cy + uy * (tip - 6.5);
        drawnArrows.push([ex - 10, ey - 10, ex + 10, ey + 10]);
      } else {
        const x = cx + p.x, y = cy + p.y;
        const m = th.cube ? mark(layer, `${key}m`, th.big ? 'cubebig' : 'cube', th.big ? CUBE_BIG_MARK : CUBE_MARK, 'cube')
          : pic ? mark(layer, `${key}m`, `p|${th.mk}`, `<circle r="8.5" class="pb"/><image href="${MARK(th.mk)}" x="-8" y="-8" width="16" height="16"/>`)
            : mark(layer, `${key}m`, `c|${color}`, `<circle r="5.5" fill="${color}" class="mk"/>`);
        put(m, x, y);
        const r = th.cube ? (th.big ? CUBE_BIG_R : CUBE_R) : 7;
        boxes.push([x - r, y - r, x + r, y + r]);
      }
    });
  }
  if (me && rot != null && Array.isArray(view.pets) && view.pets.length && (o || !dungeonHidden())) {
    const keys = new Set();
    view.pets.forEach((pt, i) => {
      if (!Number.isInteger(pt.pet) || !Number.isFinite(pt.dx) || !Number.isFinite(pt.dy)) return;
      const dx = o ? pt.dx : pt.dx - (view.carry?.dx || 0), dy = o ? pt.dy : pt.dy - (view.carry?.dy || 0);
      const p = DMRing.place(dx, dy, rot, k, hw - PAD, hh - PAD, off);
      if (p.edge) return;
      if (pt.live && Math.hypot(p.x - (point?.ox || 0), p.y - (point?.oy || 0)) > PET_VIEW_M * k) return;
      const x = cx + p.x, y = cy + p.y, r = pt.live ? PET_LIVE_R : PET_R;
      let key = typeof pt.k === 'string' && pt.k ? `p${pt.k}` : `p${pt.live ? 'l' : 's'}${pt.pet}#${i}`;
      if (keys.has(key)) key += `#${i}`;
      keys.add(key);
      const m = mark(pt.live ? L.live : L.spot, key, `${pt.pet}|${pt.live ? 1 : 0}`, `<image href="${petSrc(pt.pet)}" x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" clip-path="url(#petClip)"/>${pt.live ? `<circle r="${r + 0.5}" class="petring"/>` : ''}`, `pet${pt.live ? ' live' : ''}`);
      put(m, x, y);
      boxes.push([x - r - 2, y - r - 2, x + r + 2, y + r + 2]);
    });
  }
  for (const [key, m] of marks) if (m.used !== drawN) { m.el.remove(); marks.delete(key); }
  if (eyes) noteDrawn(boxes.concat(drawnArrows));
  drawnArrows.length = 0;
  if (o && shown && !glideRaf && (point ? point.moving : landGoing(performance.now()))) glideOn();
}

const SEEN_MS = 120000;
const seen = [];
let eyes = null;
let stretchTop = Date.now();
let outbox = [];
const zooms = [];
const backs = [];
const TALLY0 = () => ({ looks: 0, matched: 0, blank: 0, lost: 0, moved: 0, found: 0, ja: 0, jb: 0, jc: 0, jd: 0, jm: 0, zoomed: 0, v: 0, jl: [], gg: 0, gb: 0, gon: 0, goff: 0, gt: 0, gl: [] });
let tally = TALLY0();
const JUMP_PX = 3;
function jumped(kind, px) {
  if (!(px >= JUMP_PX)) return;
  tally[`j${kind}`]++;
  tally.jm = Math.max(tally.jm, Math.round(px));
}
let lastQ = null, lastMs = null;
const drawnArrows = [];
let drawn = [];
const MIN_SEEN = 0.6;
const line = { tracker: null, ox: 0, oy: 0, x: 0, y: 0 };
let kept = null;
let shown = true;
const MAX_PX_S = 400;
const sinceOf = () => (Number.isFinite(view.tp) ? view.tp + 3000 : -Infinity);
const TRAVEL_MPS = 40;
const TP_EARLY_MS = 200, TP_LATE_MS = 2000;
let tpDone = null;
let frameHH = 110;
const travelPxMs = () => (1.5 * TRAVEL_MPS * (frameHH / Math.max(1, view.rangeM || 60))) / 1000;
function teleported(tp) {
  tpDone = tp;
  tally.jd++;
  if (kept) kept.tracker.teleport(tp, travelPxMs() / kept.ux);
  let i = seen.length;
  while (i > 0 && seen[i - 1][0] >= tp - TP_EARLY_MS) i--;
  let jump = -1, most = 0, gap = -1;
  for (let j = Math.max(1, i); j < seen.length; j++) {
    const a = seen[j - 1], b = seen[j], d = Math.hypot(b[1] - a[1], b[2] - a[2]);
    if (gap < 0 && b[0] > tp && b[0] - a[0] >= DMTrack.TP_GAP_MS && d > 0.5 && (Number.isFinite(b[4]) ? b[4] : a[0]) < tp + DMTrack.TP_SETTLE_MS) gap = j;
    if (b[0] <= tp + TP_LATE_MS && d > Math.max(6, travelPxMs() * (b[0] - a[0])) && d > most) { jump = j; most = d; }
  }
  if (jump < 0) jump = gap;
  if (jump < 0) return;
  const dx = seen[jump][1] - seen[jump - 1][1], dy = seen[jump][2] - seen[jump - 1][2];
  for (let j = jump; j < seen.length; j++) { seen[j][1] -= dx; seen[j][2] -= dy; }
  line.x -= dx;
  line.y -= dy;
  line.ox -= dx;
  line.oy -= dy;
  if (fixLand && fixLand.wall >= seen[jump - 1][0]) fixLand = null;
  fixGuess = null;
}
function zoomed(s, lx, ly, t) {
  const to = (p, i) => { p[i] = lx + s * (p[i] - lx); p[i + 1] = ly + s * (p[i + 1] - ly); };
  for (const e of seen) to(e, 1);
  if (fixLand) { const p = [fixLand.x, fixLand.y]; to(p, 0); fixLand.x = p[0]; fixLand.y = p[1]; }
  if (glide) to(glide, 0);
  fixGuess = null;
  if (moveIn) { moveIn.x *= s; moveIn.y *= s; }
  sh = null;
  zooms.push([Math.round(t), s, lx, ly]);
  tally.zoomed = (tally.zoomed || 0) + 1;
}
function shownAgain(tr) {
  tr.vx = 0;
  tr.vy = 0;
}

function noteDrawn(boxes) {
  const now = Date.now();
  const lastD = drawn[drawn.length - 1];
  if (lastD && now - lastD.t < 50 && now >= lastD.t) { for (const b of boxes) lastD.boxes.push(b); return; }
  drawn.push({ t: now, boxes });
  let i = 0;
  while (i < drawn.length - 1 && drawn[i + 1].t < now - 1000) i++;
  if (i) drawn = drawn.slice(i);
}
function oursMask(my, t) {
  const c = my.crop, m = my.ours;
  m.fill(0);
  let any = false;
  for (let j = 0; j < drawn.length; j++) {
    const d = drawn[j];
    if (d.t > t + 80) break;
    if (d.t < t - 400 && j + 1 < drawn.length && drawn[j + 1].t < t - 400) continue;
    for (const b of d.boxes) {
      const x0 = Math.max(0, Math.floor((b[0] - c.ox) / c.ux) - 1), x1 = Math.min(c.W - 1, Math.ceil((b[2] - c.ox) / c.ux) + 1);
      const y0 = Math.max(0, Math.floor((b[1] - c.oy) / c.uy) - 1), y1 = Math.min(c.H - 1, Math.ceil((b[3] - c.oy) / c.uy) + 1);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m[y * c.W + x] = 1;
      any = true;
    }
  }
  return any ? m : null;
}
function landAt(wall) {
  if (!seen.length) return null;
  const last = seen[seen.length - 1];
  if (wall > last[0]) {
    const m = motion();
    const a = DMRing.aheadOf(wall - last[0], carry(m).h);
    return [last[1] + m.vx * a, last[2] + m.vy * a];
  }
  if (wall >= last[0]) return [last[1], last[2]];
  let lo = 0, hi = seen.length - 1, i = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (seen[m][0] <= wall) { i = m; lo = m + 1; } else hi = m - 1; }
  if (i < 0) return [seen[0][1], seen[0][2]];
  const a = seen[i], b = seen[i + 1];
  const u = (wall - a[0]) / Math.max(1, b[0] - a[0]);
  return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}
let guardPlaces = [];
let guardFrom = -Infinity;
let guardOk = false;
let guardChecks = { lk: null, m: new Map() };
let guardKeep = -Infinity;
let guardAnchor = null;
let guardBoundAt = null;
let guardLand = new Map();
let guardTrip = null;
let guardMemo = null;
const GUARD_PLACES = 600;
const GUARD_PLACES_MOST = 2000;
const GUARD_FRESH_MS = 500;
const GUARD_SEEN_MS = 1500;
const GUARD_LIVE_M = 3, GUARD_LIVE_MPS = 30;
function guardPrune() {
  if (guardChecks.m.size <= guardPlaces.length * 2) return;
  const ids = new Set(guardPlaces.map((p) => String(p.at ?? p.wall)));
  for (const id of guardChecks.m.keys()) { const [a, b] = id.split('|'); if (!ids.has(a) || !ids.has(b)) guardChecks.m.delete(id); }
}
function doorFresh() {
  fixLand = null;
  fixGuess = null;
  seen.splice(0);
  outbox = [];
  backs.length = 0;
  zooms.length = 0;
  glide = null;
  sh = null;
  moveIn = null;
  kept = null;
  if (eyes) eyes.crop = null;
  guardLost();
}
function guardLost() {
  guardPlaces = [];
  guardChecks = { lk: null, m: new Map() };
  guardKeep = -Infinity;
  guardAnchor = null;
  guardBoundAt = null;
  guardLand = new Map();
  guardTrip = null;
  guardMemo = null;
  guardFrom = Date.now();
  guardSet(false);
}
function guardSet(ok) {
  if (ok === guardOk) return;
  tally[ok ? 'gon' : 'goff']++;
  guardOk = ok;
  glide = null;
  sh = null;
}
function sameFix(a, b) {
  return Number.isFinite(a.at) && Number.isFinite(b.at) ? a.at === b.at : Math.abs(a.wall - b.wall) <= 50;
}
function seenAround(wall, beforeOnly = false) {
  let before = false, after = false;
  for (let i = seen.length - 1; i >= 0 && seen[i][0] >= wall - GUARD_FRESH_MS; i--) {
    const t = seen[i][0];
    if (t < guardFrom) break;
    if (t <= wall + GUARD_FRESH_MS && t >= wall) after = true;
    if (t <= wall) before = true;
  }
  return beforeOnly ? before : before && after;
}
function seenLately() {
  if (!seen.length) return false;
  const last = seen[seen.length - 1], a = arrived.get(last);
  const wallAge = Date.now() - last[0];
  if (a != null) return performance.now() - a <= GUARD_SEEN_MS && (wallAge <= GUARD_SEEN_MS || wallAge < -GUARD_FRESH_MS);
  return wallAge >= -GUARD_FRESH_MS && wallAge <= GUARD_SEEN_MS;
}
function placeSeen(p) {
  if (guardLand.has(p) || seenAround(p.wall)) return 'done';
  const newest = seen.length ? seen[seen.length - 1][0] : -Infinity;
  return newest > p.wall + GUARD_FRESH_MS || (newest > p.wall && !seenAround(p.wall, true)) ? 'gap' : 'wait';
}
function placeLand(p) {
  let l = guardLand.get(p);
  if (!l && seenAround(p.wall)) { l = landAt(p.wall); guardLand.set(p, l); }
  return l || null;
}
function guardKey() {
  const P = guardPlaces;
  return `${seen.length}|${seen.length ? seen[seen.length - 1][0] : 0}|${P.length}|${P.length ? P[0].wall : 0}|${P.length ? P[P.length - 1].wall : 0}|${guardFrom}|${view.rot}|${view.rangeM}|${view.flip}|${guardTrip ? guardTrip.wall : 0}`;
}
function guardEval() {
  if (!view.dungeon || view.rot == null) { guardSet(false); return false; }
  const P = guardPlaces;
  const key = guardKey();
  if (!guardMemo || guardMemo.key !== key) {
    const k = DMRing.scale(view.rangeM, size().hh);
    const lk = `${view.rot}|${view.rangeM}|${view.flip}|${k}`;
    if (guardChecks.lk !== lk) guardChecks = { lk, m: new Map() };
    for (const p of P) placeLand(p);
    const check = (pa, pb) => {
      const id = `${pa.at ?? pa.wall}|${pb.at ?? pb.wall}`;
      const kept = guardChecks.m.get(id);
      if (kept) return kept;
      const sa = placeSeen(pa), sb = placeSeen(pb);
      if (sa !== 'done' || sb !== 'done') return { state: sa === 'gap' || sb === 'gap' ? 'gap' : 'wait' };
      const c = DMRing.guardCheck(placeLand(pa), placeLand(pb), pa, pb, view.rot, k, view.flip, (pb.wall - pa.wall) / 1000);
      const e = { state: 'done', c };
      guardChecks.m.set(id, e);
      if (c) {
        tally[c.agree ? 'gg' : 'gb']++;
        const r1 = (v) => Math.round(v * 10) / 10;
        if (!c.agree && tally.gl.length < 6) tally.gl.push([r1(c.err), r1(c.move), r1((pb.wall - pa.wall) / 1000)]);
      }
      return e;
    };
    const list = [], starts = [], spans = [];
    let from = 0, waitAt = -1;
    for (let i = 1; i < P.length; i++) {
      const e = check(P[i - 1], P[i]);
      if (e.state === 'wait') { list.push(e); waitAt = i; break; }
      if (e.state !== 'done' || !e.c || !e.c.agree) { list.push(e); from = i; continue; }
      if (Math.hypot(P[i].x - P[from].x, P[i].y - P[from].y) >= DMRing.GUARD_DECIDE_M) {
        list.push(from === i - 1 ? e : check(P[from], P[i]));
        starts.push(from);
        spans.push([from, i]);
        from = i;
      } else list.push({ state: 'done', c: { ...e.c, move: 0 } });
    }
    guardKeep = P.length ? P[starts.length >= 2 ? starts[starts.length - 2] : starts.length ? starts[0] : from].wall : -Infinity;
    guardAnchor = P[from] || null;
    const run = DMRing.guardRun(list);
    const t = guardTrip ? P.findIndex((p) => sameFix(p, guardTrip)) : -1;
    run.afterTrip = t >= 0 && waitAt >= 0 && waitAt <= t + 1;
    const inner = new Set();
    for (const [a, b] of spans) for (let x = a + 1; x < b; x++) inner.add(P[x]);
    if (inner.size) {
      guardPlaces = P.filter((p) => !inner.has(p));
      for (const p of inner) guardLand.delete(p);
    }
    guardMemo = { key: guardKey(), run };
  }
  const r = guardMemo.run, newest = guardPlaces[guardPlaces.length - 1];
  const ok = r.ok && !!newest && !!view.fix && sameFix(newest, view.fix) && seenLately() && !r.afterTrip && !(r.wait && !seenAround(newest.wall, true));
  guardSet(ok);
  return ok;
}
let doorJudged = null;
function afterDoor() {
  const f = view.fix;
  if (!f || !Number.isFinite(f.wall)) return false;
  if (!doorJudged || doorJudged.edge !== view.edge || !sameFix(doorJudged.fix, f)) doorJudged = { edge: view.edge, fix: f, ok: f.wall > view.edge };
  return doorJudged.ok;
}
const followNow = () => view.follow !== false && (view.dungeon ? guardEval() && !(guardTrip && view.fix && sameFix(guardTrip, view.fix)) : !Number.isFinite(view.edge) || afterDoor());

let fixLand = null;
function landMoved(asShown = false) {
  if (!followNow() || !view.fix || !Number.isFinite(view.fix.wall) || !seen.length) return null;
  if (view.dungeon && !guardBound()) return null;
  return landSince(asShown);
}
function guardBound() {
  if (!view.dungeon || !view.fix || !Number.isFinite(view.fix.wall) || !seen.length) return true;
  if (guardTrip && sameFix(guardTrip, view.fix)) return false;
  const last = seen[seen.length - 1];
  const gp = guardPlaces.length && sameFix(guardPlaces[guardPlaces.length - 1], view.fix) ? guardPlaces[guardPlaces.length - 1] : null;
  const w0 = gp ? gp.wall : view.fix.wall;
  if (last[0] <= w0) return true;
  const at = (gp && placeLand(gp)) || (w0 >= seen[0][0] ? landAt(w0) : null), k = DMRing.scale(view.rangeM, size().hh);
  if (!(k > 0)) return true;
  if (!at) return false;
  const done = guardBoundAt && sameFix(guardBoundAt.fix, view.fix) ? guardBoundAt.wall : w0;
  let over = false;
  for (let i = seen.length - 1; i >= 0 && seen[i][0] > done && !over; i--) {
    const p = seen[i];
    if (p[0] <= w0) break;
    over = Math.hypot(p[1] - at[0], p[2] - at[1]) / k > GUARD_LIVE_M + GUARD_LIVE_MPS * (p[0] - w0) / 1000;
  }
  guardBoundAt = { fix: view.fix, wall: last[0] };
  if (!over) return true;
  guardTrip = view.fix;
  tally.gt++;
  glide = null;
  sh = null;
  return false;
}
function landSince(asShown) {
  const last = seen[seen.length - 1];
  let g = asShown ? landShown() : [last[1], last[2]];
  const mi = asShown ? moveInAt(performance.now()) : null;
  if (mi) g = [g[0] + mi.x, g[1] + mi.y];
  const gp = view.dungeon && guardPlaces.length && sameFix(guardPlaces[guardPlaces.length - 1], view.fix) ? guardPlaces[guardPlaces.length - 1] : null;
  const w = gp ? gp.wall : view.fix.wall;
  if (fixLand && (gp ? fixLand.place === gp : Math.abs(fixLand.wall - w) <= 50)) return { x: g[0] - fixLand.x, y: g[1] - fixLand.y };
  if (gp && w < seen[0][0]) {
    const pl = guardLand.get(gp);
    if (pl) return { x: g[0] - pl[0], y: g[1] - pl[1] };
  }
  const at = landAt(w);
  fixLand = w < last[0] ? { wall: w, x: at[0], y: at[1], place: gp } : null;
  if (fixLand && fixGuess && fixGuess.wall === w) {
    const dx = at[0] - fixGuess.x, dy = at[1] - fixGuess.y;
    if (Math.hypot(dx, dy) >= 0.05 && Math.hypot(dx, dy) < placeSnap()) {
      const now = performance.now(), left = moveInAt(now) || { x: 0, y: 0 };
      moveIn = { x: left.x + dx, y: left.y + dy, t: now };
      if (asShown) g = [g[0] + dx, g[1] + dy];
    }
  }
  fixGuess = fixLand ? null : { wall: w, x: at[0], y: at[1] };
  return { x: g[0] - at[0], y: g[1] - at[1] };
}
let fixGuess = null;
const AHEAD_OF = 0.17, LAG_OF = 0.35;
const AHEAD_SLOW = 1.25, FAST_MS = 55, SLOW_MS = 70;
function carry(m) {
  const u = Math.min(1, Math.max(0, (m.real - FAST_MS) / (SLOW_MS - FAST_MS)));
  return { h: (AHEAD_OF + (AHEAD_SLOW - AHEAD_OF) * u) * m.gap, lag: LAG_OF * m.gap };
}
const BLEND_MS = 60;
const arrived = new WeakMap();
const PLACE_MS = 150, PLACE_SNAP_PX = 30;
function placeSnap() {
  return view.dungeon ? Math.min(8, 3 * DMRing.scale(view.rangeM, size().hh)) : PLACE_SNAP_PX;
}
let moveIn = null;
function moveInAt(now) {
  if (!moveIn) return null;
  const u = DMRing.leftOf((now - moveIn.t) / PLACE_MS);
  if (u <= 0) { moveIn = null; return null; }
  return { x: moveIn.x * u, y: moveIn.y * u };
}
let mot = null;
function motion() {
  const n = seen.length, last = seen[n - 1];
  const key = `${n}|${last[0]}|${last[1]}|${last[2]}|${last[3]}`;
  if (mot && mot.key === key) return mot;
  let i = n - 1;
  while (i > 0 && n - i < 12 && seen[i - 1][3] === last[3] && last[0] - seen[i - 1][0] <= 1500) i--;
  mot = { key, ...DMRing.landSpeed(seen.slice(i)) };
  return mot;
}
const SNAP_PX = 40;
let glide = null;
let glideRaf = 0;
let drawnTs = -1e9;
let sh = null;
function shownAt(s, now) {
  const a = DMRing.aheadOf(now - s.at - s.lag, s.h);
  return [s.x + s.vx * a, s.y + s.vy * a];
}
function landShown() {
  const now = performance.now();
  const n = seen.length, last = seen[n - 1];
  const m = motion();
  if (!sh || sh.key !== m.key) {
    let late = Infinity;
    for (let j = n - 1; j >= 0 && j >= n - 8; j--) { const a = arrived.get(seen[j]); if (a != null) late = Math.min(late, a - seen[j][0]); }
    const c = carry(m);
    const s = { key: m.key, ref: last, rx: last[1], ry: last[2], at: Number.isFinite(late) ? last[0] + late : now, x: last[1], y: last[2], vx: m.vx, vy: m.vy, h: c.h, lag: c.lag, cx: 0, cy: 0, ct: now, bt: BLEND_MS };
    const went = sh && seen[n - 2] === sh.ref && sh.ref[1] === sh.rx && sh.ref[2] === sh.ry ? shownWith(sh, now) : glide;
    const p = shownAt(s, now);
    if (went) {
      const d = Math.hypot(went[0] - p[0], went[1] - p[1]);
      if (d >= (view.dungeon ? 8 : SNAP_PX)) jumped('b', d);
      else if (d >= 0.05) { s.cx = went[0] - p[0]; s.cy = went[1] - p[1]; }
    }
    sh = s;
  }
  glide = shownWith(sh, now);
  return glide;
}
function shownWith(s, now) {
  const p = shownAt(s, now), u = DMRing.leftOf((now - s.ct) / s.bt);
  return [p[0] + s.cx * u, p[1] + s.cy * u];
}
function landGoing(now) {
  if (moveInAt(now)) return true;
  if (!sh) return false;
  if ((sh.cx || sh.cy) && now - sh.ct < sh.bt) return true;
  return (sh.vx !== 0 || sh.vy !== 0) && now - sh.at - sh.lag < 1.5 * sh.h;
}
function glideStep(ts) {
  glideRaf = 0;
  if ((!seen.length && !view.chart) || !shown) return;
  if (ts - drawnTs < 12) { glideRaf = requestAnimationFrame(glideStep); return; }
  drawnTs = ts;
  draw();
}
function glideOn() {
  if (shown && !glideRaf) glideRaf = requestAnimationFrame(glideStep);
}
let finder = null;
let waitUntil = 0;
let uncertain = null;
function stopFinder() {
  finder?.worker?.terminate();
  finder = null;
  delete tally.p;
}
function forgetChartFrames() {
  line.tracker = null;
  drawn = [];
  if (eyes) Object.assign(eyes, { tracker: null, buf: null, grey: null, g: null, tmp: null, ours: null, canvas: null, ctx: null });
}
function placeStats() {
  return tally.p ||= { map: view.chart.map, visit: view.chart.visit, frames: 0, searches: 0, accepted: 0, shown: 0, hidden: 0 };
}
function dropPlace() {
  if (!finder) return;
  finder.anchor = finder.hold = finder.challenge = finder.rejected = null;
  if (finder.pending) { finder.pending.cancelled = true; finder.pending.latest = null; }
  finder.next = 0;
}
function agreesHere(p) {
  const f = view.fix;
  if (!f || !Number.isFinite(f.wall) || view.tp > f.wall + 50 || (finder.rejected && sameFix(f, finder.rejected))) return true;
  return DMRing.dungeonAgrees(Math.hypot(p.x - f.x, p.y - f.y), p.at - f.wall);
}
function predict(a, at) {
  const dt = Math.max(0, Math.min(a.holdMs ?? 125, at - a.at));
  return { x: a.x + a.vx * dt, y: a.y + a.vy * dt, k: a.k, ox: a.ox, oy: a.oy, rot: a.rot, flip: a.flip };
}
function dungeonPoint(asShown = false) {
  const d = finder, a = d?.anchor || d?.hold;
  if (!a || !shown || !eyes || (!asShown && !agreesHere(a))) return null;
  const now = Date.now(), t = now - d.lag;
  if (t - d.frame > 350 || t - a.at > (d.anchor ? 500 : 350)) return null;
  const p = predict(a, asShown ? now : d.frame);
  if (asShown) p.moving = a.holdMs == null && (a.vx || a.vy) && now - a.at < 125;
  return p;
}
function filterPoint(a, p) {
  const dt = p.at - a.at;
  if (dt <= 0 || dt > 350 || a.rot !== p.rot || a.flip !== p.flip || Math.abs(p.k / a.k - 1) > .06) return;
  const before = predict(a, p.at);
  const dx = p.x - before.x, dy = p.y - before.y, error = Math.hypot(dx, dy);
  if (error > 5) return;
  const speed = Math.hypot(a.vx, a.vy);
  const fast = speed > .02 || (error > 2.9 && p.q > .8) || (dt <= 45 && error > 1.4 && p.e > .5);
  const weight = fast ? .55 : error < .4 ? .08 : Math.min(.28, .52 / (error * a.k));
  p.x = before.x + weight * dx;
  p.y = before.y + weight * dy;
  p.k = a.k + .12 * (p.k - a.k);
  p.ox = a.ox + .12 * (p.ox - a.ox);
  p.oy = a.oy + .12 * (p.oy - a.oy);
  const gain = (fast ? .5 : dt > 80 ? .2 : .09) / dt;
  p.vx = a.vx + dx * gain;
  p.vy = a.vy + dy * gain;
  const v = Math.hypot(p.vx, p.vy);
  if (v < .001) p.vx = p.vy = 0;
  if (v > .048) { p.vx *= .048 / v; p.vy *= .048 / v; }
  return fast || error > .8;
}
function dungeonHidden() {
  const f = view.fix, last = seen[seen.length - 1];
  if (!view.dungeon || !f || view.follow === false) return false;
  if (view.chart && !finder?.failed && Date.now() < waitUntil) return true;
  if (!eyes) return false;
  if (view.tp > f.wall + 50 || (uncertain && sameFix(f, uncertain))) return true;
  if (!seenLately()) return false;
  if (last[0] - f.wall <= 1000) return false;
  let i = seen.length - 1;
  while (i > 0 && seen[i][0] > f.wall && seen[i - 1][3] === last[3]) i--;
  const at = landAt(Math.max(f.wall, seen[i][0])), k = DMRing.scale(view.rangeM, size().hh);
  if (Math.hypot(last[1] - at[0], last[2] - at[1]) > 5 * k) {
    uncertain = f;
    return true;
  }
  return false;
}
function dungeonReport() {
  const p = dungeonPoint(), last = seen[seen.length - 1];
  const scope = { map: view.chart.map, visit: view.chart.visit };
  if (p) return { ...scope, at: finder.frame, x: p.x * 100, y: p.y * 100, rejected: finder.rejected?.at };
  if (!last || followNow() || !dungeonHidden()) return null;
  return { ...scope, at: last[0], hidden: true };
}
function located(d, hit) {
  const job = d.pending;
  d.pending = null;
  if (!job) return;
  placeStats().searches++;
  if (job.cancelled || Date.now() - job.at > 350) return;
  updatePlace(d, job, hit);
  if (job.latest) searchPlace(d, ...job.latest);
}
function updatePlace(d, job, hit) {
  const a = d.anchor, challenge = d.challenge;
  d.challenge = null;
  if (!hit) {
    if (a && a.holdMs == null) a.holdMs = Math.min(125, Date.now() - a.at);
    else if (a) { d.hold = a; d.anchor = null; }
    if (job.local && !d.anchor) d.blind = true;
    if (a || (d.hold && job.at - d.hold.at < 350)) d.next = 0;
    return;
  }
  const p = { ...hit, at: job.at, vx: 0, vy: 0 };
  if (!agreesHere(p)) {
    const strong = p.q >= .72 && p.e >= .4 && p.lead >= .12;
    if (!strong || !challenge || !sameFix(challenge.fix, view.fix) || p.at - challenge.at > 400 ||
        Math.hypot(challenge.x - p.x, challenge.y - p.y) > 3 + .055 * (p.at - challenge.at)) {
      uncertain = view.fix;
      d.next = 0;
      if (strong) d.challenge = { ...p, fix: view.fix };
      return;
    }
    d.rejected = view.fix;
  }
  const prior = a || d.hold;
  const moving = prior && filterPoint(prior, p);
  const f = view.fix;
  if (f) uncertain = (d.rejected && sameFix(d.rejected, f)) || (p.at - f.wall > 1000 && Math.hypot(p.x - f.x, p.y - f.y) > 5) ? f : null;
  placeStats().accepted++;
  d.anchor = p;
  waitUntil = 0;
  d.hold = null;
  d.next = job.at + (!prior || moving ? 30 : 65);
  if (shown) glideOn();
}
async function loadChart(d, chart) {
  d.fail = () => {
    if (finder !== d || d.failed) return;
    d.failed = true;
    d.worker?.terminate();
    d.worker = null;
    d.ready = false;
    d.pending = null;
    dropPlace();
    api.invoke('ring-moved', { n: eyes.cfg.n, unavailable: { map: chart.map, visit: chart.visit } }).catch(() => {});
  };
  let bitmap;
  try {
    if (!/^dungeons\/[a-z0-9-]+$/.test(chart.pic)) return d.fail();
    const image = new Image();
    image.src = MARK(chart.pic);
    await image.decode();
    if (finder !== d) return;
    bitmap = await createImageBitmap(image);
    if (finder !== d) { bitmap.close(); return; }
    d.worker = new Worker('ring-find.js');
    d.worker.onerror = d.worker.onmessageerror = d.fail;
    d.worker.onmessage = ({ data }) => {
      if (finder !== d || d.failed) return;
      if (data.ready) d.ready = true;
      else {
        if (!d.pending?.cancelled) d.cost = Math.min(50, d.cost + data.ms);
        located(d, data.hit);
      }
    };
    d.worker.postMessage({ bitmap, img: chart.img }, [bitmap]);
  } catch { bitmap?.close(); d.fail(); }
}
function dungeonFrame(my, g, mask, r, t) {
  if (!finder) {
    finder = { next: 0, full: -Infinity, cost: 0 };
    loadChart(finder, view.chart);
  }
  const d = finder;
  if (!d.ready) return;
  const at = Math.round(t);
  d.cost = Math.max(-15, d.cost - .05 * Math.max(0, at - (d.frame ?? at)));
  d.frame = at;
  d.lag = Math.max(0, Math.min(200, Date.now() - at));
  if (r.why === 'blank') {
    if (d.pending) d.pending.latest = null;
    if (d.anchor && at - d.anchor.at > 200) dropPlace();
    return;
  }
  if (d.pending) { if (!d.pending.cancelled) d.pending.latest = [my, g, mask]; return; }
  searchPlace(d, my, g, mask);
}
function searchPlace(d, my, g, mask) {
  const at = d.frame;
  if (at < d.next || (Number.isFinite(view.tp) && at < view.tp + 300)) return;
  const a = d.anchor || d.hold || d.challenge;
  const age = a ? at - a.at : Infinity;
  const due = at - d.full >= 12000;
  const near = !due && !d.blind && age <= 500 && (at - d.full < 8000 || d.cost > 0) ? predict(a, at) : null;
  if (!due && (near ? d.cost > 30 && age < 100 : d.cost > 0)) return;
  if (near) near.radius = Math.min(10, Math.max(5, 2 + age * .055));
  d.pending = { at, local: !!near };
  d.next = at + (near ? 65 : 280);
  if (!near) { d.full = at; d.blind = false; }
  try {
    d.worker.postMessage({ g, mask, cone: my.tracker.cone, crop: my.crop, hh: my.cfg.frame.height / 2, rot: view.rot ?? 0, flip: view.flip, near });
  } catch { d.fail(); }
}
function setCrop(my, vw, vh) {
  dropPlace();
  const area = my.cfg.way === 'window' ? DMTrack.windowArea(my.cfg.display, my.cfg.win, vw, vh) : my.cfg.display;
  const c = DMTrack.cropOf(area, my.cfg.frame, vw, vh, MIN_SEEN);
  if (!c) return false;
  my.crop = c;
  const key = JSON.stringify([my.cfg.way || 'screen', area, my.cfg.frame, vw, vh]);
  if (kept && kept.key === key) {
    my.tracker = kept.tracker;
    my.base = kept.base;
    my.tracker.reset();
  } else {
    my.tracker = new DMTrack.Tracker(c.W, c.H, c.mid);
    my.base = stretchTop;
    kept = { key, tracker: my.tracker, base: my.base, ux: Math.max(c.ux, c.uy) };
    guardLost();
  }
  frameHH = Math.max(10, my.cfg.frame.height / 2 - 3);
  my.tracker.maxSpeed = MAX_PX_S / 1000 / kept.ux;
  my.tracker.since = sinceOf();
  if (tpDone != null) my.tracker.teleport(tpDone, travelPxMs() / kept.ux);
  my.g = new Float32Array(c.W * c.H);
  my.tmp = new Float32Array(c.W * c.sh);
  my.ours = new Uint8Array(c.W * c.H);
  my.canvas = null;
  return true;
}
function matched(my, g, t, t0) {
  if (Number.isFinite(view.edge) && t <= view.edge) return;
  const c = my.crop;
  const v0 = my.tracker.views;
  const mask = oursMask(my, t);
  const r = my.tracker.push(g, t, mask);
  const stretch = my.base + r.seg;
  stretchTop = Math.max(stretchTop, stretch);
  tally.looks++;
  if (my.tracker.views > v0) tally.v++;
  lastMs = lastMs == null ? performance.now() - t0 : 0.9 * lastMs + 0.1 * (performance.now() - t0);
  if (r.ok) {
    const tx = r.x * c.ux, ty = r.y * c.uy;
    if (line.tracker !== my.tracker) { line.tracker = my.tracker; line.ox = line.x - tx; line.oy = line.y - ty; }
    if (r.bridged) {
      tally.found++;
      const at = seen.findLastIndex((s) => s[0] <= r.from);
      if (seen.findLastIndex((s) => s[0] <= r.from + 1) + 1 < seen.length) guardLost();
      if (at >= 0) {
        seen.splice(at + 1);
        if (fixLand && fixLand.wall > r.from) fixLand = null;
        fixGuess = null;
      }
      outbox = outbox.filter((e) => e[0] <= r.from);
      backs.push(Math.round(r.from));
    }
    line.x = tx + line.ox;
    line.y = ty + line.oy;
    if (r.zoom) zoomed(r.zoom, line.x, line.y, t);
    const s = [Math.round(t), line.x, line.y, stretch, Number.isFinite(r.keyT) ? r.keyT : null];
    const prev = seen[seen.length - 1];
    if (prev && s[0] <= prev[0]) s[0] = prev[0] + 1;
    if (prev && prev[3] === s[3]) tally.moved += Math.hypot(s[1] - prev[1], s[2] - prev[2]);
    if (prev && prev[3] !== s[3] && !r.bridged) guardLost();
    if (prev && Math.round(t) < prev[0] - 250) { guardLost(); guardFrom = s[0]; }
    seen.push(s);
    arrived.set(s, performance.now());
    if (view.dungeon && guardPlaces.length) guardEval();
    if (view.dungeon) guardBound();
    outbox.push(s);
    tally.matched++;
    lastQ = r.q;
    let i = 0;
    while (i < seen.length && seen[i][0] < s[0] - SEEN_MS) i++;
    if (i) seen.splice(0, i);
  } else if (r.why === 'blank') tally.blank++;
  else if (r.why === 'lost') {
    tally.lost++;
    guardLost();
  }
  if (view.chart && my.alive && shown) {
    dungeonFrame(my, g, mask, r, t);
    const p = placeStats();
    p.frames++;
    if (view.origin && dungeonPoint(true)) p.shown++;
    else if (!view.me || view.rot == null || (!followNow() && dungeonHidden())) p.hidden++;
  }
  if ((view.rot != null || view.chart) && (view.things.length || (Array.isArray(view.pets) && view.pets.length))) glideOn();
}
async function lookFrame(my, vf) {
  const vr = vf.visibleRect || { x: 0, y: 0, width: vf.codedWidth, height: vf.codedHeight };
  if (!my.crop || my.crop.vw !== vr.width || my.crop.vh !== vr.height) {
    if (!setCrop(my, vr.width, vr.height)) { failed(my, offPicture(my, vr.width, vr.height)); return; }
    cropTold(my, 'read');
  }
  const c = my.crop;
  const t0 = performance.now();
  const ts = vf.timestamp / 1000;
  if (my.ts0 == null || Math.abs(my.wall0 + (ts - my.ts0) - Date.now()) > 300) { my.ts0 = ts; my.wall0 = Date.now(); }
  const t = my.wall0 + (ts - my.ts0);
  const rect = { x: vr.x + c.sx, y: vr.y + c.sy, width: c.sw, height: c.sh };
  const size = vf.allocationSize({ rect });
  if (!my.buf || my.buf.length < size) my.buf = new Uint8Array(size);
  const chart = view.chart;
  const layout = await vf.copyTo(my.buf, { rect });
  if ((chart || view.chart) && (!my.alive || !shown || my.crop !== c)) return;
  const fmt = String(vf.format || '');
  let g;
  if (/^(I4|NV12)/.test(fmt)) g = DMTrack.shrinkGray(my.buf, layout[0].offset, layout[0].stride, c.sw, c.sh, c.W, c.H, my.g, my.tmp);
  else if (/^(RGB|BGR)/.test(fmt)) {
    const n = c.sw * c.sh;
    if (!my.grey || my.grey.length < n) my.grey = new Float32Array(n);
    const { offset, stride } = layout[0];
    const bgr = fmt.startsWith('B');
    for (let y = 0; y < c.sh; y++) {
      for (let x = 0, i = offset + y * stride; x < c.sw; x++, i += 4) {
        const r = my.buf[bgr ? i + 2 : i], gg = my.buf[i + 1], b = my.buf[bgr ? i : i + 2];
        my.grey[y * c.sw + x] = 0.299 * r + 0.587 * gg + 0.114 * b;
      }
    }
    g = DMTrack.shrinkGray(my.grey, 0, c.sw, c.sw, c.sh, c.W, c.H, my.g, my.tmp);
  } else throw new Error(`pictures of a kind it can't read (${fmt || 'none'})`);
  matched(my, g, t, t0);
  pictured(my, g);
}
function lookVideo(my, meta) {
  const v = my.video;
  if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return;
  if (!my.crop || my.crop.vw !== v.videoWidth || my.crop.vh !== v.videoHeight) {
    if (!setCrop(my, v.videoWidth, v.videoHeight)) { failed(my, offPicture(my, v.videoWidth, v.videoHeight)); return; }
    cropTold(my, 'drawn');
  }
  const c = my.crop;
  if (!my.canvas) {
    my.canvas = document.createElement('canvas');
    my.canvas.width = c.W;
    my.canvas.height = c.H;
    my.ctx = my.canvas.getContext('2d', { willReadFrequently: true });
    my.ctx.imageSmoothingEnabled = true;
    my.ctx.imageSmoothingQuality = 'medium';
  }
  const t0 = performance.now();
  const ct = meta && Number.isFinite(meta.captureTime) && meta.captureTime > 0 && t0 - meta.captureTime < 1000 ? meta.captureTime : t0;
  const t = Date.now() - Math.max(0, t0 - ct);
  my.ctx.drawImage(v, c.sx, c.sy, c.sw, c.sh, 0, 0, c.W, c.H);
  const g = DMTrack.grayOf(my.ctx.getImageData(0, 0, c.W, c.H).data, c.W * c.H, my.g);
  matched(my, g, t, t0);
  pictured(my, g);
}
function lookGray(my, d) {
  if (!my.crop || my.crop.vw !== d.w || my.crop.vh !== d.h) {
    if (!setCrop(my, d.w, d.h)) { failed(my, offPicture(my, d.w, d.h)); return; }
    cropTold(my, 'helper');
  }
  const c = my.crop;
  const t0 = performance.now();
  const g = DMTrack.shrinkGray(d.g, c.sy * d.w + c.sx, d.w, c.sw, c.sh, c.W, c.H, my.g, my.tmp);
  matched(my, g, d.t, t0);
  pictured(my, g);
}
const FLAT = 3;
const PEEK_MS = 1000;
let peek = false;
let peekAt = 0;
function offPicture(my, vw, vh) {
  const c = my.cfg;
  const a = c.way === 'window' ? DMTrack.windowArea(c.display, c.win, vw, vh) : c.display;
  const box = (r) => (r ? `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}×${Math.round(r.height)}` : '?');
  return `the frame is mostly off its picture (${vw}×${vh} of ${box(a)}; the frame at ${box(c.frame)})`;
}
function cropTold(my, how) {
  const c = my.crop;
  my.pic = { vw: c.vw, vh: c.vh, sx: c.sx, sy: c.sy, sw: c.sw, sh: c.sh, how };
}
function pictured(my, g) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < g.length; i += 3) { const v = g[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  my.flatRun = hi - lo <= FLAT ? (my.flatRun || 0) + 1 : 0;
  const at = performance.now();
  if (!my.flatRun) {
    my.flatSince = null;
    if (!my.varied) { my.varied = true; api.invoke('ring-moved', { n: my.cfg.n, st: { varied: true } }).catch(() => {}); }
  } else if (my.flatRun === 1 || my.flatSince == null || at - my.flatLast > 2000) my.flatSince = at;
  my.flatLast = at;
  if (!peek) return;
  const now = Date.now();
  if (now - peekAt < PEEK_MS) return;
  peekAt = now;
  const c = my.crop;
  const out = new Uint8ClampedArray(c.W * c.H);
  out.set(g.subarray(0, out.length));
  api.invoke('ring-peek-pic', { n: my.cfg.n, w: c.W, h: c.H, g: out }).catch(() => {});
}
function still() {
  const last = seen[seen.length - 1];
  if (!last || Date.now() - last[0] > 500) return false;
  for (let i = seen.length - 1; i >= 0 && seen[i][0] >= last[0] - 2000; i--) {
    if (seen[i][3] !== last[3] || Math.hypot(seen[i][1] - last[1], seen[i][2] - last[2]) > 0.5) return false;
    if (seen[i][0] <= last[0] - 1900) return true;
  }
  return false;
}
function slipped(my, e) {
  if (++my.slips >= 8) failed(my, `its pictures can't be looked at (${e?.name || 'Error'}: ${String(e?.message || e).slice(0, 120)})`);
}
async function readFrames(my) {
  while (my.alive) {
    let got;
    try {
      got = await my.reader.read();
    } catch (e) {
      if (my.alive) failed(my, `the screen capture stopped (${e?.name || 'Error'}: ${String(e?.message || e).slice(0, 120)})`);
      return;
    }
    const vf = got.value;
    if (got.done || !vf) return;
    try {
      if (!my.alive) continue;
      my.n++;
      if (shown && (my.n % 3 === 0 || !still())) { await lookFrame(my, vf); my.slips = 0; }
    } catch (e) {
      slipped(my, e);
    } finally {
      vf.close();
    }
  }
}
function videoFrames(my) {
  const each = (meta) => {
    my.n++;
    if (!shown || (my.n % 3 !== 0 && still())) return;
    try { lookVideo(my, meta); my.slips = 0; } catch (e) { slipped(my, e); }
  };
  const next = () => {
    if (!my.alive || my.timer) return;
    my.video.requestVideoFrameCallback((now, meta) => {
      my.frames = true;
      next();
      each(meta);
    });
  };
  if (typeof my.video.requestVideoFrameCallback === 'function') next();
  setTimeout(() => { if (my.alive && !my.frames) my.timer = setInterval(() => each(null), 33); }, 1500);
}
async function watch(cfg) {
  if (eyes && eyes.alive && JSON.stringify(eyes.cfg) === JSON.stringify(cfg)) return;
  unwatch();
  if (!cfg || typeof cfg.id !== 'string' || !cfg.display || !cfg.frame || typeof DMTrack === 'undefined') return;
  const my = { cfg, alive: true, n: 0, slips: 0 };
  eyes = my;
  if (view.chart) waitUntil = Date.now() + 350;
  if (cfg.way === 'helper') { my.how = 'helper'; return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: cfg.id, maxFrameRate: 30 } } });
    if (!my.alive) { for (const tr of stream.getTracks()) tr.stop(); return; }
    my.stream = stream;
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error('no picture in it');
    track.addEventListener('ended', () => { if (my.alive) failed(my, 'the screen capture ended'); });
    try { if (typeof MediaStreamTrackProcessor === 'function') my.reader = new MediaStreamTrackProcessor({ track }).readable.getReader(); } catch { my.reader = null; }
    if (my.reader) { my.how = 'read'; readFrames(my); return; }
    const video = document.createElement('video');
    video.className = 'eye';
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    document.body.appendChild(video);
    my.video = video;
    await video.play();
    if (!my.alive) return;
    my.how = 'video';
    videoFrames(my);
  } catch (e) {
    if (my.alive) failed(my, `the screen capture didn't start (${e?.name || 'Error'}: ${String(e?.message || e).slice(0, 120)})`);
  }
}
function unwatch() {
  stopFinder();
  const my = eyes;
  if (my && view.chart) { doorFresh(); forgetChartFrames(); }
  eyes = null;
  if (!my) return;
  my.alive = false;
  clearInterval(my.timer);
  try { my.reader?.cancel(); } catch {  }
  if (my.stream) for (const tr of my.stream.getTracks()) tr.stop();
  if (my.video) { my.video.srcObject = null; my.video.remove(); }
  guardLost();
  const g = { gg: tally.gg, gb: tally.gb, gon: tally.gon, goff: tally.goff, gt: tally.gt, gl: tally.gl };
  tally = { ...TALLY0(), ...g };
  draw();
}
function failed(my, why) {
  if (eyes !== my) return;
  unwatch();
  api.invoke('ring-moved', { n: my.cfg.n, st: { err: why } }).catch(() => {});
}
let toldAt = 0;
setInterval(() => {
  if (!eyes || !eyes.alive) return;
  const now = performance.now();
  if (!tally.p && !outbox.length && !zooms.length && !backs.length && now - toldAt < 2000) return;
  toldAt = now;
  const c = eyes.crop;
  const st = { ...tally, still: eyes.tracker ? eyes.tracker.still : 0, q: lastQ, ms: lastMs, size: c ? `${c.W}×${c.H} of ${Math.round(c.sw)}×${Math.round(c.sh)}, ${eyes.how === 'read' || eyes.how === 'helper' ? eyes.how : eyes.timer ? 'drawn on a timer' : 'drawn'}` : '' };
  if (eyes.pic) { st.pic = eyes.pic; eyes.pic = null; }
  st.flat = eyes.flatRun || 0;
  st.flatMs = eyes.flatRun && eyes.flatSince != null ? eyes.flatLast - eyes.flatSince : 0;
  tally = TALLY0();
  api.invoke('ring-moved', { n: eyes.cfg.n, ...(view.chart ? { loc: dungeonReport() } : {}), s: outbox.splice(0), ...(zooms.length ? { z: zooms.splice(0) } : {}), ...(backs.length ? { b: backs.splice(0) } : {}), st }).catch(() => {});
}, 50);

window.addEventListener('resize', draw);

async function init() {
  listen();
  draw();
  await window.DMI18n?.ready;
  window.DMI18n?.apply();
}
function listen() {
  api.on('ring-radar', (v) => {
    if (!v || typeof v !== 'object') return;
    const lined = view.rot === v.rot && view.rangeM === v.rangeM && !!view.flip === !!v.flip;
    if (!lined && view.rot != null && v.rot != null) tally.jc++;
    const newFix = Number.isFinite(view.fix?.wall) && Number.isFinite(v.fix?.wall) && (v.dungeon && view.dungeon ? !sameFix(v.fix, view.fix) : v.fix.wall !== view.fix.wall);
    const before = shown && lined && !finder?.anchor && followNow() && v.follow !== false && newFix ? probe() : null;
    const old = view;
    view = v;
    if (old.chart?.map !== v.chart?.map || old.chart?.visit !== v.chart?.visit || old.edge !== v.edge) {
      stopFinder();
      waitUntil = v.chart ? Date.now() + 350 : 0;
      uncertain = null;
      if (old.chart) forgetChartFrames();
      if (old.dungeon && v.dungeon) doorFresh();
    } else if (finder?.anchor && !agreesHere(finder.anchor)) {
      if (dungeonPoint(true)) uncertain = v.fix;
      finder.next = 0;
    }
    guardSee(old, lined);
    if (!!old.dungeon !== !!view.dungeon) doorFresh();
    if (before && before.size && followNow()) anchorMoved(before, old);
    if (kept) kept.tracker.since = sinceOf();
    if (Number.isFinite(view.tp) && (tpDone == null || Math.abs(view.tp - tpDone) > 50)) {
      dropPlace();
      teleported(view.tp);
      if (view.chart && kept) {
        kept.tracker.reset();
        kept.tracker.anchors.length = 0;
      }
    }
    if (shown) draw();
  });
  api.on('ring-track', (cfg) => { if (cfg && typeof cfg === 'object') watch(cfg); else unwatch(); });
  api.on('ring-gray', (d) => {
    const my = eyes;
    if (!my || !my.alive || my.cfg.way !== 'helper' || !d || d.n !== my.cfg.n || !(d.g?.length >= d.w * d.h)) return;
    my.n++;
    if (!shown || (my.n % 3 !== 0 && still())) return;
    try { lookGray(my, d); my.slips = 0; } catch (e) { slipped(my, e); }
  });
  api.on('ring-peek', (on) => { peek = on === true; peekAt = 0; });
  api.on('ring-shown', (v) => {
    const was = shown;
    shown = v !== false;
    if (shown && !was && kept) shownAgain(kept.tracker);
    if (shown && !was && view.chart) waitUntil = Date.now() + 350;
    if (!shown && view.chart) {
      dropPlace();
      doorFresh();
      forgetChartFrames();
    }
    if (!shown && glideRaf) { cancelAnimationFrame(glideRaf); glideRaf = 0; glide = null; }
  });
  api.on('ring-shown', (v) => { if (v !== false) draw(); });
}
init();
