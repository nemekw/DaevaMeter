'use strict';

const { dungeonOfBoss } = require('../shared/records');
const BEFORE_MS = 5000;
const RING_MS = 6000;
const EVERY_MS = { boss: 100, player: 200 };
const MAX_POS = 250000;
const CAPS = { casts: 20000, windups: 5000, aoes: 20000, moves: 20000, ends: 20000, hits: 20000, deaths: 2000, revives: 2000, hp: 20000, php: 20000, allyCasts: 20000, allyAoes: 20000, allyMoves: 20000 };
const FAR = 20000;
const SPEED = 3000;
const NEAR_BOSS = 6000;
const STRONG = new Set(['move', 'dash']);
const WEAK = new Set(['caster', 'hit']);
const WEAK_JUMP = 500;
const WEAK_MS = 1500;
const WEAK_SPEED = 900;
const SOMEONE = -1;
const GAP_ONLY = new Set(['caster', 'hit', 'aim']);
const FRESH_MS = 1500;
const KILLED_MS = 1500;
const PHP_SILENT_MS = 4000;

class ReplayRecorder {
  constructor(world, engine) {
    this.world = world;
    this.engine = engine;
    this.follow = new Set();
    this.ring = new Map();
    this.last = new Map();
    this.followAt = 0;
    this.enc = null;
    this.epoch = world.zoneEpoch || 0;
    this.strongAt = new Map();
  }

  _newZone() {
    const since = this.world.zoneSince ?? Infinity;
    for (const [id, list] of [...this.ring]) {
      const keep = list.filter((p) => p[0] >= since);
      if (keep.length) this.ring.set(id, keep); else this.ring.delete(id);
    }
    for (const [id, l] of [...this.last]) if (!(l.ts >= since)) this.last.delete(id);
    this.strongAt.clear();
    this.followAt = 0;
    this.enc = null;
  }

  tracks(id) {
    if (this.follow.has(id)) return true;
    const m = this.world.mobs.get(id);
    return !!(m && m.boss);
  }

  tick(now) {
    this._refresh(now);
    const enc = this.engine.current;
    if (enc?.active && enc.replay) this._syncAll(enc, enc.replay, now);
    if (this.ring.size > 200) this.ring.clear();
  }

  reset() {
    this.phpWord?.clear();
    this.top?.clear();
    this.follow = new Set();
    this.ring.clear();
    this.last.clear();
    this.strongAt.clear();
    this.followAt = 0;
    this.enc = null;
    this.epoch = this.world.zoneEpoch || 0;
  }

  _refresh(now) {
    if (now && now >= this.followAt && now - this.followAt < 250) return;
    this.followAt = now || 0;
    const g = this.world.groupIds();
    this.follow = g ? new Set(g) : new Set();
  }

  _recordsBoss(enc) {
    for (const id of enc.bossIds) { const m = this.world.mobs.get(id); if (m?.boss && dungeonOfBoss(m.name)) return true; }
    return false;
  }

  _rec(ts) {
    const enc = this.engine.current;
    if (!enc || !enc.active || !enc.hasBoss) return null;
    let R = enc.replay;
    if (R) this._syncAll(enc, R, ts);
    if (!R) {
      if (!this.engine.inDungeon?.() && !this._recordsBoss(enc)) return null;
      let boss = false;
      for (const id of enc.bossIds) if (this.world.mobs.get(id)?.boss) { boss = true; break; }
      if (!boss) return null;
      this.enc = enc;
      R = enc.replay = newRecord(enc.start);
      for (const [id, list] of this.ring) {
        for (const [t, x, y] of list) if (t >= enc.start - BEFORE_MS && t <= ts) this._put(R, id, t, x, y);
      }
    }
    this.enc = enc;
    return R;
  }

  _fightBoss(id) {
    return !!this.enc?.bossIds.has(id) && !!this.world.mobs.get(id)?.boss;
  }

  _pos(id, ts, x, y, src) {
    if (!this.tracks(id)) return;
    const boss = !!this.world.mobs.get(id)?.boss;
    if (!boss && id !== this.world.self?.id) {
      if (GAP_ONLY.has(src)) { const at = this.strongAt.get(id); if (at != null && Math.abs(ts - at) <= FRESH_MS) return; }
      else { this.strongAt.set(id, ts); if (this.strongAt.size > 500) this.strongAt.delete(this.strongAt.keys().next().value); }
    }
    const last = this.last.get(id);
    if (last && ts - last.ts < EVERY_MS[boss ? 'boss' : 'player'] && ts >= last.ts) return;
    if (last && WEAK.has(src) && id !== this.world.self?.id && ts >= last.ts && ts - last.ts < WEAK_MS) {
      const jump = Math.hypot(x - last.x, y - last.y);
      if (jump > WEAK_JUMP && (jump * 1000) / Math.max(100, ts - last.ts) > WEAK_SPEED) return;
    }
    if (last && !STRONG.has(src)) {
      const dt = Math.max(100, Math.abs(ts - last.ts));
      if (Math.hypot(x - last.x, y - last.y) > (SPEED * dt) / 1000 + 300) {
        const b = last.bad;
        if (!b || Math.hypot(x - b[1], y - b[2]) > 500 || ts - b[0] > 5000) { last.bad = [ts, x, y]; return; }
      }
    }
    this.last.set(id, { ts, x, y, bad: null });
    if (this.last.size > 500) this.last.delete(this.last.keys().next().value);
    const R = this._rec(ts);
    let list = this.ring.get(id);
    if (!list) { list = []; this.ring.set(id, list); }
    list.push([ts, x, y]);
    while (list.length && ts - list[0][0] > RING_MS) list.shift();
    if (!R) return;
    if (!boss) {
      const b = this._bossAt(R);
      if (b && Math.hypot(x - b[0], y - b[1]) > FAR) return;
    }
    this._put(R, id, ts, x, y);
  }

  _put(R, id, ts, x, y) {
    if (R.n >= MAX_POS) return;
    let e = R.pos[id];
    if (!e) {
      const boss = !!this.world.mobs.get(id)?.boss;
      if (boss && !this._fightBoss(id)) return;
      if (!boss && !this.follow.has(id)) return;
      e = R.pos[id] = { kind: boss ? 'boss' : 'player', pts: [] };
      if (boss) R.bosses.push(Number(id));
    }
    const t = Math.round(ts - R.t0);
    const p = e.pts;
    if (p.length && p[p.length - 3] > t) return;
    p.push(t, Math.round(x), Math.round(y));
    R.n++;
  }

  _bossAt(R) {
    for (const id of R.bosses) {
      const p = R.pos[id]?.pts;
      if (p && p.length) return [p[p.length - 2], p[p.length - 1]];
    }
    return null;
  }

  _bossSide(R, actor, x, y) {
    const m = this.world.mobs.get(actor);
    if (!m || this.world.players.has(actor)) return false;
    if (m.boss) return this._fightBoss(actor);
    const b = this._bossAt(R);
    return !!b && x != null && Math.hypot(x - b[0], y - b[1]) <= NEAR_BOSS;
  }

  _who(actor, target) {
    if (!target) return 0;
    return target === actor || this.follow.has(target) ? target : SOMEONE;
  }

  _event(R, kind, row) {
    const list = R[kind];
    if (list.length < CAPS[kind]) list.push(row);
  }

  _down(R, id, ts) {
    if (R.down?.has(id)) return;
    let t = this._t(R, ts);
    let rev = -Infinity;
    for (const r of R.revives) if (r[1] === id && r[0] <= t && r[0] > rev) rev = r[0];
    const t0 = t;
    for (let k = R.hits.length - 1; k >= 0 && R.hits[k][0] >= t0 - KILLED_MS; k--) if (R.hits[k][3] === id && R.hits[k][0] <= t0 && R.hits[k][0] >= rev) { t = R.hits[k][0]; break; }
    this._event(R, 'deaths', [t, id]);
    (R.down ||= new Set()).add(id);
    (R.downAt ||= {})[id] = ts;
  }

  _syncAll(enc, R, ts) {
    if (!enc.actors) return;
    for (const [id, a] of enc.actors) {
      if (!a.deaths || !this.follow.has(id) || !a.deathList?.length) continue;
      for (const de of a.deathList) {
        if (!(de.ts >= R.t0)) continue;
        const t = this._t(R, de.ts);
        let up = null;
        if (R.down?.has(id)) up = (a.revives || []).find((u) => u > (R.downAt?.[id] ?? Infinity) && u < de.ts) ?? null;
        if (up != null) { R.down.delete(id); this._event(R, 'revives', [this._t(R, up), id]); }
        const lastRev = (from, to) => R.revives.some((r) => r[1] === id && r[0] > from && r[0] < to) || (a.revives || []).some((u) => { const tu = this._t(R, u); return tu > from && tu < to; });
        if (R.deaths.some((r) => r[1] === id && Math.abs(r[0] - t) <= 3000 && !lastRev(Math.min(r[0], t), Math.max(r[0], t)))) continue;
        if (R.down?.has(id) && (de.word ?? de.ts) < (R.downAt?.[id] ?? -Infinity)) {
          this._event(R, 'deaths', [t, id]);
          const mid = (a.revives || []).find((u) => u >= de.ts && u < R.downAt[id]);
          if (mid != null) this._event(R, 'revives', [this._t(R, mid), id]);
          continue;
        }
        if (R.down?.has(id)) continue;
        this._event(R, 'deaths', [t, id]);
        (R.down ||= new Set()).add(id);
        (R.downAt ||= {})[id] = de.word ?? de.ts;
      }
    }
    if (R.down?.size) for (const id of [...R.down]) if (!enc.down?.has(id) && enc.actors.get(id)?.revivedAt > (R.downAt?.[id] ?? Infinity)) this._syncDown(R, id, ts);
  }

  _syncDown(R, id, ts) {
    if (!R.down?.has(id)) return;
    const was = R.downAt?.[id];
    if (was === ts) return;
    const up = this.engine.current?.actors?.get(id)?.revivedAt;
    if (!(up > was)) return;
    R.down.delete(id);
    this._event(R, 'revives', [this._t(R, up), id]);
  }

  _alive(id, ts, hp = false) {
    const R = this.enc?.replay;
    if (R && this.enc.active && this.engine.current === this.enc) this._syncAll(this.enc, R, ts);
    if (!R || !R.down?.has(id) || !this.enc.active) return;
    if (!hp && ts - (R.downAt?.[id] ?? -Infinity) < 1000) return;
    R.down.delete(id);
    const up = this.engine.current?.actors?.get(id)?.revivedAt;
    this._event(R, 'revives', [this._t(R, up > (R.downAt?.[id] ?? Infinity) && up < ts ? up : ts), id]);
  }

  onEvent(ev) {
    const epoch = this.world.zoneEpoch || 0;
    if (epoch !== this.epoch) { this.epoch = epoch; this._newZone(); }
    switch (ev.t) {
      case 'at':
        this._pos(ev.id, ev.ts, ev.x, ev.y, ev.src);
        break;
      case 'buff':
        this._alive(ev.caster, ev.ts);
        if (ev.cx != null) this._pos(ev.caster, ev.ts, ev.cx, ev.cy, 'caster');
        break;
      case 'partyPing': {
        if (ev.x == null) break;
        this._refresh(ev.ts);
        const id = this.world.charToEntity.get(`${ev.charId}/${ev.serverId}`);
        if (id && this.follow.has(id)) this._pos(id, ev.ts, ev.x, ev.y, 'status');
        break;
      }
      case 'cast': {
        this._alive(ev.actor, ev.ts);
        if (ev.skill && ev.x != null && this.follow.has(ev.actor)) {
          const R = this._rec(ev.ts);
          if (R) this._event(R, 'allyCasts', [this._t(R, ev.ts), ev.actor, ev.skill, ev.target && this._fightBoss(ev.target) ? ev.target : 0, round1(ev.ang), Math.round(ev.x), Math.round(ev.y)]);
        }
        if (!ev.skill || !this.world.mobs.get(ev.actor)?.boss || this.world.players.has(ev.actor)) break;
        if (ev.x != null && ev.target !== ev.actor && this.follow.has(ev.target)) this._pos(ev.target, ev.ts, ev.x, ev.y, 'aim');
        const R = this._rec(ev.ts);
        if (R && this._fightBoss(ev.actor)) this._event(R, 'casts', [this._t(R, ev.ts), ev.actor, ev.skill, this._who(ev.actor, ev.target), round1(ev.ang), ev.x != null ? Math.round(ev.x) : null, ev.y != null ? Math.round(ev.y) : null, ...(Number.isInteger(ev.use) ? [ev.use] : [])]);
        break;
      }
      case 'windup': {
        if (ev.x != null && ev.target !== ev.actor && this.follow.has(ev.target) && this.world.mobs.get(ev.actor)?.boss) this._pos(ev.target, ev.ts, ev.x, ev.y, 'aim');
        const R = this._rec(ev.ts);
        if (R && this._bossSide(R, ev.actor, ev.x, ev.y)) this._event(R, 'windups', [this._t(R, ev.ts), ev.actor, ev.skill, this._who(ev.actor, ev.target), round1(ev.ang), ev.x != null ? Math.round(ev.x) : null, ev.y != null ? Math.round(ev.y) : null, ev.ms]);
        break;
      }
      case 'aoe': {
        const R = this._rec(ev.ts);
        if (!R) break;
        if (this.follow.has(ev.actor)) this._event(R, 'allyAoes', [this._t(R, ev.ts), ev.actor, ev.skill, ev.seq, ev.idx, Math.round(ev.x), Math.round(ev.y), round1(ev.ang)]);
        else if (this._bossSide(R, ev.actor, ev.x, ev.y)) this._event(R, 'aoes', [this._t(R, ev.ts), ev.actor, ev.skill, ev.seq, ev.idx, Math.round(ev.x), Math.round(ev.y), round1(ev.ang)]);
        break;
      }
      case 'aoeMove': {
        const R = this._rec(ev.ts);
        if (!R) break;
        if (this.follow.has(ev.actor)) this._event(R, 'allyMoves', [this._t(R, ev.ts), ev.actor, ev.skill, ev.seq, ev.idx, Math.round(ev.x), Math.round(ev.y), Math.round(ev.x2), Math.round(ev.y2), ev.target && this._fightBoss(ev.target) ? ev.target : 0]);
        else if (this._bossSide(R, ev.actor, ev.x, ev.y)) this._event(R, 'moves', [this._t(R, ev.ts), ev.actor, ev.skill, ev.seq, ev.idx, Math.round(ev.x), Math.round(ev.y), Math.round(ev.x2), Math.round(ev.y2), this._who(ev.actor, ev.target)]);
        break;
      }
      case 'skillEnd': {
        const R = this._rec(ev.ts);
        if (R && this._fightBoss(ev.actor)) this._event(R, 'ends', [this._t(R, ev.ts), ev.actor, ev.skill, ev.seq]);
        break;
      }
      case 'dmg': {
        if (!this.follow.has(ev.target) || ev.actor === ev.target) break;
        const m = this.world.mobs.get(ev.actor);
        if (!m || this.world.players.has(ev.actor)) break;
        const R = this._rec(ev.ts);
        if (R) this._event(R, 'hits', [this._t(R, ev.ts), ev.actor, ev.skill, ev.target, ev.dmg, ...(Number.isInteger(ev.use) ? [ev.use] : [])]);
        break;
      }
      case 'death': {
        const R = this._rec(ev.ts);
        if (!R) break;
        if (this.follow.has(ev.id)) this._down(R, ev.id, ev.ts);
        else if (this._fightBoss(ev.id)) this._event(R, 'deaths', [this._t(R, ev.ts), ev.id]);
        break;
      }
      case 'partyHp': {
        const place = `${this.world.connSeq || 0}:${this.world.zoneEpoch || 0}`;
        if (this.phpConn !== place) { this.phpWord?.clear(); this.phpConn = place; }
        const word = (this.phpWord ||= new Map()).get(ev.id);
        if (this.phpWord.size > 500) this.phpWord.clear();
        this.phpWord.set(ev.id, { cur: ev.cur, ts: ev.ts });
        if (ev.max > 0) { const top = this._tops(); top.set(ev.id, Math.max(top.get(ev.id) || 0, ev.max)); }
        if (!this.follow.has(ev.id) || !(ev.max > 0)) break;
        const R = this._rec(ev.ts);
        if (!R) break;
        if (ev.cur <= 0) {
          const t0 = this._t(R, ev.ts);
          let hit = false;
          for (let k = R.hits.length - 1; k >= 0 && R.hits[k][0] >= t0 - KILLED_MS; k--) if (R.hits[k][3] === ev.id && R.hits[k][0] <= t0) { hit = true; break; }
          const quiet = word && (ev.ts < word.ts || ev.ts - word.ts > PHP_SILENT_MS);
          const dm = this.engine.current?.down?.get(ev.id);
          const meter = !!dm && dm.ts === ev.ts;
          if (meter) this._syncDown(R, ev.id, ev.ts);
          if (hit || (word && word.cur > 0 && !quiet) || meter) this._down(R, ev.id, ev.ts);
        } else this._alive(ev.id, ev.ts, true);
        const pm = perMille(ev.cur, ev.max);
        const prev = (R.phpLast ||= {})[ev.id];
        const t = this._t(R, ev.ts);
        if (prev && Math.abs(prev[1] - pm) < 5 && t - prev[0] < 1000 && (pm === 0) === (prev[1] === 0)) break;
        R.phpLast[ev.id] = [t, pm];
        this._event(R, 'php', [t, ev.id, pm]);
        break;
      }
      case 'hp': {
        if (ev.id && ev.id === this.world.self?.id && this.follow.has(ev.id)) {
          const R = this._rec(ev.ts);
          if (R) { if (ev.hp <= 0) { this._syncDown(R, ev.id, ev.ts); this._down(R, ev.id, ev.ts); } else this._alive(ev.id, ev.ts, true); }
          this._playerHp(R, ev);
          break;
        }
        if (ev.id && this.follow.has(ev.id) && this.world.isPlayer?.(ev.id)) {
          if (ev.hp <= 0 && (this.world.partyHpIds?.has(ev.id) || this.world.partyIds?.().has(ev.id))) {
            const R = this._rec(ev.ts);
            const d = this.engine.current?.down?.get(ev.id);
            if (R && d && d.ts === ev.ts) {
              this._syncDown(R, ev.id, ev.ts);
              this._down(R, ev.id, ev.ts);
            }
          }
          else if (ev.hp > 0 && this.engine.life?.get(ev.id)?.zero == null) this._alive(ev.id, ev.ts);
          this._playerHp(this._rec(ev.ts), ev);
          break;
        }
        const m = this.world.mobs.get(ev.id);
        if (!m || !m.boss || !(m.maxHp > 0)) break;
        const R = this._rec(ev.ts);
        if (!R || !this._fightBoss(ev.id)) break;
        const pm = Math.max(0, Math.min(1000, Math.round((ev.hp / m.maxHp) * 1000)));
        const prev = R.hpLast[ev.id];
        const t = this._t(R, ev.ts);
        if (prev && Math.abs(prev[1] - pm) < 5 && t - prev[0] < 1000) break;
        R.hpLast[ev.id] = [t, pm];
        this._event(R, 'hp', [t, ev.id, pm]);
        break;
      }
      case 'newconn':
        this.reset();
        break;
      default:
        break;
    }
  }

  _t(R, ts) { return Math.round(ts - R.t0); }

  _tops() {
    const place = `${this.world.connSeq || 0}:${this.world.zoneEpoch || 0}`;
    if (this.topAt !== place) { this.top?.clear(); this.topAt = place; }
    const top = (this.top ||= new Map());
    if (top.size > 500) top.clear();
    return top;
  }
  _playerHp(R, ev) {
    const place = `${this.world.connSeq || 0}:${this.world.zoneEpoch || 0}`;
    const frame = this.phpConn === place ? this.phpWord?.get(ev.id) : null;
    if (!Number.isFinite(ev.hp) || ev.hp < 0) return;
    const top = this._tops();
    const max = Math.max(top.get(ev.id) || 0, ev.hp);
    top.set(ev.id, max);
    if (!R || (frame && ev.ts >= frame.ts && ev.ts - frame.ts <= 2500) || !(max > 0)) return;
    if (ev.hp > 0 && ev.id !== this.world.self?.id && this.engine.life?.get(ev.id)?.zero != null) return;
    const pm = perMille(ev.hp, max);
    const prev = (R.phpLast ||= {})[ev.id];
    const t = this._t(R, ev.ts);
    if (prev && Math.abs(prev[1] - pm) < 5 && t - prev[0] < 1000 && (pm === 0) === (prev[1] === 0)) return;
    R.phpLast[ev.id] = [t, pm];
    this._event(R, 'php', [t, ev.id, pm]);
  }
}

function round1(v) { return Number.isFinite(v) ? Math.round(v * 10) / 10 : 0; }
function perMille(cur, max) { return cur > 0 ? Math.max(1, Math.min(1000, Math.round((cur / max) * 1000))) : 0; }

function newRecord(t0) {
  return {
    v: 1, t0, n: 0,
    pos: {},
    bosses: [],
    casts: [],
    windups: [],
    aoes: [],
    moves: [],
    ends: [],
    hits: [],
    deaths: [],
    revives: [],
    hp: [],
    php: [],
    allyCasts: [],
    allyAoes: [],
    allyMoves: [],
    hpLast: {},
    phpLast: {},
    down: null,
    learned: 0,
  };
}

function exportRecord(R) {
  if (!R) return null;
  const { hpLast, phpLast, n, down, downAt, learned, ...rest } = R;
  return rest;
}

module.exports = { ReplayRecorder, exportRecord };
