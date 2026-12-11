'use strict';
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.DMPetShop = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const SLOTS = [
    [-0.56622, 0.23022], [-0.33956, 0.28178], [-0.11289, 0.30133], [0.11378, 0.30133], [0.34044, 0.28178], [0.56711, 0.23022],
    [-0.52267, 0.51467], [-0.296, 0.55556], [0.29689, 0.55556], [0.52356, 0.51467],
  ];
  const CARD_W = 0.15644;
  const CARD_H = 0.24444;
  const LABEL_X = 0.497;
  const LABEL_Y = 0.898;
  const LOOK_H = 1125;
  const FONT_PX = 13;
  const EXIT = [0.128, 0.33, 0.012, 0.062];
  const CLOSE = [0.006, 0.064, 0.006, 0.068];
  const BUY = [-0.196, 0.196, 0.658, 0.707];
  const BUY_CLOSE = [0.32, 0.36, 0.198, 0.237];
  const VIEW = [0.012, 0.054, 0.074, 0.112];
  const BUY_VIEW = [0.314, 0.35, 0.292, 0.324];
  const CARDS = SLOTS.length;

  const FIT0 = { s: 1, c: 0.5 };
  const fitOf = (f) => (f && Number.isFinite(f.s) && f.s >= FIT_S[0] && f.s <= FIT_S[1] && Number.isFinite(f.c) && f.c >= FIT_C[0] && f.c <= FIT_C[1] ? f : FIT0);
  function card(slot, w, h, fit) {
    const s = SLOTS[slot - 1];
    if (!s || !(w > 0) || !(h > 0)) return null;
    const f = fitOf(fit);
    return { x: w / 2 + f.s * (s[0] - CARD_W / 2) * h, y: (f.c + f.s * (s[1] - f.c)) * h, width: f.s * CARD_W * h, height: f.s * CARD_H * h };
  }
  function place(slot, w, h, fit) {
    const c = card(slot, w, h, fit);
    if (!c) return null;
    return { x: c.x + c.width * LABEL_X, y: c.y + c.height * LABEL_Y, fs: Math.max(8, (FONT_PX * h * fitOf(fit).s) / LOOK_H) };
  }
  const bad = (x, y, w, h) => !(w > 0) || !(h > 0) || !Number.isFinite(x) || !Number.isFinite(y);
  const fromCorner = (x, y, w, h, f, corner) => [(corner === 'right' ? w - x : x) / h / f.s, y / h / f.s];
  const fromMiddle = (x, y, w, h, f) => [(x - w / 2) / h / f.s, f.c + (y / h - f.c) / f.s];
  const inBox = ([fx, fy], b) => fx >= b[0] && fx <= b[1] && fy >= b[2] && fy <= b[3];
  function onExit(x, y, w, h, fit) {
    if (bad(x, y, w, h)) return false;
    const f = fitOf(fit);
    return inBox(fromCorner(x, y, w, h, f, 'left'), EXIT) || inBox(fromCorner(x, y, w, h, f, 'right'), CLOSE);
  }
  function onCard(x, y, w, h, fit) {
    if (bad(x, y, w, h)) return 0;
    for (let s = 1; s <= CARDS; s++) {
      const c = card(s, w, h, fit);
      if (x >= c.x && x <= c.x + c.width && y >= c.y && y <= c.y + c.height) return s;
    }
    return 0;
  }
  function onBuyEnd(x, y, w, h, fit) {
    if (bad(x, y, w, h)) return false;
    const p = fromMiddle(x, y, w, h, fitOf(fit));
    if (inBox(p, BUY_CLOSE)) return 'close';
    if (inBox(p, BUY)) return p[0] < 0 ? 'cancel' : 'buy';
    return '';
  }
  function onCardView(x, y, w, h, fit) {
    if (bad(x, y, w, h)) return 0;
    const f = fitOf(fit);
    for (let s = 1; s <= CARDS; s++) {
      const c = card(s, w, h, f);
      if (inBox([(x - c.x) / h / f.s, (y - c.y) / h / f.s], VIEW)) return s;
    }
    return 0;
  }
  function onBuyView(x, y, w, h, fit) {
    if (bad(x, y, w, h)) return false;
    return inBox(fromMiddle(x, y, w, h, fitOf(fit)), BUY_VIEW);
  }
  function onPreviewBack(x, y, w, h, fit) {
    if (bad(x, y, w, h)) return false;
    return inBox(fromCorner(x, y, w, h, fitOf(fit), 'right'), CLOSE);
  }

  const FIT_S = [0.6, 1.6];
  const FIT_C = [0.42, 0.58];
  const FIT_H = 540;
  const FIT_TOP = 7;
  const FIT_CLEAR = 2.2;
  const FIT_APART = 0.72;
  function greyOf(bmp, w, h) {
    if (!(w > 0) || !(h > 0) || !bmp || bmp.length < w * h * 4) return null;
    const H = Math.min(FIT_H, h), k = h / H, W = Math.max(1, Math.round(w / k));
    const g = new Float32Array(W * H), n = new Float32Array(W * H);
    for (let y = 0; y < h; y++) {
      const yy = Math.min(H - 1, Math.floor(y / k));
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, o = yy * W + Math.min(W - 1, Math.floor(x / k));
        g[o] += (bmp[i] + 2 * bmp[i + 1] + bmp[i + 2]) / 4;
        n[o]++;
      }
    }
    for (let i = 0; i < g.length; i++) g[i] = n[i] ? g[i] / n[i] : 0;
    return { g, w: W, h: H };
  }
  function fitShop(pic) {
    if (!pic || !(pic.w > 20) || !(pic.h > 20)) return null;
    const { g, w: W, h: H } = pic;
    const gx = (x, y) => (x < 1 || x >= W - 1 || y < 0 || y >= H ? 0 : Math.abs(g[y * W + x + 1] - g[y * W + x - 1]));
    const gy = (x, y) => (y < 1 || y >= H - 1 || x < 0 || x >= W ? 0 : Math.abs(g[(y + 1) * W + x] - g[(y - 1) * W + x]));
    const one = (i, s, c) => {
      const [sx, sy] = SLOTS[i];
      const cw = s * CARD_W * H, ch = s * CARD_H * H;
      const x0 = W / 2 + s * (sx - CARD_W / 2) * H, x1 = x0 + cw, y0 = H * (c + s * (sy - c));
      let e = 0, n = 0;
      for (let t = 0.15; t <= 0.651; t += 0.025) {
        const y = Math.round(y0 + t * ch);
        for (const X of [x0, x1]) { const x = Math.round(X); e += Math.max(gx(x - 1, y), gx(x, y), gx(x + 1, y)); n++; }
      }
      for (const u of [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9]) {
        const x = Math.round(x0 + u * cw), y = Math.round(y0);
        e += Math.max(gy(x, y - 1), gy(x, y), gy(x, y + 1)); n++;
      }
      return e / n;
    };
    const score = (s, c) => {
      const a = SLOTS.map((_, i) => one(i, s, c)).sort((p, q) => q - p);
      let t = 0;
      for (let i = 0; i < FIT_TOP; i++) t += a[i];
      return t / FIT_TOP;
    };
    const all = [];
    for (let s = FIT_S[0]; s <= FIT_S[1] + 1e-9; s += 0.01) for (let c = FIT_C[0]; c <= FIT_C[1] + 1e-9; c += 0.01) all.push({ s, c, v: score(s, c) });
    all.sort((p, q) => q.v - p.v);
    let best = all[0];
    for (let s = best.s - 0.01; s <= best.s + 0.01 + 1e-9; s += 0.0025) {
      for (let c = best.c - 0.01; c <= best.c + 0.01 + 1e-9; c += 0.0025) {
        if (s < FIT_S[0] || s > FIT_S[1] || c < FIT_C[0] || c > FIT_C[1]) continue;
        const v = score(s, c);
        if (v > best.v) best = { s, c, v };
      }
    }
    const vals = all.map((r) => r.v).sort((p, q) => p - q);
    const mid = vals[Math.floor(vals.length / 2)];
    const other = all.find((r) => Math.abs(r.s - best.s) >= 0.04);
    const clear = mid > 0 ? best.v / mid : 0;
    const apart = best.v > 0 && other ? other.v / best.v : 1;
    if (!(clear >= FIT_CLEAR) || !(apart <= FIT_APART)) return null;
    return { s: Math.round(best.s * 1000) / 1000, c: Math.round(best.c * 1000) / 1000, clear: Math.round(clear * 100) / 100, apart: Math.round(apart * 100) / 100 };
  }
  function label(rec, levels) {
    const L = Array.isArray(levels) && levels.length ? levels : [5, 25, 75];
    const level = Array.isArray(rec) && Number.isInteger(rec[0]) ? Math.max(0, Math.min(L.length, rec[0])) : 0;
    const souls = Array.isArray(rec) && Number.isInteger(rec[1]) ? Math.max(0, rec[1]) : 0;
    if (level >= L.length) return { kind: 'max', level, souls: 0, need: 0, pct: 100 };
    const need = L[level];
    const pct = Math.max(0, Math.min(100, (souls / need) * 100));
    if (level > 0) return { kind: 'mid', level, souls, need, pct };
    return souls > 0 ? { kind: 'locked', level: 0, souls, need, pct } : { kind: 'none', level: 0, souls: 0, need, pct: 0 };
  }

  return { SLOTS, CARDS, CARD_W, CARD_H, LABEL_X, LABEL_Y, LOOK_H, FONT_PX, EXIT, CLOSE, BUY, BUY_CLOSE, VIEW, BUY_VIEW, FIT_S, FIT_C, FIT_H, card, place, onExit, onCard, onBuyEnd, onCardView, onBuyView, onPreviewBack, label, greyOf, fitShop };
});
