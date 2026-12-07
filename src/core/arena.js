'use strict';

const CELL = 150;
const RADIUS = 30;
const STOOD = 3500;
const MIN_CELLS = 25;

let builtIn = null;
function builtInFloors() {
  if (builtIn) return builtIn;
  builtIn = new Map();
  try {
    const d = require('../../data/arenas.json');
    for (const [id, s] of Object.entries(d?.dungeons || {})) {
      if (typeof s !== 'string') continue;
      const m = new Map();
      for (const part of s.split(' ')) {
        const [i, j, n] = part.split(',').map(Number);
        if (Number.isInteger(i) && Number.isInteger(j) && n > 0) m.set(`${i},${j}`, n);
      }
      builtIn.set(id, m);
    }
  } catch {  }
  return builtIn;
}

function arenaOf(cells, center, cell = CELL, stood = []) {
  if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.y)) return null;
  const ci = Math.floor(center.x / cell), cj = Math.floor(center.y / cell);
  const room = cells ? denseRoom(cells, ci, cj) : null;
  const corners = [];
  if (room) for (const k of room) { const [i, j] = k.split(',').map(Number); corners.push([i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]); }
  const near = (Array.isArray(stood) ? stood : []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map(([x, y]) => [x, y, Math.hypot(x - center.x, y - center.y)]).filter((p) => p[2] <= STOOD).sort((a, b) => a[2] - b[2]);
  const kept = near.slice(0, near.length - Math.floor(near.length * 0.03));
  if (!room && kept.length < 20) return null;
  for (const [x, y] of kept) corners.push([x / cell, y / cell]);
  let pts = hull(corners);
  if (pts.length < 3) return null;
  let area = 0;
  for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
  if (Math.abs(area) / 2 < MIN_CELLS) return null;
  pts = pts.map(([i, j]) => [i * cell, j * cell]);
  for (let n = 0; n < 3; n++) {
    const next = [];
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k], b = pts[(k + 1) % pts.length];
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    pts = next;
  }
  return pts.flatMap(([x, y]) => [Math.round(x), Math.round(y)]);
}

function denseRoom(cells, ci, cj) {
  const at = (i, j) => cells.get(`${i},${j}`) || 0;
  const blur = new Map();
  for (let i = ci - RADIUS; i <= ci + RADIUS; i++) {
    for (let j = cj - RADIUS; j <= cj + RADIUS; j++) {
      if ((i - ci) ** 2 + (j - cj) ** 2 > RADIUS * RADIUS) continue;
      let s = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) s += at(i + a, j + b);
      if (s > 0) blur.set(`${i},${j}`, s);
    }
  }
  if (blur.size < MIN_CELLS) return null;
  const vals = [...blur.values()].sort((a, b) => a - b);
  const most = vals[Math.floor((vals.length - 1) * 0.9)];
  const min = Math.max(2, most * 0.12);
  const on = new Set();
  for (const [k, s] of blur) if (s >= min) on.add(k);
  let start = on.has(`${ci},${cj}`) ? `${ci},${cj}` : null;
  if (!start) {
    let best = Infinity;
    for (const k of on) { const [i, j] = k.split(',').map(Number); const d = (i - ci) ** 2 + (j - cj) ** 2; if (d < best && d <= 36) { best = d; start = k; } }
  }
  if (!start) return null;
  const room = new Set([start]);
  const todo = [start];
  while (todo.length) {
    const [i, j] = todo.pop().split(',').map(Number);
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = `${i + a},${j + b}`;
      if (on.has(k) && !room.has(k)) { room.add(k); todo.push(k); }
    }
  }
  if (room.size < MIN_CELLS) return null;
  const trimmed = opened(room, 2);
  if (trimmed.size >= MIN_CELLS) {
    room.clear();
    let from = trimmed.has(start) ? start : null;
    if (!from) {
      let best = Infinity;
      for (const k of trimmed) { const [i, j] = k.split(',').map(Number); const d = (i - ci) ** 2 + (j - cj) ** 2; if (d < best) { best = d; from = k; } }
    }
    const todo2 = [from];
    room.add(from);
    while (todo2.length) {
      const [i, j] = todo2.pop().split(',').map(Number);
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = `${i + a},${j + b}`;
        if (trimmed.has(k) && !room.has(k)) { room.add(k); todo2.push(k); }
      }
    }
    if (room.size < MIN_CELLS) return null;
  }
  return room;
}

function hull(points) {
  const p = [...new Map(points.map((q) => [`${q[0]},${q[1]}`, q])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let k = p.length - 1; k >= 0; k--) { const q = p[k]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

function opened(set, n) {
  const around = (k) => { const [i, j] = k.split(',').map(Number); return [`${i + 1},${j}`, `${i - 1},${j}`, `${i},${j + 1}`, `${i},${j - 1}`]; };
  let s = set;
  for (let k = 0; k < n; k++) { const was = s; s = new Set([...was].filter((c) => around(c).every((x) => was.has(x)))); }
  for (let k = 0; k < n; k++) { const grown = new Set(s); for (const c of s) for (const x of around(c)) grown.add(x); s = grown; }
  return s;
}

module.exports = { arenaOf, builtInFloors };
