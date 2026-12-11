'use strict';

const ABYSS_MAPS = new Set([20, 22, 23]);
const FRESH_MS = 3000;
const THEIR_FRESH_MS = 5000;
const OLD_MS = 10000;
const GONE_MS = 30000;
const FLIP_CM = 50;
const LIVE_MS = 1500;

class PartyDist {
  constructor(world) {
    this.world = world;
    this.live = null;
    this.arrows = new Map();
    this.sig = '';
    this.rows = [];
  }

  selfLive(x, y, age, now) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(age) || !Number.isFinite(now)) return;
    this.live = { x, y, at: now - Math.max(0, age) };
  }

  mapNow(now) {
    const w = this.world;
    if (w.mapId) return w.mapId;
    const n = new Map();
    for (const m of w.party.members) if (m.mapId && now - (m.statusAt || 0) <= GONE_MS) n.set(m.mapId, (n.get(m.mapId) || 0) + 1);
    let best = 0, top = 0, tie = false;
    for (const [id, c] of n) { if (c > top) { best = id; top = c; tie = false; } else if (c === top) tie = true; }
    return tie ? 0 : best;
  }

  selfPlace(now) {
    const w = this.world;
    const after = Math.max(w.lastTeleport || 0, w.mapLoadAt || 0);
    const sameEra = !Number.isFinite(w.placeEra) || !Number.isFinite(w.selfPosEra) || w.selfPosEra === w.placeEra;
    const g = w.selfPos && Number.isFinite(w.selfPos.x) && w.selfPos.at >= after && sameEra ? w.selfPos : null;
    const l = this.live && (after ? this.live.at > after : true) && now - this.live.at <= LIVE_MS ? this.live : null;
    if (!g && !l) return null;
    if (l && (!g || l.at > g.at)) return { x: l.x, y: l.y, z: g?.z ?? null, at: l.at, zAt: g ? g.at : -Infinity };
    return { x: g.x, y: g.y, z: g.z ?? null, at: g.at, zAt: g.at };
  }

  reset() {
    this.live = null;
    this.arrows.clear();
    this.sig = '';
    this.rows = [];
  }

  update(now, on = true) {
    if (!on) this.arrows.clear();
    const rows = on ? this._rows(now) : [];
    const sig = JSON.stringify(rows);
    if (sig === this.sig) return false;
    this.sig = sig;
    this.rows = rows;
    return true;
  }

  list() { return this.rows; }

  _rows(now) {
    const w = this.world;
    const ms = w.party?.members || [];
    if (!ms.length) { this.arrows.clear(); return []; }
    const map = this.mapNow(now);
    if (!ABYSS_MAPS.has(map)) { this.arrows.clear(); return []; }
    const me = this.selfPlace(now);
    const meAge = me ? now - me.at : Infinity;
    const self = w.selfMember?.() || null;
    const out = [];
    const keep = new Set();
    for (const m of ms) {
      if (m === self || !(now - (m.statusAt || 0) <= GONE_MS)) continue;
      const key = `${m.charId}/${m.serverId}`;
      keep.add(key);
      const ent = w.charToEntity?.get(key) || 0;
      const row = { key, name: m.name || (ent && w.playerName(ent)) || '', cls: m.cls || (ent && w.playerClass(ent)) || 0, how: 'none', d: null, dir: '' };
      out.push(row);
      if (m.mapId && m.mapId !== map) { row.how = 'away'; this.arrows.delete(key); continue; }
      const theirAge = Number.isFinite(m.posX) && m.posAt ? now - m.posAt : Infinity;
      const arrowOk = !!me && Number.isFinite(m.posZ) && Number.isFinite(me.z) && theirAge <= OLD_MS;
      const az = arrowOk ? m.posZ - me.z : 0;
      let dir = this.arrows.get(key) || '';
      if (!arrowOk) dir = '';
      else if (!dir) dir = az >= 0 ? 'up' : 'down';
      else if (dir === 'up' && az <= -FLIP_CM) dir = 'down';
      else if (dir === 'down' && az >= FLIP_CM) dir = 'up';
      this.arrows.set(key, dir);
      row.dir = dir;
      const age = Math.max(meAge, theirAge);
      if (!(age <= OLD_MS)) continue;
      const dx = m.posX - me.x, dy = m.posY - me.y;
      const zAge = now - me.zAt;
      const zOk = Number.isFinite(m.posZ) && Number.isFinite(me.z) && zAge <= OLD_MS && theirAge <= THEIR_FRESH_MS;
      const dz = zOk ? m.posZ - me.z : 0;
      row.d = Math.round(Math.hypot(dx, dy, dz) / 100);
      row.how = meAge <= FRESH_MS && theirAge <= THEIR_FRESH_MS && zOk && zAge <= FRESH_MS ? 'now' : 'about';
    }
    for (const k of [...this.arrows.keys()]) if (!keep.has(k)) this.arrows.delete(k);
    return out;
  }
}

module.exports = { PartyDist, ABYSS_MAPS };
