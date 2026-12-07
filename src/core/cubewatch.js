'use strict';

const LEVEL_M = 3;
const CARRY_MS = 1500;
const MOVING_MIN = 2;
const MOVING_MAX = 30;
const PAIR_MIN_MS = 200;
const PAIR_MAX_MS = 1500;
const FRESH_MS = 3000;
const STALE_MS = 60000;
const MAX_TRACKED = 200;
const RING_MOST = 12;
const { nodeAliases } = require('../shared/nodes');

const USE_M = 8;
const USE_DZ_M = 5;
const USE_POS_MS = 10000;
const USE_LATE_MS = 8000;
const USE_LATE_M = 10;
const BUSY_MS = 3000;

class CubeWatch {
  constructor(world, objects) {
    this.world = world;
    this.kinds = new Map();
    this.big = new Set();
    for (const [code, o] of Object.entries(objects?.objects || objects || {})) {
      if (/^\d+$/.test(code) && o && o.kind === 'cube') this.kinds.set(Number(code), String(o.name || 'Hidden cube'));
      if (/^\d+$/.test(code) && o && o.kind === 'cube' && o.big === true) this.big.add(Number(code));
    }
    this.odd = new Set();
    this.alias = nodeAliases(objects);
    this.busyAt = -Infinity;
    this.pending = [];
  }

  where(now) {
    const me = this.world.selfPos;
    if (!me) return null;
    const age = Math.max(0, now - me.at);
    let x = me.x, y = me.y;
    const z = me.z;
    let carried = false;
    const prev = this.world.selfPrev;
    const dt = prev ? me.at - prev.at : 0;
    if (prev && age > 0 && dt >= PAIR_MIN_MS && dt <= PAIR_MAX_MS) {
      const vx = (me.x - prev.x) / dt, vy = (me.y - prev.y) / dt;
      const speed = Math.hypot(vx, vy) * 10;
      const window = Math.min(CARRY_MS, dt);
      if (speed >= MOVING_MIN && speed <= MOVING_MAX && age <= window) {
        x += vx * age;
        y += vy * age;
        carried = true;
      }
    }
    return { x, y, z, age, carried };
  }

  _nearest(list, me) {
    const near = list.map((o) => ({ o, m: me ? Math.hypot(o.x - me.x, o.y - me.y) / 100 : null }));
    near.sort((a, b) => (a.m != null && b.m != null ? a.m - b.m : b.o.at - a.o.at));
    const { o, m } = near[0];
    const dz = me && me.z != null && Number.isFinite(o.z) ? (o.z - me.z) / 100 : null;
    const old = !!me && !me.carried && me.age > FRESH_MS;
    return {
      id: o.id, count: list.length,
      m: m != null ? Math.round(Math.min(m, 999)) : null,
      dz: dz != null ? Math.round(dz) : null,
      level: dz != null && Math.abs(dz) < LEVEL_M,
      age: old && me.age <= STALE_MS ? Math.floor(me.age / 1000) : null,
      stale: !me || (!me.carried && me.age > STALE_MS),
    };
  }

  state(now, big) {
    if (!this.kinds.size || this.world.isArriving?.(now)) return null;
    const list = [];
    for (const o of this.world.objects.values()) if (this.kinds.has(o.code) && (big == null || this.big.has(o.code) === big)) list.push(o);
    if (!list.length) return null;
    const s = this._nearest(list, this.where(now));
    const code = this.world.objects.get(s.id)?.code || 0;
    return { id: s.id, code, name: this.kinds.get(code) || 'Hidden cube', ...(this.big.has(code) ? { big: true } : {}), ...s };
  }

  oddThing(ev) {
    if (!ev || ev.t !== 'object' || !Number.isInteger(ev.code) || this.kinds.has(ev.code) || this.odd.has(ev.code)) return 0;
    const c = ev.code;
    if (!((c >= 1301190 && c <= 1301210) || (c >= 1301440 && c <= 1301499) || (c >= 1200030 && c <= 1200049))) return 0;
    if (this.odd.size >= 200) return 0;
    this.odd.add(c);
    return c;
  }

  _want(codes, ok) {
    return [...new Set((Array.isArray(codes) ? codes : []).filter((c) => Number.isInteger(c) && ok(c)).map((c) => this.alias.get(c) ?? c))].slice(0, MAX_TRACKED);
  }

  tracked(now, codes, skipCubes = false) {
    const want = this._want(codes, (c) => !(skipCubes && this.kinds.has(c)));
    if (!want.length || this.world.isArriving?.(now)) return [];
    const by = new Map(want.map((c) => [c, []]));
    for (const o of this.world.objects.values()) by.get(this.alias.get(o.code) ?? o.code)?.push(o);
    const me = this.where(now);
    return want.filter((c) => by.get(c).length).map((c) => ({ code: c, ...this._nearest(by.get(c), me) }));
  }

  radar(now, codes, cubes = true, most = RING_MOST) {
    const want = this._want(codes, (c) => !this.kinds.has(c));
    const cubeOn = (code) => (cubes && typeof cubes === 'object' ? (this.big.has(code) ? cubes.big : cubes.small) !== false : !!cubes);
    const slot = new Map(want.map((c, i) => [c, i]));
    const me = this.where(now);
    const list = [];
    for (const o of this.world.isArriving?.(now) ? [] : this.world.objects.values()) {
      const cube = this.kinds.has(o.code);
      const code = this.alias.get(o.code) ?? o.code;
      const n = slot.has(code) ? slot.get(code) : -1;
      if (!(cube && cubeOn(o.code)) && n < 0) continue;
      list.push({ id: o.id, code, cube, ...(cube && this.big.has(o.code) ? { big: true } : {}), n: cube ? -1 : n, x: o.x, y: o.y, z: Number.isFinite(o.z) ? o.z : null });
    }
    if (me) list.sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y));
    const sp = this.world.selfPos;
    const fix = sp && Number.isFinite(sp.x) && Number.isFinite(sp.y) ? { x: sp.x, y: sp.y, z: sp.z ?? null, at: sp.at } : null;
    const tp = this.world.lastTeleport > 0 ? this.world.lastTeleport : null;
    return { me: me && { x: me.x, y: me.y, z: me.z ?? null, at: sp?.at ?? null, age: Math.round(me.age), carried: me.carried }, things: list.slice(0, most), fix, tp, map: this.world.mapInferred ? 0 : this.world.mapId || 0 };
  }

  _near(o, me, maxM) {
    if (!me) return false;
    if (Math.hypot(o.x - me.x, o.y - me.y) / 100 > maxM) return false;
    return !(me.z != null && Number.isFinite(o.z) && Math.abs(o.z - me.z) / 100 > USE_DZ_M);
  }

  _used(o, at) {
    return { code: o.code, kind: o.kind, at, map: this.world.mapId || 0 };
  }

  onEvent(ev) {
    const w = this.world;
    if (!ev) return null;
    if (ev.t === 'newconn' || ev.t === 'zone') { this.pending = []; if (ev.t === 'newconn') this.busyAt = -Infinity; return null; }
    const self = w.self.id;
    if (!self) return null;
    if (ev.t === 'dmg' || ev.t === 'dot') {
      const mob = (id) => !!id && (!!w.mobs.get(id)?.code || w._tough?.(id)) && !w.summonOwner.has(id);
      const mine = ev.actor === self || (!!ev.actor && w.summonOwner.get(ev.actor) === self);
      if (ev.actor !== ev.target && ((mine && mob(ev.target)) || (ev.target === self && mob(ev.actor)))) this.busyAt = ev.ts;
      return null;
    }
    if (ev.t === 'gone') {
      const o = w.lastGone;
      if (!o || o.id !== ev.id || o.goneAt !== ev.ts || o.why !== 4) return null;
      if (ev.ts - this.busyAt < BUSY_MS) return null;
      const me = w.selfPos;
      if (me && ev.ts - me.at <= USE_POS_MS && me.at <= ev.ts + 1000 && this._near(o, me, USE_M)) return [this._used(o, ev.ts)];
      this.pending.push({ o, at: ev.ts });
      if (this.pending.length > 20) this.pending.shift();
      return null;
    }
    if (this.pending.length && (ev.t === 'buff' || ev.t === 'cast') && w.selfPos && w.selfPos.at === ev.ts) {
      const me = w.selfPos;
      const out = [];
      const wait = [];
      for (const p of this.pending) {
        if (!me || me.at < p.at) { wait.push(p); continue; }
        if (me.at - p.at <= USE_LATE_MS && this._near(p.o, me, USE_LATE_M)) out.push(this._used(p.o, p.at));
      }
      this.pending = wait;
      return out.length ? out : null;
    }
    return null;
  }

  reset() {
    this.busyAt = -Infinity;
    this.pending = [];
  }
}

module.exports = { CubeWatch };
