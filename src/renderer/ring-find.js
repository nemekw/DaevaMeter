'use strict';

const node = typeof module === 'object' && module.exports;
if (!node) importScripts('ring-track.js');
const { boxBlur, grayOf, Tracker } = node ? require('./ring-track') : self.DMTrack;

function blur(g, w, h, r) {
  return boxBlur(g, w, h, r, new Float32Array(g.length), new Float32Array(g.length));
}

function center(g, { W, H, mid }) {
  const side = Math.min(W, H), dirs = [];
  for (let i = 0; i < 40; i++) dirs.push([Math.cos(i * Math.PI / 20), Math.sin(i * Math.PI / 20)]);
  let best = { x: mid.x, y: mid.y, r: .18 * side, q: 0 };
  const scan = (o, d, dr, step) => {
    for (let r = o.r - dr; r <= o.r + dr; r += step) {
      const pairs = [];
      for (const [c, s] of dirs) for (const a of [r - 1.5, r + 1.5]) pairs.push(Math.round(a * c) + W * Math.round(a * s));
      for (let y = Math.round(o.y) - d; y <= o.y + d; y += step) {
        if (y < r + 2 || y >= H - r - 2) continue;
        for (let x = Math.round(o.x) - d; x <= o.x + d; x += step) {
          if (x < r + 2 || x >= W - r - 2) continue;
          const at = y * W + x;
          let q = 0;
          for (let j = 0; j < pairs.length; j += 2) q += Math.min(60, Math.max(-30, g[at + pairs[j]] - g[at + pairs[j + 1]]));
          if (q > best.q) best = { x, y, r, q };
        }
      }
    }
  };
  scan(best, Math.round(.14 * side), Math.round(.08 * side), 2);
  scan(best, 2, 2, 1);
  if (best.q < 800) return null;
  return Math.hypot(best.x - mid.x, best.y - mid.y) > 1.5 ? best : mid;
}

function samples(f, map) {
  const { g, mask, crop: { W, H, mid, ux, uy }, rot, flip } = f;
  let cone = f.cone;
  const pos = f.mid || (cone ? mid : center(g, f.crop));
  if (!pos) return null;
  if (!cone && !f.mid && pos !== mid) cone = new Tracker(W, H, pos)._view(g);
  const n = W * H, side = Math.min(W, H), ok = new Uint8Array(n), hist = new Uint32Array(256), lit = new Uint32Array(256);
  const cx = pos.x, cy = pos.y;
  const radius = pos === mid ? Math.max(.17 * side, Math.min(.23 * side, cone?.disc || 0)) : pos.r;
  let count = 0, light = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x, dx = x - cx, dy = y - cy;
      if (mask?.[i] || x < W * .045 || x > W * .95 || y < H * .11 || y > H * .94 ||
          (y < H * .22 && x > W * .85) || (y > H * .85 && x > W * .68) ||
          dx * dx + dy * dy < (radius + 2) ** 2 || Math.abs(x - cx) * ux > 1.9 * f.hh || Math.abs(y - cy) * uy > 1.2 * f.hh) continue;
      if (cone) {
        const angle = (Math.atan2(dy, dx) * 180 / Math.PI - cone.a + 720) % 360;
        const width = (cone.b - cone.a + 360) % 360;
        if (angle < 7 || angle > 353 || Math.abs(angle - width) < 7) continue;
        if (angle < width) {
          if (cone.lift > 26) continue;
          ok[i] = 2;
          lit[Math.round(g[i])]++;
          light++;
          continue;
        }
      }
      ok[i] = 1;
      hist[Math.round(g[i])]++;
      count++;
    }
  }
  if (count < .2 * n) return null;
  const level = (p, h = hist, n = count) => {
    let k = n * p;
    for (let i = 0; i < 256; i++) if ((k -= h[i]) <= 0) return i;
    return 255;
  };
  const lo = level(.1), span = level(.9) - lo;
  if (span < 7) return null;
  const lift = light ? Math.max(0, level(.1, lit, light) - lo) : 0;
  const clean = new Float32Array(n), top = lo + 1.5 * span;
  for (let i = 0; i < n; i++) clean[i] = Math.min(g[i] - (ok[i] === 2 ? lift : 0), top);
  const smooth = blur(clean, W, H, 1), base = blur(clean, W, H, 6);
  const c = Math.cos(rot), s = Math.sin(rot), xs = [], ys = [], values = [], edges = [];
  for (let y = 2; y < H - 2; y++) {
    for (let x = 2; x < W - 2; x++) {
      const i = y * W + x;
      if (!ok[i] || clean[i] >= top || smooth[i] > lo + 1.25 * span ||
          clean[i - 2] >= top || clean[i + 2] >= top || clean[i - 2 * W] >= top || clean[i + 2 * W] >= top) continue;
      const a = (x - cx) * ux, b = (y - cy) * uy;
      xs.push((a * c + b * s) * map.sx);
      ys.push((b * c - a * s) * map.sy * (flip ? -1 : 1));
      values.push(smooth[i]);
      edges.push(Math.min(.36 * span, Math.max(-.36 * span, smooth[i] - base[i])));
    }
  }
  if (values.length < .16 * n) return null;
  const pick = (size, data) => {
    size = Math.min(size, data.length);
    const x = new Float32Array(size), y = new Float32Array(size), v = new Float32Array(size);
    let sum = 0, sq = 0;
    for (let i = 0; i < size; i++) {
      const j = Math.floor((i + .5) * data.length / size);
      x[i] = xs[j]; y[i] = ys[j]; v[i] = data[j];
      sum += v[i]; sq += v[i] * v[i];
    }
    const norm = Math.sqrt(Math.max(.01, sq - sum * sum / size));
    for (let i = 0; i < size; i++) v[i] = (v[i] - sum / size) / norm;
    return { x, y, v, offsets: new Int32Array(size) };
  };
  return { ox: (cx - mid.x) * ux, oy: (cy - mid.y) * uy, coarse: pick(112, values), mid: pick(437, values), fine: pick(1853, values), edge: pick(1853, edges) };
}

function project(p, width, k) {
  const { x, y, offsets } = p;
  const scale = 1 / k;
  for (let i = 0; i < x.length; i++) offsets[i] = Math.round(x[i] * scale) + width * Math.round(y[i] * scale);
}

function score(g, at, p, min = 20) {
  const { offsets, v } = p;
  let sum = 0, sq = 0, dot = 0;
  for (let i = 0; i < v.length; i++) {
    const a = g[at + offsets[i]];
    sum += a;
    sq += a * a;
    dot += a * v[i];
  }
  const variance = sq - sum * sum / v.length;
  return variance > min * v.length ? dot / Math.sqrt(variance) : -1;
}

function distinct(list, max, radius) {
  list.sort((a, b) => (b.rank ?? b.q) - (a.rank ?? a.q));
  const out = [];
  for (const p of list) {
    if (out.some((b) => Math.abs(p.x - b.x) < radius && Math.abs(p.y - b.y) < radius && Math.abs(p.k / b.k - 1) < .16)) continue;
    out.push(p);
    if (out.length === max) break;
  }
  return out;
}

class Finder {
  constructor(g, w, h, img) {
    const [x0, y0, x1, y1] = img;
    this.x0 = x0;
    this.y0 = y0;
    this.sx = w / (x1 - x0);
    this.sy = h / (y1 - y0);
    const m = (this.sx + this.sy) / 2;
    const pad = this.pad = Math.ceil(375 * Math.max(this.sx, this.sy));
    const width = this.width = w + 2 * pad;
    const src = new Float32Array(w * h);
    for (let i = 0; i < src.length; i++) src[i] = Math.min(g[i], 77);
    const padded = (a) => {
      const b = new Uint8ClampedArray(width * (h + 2 * pad)).fill(16);
      for (let y = 0; y < h; y++) b.set(a.subarray(y * w, (y + 1) * w), (y + pad) * width + pad);
      return b;
    };
    this.fine = padded(blur(src, w, h, Math.max(1, Math.round(m))));
    this.coarse = padded(blur(src, w, h, Math.round(m * 4)));
    const base = blur(src, w, h, Math.round(m * 7));
    this.edge = new Int8Array(this.fine.length);
    for (let y = 0; y < h; y++) {
      let i = (y + pad) * width + pad;
      for (let x = 0; x < w; x++, i++) this.edge[i] = this.fine[i] - Math.round(base[y * w + x]);
    }
    const dx = Math.max(1, Math.round(this.sx * 7)), dy = Math.max(1, Math.round(this.sy * 7));
    const centers = [];
    for (let y = dy; y < h - dy; y += dy) {
      for (let x = dx; x < w - dx; x += dx) {
        const i = y * w + x;
        if (Math.max(base[i], base[i + dx], base[i - dx], base[i + w * dy], base[i - w * dy]) >= 35) centers.push((y + pad) * width + x + pad);
      }
    }
    this.centers = Int32Array.from(centers);
  }

  scan(p, hh) {
    const { centers, width, coarse } = this;
    const hits = [];
    for (let range = 32; range <= 145; range *= 1.12) {
      const k = hh / range;
      project(p, width, k);
      let floor = .43;
      const top = [];
      for (let i = 0; i < centers.length; i++) {
        const at = centers[i], q = score(coarse, at, p);
        if (!(q > floor)) continue;
        top.push({ x: at % width, y: Math.floor(at / width), k, q });
        if (top.length > 48) {
          top.sort((a, b) => b.q - a.q);
          top.length = 24;
          floor = top[23].q;
        }
      }
      hits.push(...top);
    }
    return distinct(hits, 24, 14 * this.sx);
  }

  search(p, seed, r, step, zoom, g, rivals = null, min = 20) {
    const { width, sx, sy } = this;
    const x0 = Math.round(seed.x), y0 = Math.round(seed.y);
    const dx = Math.max(1, Math.round(step * sx)), dy = Math.max(1, Math.round(step * sy));
    let best = null;
    for (let z = zoom ? -1 : 0; z <= (zoom ? 1 : 0); z++) {
      const k = seed.k * (1 + z * zoom);
      project(p, width, k);
      for (let y = y0 - r * dy; y <= y0 + r * dy; y += dy) {
        for (let x = x0 - r * dx; x <= x0 + r * dx; x += dx) {
          const q = score(g, y * width + x, p, min);
          if (rivals && q > .55) rivals.push({ x, y, k, q });
          if (!best || q > best.q) best = { x, y, k, q };
        }
      }
    }
    return best;
  }

  verify(p, hit, local) {
    const { width, edge, fine } = this;
    const a = this.search(p.mid, hit, 2, 1, local ? 0 : .025, fine);
    const b = this.search(p.fine, a, 1, .5, .012, fine);
    let adjust = this.search(p.edge, b, 1, .6, local ? 0 : .014, edge, null, 2);
    b.retry = b.q >= .75 && adjust.q < .35;
    if (b.retry) adjust = this.search(p.edge, b, local ? 2 : 4, 1, local ? .018 : .035, edge, null, 2);
    if (adjust.q > 0) {
      project(p.fine, width, adjust.k);
      const q = score(fine, adjust.y * width + adjust.x, p.fine);
      if (q >= b.q - .018) Object.assign(b, { x: adjust.x, y: adjust.y, k: adjust.k, q });
    }
    const at = b.y * width + b.x;
    project(p.fine, width, b.k);
    const peak = (l, r) => {
      const d = 2 * b.q - l - r;
      return d > 0 ? Math.max(-.5, Math.min(.5, (r - l) / (2 * d))) : 0;
    };
    const axis = (d) => peak(score(fine, at - d, p.fine), score(fine, at + d, p.fine));
    b.x += axis(1);
    b.y += axis(width);
    project(p.edge, width, b.k);
    b.e = score(edge, at, p.edge, 2);
    let land = 0;
    for (const i of p.fine.offsets) if (fine[at + i] >= 40) land++;
    b.land = land / p.fine.offsets.length;
    b.rank = .55 * b.q + .45 * b.e;
    return b;
  }

  find(f, near = null) {
    if (near) {
      const { mid, ux, uy } = f.crop;
      const fixed = near.ox || near.oy ? { x: mid.x + near.ox / ux, y: mid.y + near.oy / uy, r: .19 * Math.min(f.crop.W, f.crop.H) } : mid;
      const local = { ...f, mid: fixed, rot: near.rot ?? f.rot, flip: near.flip ?? f.flip };
      const hit = this.match(local, near);
      return hit || (f.cone ? this.match({ ...local, cone: null }, near) : null);
    }
    if (f.rot || f.flip) {
      const upright = this.match({ ...f, rot: 0, flip: false }, null);
      if (upright) return upright;
    }
    return this.match(f, null);
  }

  match(f, near) {
    const p = samples(f, this);
    if (!p) return null;
    const { sx, sy, x0, y0, pad } = this;
    let hits;
    if (near) {
      const x = pad + (near.x - x0) * sx - .5, y = pad + (near.y - y0) * sy - .5;
      const rivals = [];
      this.search(p.mid, { x, y, k: near.k }, 5, 2, 0, this.fine, rivals);
      hits = distinct(rivals, 3, 8 * sx);
    } else {
      const seeds = this.scan(p.coarse, f.hh);
      hits = distinct(seeds.map((a) => this.search(p.mid, a, 3, 2, .05, this.fine)), 7, 9 * sx);
    }
    if (!hits.length) return null;
    const sorted = distinct(hits.map((hit) => this.verify(p, hit, near)), 7, 8 * sx);
    const best = sorted[0], second = sorted[1]?.rank || 0;
    const { k, q, e, rank, land } = best;
    if (!(land >= .07 && q >= .55 && e >= .35 && rank - second >= .08)) return null;
    const x = (best.x - pad + .5) / sx + x0, y = (best.y - pad + .5) / sy + y0;
    const correction = near ? Math.hypot(x - near.x, y - near.y) : Infinity;
    if (near && correction > (e < .4 ? 2.5 : near.radius || 5)) return null;
    if (rank < .575 && !(correction <= 2.5 && rank >= .5 && e >= .4)) return null;
    const hit = { x, y, k, q, e, lead: rank - second, ox: p.ox, oy: p.oy, rot: f.rot, flip: f.flip };
    const weak = q < .72 || (e < .4 && (best.retry || hit.lead < .12));
    if (!near && weak && !(f.cone && this.find({ ...f, cone: null }, { ...hit, radius: 2.5 }))) return null;
    return hit;
  }
}

if (node) module.exports = { Finder };
else {
  let map;
  self.onmessage = ({ data }) => {
    if (data.bitmap) {
      const { width: w, height: h } = data.bitmap;
      const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
      ctx.drawImage(data.bitmap, 0, 0);
      data.bitmap.close();
      map = new Finder(grayOf(ctx.getImageData(0, 0, w, h).data, w * h), w, h, data.img);
      self.postMessage({ ready: true });
    } else {
      const start = performance.now();
      const hit = map.find(data, data.near);
      self.postMessage({ hit, ms: performance.now() - start });
    }
  };
}
