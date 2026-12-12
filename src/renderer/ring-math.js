'use strict';
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.DMRing = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const DEFAULT_ROT = -Math.PI / 2;
  const MIN_RANGE = 10, MAX_RANGE = 2000;

  function scale(rangeM, h) {
    return h / Math.max(MIN_RANGE, Math.min(MAX_RANGE, rangeM || 60));
  }

  function place(dx, dy, rot, k, bw, bh = bw, o = null) {
    const c = Math.cos(rot ?? DEFAULT_ROT), s = Math.sin(rot ?? DEFAULT_ROT);
    const ey = o && o.flip ? -dy : dy;
    let x = k * (c * dx - s * ey) + ((o && o.x) || 0), y = k * (s * dx + c * ey) + ((o && o.y) || 0);
    const t = Math.min(Math.abs(x) > 6.1e-13 ? bw / Math.abs(x) : Infinity, Math.abs(y) > 6.1e-13 ? bh / Math.abs(y) : Infinity);
    const edge = t < 1;
    if (edge) { x *= t; y *= t; }
    return { x, y, edge };
  }

  function toEdge(a, bw, bh = bw) {
    const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    return Math.min(c > 4.7e-13 ? bw / c : Infinity, s > 4.7e-13 ? bh / s : Infinity);
  }

  const LEARN_MIN_M = 10;
  const LEARN_TOL = 0.15, LEARN_TOL_PX = 1.5;
  const LEARN_N = 6;
  const LEARN_SHARE = 0.7;
  const LEARN_SPREAD_DEG = 6, LEARN_K_SPREAD = 0.1;
  const LEARN_TOTAL_M = 60;
const LEARN_SNAP_DEG = 10;
  const LEARN_WAYS_DEG = 30;
  function learn(pairs, flip0 = false, kMin = 0.02, kMax = 20) {
    const ps = (Array.isArray(pairs) ? pairs : []).filter((p) => p && [p.wx, p.wy, p.sx, p.sy].every(Number.isFinite) && Math.hypot(p.wx, p.wy) >= LEARN_MIN_M);
    if (ps.length < 2) return null;
    const way = (p, flip) => (flip ? [p.wx, -p.wy] : [p.wx, p.wy]);
    const agrees = (p, cr, ci, flip) => {
      const [a, b] = way(p, flip);
      const pr = cr * a - ci * b, pi = cr * b + ci * a;
      return Math.hypot(p.sx + pr, p.sy + pi) <= LEARN_TOL * Math.hypot(pr, pi) + LEARN_TOL_PX;
    };
    const fit = (flip) => {
      let best = null;
      for (const p of ps) {
        const [a, b] = way(p, flip), d = a * a + b * b;
        const cr = -(p.sx * a + p.sy * b) / d, ci = -(p.sy * a - p.sx * b) / d;
        const k = Math.hypot(cr, ci);
        if (!(k >= kMin && k <= kMax)) continue;
        const n = ps.reduce((m, q) => m + (agrees(q, cr, ci, flip) ? 1 : 0), 0);
        if (!best || n > best.n) best = { cr, ci, n };
      }
      if (!best) return null;
      let { cr, ci } = best, inl = ps.filter((q) => agrees(q, cr, ci, flip));
      for (let it = 0; it < 4 && inl.length >= 2; it++) {
        let nr = 0, ni = 0, den = 0;
        for (const q of inl) { const [a, b] = way(q, flip); nr -= q.sx * a + q.sy * b; ni -= q.sy * a - q.sx * b; den += a * a + b * b; }
        cr = nr / den;
        ci = ni / den;
        const next = ps.filter((q) => agrees(q, cr, ci, flip));
        const same = next.length === inl.length && next.every((q, i) => q === inl[i]);
        inl = next;
        if (same) break;
      }
      const k = Math.hypot(cr, ci);
      if (inl.length < 2 || !(k >= kMin && k <= kMax)) return null;
      return { cr, ci, k, inl, flip };
    };
    const A = fit(false), B = fit(true);
    let f;
    if (A && B) {
      if (B.inl.length >= A.inl.length + 2 && B.inl.length >= 1.25 * A.inl.length) f = B;
      else if (A.inl.length >= B.inl.length + 2 && A.inl.length >= 1.25 * B.inl.length) f = A;
      else f = flip0 ? B : A;
    } else f = A || B;
    if (!f) return null;
    const rad = Math.PI / 180, wrap = (v) => Math.atan2(Math.sin(v), Math.cos(v));
    const raw = Math.atan2(f.ci, f.cr);
    let wsum = 0, a2 = 0, k2 = 0, total = 0;
    const dirs = [];
    for (const p of f.inl) {
      const [a, b] = way(p, f.flip), d = a * a + b * b;
      const cr = -(p.sx * a + p.sy * b) / d, ci = -(p.sy * a - p.sx * b) / d;
      const e = wrap(Math.atan2(ci, cr) - raw), ek = Math.hypot(cr, ci) / f.k - 1;
      wsum += d;
      a2 += d * e * e;
      k2 += d * ek * ek;
      total += Math.sqrt(d);
      dirs.push(Math.atan2(p.wy, p.wx));
    }
    const spread = Math.sqrt(a2 / wsum) / rad, kSpread = Math.sqrt(k2 / wsum);
    let ways = 0;
    for (let i = 0; i < dirs.length; i++) {
      for (let j = i + 1; j < dirs.length; j++) {
        const d = Math.abs(wrap(dirs[i] - dirs[j]));
        ways = Math.max(ways, Math.min(d, Math.PI - d));
      }
    }
    ways /= rad;
    const q = Math.round(raw / (Math.PI / 2)) * (Math.PI / 2);
    const snapped = Math.abs(wrap(raw - q)) <= LEARN_SNAP_DEG * rad;
    const rot = snapped ? wrap(q) : raw;
    const told = ways >= LEARN_WAYS_DEG;
    const flip = told ? f.flip : flip0;
    const sure = f.inl.length >= LEARN_N && f.inl.length >= LEARN_SHARE * ps.length && spread <= LEARN_SPREAD_DEG && kSpread <= LEARN_K_SPREAD && total >= LEARN_TOTAL_M && flip === f.flip;
    return { rot, raw, snapped, k: f.k, flip, told, n: f.inl.length, of: ps.length, spread, kSpread, total, ways, sure };
  }

  const FIT_MS = 250;
  const STEP_MS = 15;
  const STEPS = 3, SPAN_MS = 220;
  const STILL_PX_MS = 0.003;
  const TURN_COS = Math.cos((35 * Math.PI) / 180);
  const GAP_MIN = 50, GAP_MAX = 160;
  const STOP_SHARE = 0.5;
  function landSpeed(pts, fitMs = FIT_MS, nSteps = STEPS, stepMs = STEP_MS, spanMs = SPAN_MS) {
    const n = Array.isArray(pts) ? pts.length : 0;
    const out = { vx: 0, vy: 0, gap: 100, real: 100 };
    if (n < 2) return out;
    const gaps = [];
    for (let i = Math.max(1, n - 7); i < n; i++) gaps.push(pts[i][0] - pts[i - 1][0]);
    gaps.sort((a, b) => a - b);
    out.gap = Math.max(GAP_MIN, Math.min(GAP_MAX, gaps[gaps.length >> 1]));
    out.real = Math.min(GAP_MAX, gaps[gaps.length >> 1]);
    const steps = [];
    let span = 0;
    for (let j = n - 1; steps.length < nSteps || (span < spanMs && steps.length < 4 * nSteps);) {
      let i = j - 1;
      while (i >= 0 && pts[j][0] - pts[i][0] < stepMs) i--;
      if (i < 0) break;
      const dt = pts[j][0] - pts[i][0];
      steps.push([(pts[j][1] - pts[i][1]) / dt, (pts[j][2] - pts[i][2]) / dt]);
      span += dt;
      j = i;
    }
    if (steps.length < nSteps || span < spanMs) return out;
    const L = pts[n - 1][0];
    let k = n - 1;
    while (k > 0 && (L - pts[k - 1][0] <= fitMs || n - k < 3)) k--;
    const m = n - k;
    let mt = 0, mx = 0, my = 0;
    for (let i = k; i < n; i++) { mt += (pts[i][0] - L) / m; mx += pts[i][1] / m; my += pts[i][2] / m; }
    let tt = 0, tx = 0, ty = 0;
    for (let i = k; i < n; i++) { const d = pts[i][0] - L - mt; tt += d * d; tx += d * (pts[i][1] - mx); ty += d * (pts[i][2] - my); }
    let vx = tx / tt, vy = ty / tt;
    const v = Math.hypot(vx, vy), s0 = Math.hypot(steps[0][0], steps[0][1]);
    if (!(v >= STILL_PX_MS) || !(s0 >= STILL_PX_MS)) return out;
    if ((vx * steps[0][0] + vy * steps[0][1]) / (v * s0) < TURN_COS) { vx = (steps[0][0] * v) / s0; vy = (steps[0][1] * v) / s0; }
    if (s0 < STOP_SHARE * v - STILL_PX_MS) return out;
    const most = Math.min(...steps.map((s) => Math.hypot(s[0], s[1])));
    if (most < 0.6 * v - STILL_PX_MS) { vx *= most / v; vy *= most / v; }
    else if (s0 < 0.8 * v - STILL_PX_MS) { vx *= s0 / v; vy *= s0 / v; }
    if (!(Math.hypot(vx, vy) >= STILL_PX_MS)) return out;
    out.vx = vx;
    out.vy = vy;
    return out;
  }
  function aheadOf(dt, h) {
    if (dt <= h) return dt;
    const s = h / 2, e = Math.min(dt - h, s);
    return h + e - (e * e) / (2 * s);
  }
  function leftOf(u) {
    if (!(u > 0)) return 1;
    if (u >= 1) return 0;
    return 1 - u * u * (3 - 2 * u);
  }

  const GUARD_M = 3;
  const GUARD_SHARE = 0.25;
  const GUARD_DECIDE_M = 5;
  const GUARD_MAX_M = 80, GUARD_MAX_MPS = 30;
  const GUARD_N = 2;
  function guardCheck(la, lb, a, b, rot, k, flip, dt = 0) {
    if (!la || !lb || !a || !b || !(k > 0) || ![la[0], la[1], lb[0], lb[1], a.x, a.y, b.x, b.y].every(Number.isFinite)) return null;
    const move = Math.hypot(b.x - a.x, b.y - a.y);
    if (move > GUARD_MAX_M && !(move <= GUARD_MAX_MPS * (Number.isFinite(dt) ? dt : 0))) return null;
    const e = place(a.x - b.x, a.y - b.y, rot, k, Infinity, Infinity, { flip: flip === true });
    const err = Math.hypot(lb[0] - la[0] - e.x, lb[1] - la[1] - e.y) / k;
    return { err, move, agree: err <= Math.max(GUARD_M, GUARD_SHARE * move), counts: move >= GUARD_DECIDE_M && err <= GUARD_SHARE * move };
  }
  function guardRun(list) {
    let good = 0, wait = false;
    for (const e of list || []) {
      if (!e || e.state === 'wait') { wait = true; break; }
      const c = e.state === 'done' ? e.c : null;
      if (!c || !c.agree) { good = 0; continue; }
      if (c.move >= GUARD_DECIDE_M) good = c.counts ? good + 1 : 0;
    }
    return { ok: good >= GUARD_N, good, wait };
  }

  function dungeonAgrees(metres, dt) {
    return dt > 1000 || (dt >= -300 && metres <= 11 + .055 * Math.abs(dt));
  }

  return { dungeonAgrees, scale, place, toEdge, learn, landSpeed, aheadOf, leftOf, guardCheck, guardRun, DEFAULT_ROT, MIN_RANGE, MAX_RANGE, LEARN_MIN_M, LEARN_N, LEARN_TOL, FIT_MS, STEPS, STILL_PX_MS, GUARD_M, GUARD_SHARE, GUARD_DECIDE_M, GUARD_MAX_M, GUARD_MAX_MPS, GUARD_N };
});
