'use strict';

const CELL = 150;
const MAPS = 40;
const CELLS = 12000;

const cellKey = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;

class FloorMap {
  constructor(saved) {
    this.maps = new Map();
    const all = Object.entries(saved?.maps || {});
    const order = Array.isArray(saved?.order) ? saved.order.map(String) : [];
    const at = new Map(order.map((id, i) => [id, i]));
    all.sort((a, b) => (at.has(a[0]) ? at.get(a[0]) : -1) - (at.has(b[0]) ? at.get(b[0]) : -1));
    for (const [id, cells] of all.slice(-MAPS)) {
      if (!/^\d+$/.test(id) || !cells || typeof cells !== 'object') continue;
      const m = new Map();
      for (const [k, n] of Object.entries(cells)) if (/^-?\d+,-?\d+$/.test(k) && Number.isFinite(n) && n > 0) m.set(k, Math.min(1e6, Math.round(n)));
      if (m.size) this.maps.set(Number(id), m);
    }
    this.changed = false;
  }

  add(mapId, R) {
    if (!mapId || !R?.pos) return 0;
    let m = this.maps.get(mapId);
    if (!m) m = new Map();
    this.maps.delete(mapId);
    this.maps.set(mapId, m);
    let n = 0;
    for (const e of Object.values(R.pos)) {
      const p = e?.pts || [];
      let lastKey = null;
      for (let i = 0; i + 2 < p.length; i += 3) {
        const k = cellKey(p[i + 1], p[i + 2]);
        if (k === lastKey) continue;
        lastKey = k;
        m.set(k, (m.get(k) || 0) + 1);
        n++;
      }
    }
    if (m.size > CELLS) {
      const keep = [...m].sort((a, b) => b[1] - a[1]).slice(0, CELLS);
      m.clear();
      for (const [k, c] of keep) m.set(k, c);
    }
    while (this.maps.size > MAPS) this.maps.delete(this.maps.keys().next().value);
    if (n) this.changed = true;
    return n;
  }

  merged(mapIds, extra = null) {
    const out = new Map();
    for (const id of mapIds || []) for (const [k, n] of this.maps.get(Number(id)) || []) out.set(k, (out.get(k) || 0) + n);
    for (const e of Object.values(extra?.pos || {})) {
      const p = e?.pts || [];
      let lastKey = null;
      for (let i = 0; i + 2 < p.length; i += 3) {
        const k = cellKey(p[i + 1], p[i + 2]);
        if (k === lastKey) continue;
        lastKey = k;
        out.set(k, (out.get(k) || 0) + 1);
      }
    }
    return out;
  }

  cells(mapId, extra = null) {
    const m = new Map(this.maps.get(mapId) || []);
    if (extra?.pos) {
      for (const e of Object.values(extra.pos)) {
        const p = e?.pts || [];
        for (let i = 0; i + 2 < p.length; i += 3) { const k = cellKey(p[i + 1], p[i + 2]); if (!m.has(k)) m.set(k, 1); }
      }
    }
    if (!m.size) return null;
    const out = [];
    for (const [k, n] of m) {
      const [i, j] = k.split(',').map(Number);
      out.push([i, j, n >= 20 ? 4 : n >= 6 ? 3 : n >= 2 ? 2 : 1]);
    }
    return { cell: CELL, cells: out };
  }

  export() {
    return { version: 1, maps: Object.fromEntries([...this.maps].map(([id, m]) => [id, Object.fromEntries(m)])), order: [...this.maps.keys()] };
  }
}

module.exports = { FloorMap };
