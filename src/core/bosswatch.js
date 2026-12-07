'use strict';

const DEAD_AGAIN_MS = 120000;
const ALIVE_AGAIN_MS = 60000;
const SPOT_CM = 15000;

class BossWatch {
  constructor(world, codes, lands = {}, numbered = {}) {
    this.world = world;
    this.codes = new Set(Array.isArray(codes) ? codes.filter(Number.isInteger) : []);
    this.lands = new Map(Object.entries(lands || {}).map(([m, c]) => [Number(m), [...c].filter(Number.isInteger).sort((a, b) => a - b)]));
    this.numbered = new Map(Object.entries(numbered || {}).map(([m, l]) => [Number(m), new Map(Object.entries(l || {}).map(([no, b]) => [Number(no), b]))]));
    this.said = new Map();
  }

  onMap(ev) {
    if (!ev || ev.t !== 'mapBosses' || !Array.isArray(ev.list)) return null;
    const numbered = this.numbered.get(ev.map);
    if (numbered) {
      const out = [];
      for (const b of ev.list) {
        const n = numbered.get(b.id);
        if (!n) continue;
        if (b.up && Array.isArray(n.spot) && Number.isFinite(b.x) && Number.isFinite(b.y) && Math.hypot(b.x - n.spot[0], b.y - n.spot[1]) > SPOT_CM) { this.offSpot = { code: n.code, id: b.id, x: b.x, y: b.y }; continue; }
        out.push({ code: n.code, up: !!b.up, at: Number(b.at) || 0 });
      }
      return out.length ? out : null;
    }
    const codes = this.lands.get(ev.map);
    if (!codes || ev.list.length !== codes.length) return null;
    const ids = ev.list.map((b) => b.id).sort((a, b) => a - b);
    if (new Set(ids).size !== ids.length) return null;
    return ev.list.map((b) => ({ code: codes[ids.indexOf(b.id)], up: !!b.up, at: Number(b.at) || 0 }));
  }

  onEvent(ev) {
    if (!this.codes.size || !ev) return null;
    let code = 0;
    let state = null;
    if (ev.t === 'spawn') {
      if (this.codes.has(ev.code) && ev.curHp > 0) { code = ev.code; state = 'alive'; }
    } else if (ev.t === 'death' || (ev.t === 'hp' && ev.hp === 0)) {
      const m = this.world.mobs.get(ev.id);
      if (m && this.codes.has(m.code)) { code = m.code; state = 'dead'; }
    }
    if (!state) return null;
    const key = `${code}:${state}`;
    const ts = Number(ev.ts) || 0;
    const last = this.said.get(key);
    const diedSince = state === 'alive' && (this.said.get(`${code}:dead`) ?? -Infinity) > (last ?? -Infinity);
    if (last !== undefined && !diedSince && ts - last < (state === 'dead' ? DEAD_AGAIN_MS : ALIVE_AGAIN_MS)) return null;
    this.said.set(key, ts);
    if (this.said.size > 400) this.said.delete(this.said.keys().next().value);
    return [{ code, state }];
  }

  reset() {
    this.said.clear();
  }
}

module.exports = { BossWatch };
