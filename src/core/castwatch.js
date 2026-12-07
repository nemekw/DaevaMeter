'use strict';

const { CLASSES } = require('./gamedata');

const SLACK_MS = 1000;
const HIT_MS = 3500;
const SHOW_DONE_MS = 900;
const KEEP = Infinity;
const SHARED_MOST = 30000;
const SHARED_AGREE = 3;
const NAMES = 8;
const youKey = (name, server) => (!name ? null : Number.isInteger(server) && server >= 1000 && server <= 2999 ? `${name}@${server}` : name);
const BOSS_HP = 500000;
const HELPER_MS = 3000;
const FOUGHT_MIN = 10000;
const FOUGHT_SHARE = 0.05;
const FOUGHT_KEEP = 512;
const BOSS_THERE_MS = 60000;
const LAND_KEEP = 6;
const LAND_N = 3;
const LAND_SPREAD = 200;
const LAND_MIN = 150;
const LAND_EARLY = 100;
const LAND_PAIR = 100;
const MOVE_AGAIN_MS = 5000;
const USES = 256;
const TWINS_MS = 300;
const SHORT_MS = 900;
const ALWAYS_SHOW = new Set([1606371]);
const ALWAYS_HOLD_MS = 1500;
const EVERY_R = 3000;
const EVERY_FRESH_MS = 5000;
const EVERY_SPARE = 500;
const AUTO_YOU_MS = 1500;
const LONG_USE_MS = 12000;
const END_SLACK_MS = 300;
const LATE_HITS_MS = 1000;
const BREAK_MIN_MS = 4000;
const BREAK_NEAR_MS = 600;
const BAR_GAP_MS = 3000;
const REFILL_MS = 10000;
const KNOWN_WIPES = new Set([1800141, 1800655]);
const TAINTED = new Set([1604480]);
const DIED_OF_MS = 1500;
const DIED_WITH_MS = 300;
const HIT_GAP_MS = 150;
const HITS_MOST = 5;
const MARK_SEEN = 2;
const MARK_USES = 30;
const MARK_SPLIT = 120;
const MARK_PTS = 160;
const MARKS_KEEP = 12;
const MARK_LAST = 7;
const MARK_SAME = 50;
const kin = (a, b) => a === b || Math.floor(a / 10) === Math.floor(b / 10);

class CastWatch {
  constructor(world, engine, gd, saved = null) {
    this.world = world;
    this.engine = engine;
    this.gd = gd;
    this.casts = new Map();
    this.uses = [];
    this.learned = new Map();
    this.shared = new Map();
    this.sharedWipes = new Set();
    this.seq = 0;
    this.tpAt = -Infinity;
    this.tpSeq = 0;
    this.useN = 0;
    this.tpUseN = 0;
    this.dirty = false;
    this.unsaved = false;
    this.show = 'all';
    this.lands = false;
    this.most = 2;
    this.movedAt = new Map();
    this.bars = new Map();
    this.hitLog = new Map();
    this.deaths = new Map();
    this.foughtBy = new Map();
    this.epoch = world.zoneEpoch || 0;
    if (saved && typeof saved === 'object' && saved.skills && typeof saved.skills === 'object') {
      for (const [k, v] of Object.entries(saved.skills).slice(-KEEP)) {
        if (!/^\d+:\d+$/.test(k) || !v || typeof v !== 'object') continue;
        const you = {};
        for (const [n, d] of Object.entries(v.you || {}).slice(0, NAMES)) if (typeof n === 'string' && n.length <= 40 && Number.isFinite(d) && d > 0) you[n] = Math.round(d);
        const count = (x) => (Number.isFinite(x) && x > 0 ? Math.min(100000, Math.round(x)) : 0);
        const land = Array.isArray(v.land) ? v.land.filter((x) => Number.isFinite(x) && Math.abs(x) <= LONG_USE_MS) .slice(-LAND_KEEP).map(Math.round) : [];
        const landKnown = Number.isFinite(v.landKnown) && v.landKnown >= LAND_MIN && v.landKnown <= LONG_USE_MS ? Math.round(v.landKnown) : 0;
        const hits = Array.isArray(v.hits) ? v.hits.filter(Array.isArray).slice(-LAND_KEEP).map((h) => h.filter((x) => Number.isFinite(x) && Math.abs(x) <= LONG_USE_MS + 5000).slice(0, 8).map(Math.round)).filter((h) => h.length) : [];
        const marks = CastWatch.readMarks(v, hits);
        if (!(Number(saved.fixed) >= 1) && TAINTED.has(Number(k.split(':')[1]))) {
          this.learned.set(k, { you: {}, any: 0, n: 0, ms: Number.isFinite(v.ms) ? Math.round(v.ms) : 0, wide: 0, single: 0, seen: count(v.seen), ...(count(v.brk) ? { brk: count(v.brk) } : {}) });
          this.unsaved = true;
          continue;
        }
        this.learned.set(k, { you, any: saved.version === 2 && Number.isFinite(v.any) && v.any > 0 ? Math.round(v.any) : 0, n: Number.isFinite(v.n) ? Math.min(100000, Math.round(v.n)) : 0, ms: Number.isFinite(v.ms) ? Math.round(v.ms) : 0, wide: count(v.wide), single: count(v.single), seen: count(v.seen), ...(land.length ? { land } : {}), ...(landKnown ? { landKnown } : {}), ...(count(v.brk) ? { brk: count(v.brk) } : {}), ...(count(v.wipe) ? { wipe: count(v.wipe) } : {}), ...(hits.length ? { hits } : {}), ...(marks.marks.length || marks.pts.length ? marks : {}), ...(count(v.thrown) ? { thrown: count(v.thrown) } : {}), ...(count(v.plain) ? { plain: count(v.plain) } : {}), ...(v.fix2 ? { fix2: 1 } : {}) });
      }
    }
  }

  export() {
    return { version: 2, fixed: 1, skills: Object.fromEntries([...this.learned].slice(-KEEP)) };
  }

  isBoss(id) {
    const w = this.world;
    const m = w.mobs.get(id);
    if (!m || m.dummy || (w.isSummon ? w.isSummon(id) : (w.summonOwner.has(id) || w.summonSpawns?.has(id))) || this._player(id)) return false;
    if (m.boss) return true;
    const enc = this.engine.current?.active ? this.engine.current : null;
    if (enc?.bossIds?.has(id)) return true;
    if (m.stagger) return true;
    if (!(m.code && this.gd.npc?.(m.code))) return Math.max(Number(m.maxHp) || 0, Number(m.hp) || 0) >= BOSS_HP;
    return !!m.name && this._bossThere(m.name, this.world.now || 0);
  }

  _ownBoss(id) {
    const m = this.world.mobs.get(id);
    if (!m || m.dummy || !this.isBoss(id)) return false;
    const enc = this.engine.current?.active ? this.engine.current : null;
    return !!(m.boss || m.stagger || enc?.bossIds?.has(id));
  }

  _bossThere(name, now) {
    const v = `${this.world.zoneEpoch || 0}:${this.world.version}`;
    if (this._bossesAt !== v || !this._bosses) {
      const by = new Map();
      for (const b of this.world.mobs.values()) if (b.boss && b.code && b.name) { const a = by.get(b.name); if (a) a.push(b); else by.set(b.name, [b]); }
      this._bossesAt = v;
      this._bosses = by;
    }
    const seen = this.world.seenAt;
    return (this._bosses.get(name) || []).some((b) => !b.dead && Math.max(Number(b.hpAt) || 0, Number(seen?.get(b.id)) || 0) >= now - BOSS_THERE_MS);
  }

  _player(id) {
    const p = this.world.players.get(id);
    return !!p && (!!p.name || ((p.cls || 0) > 0 && !p.clsWeak));
  }

  shows(id, target = 0, ms = 0, skill = 0) {
    if (this.isBoss(id)) return true;
    if (this._helper(id) && !this.gd.npcTrap?.(skill) && (ms >= HELPER_MS || this._hitsAround(id, skill))) return true;
    return false;
  }

  _helper(id) {
    const enc = this._bossFightOf(id);
    return !!enc && !this._fought(id);
  }
  _add(id) {
    const enc = this._bossFightOf(id);
    return !!enc && !this.isBoss(id) && this._fought(id);
  }
  _bossFightOf(id) {
    const w = this.world;
    const m = w.mobs.get(id);
    if (!m || !m.code || m.dummy || this._player(id) || (w.isSummon ? w.isSummon(id) : (w.summonOwner.has(id) || w.summonSpawns?.has(id)))) return null;
    const enc = this.engine.current?.active ? this.engine.current : null;
    return enc && enc.bossIds?.size ? enc : null;
  }
  _fought(id) {
    const r = this.foughtBy.get(id);
    const m = this.world.mobs.get(id);
    if (!r || !m || r.code !== m.code || r.dmg < FOUGHT_MIN) return false;
    const max = Math.max(Number(m.maxHp) || 0, Number(m.hp) || 0);
    return !(max > 0) || r.dmg >= max * FOUGHT_SHARE;
  }
  _noteFought(ev) {
    const w = this.world;
    if (ev.t === 'spawn') {
      const r = this.foughtBy.get(ev.id);
      if (r && r.code !== (w.mobs.get(ev.id)?.code || ev.code)) { this._retire(ev.id, r.dmg >= FOUGHT_MIN); this.foughtBy.delete(ev.id); }
      return;
    }
    if (ev.t === 'death' || ev.t === 'despawn') {
      this._retire(ev.id, this._add(ev.id));
      this.foughtBy.delete(ev.id);
      return;
    }
    if ((ev.t !== 'dmg' && ev.t !== 'dot') || !(Number(ev.dmg) > 0)) return;
    const m = w.mobs.get(ev.target);
    if (!m?.code) return;
    const own = w.resolve ? w.resolve(ev.actor) : ev.actor;
    if (w.mobs.get(own)?.code) return;
    const g = w.groupIds?.();
    if (g && !g.has(own)) return;
    let r = this.foughtBy.get(ev.target);
    if (r) this.foughtBy.delete(ev.target);
    if (!r || r.code !== m.code) r = { code: m.code, dmg: 0 };
    r.dmg += Number(ev.dmg);
    this.foughtBy.set(ev.target, r);
    if (this.foughtBy.size > FOUGHT_KEEP) this.foughtBy.delete(this.foughtBy.keys().next().value);
  }
  _retire(id, add) {
    for (const [k, c] of this.casts) if (c.actor === id && !c.isBoss && !c.brk && (add || c.add)) { this.casts.delete(k); this.dirty = true; }
  }
  _hitsAround(id, skill) {
    const key = `${this.world.mobs.get(id)?.code || 0}:${skill}`;
    const l = this.learned.get(key);
    return (!!l && (l.wide || 0) > 0 && (l.any || 0) > 0) || this.sharedArea(key, l);
  }

  setShared(skills) {
    const out = new Map();
    const ok = (x) => Number.isInteger(x) && x >= -2000 && x <= LONG_USE_MS + 5000;
    for (const [k, v] of Object.entries(skills && typeof skills === 'object' ? skills : {})) {
      if (out.size >= SHARED_MOST || !/^\d{1,9}:\d{1,10}$/.test(k) || !v || typeof v !== 'object') continue;
      const m = (Array.isArray(v.m) ? v.m : []).filter((p) => Array.isArray(p) && ok(p[0]) && Number.isInteger(p[1]) && p[1] >= SHARED_AGREE).slice(0, MARKS_KEEP).map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0]);
      const s = { ...(m.length ? { m } : {}), ...(ok(v.l) && v.l >= LAND_MIN ? { l: v.l } : {}), ...(v.a === 1 ? { a: 1 } : {}), ...(v.x === 1 ? { x: 1 } : {}) };
      if (Object.keys(s).length) out.set(k, s);
    }
    this.shared = out;
    this.sharedWipes = new Set([...out].filter(([, s]) => s.x === 1).map(([k]) => Number(k.split(':')[1])));
    for (const c of this.casts.values()) {
      if (!c.shared) continue;
      const k = `${c.code || 0}:${c.skill}`;
      const lt = this._landingOf(k, c.skill, this.learned.get(k));
      c.land = lt.land ?? null;
      if (lt.hits?.length) c.hits = lt.hits; else delete c.hits;
      if (!lt.shared) delete c.shared;
    }
    this.dirty = true;
    return out.size;
  }
  static knowsLanding(l) {
    return !!l && (CastWatch.agreed(l.land) != null || Number.isFinite(l.landKnown) || (Array.isArray(l.marks) && l.marks.some((m) => Array.isArray(m) && m[1] >= MARK_SEEN)));
  }
  _landingOf(key, skill, l) {
    const cap = this._cap(skill, l);
    const own = CastWatch.landing(l, cap);
    if (own.land != null || own.hits?.length || CastWatch.knowsLanding(l)) return own;
    const kin = this._kinLanding(key, skill);
    if (kin) return kin;
    const s = this.shared?.get(key);
    if (!s || (!s.m && !s.l)) return own;
    const marks = (s.m || []).map(([at, n]) => [at, n, 1, [at]]);
    if (cap == null && marks.length >= 2 && marks.length <= HITS_MOST) {
      const at = [...new Set(marks.map((m) => (m[0] < LAND_MIN ? 0 : m[0])))].sort((a, b) => a - b);
      if (at.length >= 2 && at[at.length - 1] >= LAND_MIN) return { land: at[at.length - 1], hits: at, shared: true };
    }
    return { ...CastWatch.landing({ marks, ...(s.l ? { landKnown: s.l } : {}) }, cap), shared: true };
  }
  sharedArea(key, l) {
    return !(l && ((l.wide || 0) > 0 || (l.single || 0) > 0)) && this.shared?.get(key)?.a === 1;
  }

  _learn(key) {
    let l = this.learned.get(key);
    if (l) this.learned.delete(key);
    else l = { you: {}, any: 0, n: 0, ms: 0, wide: 0, single: 0, seen: 0 };
    this.learned.set(key, l);
    if (this.learned.size > KEEP) this._forget(key);
    return l;
  }

  _forget(keep) {
    for (const [k, l] of this.learned) if (k !== keep && CastWatch.bare(l)) { this.learned.delete(k); return; }
    for (const k of this.learned.keys()) if (k !== keep) { this.learned.delete(k); return; }
  }

  _kinLanding(key, skill) {
    const code = Number(key.split(':')[0]);
    const name = code ? this.gd.npc?.(code)?.n : null;
    if (!name) return null;
    const tail = `:${skill}`;
    let timed = null, atOnce = null;
    for (const [k, l] of this.learned) {
      if (k === key || !k.endsWith(tail)) continue;
      const c = Number(k.slice(0, -tail.length));
      if (!c || c === code || this.gd.npc?.(c)?.n !== name) continue;
      const lt = CastWatch.landing(l, this._cap(skill, l));
      if (lt.land != null || lt.hits?.length) timed = lt;
      else if (CastWatch.agreed(l.land) != null) atOnce = lt;
    }
    return timed || atOnce;
  }

  onEvent(ev) {
    this._zone();
    if (this.casts.size && ((['hp', 'partyHp'].includes(ev.t) && ev.id === this.world.self.id)
      || (['dmg', 'dot', 'heal'].includes(ev.t) && ev.target === this.world.self.id))) this.dirty = true;
    this._noteFought(ev);
    const who = ev.t === 'dmg' || ev.t === 'dot' ? ev.target : ['hp', 'spawn', 'death', 'despawn'].includes(ev.t) ? ev.id : 0;
    if (who && this.casts.size) {
      for (const c of this.casts.values()) {
        if (c.actor !== who || c.isBoss || c.brk) continue;
        const add = this._add(who);
        if (add !== !!c.add) { c.add = add; this.dirty = true; }
      }
    }
    switch (ev.t) {
      case 'windup': {
        if (!this.shows(ev.actor, ev.target, ev.ms, ev.skill)) {
          if (this._helper(ev.actor)) {
            const k = `${this.world.mobs.get(ev.actor)?.code || 0}:${ev.skill}`;
            this._learn(k).ms = ev.ms;
            this._use(ev.actor, k, ev.skill, ev.ts, ev.ts + ev.ms + HIT_MS, ev.target || 0, ev.ts + ev.ms);
            this.unsaved = true;
          } else if (this._add(ev.actor)) {
            const u = this._use(ev.actor, `${this.world.mobs.get(ev.actor)?.code || 0}:${ev.skill}`, ev.skill, ev.ts, ev.ts + ev.ms + HIT_MS, ev.target || 0, ev.ts + ev.ms);
            u.noLearn = true;
          }
          return;
        }
        const m = this.world.mobs.get(ev.actor);
        const code = m?.code || 0;
        const key = `${code}:${ev.skill}`;
        const l = this._learn(key);
        l.ms = ev.ms;
        this.unsaved = true;
        const lt0 = this._landingOf(key, ev.skill, l);
        const { land, hits } = lt0;
        const prev = this.casts.get(ev.actor);
        if (prev && this._landing(prev, ev.ts)) this.casts.set(`land:${prev.seq}`, prev);
        else if (prev && prev.brk && prev.state === 'cast' && ev.ts < prev.start + prev.ms) this.casts.set(`brk:${ev.actor}`, prev);
        const c = { seq: ++this.seq, actor: ev.actor, code, boss: m?.name || null, isBoss: this.isBoss(ev.actor), skill: ev.skill, start: ev.ts, ms: ev.ms, target: ev.target || 0, state: 'cast', end: 0, land, ...(hits ? { hits } : {}), ...(lt0.shared ? { shared: true } : {}) };
        this.casts.set(ev.actor, c);
        this._use(ev.actor, key, ev.skill, ev.ts, ev.ts + ev.ms + HIT_MS, ev.target || 0, ev.ts + ev.ms);
        const bar = this.bars.get(ev.actor);
        if (bar && ev.ms >= BREAK_MIN_MS && ev.ts - bar.up <= BREAK_NEAR_MS && ev.ts >= bar.up) this._breakCheck(c);
        this.dirty = true;
        break;
      }
      case 'cast': {
        if (!ev.skill) break;
        const c = this.casts.get(ev.actor);
        if (c && c.state === 'cast' && c.skill === ev.skill && ev.ts >= c.start) { c.state = 'out'; c.end = ev.ts; this.dirty = true; this._claim(ev, c); break; }
        const k = this.casts.get(`brk:${ev.actor}`);
        if (k && k.state === 'cast' && k.skill === ev.skill && ev.ts >= k.start) { k.state = 'out'; k.end = ev.ts; this.dirty = true; this._claim(ev, k); break; }
        this._instant(ev);
        break;
      }
      case 'stagger': {
        const b = this.bars.get(ev.id);
        const using = ev.st !== 0;
        const up = ev.cur >= ev.max && using && (!b || !b.using || (ev.ts - b.at > BAR_GAP_MS && !(ev.ts - b.broke < REFILL_MS)));
        this.bars.set(ev.id, { cur: ev.cur, max: ev.max, at: ev.ts, using, up: up ? ev.ts : (b ? b.up : -Infinity), broke: b ? b.broke : -Infinity });
        if (this.bars.size > 64) this.bars.delete(this.bars.keys().next().value);
        for (const c of [this.casts.get(ev.id), this.casts.get(`brk:${ev.id}`)]) {
          if (!c || c.state !== 'cast') continue;
          if (up && !c.brk && c.ms >= BREAK_MIN_MS && Math.abs(ev.ts - c.start) <= BREAK_NEAR_MS) this._breakCheck(c);
          if (c.brk) this.dirty = true;
        }
        break;
      }
      case 'skillEnd': {
        for (const u of this.uses) if (u.actor === ev.actor && u.skill === ev.skill && u.ended == null && u.nos.has(ev.seq)) u.ended = ev.ts;
        break;
      }
      case 'dmg':
      case 'dot': {
        const u = this._useOf(ev);
        const mine = this.world.isPlayer(ev.target) && !!this.world.groupIds()?.has(ev.target);
        if (u && ev.t === 'dmg' && this.world.isPlayer(ev.target) && this.gd.npcThrow?.(ev.skill)) u.thrown = true;
        if (u && ev.t === 'dmg' && this.world.isPlayer(ev.target) && this.gd.npcTravel?.(ev.skill)) u.travel = true;
        if (mine) this._note(this.hitLog, ev.target, { ts: ev.ts, u: u || null }, 128);
        if (u && u.brk && mine && ev.ts >= u.end - LAND_EARLY) (u.big ||= new Map()).set(ev.target, Math.max(u.big.get(ev.target) || 0, ev.dmg));
        if (u && this.world.isPlayer(ev.target)) {
          if (mine) u.hits.set(ev.target, (u.hits.get(ev.target) || 0) + ev.dmg);
          if (ev.t === 'dmg' && u.players.size < 8) u.players.add(ev.target);
        }
        if (ev.t === 'dmg' && this.world.isPlayer(ev.target)) this._landed(ev);
        break;
      }
      case 'staggerBreak':
      case 'death': {
        for (const c of [this.casts.get(ev.id), this.casts.get(`brk:${ev.id}`)]) {
          if (!c || c.state !== 'cast') continue;
          c.state = 'stopped';
          c.end = ev.ts;
          if (ev.t === 'staggerBreak' && c.brk) c.broken = true;
          const u = c.brk ? this._useOfCast(c) : null;
          if (u) u.stopped = true;
          this.dirty = true;
        }
        const b = this.bars.get(ev.id);
        if (b && ev.t === 'staggerBreak') { b.cur = 0; b.broke = ev.ts; }
        if (ev.t === 'death' && this.world.groupIds()?.has(ev.id)) this._note(this.deaths, ev.id, ev.ts, 8);
        break;
      }
      case 'zone':
        this.tpAt = ev.ts;
        this.tpSeq = this.seq;
        this.tpUseN = this.useN;
        break;
      case 'newconn':
        this.reset();
        break;
      default:
        break;
    }
  }

  reset() {
    this.epoch = this.world.zoneEpoch || 0;
    this._bosses = null;
    this.tpAt = -Infinity;
    this.casts.clear();
    this.uses.length = 0;
    this.bars.clear();
    this.hitLog.clear();
    this.deaths.clear();
    this.foughtBy.clear();
    this.dirty = true;
  }

  _breakCheck(c) {
    c.brk = true;
    const l = this._learn(`${c.code}:${c.skill}`);
    l.brk = Math.min(100000, (l.brk || 0) + 1);
    const u = this._useOfCast(c);
    if (u) u.brk = true;
    this.unsaved = true;
    this.dirty = true;
  }

  _wipes(skill) {
    let wipe = KNOWN_WIPES.has(skill) ? 1 : 0;
    const end = `:${skill}`;
    for (const [k, l] of this.learned) if (k.endsWith(end)) wipe += l.wipe || 0;
    if (this.sharedWipes?.has(skill)) wipe += 1;
    return wipe;
  }

  _use(actor, key, skill, from, to, target = 0, end = from, instant = false) {
    const u = { actor, key, skill, from, to, target, end, first: null, hits: new Map(), players: new Set(), nos: new Set(), n: ++this.useN, ...(instant ? { instant: true } : {}) };
    this.uses.push(u);
    if (this.uses.length > USES) this.uses.splice(0, this.uses.length - USES);
    return u;
  }

  _claim(ev, c = null) {
    const own = c ? this._useOfCast(c) : null;
    if (own) {
      if (Number.isInteger(ev.use)) own.nos.add(ev.use);
      own.out = true;
      return true;
    }
    const after = !!this.gd.npcAfter?.(ev.skill);
    for (const out of [true, false]) {
      for (let i = this.uses.length - 1; i >= 0; i--) {
        const u = this.uses[i];
        if (after && !(Number.isInteger(ev.use) && u.nos.has(ev.use))) continue;
        if (u.actor !== ev.actor || u.instant || !kin(u.skill, ev.skill) || ev.ts < u.from || ev.ts > this._until(u) || (out && ev.ts < u.end - LAND_EARLY)) continue;
        if (Number.isInteger(ev.use)) u.nos.add(ev.use);
        return true;
      }
    }
    return false;
  }

  _note(map, id, x, most) {
    const ts = typeof x === 'number' ? x : x.ts;
    const list = (map.get(id) || []).filter((y) => (typeof y === 'number' ? y : y.ts) >= ts - 10000);
    list.push(x);
    if (list.length > most) list.splice(0, list.length - most);
    map.set(id, list);
    if (map.size > 64) map.delete(map.keys().next().value);
  }

  _useOfCast(c) {
    for (let i = this.uses.length - 1; i >= 0; i--) {
      const u = this.uses[i];
      if (u.actor === c.actor && !u.instant && u.skill === c.skill && u.from === c.start) return u;
    }
    return null;
  }

  _byNumber(ev) {
    if (!Number.isInteger(ev.use)) return undefined;
    for (let i = this.uses.length - 1; i >= 0; i--) {
      const u = this.uses[i];
      if (u.actor === ev.actor && u.nos.has(ev.use) && ev.ts >= u.from && ev.ts <= this._until(u)) return u;
    }
    return undefined;
  }

  _until(u) {
    if (u.instant || !u.nos.size || u.closed) return u.to;
    const cap = u.end + LONG_USE_MS;
    if (u.ended != null) return Math.max(u.to, Math.min(cap, u.ended + END_SLACK_MS));
    return u.first != null ? Math.max(u.to, u.first > u.to ? Math.min(cap, u.first + LATE_HITS_MS) : 0) : Math.max(u.to, cap);
  }

  _instant(ev) {
    const w = this.world;
    if (ALWAYS_SHOW.has(ev.skill) && this._ownBoss(ev.actor)) {
      const aimed = ev.target && ev.target !== ev.actor && (ev.target === w.self?.id || w.groupIds?.()?.has(ev.target));
      this._move(ev, aimed ? ev.target : 0, true);
      return;
    }
    if (this._claim(ev)) return;
    const after = !!this.gd.npcAfter?.(ev.skill);
    if ((!ev.target || ev.target === ev.actor) && this._ownBoss(ev.actor) && !this.gd.isPlayerSkill?.(ev.skill)) { if (after) this._afterUse(ev); else this._move(ev); return; }
    if (!ev.target || ev.target === ev.actor || !w.isPlayer(ev.target) || !this.shows(ev.actor, ev.target)) return;
    if (after) { this._afterUse(ev); return; }
    const m = w.mobs.get(ev.actor);
    const code = m?.code || 0;
    const key = `${code}:${ev.skill}`;
    const l = this._learn(key);
    this.unsaved = true;
    const nm = this.gd.monsterSkillName(ev.skill);
    const basic = this.gd.npcBasic?.(ev.skill) ?? null;
    const move = basic != null ? !basic && !this.gd.npcAfter(ev.skill) : !!nm && nm !== 'Attack' && CastWatch.area(l);
    if (move && this._ownBoss(ev.actor) && !this.gd.isPlayerSkill?.(ev.skill)) { this._move(ev, ev.target); return; }
    const u = this._use(ev.actor, key, ev.skill, ev.ts, ev.ts + HIT_MS, ev.target, ev.ts, true);
    if (Number.isInteger(ev.use)) u.nos.add(ev.use);
    const lt = this._landingOf(key, ev.skill, l);
    if (!this.lands || !lt.land) return;
    const self = w.self?.id;
    const k = `auto:${ev.actor}:${ev.skill}`;
    const prev = this.casts.get(k);
    if (prev && ev.ts >= prev.end) {
      const atYou = !!self && ev.target === self;
      if (atYou || prev.target !== self || ev.ts - (prev.youAt || 0) > AUTO_YOU_MS) prev.target = ev.target;
      if (atYou) prev.youAt = ev.ts;
      prev.start = ev.ts; prev.end = ev.ts;
      const { land, hits } = lt;
      prev.land = land;
      if (hits) prev.hits = hits; else delete prev.hits;
      if (lt.shared) prev.shared = true; else delete prev.shared;
      this.dirty = true;
      return;
    }
    const seq = ++this.seq;
    this.casts.set(k, { seq, actor: ev.actor, code, boss: m?.name || null, isBoss: this.isBoss(ev.actor), skill: ev.skill, start: ev.ts, ms: 0, target: ev.target, state: 'out', end: ev.ts, ...lt, auto: true, youAt: self && ev.target === self ? ev.ts : 0 });
    this.dirty = true;
  }

  _afterUse(ev) {
    const key = `${this.world.mobs.get(ev.actor)?.code || 0}:${ev.skill}`;
    const u = this._use(ev.actor, key, ev.skill, ev.ts, ev.ts + HIT_MS, ev.target || 0, ev.ts, true);
    u.noLearn = true;
    if (Number.isInteger(ev.use)) u.nos.add(ev.use);
  }

  _move(ev, target = 0, always = false) {
    const m = this.world.mobs.get(ev.actor);
    const code = m?.code || 0;
    const key = `${code}:${ev.skill}`;
    const l = this._learn(key);
    this.unsaved = true;
    const u = this._use(ev.actor, key, ev.skill, ev.ts, ev.ts + HIT_MS, target, ev.ts, true);
    if (Number.isInteger(ev.use)) u.nos.add(ev.use);
    if (!always && !this.gd.monsterSkillName(ev.skill) && !(l.any > 0)) return;
    const enc = this.engine.current?.active ? this.engine.current : null;
    if (!enc || !(enc.targets.has(ev.actor) || enc.bossIds?.has(ev.actor))) return;
    if (!always && this.gd.npcAfter?.(ev.skill)) return;
    const lt = this._landingOf(key, ev.skill, l);
    if (!always && (!this.lands || !lt.land)) return;
    const last = this.movedAt.get(key);
    if (last != null && ev.ts - last < MOVE_AGAIN_MS && ev.ts >= last) return;
    this.movedAt.set(key, ev.ts);
    if (this.movedAt.size > 200) this.movedAt.delete(this.movedAt.keys().next().value);
    const seq = ++this.seq;
    this.casts.set(`move:${seq}`, { seq, actor: ev.actor, code, boss: m?.name || null, isBoss: true, skill: ev.skill, start: ev.ts, ms: 0, target, state: 'out', end: ev.ts, ...lt, move: true, ...(always ? { always: true, hold: ALWAYS_HOLD_MS } : {}) });
    this.dirty = true;
  }

  _hold(c) {
    return c.hold > 0 && c.state === 'out' && !(this.lands && c.land > 0) ? c.hold : 0;
  }

  _useOf(ev) {
    const n = this._byNumber(ev);
    if (n) return n;
    const after = !!this.gd.npcAfter?.(ev.skill);
    for (const own of [true, false]) {
      if (!own && after) break;
      let u = null;
      for (let i = this.uses.length - 1; i >= 0; i--) {
        const x = this.uses[i];
        if (x.actor !== ev.actor || ev.ts < x.from || ev.ts > x.to || (own ? x.skill !== ev.skill : !kin(x.skill, ev.skill))) continue;
        u ||= x;
        if (ev.ts >= x.end - LAND_EARLY) { u = x; break; }
      }
      if (u) return u;
    }
    return null;
  }

  _landed(ev) {
    const n = this._byNumber(ev);
    if (n) {
      if (ev.ts >= n.end - LAND_EARLY) {
        if (n.first == null) n.first = ev.ts;
        n.at ||= [];
        if (this.gd.npcTravel?.(ev.skill)) {
          const per = (n.per ||= new Map());
          const pk = ev.use + ':' + ev.target;
          const p = per.get(pk) || { k: 0, at: -Infinity };
          if (ev.ts - p.at >= HIT_GAP_MS) {
            const slot = ev.use + ':' + p.k;
            per.set(pk, { k: p.k + 1, at: ev.ts });
            const slots = (n.slots ||= new Set());
            if (!slots.has(slot)) { slots.add(slot); if (n.at.length < 8 && !n.at.some((x) => Math.abs(x - ev.ts) < HIT_GAP_MS)) n.at.push(ev.ts); }
          }
        } else if (n.at.length < 8 && !n.at.some((x) => Math.abs(x - ev.ts) < HIT_GAP_MS)) n.at.push(ev.ts);
      }
      return;
    }
    let waiting = null;
    let explained = false;
    let own = false;
    for (const u of this.uses) {
      if (u.actor !== ev.actor || u.skill !== ev.skill || ev.ts < u.from || ev.ts > u.to) continue;
      own = true;
      if (ev.ts >= u.end - LAND_EARLY) {
        explained = true;
        if (u.first == null) { u.first = ev.ts; return; }
      } else waiting = u;
    }
    if (waiting && !explained) waiting.early = true;
    if (own) return;
    if (this.gd.npcAfter?.(ev.skill)) return;
    for (const u of this.uses) {
      if (u.actor !== ev.actor || !kin(u.skill, ev.skill) || ev.ts < u.end - LAND_EARLY || ev.ts > u.to) continue;
      if (u.first == null) { u.first = ev.ts; return; }
    }
  }

  _cap(skill, l) {
    const cap = this.gd.npcHitCap?.(skill) ?? null;
    if (cap != null || !(l?.plain > 0) || l?.thrown > 0) return cap;
    return this.gd.npcHitCap?.(skill, false) ?? null;
  }

  _landing(c, now) {
    return !!(this.lands && c.land && c.state === 'out' && !c.auto && !this._noLand(c) && now - c.end <= SHOW_DONE_MS + c.land);
  }

  _noLand(c) {
    return !!c.brk && this._wipes(c.skill) > 0;
  }

  _zone() {
    const epoch = this.world.zoneEpoch || 0;
    if (epoch === this.epoch) return;
    this.epoch = epoch;
    const since = this.world.zoneSince ?? Infinity;
    const tp = Number.isFinite(since) && this.tpAt >= since;
    for (const [id, c] of this.casts) if (tp ? !(c.seq > this.tpSeq) : !(c.start >= since)) this.casts.delete(id);
    this.uses = this.uses.filter((u) => (tp ? u.n > this.tpUseN : u.from >= since));
    this.bars.clear();
    this.hitLog.clear();
    this.deaths.clear();
    this.foughtBy.clear();
    this.tpAt = -Infinity;
    this.dirty = true;
  }

  tick(now) {
    this._zone();
    for (const [id, c] of this.casts) {
      if (c.state === 'cast' && now > c.start + c.ms + SLACK_MS) { c.state = 'out'; c.end = this.lands && c.land > 0 && !this._noLand(c) ? c.start + c.ms : now; c.outAt = now; this.dirty = true; }
      if (c.state !== 'cast' && now - Math.max(c.end + (this.lands && c.land && c.state === 'out' && !this._noLand(c) ? c.land : this._hold(c)), c.outAt || 0) > SHOW_DONE_MS) { this.casts.delete(id); this.dirty = true; }
    }
    const self = this.world.self.id;
    const me = self ? this.world.playerName(self) : null;
    const meKey = youKey(me, self ? this.world.serverOf?.(self) : 0);
    const over = this.uses.filter((u) => this._until(u) < now);
    if (over.length) this.uses = this.uses.filter((u) => this._until(u) >= now);
    for (const u of over) {
      if (u.noLearn) continue;
      const ls = this._learn(u.key);
      ls.seen = Math.min(100000, (ls.seen || 0) + 1);
      this.unsaved = true;
      if (u.players.size) {
        const l = this._learn(u.key);
        const wide = u.players.size >= 2 || (!!u.target && !u.players.has(u.target));
        if (wide) l.wide = Math.min(100000, (l.wide || 0) + 1);
        else l.single = Math.min(100000, (l.single || 0) + 1);
        if (u.thrown) l.thrown = Math.min(100000, (l.thrown || 0) + 1);
        else l.plain = Math.min(100000, (l.plain || 0) + 1);
        this.unsaved = true;
      }
      if (u.first != null && !u.early) {
        const l = this._learn(u.key);
        l.land = [...(Array.isArray(l.land) ? l.land : []), Math.round(u.first - u.end)].slice(-LAND_KEEP);
        const agreed = CastWatch.agreed(l.land);
        if (agreed != null) { if (agreed >= LAND_MIN) l.landKnown = agreed; else delete l.landKnown; }
        this.unsaved = true;
      }
      if (u.at?.length && !u.early) {
        const l = this._learn(u.key);
        const at = u.at.map((x) => Math.round(x - u.end)).sort((a, b) => a - b);
        l.hits = [...(Array.isArray(l.hits) ? l.hits : []), at].slice(-LAND_KEEP);
        if (u.travel && !l.fix2) { l.fix2 = 1; delete l.marks; delete l.pts; l.uses = 0; l.hits = [at]; }
        CastWatch.noteMarks(l, at);
        this.unsaved = true;
      }
      if (!u.hits.size) continue;
      const l = this._learn(u.key);
      l.n++;
      for (const d of u.hits.values()) if (d > l.any) l.any = d;
      if (u.brk && u.out && !u.stopped) {
        const killed = (id) => {
          const h = this.engine.hpNow?.get(id);
          if (h && h.max > 0 && (u.big?.get(id) || 0) >= h.max) return true;
          return (this.deaths.get(id) || []).some((d) => d >= u.end - LAND_EARLY && d <= u.to - DIED_WITH_MS && (() => {
            const near = (this.hitLog.get(id) || []).filter((x) => x.ts >= d - DIED_OF_MS && x.ts <= d + DIED_WITH_MS);
            return near.length > 0 && near.every((x) => x.u === u);
          })());
        };
        const hit = [...(u.big?.keys() || [])];
        if (hit.length && hit.every(killed)) l.wipe = Math.min(100000, (l.wipe || 0) + 1);
      }
      const mine = self ? u.hits.get(self) : 0;
      if (mine > 0 && meKey) {
        l.you[meKey] = Math.max(l.you[meKey] ?? (meKey !== me ? l.you[me] || 0 : 0), mine);
        const names = Object.keys(l.you);
        if (names.length > NAMES) delete l.you[names[0]];
      }
      this.unsaved = true;
    }
  }

  _everyone(skill, actor, at) {
    const e = this.gd.npcEvery?.(skill);
    if (!e) return false;
    const group = this.world.groupIds?.()?.size || 1;
    if (!(e[0] >= EVERY_R && e[1] >= group)) return false;
    const me = this.world.selfPos, m = this.world.mobs.get(actor);
    if (me && m && Number.isFinite(me.x) && Number.isFinite(me.y) && Number.isFinite(m.x) && Number.isFinite(m.y) && me.at >= at - EVERY_FRESH_MS && Math.hypot(me.x - m.x, me.y - m.y) > e[0] + EVERY_SPARE) return false;
    return true;
  }

  flush(now) {
    for (const u of this.uses) { u.to = Math.min(u.to, now - 1); u.closed = true; }
    this.tick(now);
  }

  list(now) {
    const out = [];
    const w = this.world;
    const self = w.self.id;
    const me = self ? w.playerName(self) : null;
    const meKey = youKey(me, self ? w.serverOf?.(self) : 0);
    const hp = self ? this.engine.hpNow?.get(self) : null;
    const hpOf = (id) => { const m = w.mobs.get(id); return Math.max(Number(m?.maxHp) || 0, Number(m?.hp) || 0); };
    let top = 0;
    for (const c of this.casts.values()) top = Math.max(top, hpOf(c.actor));
    const enc = this.engine.current?.active ? this.engine.current : null;
    for (const id of enc?.bossIds || []) top = Math.max(top, hpOf(id));
    const rank = new Map();
    for (const c of this.casts.values()) {
      if (!c.isBoss && !c.brk && this._add(c.actor)) { c.add = true; continue; }
      if (!c.isBoss && !c.brk) c.add = false;
      if (!c.brk && !c.always && (Number(c.ms) || 0) + (this.lands && c.land > 0 ? c.land : 0) < SHORT_MS) continue;
      const l = this.learned.get(`${c.code}:${c.skill}`);
      const aimed = !!c.target && c.target !== c.actor;
      const area = this.gd.npcType?.(c.skill) === 'aoe' || CastWatch.area(l) || this.sharedArea(`${c.code}:${c.skill}`, l);
      const aoe = !aimed || area;
      const everyone = aimed && !w.mobs.get(c.target)?.code && this._everyone(c.skill, c.actor, c.start);
      const onYou = !!self && aimed && (c.target === self || everyone);
      let brk = null;
      if (c.brk && this._wipes(c.skill) > 0) {
        const b = this.bars.get(c.actor);
        const left = b && b.max > 0 && b.up >= c.start - BREAK_NEAR_MS ? Math.max(0, Math.min(1, b.cur / b.max)) : 1;
        brk = { left: Math.round(left * 1000) / 1000, ...(c.broken ? { broken: true } : {}) };
      }
      const atPlayer = aimed && !onYou && !w.mobs.get(c.target)?.code;
      const tmob = aimed && !onYou ? w.mobs.get(c.target) : null;
      const none = !!tmob?.code && tmob.name === '???' && !w.playerName(c.target);
      const mate = atPlayer && !!w.groupIds?.()?.has(c.target);
      if (atPlayer && !mate && !brk && !everyone) continue;
      if (this.show === 'me' && !onYou && !brk) continue;
      if (this.show === 'meAoe' && !onYou && !aoe && !brk) continue;
      const you = meKey && l?.you ? l.you[meKey] || (meKey !== me ? l.you[me] : 0) || 0 : 0;
      const dmg = you || l?.any || 0;
      const hpNow = hp && hp.max > 0 ? hp.cur : 0;
      const lethal = !!hpNow && (onYou || aoe) && dmg >= hpNow;
      if (lethal) c.wasLethal = true;
      const quiet = !!l && (l.seen || 0) >= 5 && !(l.any > 0) && !(l.wide > 0) && !(l.single > 0);
      const tough = hpOf(c.actor);
      const deadly = !!c.wasLethal;
      rank.set(c.seq, (brk ? 1000 : 0) + (onYou ? 200 : 0) + (deadly ? (onYou ? 100 : 50) : 0) + (aoe ? 50 : 0)
        + (top > 0 && tough >= top * 0.9 ? 40 : 0) - (tough > 0 && tough < 1000000 ? 30 : 0) - (quiet ? 5 : 0));
      out.push({
        seq: c.seq, boss: c.boss || (c.code ? `#${c.code}` : null), isBoss: !!c.isBoss, skill: c.skill, name: this.gd.monsterSkillName(c.skill) || null,
        ...(this.gd.npcType?.(c.skill) ? { kind: this.gd.npcType(c.skill) } : {}),
        ...(this.gd.npcHow?.(c.skill) ? { how: this.gd.npcHow(c.skill) } : {}),
        age: now - c.start, ms: c.ms, state: c.state, endAge: c.end ? now - c.end : null,
        ...(c.outAt > c.end ? { outAge: now - c.outAt } : {}),
        target: aimed ? { you: onYou, name: onYou || none ? null : (w.playerName(c.target) || w.mobs.get(c.target)?.name || (mate ? CLASSES[w.players.get(c.target)?.cls]?.name || null : null)), ...(none ? { none: true } : {}), ...(area ? { area: true } : {}) } : null,
        aoe,
        land: this.lands && c.land && c.state !== 'stopped' && !brk ? c.land : null,
        ...(this.lands && c.hits && c.land && c.state !== 'stopped' && !brk ? { hits: c.hits } : {}),
        ...(brk ? { brk } : {}),
        atYou: !!self && (c.target === self || everyone),
        hit: dmg > 0 ? { dmg, fromYou: you > 0, hp: hpNow, max: hp?.max || 0, lethal } : null,
        ...(c.auto ? { auto: true } : {}),
        ...(c.move ? { move: true } : {}),
        ...(this._hold(c) ? { hold: this._hold(c) } : {}),
      });
    }
    out.sort((a, b) => a.seq - b.seq);
    const most = Math.max(1, Math.min(3, Math.round(Number(this.most)) || 2));
    const bySeq = new Map([...this.casts.values()].map((c) => [c.seq, c]));
    const twins = new Map();
    const groups = [];
    for (const o of out) {
      const c = bySeq.get(o.seq);
      const kind = c.auto ? 'a' : c.move ? 'm' : 'w';
      const areas = o.name ? null : this.gd.npcAreas?.(o.skill);
      const name = o.name ? `n:${o.name}` : areas ? `a:${JSON.stringify(areas)}|${o.how || ''}` : `s:${o.skill}`;
      const land = c.land > 0 ? c.land : 0;
      const hits = Array.isArray(c.hits) ? c.hits : [];
      const near = (a, b) => (a > 0) === (b > 0) && Math.abs(a - b) <= LAND_SPREAD;
      const same = (x) => !areas || (near(land, x.land) && hits.length === x.hits.length && hits.every((h, i) => near(h, x.hits[i])));
      const g = groups.find((x) => x.kind === kind && x.name === name && x.boss === o.boss && Math.abs(c.start - x.start) <= TWINS_MS && Math.abs(c.start + c.ms - x.end) <= TWINS_MS && same(x));
      if (g) g.list.push(o);
      else groups.push({ kind, name, boss: o.boss, start: c.start, end: c.start + c.ms, land, hits, list: [o] });
    }
    const landing = new Set([...this.casts.values()].filter((c) => (this._landing(c, now) && !c.passed && now - c.end < c.land) || now - c.end < this._hold(c)).map((c) => c.seq));
    const going = (o) => o.state !== 'stopped';
    for (const g of groups) {
      if (g.list.length < 2) continue;
      const best = [...g.list].sort((a, b) => (going(b) ? 1 : 0) - (going(a) ? 1 : 0) || rank.get(b.seq) - rank.get(a.seq) || (bySeq.get(b.seq).showing ? 1 : 0) - (bySeq.get(a.seq).showing ? 1 : 0) || a.seq - b.seq)[0];
      const n = going(best) ? g.list.filter(going).length : g.list.length;
      if (n > 1) best.n = n;
      for (const o of g.list) if (o !== best) twins.set(o.seq, best.seq);
    }
    const shown = twins.size ? out.filter((o) => !twins.has(o.seq)) : out;
    const showing = new Set([...this.casts.values()].filter((c) => c.showing).map((c) => c.seq));
    const left = (c) => (c.state === 'cast' ? c.ms - c.age : (c.land || 0) - (c.endAge || 0));
    const coming = shown.filter((c) => c.state === 'cast' || landing.has(c.seq)).sort((a, b) => rank.get(b.seq) - rank.get(a.seq) || left(a) - left(b) || (showing.has(b.seq) ? 1 : 0) - (showing.has(a.seq) ? 1 : 0) || b.seq - a.seq);
    const keep = new Set(coming.slice(0, most).map((c) => c.seq));
    const ahead = (c) => !!c && this.lands && c.land > 0 && now - c.end < c.land;
    for (const pass of [0, 1, 2]) {
      for (let i = shown.length - 1; i >= 0 && keep.size < most; i--) {
        const o = shown[i];
        const c = bySeq.get(o.seq);
        if (o.state === 'cast' || landing.has(o.seq) || keep.has(o.seq) || c?.passed) continue;
        if (pass !== (o.auto ? (ahead(c) ? 0 : 2) : 1)) continue;
        if ((o.auto || o.move) && !c?.announced && !ahead(c)) continue;
        keep.add(o.seq);
      }
    }
    const result = shown.filter((c) => keep.has(c.seq));
    for (const o of result) { const c = bySeq.get(o.seq); if (c?.announced && !c.returned) o.moved = true; }
    for (const c of this.casts.values()) {
      c.showing = keep.has(twins.get(c.seq) ?? c.seq);
      if (c.showing) c.announced = true;
      if (keep.has(c.seq)) c.returned = true;
      if (c.state === 'cast' && out.some((x) => x.seq === c.seq)) c.passed = !c.showing;
    }
    return result;
  }
}

CastWatch.area = (l) => !!l && l.wide >= 1 && l.wide * 4 >= (l.single || 0);

CastWatch.landsAfter = (l) => {
  const mid = CastWatch.agreed(l?.land);
  if (mid != null) return mid >= LAND_MIN ? mid : null;
  return Number.isFinite(l?.landKnown) && l.landKnown >= LAND_MIN ? l.landKnown : null;
};

CastWatch.hitsAfter = (l, cap = null) => {
  if (!(Number.isInteger(cap) && cap >= 1)) {
    if (l?.thrown > 0 && l?.uses >= 2 && l.fix2) {
      const last = (Array.isArray(l.hits) ? l.hits : []).filter((h) => Array.isArray(h) && h.length).slice(-LAND_KEEP);
      if (last.filter((h) => h.length >= 2).length < Math.max(2, Math.ceil(last.length / 2))) return [];
      const at = (Array.isArray(l.marks) ? l.marks : []).filter((m) => Array.isArray(m) && Number.isFinite(m[0]) && m[1] >= MARK_SEEN && m[1] * 3 >= l.uses).map((m) => (m[0] < LAND_MIN ? 0 : m[0]));
      const u = [...new Set(at)].sort((a, b) => a - b);
      return u.length >= 2 && u.length <= HITS_MOST && u[u.length - 1] >= LAND_MIN ? u : [];
    }
    return CastWatch.hitsByUses(l);
  }
  const known = (Array.isArray(l?.marks) ? l.marks : []).filter((m) => Array.isArray(m) && Number.isFinite(m[0]) && m[1] >= MARK_SEEN);
  const top = [...known].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, cap);
  const at = [...new Set(top.map((m) => (m[0] < LAND_MIN ? 0 : m[0])))].sort((a, b) => a - b);
  return at.length >= 2 && at.length <= HITS_MOST && at[at.length - 1] >= LAND_MIN ? at : [];
};

CastWatch.hitsByUses = (l) => {
  const uses = Array.isArray(l?.hits) ? l.hits.filter((h) => Array.isArray(h) && h.length).slice(-LAND_KEEP).map((h) => h.filter(Number.isFinite).sort((a, b) => a - b)) : [];
  const need = Math.max(2, Math.ceil(uses.length / 2));
  const count = new Map();
  for (const h of uses) if (h.length >= 2) count.set(h.length, (count.get(h.length) || 0) + 1);
  const [n, k] = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] || [0, 0];
  if (n < 2 || n > HITS_MOST || k < need) return [];
  const same = uses.filter((h) => h.length === n);
  const out = [];
  for (let i = 0; i < n; i++) {
    const xs = same.map((h) => h[i]).sort((a, b) => a - b);
    const mid = Math.round((xs[(xs.length - 1) >> 1] + xs[xs.length >> 1]) / 2);
    if (xs.filter((x) => Math.abs(x - mid) <= LAND_SPREAD).length < need) return [];
    out.push(mid < LAND_MIN ? 0 : mid);
  }
  const at = [...new Set(out)];
  return at.length >= 2 && at[at.length - 1] >= LAND_MIN ? at : [];
};

const QUIET_SEEN = 5;
CastWatch.bare = (l) => {
  if (!l || typeof l !== 'object') return true;
  const some = (a) => Array.isArray(a) && a.length > 0;
  return !(some(l.land) || l.landKnown > 0 || some(l.hits) || some(l.marks) || some(l.pts) || l.n > 0 || l.any > 0 || l.wide > 0
    || l.single > 0 || (l.you && typeof l.you === 'object' && Object.keys(l.you).length > 0) || l.brk > 0 || l.wipe > 0 || l.thrown > 0
    || l.plain > 0 || l.uses > 0 || l.seen >= QUIET_SEEN);
};

CastWatch.OLD_KEEP = 600;
CastWatch.recent = (full) => ({ ...full, skills: Object.fromEntries(Object.entries(full?.skills || {}).slice(-CastWatch.OLD_KEEP)) });
CastWatch.merge = (all, recent) => {
  const ok = (f) => !!f && typeof f === 'object' && !!f.skills && typeof f.skills === 'object' && !Array.isArray(f.skills);
  if (!ok(all)) return ok(recent) ? recent : null;
  if (!ok(recent)) return all;
  const key = (k) => /^\d+:\d+$/.test(k);
  const skills = {};
  for (const [k, v] of Object.entries(all.skills)) if (key(k) && !Object.prototype.hasOwnProperty.call(recent.skills, k)) skills[k] = v;
  for (const [k, v] of Object.entries(recent.skills)) if (key(k)) skills[k] = v;
  return { version: all.version === 2 && recent.version === 2 ? 2 : 1, fixed: Math.min(Number(all.fixed) || 0, Number(recent.fixed) || 0), skills };
};

const middle = (xs) => { const s = [...xs].sort((a, b) => a - b); return Math.round((s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2); };

CastWatch.moments = (pts) => {
  const s = (Array.isArray(pts) ? pts : []).filter((p) => Array.isArray(p) && Number.isFinite(p[0])).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  let cur = null;
  for (const p of s) {
    if (!cur || p[0] - cur.pts[cur.pts.length - 1][0] > MARK_SPLIT || cur.uses.has(p[1])) { cur = { pts: [], uses: new Set() }; out.push(cur); }
    cur.pts.push(p);
    cur.uses.add(p[1]);
  }
  for (const m of out) { m.at = middle(m.pts.map((p) => p[0])); m.n = m.uses.size; delete m.uses; }
  return out;
};

CastWatch.noteMarks = (l, at) => {
  const use = l.uses = Math.min(1e9, (Number(l.uses) || 0) + 1);
  const marks = (Array.isArray(l.marks) ? l.marks : []).map((m) => [m[0], m[1], m[2], [...m[3]]]).sort((a, b) => a[0] - b[0]);
  const xs = at.filter(Number.isFinite).map(Math.round).sort((a, b) => a - b);
  const n = xs.length, k = marks.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(k + 1).fill(null));
  for (let i = n; i >= 0; i--) {
    for (let j = k; j >= 0; j--) {
      if (i === n || j === k) { dp[i][j] = { m: 0, e: 0, step: null }; continue; }
      let b = { m: dp[i + 1][j].m, e: dp[i + 1][j].e, step: 'x' };
      const c = dp[i][j + 1];
      if (c.m > b.m || (c.m === b.m && c.e < b.e)) b = { m: c.m, e: c.e, step: 'm' };
      const d = Math.abs(xs[i] - marks[j][0]);
      if (d <= MARK_SPLIT) {
        const p = dp[i + 1][j + 1];
        if (p.m + 1 > b.m || (p.m + 1 === b.m && p.e + d < b.e)) b = { m: p.m + 1, e: p.e + d, step: 'pair' };
      }
      dp[i][j] = b;
    }
  }
  const got = new Map();
  for (let i = 0, j = 0; i < n && j < k;) {
    const s = dp[i][j].step;
    if (s === 'pair') { got.set(xs[i], j); i++; j++; } else if (s === 'x') i++; else j++;
  }
  const gotX = new Set();
  for (const [x, i] of got) {
    gotX.add(x);
    const m = marks[i];
    m[3] = [...m[3], x].slice(-MARK_LAST);
    m[0] = middle(m[3]);
    m[1] = Math.min(100000, m[1] + 1);
    m[2] = use;
  }
  let pts = [...(Array.isArray(l.pts) ? l.pts : []).filter((p) => use - p[1] < MARK_USES), ...xs.filter((x) => !gotX.has(x)).map((x) => [x, use])];
  for (const c of CastWatch.moments(pts)) {
    if (c.n < MARK_SEEN) continue;
    marks.push([c.at, c.n, Math.max(...c.pts.map((p) => p[1])), c.pts.map((p) => p[0]).slice(-MARK_LAST)]);
    const taken = new Set(c.pts);
    pts = pts.filter((p) => !taken.has(p));
  }
  marks.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < marks.length;) {
    const a = marks[i - 1], b = marks[i];
    if (b[0] - a[0] < MARK_SAME) {
      const s = [...a[3], ...b[3]].slice(-MARK_LAST);
      marks.splice(i - 1, 2, [middle(s), Math.min(100000, a[1] + b[1]), Math.max(a[2], b[2]), s]);
    } else i++;
  }
  l.marks = marks.sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, MARKS_KEEP).sort((a, b) => a[0] - b[0]);
  l.pts = pts.slice(-MARK_PTS);
};

CastWatch.readMarks = (v, hits = []) => {
  const uses = Number.isInteger(v?.uses) && v.uses >= 0 ? Math.min(1e9, v.uses) : 0;
  if (Array.isArray(v?.marks) || Array.isArray(v?.pts)) {
    const near = (x) => Number.isFinite(x) && Math.abs(x) <= LONG_USE_MS + 5000;
    const okM = (m) => Array.isArray(m) && m.length === 4 && near(m[0]) && Number.isInteger(m[1]) && m[1] >= MARK_SEEN && m[1] <= 100000
      && Number.isInteger(m[2]) && m[2] >= 1 && m[2] <= uses && Array.isArray(m[3]) && m[3].length >= 1 && m[3].length <= MARK_LAST && m[3].every(near);
    const okP = (p) => Array.isArray(p) && p.length === 2 && near(p[0]) && Number.isInteger(p[1]) && p[1] >= 1 && p[1] <= uses;
    return {
      marks: (Array.isArray(v.marks) ? v.marks : []).filter(okM).slice(0, MARKS_KEEP).map((m) => [middle(m[3]), m[1], m[2], m[3].map(Math.round)]).sort((a, b) => a[0] - b[0]),
      pts: (Array.isArray(v.pts) ? v.pts : []).filter(okP).slice(-MARK_PTS).map((p) => [Math.round(p[0]), p[1]]),
      uses,
    };
  }
  const l = { uses: 0, marks: [], pts: [] };
  for (const h of hits) CastWatch.noteMarks(l, h);
  return { marks: l.marks, pts: l.pts, uses: l.uses };
};

CastWatch.landing = (l, cap = null) => {
  const hits = CastWatch.hitsAfter(l, cap);
  if (hits.length) return { land: hits[hits.length - 1], hits };
  return { land: CastWatch.landsAfter(l) };
};

CastWatch.agreed = (land) => {
  const a = Array.isArray(land) ? land.filter(Number.isFinite).slice(-LAND_KEEP) : [];
  if (a.length < 2) return null;
  const s = [...a].sort((x, y) => x - y);
  const need = Math.floor(s.length / 2) + 1;
  let best = null;
  for (let i = 0; i < s.length; i++) {
    let k = i;
    while (k + 1 < s.length && s[k + 1] - s[i] <= LAND_SPREAD) k++;
    let n = k - i + 1;
    if (n < LAND_N) { while (n > 1 && s[i + n - 1] - s[i] > LAND_PAIR) n--; }
    const range = s[i + n - 1] - s[i];
    if (n < need || n < 2) continue;
    if (!best || n > best.n || (n === best.n && range < best.range)) best = { n, range, mid: Math.round((s[i + ((n - 1) >> 1)] + s[i + (n >> 1)]) / 2) };
  }
  return best ? best.mid : null;
};

module.exports = { CastWatch };
