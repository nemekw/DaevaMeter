'use strict';

function index(pets) {
  const petOf = new Map();
  const codesOf = new Map();
  const info = new Map();
  for (const p of Array.isArray(pets?.pets) ? pets.pets : []) {
    if (!Number.isInteger(p?.id)) continue;
    const codes = [];
    for (const f of Array.isArray(p.from) ? p.from : []) {
      if (!Array.isArray(f) || !Number.isInteger(f[0])) continue;
      petOf.set(f[0], p.id);
      codes.push(f[0]);
    }
    codesOf.set(p.id, codes);
    info.set(p.id, p);
  }
  return { petOf, codesOf, info };
}

function inView(m, now = 0, liveMs = 300000) {
  if (!m || m.dead || !(m.hp > 0) || !Number.isFinite(m.x) || !Number.isFinite(m.y)) return false;
  if (m.goneAt && m.goneAt >= (m.spawnAt || 0)) return false;
  if (m.spawnHp === false && !((m.hpAt || 0) >= (m.spawnAt || 0))) return false;
  return !now || now - Math.max(m.spawnAt || 0, m.hpAt || 0, m.movedAt || 0, m.castAt || 0) < liveMs;
}

const MATCH_NEAR_CM = 2500, EMPTY_NEAR_CM = 2500, EMPTY_MS = 3000, ARRIVE_MS = 5000;
function deadNow(m) {
  return !!m && (m.dead || (Number.isFinite(m.hp) && m.hp <= 0) || (m.spawnHp === false && !((m.hpAt || 0) >= (m.spawnAt || 0))));
}

class PetSpots {
  constructor(pets, spots) {
    const ix = index(pets);
    this.petOf = ix.petOf;
    this.codesOf = ix.codesOf;
    this.info = ix.info;
    this.spots = spots && typeof spots.spots === 'object' && spots.spots ? spots.spots : {};
    this.hidden = null;
    this.hiddenKey = '';
  }

  hide(ids) {
    const key = ids && ids.size ? [...ids].sort((a, b) => a - b).join(',') : '';
    if (key === this.hiddenKey) return;
    this.hiddenKey = key;
    this.hidden = key ? new Set(ids) : null;
    this.codesKey = null;
    this.mapKey = null;
    this.nearKey = null;
  }

  codes(petIds) {
    const key = `${Array.isArray(petIds) ? petIds.join(',') : ''}|${this.hiddenKey}`;
    if (this.codesKey === key && this.codesSet) return this.codesSet;
    const out = new Set();
    for (const id of Array.isArray(petIds) ? petIds : []) if (!this.hidden?.has(id)) for (const c of this.codesOf.get(id) || []) out.add(c);
    this.codesKey = key;
    this.codesSet = out;
    return out;
  }

  onMap(mapId, petIds) {
    const key = String(mapId || 0);
    const ck = `${key}|${Array.isArray(petIds) ? petIds.join(',') : ''}`;
    if (this.mapKey === ck) return this.mapSpots;
    const out = [];
    for (const code of this.codes(petIds)) {
      const xy = this.spots[code]?.[key];
      if (!Array.isArray(xy)) continue;
      const pet = this.petOf.get(code);
      for (let i = 0; i + 1 < xy.length; i += 2) out.push({ pet, code, x: xy[i], y: xy[i + 1] });
    }
    this.mapKey = ck;
    this.mapSpots = out;
    this.nearKey = null;
    return out;
  }

  maps(petIds) {
    const n = new Map();
    for (const code of this.codes(petIds)) for (const [m, xy] of Object.entries(this.spots[code] || {})) n.set(Number(m), (n.get(Number(m)) || 0) + (Array.isArray(xy) ? xy.length >> 1 : 0));
    return [...n].sort((a, b) => b[1] - a[1]);
  }

  near(world, at, petIds, { maxCm = 30000, most = 24, liveMs = 300000, now = 0, cleared = false, position = null } = {}) {
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return [];
    const codes = this.codes(petIds);
    if (!codes.size) return [];
    const d = (p) => Math.hypot(p.x - at.x, p.y - at.y);
    const seen = [];
    for (const m of world?.mobs?.values?.() || []) if (codes.has(m.code) && Number.isFinite(m.x) && Number.isFinite(m.y)) seen.push(m);
    seen.sort((a, b) => (b.spawnAt || 0) - (a.spawnAt || 0));
    const ids = new Set();
    const cells = new Map();
    const cell = (v) => Math.floor(v / 30);
    const live = [];
    const each = [];
    const sxy = (m) => (Number.isFinite(m.sx) && Number.isFinite(m.sy) ? { x: m.sx, y: m.sy } : { x: m.x, y: m.y });
    for (const m of seen) {
      if (ids.has(m.id)) continue;
      ids.add(m.id);
      const s = sxy(m);
      const cx = cell(s.x), cy = cell(s.y);
      let taken = false;
      for (let i = -1; i <= 1 && !taken; i++) for (let j = -1; j <= 1 && !taken; j++) taken = (cells.get(`${m.code}:${cx + i}:${cy + j}`) || []).some((q) => Math.hypot(q.x - s.x, q.y - s.y) < 30);
      if (taken) continue;
      const k = `${m.code}:${cx}:${cy}`;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(s);
      if (cleared) {
        const dead = deadNow(m);
        const unhurt = !dead && !(m.maxHp > 0 && m.hp >= 0 && m.hp < m.maxHp);
        each.push({ id: m.id, code: m.code, pet: this.petOf.get(m.code), s, at: unhurt ? { x: m.x, y: m.y } : null, dead, gone: !dead && m.goneAt && m.goneAt >= (m.spawnAt || 0) ? m.goneAt : 0 });
      }
      if (inView(m, now, liveMs)) live.push({ pet: this.petOf.get(m.code), code: m.code, id: m.id, x: m.x, y: m.y, live: true, t: Math.max(m.spawnAt || 0, m.hpAt || 0, m.movedAt || 0, m.castAt || 0) });
    }
    const alive = live.sort((a, b) => b.t - a.t).map(({ t, ...p }) => p);
    let all = this.onMap(world?.mapId, petIds);
    let gone = '';
    const out = new Set();
    if (cleared) {
      this._visit(world);
      const { held, dead } = this._pair(all, each);
      for (const p of dead) out.add(p);
      if (now) for (const p of this._empty(world, all, held, now, position)) out.add(p);
      for (const m of seen) {
        if (!out.size) break;
        if (!inView(m)) continue;
        const s = sxy(m);
        for (const p of out) if (p.pet === this.petOf.get(m.code) && (Math.hypot(s.x - p.x, s.y - p.y) <= 300 || Math.hypot(m.x - p.x, m.y - p.y) <= 300)) out.delete(p);
      }
    }
    if (out.size) { all = all.filter((p) => !out.has(p)); gone = [...out].map((p) => `${p.code}:${p.x},${p.y}`).sort().join(';'); }
    const nk = `${this.mapKey}|${maxCm}|${most}|${gone}`;
    if (this.nearKey !== nk || !this.nearAt || Math.hypot(at.x - this.nearAt.x, at.y - this.nearAt.y) > 200) {
      this.nearSpots = all.filter((p) => d(p) <= maxCm).sort((a, b) => d(a) - d(b)).slice(0, most);
      this.nearKey = nk;
      this.nearAt = { x: at.x, y: at.y };
    }
    return alive.concat(this.nearSpots);
  }

  _visit(world) {
    const visit = `${world?.mapId || 0}:${world?.mapVisit || 0}:${world?.zoneEpoch || 0}`;
    if (this.emptyVisit !== visit) { this.emptyVisit = visit; this.nearSince = new Map(); this.nearGone = new Map(); this.walk = new Map(); }
  }

  _pair(spots, each) {
    const held = new Map(), dead = new Set();
    if (!each.length || !spots.length) return { held, dead };
    const byPet = new Map();
    const byKey = new Map();
    for (const p of spots) {
      if (!byPet.has(p.pet)) byPet.set(p.pet, []);
      byPet.get(p.pet).push(p);
      byKey.set(`${p.code}:${p.x}:${p.y}`, p);
    }
    const pairs = [];
    for (const u of each) {
      const mine = byPet.get(u.pet);
      if (!mine) continue;
      const wk = `${u.id}:${u.code}`;
      let w = this.walk.get(wk);
      if (!w) { if (this.walk.size > 5000) this.walk.clear(); this.walk.set(wk, w = new Map()); }
      for (const q of [u.s, u.at]) {
        if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.y)) continue;
        for (const p of mine) {
          const d = Math.hypot(p.x - q.x, p.y - q.y);
          if (d > MATCH_NEAR_CM) continue;
          const k = `${p.code}:${p.x}:${p.y}`;
          const was = w.get(k);
          if (was == null || d < was) w.set(k, d);
        }
      }
      for (const [k, d] of w) { const p = byKey.get(k); if (p && p.pet === u.pet) pairs.push([d, u.dead ? 1 : 0, wk, p, u.gone]); }
    }
    pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const usedM = new Set(), usedS = new Set();
    for (const [, isDead, id, p, gone] of pairs) {
      if (usedM.has(id) || usedS.has(p)) continue;
      usedM.add(id);
      usedS.add(p);
      if (isDead) dead.add(p);
      else held.set(p, gone || 0);
    }
    return { held, dead };
  }

  _empty(world, spots, held, now, position) {
    this._visit(world);
    const me = world?.selfPos;
    const agrees = !position || (me && Math.abs(position.at - me.at) <= 1000 && Math.hypot(position.x - me.x, position.y - me.y) <= 500);
    const key = (p) => `${p.code}:${p.x}:${p.y}`;
    const en = world?.mapEnter;
    const entered = !!en && en.id === world.mapId && en.epoch === world.zoneEpoch && Number.isFinite(en.at);
    if (entered && agrees && me && Number.isFinite(me.x) && Number.isFinite(me.y) && Number.isFinite(me.at) && me.at - en.at >= ARRIVE_MS && me.at <= now) {
      for (const p of spots) {
        if (Math.hypot(p.x - me.x, p.y - me.y) > EMPTY_NEAR_CM) continue;
        const k = key(p);
        if (!this.nearSince.has(k)) this.nearSince.set(k, me.at);
        const g = held?.get(p);
        if (g > 0 && me.at >= g) { const was = this.nearGone.get(k); if (!was || was.g !== g) this.nearGone.set(k, { g, t: me.at }); }
      }
    }
    const out = [];
    if (!this.nearSince.size) return out;
    for (const p of spots) {
      const k = key(p);
      const t0 = this.nearSince.get(k);
      if (t0 == null || now - t0 < EMPTY_MS) continue;
      const g = held?.get(p);
      if (g == null) { out.push(p); continue; }
      const ng = g > 0 ? this.nearGone.get(k) : null;
      if (ng && ng.g === g && now - ng.t >= EMPTY_MS) out.push(p);
    }
    return out;
  }
}

module.exports = { PetSpots, inView };
