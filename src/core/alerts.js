'use strict';

const LOW_BACK = 5;
const HP_STALE_MS = 10000;
const LOW_STILL_MS = 8000;
const LOW_MOST = 4;
const YOU_AURAS = new Map([[18034001, 'red'], [18034006, 'red'], [18034008, 'red'], [18034010, 'red'], [18034012, 'red'], [18034002, 'blue']]);
const BOSS_AURAS = new Map([[16046701, 'purple'], [16046601, 'red']]);
const BOSS_SHOWS = new Map([[1801735, 'blue'], [1801730, 'purple']]);
const SHOW_START = new Set([1801720]);
const SHOW_OWNER = new Map([[1801735, 2330709], [1801730, 2330709], [1801720, 2330709]]);
const SHOW_MOST = 6;
const MECH_SHOW_MS = 5000;

const FULL_STOOD_MS = 60000;
const DEAD_KEEP_MS = 5000;

class Alerts {
  constructor(world, engine) {
    this.world = world;
    this.engine = engine;
    this.lowOn = true;
    this.below = 30;
    this.low = new Map();
    this.still = new Map();
    this.seq = 0;
    this.mechOn = true;
    this.mech = new Map();
    this.auraSeen = new Map();
    this.log = null;
    this.dead = new Map();
    this.selfId = 0;
    this.selfMax = new Map();
  }

  setOptions(o = {}) {
    this.lowOn = o.lowHp !== false;
    this.mechOn = o.mech !== false;
    if (!this.mechOn) { this.mech.clear(); this.auraSeen.clear(); }
    this.below = [20, 30, 40, 50].includes(o.lowHpBelow) ? o.lowHpBelow : 30;
    if (!this.lowOn) { this.low.clear(); this.still.clear(); }
  }

  group() {
    const ids = new Set(this.world.partyIds?.() || []);
    if (this.world.self?.id) ids.add(this.world.self.id);
    return ids;
  }

  onEvent(ev) {
    if (!ev) return false;
    const self = this.world.self?.id || 0;
    const ts = Number(ev.ts) || 0;
    const conn = this.world.connSeq || 0;
    if (this.connSeen !== conn) { this.connSeen = conn; for (const [id, d] of this.dead) if (d.conn !== conn) this.dead.delete(id); this.still.clear(); this.mech.clear(); this.auraSeen.clear(); }
    const zone = this.world.zoneEpoch || 0;
    if (this.zoneSeen !== zone) { this.zoneSeen = zone; this.still.clear(); this.low.clear(); this.mech.clear(); this.auraSeen.clear(); }
    const mech = this._mech(ev, ts, self);
    if (self !== this.selfId) { const was = this.selfId; this.selfId = self; if (was) for (const [id, d] of this.dead) if (id === was || d.conn !== conn || !(ts - d.ts <= DEAD_KEEP_MS)) this.dead.delete(id); }
    if (ev.t === 'death' && ev.id && this.group().has(ev.id)) { this.dead.set(ev.id, { ts, conn }); this.still.delete(ev.id); return mech; }
    if (ev.t === 'partyHp' && ev.id && Number.isFinite(ev.cur)) { if (ev.cur <= 0) { this.dead.set(ev.id, { ts, conn }); this.still.delete(ev.id); } else this.dead.delete(ev.id); return mech; }
    if (ev.t === 'hp' && ev.id && ev.id === self && Number.isFinite(ev.hp)) {
      if (ev.hp <= 0) { this.dead.set(ev.id, { ts, conn }); this.still.delete(ev.id); } else this.dead.delete(ev.id);
      const k = this._maxKey();
      if (k && ev.hp > (this.selfMax.get(k) || 0)) this.selfMax.set(k, ev.hp);
      return mech;
    }
    return mech;
  }

  _mech(ev, ts, self) {
    if (!this.mechOn) return false;
    if (ev.t === 'cast' && ev.actor && (BOSS_SHOWS.has(ev.skill) || SHOW_START.has(ev.skill))) {
      if (this.world.isPlayer?.(ev.actor)) return false;
      const key = `s:${ev.actor}`;
      const m = this.mech.get(key);
      if (SHOW_START.has(ev.skill)) { if (m) { this.mech.delete(key); return true; } return false; }
      const col = BOSS_SHOWS.get(ev.skill);
      if (m && m.use === ev.use && m.skill === ev.skill && ts - m.last < 300) return false;
      if (m && ts < m.until && m.cols.length < SHOW_MOST) {
        m.cols.push(col);
        Object.assign(m, { last: ts, use: ev.use, skill: ev.skill, until: ts + MECH_SHOW_MS });
        return true;
      }
      this.mech.set(key, { seq: ++this.seq, you: false, id: ev.actor, inst: null, show: true, owner: SHOW_OWNER.get(ev.skill) || 0, cols: [col], at: ts, until: ts + MECH_SHOW_MS, last: ts, use: ev.use, skill: ev.skill });
      return true;
    }
    if (ev.t === 'buff' && ev.target) {
      const you = ev.target === self && self ? YOU_AURAS.get(ev.effect) : null;
      if (you && this._same('you', self, ev.inst, you)) return false;
      if (you) { this.mech.set('you', { seq: ++this.seq, you: true, id: self, inst: ev.inst, cols: [you], at: ts, until: ts + MECH_SHOW_MS }); return true; }
      const col = BOSS_AURAS.get(ev.effect);
      if (!col || !this.world.mobs?.get(ev.target)?.code) return false;
      const dur = Number(ev.dur) > 0 ? Math.min(Number(ev.dur), MECH_SHOW_MS) : MECH_SHOW_MS;
      if (this._same(`b:${ev.target}`, ev.target, ev.inst, col)) return false;
      this.mech.set(`b:${ev.target}`, { seq: ++this.seq, you: false, id: ev.target, inst: ev.inst, cols: [col], at: ts, until: ts + dur });
      return true;
    }
    if (ev.t === 'buffEnd' && ev.target) {
      for (const [k, s] of this.auraSeen) if (s.id === ev.target && s.inst === ev.inst) this.auraSeen.delete(k);
      for (const [k, m] of this.mech) if (!m.show && m.id === ev.target && m.inst === ev.inst) { this.mech.delete(k); return true; }
      return false;
    }
    if ((ev.t === 'death' || ev.t === 'despawn' || ev.t === 'leave' || (ev.t === 'hp' && Number(ev.hp) <= 0)) && ev.id) {
      let changed = false;
      for (const [k, s] of this.auraSeen) if (s.id === ev.id) this.auraSeen.delete(k);
      for (const [k, m] of this.mech) if (m.id === ev.id) { this.mech.delete(k); changed = true; }
      return changed;
    }
    return false;
  }

  _same(key, id, inst, col) {
    const s = this.auraSeen.get(key);
    if (s && s.id === id && s.inst === inst && s.col === col) return true;
    this.auraSeen.set(key, { id, inst, col });
    return false;
  }

  _hp(id, now) {
    const h = this.engine.hpNow?.get(id);
    if (!(h && Number.isFinite(h.cur) && h.max > 0 && now - h.ts <= HP_STALE_MS)) return null;
    if (id !== this.world.self?.id) return h;
    const k = this._maxKey();
    const top = k ? this.selfMax.get(k) || 0 : 0;
    if (!(top > h.max)) return h;
    if (h.cur < h.max) this.fullAt = null;
    else if (this.fullAt?.max !== h.max || this.fullAt?.key !== k) this.fullAt = { max: h.max, since: now, key: k };
    if (this.fullAt?.max === h.max && this.fullAt?.key === k && now - this.fullAt.since >= FULL_STOOD_MS) { this.selfMax.set(k, h.max); return h; }
    return { ...h, max: top };
  }
  _who(id) {
    const w = this.world;
    const m = (w.party?.members || []).find((x) => x && w.charToEntity?.get?.(`${x.charId}/${x.serverId}`) === id);
    if (m) return `c:${m.charId}/${m.serverId}`;
    const n = w.playerName?.(id);
    return n ? `n:${n}@${w.serverOf?.(id) || 0}` : `i:${id}`;
  }
  _maxKey() {
    const name = this.world.self?.name;
    if (!name) return null;
    const server = this.world.serverOf?.(this.world.self?.id) || this.world.selfServer || 0;
    return `${server}|${name}`;
  }
  _pct(h) { return Math.max(0, Math.min(100, Math.floor((h.cur * 100) / h.max + 1e-9))); }

  update(now) {
    let changed = false;
    for (const [k, m] of this.mech) if (!(now < m.until)) { this.mech.delete(k); changed = true; }
    const group = this.group();
    if (this.lowOn) {
      for (const id of group) {
        const h0 = this._hp(id, now);
        const h = h0 && !this.dead.has(id) ? h0 : null;
        if (h && this.still.has(id)) { if (this.still.get(id) === h.cur) continue; this.still.delete(id); }
        const pct = h ? (h.cur / h.max) * 100 : NaN;
        const isLow = this.low.get(id);
        if (isLow && h && h.cur !== isLow.cur) { isLow.cur = h.cur; isLow.moved = now; }
        if (isLow && h && h.cur > 0 && pct < this.below + LOW_BACK && now - isLow.moved >= LOW_STILL_MS) {
          this.low.delete(id);
          this.still.set(id, h.cur);
          changed = true;
          this._say(id, h, now);
          continue;
        }
        if (h && h.cur > 0 && pct < this.below) {
          if (!isLow) { this.low.set(id, { seq: ++this.seq, since: now, pct: this._pct(h), cur: h.cur, moved: now }); changed = true; }
          else if (isLow.pct !== this._pct(h)) { isLow.pct = this._pct(h); changed = true; }
        } else if (isLow && (!h || h.cur <= 0 || pct >= this.below + LOW_BACK)) { this.low.delete(id); changed = true; }
        else if (isLow && h && isLow.pct !== this._pct(h)) { isLow.pct = this._pct(h); changed = true; }
      }
      for (const id of [...this.still.keys()]) if (!group.has(id)) this.still.delete(id);
      for (const id of [...this.low.keys()]) if (!group.has(id)) { this.low.delete(id); changed = true; }
    }
    const sig = this.list(now).map((r) => `${r.key}:${r.name || ''}`).join('|');
    if (sig !== this.namesSig) { this.namesSig = sig; changed = true; }
    return changed;
  }

  _say(id, h, now) {
    if (typeof this.log !== 'function') return;
    const who = id === this.world.self?.id ? 'you' : this.world.playerName?.(id) || `#${id}`;
    const raw = this.engine.hpNow?.get(id);
    const since = raw && Number.isFinite(raw.ts) ? `${((now - raw.ts) / 1000).toFixed(1)} s` : '?';
    try { this.log(`low HP alert: ${who} at ${this._pct(h)}% with no change for ${LOW_STILL_MS / 1000} s: put away (the game's last word on their HP ${since} ago, ${id === this.world.self?.id ? 'your HP' : 'party frames'})`); } catch {  }
  }

  list(now) {
    const name = (id) => (id === this.world.self?.id ? { you: true, name: this.world.playerName?.(id) || null } : { you: false, name: this.world.playerName?.(id) || null });
    const lows = [];
    for (const [id, l] of this.low) {
      const h = this._hp(id, now);
      if (!h) continue;
      lows.push({ key: `h${l.seq}`, seq: l.seq, kind: 'lowhp', who: this._who(id), eid: `i:${this.world.connSeq || 0}:${this.world.zoneEpoch || 0}:${id}`, ...name(id), cls: this.world.playerClass?.(id) || 0, pct: this._pct(h) });
    }
    lows.sort((a, b) => a.pct - b.pct || a.seq - b.seq);
    const mechs = [...this.mech.values()].filter((m) => now < m.until).sort((a, b) => b.seq - a.seq).map((m) => ({ key: `m${m.seq}`, seq: m.seq, kind: 'mech', you: m.you, name: m.you ? null : this.world.mobs?.get(m.id)?.name || (m.owner && this.world.gd?.npc?.(m.owner)?.n) || null, cols: [...m.cols], age: Math.max(0, now - m.at) }));
    return mechs.concat(lows.slice(0, LOW_MOST));
  }

  reset() {
    this.low.clear();
    this.still.clear();
    this.dead.clear();
    this.mech.clear();
    this.auraSeen.clear();
  }
}

module.exports = { Alerts };
