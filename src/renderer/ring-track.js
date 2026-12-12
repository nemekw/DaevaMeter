'use strict';
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.DMTrack = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const AREA = 18000;
  const LO = 1, HI = 4;
  const CLIP = 2.5;
  const E_MIN = 1.2;
  const Q_MIN = 0.4;
  const SECOND = 0.88;
  const KF_SHIFT = 0.16;
  const KF_Q = 0.6;
  const LOST_MS = 1500;
  const LOST_N = 4;
  const R1 = 4, R1_MAX = 12;
  const STATIC_AT = 0.3;
  const STATIC_RATE = 0.15;
  const CHANGE_MS = 450;
  const CHANGE_MOST = 0.25;
  const CHANGE_STALE_MS = 3000;
  const CHANGE_RATE = 0.25;
  const MID = 0.1;
  const EDGE = 0.045;
  const ANCHORS = 6;
  const ANCHOR_MS = 120000;
  const BRIDGE_Q = 0.6;
  const BRIDGE_SECOND = 0.85;
  const JUMP_MIN = 3;
  const TP_SETTLE_MS = 700, TP_GAP_MS = 300, TP_STRICT_MS = 2000;
  const ZOOM_MIN = 1.12, ZOOM_MAX = 2.8;
  const ZOOM_STEP = 1.06;
  const ZOOM_Q = 0.55, ZOOM_GAIN = 0.15, ZOOM_SECOND = 0.85;
  const ZOOM_EVERY_MS = 250;
  const ZOOM_SEEN = false;
  const VIEW_RAYS = 180;
  const VIEW_R0 = 0.16, VIEW_R1 = 0.48;
  const VIEW_SIDE = 3;
  const VIEW_LINE = 3, VIEW_ALONG = 0.75;
  const VIEW_MIN = 5;
  const VIEW_DEG = [35, 150];
  const VIEW_EDGE = 2, VIEW_EDGE_OUT = 0.07;
  const VIEW_DISC = 0.32;

  function grow(l, s, cx, cy) {
    const { W, H } = l, z = new Float32Array(W * H), v = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const fy = cy + (y - cy) / s, iy = Math.floor(fy), ty = fy - iy;
      if (iy < 0 || iy + 1 >= H) continue;
      for (let x = 0; x < W; x++) {
        const fx = cx + (x - cx) / s, ix = Math.floor(fx), tx = fx - ix;
        if (ix < 0 || ix + 1 >= W) continue;
        const i = iy * W + ix;
        if (!(l.v[i] && l.v[i + 1] && l.v[i + W] && l.v[i + W + 1])) continue;
        const j = y * W + x;
        z[j] = l.z[i] * (1 - tx) * (1 - ty) + l.z[i + 1] * tx * (1 - ty) + l.z[i + W] * (1 - tx) * ty + l.z[i + W + 1] * tx * ty;
        v[j] = 1;
      }
    }
    return { z, v, W, H };
  }

  function workSize(w, h) {
    const s = Math.min(1, Math.sqrt(AREA / Math.max(1, w * h)));
    return { W: Math.max(24, Math.round(w * s)), H: Math.max(24, Math.round(h * s)) };
  }

  function grayOf(rgba, n, out = new Float32Array(n)) {
    for (let i = 0, j = 0; i < n; i++, j += 4) out[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    return out;
  }

  function boxBlur(src, W, H, r, out, tmp) {
    const k = 1 / (2 * r + 1);
    for (let y = 0; y < H; y++) {
      const o = y * W;
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += src[o + Math.min(W - 1, Math.max(0, i))];
      for (let x = 0; x < W; x++) {
        tmp[o + x] = acc * k;
        acc += src[o + Math.min(W - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += tmp[Math.min(H - 1, Math.max(0, i)) * W + x];
      for (let y = 0; y < H; y++) {
        out[y * W + x] = acc * k;
        acc += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
      }
    }
    return out;
  }

  function fixedMask(W, H, mid = null) {
    const m = new Uint8Array(W * H);
    const ex = Math.max(2, Math.round(EDGE * W)), ey = Math.max(2, Math.round(EDGE * H));
    const r = mid && Number.isFinite(mid.r) ? mid.r : (MID * Math.min(W, H)) / 2 + 1;
    const cx = mid && Number.isFinite(mid.x) ? mid.x : (W - 1) / 2, cy = mid && Number.isFinite(mid.y) ? mid.y : (H - 1) / 2;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < ex || x >= W - ex || y < ey || y >= H - ey || Math.hypot(x - cx, y - cy) <= r) m[y * W + x] = 1;
      }
    }
    return m;
  }

  function half(z, v, W, H) {
    const W1 = W >> 1, H1 = H >> 1, z1 = new Float32Array(W1 * H1), v1 = new Float32Array(W1 * H1);
    for (let y = 0; y < H1; y++) {
      for (let x = 0; x < W1; x++) {
        const i = 2 * y * W + 2 * x, j = y * W1 + x;
        const c = v[i] + v[i + 1] + v[i + W] + v[i + W + 1];
        if (c >= 2) { z1[j] = (z[i] + z[i + 1] + z[i + W] + z[i + W + 1]) / c; v1[j] = 1; }
      }
    }
    return { z: z1, v: v1, W: W1, H: H1 };
  }

  function ncc(a, b, W, H, sx, sy) {
    const x0 = Math.max(0, -sx), x1 = Math.min(W, W - sx), y0 = Math.max(0, -sy), y1 = Math.min(H, H - sy);
    let c = 0, aa = 0, bb = 0, n = 0;
    for (let y = y0; y < y1; y++) {
      let i = y * W + x0, j = (y + sy) * W + x0 + sx;
      for (let x = x0; x < x1; x++, i++, j++) {
        const p = a.z[i], q = b.z[j], pv = a.v[i], qv = b.v[j];
        c += p * q;
        aa += p * p * qv;
        bb += q * q * pv;
        n += pv * qv;
      }
    }
    return { r: aa > 0 && bb > 0 ? c / Math.sqrt(aa * bb) : -1, n };
  }

  const peak = (l, m, r) => {
    const d = l - 2 * m + r;
    return d < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * d))) : 0;
  };

  class Tracker {
    constructor(W, H, mid = null) {
      this.W = W;
      this.H = H;
      const n = W * H;
      this.fixed = fixedMask(W, H, mid);
      this.cx = mid && Number.isFinite(mid.x) ? mid.x : (W - 1) / 2;
      this.cy = mid && Number.isFinite(mid.y) ? mid.y : (H - 1) / 2;
      this.zoomTried = -Infinity;
      this.zs = 1;
      this.ze = 0;
      this.score = new Float32Array(n);
      this.t1 = new Float32Array(n);
      this.t2 = new Float32Array(n);
      this.tmp = new Float32Array(n);
      this.seg = 0;
      this.looks = 0;
      this.ref = null;
      this.anchors = [];
      this.since = -Infinity;
      this.maxSpeed = Infinity;
      this.tpAt = -Infinity;
      this.strictUntil = -Infinity;
      this.strictSpeed = Infinity;
      this.vAng = new Float32Array(n);
      this.vRad = new Float32Array(n);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x, dx = x - this.cx, dy = y - this.cy;
          this.vAng[i] = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
          this.vRad[i] = Math.hypot(dx, dy);
        }
      }
      this.views = 0;
      this.reset();
    }

    _view(g) {
      const { W, H } = this, n = W * H, side = Math.min(W, H), r0 = VIEW_R0 * side, r1 = VIEW_R1 * side;
      const at = (x, y) => {
        if (!(x >= 0 && y >= 0 && x < W - 1 && y < H - 1)) return NaN;
        const ix = Math.floor(x), iy = Math.floor(y), tx = x - ix, ty = y - iy, i = iy * W + ix;
        if (this.fixed[i]) return NaN;
        return g[i] * (1 - tx) * (1 - ty) + g[i + 1] * tx * (1 - ty) + g[i + W] * (1 - tx) * ty + g[i + W + 1] * tx * ty;
      };
      const R = VIEW_RAYS, ridge = new Float64Array(R), along = new Float64Array(R);
      for (let k = 0; k < R; k++) {
        const th = (2 * Math.PI * k) / R, c = Math.cos(th), s = Math.sin(th);
        let sum = 0, m = 0, hi = 0;
        for (let r = r0; r <= r1; r += 1) {
          const x = this.cx + r * c, y = this.cy + r * s;
          const on = at(x, y), p = at(x - VIEW_SIDE * s, y + VIEW_SIDE * c), q = at(x + VIEW_SIDE * s, y - VIEW_SIDE * c);
          if (!Number.isFinite(on) || !Number.isFinite(p) || !Number.isFinite(q)) continue;
          const d = on - (p + q) / 2;
          sum += d; m++;
          if (d >= VIEW_LINE) hi++;
        }
        ridge[k] = m >= 8 ? sum / m : 0;
        along[k] = m >= 8 ? hi / m : 0;
      }
      const line = (k) => along[k] >= VIEW_ALONG && ridge[k] >= VIEW_LINE;
      const apart = (i, j) => { const d = Math.abs(i - j) % R; return (Math.min(d, R - d) * 360) / R; };
      let k1 = -1, k2 = -1;
      for (let k = 0; k < R; k++) if (line(k) && (k1 < 0 || ridge[k] > ridge[k1])) k1 = k;
      if (k1 < 0) return null;
      for (let k = 0; k < R; k++) if (line(k) && apart(k, k1) >= 20 && (k2 < 0 || ridge[k] > ridge[k2])) k2 = k;
      if (k2 < 0) return null;
      const A = (k1 * 360) / R, Bd = (k2 * 360) / R, wAB = (Bd - A + 360) % 360;
      let s1 = 0, c1 = 0, s2 = 0, c2 = 0;
      for (let i = 0; i < n; i++) {
        const r = this.vRad[i];
        if (r < r0 || r > r1 || this.fixed[i]) continue;
        const u = (this.vAng[i] - A + 360) % 360;
        if (u > 4 && u < wAB - 4) { s1 += g[i]; c1++; } else if (u > wAB + 4 && u < 356) { s2 += g[i]; c2++; }
      }
      if (!c1 || !c2) return null;
      const [a, b, lift] = s1 / c1 >= s2 / c2 ? [A, Bd, s1 / c1 - s2 / c2] : [Bd, A, s2 / c2 - s1 / c1];
      const w = (b - a + 360) % 360;
      if (w < VIEW_DEG[0] || w > VIEW_DEG[1] || !(lift >= VIEW_MIN)) return null;
      const lit = (ang) => ((ang - a + 360) % 360) <= w + 8 || ((a - ang + 360) % 360) <= 8;
      const RD = Math.ceil(VIEW_DISC * side), rs = new Float64Array(RD + 2), rc = new Float64Array(RD + 2);
      for (let i = 0; i < n; i++) {
        const r = Math.round(this.vRad[i]);
        if (r > RD + 1 || this.fixed[i] || lit(this.vAng[i])) continue;
        rs[r] += g[i]; rc[r]++;
      }
      let disc = 0, drop = VIEW_MIN / 2;
      for (let r = 2; r + 2 <= RD + 1; r++) {
        if (!rc[r - 1] || !rc[r] || !rc[r + 1] || !rc[r + 2]) continue;
        const d = (rs[r - 1] / rc[r - 1] + rs[r] / rc[r]) / 2 - (rs[r + 1] / rc[r + 1] + rs[r + 2] / rc[r + 2]) / 2;
        if (d > drop) { drop = d; disc = r + 0.5; }
      }
      return { a, b, disc, lift };
    }

    _withView(g, ours) {
      const v = this._view(g);
      this.cone = v;
      if (!v) return ours;
      this.views++;
      const n = this.W * this.H, o = ours ? Uint8Array.from(ours) : new Uint8Array(n);
      const near = (ang, edge, r) => { const d = Math.abs(((ang - edge + 540) % 360) - 180); return d < 90 && r * Math.sin((d * Math.PI) / 180) <= VIEW_EDGE + VIEW_EDGE_OUT * r; };
      for (let i = 0; i < n; i++) {
        if (this.fixed[i]) continue;
        const r = this.vRad[i], ang = this.vAng[i];
        if ((v.disc && r <= v.disc + 2) || near(ang, v.a, r) || near(ang, v.b, r)) o[i] = 1;
      }
      return o;
    }

    teleport(tp, strictSpeed) {
      this.tpAt = tp;
      this.strictUntil = tp + TP_STRICT_MS;
      this.strictSpeed = strictSpeed;
    }

    reset() {
      if (this.key && this.lastT != null) {
        this.anchors.unshift({ b: this.key.b, ours: this.key.ours, e: this.key.e, g: this.key.g, x: this.key.x, y: this.key.y, t: this.lastT, kt: this.key.t, zs: this.zs, ze: this.ze });
        if (this.anchors.length > ANCHORS) this.anchors.length = ANCHORS;
      }
      this.key = null;
      this.seg++;
      this.miss = 0;
      this.vx = 0;
      this.vy = 0;
      this.lastT = null;
      this.x = this.x || 0;
      this.y = this.y || 0;
    }

    get still() {
      let n = 0;
      for (let i = 0; i < this.score.length; i++) if (this.score[i] > STATIC_AT && !this.fixed[i]) n++;
      return n;
    }

    _prep(g, ours, lo = LO, hi = HI) {
      const { W, H } = this, n = W * H;
      boxBlur(g, W, H, lo, this.t1, this.tmp);
      boxBlur(g, W, H, hi, this.t2, this.tmp);
      const b = new Float32Array(n);
      let s2 = 0, c = 0;
      for (let i = 0; i < n; i++) {
        const d = this.t1[i] - this.t2[i];
        b[i] = d;
        if (!this.fixed[i] && !(ours && ours[i])) { s2 += d * d; c++; }
      }
      const e = c ? s2 / c : 0;
      const lim = CLIP * Math.sqrt(e);
      for (let i = 0; i < n; i++) b[i] = b[i] > lim ? lim : b[i] < -lim ? -lim : b[i];
      return { b, ours: ours ? Uint8Array.from(ours) : null, e, g: lo === LO && hi === HI ? Float32Array.from(g) : null };
    }

    _level(p) {
      const n = this.W * this.H, z = new Float32Array(n), v = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        if (this.fixed[i] || (p.ours && p.ours[i]) || this.score[i] > STATIC_AT) continue;
        v[i] = 1;
        z[i] = p.b[i];
      }
      const l0 = { z, v, W: this.W, H: this.H };
      return { l0, l1: half(z, v, this.W, this.H) };
    }

    _match(k, f, px, py, wide = false) {
      const a1 = k.l1, b1 = f.l1, W1 = a1.W, H1 = a1.H;
      let looked = 0;
      for (let i = 0; i < a1.v.length; i++) looked += a1.v[i];
      const minN = Math.max(30, 0.3 * looked);
      const cx = Math.round(px / 2), cy = Math.round(py / 2);
      let R = wide ? R1_MAX : R1, grid, side, best;
      for (;;) {
        side = 2 * R + 1;
        grid = new Float32Array(side * side).fill(-2);
        best = null;
        for (let sy = cy - R; sy <= cy + R; sy++) {
          for (let sx = cx - R; sx <= cx + R; sx++) {
            if (Math.abs(sx) >= W1 - 4 || Math.abs(sy) >= H1 - 4) continue;
            const m = ncc(a1, b1, W1, H1, sx, sy);
            if (m.n < minN) continue;
            grid[(sy - cy + R) * side + (sx - cx + R)] = m.r;
            if (!best || m.r > best.r) best = { sx, sy, r: m.r };
          }
        }
        if (best && R < R1_MAX && (Math.abs(best.sx - cx) === R || Math.abs(best.sy - cy) === R)) { R = R1_MAX; continue; }
        break;
      }
      if (!best) return null;
      let second = -1;
      for (let j = 0; j < grid.length; j++) {
        const sx = (j % side) - R + cx, sy = Math.floor(j / side) - R + cy;
        if (Math.max(Math.abs(sx - best.sx), Math.abs(sy - best.sy)) >= 3 && grid[j] > second) second = grid[j];
      }
      const a0 = k.l0, b0 = f.l0, W = a0.W, H = a0.H;
      const at = new Map();
      const r0 = (sx, sy) => {
        const key = (sy + 512) * 1024 + (sx + 512);
        let r = at.get(key);
        if (r === undefined) { const m = ncc(a0, b0, W, H, sx, sy); r = m.n >= 2 * minN ? m.r : -1; at.set(key, r); }
        return r;
      };
      let bx = 2 * best.sx, by = 2 * best.sy, br = r0(bx, by);
      for (let step = 0; step < 6; step++) {
        let nx = bx, ny = by, nr = br;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const r = r0(bx + dx, by + dy);
            if (r > nr) { nr = r; nx = bx + dx; ny = by + dy; }
          }
        }
        if (nx === bx && ny === by) break;
        bx = nx; by = ny; br = nr;
      }
      const dx = peak(r0(bx - 1, by), br, r0(bx + 1, by));
      const dy = peak(r0(bx, by - 1), br, r0(bx, by + 1));
      return { sx: bx + dx, sy: by + dy, q: br, sure: second < SECOND * best.r || best.r - second >= 0.12, r1: best.r, second };
    }

    _wide(k, f) {
      const a2 = half(k.l1.z, k.l1.v, k.l1.W, k.l1.H), b2 = half(f.l1.z, f.l1.v, f.l1.W, f.l1.H), W2 = a2.W, H2 = a2.H;
      let looked = 0;
      for (let i = 0; i < a2.v.length; i++) looked += a2.v[i];
      const minN = Math.max(20, 0.35 * looked);
      const all = [];
      let best = null;
      for (let sy = 3 - H2; sy <= H2 - 3; sy++) {
        for (let sx = 3 - W2; sx <= W2 - 3; sx++) {
          const m = ncc(a2, b2, W2, H2, sx, sy);
          if (m.n < minN) continue;
          all.push(sx, sy, m.r);
          if (!best || m.r > best.r) best = { sx, sy, r: m.r };
        }
      }
      if (!best) return null;
      let second = -1;
      for (let j = 0; j < all.length; j += 3) if (Math.max(Math.abs(all[j] - best.sx), Math.abs(all[j + 1] - best.sy)) >= 2 && all[j + 2] > second) second = all[j + 2];
      if (!(second < BRIDGE_SECOND * best.r || best.r - second >= 0.15)) return null;
      const m = this._match(k, f, 4 * best.sx, 4 * best.sy);
      return m && m.q >= BRIDGE_Q && m.sure ? m : null;
    }

    _bridge(f, lf, t) {
      for (const a of this.anchors) {
        if (!(t - a.t <= ANCHOR_MS) || !(a.t >= this.since)) continue;
        const m = this._wide({ ...this._level(a), ours: a.ours }, lf);
        if (!m) continue;
        const x = a.x + m.sx, y = a.y + m.sy;
        if (Math.hypot(m.sx, m.sy) > JUMP_MIN && Math.hypot(m.sx, m.sy) / Math.max(1, t - a.t) > this.maxSpeed) continue;
        return { x, y, q: m.q, from: a.t, keyT: a.kt, zs: a.zs ?? 1, ze: a.ze ?? 0 };
      }
      return null;
    }

    _zoom(k, f, px, py, q1 = -1) {
      const W1 = this.W >> 1, H1 = this.H >> 1;
      const cx = (this.cx - 0.5) / 2, cy = (this.cy - 0.5) / 2;
      const bands = new Map();
      const band = (p, s) => {
        const lo = Math.max(LO, Math.round(LO * s)), hi = Math.max(lo + 2, Math.round(HI * s));
        const key = `${p === k ? 'k' : 'f'}${lo},${hi}`;
        let l = bands.get(key);
        if (!l) { l = this._level(this._prep(p.g, p.ours, lo, hi)).l1; bands.set(key, l); }
        return l;
      };
      let looked = 0;
      const b0 = band(f, 1);
      for (let i = 0; i < b0.v.length; i++) looked += b0.v[i];
      const at = (s) => {
        const a = band(k, s >= 1 ? 1 : 1 / s), b = band(f, s >= 1 ? s : 1);
        const g = grow(a, s, cx, cy);
        const minN = Math.max(30, 0.3 * looked * Math.min(1, s * s));
        const ex = Math.round((s * px) / 2), ey = Math.round((s * py) / 2);
        let best = { s, r: -1, sx: 0, sy: 0 };
        for (let sy = ey - 2; sy <= ey + 2; sy++) {
          for (let sx = ex - 2; sx <= ex + 2; sx++) {
            if (Math.abs(sx) >= W1 - 4 || Math.abs(sy) >= H1 - 4) continue;
            const m = ncc(g, b, W1, H1, sx, sy);
            if (m.n >= minN && m.r > best.r) best = { s, r: m.r, sx, sy };
          }
        }
        return best;
      };
      const tried = [];
      const lo = Math.ceil(Math.log(ZOOM_MIN) / Math.log(ZOOM_STEP)), hi = Math.floor(Math.log(ZOOM_MAX) / Math.log(ZOOM_STEP));
      for (let i = lo; i <= hi; i++) for (const sign of [1, -1]) tried.push(at(ZOOM_STEP ** (sign * i)));
      let best = tried.reduce((x, y) => (y.r > x.r ? y : x));
      if (!(best.r >= ZOOM_Q)) return null;
      const bySize = tried.slice().sort((x, y) => x.s - y.s);
      let second = -1;
      for (let i = 0; i < bySize.length; i++) {
        const x = bySize[i];
        const top = (i === 0 || bySize[i - 1].r <= x.r) && (i === bySize.length - 1 || bySize[i + 1].r <= x.r);
        if (top && Math.abs(Math.log(x.s / best.s)) >= Math.log(1.15) && x.r > second) second = x.r;
      }
      if (!(second < ZOOM_SECOND * best.r || best.r - second >= 0.15)) return null;
      if (q1 < -0.5) q1 = at(1).r;
      if (!(best.r >= q1 + ZOOM_GAIN)) return null;
      const h = Math.sqrt(ZOOM_STEP);
      const l = at(best.s / h), r = at(best.s * h);
      if (l.r > best.r) best = l;
      if (r.r > best.r) best = r;
      const ll = at(best.s / h), rr = at(best.s * h);
      const s = best.s * h ** peak(ll.r, best.r, rr.r);
      return { s, q: best.r, sx: 2 * best.sx, sy: 2 * best.sy };
    }

    _found(b0, f = null, t = 0) {
      if (!b0) {
        let z = null;
        if (ZOOM_SEEN && f && f.g) for (const a of this.anchors.slice(0, 3)) {
          if (!a.g || a.ze !== this.ze || a.t < this.since || t - a.t > ANCHOR_MS) continue;
          const dx = this.x - a.x, dy = this.y - a.y;
          if ((z = this._zoom(a, f, dx, dy)) || ((Math.abs(dx) >= 2 || Math.abs(dy) >= 2) && (z = this._zoom(a, f, 0, 0)))) break;
        }
        if (!z) return { b: null, zoom: null };
        this.zs *= z.s;
        this.ze++;
        return { b: null, zoom: z.s };
      }
      if (b0.ze === this.ze) return { b: b0, zoom: null };
      const r = b0.zs / this.zs;
      if (!(Math.abs(Math.log(r)) >= Math.log(ZOOM_MIN))) return { b: null, zoom: null };
      this.zs = b0.zs;
      this.ze++;
      return { b: null, zoom: r };
    }

    _learnChange(f, t) {
      const r = this.ref;
      if (!r || t < r.t) { this.ref = { b: f.b, ours: f.ours, t }; return; }
      if (t - r.t < CHANGE_MS) return;
      const n = this.W * this.H, tau = 0.6 * Math.sqrt(Math.max(f.e, 8.3e-7));
      const rel = new Float32Array(n).fill(-1);
      let looked = 0, changed = 0;
      for (let p = 0; p < n; p++) {
        if (this.fixed[p] || (f.ours && f.ours[p]) || (r.ours && r.ours[p])) continue;
        const a = f.b[p], b = r.b[p], sum = Math.abs(a) + Math.abs(b);
        if (sum < tau) continue;
        const c = Math.abs(a - b) / (sum + 0.1 * tau);
        rel[p] = c;
        looked++;
        if (c > 0.4) changed++;
      }
      if (looked && changed >= CHANGE_MOST * looked) {
        for (let p = 0; p < n; p++) {
          const c = rel[p];
          if (c < 0) continue;
          const d = c < 0.15 ? 1 : c > 0.4 ? -1 : 0;
          this.score[p] += CHANGE_RATE * (d - this.score[p]);
        }
        this.ref = { b: f.b, ours: f.ours, t };
      } else if (t - r.t > CHANGE_STALE_MS) this.ref = { b: f.b, ours: f.ours, t };
    }

    _learnStill(k, f, sx, sy) {
      const { W, H } = this;
      const ix = Math.round(sx), iy = Math.round(sy);
      const tau = 0.6 * Math.sqrt(Math.max(f.e, 7.9e-7));
      for (let y = 0; y < H; y++) {
        const qy = y - iy;
        if (qy < 0 || qy >= H) continue;
        for (let x = 0; x < W; x++) {
          const qx = x - ix;
          if (qx < 0 || qx >= W) continue;
          const p = y * W + x, q = qy * W + qx;
          if (this.fixed[p] || this.fixed[q] || (f.ours && f.ours[p]) || (k.ours && (k.ours[p] || k.ours[q]))) continue;
          const v = f.b[p], still = k.b[p], moved = k.b[q];
          if (Math.abs(v) + Math.abs(still) + Math.abs(moved) < tau) continue;
          const es = Math.abs(v - still), em = Math.abs(v - moved);
          const d = (em - es) / (em + es + 0.1 * tau);
          this.score[p] += STATIC_RATE * (d - this.score[p]);
        }
      }
    }

    push(g, t, ours = null) {
      this.looks++;
      ours = this._withView(g, ours);
      const f = this._prep(g, ours);
      const out = (ok, why, q = null, b = null, kt = null) => ({ ok, x: this.x, y: this.y, seg: this.seg, q, why: why || null, bridged: !!b, from: b ? b.from : null, keyT: b ? b.keyT : kt });
      if (!(f.e >= E_MIN)) {
        if (++this.miss >= LOST_N && this.key && !(t - this.lastT <= LOST_MS)) { this.reset(); return out(false, 'lost'); }
        return out(false, 'blank');
      }
      this._learnChange(f, t);
      const lf = this._level(f);
      if (!this.key) {
        const { b, zoom } = this._found(this.anchors.length ? this._bridge(f, lf, t) : null, f, t);
        if (b) { this.x = b.x; this.y = b.y; }
        this.key = { ...f, x: this.x, y: this.y, t };
        this.lastT = t;
        this.miss = 0;
        const o = out(true, null, b ? b.q : 1, b, t);
        return zoom ? { ...o, zoom } : o;
      }
      const kt = this.key.t;
      const lk = this._level(this.key);
      const dt = this.lastT != null && t > this.lastT ? Math.min(t - this.lastT, this.miss ? LOST_MS : 400) : 0;
      const px = this.x + this.vx * dt - this.key.x, py = this.y + this.vy * dt - this.key.y;
      const m = this._match({ ...lk, ours: this.key.ours }, lf, px, py, this.miss > 0);
      const good = !!m && m.q >= Q_MIN && m.sure;
      const old = this.key.t < this.tpAt + TP_SETTLE_MS && t > this.tpAt;
      const step = good ? Math.hypot(this.key.x + m.sx - this.x, this.key.y + m.sy - this.y) : 0;
      const most = t < this.strictUntil ? Math.min(this.maxSpeed, this.strictSpeed) : this.maxSpeed;
      if (good && this.lastT != null && t > this.lastT && ((old && t - this.lastT >= TP_GAP_MS) || (step > JUMP_MIN && step / (t - this.lastT) > most))) {
        this.reset();
        this.key = { ...f, x: this.x, y: this.y, t };
        this.lastT = t;
        return out(true, 'jumped', m.q, null, t);
      }
      if (ZOOM_SEEN && (!good || m.q < KF_Q) && !old && t - this.zoomTried >= (good ? 4 : 1) * ZOOM_EVERY_MS) {
        this.zoomTried = t;
        const z = this.key.g ? this._zoom(this.key, f, px, py, m ? m.q : -1) : null;
        if (z) {
          this.anchors.unshift({ b: this.key.b, ours: this.key.ours, e: this.key.e, g: this.key.g, x: this.key.x, y: this.key.y, t: this.lastT, kt: this.key.t, zs: this.zs, ze: this.ze });
          if (this.anchors.length > ANCHORS) this.anchors.length = ANCHORS;
          this.x = this.key.x + z.sx / z.s;
          this.y = this.key.y + z.sy / z.s;
          this.vx *= z.s;
          this.vy *= z.s;
          this.zs *= z.s;
          this.ze++;
          this.key = { ...f, x: this.x, y: this.y, t };
          this.lastT = t;
          this.miss = 0;
          this.zoomTried = -Infinity;
          return { ...out(true, 'zoomed', z.q, null, t), zoom: z.s };
        }
      }
      if (!good) {
        if (++this.miss >= LOST_N && !(t - this.lastT <= LOST_MS)) {
          this.reset();
          const { b, zoom } = this._found(this._bridge(f, lf, t), f, t);
          if (b) { this.x = b.x; this.y = b.y; }
          this.key = { ...f, x: this.x, y: this.y, t };
          this.lastT = t;
          if (zoom) return { ...out(true, null, null, null, t), zoom };
          return b ? out(true, null, b.q, b) : out(false, 'lost', m ? m.q : null);
        }
        return out(false, 'unsure', m ? m.q : null);
      }
      this.miss = 0;
      const x = this.key.x + m.sx, y = this.key.y + m.sy;
      if (this.lastT != null && t > this.lastT) {
        const span = t - this.lastT;
        const ivx = (x - this.x) / span, ivy = (y - this.y) / span;
        const keep = span > 400 ? 0 : 0.5;
        this.vx = keep * this.vx + (1 - keep) * ivx;
        this.vy = keep * this.vy + (1 - keep) * ivy;
      }
      this.x = x;
      this.y = y;
      this.lastT = t;
      if (Math.hypot(m.sx, m.sy) >= 2) this._learnStill(this.key, f, m.sx, m.sy);
      if ((old && t >= this.tpAt + TP_SETTLE_MS) || Math.max(Math.abs(m.sx), Math.abs(m.sy)) > KF_SHIFT * Math.min(this.W, this.H) || m.q < KF_Q) this.key = { ...f, x, y, t };
      return out(true, null, m.q, null, kt);
    }
  }

  function cropOf(display, frame, vw, vh, least = 0.6) {
    const d = display, f = frame;
    const fx = vw / d.width, fy = vh / d.height;
    const l = Math.max(0, f.x - d.x), tp = Math.max(0, f.y - d.y);
    const r = Math.min(d.width, f.x - d.x + f.width), bt = Math.min(d.height, f.y - d.y + f.height);
    if (!(r - l >= least * f.width) || !(bt - tp >= least * f.height)) return null;
    const even = (v) => 2 * Math.floor(v / 2);
    const sx = even(l * fx), sy = even(tp * fy);
    const sw = Math.max(8, Math.min(even(vw - sx), even((r - l) * fx))), sh = Math.max(8, Math.min(even(vh - sy), even((bt - tp) * fy)));
    const { W, H } = workSize(sw, sh);
    const ux = sw / fx / W, uy = sh / fy / H, ox = sx / fx - (f.x - d.x), oy = sy / fy - (f.y - d.y);
    const mid = { x: (f.width / 2 - ox) / ux - 0.5, y: (f.height / 2 - oy) / uy - 0.5, r: (MID * Math.min(f.width / ux, f.height / uy)) / 2 + 1 };
    return { vw, vh, sx, sy, sw, sh, W, H, ux, uy, ox, oy, mid };
  }

  function windowArea(display, win, vw, vh) {
    const px = win && win.px, cpx = win && win.cpx;
    const near = (a, b) => Math.abs(a - b) <= 2;
    if (!px || !(px.w > 0) || !(px.h > 0)) return display;
    if (near(vw, px.w) && near(vh, px.h)) return display;
    if (cpx && win.client && near(vw, cpx.w) && near(vh, cpx.h)) return win.client;
    const s = display.width / px.w, e = (px.w - vw) / 2;
    if (e > 0 && e <= 16 && near(vh, px.h - e)) return { x: display.x + e * s, y: display.y, width: display.width - 2 * e * s, height: display.height - e * s };
    return display;
  }

  function shrinkGray(src, offset, stride, sw, sh, W, H, out = new Float32Array(W * H), tmp = new Float32Array(W * sh)) {
    const spans = (n, N) => {
      const f = n / N, list = [];
      for (let i = 0; i < N; i++) {
        const a = i * f, b = (i + 1) * f, part = [];
        for (let x = Math.floor(a); x < Math.min(n, Math.ceil(b)); x++) {
          const w = Math.min(x + 1, b) - Math.max(x, a);
          if (w > 6.4e-10) part.push(x, w / f);
        }
        list.push(part);
      }
      return list;
    };
    const xs = spans(sw, W), ys = spans(sh, H);
    for (let y = 0; y < sh; y++) {
      const row = offset + y * stride;
      for (let X = 0; X < W; X++) {
        const p = xs[X];
        let v = 0;
        for (let j = 0; j < p.length; j += 2) v += src[row + p[j]] * p[j + 1];
        tmp[y * W + X] = v;
      }
    }
    for (let Y = 0; Y < H; Y++) {
      const p = ys[Y];
      for (let X = 0; X < W; X++) {
        let v = 0;
        for (let j = 0; j < p.length; j += 2) v += tmp[p[j] * W + X] * p[j + 1];
        out[Y * W + X] = v;
      }
    }
    return out;
  }

  return { workSize, grayOf, shrinkGray, cropOf, windowArea, boxBlur, fixedMask, ncc, Tracker, AREA, E_MIN, Q_MIN, LOST_N, STATIC_AT, MID, ANCHORS, ANCHOR_MS, JUMP_MIN, TP_GAP_MS, TP_SETTLE_MS };
});
