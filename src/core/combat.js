'use strict';

const { CLASSES } = require('./gamedata');
const { STAGGER_MS, STAGGER_SKILL } = require('./world');
const R = require('../shared/records');

const HEAL_GRACE_MS = 1600;
const IN_KEEP_MS = 12000;
const IN_MAX = 400;
const DEATH_BEFORE_MS = 10000;
const DEATH_AFTER_MS = 300;
const DEATH_ROWS = 60;
const DEATHS_KEPT = 20;
const KILLED_MS = 1500;
const RD_RATE_MIN = 30;
const SILENT_MS = 4000;
const SAME_DEATH_MS = 5000;
const ALIVE_AFTER_MS = 1000;
const ZONE_FRAME_MS = 6000;
const ZONE_END_MS = 1000;

const DEFAULTS = {
  idleMs: 6000,
  bossIdleMs: 30000,
  killGraceMs: 2500,
  wipeMs: 8000,
  activeGapMs: 3500,
  splitBoss: true,
  historySize: 80,
  listSize: 80,
  logSize: 20000,
  castsPerFight: 60000,
};

const PREPULL_MS = 5000;
const SELF_HEAL_REPORT_MS = 150;
const LINK_MS = 4000;
const NEAR_BEFORE_MS = 300;
const TICK_MS = 60000;
const FX_MAX = 30000;
const BOON_APPS = 20000;
const BOON_ICONS = 1500;
const PULSE_MS = 3000;
const SUB_MS = 1200;

const RECENT_MS = 5000;
const STRAY_MS = 3000;
const BOSS_CHAIN_MS = 10000;
const BOSS_REPLACED_MS = 8000;
const BOSS_RESET_IDLE_MS = 15000;
const RESUME_MS = 180000;
const OTHERS_MIN = 0.05;
const STAGGER_WINDOW = 32;
const STAGGER_HOLD_MS = 300;
const UPTIME_MS = 2500;
const PHASE_MARKS = new Set([1803440, 1803000]);
const PHASE_NUM = ['dmg', 'hits', 'dhits', 'crit', 'back', 'front', 'perfect', 'double', 'parry', 'smite', 'heal', 'lifesteal', 'overheal', 'healKnown', 'taken', 'takenHits', 'deaths', 'stagger', 'active', 'rdGot', 'rdGave'];
const PHASE_SKILL = ['dmg', 'hits', 'sub', 'crit', 'back', 'front', 'perfect', 'double', 'parry', 'smite'];
const DUNGEON_NPC_MIN = 2_300_000;
const DUNGEON_NPC_MAX = 2_399_999;

function healOver(rec, over, known) {
  if (rec.s) { rec.a.overheal += over; rec.a.healKnown += known; rec.s.over += over; rec.s.known += known; } else { rec.over += over; rec.known += known; }
  if (rec.s && rec.p1) { rec.p1.a.overheal = (rec.p1.a.overheal || 0) + over; rec.p1.a.healKnown = (rec.p1.a.healKnown || 0) + known; if (rec.p1.s) { rec.p1.s.over += over; rec.p1.s.known += known; } }
}

function newSkill(code, raw, dot) {
  return {
    code, raw, dot, dmg: 0, hits: 0, sub: 0, crit: 0, back: 0, front: 0, perfect: 0, double: 0,
    parry: 0, smite: 0, min: 0, max: 0, first: 0, last: 0,
  };
}

class ActorStats {
  constructor(id) {
    this.id = id;
    this.dmg = 0; this.hits = 0; this.dhits = 0; this.crit = 0; this.back = 0; this.front = 0; this.perfect = 0;
    this.double = 0; this.parry = 0; this.smite = 0; this.max = 0; this.maxSkill = 0;
    this.skills = new Map();
    this.targets = new Map();
    this.heal = 0; this.healSkills = new Map(); this.healTargets = new Map(); this.lifesteal = 0;
    this.overheal = 0; this.healKnown = 0;
    this.taken = 0; this.takenHits = 0; this.takenBy = new Map(); this.deaths = 0;
    this.inLog = []; this.deathList = [];
    this.stagger = 0;
    this.staggerBuckets = [];
    this.staggerLog = [];
    this.first = 0; this.last = 0; this.active = 0; this.lastAct = 0;
    this.buckets = []; this.healBuckets = []; this.takenBuckets = [];
    this.log = [];
    this.logFull = false;
    this.healLog = [];
    this.rdGot = 0; this.rdGave = 0; this.rdFrom = new Map(); this.rdTo = new Map();
  }
}

class Encounter {
  constructor(id, ts) {
    this.id = id;
    this.start = ts;
    this.lastActivity = ts;
    this.end = 0;
    this.active = true;
    this.reason = null;
    this.actors = new Map();
    this.bossActors = new Map();
    this.dungeonBoss = false;
    this.targets = new Map();
    this.bossHitAt = new Map();
    this.hasBoss = false;
    this.bossIds = new Set();
    this.resumed = 0;
    this.wiped = false;
    this.groupDmg = 0;
    this.kills = 0;
    this.dungeonId = 0;
    this.mapId = 0;
    this.name = null;
    this.members = new Set();
    this.names = new Map();
    this.servers = new Map();
    this.classes = new Map();
    this.playerRows = null;
    this.entityInfo = null;
    this.epoch = 0;
    this.casts = [];
    this.charges = [];
    this.effectsOn = [];
    this.effectsOff = [];
    this.breaks = [];
    this.fx = [];
    this.fxOpen = new Map();
    this.fxApps = [];
    this.up = new Map();
  }

  get duration() {
    return Math.max(1000, this.lastActivity - this.start);
  }

  actor(id) {
    let a = this.actors.get(id);
    if (a?.rdShell) a.rdShell = false;
    else if (a) return a;
    {
      if (!a) { a = new ActorStats(id); this.actors.set(id, a); }
      const list = this.pendingDowns?.get(id);
      if (list) { this.pendingDowns.delete(id); for (const at of list) { a.deaths++; if (a.deathList.length < 20) a.deathList.push({ ts: at, log: [], open: 0, word: this.pendWords?.get(`${id}:${at}`) ?? at }); } }
      const rv = this.pendRevives?.get(id);
      if (rv) { this.pendRevives.delete(id); for (const t of rv) { a.revivedAt = t; (a.revives ||= []).push(t); } }
      const pc = this.phaseCut;
      const before = list && pc && !pc.actors.has(id) ? (pc.pendingN ? Math.min(list.length, pc.pendingN.get(id) || 0) : list.filter((at) => at < pc.ts).length) : 0;
      if (before) {
        const c = {};
        for (const [k, v] of Object.entries(new ActorStats(id))) {
          if (k === 'log' || k === 'healLog' || k === 'staggerLog' || k === 'inLog' || k === 'deathList') continue;
          c[k] = v instanceof Map ? new Map() : Array.isArray(v) ? [] : v;
        }
        Object.assign(c, { logN: 0, healLogN: 0, staggerLogN: 0, deaths: before, deathListN: Math.min(before, a.deathList.length) });
        pc.actors.set(id, c);
      }
    }
    return a;
  }

  rdActor(id, withYou = false) {
    let a = this.actors.get(id);
    if (!a && withYou && this.pendingDowns?.has(id)) return this.actor(id);
    if (!a) { a = new ActorStats(id); a.rdShell = true; this.actors.set(id, a); }
    return a;
  }

  bossActor(id) {
    let a = this.bossActors.get(id);
    if (!a) { a = new ActorStats(id); this.bossActors.set(id, a); }
    return a;
  }

  bucket(arr, ts, v) {
    const i = Math.max(0, Math.floor((ts - this.start) / 1000));
    while (arr.length <= i) arr.push(0);
    arr[i] += v;
  }
}

class CombatEngine {
  constructor(world, gd, opts = {}) {
    this.world = world;
    this.gd = gd;
    this.o = { ...DEFAULTS, ...opts };
    this.seq = 0;
    this.current = null;
    this.history = [];
    this.fallback = null;
    this.resetAt = 0;
    this.powerSeen = new Map();
    this.onEnded = null;
    this.lastTs = 0;
    this.recentCasts = [];
    this.selfUses = 0;
    this.recentCharges = [];
    this.recentEffects = [];
    this.upRecent = [];
    this.hitSeq = 0;
    this.effects = new Map();
    this.rdRates = new WeakMap();
    this.effectsEpoch = 0;
    this.hotPools = new Map();
    this.hotChains = new Map();
    this.hotSteps = new Map();
    this.hpNow = new Map();
    this.healthEpoch = this.world.zoneEpoch || 0;
    world.beforeZoneLoad = () => { this._zoneUndo(); if (this.current?.active) this._end(this.current, 'zone'); };
    this.selfHeals = [];
    this.selfHealBase = 0;
    this.staggerLast = new Map();
    this.staggerUp = new Map();
    this.staggerHits = new Map();
    this.staggerPending = new Map();
    this.staggerLearned = new Map();
    this.staggerStats = { known: 0, learned: 0, guessed: 0 };
    for (const [k, v] of Object.entries(gd?.staggerSeed || {})) if (Number(v) > 0) this.staggerLearned.set(Number(k), new Map([[Number(v), 3]]));
    this.ownUses = new Map();
    this.subRecs = new Map();
  }

  setOptions(opts) {
    Object.assign(this.o, opts);
  }

  onEvent(ev) {
    this._healthZone();
    if (this.selfHeals.length && ev.t !== 'hp') this._expireSelfHeals(ev.ts);
    if (ev.ts > this.lastTs) this.lastTs = ev.ts;
    this.evTs = ev.ts;
    if (this.current?.zoneEndAt && ev.ts - this.current.zoneEndAt >= ZONE_END_MS) this._end(this.current, 'zone');
    switch (ev.t) {
      case 'dmg':
      case 'dot':
        this._damage(ev);
        if (ev.t === 'dmg' && !this.gd.isSummonSkill(ev.skill)) this._upUse(ev.actor, ev.skill, ev.ts);
        break;
      case 'heal': {
        if (!ev.hot) { this._hotPool(ev); this.world.noteAction({ actor: ev.actor, skill: ev.skill, ts: ev.ts, heal: true }); this._upUse(ev.actor, ev.skill, ev.ts); break; }
        const healed = this._hotTick(ev);
        if (healed > 0) this._heal(ev.actor, ev.target, ev.skill, healed, ev.ts, true);
        else this.world.noteAction({ actor: ev.actor, skill: ev.skill, ts: ev.ts, heal: true });
        break;
      }
      case 'death':
        this._death(ev);
        break;
      case 'partyHp':
        this.hpNow.set(ev.id, { cur: ev.cur, max: ev.max, ts: ev.ts, self: false });
        this._hpWord(ev.id, ev.ts, ev.cur, ev.max, false, 'frame');
        break;
      case 'hp': {
        const cur = this.current?.active ? this.current : null;
        if (cur && !cur.hasBoss && cur.targets.has(ev.id) && this.world.mobs.get(ev.id)?.boss) { cur.hasBoss = true; cur.bossIds.add(ev.id); }
        const tg = cur ? cur.targets.get(ev.id) : null;
        if (tg && (this.world.mobs.get(ev.id)?.boss || this.world.frenzy?.has(ev.id))) {
          if (Number.isFinite(tg.hpLast) && ev.hp < tg.hpLast) tg.hpLost = (tg.hpLost || 0) + (tg.hpLast - ev.hp);
          if (!Number.isFinite(tg.hpLast)) tg.dmgBase = tg.dmg;
          tg.hpLast = ev.hp;
        }
        if (ev.id && ev.id === this.world.self.id) {
          const o = this.hpNow.get(ev.id);
          this._settleSelfHeals(ev.ts, ev.hp);
          this.hpNow.set(ev.id, { cur: ev.hp, max: Math.max(o?.self ? o.max : 0, ev.hp), ts: ev.ts, self: true });
          this._hpWord(ev.id, ev.ts, ev.hp, this.hpNow.get(ev.id).max, false, 'self');
        } else if (ev.id && this._forceHp(ev)) {
        } else if (ev.id && ev.hp <= 0 && this.world.partyHpIds?.has(ev.id) && this.world.isPlayer(ev.id) && !this.world.summonOwner.has(ev.id) && !this.world.mobs.get(ev.id)?.code) {
          this._hpWord(ev.id, ev.ts, 0, this.hpNow.get(ev.id)?.max || 0, false, 'seen');
        } else if (ev.id && ev.hp > 0 && this.world.partyHpIds?.has(ev.id) && this.world.isPlayer(ev.id) && !this.world.summonOwner.has(ev.id) && !this.world.mobs.get(ev.id)?.code) {
          const z = this._deadAt(ev.id);
          if (z != null && ev.ts - z > ALIVE_AFTER_MS) this._revive(ev.id, ev.ts, ev.ts, ev.hp);
          else if (z == null) this._upWord(ev.id, ev.ts, ev.hp);
        } else if (ev.id && ev.hp > 0 && cur?.down?.has(ev.id)) cur.down.delete(ev.id);
        break;
      }
      case 'cast':
        this._phaseMark(ev);
        this._cast(ev);
        break;
      case 'windup':
        this._phaseMark(ev);
        break;
      case 'charge':
      case 'chargeEnd':
        this._charge(ev);
        break;
      case 'buff':
        this._effectOn(ev);
        if (ev.skill === STAGGER_SKILL && ev.caster === ev.target && !ev.renewed) this._staggerLength(ev);
        break;
      case 'stagger':
        this._stagger(ev);
        break;
      case 'staggerBreak':
        this._staggerBreak(ev);
        break;
      case 'buffEnd':
        this._effectOff(ev);
        break;
      case 'zone':
        this._zoneUndo(ev.ts, true);
        if (this.current?.active && ev.ts - this.current.lastActivity > 2000) {
          if (this.frameOnly?.some((e) => e.enc === this.current && ev.ts - e.ts <= ZONE_FRAME_MS)) this.current.zoneEndAt = ev.ts;
          else this._end(this.current, 'zone');
        }
        break;
      case 'map':
        if (this.world.mapEnter?.at === ev.ts) {
          this._zoneUndo(ev.ts);
          if (this.current?.zoneEndAt) this._end(this.current, 'zone');
        }
        break;
      case 'newconn':
        this._zoneUndo(ev.ts);
        if (this.current?.active) this._end(this.current, 'zone');
        this.effects.clear();
        this.hotPools.clear();
        this.hotChains.clear();
        this.hpNow.clear();
        this.selfHeals.length = 0;
        this.recentCasts.length = 0;
        this.recentCharges.length = 0;
        this.recentEffects.length = 0;
        this.upRecent.length = 0;
        this.staggerLast.clear();
        this.staggerUp.clear();
        this.staggerHits.clear();
        this.staggerPending.clear();
        break;
      default:
        break;
    }
  }

  _group() {
    return this.world.groupIds();
  }

  _inGroup(group, id) {
    return group ? group.has(id) : true;
  }

  _damage(ev) {
    const w = this.world;
    const gd = this.gd;
    w.noteAction(ev);
    const actorOwner = w.resolve(ev.actor);
    const targetOwner = w.resolve(ev.target);
    const npcSkill = gd.isNpcSkill(ev.skill);
    const playerSummon = w.summonSpawns.has(ev.actor) && gd.isPlayerSkill(ev.skill);
    const actorIsPlayer = !npcSkill && (w.isPlayer(actorOwner) || playerSummon || (gd.isPlayerSkill(ev.skill) && !w.isMob(ev.actor)));
    const targetIsPlayer = w.isPlayer(targetOwner) && !w.isMob(ev.target);
    const group = this._group();

    if (ev.actor === ev.target) {
      if (ev.t === 'dmg' && ev.dmg > 1 && w.isPlayer(ev.actor) && !w.summonSpawns.has(ev.actor) && !w.mobs.get(ev.actor)?.code) this._heal(ev.actor, ev.target, ev.skill, ev.dmg, ev.ts, false);
      return;
    }
    if (actorOwner === targetOwner) {
      if (actorIsPlayer && ev.dmg > 1 && ev.t === 'dmg' && w.isPlayer(targetOwner)) this._heal(ev.actor, ev.target, ev.skill, ev.dmg, ev.ts, false);
      return;
    }
    if (actorIsPlayer && targetIsPlayer) {
      const aIn = this._inGroup(group, actorOwner);
      const tIn = this._inGroup(group, targetOwner);
      if ((aIn && tIn) || gd.isHealSkill(ev.skill)) {
        if (ev.dmg > 0) this._heal(ev.actor, ev.target, ev.skill, ev.dmg, ev.ts, false);
        return;
      }
      if (aIn) return this._outgoing(ev, actorOwner, true, group);
      if (tIn) return this._taken(ev, targetOwner, true);
      return this._outgoing(ev, actorOwner, false, group);
    }
    if (actorIsPlayer) return this._outgoing(ev, actorOwner, this._inGroup(group, actorOwner), group);
    if (targetIsPlayer) return this._taken(ev, targetOwner, this._inGroup(group, targetOwner));
  }

  _bossFight(enc, bossId, ts) {
    if (!enc) return this._resume(bossId, ts) || this._start(ts);
    if (!this._bossPull(enc, bossId, ts)) return enc;
    this._end(enc, 'boss-pull');
    return this._resume(bossId, ts) || this._start(ts);
  }

  _bossPull(enc, bossId, ts) {
    if (!this.o.splitBoss) return false;
    if (enc.bossIds.has(bossId)) {
      const m = this.world.mobs.get(bossId);
      const t = enc.targets.get(bossId);
      if (enc.wipedAt && ts - enc.wipedAt > ALIVE_AFTER_MS && !this._wiped(enc)) {
        if (m?.resetAt >= enc.wipedAt) { enc.wipeReset = true; return true; }
      }
      return !!(m?.resetAt && t?.last && m.resetAt > t.last && ts - t.last > BOSS_RESET_IDLE_MS);
    }
    if (!enc.hasBoss) return enc.groupDmg > 0 || this._resumable(bossId, ts) >= 0;
    const w = this.world;
    const code = w.mobs.get(bossId)?.code || 0;
    let lastDeath = 0;
    let replaced = false;
    for (const id of enc.bossIds) {
      const t = enc.targets.get(id);
      const m = w.mobs.get(id);
      if (t?.killedAt > 0 || m?.dead || m?.hp === 0) { lastDeath = Math.max(lastDeath, t?.killedAt || t?.last || 0); continue; }
      if (code && m?.code === code && ts - Math.max(t?.last || 0, m.hpAt || 0) > BOSS_REPLACED_MS) { replaced = true; continue; }
      if (m?.goneAt > 0 && m.goneHow === 'leave' && !m.goneNear && m.goneAt >= (t?.last || 0) && m.goneAt >= (enc.bossHitAt?.get(id) || 0)) { replaced = true; continue; }
      return false;
    }
    return replaced || ts - lastDeath > BOSS_CHAIN_MS;
  }

  _resumable(bossId, ts) {
    const w = this.world;
    const m = w.mobs.get(bossId);
    if (!m || !m.boss || m.dummy || m.dead || m.hp === 0 || (m.maxHp > 0 && m.hp >= m.maxHp * 0.99)) return -1;
    for (let i = 0; i < Math.min(5, this.history.length); i++) {
      const f = this.history[i];
      if (ts - f.lastActivity > RESUME_MS || f.lastActivity <= this.resetAt) break;
      if (f.bossIds.has(bossId) && !f.wiped && !(f.wipedAt && m.resetAt >= f.wipedAt) && !f.targets.get(bossId)?.killedAt && f.epoch === (w.zoneEpoch || 0)) return i;
    }
    return -1;
  }

  _resume(bossId, ts) {
    const i = this._resumable(bossId, ts);
    if (i < 0) return null;
    const f = this.history.splice(i, 1)[0];
    f.active = true;
    f.reason = null;
    f.end = 0;
    f.wiped = false;
    f.wipedAt = 0;
    f.usedAfterWipe = false;
    f.wipeReset = false;
    f.zoneEndAt = 0;
    for (const [id, d] of [...(f.down || [])]) {
      const lf = this.life?.get(id);
      const rose = lf ? (lf.rose ?? lf.up) : null;
      if (lf && lf.zero == null && rose > d.ts) { f.down.delete(id); const a = f.actors.get(id); if (a) { this._markRevive(a, rose); a.hpSeen = null; a.hpSeenAt = null; } else this._pendRevive(f, id, rose); }
    }
    f.rowMap = null;
    f.playerRows = null;
    f.entityInfo = null;
    f.resumed++;
    for (const [at, actor, skill] of this.upRecent) if (at > f.lastActivity && at <= ts) this._upUse(actor, skill, at, f, false);
    this._prepull(f, ts);
    this._fxAlready(f, ts, f.lastActivity);
    this.current = f;
    this.fallback = this.history[0] || null;
    this.onResumed?.(f);
    return f;
  }

  _start(ts) {
    const enc = new Encounter(++this.seq, ts);
    enc.dungeonId = this.world.party.dungeonId || 0;
    enc.mapId = this.world.mapId || 0;
    enc.mapVisit = this.world.mapVisit || 0;
    enc.epoch = this.world.zoneEpoch || 0;
    enc.selfId = this.world.self.id || 0;
    this._prepull(enc, ts);
    this._fxAlready(enc, ts);
    this.current = enc;
    return enc;
  }

  _prepull(enc, ts) {
    const place = `${this.world.connSeq || 0}:${this.world.zoneEpoch || 0}`;
    const from = enc.resumed ? enc.lastActivity : ts - PREPULL_MS;
    const downs = (this.downsBefore || []).filter((d) => d.place === place && d.ts >= ts - PREPULL_MS && d.ts > from && d.ts <= ts && !d.up);
    if (downs.length) this.downsBefore = this.downsBefore.filter((d) => !downs.includes(d));
    for (const d of downs) {
      const at = Math.max(d.ts, enc.start);
      enc.members.add(d.id);
      this._lifeCounted(d.id);
      const fo = this.frameOnly?.find((e) => e.kind === 'before' && e.d === d);
      if (fo) Object.assign(fo, { kind: 'pend', enc, id: d.id, at });
      const row = enc.actors.get(d.id), away = !!d.away || this._elsewhere(d.id, d.ts, true);
      if (d.id !== this.world.self?.id && (!this.inDungeon() || away) && (away || !row)) {
        (enc.down ||= new Map()).set(d.id, { ts: at, hp: true });
        const pd = (enc.pendingDowns ||= new Map());
        { const prev = pd.get(d.id)?.at(-1), lr = this.life?.get(d.id)?.lastRose; if (prev != null && lr > prev && lr < d.ts) this._pendRevive(enc, d.id, lr); }
        (pd.get(d.id) || pd.set(d.id, []).get(d.id)).push(at);
        (enc.pendWords ||= new Map()).set(`${d.id}:${at}`, d.ts);
        continue;
      }
      const a = enc.actor(d.id);
      { const prev = enc.down?.get(d.id), lr = this.life?.get(d.id)?.lastRose; if (prev && lr > prev.ts && lr < d.ts) { enc.down.delete(d.id); this._markRevive(a, lr); } }
      a.deaths++; this._deathNote(a, at);
      { const de = a.deathList.at(-1); if (de?.ts === at) de.word = d.ts; }
      if (fo) Object.assign(fo, { kind: 'down', a, entry: a.deathList.find((x) => x.ts === at) || null });
      (enc.down ||= new Map()).set(d.id, { ts: at, hp: true });
    }
    const add = (recent, into) => {
      const after = into.length ? into[into.length - 1][0] : 0;
      const added = [];
      for (const c of recent) if (c[0] >= ts - PREPULL_MS && c[0] <= ts && c[0] > after) { into.push(c); added.push(c); }
      return added;
    };
    const uses = [...add(this.recentCasts, enc.casts).map(([at, actor, skill]) => [at, actor, skill]), ...add(this.recentCharges, enc.charges).map(([at, skill, , self]) => [at, self, skill])];
    for (const [at, actor, skill] of uses.sort((a, b) => a[0] - b[0])) this._upUse(actor, skill, at, enc, false);
    add(this.recentEffects, enc.effectsOn);
  }

  _nameless(raw) {
    return !(raw >= 11_000_000 && raw <= 19_999_999) && !this.gd.isItem(raw) && !this.gd.skillName(raw);
  }

  _cast(ev) {
    if (!ev.skill) return;
    const w = this.world;
    const owner = w.resolve(ev.actor);
    const player = (w.isPlayer(owner) && !w.isMob(ev.actor)) || (this.gd.isPlayerSkill(ev.skill) && !w.isMob(ev.actor));
    if (!player) return;
    w.noteSkillUse(ev.actor, ev.skill);
    if (w.self.id && ev.actor === w.self.id && this._ownUse(ev.skill)) this.selfUses++;
    const c = [ev.ts, ev.actor, ev.skill];
    remember(this.recentCasts, c, ev.ts, 400);
    const enc = this.current?.active ? this.current : null;
    if (enc && enc.casts.length < this.o.castsPerFight) enc.casts.push(c);
    if (w.isPlayer(ev.actor) && !w.isMob(ev.actor) && this._ownUse(ev.skill)) {
      const lf = this.life?.get(ev.actor);
      if (lf && lf.zero != null && ev.ts > lf.zero + ALIVE_AFTER_MS && this.lifeConn === `${w.connSeq || 0}:${w.zoneEpoch || 0}`) this._revive(ev.actor, ev.ts, ev.ts);
      for (const d of this.downsBefore || []) if (d.id === ev.actor && !d.up && ev.ts > d.ts + ALIVE_AFTER_MS) d.up = ev.ts;
    }
    if (enc && w.isPlayer(ev.actor) && !w.isMob(ev.actor) && this._ownUse(ev.skill)) {
      const a = enc.actors.get(ev.actor);
      if (a && !(a.upAt > ev.ts)) a.upAt = ev.ts;
      if (a && enc.wipedAt && ev.ts > enc.wipedAt + ALIVE_AFTER_MS && w.groupIds()?.has(ev.actor)) enc.usedAfterWipe = true;
    }
    this._upUse(ev.actor, ev.skill, ev.ts, enc);
  }

  _phaseMark(ev) {
    const enc = this.current?.active ? this.current : null;
    if (!enc || enc.phaseCut || !PHASE_MARKS.has(ev.skill) || !enc.bossIds.has(ev.actor)) return;
    this._phaseCut(enc, ev.ts);
  }

  _phaseCut(enc, ts) {
    const copy = (a) => {
      const c = {};
      for (const [k, v] of Object.entries(a)) {
        if (k === 'log' || k === 'healLog' || k === 'staggerLog' || k === 'inLog' || k === 'deathList') continue;
        if (v instanceof Map) c[k] = new Map([...v].map(([kk, vv]) => [kk, vv && typeof vv === 'object' ? { ...vv } : vv]));
        else if (Array.isArray(v)) c[k] = v.slice();
        else c[k] = v;
      }
      c.logN = a.log.length; c.healLogN = a.healLog.length; c.staggerLogN = a.staggerLog.length;
      c.deathListN = a.deathList.length;
      return c;
    };
    const all = (m) => new Map([...m].map(([id, a]) => [id, copy(a)]));
    const up = new Map([...enc.up].map(([k, s]) => [k, { ...s, pend: s.pend.slice(), ...(s.recent ? { recent: s.recent.slice() } : {}) }]));
    enc.phaseCut = { ts, actors: all(enc.actors), bossActors: all(enc.bossActors), up, castsN: enc.casts.length, chargesN: enc.charges.length, fxAppsN: enc.fxApps.length, pendingN: new Map([...(enc.pendingDowns || [])].map(([id, l]) => [id, l.length])) };
    for (const r of enc.healHold || []) r.pre = true;
    for (const list of this.staggerHits.values()) for (const h of list) h.pre = true;
    for (const p of this.selfHeals) {
      const r = p.rec;
      const c = r?.s && enc.actors.get(r.a.id) === r.a ? enc.phaseCut.actors.get(r.a.id) : null;
      if (c && c !== r.a) r.p1 = { a: c, s: c.healSkills?.get(r.hot ? -r.code : r.code) || null };
    }
  }

  _ownUse(raw) {
    if (!(raw >= 11_000_000 && raw <= 19_999_999)) return false;
    let v = this.ownUses.get(raw);
    if (v === undefined) {
      const gd = this.gd;
      v = !gd.toggleTick?.(raw) && !this._subRecord(raw) && (/^Dodge$/i.test(gd.skillName(raw) || '') || (!gd.isPassive(raw) && !gd.effectOf(raw)));
      if (this.ownUses.size < 50000) this.ownUses.set(raw, v);
    }
    return v;
  }

  _subRecord(raw) {
    if (!Number.isInteger(raw) || raw % 10 === 0 || !(raw >= 11_000_000 && raw <= 19_999_999)) return false;
    let v = this.subRecs.get(raw);
    if (v === undefined) {
      const gd = this.gd;
      v = !gd.isPassive(raw) && !gd.effectOf(raw) && (!!gd.selfFired?.(raw) || !!gd.toggleTick?.(raw));
      if (this.subRecs.size < 50000) this.subRecs.set(raw, v);
    }
    return v;
  }

  _upUse(actor, skill, ts, enc = this.current?.active ? this.current : null, keep = true) {
    if (!actor || !this._ownUse(skill)) return;
    const w = this.world;
    if (w.spawned.has(actor) || w.summonOwner.has(actor) || w.mobs.get(actor)?.code) return;
    if (keep) {
      const a = this.upRecent;
      a.push([ts, actor, skill]);
      if (a.length > 24000 || ts - a[0][0] > RESUME_MS + 30000) {
        let drop = 0;
        while (drop < a.length && (ts - a[drop][0] > RESUME_MS || a.length - drop > 20000)) drop++;
        if (drop) a.splice(0, drop);
      }
    }
    if (!enc) return;
    let s = enc.up.get(actor);
    if (!s) {
      if (enc.up.size >= 2000) return;
      s = { ms: 0, last: -1, pend: [] };
      enc.up.set(actor, s);
    }
    const t = Math.max(ts, enc.start);
    upFold(s, enc.lastActivity);
    if (t > enc.lastActivity) {
      if (s.pend.length < 4096) { let i = s.pend.length; while (i > 0 && s.pend[i - 1] > t) i--; s.pend.splice(i, 0, t); }
      return;
    }
    upStep(s, t);
  }

  _uptime(enc, key, dur = enc.duration) {
    const s = enc.up.get(key);
    if (!s) return 0;
    const end = enc.start + dur;
    let { ms, last } = s;
    for (const t of s.pend) {
      if (t > Math.min(end, enc.lastActivity)) break;
      if (last >= 0 && t >= last) ms += Math.min(UPTIME_MS, t - last);
      if (t >= last) last = t;
    }
    if (last < 0) return 0;
    ms += Math.max(0, Math.min(UPTIME_MS, end - last));
    return Math.max(0, Math.min(1, ms / Math.max(1, dur)));
  }

  _rowUptime(enc, key, dur = enc.duration) {
    const w = this.world;
    const player = enc.up.has(key) || (!enc.active && enc.upNone ? !enc.upNone.has(key) : enc.epoch !== (w.zoneEpoch || 0) || w.isPlayer(key));
    return player ? this._uptime(enc, key, dur) : null;
  }

  _effectOn(ev) {
    const w = this.world;
    this._effectsZone();
    let on = this.effects.get(ev.target);
    if (!on) {
      if (this.effects.size > 4000) this.effects.clear();
      on = new Map();
      this.effects.set(ev.target, on);
    }
    if (on.size > 200) on.delete(on.keys().next().value);
    const was = on.get(ev.inst);
    const continues = ev.renewed && was?.skill === ev.skill && was.by === ev.caster && (was.dur < 0 || ev.ts <= was.at + was.dur);
    const firstF = this.gd.effectFirst(ev.effect);
    let blocked = false;
    if (firstF.length) {
      const g = this.gd.effectGroup(ev.effect);
      for (const [k, o] of on) if (k !== ev.inst && o.effect && !o.blocked && firstF.includes(Math.floor(o.effect / 100000)) && this.gd.effectGroup(o.effect) === g && (o.dur < 0 || ev.ts <= o.at + o.dur)) { blocked = true; break; }
    }
    on.set(ev.inst, { skill: ev.skill, by: ev.caster, ts: continues && !was.blocked ? was.ts : ev.ts, at: ev.ts, dur: ev.dur, effect: ev.effect, lvl: ev.lvl || 0, owner: w.resolve(ev.caster), ...(blocked ? { blocked: true } : {}) });
    const owner = w.resolve(ev.caster);
    const enc = this.current?.active ? this.current : null;
    if (!(w.isPlayer(owner) && !w.isMob(ev.caster))) {
      if (enc && was) this._fxGone(enc, ev.target, ev.inst, ev.ts);
      return;
    }
    const c = [ev.ts, ev.caster, ev.target, ev.skill, ev.dur, w.isMob(ev.target) ? 1 : 0];
    remember(this.recentEffects, c, ev.ts, 400);
    if (enc && enc.effectsOn.length < this.o.castsPerFight) enc.effectsOn.push(c);
    if (enc) this._fx(enc, ev.ts, owner, ev.target, ev.skill, ev.dur, ev.inst);
  }

  _fx(enc, ts, owner, target, skill, dur, inst, app = true, putFor = dur) {
    const w = this.world;
    if (w.resolve(target) !== target || !w.isPlayer(target) || w.isMob(target)) return;
    const g = w.groupIds();
    if (!g || !g.has(target)) return;
    const k = `${target}/${inst}`;
    const until = dur >= 0 ? ts + dur : -1;
    const ally = owner !== target && g.has(owner);
    const cur = enc.fxOpen.get(k);
    if (cur) {
      if (cur.by === owner && this.gd.normalize(cur.skill) === this.gd.normalize(skill) && (cur.until < 0 || ts <= cur.until + 500)) {
        const recast = (dur < 0 || dur >= PULSE_MS) && this._justUsed(enc, owner, skill, ts);
        if (cur.until < 0 || ts <= cur.until) {
          cur.until = until;
          if (ally && app && recast) this._boonApp(enc, ts, target, owner, skill, putFor);
          return;
        }
        app = app && recast;
      }
      cur.z = cur.until >= 0 ? Math.min(ts, cur.until) : ts;
      enc.fxOpen.delete(k);
    }
    if (ally && app) this._boonApp(enc, ts, target, owner, skill, putFor);
    if (enc.fx.length >= FX_MAX) return;
    const s = { on: target, by: owner, skill, g: g.has(owner) ? 1 : 0, a: ts, z: null, until };
    enc.fx.push(s);
    enc.fxOpen.set(k, s);
  }

  _fxGone(enc, target, inst, ts) {
    const k = `${target}/${inst}`;
    const sp = enc.fxOpen.get(k);
    if (!sp) return;
    sp.z = Math.max(sp.a, sp.until >= 0 ? Math.min(ts, sp.until) : ts);
    enc.fxOpen.delete(k);
  }

  _boonApp(enc, ts, on, by, skill, dur) {
    const list = enc.fxApps;
    const code = this.gd.normalize(skill);
    for (let i = list.length - 1; i >= 0 && ts - list[i][0] < 300; i--) {
      if (list[i][1] === on && list[i][2] === by && this.gd.normalize(list[i][3]) === code) return;
    }
    if (list.length < BOON_APPS) list.push([ts, on, by, skill, dur]);
  }

  _justUsed(enc, owner, skill, ts) {
    const code = this.gd.normalize(skill);
    for (let i = enc.casts.length - 1; i >= 0; i--) {
      const c = enc.casts[i];
      if (c[0] < ts - 1500) break;
      if (c[0] <= ts + 50 && this.gd.normalize(c[2]) === code && this._ownUse(c[2]) && this.world.resolve(c[1]) === owner) return true;
    }
    return false;
  }

  _fxAlready(enc, ts, after = -Infinity) {
    const w = this.world;
    const g = w.groupIds();
    if (!g) return;
    this._effectsZone();
    for (const id of g) {
      const on = this.effects.get(id);
      if (!on) continue;
      for (const [inst, e] of on) {
        if (e.ts == null || (e.dur >= 0 && e.at + e.dur <= ts) || enc.fxOpen.has(`${id}/${inst}`)) continue;
        const owner = w.resolve(e.by);
        if (!w.isPlayer(owner) || w.isMob(e.by)) continue;
        this._fx(enc, e.ts, owner, id, e.skill, e.dur >= 0 ? e.at + e.dur - e.ts : -1, inst, e.ts > after, e.dur);
      }
    }
  }

  _effectsZone() {
    const w = this.world;
    const epoch = w.zoneEpoch || 0;
    if (epoch === this.effectsEpoch) return;
    this.effectsEpoch = epoch;
    this.fxEnded = [];
    const since = w.zoneSince ?? Infinity;
    for (const [id, on] of [...this.effects]) {
      for (const [inst, e] of [...on]) if (!(e.at >= since)) on.delete(inst);
      if (!on.size) this.effects.delete(id);
    }
  }

  _effectOff(ev) {
    const w = this.world;
    const on = this.effects.get(ev.target);
    const was = on?.get(ev.inst);
    if (on) on.delete(ev.inst);
    if (was?.effect && this.gd.isTriggerEffect?.(was.effect) && (this.fxEnded ||= []).push({ target: ev.target, e: was, at: ev.ts }) > 64) this.fxEnded.shift();
    const cur = this.current?.active ? this.current : null;
    if (cur) this._fxGone(cur, ev.target, ev.inst, ev.ts);
    if (!ev.by || !was) return;
    const enc = this.current?.active ? this.current : null;
    if (!enc || enc.effectsOff.length >= 20000) return;
    const g = w.groupIds();
    const from = w.resolve(was.by);
    const target = w.resolve(ev.target);
    const playerSummon = !w.isPlayer(from) && w.summonSpawns.has(was.by) && this.gd.isPlayerSkill(was.skill);
    const hostile = w.isPlayer(from)
      ? !!g && !g.has(from) && g.has(target) && w.isPlayer(target)
      : !playerSummon && (w.isMob(was.by) || this.gd.isNpcSkill(was.skill));
    enc.effectsOff.push([ev.ts, ev.by, ev.skill, ev.target, was.skill, hostile ? 1 : 0, w.isMob(ev.target) ? 1 : 0]);
  }

  _charge(ev) {
    const c = [ev.ts, ev.skill, ev.t === 'charge' ? 0 : 1, this.world.self.id || 0];
    remember(this.recentCharges, c, ev.ts, 40);
    const enc = this.current?.active ? this.current : null;
    if (enc && enc.charges.length < 5000) enc.charges.push(c);
    this._upUse(c[3], ev.skill, ev.ts, enc);
  }

  _outgoing(ev, owner, isGroup, group) {
    let enc = this.current?.active ? this.current : null;
    const mob = this.world.mobs.get(ev.target);
    const isBoss = !!(mob && (mob.boss || mob.dummy));
    if (isGroup && isBoss) {
      enc = this._bossFight(enc, ev.target, ev.ts);
      enc.hasBoss = true;
      enc.bossIds.add(ev.target);
    } else if (!enc) {
      if (!isGroup) return;
      enc = this._start(ev.ts);
    }

    const code = this.gd.normalize(ev.skill);
    this._hit(enc, enc.actor(ev.actor), ev, code, true);
    let rate = null;
    if (isGroup) {
      rate = this.rdRates.get(enc) || this.rdRates.set(enc, new Map()).get(enc);
      if (ev.t === 'dmg' && ev.actor === owner && ev.dmg > 0) {
        const r = rate.get(owner) || rate.set(owner, [0, 0]).get(owner);
        r[0]++;
        if (ev.smite) r[1]++;
      }
    }
    const ok = (g, at) => enc.actors.has(g) || enc.members.has(g) || at >= enc.start;
    const rd = isGroup && group && mob && mob.code && !this.world.isPlayer(this.world.resolve(ev.target)) ? this._rdps(ev, owner, group, mob, { ok, rate }) : null;
    if (rd) this._rdCredit(enc, ev, owner, rd, false);
    if (ev.t === 'dmg' && mob && (mob.boss || mob.dummy || mob.stagger)) this._staggerHit(ev);
    if (mob && mob.boss) {
      this._hit(enc, enc.bossActor(ev.actor), ev, code, false);
      if (rd) this._rdCredit(enc, ev, owner, rd, true);
      if (mob.code >= DUNGEON_NPC_MIN && mob.code <= DUNGEON_NPC_MAX) enc.dungeonBoss = true;
    }
    const d = ev.dmg;

    let t = enc.targets.get(ev.target);
    if (!t) {
      t = { id: ev.target, dmg: 0, groupDmg: 0, mineDmg: 0, mineLast: 0, first: ev.ts, last: ev.ts, killedAt: 0 };
      if (mob && Number.isFinite(mob.hp) && mob.hp >= 0) { t.hpLast = mob.hp; t.dmgBase = 0; }
      enc.targets.set(ev.target, t);
    }
    t.dmg += d;
    t.last = ev.ts;
    if (isGroup && group) { t.mineDmg += d; t.mineLast = ev.ts; }
    if (isGroup) {
      if (group) enc.members.add(owner);
      t.groupDmg += d;
      enc.groupDmg += d;
      if (ev.ts > enc.lastActivity) { enc.lastActivity = ev.ts; this._healFlush(enc); }
    }
  }

  _rdps(ev, owner, group, mob, o = {}) {
    const d = ev.dmg;
    if (!(d > 0)) return null;
    const w = this.world;
    const ts = ev.ts;
    this._effectsZone();
    const giverOf = (by, at) => { const g = w.resolve(by); return g && g !== owner && group.has(g) && w.isPlayer(g) && !w.isMob(g) && (!o.ok || o.ok(g, at)) ? g : 0; };
    const trig = this.gd.triggerEffects(ev.skill);
    if (trig) {
      const mine = [...(this.effects.get(ev.actor)?.values() || [])];
      const own = mine.some((e) => trig.includes(e.effect) && (e.dur < 0 || ts <= e.at + e.dur) && w.resolve(e.owner || e.by) === owner);
      if (!own) {
        const ended = (this.fxEnded || []).filter((x) => x.target === ev.actor && x.at <= ts && ts - x.at <= 300).map((x) => ({ ...x.e, dur: Math.max(0, x.at - x.e.at) }));
        let set = false;
        for (const e of [...mine, ...ended]) {
          if (!trig.includes(e.effect) || !(e.dur < 0 || ts <= e.at + e.dur + 300)) continue;
          if (w.resolve(e.owner || e.by) === owner) continue;
          set = true;
          const giver = giverOf(e.owner || e.by, e.ts);
          if (giver) return [[giver, this.gd.normalize(e.skill), d, e.ts]];
        }
        if (set) return null;
      }
    }
    const active = (fx, since = -Infinity) => (fx ? [...fx.values()].filter((e) => e.effect && e.at >= since && (e.dur < 0 || ts <= e.at + e.dur)) : []);
    const B = [['amp', mob.boss ? ['boost', 'boss'] : ['boost'], mob.boss ? ['taken', 'takenBoss'] : ['taken'], 10000], ['ratio', ['ratio'], [], 10000]];
    if (ev.crit) B.push(['crit', ['critdmg'], ['critdmgT'], 15000]);
    if (ev.back) B.push(['back', ['back'], ['backT'], 10000]);
    if (ev.front) B.push(['front', ['front'], ['frontT'], 10000]);
    if (ev.smite) B.push(['smite', ['smite'], [], 0]);
    const FULL = side => (side === 1 ? ['boost', 'boss', 'ratio', 'critdmg', 'back', 'front', 'smite'] : ['taken', 'takenBoss', 'critdmgT', 'backT', 'frontT']).filter((k) => mob.boss || (k !== 'boss' && k !== 'takenBoss'));
    const pick = (list, side) => {
      const groups = new Set(list.map((e) => this.gd.effectGroup(e.effect)));
      const fams = new Set(list.map((e) => Math.floor(e.effect / 100000)));
      const full = FULL(side);
      const best = new Map();
      for (const e of list) {
        if (this.gd.effectLoses(e.effect).some((g) => groups.has(g))) continue;
        if (this.gd.effectYields(e.effect).some((f) => fams.has(f))) continue;
        if (e.blocked) continue;
        const vals = B.map((b) => b[side].reduce((n, k) => n + this.gd.effectValue(e.effect, e.lvl, k), 0));
        const tot = vals.reduce((n, v) => n + v, 0);
        const whole = full.reduce((n, k) => n + this.gd.effectValue(e.effect, e.lvl, k), 0);
        if (!(whole > 0)) continue;
        const g = this.gd.effectGroup(e.effect);
        const was = best.get(g);
        const key = [vals[0], Math.floor(e.effect / 1e6) === 181 ? 1 : 0, whole, e.lvl || 0];
        let more = !was;
        for (let i = 0; !more && i < key.length; i++) { if (key[i] !== was.key[i]) { more = key[i] > was.key[i]; break; } }
        if (more) best.set(g, { vals, tot, key, giver: giverOf(e.owner || e.by, e.ts), code: this.gd.normalize(e.skill), effect: e.effect, at: e.ts });
      }
      return [...best.values()];
    };
    const onA = pick(active(this.effects.get(ev.actor)), 1);
    const onT = pick(active(this.effects.get(ev.target), mob.codeAt || -Infinity), 2);
    const all = [...onA, ...onT];
    if (!all.some((x) => x.giver)) return null;
    const parts = [];
    for (let j = 0; j < B.length; j++) {
      const S = all.reduce((n, x) => n + x.vals[j], 0);
      const C = all.reduce((n, x) => n + (x.giver ? x.vals[j] : 0), 0);
      if (!(C > 0)) continue;
      let u;
      if (B[j][0] === 'smite') {
        const r = o.rate?.get(owner);
        if (!r || r[0] < RD_RATE_MIN || !(r[1] > 0)) continue;
        u = 0.5 * Math.min(1, (C / 10000) / (r[1] / r[0]));
      } else u = C / (B[j][3] + S);
      parts.push([j, Math.min(0.99, u), C]);
    }
    if (!parts.length) return null;
    const F = 1 - parts.reduce((p, [, u]) => p * (1 - u), 1);
    const lam = all.map((x) => (x.giver ? parts.reduce((n, [j, u, C]) => n - Math.log(1 - u) * (x.vals[j] / C), 0) : 0));
    const L = lam.reduce((n, v) => n + v, 0);
    if (!(L > 0)) return null;
    const out = [];
    all.forEach((x, i) => { if (x.giver && lam[i] > 0) out.push([x.giver, x.code, d * F * (lam[i] / L), x.at]); });
    return out.length ? out : null;
  }

  _rdCredit(enc, ev, owner, rd, boss) {
    const a = boss ? enc.bossActor(ev.actor) : enc.actor(ev.actor);
    for (const [giver, code, amt] of rd) {
      if (!(amt > 0)) continue;
      a.rdGot += amt;
      const kf = `${giver}:${code}`;
      if (a.rdFrom.size < 512 || a.rdFrom.has(kf)) a.rdFrom.set(kf, (a.rdFrom.get(kf) || 0) + amt);
      const g = boss ? enc.bossActor(giver) : enc.rdActor(giver, !this._elsewhere(giver, ev.ts));
      if (!boss) (enc.rdMembers ||= new Set()).add(giver);
      g.rdGave += amt;
      const kt = `${owner}:${code}`;
      if (g.rdTo.size < 512 || g.rdTo.has(kt)) g.rdTo.set(kt, (g.rdTo.get(kt) || 0) + amt);
    }
  }

  _hit(enc, a, ev, code, withLifesteal) {
    const d = ev.dmg;
    a.dmg += d;
    a.hits++;
    if (ev.t !== 'dot') a.dhits++;
    if (ev.crit) a.crit++;
    if (ev.back) a.back++;
    if (ev.front) a.front++;
    if (ev.perfect) a.perfect++;
    if (ev.double) a.double++;
    if (ev.parry) a.parry++;
    if (ev.smite) a.smite++;
    if (d > a.max) { a.max = d; a.maxSkill = code; }
    const key = ev.t === 'dot' ? -code : code;
    let s = a.skills.get(key);
    if (!s) { s = newSkill(code, ev.skill, ev.t === 'dot'); a.skills.set(key, s); }
    s.dmg += d;
    s.hits++;
    s.sub += ev.hits ? ev.hits - 1 : 0;
    if (ev.crit) s.crit++;
    if (ev.back) s.back++;
    if (ev.front) s.front++;
    if (ev.perfect) s.perfect++;
    if (ev.double) s.double++;
    if (ev.parry) s.parry++;
    if (ev.smite) s.smite++;
    if (!s.min || d < s.min) s.min = d;
    if (d > s.max) s.max = d;
    if (enc.phaseCut) {
      if (!s.min2 || d < s.min2) s.min2 = d;
      if (d > (s.max2 || 0)) s.max2 = d;
      if (d > (a.max2 || 0)) { a.max2 = d; a.maxSkill2 = code; }
    }
    if (!s.first) s.first = ev.ts;
    s.last = ev.ts;
    a.targets.set(ev.target, (a.targets.get(ev.target) || 0) + d);
    if (withLifesteal && ev.lifesteal) { a.lifesteal += ev.lifesteal; a.heal += ev.lifesteal; enc.bucket(a.healBuckets, ev.ts, ev.lifesteal); }
    this._activity(a, ev.ts);
    enc.bucket(a.buckets, ev.ts, d);
    this._log(a, ev, code);
  }

  _taken(ev, victimOwner, isGroup) {
    let enc = this.current?.active ? this.current : null;
    const mob = this.world.mobs.get(ev.actor);
    const fromBoss = !!(mob && mob.boss);
    if (!enc && (!isGroup || ev.dmg <= 0)) return;
    if (isGroup && fromBoss) {
      enc = this._bossFight(enc, ev.actor, ev.ts);
      enc.hasBoss = true;
      enc.bossIds.add(ev.actor);
      enc.bossHitAt?.set(ev.actor, ev.ts);
    } else if (!enc) enc = this._start(ev.ts);
    const a = enc.actor(victimOwner);
    if (isGroup && this.world.groupIds()) enc.members.add(victimOwner);
    const h = this.hpNow.get(ev.target);
    if (h) h.cur = Math.max(0, h.cur - ev.dmg);
    a.taken += ev.dmg;
    a.takenHits++;
    const src = this.world.mobs.get(ev.actor)?.code ? ev.actor : this.world.resolve(ev.actor);
    const k = src + ':' + ev.skill;
    const tb = a.takenBy.get(k) || { source: src, skill: ev.skill, dmg: 0, hits: 0, max: 0 };
    tb.dmg += ev.dmg; tb.hits++; if (ev.dmg > tb.max) tb.max = ev.dmg;
    if (enc.phaseCut && ev.dmg > (tb.max2 || 0)) tb.max2 = ev.dmg;
    a.takenBy.set(k, tb);
    enc.bucket(a.takenBuckets, ev.ts, ev.dmg);
    if (ev.target === victimOwner) {
      const hh = this._hpKnown(ev.target, ev.ts);
      this._inNote(a, [ev.ts, 0, src, ev.skill, ev.dmg, hh ? hh.cur : null, hh ? hh.max : null, this.world.isPlayer(src) && !this.world.mobs.get(src)?.code ? 1 : 0, this._entity(enc, src)?.name || null]);
    }
    if (!a.first) a.first = ev.ts;
    if (isGroup && ev.ts > enc.lastActivity) { enc.lastActivity = ev.ts; this._healFlush(enc); }
  }

  _hpKnown(id, ts) {
    const h = this.hpNow.get(id);
    return h && h.max > 0 && Number.isFinite(h.cur) && (h.self || ts - h.ts <= 3000) ? h : null;
  }

  _inNote(a, rec) {
    const log = a.inLog;
    log.push(rec);
    const cut = rec[0] - IN_KEEP_MS;
    let i = 0;
    while (i < log.length && log[i][0] < cut) i++;
    const drop = Math.max(i, log.length - IN_MAX);
    if (drop > 0) log.splice(0, drop);
    const d = a.deathList.at(-1);
    if (d && d.open && rec[0] <= d.open && rec[1] === 0) d.log.push(rec);
  }

  _inHp(id, ts, cur, max) {
    const enc = this.current?.active ? this.current : null;
    const a = enc?.actors.get(id);
    if (!a || !(max > 0) || !Number.isFinite(cur)) return;
    const last = a.inLog.findLast?.((r) => r[1] === 2);
    if (last && last[5] === cur && last[6] === max && ts - last[0] < 2000) return;
    this._inNote(a, [ts, 2, 0, 0, 0, cur, max, 0]);
  }

  _hpWord(id, ts, cur, max, onChange = false, src = null) {
    const enc = this.current?.active ? this.current : null;
    if (src === 'seen' && cur <= 0 && this.frameOnly?.length) this.frameOnly = this.frameOnly.filter((e) => !(((e.d && e.d.id) || e.id) === id && Math.abs(ts - e.ts) <= 3000));
    const place = `${this.world.connSeq || 0}:${this.world.zoneEpoch || 0}`;
    if (this.hpWordsConn !== place) { this.hpWords?.clear(); this.hpWordsConn = place; }
    const before = (this.hpWords ||= new Map()).get(id);
    if (this.hpWords.size > 500) this.hpWords.clear();
    const z0 = src === 'seen' && cur > 0 ? this._deadAt(id) : null;
    const deadNow = z0 != null && ts - z0 <= ALIVE_AFTER_MS;
    if (z0 != null && !deadNow) this._revive(id, ts, ts, cur);
    if (!deadNow) this.hpWords.set(id, { cur, ts });
    const life = this._life();
    const lp = life.get(id);
    if (cur > 0) { if (!deadNow) life.set(id, { up: ts, zero: null, rose: lp && lp.zero == null ? (lp.rose ?? lp.up) : ts }); }
    else if (!lp || lp.zero == null) life.set(id, { up: lp ? lp.up : null, zero: ts, lastRose: lp ? (lp.rose ?? lp.up) : null });
    const seenDeath = src === 'seen' && cur <= 0 && !!lp && lp.up != null && (lp.zero == null || (Math.abs(ts - lp.zero) <= 3000 && !lp.counted)) && !enc?.down?.has(id);
    const a = enc?.actors.get(id);
    const rdOnly = !!a?.rdShell;
    if (!a || rdOnly) {
      if (enc && cur <= 0 && ((before && before.cur > 0 && ts >= before.ts && (ts - before.ts <= SILENT_MS || id === this.world.self?.id)) || seenDeath) && (id === this.world.self?.id || new Set(this.world.partyIds?.() || []).has(id)) && !enc.down?.has(id)) {
        if ((this.inDungeon() && !this._elsewhere(id, ts)) || id === this.world.self?.id || ((src === 'seen' || rdOnly) && !this._elsewhere(id, ts))) {
          enc.members?.add(id);
          const a3 = enc.actor(id);
          a3.hpSeen = cur; a3.hpSeenAt = ts;
          const n = a3.deaths, k = a3.deathList.length;
          this._playerDown(enc, a3, id, ts);
          if (src === 'frame' && a3.deaths > n) this._frameOnly({ kind: 'down', enc, a: a3, id, ts, entry: a3.deathList.length > k ? a3.deathList[a3.deathList.length - 1] : null });
        } else {
          (enc.down ||= new Map()).set(id, { ts, hp: true });
          enc.members?.add(id);
          const pd = (enc.pendingDowns ||= new Map());
          (pd.get(id) || pd.set(id, []).get(id)).push(ts);
          this._lifeCounted(id);
          if (src === 'frame') this._frameOnly({ kind: 'pend', enc, id, ts });
        }
      } else if (enc && cur <= 0 && src === 'seen' && enc.pendingDowns?.has(id) && !this._elsewhere(id, ts)) {
        enc.members?.add(id);
        const a4 = enc.actor(id);
        a4.hpSeen = cur; a4.hpSeenAt = ts;
      } else if (enc && cur > 0) { if (!deadNow && enc.down?.has(id)) { enc.down.delete(id); this._pendRevive(enc, id, ts); } }
      else if (!enc) this._downBefore(id, ts, cur, before, place, src, seenDeath);
      return;
    }
    const own = id === this.world.self?.id;
    const fresh = a.hpSeen == null && before && ts >= before.ts && (own || ts - before.ts <= SILENT_MS);
    const was = fresh ? before.cur : a.hpSeen;
    const wasAt = fresh ? before.ts : a.hpSeenAt;
    if (deadNow) return;
    this._inHp(id, ts, cur, max);
    a.hpSeen = cur;
    a.hpSeenAt = ts;
    if (cur > 0) {
      if (enc.down?.has(id)) { enc.down.delete(id); this._markRevive(a, ts); }
      return;
    }
    const hitLately = a.inLog.some((r) => r[1] === 0 && r[0] <= ts && ts - r[0] <= KILLED_MS && r[0] >= (a.revivedAt || 0));
    if (!own && src !== 'seen' && !hitLately && Number.isFinite(wasAt) && ts - wasAt > SILENT_MS) return;
    const upSince = onChange && Number.isFinite(wasAt) && a.upAt > wasAt + ALIVE_AFTER_MS;
    const raisedSince = !!a.revivedAt && (!Number.isFinite(wasAt) || a.revivedAt > wasAt) && hitLately;
    if (own || was > 0 || upSince || (was == null && hitLately) || seenDeath || raisedSince) {
      const n = a.deaths, k = a.deathList.length;
      this._playerDown(enc, a, id, ts);
      if (src === 'frame' && !hitLately && a.deaths > n) this._frameOnly({ kind: 'down', enc, a, id, ts, entry: a.deathList.length > k ? a.deathList[a.deathList.length - 1] : null });
    }
  }

  _life() {
    const place = `${this.world.connSeq || 0}:${this.world.zoneEpoch || 0}`;
    if (this.lifeConn !== place) { this.life?.clear(); this.lifeConn = place; }
    const l = (this.life ||= new Map());
    if (l.size > 500) l.clear();
    return l;
  }

  _pendRevive(enc, id, t) {
    if (!enc?.pendingDowns?.has(id)) return;
    const l = ((enc.pendRevives ||= new Map()).get(id) || enc.pendRevives.set(id, []).get(id));
    l.push(t);
    if (l.length > 20) l.shift();
  }

  _markRevive(a, t) {
    a.revivedAt = t;
    const l = (a.revives ||= []);
    l.push(t);
    if (l.length > 20) l.shift();
  }

  _deadAt(id, counted = false) {
    const place = `${this.world.connSeq || 0}:${this.world.zoneEpoch || 0}`;
    const lf = this.lifeConn === place ? this.life?.get(id) : null;
    return lf?.zero != null && (!counted || lf.counted) ? lf.zero : null;
  }

  _upWord(id, ts, hp) {
    const place = `${this.world.connSeq || 0}:${this.world.zoneEpoch || 0}`;
    if (this.hpWordsConn === place) this.hpWords?.set(id, { cur: hp, ts });
    const a = this.current?.active ? this.current.actors.get(id) : null;
    if (a && !this.current.down?.has(id)) { a.hpSeen = hp; a.hpSeenAt = ts; }
  }

  _revive(id, ts, at, hp = null) {
    const z = this._deadAt(id);
    this._life().set(id, { up: at, zero: null, rose: at });
    for (const d of this.downsBefore || []) if (d.id === id && !d.up && at > d.ts + ALIVE_AFTER_MS) d.up = at;
    if (hp > 0) this._upWord(id, ts, hp);
    const enc = this.current?.active ? this.current : null;
    const d = enc?.down?.get(id);
    if (!d || !(at > (z ?? d.ts) + ALIVE_AFTER_MS)) return;
    enc.down.delete(id);
    const a = enc.actors.get(id);
    if (a) { this._markRevive(a, at); a.hpSeen = hp; a.hpSeenAt = ts; }
    else this._pendRevive(enc, id, at);
    if (enc.wipedAt && at <= enc.wipedAt && !this._wiped(enc)) enc.wipedAt = 0;
  }

  _lifeCounted(id) {
    const lf = this.life?.get(id);
    if (lf && lf.zero != null) lf.counted = true;
  }

  _frameOnly(e) {
    if (e.a) e.from = e.a.revivedAt || 0;
    const l = (this.frameOnly ||= []);
    while (l.length && (e.ts - l[0].ts > ZONE_FRAME_MS || l.length >= 64)) l.shift();
    l.push(e);
  }

  _zoneUndo(ts = this.world.now ?? this.evTs ?? this.lastTs, batchOnly = false) {
    const l = this.frameOnly;
    if (!l?.length) return;
    this.frameOnly = [];
    const touched = new Set();
    const keep = [];
    const hit = (e) => {
      const x = e.kind === 'down' ? e.a : e.enc?.actors.get(e.id);
      const next = x?.revives?.find((t) => t >= e.ts);
      const lo = Math.max(e.ts - KILLED_MS, e.from || 0), hi = next != null ? Math.min(e.ts + KILLED_MS, next) : e.ts + KILLED_MS;
      return !!x?.inLog?.some((r) => r[1] === 0 && r[0] >= lo && (next != null ? r[0] < hi : r[0] <= hi));
    };
    const open = l.filter((e) => ts - e.ts <= ZONE_FRAME_MS && e.ts <= ts && !hit(e));
    for (const e of open) {
      if (batchOnly) {
        const batch = open.filter((x) => Math.abs(x.ts - e.ts) <= 100);
        if (batch.length < 2 || !batch.some((x) => this._life().get(x.d ? x.d.id : x.id)?.up > x.ts)) { keep.push(e); continue; }
      }
      if (e.enc) touched.add(e.enc);
      { const lf = this.life?.get(e.d ? e.d.id : e.id); if (lf && lf.zero != null && Math.abs(lf.zero - e.ts) <= 100) lf.counted = false; }
      const at = e.at ?? e.ts;
      const R = e.enc?.replay;
      if (R && e.id) {
        const t = Math.round(e.ts - R.t0), tD = Math.round(at - R.t0);
        const i = R.deaths.findIndex((r) => r[1] === e.id && (r[0] === t || r[0] === tD));
        if (i >= 0) {
          R.deaths.splice(i, 1);
          if (R.downAt?.[e.id] === e.ts || R.downAt?.[e.id] === at) R.down?.delete(e.id);
          const j = R.revives.findIndex((r) => r[1] === e.id && r[0] >= Math.min(t, tD) && r[0] - Math.min(t, tD) <= ZONE_FRAME_MS);
          if (j >= 0) R.revives.splice(j, 1);
        }
        const next = R.php.find((r) => r[1] === e.id && r[2] > 0 && r[0] > t);
        const upTo = next ? next[0] : t + ZONE_FRAME_MS;
        R.php = R.php.filter((r) => !(r[1] === e.id && r[2] <= 0 && r[0] >= t && r[0] < upTo));
      }
      const dropRev = (l) => { if (!l) return; const k = l.findIndex((t) => t >= e.ts && t - e.ts <= ZONE_FRAME_MS); if (k >= 0) l.splice(k, 1); };
      dropRev(e.enc?.pendRevives?.get(e.id));
      { const x = e.kind === 'down' ? e.a : e.enc?.actors.get(e.id); if (x?.revives) { dropRev(x.revives); x.revivedAt = x.revives.at(-1) || 0; } }
      if (e.kind === 'down') {
        const a = e.a;
        if (a.deaths > 0) a.deaths--;
        const i = e.entry ? a.deathList.indexOf(e.entry) : -1;
        if (i >= 0) a.deathList.splice(i, 1);
        if (e.enc.down?.get(e.id)?.ts === at) e.enc.down.delete(e.id);
        const pc = e.enc.phaseCut, c = pc ? pc.actors.get(e.id) : null;
        if (c && (i >= 0 ? i < c.deathListN : at < pc.ts)) { if (c.deaths > 0) c.deaths--; if (i >= 0) c.deathListN--; }
      } else if (e.kind === 'pend') {
        const p = e.enc.pendingDowns?.get(e.id);
        const i = p ? p.indexOf(at) : -1;
        if (i >= 0) p.splice(i, 1);
        if (p && !p.length) e.enc.pendingDowns.delete(e.id);
        if (i < 0) {
          const a = e.enc.actors.get(e.id);
          const j = a ? a.deathList.findIndex((x) => x.ts === at) : -1;
          if (j >= 0) { a.deathList.splice(j, 1); if (a.deaths > 0) a.deaths--; }
        }
        if (e.enc.down?.get(e.id)?.ts === at) e.enc.down.delete(e.id);
      } else if (e.kind === 'before') {
        this.downsBefore = (this.downsBefore || []).filter((d) => d !== e.d);
      }
    }
    this.frameOnly = keep;
    for (const enc of touched) {
      if (enc.wipedAt && !this._wiped(enc)) enc.wipedAt = 0;
      if (!enc.active && this.onEnded) { enc.wiped = (!!enc.wipedAt && !enc.usedAfterWipe) || this._wiped(enc); this.onEnded(enc); }
    }
  }

  _forceHp(ev) {
    const FRAMES_GONE_MS = 2500;
    const w = this.world;
    const frame = w.partyHpIds?.get(ev.id);
    if (ev.id === w.self?.id || !w.party?.members?.length || (frame != null && !(ev.ts - frame > FRAMES_GONE_MS))) return false;
    if (!w.isPlayer(ev.id) || w.summonOwner.has(ev.id) || w.mobs.get(ev.id)?.code) return false;
    if (!w.partyIds().has(ev.id)) return false;
    const place = `${w.connSeq || 0}:${w.zoneEpoch || 0}`;
    if (this.forceMaxAt !== place) { this.forceMax?.clear(); this.forceMaxAt = place; }
    const m = (this.forceMax ||= new Map());
    const max = Math.max(m.get(ev.id) || 0, ev.hp, this.hpNow.get(ev.id)?.max || 0);
    m.set(ev.id, max);
    this._hpWord(ev.id, ev.ts, ev.hp, max, true, 'seen');
    return true;
  }

  _downBefore(id, ts, cur, before, place, src = null, seen = false) {
    const l = (this.downsBefore ||= []);
    while (l.length && (ts - l[0].ts > PREPULL_MS || l[0].place !== place)) l.shift();
    const own = id === this.world.self?.id;
    if (cur > 0) { if (src !== 'seen') for (const d of l) if (d.id === id && !d.up) d.up = ts; return; }
    if (!seen && (!before || !(before.cur > 0) || ts < before.ts || (!own && ts - before.ts > SILENT_MS))) return;
    if (!own && !this.world.partyHpIds?.has(id) && !this.world.partyIds?.().has(id)) return;
    if (l.some((d) => d.id === id && !d.up)) return;
    const d = { id, ts, place, away: this._elsewhere(id, ts) };
    l.push(d);
    if (src === 'frame') this._frameOnly({ kind: 'before', d, ts });
  }

  _elsewhere(id, ts, before = false) {
    const w = this.world;
    const key = w.entityToChar?.get(id);
    if (!key || !w.mapId) return false;
    const m = w.party?.members?.find((x) => `${x.charId}/${x.serverId}` === key);
    if (before && (m?.statusAt || 0) > ts) return false;
    return !!(m?.mapId && m.mapId !== w.mapId && ts - (m.statusAt || 0) <= 30000);
  }

  _playerDown(enc, a, id, ts, game = false) {
    const d0 = (enc.down ||= new Map()).get(id);
    const upSince = d0 != null && a.upAt > d0.ts + ALIVE_AFTER_MS;
    if (d0 != null && !upSince && (!game || (d0.hp && ts - d0.ts < SAME_DEATH_MS && !(Math.max(a.lastAct || 0, a.lastHeal || 0) > d0.ts)))) return;
    enc.down.set(id, { ts, hp: !game });
    let at = ts;
    const from = Math.max(ts - KILLED_MS, a.revivedAt || 0);
    for (let k = a.inLog.length - 1; k >= 0 && a.inLog[k][0] >= from; k--) if (a.inLog[k][1] === 0 && a.inLog[k][0] <= ts) { at = a.inLog[k][0]; break; }
    a.deaths++;
    this._deathNote(a, at, ts);
    this._lifeCounted(id);
    if ((!enc.wipedAt || enc.usedAfterWipe) && this._wiped(enc)) { enc.wipedAt = ts; enc.usedAfterWipe = false; }
  }

  _deathNote(a, ts, upTo = ts) {
    if (a.deathList.length >= DEATHS_KEPT) return;
    const log = a.inLog.filter((r) => r[0] >= ts - DEATH_BEFORE_MS && r[0] <= upTo);
    for (const d of a.deathList) d.open = 0;
    a.deathList.push({ ts, log, open: upTo + DEATH_AFTER_MS, from: a.revivedAt || 0, word: upTo });
  }

  _hotPool(ev) {
    const k = `${ev.actor}>${ev.target}:${ev.skill}`;
    let l = this.hotPools.get(k);
    if (!l) { l = []; this.hotPools.set(k, l); }
    l.push({ amount: ev.amount, ts: ev.ts });
    while (l.length > 4 || (l.length && ev.ts - l[0].ts > 5000)) l.shift();
    if (this.hotPools.size > 2000) for (const [key, list] of this.hotPools) if (!list.length || ev.ts - list[list.length - 1].ts > 5000) this.hotPools.delete(key);
  }

  _healthZone() {
    const epoch = this.world.zoneEpoch || 0;
    if (epoch === this.healthEpoch) return;
    this.healthEpoch = epoch;
    if (this.current?.active && this.current.epoch !== epoch) { this._zoneUndo(); this._end(this.current, 'zone'); }
    const since = this.world.zoneSince ?? Infinity;
    for (const list of [this.recentCasts, this.recentCharges, this.recentEffects]) {
      const keep = list.filter((c) => c[0] >= since);
      list.length = 0;
      list.push(...keep);
    }
    this.staggerLast.clear();
    this.staggerUp.clear();
    this.staggerHits.clear();
    this.staggerPending.clear();
    for (const [id, h] of this.hpNow) if (!(h.ts >= since)) this.hpNow.delete(id);
    for (const cache of [this.hotPools, this.hotChains]) {
      for (const [key, list] of cache) {
        const fresh = list.filter((h) => h.ts >= since);
        if (fresh.length) cache.set(key, fresh); else cache.delete(key);
      }
    }
  }

  _hotTick(ev) {
    const k = `${ev.actor}>${ev.target}:${ev.skill}`;
    const chains = (this.hotChains.get(k) || []).filter((c) => ev.ts - c.ts < 12000 && ev.ts >= c.ts);
    const step = this.hotSteps.get(ev.skill) || 0;
    const pools = (this.hotPools.get(k) || []).filter((p) => p.amount > ev.amount && ev.ts - p.ts <= 4000 && ev.ts >= p.ts);
    const off = (d, st) => (st > 0 ? Math.min(...[1, 2, 3].map((n) => Math.abs(d - n * st))) : 0);
    let best = null;
    for (const c of chains) {
      const d = c.left - ev.amount;
      if (!(d > 0)) continue;
      const score = off(d, c.step || step);
      if (!best || score < best.score || (score === best.score && d < best.d)) best = { c, d, score };
    }
    const fromPool = pools.length ? pools.reduce((a, p) => ((p.amount - ev.amount) < (a.amount - ev.amount) ? p : a)) : null;
    const poolFits = fromPool && (!best || !step || off(fromPool.amount - ev.amount, step) <= best.score);
    let healed = 0;
    if (poolFits) {
      healed = fromPool.amount - ev.amount;
      const l = this.hotPools.get(k);
      l.splice(l.indexOf(fromPool), 1);
      chains.push({ left: ev.amount, ts: ev.ts, step: healed });
    } else if (best) {
      if (!best.c.step) best.c.step = best.d;
      healed = best.d;
      best.c.left = ev.amount;
      best.c.ts = ev.ts;
    } else {
      healed = 0;
      chains.push({ left: ev.amount, ts: ev.ts });
    }
    if (healed > 0) this.hotSteps.set(ev.skill, healed);
    if (chains.length) this.hotChains.set(k, chains.slice(-4)); else this.hotChains.delete(k);
    if (this.hotChains.size > 2000) for (const [key, list] of this.hotChains) if (!list.some((c) => ev.ts - c.ts < 12000)) this.hotChains.delete(key);
    return healed;
  }

  _settleSelfHeals(ts, hp) {
    if (!this.selfHeals.length) return;
    const h = this.hpNow.get(this.world.self.id);
    const full = Math.max(h?.self ? h.max : 0, hp);
    let room = Math.max(0, full - this.selfHealBase);
    for (const p of this.selfHeals) {
      if (ts - p.ts > SELF_HEAL_REPORT_MS || ts < p.ts) continue;
      const over = hp >= full ? Math.max(0, p.amount - room) : 0;
      room = Math.max(0, room - p.amount);
      healOver(p.rec, over, p.amount);
    }
    this.selfHeals.length = 0;
  }

  _expireSelfHeals(now) {
    if (!this.selfHeals.length || now - this.selfHeals[0].ts <= SELF_HEAL_REPORT_MS) return;
    const h = this.hpNow.get(this.world.self.id);
    const atFull = !!h && h.self && h.max > 0 && this.selfHealBase >= h.max;
    if (atFull) for (const p of this.selfHeals) healOver(p.rec, p.amount, p.amount);
    this.selfHeals.length = 0;
  }

  _heal(actor, target, skill, amount, ts, hot) {
    if (this.gd.isWorldEffect(skill)) return;
    if (this.world._tough?.(actor)) return;
    this.world.noteAction({ actor, skill, ts, heal: true });
    const enc = this.current?.active ? this.current : null;
    if (!enc || amount <= 0) return;
    const a = enc.actor(actor);
    const g = this.world.groupIds();
    if (g && g.has(this.world.resolve(actor))) enc.members.add(this.world.resolve(actor));
    if (ts > (a.lastHeal || 0)) a.lastHeal = ts;
    if (this.gd.isNonHpHeal?.(skill)) return;
    const code = this.gd.normalize(skill);
    const tgt = this.world.resolve(target);
    const inA = enc.actors.get(tgt);
    if (this.gd.isItem(skill)) {
      if (a.healLog.length < this.o.logSize) a.healLog.push([ts, code, amount, hot ? 1 : 0, tgt, 1]);
      if (inA) { const hh = this._hpKnown(target, ts); const by = this.world.resolve(actor); this._inNote(inA, [ts, 1, by, skill, amount, hh ? Math.min(hh.max, hh.cur + amount) : null, hh ? hh.max : null, 2, this.world.playerName(by) || null]); }
      return;
    }
    const rec = { a, code, raw: skill, hot, amount, ts, tgt, over: 0, known: 0, s: null };
    const h = this.hpNow.get(target);
    if (h && h.max > 0 && ts - h.ts < (h.self ? 600000 : 2500)) {
      if (h.self) {
        if (!hot) {
          if (!this.selfHeals.length) this.selfHealBase = h.cur;
          this.selfHeals.push({ rec, amount, ts });
          if (this.selfHeals.length > 64) this.selfHeals.shift();
        }
      } else if (!hot) {
        const missing = Math.max(0, h.max - h.cur);
        rec.over = Math.max(0, amount - missing);
        rec.known = amount;
      }
      h.cur = Math.min(h.max, h.cur + amount);
    }
    if (inA) { const hh = this._hpKnown(target, ts); const by = this.world.resolve(actor); this._inNote(inA, [ts, 1, by, skill, amount, hh ? hh.cur : null, hh ? hh.max : null, 1, this.world.playerName(by) || null]); }
    if (ts > enc.lastActivity + HEAL_GRACE_MS) {
      (enc.healHold ||= []).push(rec);
      if (enc.healHold.length > 4000) enc.healHold.shift();
      return;
    }
    this._healApply(enc, rec);
  }

  _healPhase1(enc, rec) {
    const pc = enc.phaseCut;
    const c = pc && rec.pre ? pc.actors.get(rec.a.id) : null;
    if (!c || c === rec.a) return;
    const { code, hot, amount, ts, tgt } = rec;
    c.heal = (c.heal || 0) + amount;
    const key = hot ? -code : code;
    let s = c.healSkills?.get(key);
    if (!s && c.healSkills) { s = { code, raw: rec.raw, hot, amount: 0, ticks: 0, max: 0, over: 0, known: 0 }; c.healSkills.set(key, s); }
    if (s) { s.amount += amount; s.ticks++; if (amount > s.max) s.max = amount; s.over += rec.over; s.known += rec.known; }
    rec.p1 = { a: c, s: s || null };
    c.overheal = (c.overheal || 0) + rec.over; c.healKnown = (c.healKnown || 0) + rec.known;
    c.healTargets?.set(tgt, (c.healTargets.get(tgt) || 0) + amount);
    if (c.healBuckets) enc.bucket(c.healBuckets, ts, amount);
  }

  _healApply(enc, rec) {
    if (enc.phaseCut && rec.pre) this._healPhase1(enc, rec);
    const { a, code, hot, amount, ts, tgt } = rec;
    a.heal += amount;
    const key = hot ? -code : code;
    let s = a.healSkills.get(key);
    if (!s) { s = { code, raw: rec.raw, hot, amount: 0, ticks: 0, max: 0, over: 0, known: 0 }; a.healSkills.set(key, s); }
    s.amount += amount;
    s.ticks++;
    if (amount > s.max) s.max = amount;
    if (enc.phaseCut && !rec.pre && amount > (s.max2 || 0)) s.max2 = amount;
    rec.s = s;
    a.overheal += rec.over; a.healKnown += rec.known;
    s.over += rec.over; s.known += rec.known;
    a.healTargets.set(tgt, (a.healTargets.get(tgt) || 0) + amount);
    enc.bucket(a.healBuckets, ts, amount);
    if (a.healLog.length < this.o.logSize) a.healLog.push([ts, code, amount, hot ? 1 : 0, tgt, 0]);
    if (!a.first) a.first = ts;
  }

  _healFlush(enc) {
    const held = enc.healHold;
    if (!held?.length) return;
    enc.healHold = held.filter((r) => r.ts > enc.lastActivity);
    for (const r of held) if (r.ts <= enc.lastActivity) this._healApply(enc, r);
  }

  _death(ev) {
    const enc = this.current?.active ? this.current : null;
    if (!enc) return;
    const t = enc.targets.get(ev.id);
    if (t && !t.killedAt) { t.killedAt = ev.ts; enc.kills++; }
    const w = this.world;
    if (w.isPlayer(ev.id) && !w.summonOwner.has(ev.id) && !w.mobs.get(ev.id)?.code && enc.actors.has(ev.id) && !enc.actors.get(ev.id).rdShell) this._playerDown(enc, enc.actor(ev.id), ev.id, ev.ts, true);
  }

  _activity(a, ts) {
    if (!a.first) a.first = ts;
    if (a.lastAct && ts - a.lastAct <= this.o.activeGapMs) a.active += Math.max(0, ts - a.lastAct);
    else a.active += 1000;
    if (ts > a.lastAct) a.lastAct = ts;
    if (ts > a.last) a.last = ts;
  }

  _log(a, ev, code) {
    const entry = [ev.ts, code, ev.dmg, (ev.crit ? 1 : 0) | (ev.back ? 2 : 0) | (ev.perfect ? 4 : 0) | (ev.double ? 8 : 0) | (ev.t === 'dot' ? 16 : 0) | (ev.front ? 32 : 0) | (ev.parry ? 64 : 0), ev.target, ++this.hitSeq];
    if (a.log.length < this.o.logSize) a.log.push(entry);
    else a.logFull = true;
  }

  _staggerHit(ev) {
    this._staggerFlush(ev.target);
    let list = this.staggerHits.get(ev.target);
    if (!list) {
      if (this.staggerHits.size >= 64) this._staggerForget(ev.ts);
      list = [];
      this.staggerHits.set(ev.target, list);
    }
    list.push({ ts: ev.ts, actor: ev.actor, skill: ev.skill });
    if (list.length > STAGGER_WINDOW) list.splice(0, list.length - STAGGER_WINDOW);
  }

  _stagger(ev) {
    if (this.staggerLast.size > 500) { this.staggerLast.clear(); this.staggerUp.clear(); }
    let last = this.staggerLast.get(ev.id);
    if (last == null && ev.max - ev.cur <= Math.max(60, ev.max * 0.1)) last = ev.max;
    this.staggerLast.set(ev.id, ev.cur);
    if (last == null || ev.cur > last) {
      this.staggerUp.set(ev.id, ev.ts);
      this._staggerFlush(ev.id);
      this.staggerHits.delete(ev.id);
      return;
    }
    if (ev.cur < last) this._staggerDrop(ev.id, { ts: ev.ts, d: last - ev.cur, exact: true });
  }

  _staggerBreak(ev) {
    const enc = this.current?.active ? this.current : null;
    const prev = enc?.breaks.findLast((x) => x[1] === ev.id);
    if (prev && ev.ts >= prev[0] && ev.ts < prev[0] + prev[2] && !((this.staggerUp.get(ev.id) ?? -Infinity) > prev[0])) return;
    const last = this.staggerLast.get(ev.id);
    this.staggerLast.set(ev.id, 0);
    if (enc && enc.breaks.length < 1000) enc.breaks.push([ev.ts, ev.id, STAGGER_MS]);
    if (last > 0) this._staggerDrop(ev.id, { ts: ev.ts, d: last, exact: false });
    this._staggerFlush(ev.id);
  }

  _staggerLength(ev) {
    const enc = this.current?.active ? this.current : null;
    const b = enc?.breaks.findLast((x) => x[1] === ev.target && ev.ts - x[0] < 2000);
    if (b && ev.dur > 0 && ev.dur <= 60000) b[2] = ev.ts - b[0] + ev.dur;
  }

  _staggerDrop(id, drop) {
    let p = this.staggerPending.get(id);
    if (!p) { p = []; this.staggerPending.set(id, p); }
    p.push(drop);
  }

  _staggerFlush(id, now) {
    const pend = this.staggerPending.get(id);
    if (!pend) return;
    if (now != null && now - pend[pend.length - 1].ts < STAGGER_HOLD_MS) return;
    this.staggerPending.delete(id);
    const hits = this.staggerHits.get(id) || [];
    const enc = this.current?.active ? this.current : null;
    let end = hits.length;
    for (let j = pend.length - 1; j >= 0 && end > 0; j--) {
      const { d, exact } = pend[j];
      let pick = -1;
      let how = 'known';
      for (let i = end - 1; i >= 0 && pick < 0; i--) { const v = this._staggerValue(hits[i].skill); if (v !== undefined && (exact ? v === d : v >= d)) pick = i; }
      if (pick < 0) how = 'learned';
      for (let i = end - 1; i >= 0 && pick < 0; i--) if (this._staggerValue(hits[i].skill) === undefined) pick = i;
      if (pick < 0) { pick = end - 1; how = 'guessed'; }
      this.staggerStats[how]++;
      const h = hits[pick];
      if (exact && (end === 1 || this._staggerValue(h.skill) === undefined)) this._staggerLearn(h.skill, d, end === 1 ? 2 : 1);
      if (enc) {
        const code = this.gd.normalize(h.skill);
        const pc = enc.phaseCut && h.pre ? enc.phaseCut : null;
        for (const [a, c] of [[enc.actors.get(h.actor), pc?.actors.get(h.actor)], [enc.bossActors.get(h.actor), pc?.bossActors.get(h.actor)]]) {
          if (!a) continue;
          a.stagger += d;
          enc.bucket(a.staggerBuckets, h.ts, d);
          if (c && c !== a) { c.stagger = (c.stagger || 0) + d; if (c.staggerBuckets) enc.bucket(c.staggerBuckets, h.ts, d); }
          if (a.staggerLog.length < this.o.logSize) a.staggerLog.push([h.ts, code, d]);
        }
      }
      end = pick;
    }
    hits.length = 0;
  }

  _staggerFlushAll(now) {
    for (const id of [...this.staggerPending.keys()]) this._staggerFlush(id, now);
  }

  _staggerValue(skill) {
    const m = this.staggerLearned.get(skill);
    if (!m) return undefined;
    let best;
    let w = 0;
    for (const [v, c] of m) if (c > w) { best = v; w = c; }
    return best;
  }

  _staggerLearn(skill, d, w) {
    let m = this.staggerLearned.get(skill);
    if (!m) {
      if (this.staggerLearned.size >= 5000) return;
      m = new Map();
      this.staggerLearned.set(skill, m);
    }
    m.set(d, (m.get(d) || 0) + w);
    if (m.size > 8) m.delete(m.keys().next().value);
  }

  _staggerForget(now) {
    for (const [id, list] of this.staggerHits) {
      if (!list.length || now - list[list.length - 1].ts > 60000) { this.staggerHits.delete(id); this.staggerPending.delete(id); }
    }
  }

  tick(now) {
    this._healthZone();
    if (this.selfHeals.length) this._expireSelfHeals(now);
    this._staggerFlushAll(now);
    if (this.frameOnly?.length) this.frameOnly = this.frameOnly.filter((e) => !(now - e.ts > ZONE_FRAME_MS));
    this._settleLate();
    const enc = this.current;
    if (!enc || !enc.active) return;
    if (enc.zoneEndAt && now - enc.zoneEndAt >= ZONE_END_MS) { this._end(enc, 'zone'); return; }
    const idle = now - enc.lastActivity;
    if (idle > this.idleLimit(enc, now)) {
      if (this.frameOnly?.some((e) => e.enc === enc && now - e.ts <= ZONE_FRAME_MS && now >= e.ts)) return;
      this._end(enc, 'idle');
    }
  }

  idleLimit(enc, now) {
    const w = this.world;
    let bossAlive = false;
    let recentAlive = 0;
    let recentDead = 0;
    for (const t of enc.targets.values()) {
      if (!t.groupDmg) continue;
      const m = w.mobs.get(t.id);
      const dead = t.killedAt > 0 || m?.dead || m?.hp === 0;
      if (m && m.boss && !m.dummy && !dead) bossAlive = true;
      if (now - t.last < 15000) {
        if (dead) recentDead++;
        else recentAlive++;
      }
    }
    if ((enc.wipedAt && !enc.usedAfterWipe) || this._wiped(enc)) return Math.min(this.o.wipeMs, this.o.idleMs);
    if (bossAlive) return this.o.bossIdleMs;
    if (recentDead > 0 && recentAlive === 0) return this.o.killGraceMs;
    return this.o.idleMs;
  }

  _wiped(enc) {
    const w = this.world;
    const group = w.groupIds();
    if (!group || !group.size) return false;
    let fought = 0; let dead = 0;
    for (const id of group) {
      const a = enc.actors.get(id);
      if (!a || (!a.dmg && !a.heal && !a.taken && !a.lastAct && !a.lastHeal && !a.deaths && a.rdGave > 0)) continue;
      fought++;
      const p = w.players.get(id);
      const since = Math.max(a.lastAct || 0, a.lastHeal || 0);
      const d = enc.down?.get(id);
      const z = d ? null : this._deadAt(id, true);
      if ((p?.deadAt && p.deadAt >= since) || (d && !(a.upAt > d.ts + ALIVE_AFTER_MS)) || (z != null && !(a.upAt > z + ALIVE_AFTER_MS))) dead++;
    }
    return fought > 0 && dead === fought;
  }

  _end(enc, reason) {
    if (!enc.active) return;
    if (enc === this.current) this._staggerFlushAll();
    enc.healHold = null;
    for (const s of enc.up.values()) upFold(s, enc.lastActivity);
    enc.active = false;
    enc.end = enc.lastActivity;
    for (const sp of enc.fxOpen.values()) sp.z = Math.max(sp.a, sp.until >= 0 ? Math.min(sp.until, enc.lastActivity) : enc.lastActivity);
    enc.fxOpen.clear();
    enc.reason = reason;
    enc.wiped = (!!enc.wipedAt && !enc.usedAfterWipe) || !!enc.wipeReset || this._wiped(enc);
    enc.name = this.encounterName(enc);
    if (!enc.mapId && !(this.world.mapLoadAt > enc.start)) { enc.mapId = this.world.mapId || 0; enc.mapVisit = this.world.mapVisit || 0; }
    const rows = this._rows(enc);
    if (enc.epoch === (this.world.zoneEpoch || 0)) {
      const you = this.world.self.id || this.world.selfJustLeft || 0;
      if (!enc.selfId && you) enc.selfId = you;
      const group = this.world.groupIds();
      enc.partyLoose = !!this.world.party.provisional;
      enc.partyChars = new Set(this.world.party.members.map((m) => `${m.charId}/${m.serverId}`));
      if (group) for (const key of rows.keys()) if (group.has(key)) enc.members.add(key);
      if (you && rows.has(you)) enc.members.add(you);
      enc.upNone = new Set([...rows.keys()].filter((key) => !this.world.isPlayer(key)));
    }
    enc.rowMap = new Map();
    enc.playerRows = new Set();
    for (const r of rows.values()) {
      if (this.world.isPlayer(r.key) || r.parts.some((p) => p.skills.size > 0 || p.healSkills.size > 0)) enc.playerRows.add(r.key);
      const w = this.world, you = w.self.id;
      const unnamed = !!you && r.key === you && enc.names.get(r.key) === 'You' && !!w.selfName && w.playerName(you) === w.selfName;
      this._rowName(r.key, enc, unnamed);
      this._rowClass(r.key, enc);
      for (const p of r.parts) enc.rowMap.set(p.id, r.key);
    }
    enc.roster = new Map();
    for (const key of enc.playerRows) {
      const name = this._rowName(key, enc);
      if (!name || /#\d+$/.test(name) || (name === 'You' && !this.world.playerName(key))) continue;
      const g = this.world.gearFor(enc.epoch === (this.world.zoneEpoch || 0) ? key : 0, name);
      const pw = this._powerOf(key, enc);
      enc.roster.set(key, { name, server: this._serverOf(key, enc), self: !!enc.selfId && key === enc.selfId, gear: g ? g.items.map((x) => [...x]) : null, gearAt: g?.at || 0, cp: pw.cp, ep: pw.ep });
    }
    const passive = new Set();
    for (const sp of enc.fx) { passive.add(sp.on); if (sp.g) passive.add(sp.by); }
    for (const [id, e] of Object.entries(enc.replay?.pos || {})) if (e.kind === 'player') passive.add(Number(id));
    for (const id of passive) { this._rowName(id, enc); this._rowClass(id, enc); }
    const entityIds = new Set([...enc.targets.keys(), ...enc.bossIds]);
    for (const actor of enc.actors.values()) {
      for (const id of actor.targets.keys()) entityIds.add(id);
      for (const tb of actor.takenBy.values()) if (Number.isFinite(tb.source)) entityIds.add(tb.source);
      for (const [, , , , id] of actor.log) entityIds.add(id);
    }
    enc.entityInfo = new Map([...entityIds].map((id) => {
      const mob = this.world.mobs.get(id);
      return [id, {
        name: mob?.name || this.world.playerName(id) || null,
        code: mob?.code || 0,
        boss: !!mob?.boss,
        dummy: !!mob?.dummy,
        dead: !!mob?.dead,
        maxHp: mob?.maxHp || 0,
        hp: mob?.hp ?? -1,
        hpHist: mob?.hpHist ? mob.hpHist.map((point) => [...point]) : null,
        zeroAt: mob?.zeroAt || 0,
        stagger: mob?.stagger ? { ...mob.stagger } : null,
      }];
    }));
    if (this._meaningful(enc)) {
      if (enc.hasBoss && enc.dungeonBoss) this.lastBoss = enc;
      this.history.unshift(enc);
      if (this.history.length > this.o.historySize) this.history.length = this.o.historySize;
      this.fallback = enc;
      if (this.onEnded) this.onEnded(enc);
    } else if (this.current === enc) {
      this.current = this.fallback;
    }
  }

  _meaningful(enc) {
    if (enc.groupDmg > 0) return true;
    let other = false;
    for (const a of enc.actors.values()) {
      if (a.deaths > 0) return true;
      if (a.taken > 0 || a.heal > 0) other = true;
    }
    return other && enc.lastActivity - enc.start >= STRAY_MS;
  }

  reset() {
    if (this.current?.active) this._end(this.current, 'manual');
    this.frameOnly = [];
    this.hpWords?.clear();
    this.forceMax?.clear();
    this.staggerHits.clear();
    this.staggerPending.clear();
    this.staggerLast.clear();
    this.staggerUp.clear();
    this.upRecent.length = 0;
    this.resetAt = this.lastTs;
    this.current = null;
    this.fallback = null;
    this.lastBoss = null;
  }

  forgetHeld() {
    this.lastBoss = null;
    this.resetAt = Math.max(this.resetAt || 0, this.lastTs || 0);
  }

  clearShown() {
    if (this.current?.active) return;
    this.current = null;
    this.fallback = null;
  }

  clearHistory() {
    this.history = [];
    this.fallback = null;
    this.lastBoss = null;
    this.resetAt = 0;
    this.upRecent.length = 0;
  }

  getEncounter(id) {
    if (!id || (this.current && this.current.id === id)) return this.current;
    return this.history.find((e) => e.id === id) || (this.lastBoss?.id === id ? this.lastBoss : null);
  }

  encounterName(enc) {
    const w = this.world;
    let best = null;
    let bestBoss = null;
    for (const t of enc.targets.values()) {
      if (!t.groupDmg) continue;
      const m = w.mobs.get(t.id);
      if (m && (m.boss || m.dummy) && (!bestBoss || t.groupDmg > bestBoss.groupDmg)) bestBoss = t;
      if (!best || t.groupDmg > best.groupDmg) best = t;
    }
    const pick = bestBoss || best;
    if (!pick) return 'Combat';
    const m = w.mobs.get(pick.id);
    let name = m?.name || w.playerName(pick.id);
    if (!name) name = w.isPlayer(pick.id) ? 'PvP' : `${bestBoss ? 'Boss' : 'Combat'} · ${new Date(enc.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    return name;
  }

  _rows(enc) {
    const w = this.world;
    const rows = new Map();
    if (!enc.active && enc.rowMap) {
      for (const a of enc.actors.values()) {
        const key = enc.rowMap.get(a.id) ?? a.id;
        let r = rows.get(key);
        if (!r) { r = { key, parts: [] }; rows.set(key, r); }
        r.parts.push(a);
      }
      return rows;
    }
    for (const a of enc.actors.values()) {
      let key = w.resolve(a.id);
      let r = rows.get(key);
      if (!r) { r = { key, parts: [] }; rows.set(key, r); }
      r.parts.push(a);
    }
    const clsOf = (r) => {
      const c = w.playerClass(r.key);
      if (c) return c;
      for (const p of r.parts) {
        for (const s of p.skills.values()) {
          const k = this.gd.classOf(s.raw);
          if (k) return k;
          if (Math.floor(s.raw / 10000) === 1699) return 16;
          if (s.raw >= 100011 && s.raw <= 100059) return 16;
          if (Math.floor(s.raw / 1e6) === 16 && [10, 11, 12, 13, 25].includes(Math.floor(s.raw / 1e4) % 100)) return 16;
        }
      }
      return 0;
    };
    const named = [...rows.values()].filter((r) => w.isNamedPlayer(r.key));
    const spiritSkill = (raw) => Math.floor(raw / 10000) === 1699 || (raw >= 100011 && raw <= 100059) || (Math.floor(raw / 1e6) === 16 && [10, 11, 12, 13, 25].includes(Math.floor(raw / 1e4) % 100));
    const summonSkill = (s) => spiritSkill(s.raw ?? s.code) || this.gd.isSummonSkill(s.raw ?? s.code);
    const summonLike = (r) => w.spawned.has(r.key) || !w.isPlayer(r.key)
      || (r.parts.some((p) => p.skills.size + p.healSkills.size > 0) && r.parts.every((p) => [...p.skills.values(), ...p.healSkills.values()].every(summonSkill)));
    let byCls = null;
    const namedOf = (cls) => {
      if (!byCls) {
        byCls = new Map();
        for (const n of named) { const c = clsOf(n); if (!byCls.has(c)) byCls.set(c, []); byCls.get(c).push(n); }
      }
      return byCls.get(cls) || [];
    };
    for (const r of [...rows.values()]) {
      if (w.isNamedPlayer(r.key)) continue;
      const cls = clsOf(r);
      if (!cls) continue;
      const cands = namedOf(cls);
      let target = null;
      const mine = w.scalars.get(r.key);
      if (mine && mine.size && summonLike(r)) {
        const bySc = cands.filter((n) => { const s = w.scalars.get(n.key); return s && [...s].some((x) => mine.has(x)); });
        if (bySc.length === 1) target = bySc[0];
      }
      if (!target && cands.length === 1 && (w.spawned.has(r.key) || !w.isPlayer(r.key))) target = cands[0];
      if (target) {
        target.parts.push(...r.parts);
        rows.delete(r.key);
      }
    }
    return rows;
  }

  _rowName(key, enc, fresh = false) {
    const w = this.world;
    if (enc && !enc.active && !fresh && enc.names.has(key)) return enc.names.get(key);
    const sameZone = !enc || enc.epoch === (w.zoneEpoch || 0);
    const n = sameZone ? w.playerName(key) : null;
    if (n) {
      enc?.names.set(key, n);
      if (enc) { const sv = w.serverOf(key); if (sv) enc.servers.set(key, sv); }
      return n;
    }
    if (sameZone && key === w.self.id) { enc?.names.set(key, 'You'); return 'You'; }
    if (enc?.names.has(key)) return enc.names.get(key);
    const cls = this._rowClass(key, enc);
    return `${cls ? CLASSES[cls].name : 'Player'} #${key}`;
  }

  _instanced(m) { return !!(this.gd.dungeon(m) || (m >= 600000 && m < 700000) || (m >= 910000 && m < 920000)); }
  inDungeon() {
    const w = this.world;
    const m = w.mapId;
    if (m) return this._instanced(m);
    return !!(w.party.dungeonId && this.gd.dungeon(w.party.dungeonId));
  }

  _serverOf(key, enc) {
    const w = this.world;
    if (enc && enc.epoch !== (w.zoneEpoch || 0)) return enc.servers.get(key) || 0;
    return w.serverOf(key) || enc?.servers.get(key) || 0;
  }

  _playerCard(enc, key) {
    const w = this.world;
    const ro = !enc.active ? enc.roster?.get(key) : null;
    const name = ro?.name || this._rowName(key, enc);
    const g = ro ? (ro.gear ? { items: ro.gear, at: ro.gearAt } : null) : w.gearFor(enc.epoch === (w.zoneEpoch || 0) ? key : 0, name);
    const self = ro ? ro.self : (enc.selfId ? key === enc.selfId : key === w.self.id);
    const pw = ro ? { cp: ro.cp ?? null, ep: ro.ep ?? null } : this._powerOf(key, enc);
    return {
      name, server: ro ? ro.server : this._serverOf(key, enc), self,
      party: !!self || enc.members.has(key),
      gear: g ? g.items : null, gearAt: g?.at || 0, live: !!enc.active,
      cp: pw.cp, ep: pw.ep,
    };
  }

  _powerOf(key, enc) {
    const w = this.world;
    const positive = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null);
    const had = this._powerKept(key, enc);
    if (!enc || enc.epoch !== (w.zoneEpoch || 0)) return { cp: had?.cp ?? null, ep: had?.ep ?? null };
    const isSelf = !!w.self.id && key === w.self.id;
    const m = isSelf ? w.selfMember() : w.memberFor(key);
    const now = {
      cp: positive(isSelf && w.selfStats.cp) ?? positive(m?.gear) ?? positive(isSelf && w.rememberedStat('cp')),
      ep: positive(isSelf && w.selfStats.ep) ?? positive(m?.cp) ?? positive(isSelf && w.rememberedStat('ep')),
    };
    const sure = !w.softChars.has(w.entityToChar.get(key));
    if (sure && (now.cp || now.ep)) {
      if (enc.active) {
        if (!enc.power) enc.power = new Map();
        enc.power.set(key, { cp: now.cp ?? had?.cp ?? null, ep: now.ep ?? had?.ep ?? null, self: isSelf, of: !isSelf && m ? { charId: m.charId, serverId: m.serverId } : null });
      }
      if (!isSelf && m?.name && m.serverId) {
        const k = `${m.name}/${m.serverId}`;
        const seen = this.powerSeen.get(k);
        this.powerSeen.delete(k);
        this.powerSeen.set(k, { cp: now.cp ?? seen?.cp ?? null, ep: now.ep ?? seen?.ep ?? null });
        if (this.powerSeen.size > 300) this.powerSeen.delete(this.powerSeen.keys().next().value);
      }
    }
    return isSelf ? now : { cp: now.cp ?? had?.cp ?? null, ep: now.ep ?? had?.ep ?? null };
  }

  _powerKept(key, enc) {
    const had = enc?.power?.get(key) || null;
    if (!had) return null;
    const w = this.world;
    const wrong = enc.epoch === (w.zoneEpoch || 0)
      ? (had.self ? !!w.self.id && key !== w.self.id : !!had.of && w._otherChar(key, had.of))
      : !!had.self && !!enc.selfId && key !== enc.selfId;
    if (wrong) { enc.power.delete(key); return null; }
    return had;
  }

  _rowPower(key, enc, live, name) {
    const ro = !enc.active ? enc.roster?.get(key) : null;
    const had = this._powerKept(key, enc);
    const pw = live ? this._powerOf(key, enc) : { cp: ro?.cp ?? had?.cp ?? null, ep: ro?.ep ?? had?.ep ?? null };
    if (pw.cp && pw.ep) return pw;
    if (live && key === this.world.self.id) return pw;
    const seen = this.powerSeen.get(`${name}/${this._serverOf(key, enc)}`);
    return { cp: pw.cp ?? seen?.cp ?? null, ep: pw.ep ?? seen?.ep ?? null };
  }

  profileTarget(encId, key) {
    const enc = this.getEncounter(encId);
    if (!enc || !Number.isSafeInteger(key) || !this._rows(enc).has(key)) return null;
    const p = this._playerCard(enc, key);
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    if (!name || name.length > 40 || /#\d+$/.test(name) || /\s/.test(name)) return null;
    if (p.self && name === 'You') return null;
    return Number.isSafeInteger(p.server) && p.server > 0 ? { name, server: p.server } : null;
  }

  _rowClass(key, enc) {
    const w = this.world;
    if (enc && !enc.active && enc.classes.has(key)) return enc.classes.get(key);
    const c = enc && enc.epoch !== (w.zoneEpoch || 0) ? 0 : w.playerClass(key);
    if (c) { enc?.classes.set(key, c); return c; }
    return enc?.classes.get(key) || 0;
  }

  _entity(enc, id) {
    if (enc && !enc.active && enc.entityInfo?.has(id)) return enc.entityInfo.get(id);
    const w = this.world;
    const live = !enc || enc.active || enc.epoch === (w.zoneEpoch || 0);
    const mob = live ? w.mobs.get(id) : null;
    return mob || { name: live ? w.playerName(id) || null : null, boss: false, dummy: false, dead: false, maxHp: 0, hp: -1, hpHist: null, stagger: null };
  }

  _bossView(enc, q) {
    return !!(q && q.bossOnly && enc && enc.bossActors.size && (enc.dungeonBoss || enc.dungeonId || this.gd.dungeon(this._encMapId(enc))));
  }

  _dmgParts(enc, parts, bossView) {
    if (!bossView) return parts;
    return parts.map((p) => enc.bossActors.get(p.id)).filter(Boolean);
  }

  _heldBoss(enc) {
    if (enc?.hasBoss || !this.inDungeon()) return null;
    const map = this.world.mapId || 0;
    const b = this.lastBoss && this.lastBoss !== this.current ? this.lastBoss : this.history.find((e) => e.hasBoss && e.dungeonBoss);
    if (!b || b === enc || b.start <= this.resetAt || (b.mapId || 0) !== map || (b.mapVisit || 0) !== (this.world.mapVisit || 0)) return null;
    if (enc && enc.start < b.start) return null;
    return b;
  }

  _inParty(enc, id, group = this.world.groupIds()) {
    const w = this.world;
    if (enc.members.has(id)) return true;
    if (enc.epoch !== (w.zoneEpoch || 0) || !group?.has(id)) return false;
    if (enc.active) return true;
    if (id !== w.self.id) {
      const m = w.memberFor(id);
      if (!m || !enc.partyChars?.has(`${m.charId}/${m.serverId}`)) return !!enc.partyLoose;
      const key = w.entityToChar.get(id);
      if (key ? w.softChars.has(key) : !m.name || w.playerName(id) !== m.name) return true;
      if (m.name) enc.names.set(id, m.name);
      if (m.serverId) enc.servers.set(id, m.serverId);
    }
    enc.members.add(id);
    return true;
  }

  snapshot(q = {}) {
    let enc = this.getEncounter(q.encId);
    if (!q.encId && enc?.active && !this._meaningful(enc)) enc = this.fallback;
    if (!q.encId && q.bossOnly) enc = (q.holdBoss ? this._heldBoss(enc) : null) || (enc && !enc.hasBoss && this.inDungeon() ? null : enc);
    const w = this.world;
    if (this.current?.active && enc !== this.current) for (const key of this.current.members) this._powerOf(key, this.current);
    const status = {
      self: w.self.id ? (w.playerName(w.self.id) || w.self.name || `#${w.self.id}`) : null,
      selfId: w.self.id || 0,
      ping: w.ping,
      pingMedian: w.pingMedian,
      party: w.party.members.length >= (w.party.provisional ? 1 : 2) ? (w.groupIds()?.size || 1) : 0,
      partyNames: w.party.members.map((m) => m.name || w.playerName(w.charToEntity.get(`${m.charId}/${m.serverId}`)) || null).filter(Boolean),
      dungeon: w.party.dungeonId ? this.gd.dungeon(w.party.dungeonId) : null,
      server: w.selfServer || w.selfMember()?.serverId || 0,
    };
    status.location = this.gd.mapName(w.mapId) || status.dungeon || null;
    status.inDungeon = this.inDungeon();
    status.mapId = w.mapId || 0;
    if (!enc) return { status, enc: null, rows: [], history: this.historyList() };
    const now = q.now || this.lastTs;
    const dur = enc.duration;
    const group = w.groupIds();
    const scope = q.scope || 'party';
    const partyIds = w.partyIds();
    const rowsMap = this._rows(enc);
    const bossView = this._bossView(enc, q);
    const rows = [];
    let totDmg = 0; let totHeal = 0; let totTaken = 0;
    status.needSelf = scope === 'party' && !group && !enc.members.size;

    for (const r of rowsMap.values()) {
      const isPlayerRow = !enc.active && enc.playerRows
        ? enc.playerRows.has(r.key)
        : w.isPlayer(r.key) || r.parts.some((p) => p.skills.size > 0 || p.healSkills.size > 0);
      if (!isPlayerRow) continue;
      const sameZone = enc.epoch === (w.zoneEpoch || 0);
      const inGroup = this._inParty(enc, r.key, group);
      const rdIn = enc.members.has(r.key) || !!enc.rdMembers?.has(r.key);
      const rdOnly = !inGroup && rdIn;
      if (scope === 'party' && !inGroup && !rdOnly) continue;
      if (scope !== 'party' && !(!enc.active && enc.playerRows?.has(r.key)) && !w.isNamedPlayer(r.key) && !w.playerClass(r.key) && !r.parts.some((p) => [...p.skills.values(), ...p.healSkills.values()].some((sk) => this.gd.classOf(sk.raw)))) continue;
      const agg = aggregate(r.parts, enc, now, this.o);
      const dg = bossView ? aggregate(this._dmgParts(enc, r.parts, true), enc, now, this.o) : agg;
      if (dg.dmg === 0 && agg.heal === 0 && agg.taken === 0 && !agg.deaths && !(dg.rdGave > 0)) continue;
      const cls = this._rowClass(r.key, enc) || agg.cls(this.gd);
      const name = this._rowName(r.key, enc);
      const isSelf = sameZone && r.key === w.self.id;
      const pinfo = isSelf ? w.selfMember() : w.memberFor(r.key);
      const live = !q.encId && sameZone;
      const pw = this._rowPower(r.key, enc, live, name);
      rows.push({
        key: r.key,
        name,
        cls,
        isSelf: isSelf || (!enc.active && r.key === enc.selfId),
        isParty: enc.active ? partyIds.has(r.key) : inGroup,
        inGroup,
        combatPower: pw.cp,
        equipmentPower: pw.ep,
        pingLevel: live && pinfo?.pingLevelAt > 0 && now >= pinfo.pingLevelAt && Number.isInteger(pinfo.pingLevel) && pinfo.pingLevel > 0 && pinfo.pingLevel <= 255 ? pinfo.pingLevel : null,
        dmg: dg.dmg,
        dps: dg.dmg / (dur / 1000),
        cur: dg.recent / (RECENT_MS / 1000),
        adps: dg.active > 0 ? dg.dmg / (Math.min(dg.active, dur) / 1000) : 0,
        hits: dg.hits,
        crit: dg.dhits ? dg.crit / dg.dhits : 0,
        back: dg.dhits ? dg.back / dg.dhits : 0,
        max: dg.max,
        maxSkill: dg.maxSkill ? (this.gd.skillName(dg.maxSkill) || String(dg.maxSkill)) : null,
        heal: agg.heal,
        hps: agg.heal / (dur / 1000),
        overPct: agg.healKnown > 0 ? agg.overheal / agg.healKnown : null,
        taken: agg.taken,
        dtps: agg.taken / (dur / 1000),
        deaths: agg.deaths,
        stagger: agg.stagger,
        uptime: this._rowUptime(enc, r.key, dur),
        rdps: rdIn ? (rdOnly ? dg.rdGave : dg.dmg - dg.rdGot + dg.rdGave) / (dur / 1000) : null,
        rdGot: rdIn ? (rdOnly ? 0 : dg.rdGot) : null,
        rdGave: rdIn ? dg.rdGave : null,
        ...(rdOnly ? { rdOnly: true } : {}),
      });
      if (rdOnly && scope === 'party') Object.assign(rows[rows.length - 1], { dmg: 0, dps: 0, cur: 0, adps: 0, hits: 0, crit: 0, back: 0, max: 0, maxSkill: null, heal: 0, hps: 0, overPct: null, taken: 0, dtps: 0, deaths: null, stagger: 0, uptime: null });
      else { totDmg += dg.dmg; totHeal += agg.heal; totTaken += agg.taken; }
    }
    const alone = enc.mapId ? this._instanced(enc.mapId) : this.inDungeon();
    if (q.others && scope !== 'party' && !alone) {
      let lost = 0, others = 0;
      for (const t of enc.targets.values()) {
        if (!(t.hpLost > 0)) continue;
        lost += t.hpLost;
        others += Math.max(0, t.hpLost - (t.dmg - (t.dmgBase || 0)));
      }
      if (others > 0 && others >= lost * OTHERS_MIN) {
        rows.push({
          key: 'others', others: true, name: 'Others', cls: 0, isSelf: false, isParty: false, combatPower: null, equipmentPower: null, pingLevel: null,
          dmg: others, dps: others / (dur / 1000), cur: null, adps: null, hits: null, crit: null, back: null, max: null, maxSkill: null,
          heal: 0, hps: 0, overPct: null, taken: 0, dtps: 0, deaths: null, stagger: 0, uptime: null, rdps: null, rdGot: null, rdGave: null,
        });
        totDmg += others;
      }
    }
    let totStagger = 0;
    for (const a of enc.actors.values()) totStagger += a.stagger;
    for (const r of rows) {
      r.share = totDmg ? r.dmg / totDmg : 0;
      r.healShare = totHeal ? r.heal / totHeal : 0;
      r.takenShare = totTaken ? r.taken / totTaken : 0;
      r.staggerShare = totStagger ? r.stagger / totStagger : 0;
    }
    return {
      status,
      enc: {
        id: enc.id,
        name: enc.active ? this.encounterName(enc) : enc.name,
        location: this.encounterLocation(enc),
        active: enc.active,
        start: enc.start,
        duration: dur,
        idle: enc.active ? Math.max(0, now - enc.lastActivity) : 0,
        dmg: totDmg,
        dps: totDmg / (dur / 1000),
        heal: totHeal,
        hps: totHeal / (dur / 1000),
        taken: totTaken,
        bosses: this._bosses(enc, now),
        outcome: this._outcome(enc),
        hasBoss: [...enc.targets.values()].some((t) => t.groupDmg > 0 && !!this._entity(enc, t.id)?.boss),
        bossOnly: bossView,
        stagger: totStagger,
        breaks: enc.breaks.length,
        kills: enc.kills,
        reason: enc.reason,
      },
      rows,
      history: this.historyList(),
    };
  }

  _outcome(enc) {
    const bosses = [];
    const hitUs = enc.bossHitAt || new Map();
    for (const t of enc.targets.values()) {
      const m = this._entity(enc, t.id);
      if (!m || !m.boss || m.dummy || !(t.groupDmg > 0 || t.mineDmg > 0)) continue;
      bosses.push({ t, m, dead: t.killedAt > 0 || m.dead || (m.maxHp > 0 && m.hp === 0), dmg: Math.max(t.groupDmg || 0, t.mineDmg || 0) });
    }
    for (const id of hitUs.keys()) {
      if (enc.targets.has(id)) continue;
      const m = this._entity(enc, id);
      if (m && m.boss && !m.dummy) bosses.push({ t: { id, killedAt: 0, last: 0, mineLast: 0 }, m, dead: !!m.dead || (m.maxHp > 0 && m.hp === 0), dmg: 0 });
    }
    if (!bosses.length) return null;
    const lastDeath = Math.max(0, ...bosses.filter((b) => b.dead).map((b) => b.t.killedAt || 0));
    const top = Math.max(...bosses.map((b) => b.dmg));
    const lastAct = (b) => Math.max(b.t.last || 0, b.t.mineLast || 0, hitUs.get(b.t.id) || 0);
    const standing = bosses.filter((b) => !b.dead && ((top > 0 && b.dmg >= top * 0.1) || lastAct(b) > lastDeath)).sort((a, b) => b.dmg - a.dmg)[0];
    if (!standing) return bosses.some((b) => b.dead) ? { killed: true } : null;
    const m = standing.m;
    return { killed: false, hpPct: m.maxHp > 0 && m.hp >= 0 ? Math.max(0, Math.min(1, m.hp / m.maxHp)) : null };
  }

  _bosses(enc, now) {
    const w = this.world;
    const cands = [];
    let anyMine = false;
    for (const t of enc.targets.values()) {
      const m = this._entity(enc, t.id);
      if (!m || !(m.boss || m.dummy || (enc.active && w.frenzy?.has(t.id)))) continue;
      if (t.mineDmg > 0) anyMine = true;
      cands.push([t, m]);
    }
    const useMine = anyMine;
    const mine = (t) => (useMine ? t.mineDmg : t.groupDmg);
    const lastHit = (t) => (useMine ? t.mineLast : t.last);
    let top = 0;
    for (const [t] of cands) top = Math.max(top, mine(t));
    if (top <= 0) return [];
    const out = [];
    for (const [t, m] of cands) {
      const dmg = mine(t);
      if (dmg <= 0 || dmg < top * 0.1) continue;
      const dead = t.killedAt > 0 || m.dead || (m.maxHp > 0 && m.hp === 0);
      if (enc.active && !dead && dmg < top && now - lastHit(t) > 20000) continue;
      let hpPct = null;
      if (m.maxHp > 0 && (dead || m.hp >= 0)) hpPct = dead ? 0 : Math.max(0, Math.min(1, m.hp / m.maxHp));
      let ttk = null;
      const h = m.hpHist;
      if (!dead && hpPct > 0 && h && h.length >= 2) {
        const win = 60000;
        const last = h[h.length - 1];
        let i = h.length - 1;
        while (i > 0 && last[0] - h[i - 1][0] <= win) i--;
        const lost = h[i][1] - last[1];
        const span = Math.max(3000, now - h[i][0]);
        if (lost > 0 && now - last[0] < 15000) ttk = m.hp / (lost / span);
      }
      const st = m.stagger;
      const stagger = enc.active && !dead && st && st.max > 0 ? {
        max: st.max,
        cur: st.cur,
        left: st.brokenAt && now < st.until ? st.until - now : 0,
        length: st.brokenAt ? Math.max(0, st.until - st.brokenAt) : 0,
        breaks: enc.breaks.reduce((n, b) => n + (b[1] === t.id ? 1 : 0), 0),
      } : null;
      let frenzy = null;
      if (enc.active && !dead && w && typeof w.frenzyLeft === 'function') {
        const left = w.frenzyLeft(t.id, now) ?? (m.id !== t.id ? w.frenzyLeft(m.id, now) : null);
        if (left != null) frenzy = Math.round(left);
      }
      out.push({ id: t.id, name: m.name || (m.dummy ? 'Training dummy' : 'Boss'), hpPct, maxHp: m.maxHp, dead, ttk, dmg, stagger, frenzy });
    }
    return out.sort((a, b) => b.dmg - a.dmg).slice(0, 3);
  }

  encounterLocation(enc) {
    return this.gd.mapName(this._encMapId(enc)) || (enc.dungeonId ? this.gd.dungeon(enc.dungeonId) : null) || null;
  }

  _encMapId(enc) {
    if (enc.mapId || !enc.active) return enc.mapId;
    const w = this.world;
    return w.mapLoadAt > enc.start ? 0 : w.mapId || 0;
  }

  _realBoss(enc, m) {
    if (!m?.boss) return false;
    const at = this._recordsDungeon(enc);
    return !at || !!R.bossOf(at.dungeon, m.name);
  }
  _recordsDungeon(enc) {
    return R.dungeonOfMap(this._encMapId(enc) || enc.dungeonId || 0);
  }
  _isBossFight(enc) {
    if (!enc.hasBoss) return false;
    if (!this._recordsDungeon(enc)) return true;
    for (const t of enc.targets.values()) if (t.dmg > 0 && this._realBoss(enc, this._entity(enc, t.id))) return true;
    return false;
  }

  _settleLate() {
    const group = this.world.party.members.length ? this.world.groupIds() : null;
    if (!group) return;
    for (const e of this.lastBoss ? [...this.history, this.lastBoss] : this.history) {
      if (!e.active && e.partyChars?.size && e.epoch === (this.world.zoneEpoch || 0)) for (const key of e.playerRows || []) this._inParty(e, key, group);
    }
  }

  historyList() {
    return this.history.slice(0, Math.max(0, this.o.listSize ?? this.o.historySize)).map((e) => {
      let top = 0;
      for (const a of e.actors.values()) top = Math.max(top, a.dmg);
      return {
        id: e.id,
        name: e.name,
        location: this.encounterLocation(e),
        start: e.start,
        duration: e.duration,
        dmg: e.groupDmg,
        dps: e.groupDmg / (e.duration / 1000),
        boss: this._isBossFight(e),
        kills: e.kills,
        reason: e.reason,
      };
    });
  }

  _rdDetails(enc, parts, dg, dur, onlyGave = false) {
    const merge = (field) => {
      const m = new Map();
      for (const p of parts) for (const [k, v] of p[field] || []) m.set(k, (m.get(k) || 0) + v);
      return [...m].map(([k, dmg]) => {
        const [id, code] = k.split(':').map(Number);
        return { id, name: this._rowName(id, enc), cls: this._rowClass(id, enc) || 0, skill: this.gd.skillName(code) || `Skill ${code}`, icon: this.gd.skillIcon(code), dmg };
      }).filter((x) => x.dmg >= 1).sort((a, b) => b.dmg - a.dmg).slice(0, 20);
    };
    if (onlyGave) return { rdps: dg.rdGave / (dur / 1000), got: 0, gave: dg.rdGave, from: [], to: merge('rdTo') };
    return { rdps: (dg.dmg - dg.rdGot + dg.rdGave) / (dur / 1000), got: dg.rdGot, gave: dg.rdGave, from: merge('rdFrom'), to: merge('rdTo') };
  }

  _phase(real, n, ids = null) {
    const pc = real?.phaseCut;
    if (!pc || (n !== 1 && n !== 2)) return null;
    const v = Object.create(real);
    v.phase = n;
    const at2 = real.start + Math.floor((pc.ts - real.start) / 1000) * 1000;
    v.start = n === 1 ? real.start : at2;
    v.lastActivity = n === 1 ? pc.ts : Math.max(at2, real.lastActivity);
    v.active = n === 1 ? false : real.active;
    if (n === 1) { v.end = pc.ts; v.up = pc.up; }
    const stats = (map, snaps) => {
      const out = new Map();
      for (const [id, cur] of map) {
        if (ids && !ids.has(id)) continue;
        const s = snaps.get(id);
        if (n === 1 && !s) continue;
        out.set(id, this._phaseStats(real, cur, s, n, pc.ts));
      }
      return out;
    };
    v.actors = stats(real.actors, pc.actors);
    v.bossActors = stats(real.bossActors, pc.bossActors);
    v.breaks = real.breaks.filter(([ts]) => (n === 1 ? ts < pc.ts : ts >= pc.ts));
    return v;
  }

  _phaseStats(real, cur, snap, n, cut) {
    const o = new ActorStats(cur.id);
    if (n === 1) {
      Object.assign(o, snap);
      o.log = cur.log.slice(0, snap.logN);
      o.healLog = cur.healLog.slice(0, snap.healLogN);
      o.staggerLog = cur.staggerLog.slice(0, snap.staggerLogN);
      o.deathList = cur.deathList.slice(0, snap.deathListN ?? cur.deathList.filter((d) => d.ts < cut).length);
      return o;
    }
    const was = snap || {};
    for (const k of PHASE_NUM) o[k] = Math.max(0, (cur[k] || 0) - (was[k] || 0));
    o.max = cur.max2 || 0;
    o.maxSkill = cur.maxSkill2 || 0;
    const diff = (now, then, nums, count, ext) => {
      const out = new Map();
      for (const [k, x] of now) {
        const y = then?.get(k);
        const z = { ...x };
        for (const f of nums) z[f] = Math.max(0, (x[f] || 0) - (y?.[f] || 0));
        if (!(z[count] > 0)) continue;
        Object.assign(z, ext(x));
        out.set(k, z);
      }
      return out;
    };
    const sum = (now, then) => {
      const out = new Map();
      for (const [k, x] of now) { const d = x - (then?.get(k) || 0); if (d > 0) out.set(k, d); }
      return out;
    };
    o.skills = diff(cur.skills, was.skills, PHASE_SKILL, 'hits', (x) => ({ min: x.min2 || 0, max: x.max2 || 0 }));
    o.healSkills = diff(cur.healSkills, was.healSkills, ['amount', 'ticks', 'over', 'known'], 'ticks', (x) => ({ max: x.max2 || 0 }));
    o.takenBy = diff(cur.takenBy, was.takenBy, ['dmg', 'hits'], 'hits', (x) => ({ max: x.max2 || 0 }));
    o.targets = sum(cur.targets, was.targets);
    o.rdFrom = sum(cur.rdFrom || new Map(), was.rdFrom); o.rdTo = sum(cur.rdTo || new Map(), was.rdTo);
    o.healTargets = sum(cur.healTargets, was.healTargets);
    const at = Math.max(0, Math.floor((cut - real.start) / 1000));
    const per = (now, then = []) => {
      const out = now.slice(at).map((x, i) => Math.max(0, x - (then[at + i] || 0)));
      let early = 0;
      for (let i = 0; i < at && i < now.length; i++) early += Math.max(0, (now[i] || 0) - (then[i] || 0));
      if (early > 0) { if (!out.length) out.push(0); out[0] += early; }
      return out;
    };
    o.buckets = per(cur.buckets, was.buckets);
    o.healBuckets = per(cur.healBuckets, was.healBuckets);
    o.takenBuckets = per(cur.takenBuckets, was.takenBuckets);
    o.staggerBuckets = per(cur.staggerBuckets || [], was.staggerBuckets);
    o.log = cur.log.slice(was.logN || 0);
    o.logFull = cur.logFull;
    o.healLog = cur.healLog.slice(was.healLogN || 0);
    o.staggerLog = cur.staggerLog.slice(was.staggerLogN || 0);
    o.deathList = was.deathListN != null ? cur.deathList.slice(was.deathListN) : snap ? cur.deathList.filter((d) => d.ts >= cut) : cur.deathList.slice();
    o.first = o.log[0]?.[0] || 0;
    o.last = cur.last;
    o.lastAct = cur.lastAct;
    return o;
  }

  _phaseUptime(real, key, n) {
    const pc = real.phaseCut;
    const v1 = Object.create(real);
    v1.start = real.start; v1.lastActivity = pc.ts; v1.active = false; v1.up = pc.up;
    const d1 = v1.duration;
    const u1 = this._rowUptime(v1, key, d1);
    if (n === 1) return u1;
    const all = this._rowUptime(real, key, real.duration);
    if (all == null) return null;
    const at2 = real.start + Math.floor((pc.ts - real.start) / 1000) * 1000;
    const d2 = Math.max(1000, real.lastActivity - at2);
    return Math.max(0, Math.min(1, (all * real.duration - (u1 || 0) * d1) / d2));
  }

  _phasesOf(real) {
    const pc = real?.phaseCut;
    if (!pc) return null;
    const cut = pc.ts - real.start;
    const at2 = Math.floor(cut / 1000) * 1000;
    return [{ n: 1, from: 0, to: cut }, { n: 2, from: at2, to: Math.max(at2, real.lastActivity - real.start) }];
  }

  details(encId, key, q = {}) {
    const real = this.getEncounter(encId);
    if (!real) return null;
    const rows = this._rows(real);
    const r0 = rows.get(key);
    if (!r0) return null;
    const enc = (q.phase && this._phase(real, q.phase, new Set(r0.parts.map((p) => p.id)))) || real;
    const ph = enc === real ? 0 : enc.phase;
    const r = ph ? { key, parts: r0.parts.map((p) => enc.actors.get(p.id)).filter(Boolean) } : r0;
    const gd = this.gd;
    const dur = enc.duration;
    const agg = aggregate(r.parts, enc, this.lastTs, this.o);
    const bossView = this._bossView(real, q);
    const dparts = this._dmgParts(enc, r.parts, bossView);
    const dg = bossView ? aggregate(dparts, enc, this.lastTs, this.o) : agg;
    const skills = new Map();
    const heals = new Map();
    const targets = new Map();
    const taken = new Map();
    const log = [];
    const series = [];
    const healSeries = [];
    const staggerSeries = [];
    for (const p of dparts) {
      const isPet = p.id !== key;
      for (const s of p.skills.values()) {
        const k = (s.dot ? 'd' : 's') + s.code + (isPet ? 'p' : '');
        let o = skills.get(k);
        if (!o) { o = { ...s, pet: isPet, specs: gd.specs(s.raw) }; skills.set(k, o); continue; }
        mergeSkill(o, s);
      }
      for (const [tid, dd] of p.targets) targets.set(tid, (targets.get(tid) || 0) + dd);
      addSeries(series, p.buckets);
      for (const e of p.log.slice(-300)) log.push(e);
    }
    for (const p of r.parts) {
      for (const h of p.healSkills.values()) {
        const k = (h.hot ? 'h' : 'i') + h.code;
        const o = heals.get(k);
        if (!o) heals.set(k, { ...h });
        else { o.amount += h.amount; o.ticks += h.ticks; o.max = Math.max(o.max, h.max); o.over = (o.over || 0) + (h.over || 0); o.known = (o.known || 0) + (h.known || 0); }
      }
      for (const [k, tb] of p.takenBy) {
        const o = taken.get(k);
        if (!o) taken.set(k, { ...tb });
        else { o.dmg += tb.dmg; o.hits += tb.hits; o.max = Math.max(o.max, tb.max); }
      }
      addSeries(healSeries, p.healBuckets);
      addSeries(staggerSeries, p.staggerBuckets || []);
    }
    if (agg.lifesteal > 0) {
      heals.set('ls', { code: 0, raw: 0, hot: false, amount: agg.lifesteal, ticks: 0, max: 0, lifesteal: true });
    }
    log.sort((a, b) => a[0] - b[0]);
    const skillList = [...skills.values()].map((s) => ({
      name: (gd.skillName(s.raw) || gd.skillName(s.code) || `Skill ${s.code}`) + (s.dot ? ' (DoT)' : '') + (s.pet ? ' (pet)' : ''),
      code: s.code,
      icon: gd.skillIcon(s.raw || s.code),
      dot: s.dot,
      pet: s.pet,
      specs: s.specs,
      dmg: s.dmg,
      share: dg.dmg ? s.dmg / dg.dmg : 0,
      dps: s.dmg / (dur / 1000),
      hits: s.hits,
      sub: s.sub,
      avg: s.hits ? s.dmg / s.hits : 0,
      min: s.min,
      max: s.max,
      crit: s.hits ? s.crit / s.hits : 0,
      back: s.hits ? s.back / s.hits : 0,
      front: s.hits ? s.front / s.hits : 0,
      perfect: s.hits ? s.perfect / s.hits : 0,
      double: s.hits ? s.double / s.hits : 0,
      parry: s.hits ? s.parry / s.hits : 0,
    })).sort((a, b) => b.dmg - a.dmg);
    const healList = [...heals.values()].map((h) => ({
      name: h.lifesteal ? 'Life steal' : (gd.skillName(h.raw) || gd.skillName(h.code) || `Skill ${h.code}`) + (h.hot ? ' (HoT)' : ''),
      icon: h.lifesteal ? null : gd.skillIcon(h.raw || h.code),
      amount: h.amount,
      share: agg.heal ? h.amount / agg.heal : 0,
      hps: h.amount / (dur / 1000),
      ticks: h.ticks,
      avg: h.ticks ? h.amount / h.ticks : 0,
      max: h.max,
      overPct: h.known > 0 ? h.over / h.known : null,
    })).sort((a, b) => b.amount - a.amount);
    const targetList = [...targets].map(([id, d]) => {
      const m = this._entity(enc, id);
      return { id, name: m?.name || `#${id}`, boss: this._realBoss(enc, m), dmg: d, share: dg.dmg ? d / dg.dmg : 0 };
    }).sort((a, b) => b.dmg - a.dmg).slice(0, 30);
    const takenList = [...taken.values()].map((t) => ({
      source: this._entity(enc, t.source).name || `#${t.source}`,
      skill: gd.hitName(t.skill) || `Skill ${t.skill}`,
      dmg: t.dmg, hits: t.hits, max: t.max,
    })).sort((a, b) => b.dmg - a.dmg).slice(0, 30);
    return {
      key,
      name: this._rowName(key, enc),
      cls: this._rowClass(key, enc) || agg.cls(gd),
      player: this._playerCard(real, key),
      enc: { id: real.id, name: real.active ? this.encounterName(real) : real.name, duration: dur, start: enc.start, active: enc.active, live: !!real.active, replay: !!real.replay?.bosses?.length },
      phases: this._phasesOf(real),
      phase: ph,
      bossOnly: bossView,
      dmg: dg.dmg,
      dps: dg.dmg / (dur / 1000),
      rd: real.members.has(key) || real.rdMembers?.has(key) ? this._rdDetails(enc, dparts, dg, dur, !this._inParty(real, key)) : null,
      adps: dg.active ? dg.dmg / (Math.min(dg.active, dur) / 1000) : 0,
      active: Math.min(dg.active, dur),
      uptime: Math.min(1, dg.active / dur),
      skillUptime: ph ? this._phaseUptime(real, key, ph) : this._rowUptime(enc, key, dur),
      hits: dg.hits,
      dhits: dg.dhits,
      crit: dg.dhits ? dg.crit / dg.dhits : 0,
      back: dg.dhits ? dg.back / dg.dhits : 0,
      front: dg.dhits ? dg.front / dg.dhits : 0,
      perfect: dg.dhits ? dg.perfect / dg.dhits : 0,
      double: dg.dhits ? dg.double / dg.dhits : 0,
      parry: dg.dhits ? dg.parry / dg.dhits : 0,
      max: dg.max,
      maxSkill: dg.maxSkill ? gd.skillName(dg.maxSkill) : null,
      heal: agg.heal,
      hps: agg.heal / (dur / 1000),
      overPct: agg.healKnown > 0 ? agg.overheal / agg.healKnown : null,
      taken: agg.taken,
      deaths: agg.deaths,
      stagger: agg.stagger,
      staggerShare: (() => {
        const pc = real.phaseCut;
        let tot = 0;
        for (const a of real.actors.values()) { const was = ph ? pc.actors.get(a.id)?.stagger || 0 : 0; tot += !ph ? a.stagger : ph === 1 ? was : Math.max(0, a.stagger - was); }
        return tot ? agg.stagger / tot : 0;
      })(),
      breaks: enc.breaks.map(([ts, id, len]) => ({ t: ts - enc.start, len, boss: this._entity(enc, id).name || null })),
      skills: skillList,
      heals: healList,
      targets: targetList,
      takenBy: takenList,
      deathsList: this._deathsOut(enc, r.parts),
      series,
      healSeries,
      staggerSeries,
      log: log.slice(-300).map(([ts, code, dmg, flags, target]) => ({
        t: ts - enc.start,
        skill: gd.skillName(code) || `Skill ${code}`,
        icon: gd.skillIcon(code),
        dmg,
        flags,
        target: this._entity(enc, target).name || `#${target}`,
      })),
    };
  }

  _deathsOut(enc, parts) {
    const gd = this.gd;
    const out = [];
    const names = new Map();
    const who = (id) => {
      if (!names.has(id)) names.set(id, this._entity(enc, id)?.name || `#${id}`);
      return names.get(id);
    };
    for (const p of parts) {
      for (const d of p.deathList || []) {
        const seen = d.log.filter((r) => r[1] !== 2).slice(-DEATH_ROWS);
        const from0 = seen.length ? seen[0][0] : -Infinity;
        const log = d.log.filter((r) => r[1] !== 2 ? seen.includes(r) : r[0] >= Math.min(from0, d.ts - DEATH_BEFORE_MS));
        const top = log.reduce((m, r) => (r[1] === 2 && r[6] > m ? r[6] : m), 0);
        const rows = log.map(([ts, kind, from, skill, amount, hp, max, flags, name]) => ({
          t: Math.round(ts - d.ts),
          kind: kind === 0 ? 'hit' : kind === 1 ? 'heal' : 'hp',
          ...(kind === 2 ? {} : { who: name || who(from), pl: flags & 1 || kind === 1 ? 1 : 0, skill: (kind === 0 ? gd.hitName(skill) : gd.skillName(skill)) || `Skill ${skill}`, icon: kind === 1 ? gd.skillIcon(skill) || null : null, amount, item: flags & 2 ? 1 : 0 }),
          pct: Math.max(max, top) > 0 && Number.isFinite(hp) ? Math.max(0, Math.min(1, hp / Math.max(max, top))) : null,
        }));
        const k = [...rows].reverse().find((x) => x.kind === 'hit' && x.t >= Math.max(-KILLED_MS, (d.from || 0) - d.ts));
        out.push({ t: Math.round(d.ts - enc.start), self: p.id === enc.selfId, killer: k ? { who: k.who, skill: k.skill, amount: k.amount, pl: k.pl } : null, rows });
      }
    }
    return out.sort((a, b) => a.t - b.t);
  }

  hitLog(encId, key, from = 0, q = {}) {
    const real = this.getEncounter(encId);
    if (!real) return null;
    const r0 = this._rows(real).get(key);
    if (!r0) return null;
    const enc = (q.phase && this._phase(real, q.phase, new Set(r0.parts.map((p) => p.id)))) || real;
    const r = enc === real ? r0 : { key, parts: r0.parts.map((p) => enc.actors.get(p.id)).filter(Boolean) };
    const parts = this._dmgParts(enc, r.parts, this._bossView(real, q));
    const all = mergeBySeq(parts.map((p) => p.log));
    const start = Math.max(0, Math.min(all.length, Math.floor(Number(from)) || 0));
    const gd = this.gd;
    const skills = new Map();
    const targets = new Map();
    const entries = [];
    for (let i = start; i < all.length; i++) {
      const [ts, code, dmg, flags, tgt] = all[i];
      let s = skills.get(code);
      if (!s) { s = { name: gd.skillName(code) || `Skill ${code}`, icon: gd.skillIcon(code) }; skills.set(code, s); }
      let tn = targets.get(tgt);
      if (tn === undefined) { tn = this._entity(enc, tgt).name || `#${tgt}`; targets.set(tgt, tn); }
      entries.push({ t: ts - enc.start, skill: s.name, icon: s.icon, dmg, flags, target: tn });
    }
    return {
      total: all.length,
      from: start,
      sig: `${enc.id}:${key}:${parts.map((p) => p.id).join(',')}${enc === real ? '' : `:p${enc.phase}`}${this._bossView(real, q) ? ':b' : ''}`,
      truncated: parts.some((p) => p.logFull),
      active: enc.active,
      entries,
    };
  }

  rotation(encId, key, q = {}) {
    if (q.phase) return this._rotationPhase(encId, key, q);
    const enc = this.getEncounter(encId);
    if (!enc) return null;
    const r = this._rows(enc).get(key);
    if (!r) return null;
    const gd = this.gd;
    const now = enc.active ? this.lastTs : Infinity;
    const dparts = this._dmgParts(enc, r.parts, this._bossView(enc, q));
    const casts = [];
    const castsN = enc.phaseCut ? enc.phaseCut.castsN : -1;
    enc.casts.forEach(([ts, actor, raw], i) => { if (actor === key && !this._nameless(raw)) casts.push({ ts, raw, code: gd.normalize(raw), pre: castsN >= 0 ? i < castsN : undefined }); });
    casts.sort((a, b) => a.ts - b.ts);
    const blank = (ts, raw, code) => ({
      ts, end: ts, raw, code, dmg: 0, hits: 0, crit: 0, back: 0, front: 0, perfect: 0, double: 0, parry: 0, dot: 0, dotTicks: 0,
      heal: 0, healTicks: 0, item: false, first: null, targets: new Set(), healed: new Set(),
    });
    let uses = [];
    const lastUse = new Map();
    for (const c of casts) {
      const u = lastUse.get(c.code);
      if (this._subRecord(c.raw)) {
        if (u && c.ts - u.ts <= SUB_MS) { u.end = Math.max(u.end, c.ts); if (c.pre) u.pre = true; }
        else if (u) u.subEnd = Math.max(u.subEnd || 0, c.ts);
        continue;
      }
      if (u && ((c.raw !== u.raw && c.ts - u.end <= 1000) || c.ts - u.end <= 150)) { u.end = c.ts; if (c.pre) u.pre = true; continue; }
      const nu = blank(c.ts, c.raw, c.code);
      if (c.pre !== undefined) nu.pre = c.pre;
      uses.push(nu);
      lastUse.set(c.code, nu);
    }
    const hitsBy = groupByCode(dparts.map((p) => p.log));
    const healsBy = groupByCode(r.parts.map((p) => p.healLog));
    const assign = () => {
      const byCode = new Map();
      for (const u of uses) {
        Object.assign(u, blank(u.ts, u.raw, u.code), { end: u.end, charge: u.charge, subEnd: u.subEnd });
        let list = byCode.get(u.code);
        if (!list) { list = []; byCode.set(u.code, list); }
        list.push(u);
      }
      for (const [code, list] of byCode) {
        for (const h of hitsBy.get(code) || []) {
          const [ts, , dmg, flags, tgt] = h;
          const dot = (flags & 16) !== 0;
          let i = lastAtOrBefore(list, ts + 50);
          if (i < 0) continue;
          if (!dot && i > 0 && ts - list[i].ts < 150 && list[i - 1].hits === 0 && ts - list[i - 1].end <= LINK_MS) i--;
          const u = list[i];
          if (ts - Math.max(u.end, u.subEnd || -Infinity) > (dot ? TICK_MS : LINK_MS)) continue;
          if (dot) { u.dot += dmg; u.dotTicks++; continue; }
          u.dmg += dmg; u.hits++;
          if (flags & 1) u.crit++;
          if (flags & 2) u.back++;
          if (flags & 4) u.perfect++;
          if (flags & 8) u.double++;
          if (flags & 32) u.front++;
          if (flags & 64) u.parry++;
          u.targets.add(tgt);
          const d = Math.max(0, ts - u.ts);
          if (u.first === null || d < u.first) u.first = d;
        }
        for (const h of healsBy.get(code) || []) {
          const [ts, , amount, hot, tgt, item] = h;
          const i = lastAtOrBefore(list, ts + 50);
          if (i < 0) continue;
          const u = list[i];
          if (ts - Math.max(u.end, u.subEnd || -Infinity) > (hot ? TICK_MS : LINK_MS)) continue;
          u.heal += amount; u.healTicks++;
          if (item) u.item = true;
          if (tgt) u.healed.add(tgt);
          if (!hot) { const d = Math.max(0, ts - u.ts); if (u.first === null || d < u.first) u.first = d; }
        }
      }
      return byCode;
    };
    let byCode = assign();
    const landed = (u) => u.hits > 0 || u.dotTicks > 0 || u.healTicks > 0;
    const fold = new Set();
    for (const list of byCode.values()) {
      for (let i = 0; i + 1 < list.length; i++) {
        const a = list[i];
        const b = list[i + 1];
        if (fold.has(a) || b.ts - a.end > 1000 || landed(a) === landed(b)) continue;
        a.end = Math.max(a.end, b.end);
        if (b.pre) a.pre = true;
        if (b.subEnd) a.subEnd = Math.max(a.subEnd || 0, b.subEnd);
        fold.add(b);
      }
    }
    if (fold.size) { uses = uses.filter((u) => !fold.has(u)); byCode = assign(); }
    const chargesN = enc.phaseCut ? enc.phaseCut.chargesN ?? -1 : -1;
    const starts = enc.charges.map((c, i) => [c, i]).filter(([c]) => c[3] === key && c[2] === 0).map(([[ts, skill], i]) => ({ ts, skill, code: gd.normalize(skill), used: false, pre: chargesN >= 0 ? i < chargesN : undefined }));
    const releases = enc.charges.filter((c) => c[3] === key && c[2] === 1);
    for (const [code, list] of byCode) {
      for (let i = 0; i < list.length; i++) {
        const u = list[i];
        const prev = i ? list[i - 1].ts : -Infinity;
        const st = starts.filter((x) => !x.used && x.code === code && x.ts > prev && x.ts <= u.ts && u.ts - x.ts <= 10000).pop();
        if (st) { st.used = true; u.charge = u.ts - st.ts; }
      }
    }
    const cancelled = [];
    for (const st of starts) {
      if (st.used || now - st.ts < 10000) continue;
      const rel = releases.find((x) => x[1] === st.skill && x[0] >= st.ts && x[0] - st.ts <= 10000);
      cancelled.push({ ts: st.ts, raw: st.skill, code: st.code, charge: rel ? rel[0] - st.ts : null, pre: st.pre });
    }
    const onBy = new Map();
    for (const e of enc.effectsOn) if (e[1] === key) { const c = gd.normalize(e[3]); (onBy.get(c) || onBy.set(c, []).get(c)).push(e); }
    const offBy = new Map();
    for (const e of enc.effectsOff) if (e[1] === key) { const c = gd.normalize(e[2]); (offBy.get(c) || offBy.set(c, []).get(c)).push(e); }
    for (const [code, list] of byCode) {
      for (const e of onBy.get(code) || []) {
        const i = lastAtOrBefore(list, e[0] + 50);
        if (i < 0 || e[0] - list[i].end > 1500) continue;
        const u = list[i];
        u.on ||= new Map();
        const nm = gd.skillName(e[3]) || '';
        let ef = u.on.get(nm);
        if (!ef) {
          if (u.on.size >= 4) continue;
          ef = { name: nm, code: gd.normalize(e[3]), text: nm ? gd.skillDescription(e[3]) : '', allies: new Set(), enemies: new Set(), dur: 0 };
          u.on.set(nm, ef);
        }
        (e[5] ? ef.enemies : ef.allies).add(e[2]);
        ef.dur = e[4] < 0 || ef.dur < 0 ? -1 : Math.max(ef.dur, e[4]);
      }
      for (const e of offBy.get(code) || []) {
        const i = lastAtOrBefore(list, e[0] + 50);
        if (i < 0 || e[0] - list[i].end > 1500) continue;
        const u = list[i];
        u.off ||= { debuffs: 0, names: [], marks: 0, stacks: 0, from: new Set(), marked: new Set() };
        if (e[5]) {
          u.off.debuffs++;
          u.off.from.add(e[3]);
          const nm = gd.skillName(e[4]);
          if (nm && !u.off.names.includes(nm) && u.off.names.length < 4) u.off.names.push(nm);
        } else if (e[6]) { u.off.marks++; u.off.marked.add(e[3]); }
        else u.off.stacks++;
      }
    }
    for (const p of r.parts) {
      for (const [ts, code, d] of p.staggerLog || []) {
        const list = byCode.get(code);
        const i = list ? lastAtOrBefore(list, ts + 50) : -1;
        if (i >= 0 && ts - Math.max(list[i].end, list[i].subEnd || -Infinity) <= LINK_MS) list[i].stagger = (list[i].stagger || 0) + d;
      }
    }
    const w = this.world;
    const named = (ids, nameOf) => {
      if (!ids.length || ids.length > 3) return null;
      const out = ids.map(nameOf);
      return out.every(Boolean) ? out : null;
    };
    const effectsOf = (u) => [...u.on.values()].map((ef) => {
      const others = [...ef.allies].filter((id) => id !== key);
      const enemies = [...ef.enemies];
      return {
        name: ef.name || null,
        code: ef.code,
        text: ef.text || null,
        self: ef.allies.has(key),
        allies: others.length,
        allyNames: named(others, (id) => enc.names.get(id) || w.playerName(id)),
        enemies: enemies.length,
        enemyNames: named(enemies, (id) => this._entity(enc, id)?.name || null),
        dur: ef.dur,
      };
    });
    const skills = {};
    const info = (raw, code) => {
      let sk = skills[code];
      if (!sk) {
        const icon = gd.skillIcon(raw);
        const name = gd.skillName(raw) || gd.skillName(code) || `Skill ${raw}`;
        const list = byCode.get(code) || [];
        const damaging = (hitsBy.get(code) || []).length > 0;
        const healing = (healsBy.get(code) || []).length > 0;
        const from = gd.effectOf(raw) || gd.effectOf(code);
        const stone = !!gd.isTheostone?.(raw);
        const setFx = !!gd.isSetEffect?.(raw);
        const kind = gd.isPassive(raw) || from || stone || setFx ? 'proc' : gd.isItem(raw) ? 'item' : /^Dodge$/i.test(name) ? 'dodge' : icon === 'basic' ? 'basic' : damaging ? 'damage' : healing ? 'heal' : 'buff';
        const settled = list.filter((u) => now - u.end > LINK_MS && u.ts >= enc.start);
        const hitting = settled.filter((u) => u.hits > 0).length;
        sk = { name, icon, kind, damaging, uses: 0, lands: settled.length > 0 && hitting >= 3 && hitting / settled.length >= 0.75, desc: gd.skillDescription(raw) || gd.skillDescription(code), specs: gd.specs(raw) };
        if (from) sk.from = gd.skillName(from) || null;
        if (stone) sk.stone = /when hit\.?$/i.test(sk.desc || '') ? 'hit' : 'attack';
        if (setFx) sk.set = 1;
        skills[code] = sk;
      }
      return sk;
    };
    const out = [];
    for (const u of uses) {
      const sk = info(u.raw, u.code);
      const did = landed(u);
      if (u.ts < enc.start && !did && (sk.damaging || (!u.on && !u.off && enc.start - u.ts > 1500))) continue;
      const near = (hitsBy.get(u.code) || []).some((h) => !(h[3] & 16) && h[0] - u.ts >= -NEAR_BEFORE_MS && h[0] - u.ts <= 1500);
      out.push({
        t: u.ts - enc.start,
        code: u.code,
        lane: sk.kind === 'proc' ? 'proc' : u.dmg > 0 || u.dot > 0 || (sk.damaging && !u.heal) ? 'dmg' : 'buff',
        dmg: u.dmg, hits: u.hits, crit: u.crit, back: u.back, front: u.front, perfect: u.perfect, double: u.double, parry: u.parry,
        dot: u.dot, dotTicks: u.dotTicks, heal: u.heal, healTicks: u.healTicks, item: u.item, targets: u.targets.size, healed: u.healed.size,
        on: u.on ? effectsOf(u) : null,
        stagger: u.stagger || 0,
        off: u.off ? { debuffs: u.off.debuffs, from: u.off.from.size, names: u.off.names, marks: u.off.marks, marked: u.off.marked.size, stacks: u.off.stacks } : null,
        first: u.first,
        charge: u.charge ?? null,
        noHit: sk.lands && sk.kind !== 'proc' && !did && !near && u.ts >= enc.start && now - u.end > LINK_MS,
        ...(u.pre !== undefined ? { p1: u.pre } : {}),
      });
    }
    const seen = new Map();
    for (const c of out) { const n = (seen.get(c.code) || 0) + 1; seen.set(c.code, n); c.n = n; }
    for (const [code, n] of seen) skills[code].uses = n;
    for (const x of cancelled) {
      const sk = info(x.raw, x.code);
      out.push({ t: x.ts - enc.start, code: x.code, n: 0, lane: sk.damaging ? 'dmg' : 'buff', cancelled: true, charge: x.charge, dmg: 0, hits: 0, ...(x.pre !== undefined ? { p1: x.pre } : {}) });
    }
    out.sort((a, b) => a.t - b.t);
    const selfId = enc.selfId || (enc.epoch === (w.zoneEpoch || 0) ? w.self.id : 0);
    const you = key === selfId;
    const uptimes = this._uptimes(enc, key);
    const uptimesYou = selfId && !you ? this._uptimes(enc, selfId) : null;
    for (const u of [uptimes, uptimesYou]) for (const v of Object.values(u || {})) for (const f of v.from) f.you = f.id === selfId;
    const boons = this._boonsOf(enc, key, selfId);
    return { enc: { id: enc.id, start: enc.start, duration: enc.duration, active: enc.active }, you, skills, casts: out, boons, uptimes, uptimesYou };
  }

  _rotationPhase(encId, key, q) {
    const full = this.rotation(encId, key, { ...q, phase: 0 });
    const real = this.getEncounter(encId);
    const ph = full && this._phase(real, q.phase, new Set());
    if (!ph) return full;
    const w = this.world;
    const selfId = real.selfId || (real.epoch === (w.zoneEpoch || 0) ? w.self.id : 0);
    const uptimes = this._uptimes(ph, key);
    const uptimesYou = selfId && !full.you ? this._uptimes(ph, selfId) : null;
    for (const u of [uptimes, uptimesYou]) for (const v of Object.values(u || {})) for (const f of v.from) f.you = f.id === selfId;
    const boons = this._boonsOf(ph, key, selfId).filter((b) => ph.phase === 1 || Number.isInteger(real.phaseCut.fxAppsN) || b.t >= 0);
    return phaseRotation(full, real.phaseCut.ts - real.start, ph.phase, { start: ph.start, duration: ph.duration, active: ph.active, uptimes, uptimesYou, boons, from: ph.start - real.start });
  }

  _fxEnd(enc) {
    return enc.active ? Math.max(enc.lastActivity, this.lastTs) : enc.start + enc.duration;
  }

  _fxOf(enc, key) {
    const fightEnd = this._fxEnd(enc);
    const out = [];
    for (const s of enc.fx) {
      if (s.on !== key || s.a >= fightEnd) continue;
      const z = Math.min(fightEnd, s.z ?? (s.until >= 0 ? s.until : fightEnd));
      out.push(z <= s.a ? { s, a: s.a, z: s.a + 1, tick: true } : { s, a: s.a, z });
    }
    return out;
  }

  _uptimes(enc, key, fx = this._fxOf(enc, key)) {
    const gd = this.gd;
    const t0 = enc.start;
    const t1 = enc.start + enc.duration;
    const by = new Map();
    for (const { s, a, z, tick } of fx) {
      if (tick) continue;
      const code = gd.normalize(s.skill);
      let e = by.get(code);
      if (!e) by.set(code, e = { spans: [], givers: new Map() });
      e.spans.push([a, z]);
      const ms = Math.min(z, t1) - Math.max(a, t0);
      if (ms <= 0) continue;
      const gv = e.givers.get(s.by) || { ms: 0, g: 0 };
      gv.ms += ms;
      gv.g |= s.g;
      e.givers.set(s.by, gv);
    }
    const out = {};
    for (const [code, e] of by) {
      const up = covered(e.spans, t0, t1) / enc.duration;
      if (!(up > 0)) continue;
      const givers = [...e.givers].sort((x, y) => y[1].ms - x[1].ms);
      out[code] = {
        up: Math.min(1, up),
        from: givers.filter(([id, v]) => v.g || id === key).map(([id]) => ({ id, name: this._rowName(id, enc), cls: this._rowClass(id, enc) || 0 })),
        others: givers.filter(([id, v]) => !v.g && id !== key).length,
      };
    }
    return out;
  }

  _boonsOf(enc, key, selfId = 0) {
    const gd = this.gd;
    const fightEnd = this._fxEnd(enc);
    const out = [];
    const pc = enc.phase ? enc.phaseCut : null;
    const cutN = pc && Number.isInteger(pc.fxAppsN) ? pc.fxAppsN : -1;
    for (let i = 0; i < enc.fxApps.length; i++) {
      const [ts, on, by, skill, dur] = enc.fxApps[i];
      if (cutN >= 0 && (enc.phase === 1 ? i >= cutN : i < cutN)) continue;
      if (on !== key || (ts > fightEnd && !(cutN >= 0 && enc.phase === 1))) continue;
      const name = gd.skillName(skill) || `Skill ${skill}`;
      out.push({
        t: cutN >= 0 && enc.phase === 2 ? Math.max(0, ts - enc.start) : cutN >= 0 ? Math.min(ts, fightEnd) - enc.start : ts - enc.start,
        code: gd.normalize(skill),
        raw: skill,
        name,
        icon: gd.skillIcon(skill),
        text: gd.skillDescription(skill) || null,
        by,
        byName: this._rowName(by, enc),
        byCls: this._rowClass(by, enc) || 0,
        fromYou: !!selfId && by === selfId,
        mantra: /mantra/i.test(name),
        dur,
      });
    }
    out.sort((a, b) => a.t - b.t);
    return out.slice(0, BOON_ICONS);
  }
}

function phaseRotation(full, cut, n, p) {
  const from = n === 1 ? 0 : Number.isFinite(p.from) ? p.from : cut;
  const casts = full.casts.filter((c) => (typeof c.p1 === 'boolean' ? c.p1 === (n === 1) : n === 1 ? c.t < cut : c.t >= cut)).map((c) => ({ ...c, t: c.t - from }));
  const seen = new Map();
  for (const c of casts) if (!c.cancelled) { const k = (seen.get(c.code) || 0) + 1; seen.set(c.code, k); c.n = k; }
  const skills = {};
  for (const c of casts) if (full.skills[c.code] && !skills[c.code]) skills[c.code] = { ...full.skills[c.code], uses: seen.get(c.code) || 0 };
  return { ...full, enc: { ...full.enc, start: p.start, duration: p.duration, active: p.active }, skills, casts, boons: p.boons, uptimes: p.uptimes, uptimesYou: p.uptimesYou };
}

function covered(spans, from, to) {
  const list = [];
  for (const [a, z] of spans) { const s0 = Math.max(a, from), s1 = Math.min(z, to); if (s1 > s0) list.push([s0, s1]); }
  list.sort((x, y) => x[0] - y[0]);
  let total = 0;
  let a0 = 0;
  let z0 = -Infinity;
  for (const [a, z] of list) {
    if (a > z0) { if (z0 > a0) total += z0 - a0; a0 = a; z0 = z; } else if (z > z0) z0 = z;
  }
  if (z0 > a0) total += z0 - a0;
  return total;
}

function upStep(s, t) {
  const r = s.recent || (s.recent = []);
  if (s.last >= 0) {
    if (t < s.last) {
      let i = r.length;
      while (i > 0 && r[i - 1] > t) i--;
      if (i === 0 && r.length && !s.cut) { s.ms += Math.min(UPTIME_MS, r[0] - t); r.unshift(t); return; }
      if (i === 0 || i === r.length || r[i - 1] === t) return;
      const prev = r[i - 1], next = r[i];
      s.ms += Math.min(UPTIME_MS, t - prev) + Math.min(UPTIME_MS, next - t) - Math.min(UPTIME_MS, next - prev);
      r.splice(i, 0, t);
      return;
    }
    s.ms += Math.min(UPTIME_MS, t - s.last);
  }
  s.last = t;
  r.push(t);
  if (r.length > 64) { r.splice(0, r.length - 64); s.cut = true; }
}

function upFold(s, upTo) {
  let i = 0;
  while (i < s.pend.length && s.pend[i] <= upTo) upStep(s, s.pend[i++]);
  if (i) s.pend.splice(0, i);
}

function remember(list, item, ts, cap) {
  list.push(item);
  let drop = 0;
  while (drop < list.length && (ts - list[drop][0] > PREPULL_MS + 3000 || list.length - drop > cap)) drop++;
  if (drop === 1) list.shift();
  else if (drop) list.splice(0, drop);
}

function mergeBySeq(logs) {
  const nonEmpty = logs.filter((l) => l.length);
  if (nonEmpty.length <= 1) return nonEmpty[0] || [];
  const out = [];
  const at = nonEmpty.map(() => 0);
  for (;;) {
    let best = -1;
    for (let k = 0; k < nonEmpty.length; k++) {
      if (at[k] < nonEmpty[k].length && (best < 0 || nonEmpty[k][at[k]][5] < nonEmpty[best][at[best]][5])) best = k;
    }
    if (best < 0) return out;
    out.push(nonEmpty[best][at[best]++]);
  }
}

function groupByCode(logs) {
  const m = new Map();
  for (const log of logs) {
    for (const e of log) {
      let l = m.get(e[1]);
      if (!l) { l = []; m.set(e[1], l); }
      l.push(e);
    }
  }
  if (logs.length > 1) for (const l of m.values()) l.sort((a, b) => a[0] - b[0]);
  return m;
}

function lastAtOrBefore(list, ts) {
  let lo = 0;
  let hi = list.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].ts <= ts) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

function mergeSkill(o, s) {
  o.dmg += s.dmg; o.hits += s.hits; o.sub += s.sub; o.crit += s.crit; o.back += s.back; o.front += s.front;
  o.perfect += s.perfect; o.double += s.double; o.parry += s.parry; o.smite += s.smite;
  if (s.min && (!o.min || s.min < o.min)) o.min = s.min;
  if (s.max > o.max) o.max = s.max;
}

function addSeries(dst, src) {
  while (dst.length < src.length) dst.push(0);
  for (let i = 0; i < src.length; i++) dst[i] += src[i];
}

function aggregate(parts, enc, now, o) {
  const agg = {
    dmg: 0, hits: 0, dhits: 0, crit: 0, back: 0, front: 0, perfect: 0, double: 0, parry: 0, max: 0, maxSkill: 0,
    heal: 0, taken: 0, deaths: 0, lifesteal: 0, active: 0, recent: 0, first: 0, last: 0, stagger: 0, overheal: 0, healKnown: 0, rdGot: 0, rdGave: 0,
    cls(gd) {
      for (const p of parts) for (const s of p.skills.values()) { const c = gd.classOf(s.raw); if (c) return c; }
      for (const p of parts) for (const s of p.healSkills.values()) { const c = gd.classOf(s.raw); if (c) return c; }
      return 0;
    },
  };
  let owner = null;
  for (const p of parts) {
    agg.dmg += p.dmg; agg.hits += p.hits; agg.dhits += p.dhits ?? p.hits; agg.crit += p.crit; agg.back += p.back; agg.front += p.front;
    agg.perfect += p.perfect; agg.double += p.double; agg.parry += p.parry;
    if (p.max > agg.max) { agg.max = p.max; agg.maxSkill = p.maxSkill; }
    agg.heal += p.heal; agg.taken += p.taken; agg.deaths += p.deaths; agg.lifesteal += p.lifesteal;
    agg.overheal += p.overheal || 0; agg.healKnown += p.healKnown || 0;
    agg.stagger += p.stagger || 0;
    agg.rdGot += p.rdGot || 0; agg.rdGave += p.rdGave || 0;
    if (!owner || p.active > owner.active) owner = p;
    const endIdx = Math.floor((Math.min(now, enc.active ? now : enc.lastActivity) - enc.start) / 1000);
    for (let i = Math.max(0, endIdx - RECENT_MS / 1000 + 1); i <= endIdx && i < p.buckets.length; i++) agg.recent += p.buckets[i];
  }
  agg.active = owner ? owner.active : 0;
  if (!enc.active) agg.recent = 0;
  void o;
  return agg;
}

module.exports = { CombatEngine };
