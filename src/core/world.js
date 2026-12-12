'use strict';

const NAME_RANK = { loose: 1, cache: 2, owner: 2, party: 3, auth: 4, game: 5, user: 6 };

const PARTY_RECHECK_MS = 45000;
const STAGGER_MS = 5000;
const MONSTER_HP = 1_000_000;
const NEW_BOSS_HP = 5_000_000;
const STAGGER_SKILL = 1000000;
const ARRIVE_SKILL = 1000;
const ARRIVE_MAX_MS = 6000;
const ARRIVE_BARE_MS = 500;
const ARRIVE_VIEW_CM = 20000;
const HEARD_AGAIN_MS = 250;

const POS_WINDOW_MS = 1500;
const POS_KNOWN_MS = 5000;
const POS_SETTLE_MS = 5000;
const POS_BASE_SPEED = 300;
const POS_MAX_SPEED = 900;
const POS_NEAR = 400;
const POS_APART = 1200;
const POS_VOTES = 3;

class World {
  constructor(gd) {
    this.gd = gd;
    this.reset();
  }

  static memberIs(m, name, server = 0) {
    return !!m && !!name && m.name === name && (!server || !m.serverId || m.serverId === server);
  }

  reset() {
    this.players = new Map();
    this.nameIndex = new Map();
    this.mobs = new Map();
    if (this.followCodes === undefined) this.followCodes = null;
    this.frenzy = new Map();
    this.serverClock = null;
    this.spawned = new Set();
    this.summonOwner = new Map();
    this.summonSpawns = new Set();
    this.pendingOwnerName = new Map();
    this.scalars = new Map();
    this.self = { id: 0, name: null, src: null };
    this.titleName = null;
    this.party = { members: [], dungeonId: 0, size: 0, at: 0 };
    this.mapId = 0;
    this.mapInferred = false;
    this.placeGen = 0;
    this.mapLoadAt = 0;
    this.mapEnter = null;
    this.liveMapId = 0;
    this.connAt = 0;
    this.mapBeforeConn = 0;
    this.mapVisit = 0;
    this.globalToSession = new Map();
    this.charToEntity = new Map();
    this.entityToChar = new Map();
    this.partyHpIds = new Map();
    this.posVotes = new Map();
    this.softChars = new Set();
    this.recentCasts = [];
    this.pendingCds = [];
    this.cdVotes = new Map();
    this.ping = 0;
    this.pingMedian = 0;
    this.pingAt = 0;
    this.version = 0;
    this.seenAt = new Map();
    this.movers = new Set();
    this.acts = new Map();
    this.moveSince = 0;
    this._hintOther = null;
    this.partyCheckAt = 0;
    this._provCheckAt = 0;
    this.selfStats = { level: 0, cp: 0, ep: 0, cpConn: 0, epConn: 0 };
    this.selfAway = false;
    this.selfUnnamed = false;
    this.awayCached = false;
    this.changeZoned = false;
    this.selfJustLeft = 0;
    this.selfCharId = 0;
    this.selfCharSrc = null;
    this.selfName = null;
    this.selfServer = 0;
    this.restored = null;
    this.zoneEpoch = (this.zoneEpoch || 0) + 1;
    this.zoneSince = Infinity;
    this.partySeen = new Map();
    this.statusUnmatched = new Map();
    this.statusSeen = new Map();
    this.characters = [];
    this.knownMembers = new Map();
    this.connSeq = 0;
    this.selfConn = -1;
    this.partyListHeard = false;
    this.partyUnreadHeard = false;
    this.objects = new Map();
    this.objN = 0;
    this.teleportN = 0;
    this.lastGone = null;
    this.selfPos = null;
    this.selfPrev = null;
    this.placeEra = 0;
    this.selfPosEra = 0;
    this.arriving = null;
    this.lastTeleport = 0;
    this.gearByName = new Map();
    this.gearById = new Map();
    this.gearByChar = new Map();
  }

  gearOf(name) {
    return (name && this.gearByName.get(name)) || null;
  }

  gearFor(id, name) {
    const k = id ? this.entityToChar.get(id) : null;
    const hard = k && !this.softChars.has(k) ? k : null;
    const theirs = (g) => !!g && !(g.key && hard && g.key !== hard) && !(g.name && name && g.name !== name);
    const byId = id ? this.gearById.get(id) : null;
    if (theirs(byId)) return byId;
    if (hard && this.gearByChar.has(hard)) return this.gearByChar.get(hard);
    const g = this.gearOf(name);
    return theirs(g) ? g : null;
  }

  serverOf(id) {
    if (!id) return 0;
    if (id === this.self.id) return this.selfServer || this.selfMember()?.serverId || this.restoredServer() || 0;
    const k = this.entityToChar.get(id);
    const s = k ? Number(String(k).split('/')[1]) : 0;
    if (s) return s;
    const name = this.playerName(id);
    const m = name ? this.party.members.find((x) => x.name === name) : null;
    return m?.serverId || 0;
  }

  setCharacters(list) {
    const num = (v, max) => (Number.isSafeInteger(v) && v > 0 && v < max ? v : 0);
    this.characters = (Array.isArray(list) ? list : [])
      .filter((c) => c && typeof c.name === 'string' && c.name && c.name.length <= 40)
      .slice(0, 8)
      .map((c) => ({ name: c.name, ...(num(c.server, 3000) >= 1000 ? { server: c.server } : {}), cls: num(c.cls, 100), cp: num(c.cp, 10_000_000), ep: num(c.ep, 100_000_000) }));
    this._nameSelfFromCache();
  }

  restoredServer() {
    const r = this.restored;
    if (!r || this.selfUnnamed || this.selfAway || r.conn !== this.connSeq || !this.self.id || this.self.id !== r.id) return 0;
    return r.server;
  }

  characterNamed(name, server = this.self.id ? this.serverOf(this.self.id) : this.selfServer) {
    if (!name) return null;
    const same = this.characters.filter((x) => x.name === name);
    if (server) return same.find((x) => x.server === server) || same.find((x) => !x.server) || null;
    return same.length === 1 ? same[0] : null;
  }

  knownSelf() {
    if (this.selfAway) return null;
    const p = this.self.id ? this.players.get(this.self.id) : null;
    if (!p?.name || p.rank < NAME_RANK.party) return null;
    const m = this.selfMember();
    return { name: p.name, cls: p.cls || 0, cp: this.selfStats.cp || m?.gear || 0, ep: this.selfStats.ep || m?.cp || 0 };
  }

  rememberedStat(key) {
    const name = this.self.id ? this.playerName(this.self.id) : null;
    const c = this.characterNamed(name);
    return c?.[key] > 0 ? c[key] : 0;
  }

  selfMember() {
    const ms = this.party.members;
    const id = this.self.id;
    if (!ms.length || !id || this.party.provisional) return null;
    const p = this.players.get(id);
    if (p?.name && p.rank >= NAME_RANK.game) return ms.find((m) => m.name === p.name && this._notOtherSelf(m)) || null;
    for (const m of ms) if (this.globalToSession.get(m.charId) === id && this._notOtherSelf(m)) return m;
    if (this.selfCharId) return ms.find((m) => m.charId === this.selfCharId && this._notOtherSelf(m)) || null;
    return (p?.name && ms.find((m) => m.name === p.name && this._notOtherSelf(m))) || null;
  }

  _selfAt(x, y, z, ts) {
    const cur = this.selfPos;
    if (cur && ts < cur.at) return;
    if (cur && ts - cur.at < 150 && this.selfPosEra === this.placeEra) {
      if (cur.z == null && z != null) cur.z = z;
      return;
    }
    this.selfPrev = cur && this.selfPosEra === this.placeEra && !(this.lastTeleport > cur.at) && !(this.mapLoadAt > cur.at) ? cur : null;
    this.selfPos = { x, y, z, at: ts };
    this.selfPosEra = this.placeEra;
  }

  _heardAgain(m, ts) {
    if (!m || m.dead || !m.goneAt || m.goneHow !== 'leave' || !(ts - m.goneAt >= HEARD_AGAIN_MS)) return;
    m.goneAt = 0;
    m.goneHow = null;
    m.goneNear = false;
    this.version++;
  }

  isArriving(now) {
    const a = this.arriving;
    if (!a) return false;
    const age = now - a.at;
    return age >= 0 && age < (a.inst ? ARRIVE_MAX_MS : ARRIVE_BARE_MS);
  }

  zoneChanged(keepId = 0, since = Infinity) {
    if (this.beforeZoneLoad) this.beforeZoneLoad();
    const fresh = (id) => (this.seenAt.get(id) || 0) >= since;
    for (const id of [...this.mobs.keys()]) if (!fresh(id)) this.mobs.delete(id);
    for (const id of [...this.frenzy.keys()]) if (!fresh(id)) this.frenzy.delete(id);
    for (const id of [...this.spawned]) if (!fresh(id)) this.spawned.delete(id);
    for (const id of [...this.summonOwner.keys()]) if (!fresh(id)) this.summonOwner.delete(id);
    for (const id of [...this.summonSpawns]) if (!fresh(id)) this.summonSpawns.delete(id);
    this.pendingOwnerName.clear();
    this.scalars.clear();
    this.recentCasts.length = 0;
    for (const [id, p] of this.players) {
      if (id === keepId || fresh(id)) continue;
      this.players.delete(id);
      if (p.name && this.nameIndex.get(p.name) === id) this.nameIndex.delete(p.name);
    }
    for (const id of [...this.seenAt.keys()]) if (!fresh(id)) this.seenAt.delete(id);
    this.movers.clear();
    this.acts.clear();
    this.moveSince = 0;
    this.globalToSession.clear();
    for (const [k, id] of [...this.charToEntity]) if (!fresh(id)) { this.charToEntity.delete(k); this.entityToChar.delete(id); }
    for (const k of [...this.softChars]) if (!this.charToEntity.has(k)) this.softChars.delete(k);
    this.posVotes.clear();
    for (const [id, at] of [...this.partyHpIds]) if (!(at >= since) || !fresh(id)) this.partyHpIds.delete(id);
    for (const id of [...this.gearById.keys()]) if (!fresh(id)) this.gearById.delete(id);
    const afterTeleport = Number.isFinite(since) && this.lastTeleport > since && this.lastTeleport <= (this.now || 0);
    for (const [id, o] of [...this.objects]) if (afterTeleport ? !(o.n > this.teleportN) : !(o.at >= since)) this.objects.delete(id);
    if (this.selfPos && !(this.selfPos.at >= since)) this.selfPos = null;
    if (!this.selfPos || (this.selfPrev && !(this.selfPrev.at >= since))) this.selfPrev = null;
    this.zoneEpoch = (this.zoneEpoch || 0) + 1;
    this.zoneSince = since;
    this.version++;
  }

  setServerClock(ts, ms) {
    if (Number.isFinite(ts) && Number.isFinite(ms)) this.serverClock = { at: ts, ms };
  }

  frenzyLeft(id, now) {
    const f = this.frenzy.get(id);
    const c = this.serverClock;
    if (!f || !c || !Number.isFinite(now)) return null;
    return f.until - (c.ms + (now - c.at));
  }

  exportIdentity() {
    const r = !this.selfUnnamed && !this.selfAway && this.restored && this.restored.conn === this.connSeq && this.self.id && this.self.id === this.restored.id ? this.restored : null;
    const me = this.self.id ? this.players.get(this.self.id) : null;
    const sureName = !!this.self.name && me?.name === this.self.name && me.rank >= NAME_RANK.party;
    return {
      v: 3,
      self: r && !this.self.name ? { ...this.self, name: r.name } : sureName || !this.self.name ? this.self : { ...this.self, name: null },
      selfServer: this.selfConn === this.connSeq && this.selfServer ? this.selfServer : r ? r.server : 0,
      mapId: this.mapInferred ? 0 : this.mapId || 0,
      ...(this.selfAway ? { away: true } : this.selfUnnamed ? { unnamed: true } : {}),
      savedAt: Date.now(),
      players: [...this.players.values()].filter((p) => p.name || p.cls).map((p) => [p.id, p.name, p.cls, p.rank]),
      summons: [...this.summonOwner],
      party: this.party,
      links: [...this.globalToSession],
      chars: [...this.charToEntity].filter(([k]) => !this.softChars.has(k)),
    };
  }

  importIdentity(d) {
    if (!d) return;
    const was = new Map((Array.isArray(d.chars) ? d.chars : []).map(([k, id]) => [id, k]));
    const other = (id) => { const k = this.entityToChar.get(id); return !!k && was.has(id) && was.get(id) !== k; };
    const told = new Set([...this.players.values()].filter((p) => p.name && p.rank > NAME_RANK.cache).map((p) => p.id));
    for (const [id, k] of this.entityToChar) if (!this.softChars.has(k)) told.add(id);
    const notYou = (id, name) => { const p = this.players.get(id); return (!!p?.name && p.rank > NAME_RANK.cache && p.name !== name) || other(id); };
    for (const [id, name, cls] of d.players || []) {
      if (this.players.get(id)?.name || other(id)) continue;
      const p = this._player(id);
      if (cls && !p.cls) { p.cls = cls; p.clsWeak = true; }
      if (name) this.bindName(id, name, 'cache');
    }
    if (d.v >= 2) for (const [sid, oid] of d.summons || []) if (!this.summonOwner.has(sid) && !told.has(sid)) this.summonOwner.set(sid, oid);
    const sids = new Set(this.globalToSession.values());
    for (const [g, sid] of d.links || []) if (!this.globalToSession.has(g) && !sids.has(sid)) this.globalToSession.set(g, sid);
    for (const [k, id] of Array.isArray(d.chars) ? d.chars : []) if (typeof k === 'string' && /^\d+\/\d+$/.test(k) && Number.isSafeInteger(id) && !this.charToEntity.has(k) && !this.entityToChar.has(id)) this._linkChar(k, id);
    if (d.v >= 3 && d.party?.members?.length && !this.party.members.length && !this.partyListHeard) {
      this.party = { ...d.party, members: d.party.members.map(m => ({ ...m, pingLevelAt: 0 })) };
      if (this.selfUnnamed || d.away === true || d.unnamed === true) this.party.checkSelf = true;
      if (this.partyUnreadHeard && !this.party.provisional) this.party.stale = true;
      if (this.party.provisional || this.party.stale) this.party.restored = true;
      if ((this.party.checkSelf || !this.party.provisional) && this.selfName && this.selfConn === this.connSeq) {
        delete this.party.checkSelf;
        if (!this.party.members.some((m) => World.memberIs(m, this.selfName, this.selfServer))) this.party = { members: [], dungeonId: 0, size: 0, at: this.now || 0 };
      }
    }
    if (!this.selfUnnamed && d.self?.id && !this.self.id && !notYou(d.self.id, d.self.name)) {
      this.setSelf(d.self.id, d.away === true ? null : d.self.name, 'cache');
      if (d.away === true) { this.selfAway = true; this.selfUnnamed = true; this.awayCached = true; } else if (d.unnamed === true) this.selfUnnamed = true;
    }
    const s = d.selfServer;
    if (!this.selfUnnamed && !this.selfAway && d.away !== true && d.self?.id && d.self.name && this.self.id === d.self.id && !notYou(d.self.id, d.self.name) && Number.isInteger(s) && s >= 1000 && s <= 2999) {
      this.restored = { id: d.self.id, name: d.self.name, server: s, conn: this.connSeq };
    }
    if (d.mapId && !this.mapId && (!d.savedAt || Date.now() - d.savedAt < 120000)) this.mapId = d.mapId;
    this.version++;
  }

  _player(id) {
    let p = this.players.get(id);
    if (!p) {
      p = { id, name: null, rank: 0, cls: 0, lastSeen: 0, skills: new Set() };
      this.players.set(id, p);
    }
    return p;
  }

  bindName(id, name, src) {
    if (!name || !id) return false;
    const rank = NAME_RANK[src] || 1;
    if (this.spawned.has(id) && rank < NAME_RANK.auth) return false;
    const cur = this.players.get(id);
    if (cur && cur.name === name) { cur.rank = Math.max(cur.rank, rank); return false; }
    if (src === 'auth' && id === this.self.id && cur && cur.name && cur.name !== name) {
      if (this.beforeZoneLoad) this.beforeZoneLoad();
      if (this.nameIndex.get(cur.name) === id) this.nameIndex.delete(cur.name);
      cur.name = null;
      cur.rank = 0;
      this.self = { id: 0, name: this.self.name, src: null };
      this.zoneChanged(0, (this.now || 0) - 3000);
    }
    if (cur && cur.name && cur.rank > rank) return false;
    if (rank <= NAME_RANK.loose) {
      if (!cur) return false;
      const other = this.nameIndex.get(name);
      if (other && other !== id && (this.players.get(other)?.rank || 0) > rank) return false;
    }
    if (rank <= NAME_RANK.cache) {
      const other = this.nameIndex.get(name);
      if (other !== undefined && other !== id && (this.players.get(other)?.rank || 0) > rank) return false;
    }
    const prev = this.nameIndex.get(name);
    if (prev !== undefined && prev !== id && prev === this.self.id && src !== 'game' && src !== 'user') return false;
    if (prev !== undefined && prev !== id) {
      const old = this.players.get(prev);
      if (old) { old.name = null; old.rank = 0; }
      if (this.self.id === prev) this.self.id = id;
    }
    if (cur && cur.name && this.nameIndex.get(cur.name) === id) this.nameIndex.delete(cur.name);
    if (cur && cur.name && cur.name !== name) this.partyHpIds.delete(id);
    const p = this._player(id);
    p.name = name;
    p.rank = rank;
    this.nameIndex.set(name, id);
    this.spawned.delete(id);
    this.mobs.delete(id);
    this.summonOwner.delete(id);
    for (const [sid, oname] of this.pendingOwnerName) {
      if (oname === name && sid !== id) { this.summonOwner.set(sid, id); this.pendingOwnerName.delete(sid); }
    }
    if (!this.self.id && name === this.titleName) this.setSelf(id, name, 'title');
    this.version++;
    return true;
  }

  setSelf(id, name, src) {
    const strength = { game: 4, hp: 3, cd: 2, cache: 1.5, title: 1 };
    if (this.self.id && this.self.id !== id && (strength[this.self.src] || 0) > (strength[src] || 0)) return;
    this.self = { id, name: name || this.self.name, src };
    const p = this._player(id);
    if (name) this.bindName(id, name, 'game');
    p.lastSeen = p.lastSeen || 0;
    this.version++;
  }

  setTitleName(name) {
    if (!name || name === this.titleName) return;
    this.titleName = name;
    const id = this.nameIndex.get(name);
    if (id && (!this.self.id || this.self.src === 'title')) this.setSelf(id, name, 'title');
  }

  apply(ev) {
    if (ev.ts) this.now = ev.ts;
    if (this.partyCheckAt && ev.ts > this.partyCheckAt) {
      this.partyCheckAt = 0;
      if (this.party.members.length) { this.party = { members: [], dungeonId: 0, size: 0, at: ev.ts }; this.partyHpIds.clear(); this.version++; }
    }
    if (this.party.restored && ev.ts) { delete this.party.restored; for (const m of this.party.members) m.seenAt = Math.max(m.seenAt || 0, ev.ts); }
    if ((this.party.provisional || this.party.stale) && (ev.ts - (this._provCheckAt || 0) > 2000 || ev.ts < (this._provCheckAt || 0))) this._pruneProvisional(ev.ts);
    if ((ev.t === 'player' || ev.t === 'spawn') && ev.id) this.seenAt.set(ev.id, ev.ts);
    switch (ev.t) {
      case 'roster':
        this.zoneChanged(this.self.id, ev.ts);
        this._characterChange();
        this.changeZoned = true;
        this.selfAway = true;
        this.selfStats = { level: 0, cp: 0, ep: 0, cpConn: 0, epConn: 0 };
        this.selfCharId = 0;
        this.selfCharSrc = null;
        this.selfServer = 0;
        break;
      case 'self':
        if (this.self.id && this.self.id !== ev.id && (this.self.src === 'game' || this.self.src === 'hp' || this.self.src === 'cache')) this.zoneChanged(ev.id, ev.ts - 3000);
        else if (ev.name && this.selfName && ev.name !== this.selfName && this.self.id === ev.id && !this.changeZoned) this.zoneChanged(ev.id, ev.ts - 3000);
        if (ev.name || !ev.embedded) this._playedAgain();
        if (ev.name && this.selfName && ev.name !== this.selfName) {
          this.selfCharId = 0;
          this.selfCharSrc = null;
          if (!this.visitByRoster) this.mapVisit = (this.mapVisit || 0) + 1;
          const s = this.selfStats;
          const fresh = (conn) => conn === this.connSeq;
          this.selfStats = { level: 0, cp: fresh(s.cpConn) ? s.cp : 0, ep: fresh(s.epConn) ? s.ep : 0, cpConn: s.cpConn, epConn: s.epConn, cpAt: s.cpAt, epAt: s.epAt };
          if (this.party.members.length && !this.party.checkSelf && !((this.party.at || 0) >= ev.ts - 10000)) { this.party = { members: [], dungeonId: 0, size: 0, at: ev.ts }; this.partyHpIds.clear(); this.version++; }
        }
        if (ev.name) this.visitByRoster = false;
        this.setSelf(ev.id, ev.name, 'game');
        if (ev.cls) this._recordClass(ev.id, ev.cls);
        this.selfName = ev.name || this.selfName;
        if (ev.name) {
          this.selfConn = this.connSeq;
          this.selfUnnamed = false;
          this.changeZoned = false;
          if (this.party.checkSelf) {
            delete this.party.checkSelf;
            const sv = Number.isInteger(ev.server) && ev.server >= 1000 && ev.server <= 2999 ? ev.server : 0;
            if (this.party.members.length && !this.party.members.some((m) => World.memberIs(m, ev.name, sv))) { this.party = { members: [], dungeonId: 0, size: 0, at: ev.ts }; this.partyHpIds.clear(); this.version++; }
            else this._rememberMembers(ev.ts);
          }
        }
        if (Number.isInteger(ev.server) && ev.server >= 1000 && ev.server <= 2999) this.selfServer = ev.server;
        if (!ev.embedded && ev.level) {
          this.selfStats.level = ev.level;
          if (ev.cp) { this.selfStats.cp = ev.cp; this.selfStats.cpConn = this.connSeq; this.selfStats.cpAt = ev.ts; }
          if (ev.ep) { this.selfStats.ep = ev.ep; this.selfStats.epConn = this.connSeq; this.selfStats.epAt = ev.ts; }
        }
        this._selfCharFromLinks();
        this._selfCharFromName();
        this._nameSelf();
        this._nameSelfFromCache();
        break;
      case 'selfCp':
        this.selfStats.cp = ev.cp;
        this.selfStats.cpConn = this.connSeq;
        this.selfStats.cpAt = ev.ts;
        this._checkGuess();
        break;
      case 'selfEp':
        this.selfStats.ep = ev.ep;
        this.selfStats.epConn = this.connSeq;
        this.selfStats.epAt = ev.ts;
        this._checkGuess();
        break;
      case 'player':
        this.bindName(ev.id, ev.name, 'auth');
        if (ev.cls) this._recordClass(ev.id, ev.cls);
        break;
      case 'name':
        this.bindName(ev.id, ev.name, 'loose');
        break;
      case 'selfhint':
        this._selfHint(ev);
        break;
      case 'spawn': {
        this.spawned.add(ev.id);
        if (ev.rawId !== ev.id) this.spawned.add(ev.rawId);
        const pl = this.players.get(ev.id);
        if (pl && pl.rank < NAME_RANK.auth) {
          if (pl.name && this.nameIndex.get(pl.name) === ev.id) this.nameIndex.delete(pl.name);
          this.players.delete(ev.id);
        }
        const tough = !!(ev.code && this.gd.npc(ev.code)?.b) || (ev.maxHp || 0) >= MONSTER_HP;
        if (tough) {
          for (const id of ev.rawId !== ev.id ? [ev.id, ev.rawId] : [ev.id]) {
            this.summonOwner.delete(id);
            this.summonSpawns.delete(id);
            this.pendingOwnerName.delete(id);
          }
        } else if (ev.kind === 0x5f || ev.kind === 0x1f || ev.ownerId || ev.ownerName) {
          this.summonSpawns.add(ev.id);
          if (ev.rawId !== ev.id) this.summonSpawns.add(ev.rawId);
          if (ev.ownerId && ev.ownerId !== ev.id) this.summonOwner.set(ev.id, ev.ownerId);
          else if (ev.ownerName) {
            const oid = this.nameIndex.get(ev.ownerName);
            if (oid && oid !== ev.id) this.summonOwner.set(ev.id, oid);
            else this.pendingOwnerName.set(ev.id, ev.ownerName);
          } else this._linkSummon(ev);
        } else if (ev.code && (this.summonSpawns.has(ev.id) || this.summonOwner.has(ev.id))) {
          const prev = this.mobs.get(ev.id)?.code || 0;
          const name = this.gd.npc(ev.code)?.n;
          if (prev ? prev !== ev.code : !!name && name !== '???') {
            for (const id of ev.rawId !== ev.id ? [ev.id, ev.rawId] : [ev.id]) {
              this.summonOwner.delete(id);
              this.summonSpawns.delete(id);
              this.pendingOwnerName.delete(id);
            }
          }
        }
        if (ev.code) {
          const info = this.gd.npc(ev.code);
          const m = this._mob(ev.id);
          const was = m.code;
          m.code = ev.code;
          m.gen = this.placeGen;
          m.name = info?.n || m.name;
          m.boss = !!info?.b;
          m.dummy = !!info?.d;
          if (was && was !== ev.code) { m.maxHp = 0; m.hp = -1; m.hpHist = null; m.zeroAt = 0; m.stagger = null; m.resetAt = 0; }
          if ((was && was !== ev.code) || (was && m.dead)) m.codeAt = ev.ts;
          if (ev.maxHp) m.maxHp = was === ev.code ? Math.max(m.maxHp, ev.maxHp) : ev.maxHp;
          if (this._newBoss(m)) m.boss = true;
          if (ev.curHp) m.hp = ev.curHp;
          if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) { m.x = m.sx = ev.x; m.y = m.sy = ev.y; m.z = Number.isFinite(ev.z) ? ev.z : null; m.spawnAt = ev.ts; m.spawnHp = ev.curHp > 0; m.movedAt = 0; }
          m.dead = false;
          m.goneAt = 0;
          if (ev.rawId !== ev.id) this.mobs.set(ev.rawId, m);
        }
        this.version++;
        break;
      }
      case 'owner':
        if (this.summonSpawns.has(ev.summon) && !this.summonOwner.has(ev.summon) && !this._bossLike(ev.summon)) this.summonOwner.set(ev.summon, ev.owner);
        if (ev.ownerName) this.bindName(ev.owner, ev.ownerName, 'owner');
        break;
      case 'hp': {
        const m = this._mob(ev.id);
        if (m.boss && m.maxHp > 0 && m.hp >= 0 && m.hp < m.maxHp * 0.95 && ev.hp >= m.maxHp * 0.99) m.resetAt = ev.ts;
        m.hp = ev.hp;
        m.hpAt = ev.ts;
        m.gen = this.placeGen;
        if (ev.hp > 0) this._heardAgain(m, ev.ts);
        if (m.boss || m.dummy || this.frenzy.has(ev.id)) {
          if (!m.hpHist) m.hpHist = [];
          const h = m.hpHist;
          if (h.length && ev.hp > h[h.length - 1][1]) { m.hpHist = [[ev.ts, ev.hp]]; m.zeroAt = 0; }
          else {
            if (ev.hp <= 0 && !m.zeroAt) m.zeroAt = ev.ts;
            const last = h[h.length - 1], before = h[h.length - 2];
            if (before && last[1] > 0 && last[0] - before[0] < 250) h[h.length - 1] = [ev.ts, ev.hp];
            else h.push([ev.ts, ev.hp]);
            while (h.length > 2 && ev.ts - h[0][0] > 75000) h.shift();
          }
        }
        if (ev.hp > m.maxHp) m.maxHp = ev.hp;
        if (ev.hp > 0) m.dead = false;
        if (m.maxHp >= MONSTER_HP) this._monsterHp(ev.id, m);
        break;
      }
      case 'stagger': {
        const st = this._stagger(ev.id);
        if (st.brokenAt && ev.cur > st.cur) { st.brokenAt = 0; st.until = 0; st.inst = 0; }
        st.max = ev.max;
        st.cur = ev.cur;
        st.at = ev.ts;
        break;
      }
      case 'staggerBreak': {
        const st = this._stagger(ev.id);
        if (st.brokenAt && ev.ts >= st.brokenAt && ev.ts < st.until) break;
        st.cur = 0;
        st.at = ev.ts;
        st.brokenAt = ev.ts;
        st.until = ev.ts + STAGGER_MS;
        st.inst = 0;
        break;
      }
      case 'object': {
        this.objects.set(ev.id, { id: ev.id, kind: ev.kind, code: ev.code, x: ev.x, y: ev.y, z: ev.z, at: ev.ts, n: ++this.objN });
        if (this.objects.size > 3000) for (const id of [...this.objects.keys()].slice(0, 1000)) this.objects.delete(id);
        break;
      }
      case 'gone': {
        const o = this.objects.get(ev.id);
        this.objects.delete(ev.id);
        this.lastGone = o ? { ...o, why: ev.why, goneAt: ev.ts } : null;
        break;
      }
      case 'gear': {
        const name = ev.id === this.self.id ? (this.selfName || this.playerName(ev.id)) : this.playerName(ev.id);
        if (!name) break;
        const ck = this.entityToChar.get(ev.id);
        const g = { items: ev.items, at: ev.ts, key: ck && !this.softChars.has(ck) ? ck : null, name };
        this.gearByName.delete(name);
        this.gearByName.set(name, g);
        this.gearById.delete(ev.id);
        this.gearById.set(ev.id, g);
        if (this.gearById.size > 500) this.gearById.delete(this.gearById.keys().next().value);
        if (g.key) {
          this.gearByChar.delete(g.key);
          this.gearByChar.set(g.key, g);
          if (this.gearByChar.size > 500) this.gearByChar.delete(this.gearByChar.keys().next().value);
        }
        if (this.gearByName.size > 500) {
          const keep = new Set([this.selfName, ...this.party.members.map((m) => m.name)].filter(Boolean));
          for (const k of this.gearByName.keys()) if (!keep.has(k)) { this.gearByName.delete(k); break; }
        }
        break;
      }
      case 'buff': {
        if (ev.cx != null && ev.caster && ev.caster === this.self.id) this._selfAt(ev.cx, ev.cy, ev.cz ?? null, ev.ts);
        const a = this.arriving;
        if (a && !a.inst && ev.skill === ARRIVE_SKILL && ev.target && ev.target === ev.caster && (!this.self.id || ev.target === this.self.id) && ev.ts >= a.at && ev.ts - a.at <= 1000) {
          a.inst = ev.inst;
          a.target = ev.target;
        }
        const st = ev.skill === STAGGER_SKILL && ev.caster === ev.target ? this.mobs.get(ev.target)?.stagger : null;
        if (st && st.brokenAt && ev.ts - st.brokenAt < 2000 && !ev.renewed) {
          st.until = ev.ts + (ev.dur > 0 && ev.dur <= 60000 ? ev.dur : STAGGER_MS);
          st.inst = ev.inst;
        }
        break;
      }
      case 'buffEnd': {
        const st = this.mobs.get(ev.target)?.stagger;
        if (st && st.brokenAt && st.inst && ev.inst === st.inst) st.until = Math.min(st.until, ev.ts);
        if (this.arriving?.inst && ev.inst === this.arriving.inst && ev.target === this.arriving.target) this.arriving = null;
        break;
      }
      case 'partyHp': {
        const id = ev.id;
        if (id === this.self.id || this.spawned.has(id) || this.summonOwner.has(id) || this.mobs.get(id)?.code) break;
        const fresh = !this.partyHpIds.has(id);
        this.partyHpIds.delete(id);
        this.partyHpIds.set(id, ev.ts);
        if (this.partyHpIds.size > 11) this.partyHpIds.delete(this.partyHpIds.keys().next().value);
        this._player(id);
        if (this.mobs.has(id) && !this.mobs.get(id).code) this.mobs.delete(id);
        if (fresh) this._nameMembers();
        break;
      }
      case 'leave':
      case 'despawn': {
        const m = this.mobs.get(ev.id);
        if (m && !m.dead) {
          const sp = this.selfPos;
          m.goneAt = ev.ts;
          m.goneHow = ev.t;
          m.goneNear = !!(sp && Number.isFinite(sp.at) && ev.ts - sp.at <= 2000 && Number.isFinite(m.x) && Math.hypot(sp.x - m.x, sp.y - m.y) < 3000);
          this.version++;
        }
        break;
      }
      case 'death': {
        const m = this.mobs.get(ev.id);
        if (m) { m.dead = true; m.hp = 0; }
        this.frenzy.delete(ev.id);
        const pl = this.players.get(ev.id);
        if (pl) pl.deadAt = ev.ts;
        break;
      }
      case 'combat':
        if (ev.until != null) this.frenzy.set(ev.id, { until: ev.until, at: ev.ts });
        else this.frenzy.delete(ev.id);
        break;
      case 'zone':
        this.lastTeleport = ev.ts;
        this.placeEra++;
        this.teleportN = this.objN;
        if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) {
          for (const [id, o] of [...this.objects]) if (!(Math.hypot(o.x - ev.x, o.y - ev.y) <= ARRIVE_VIEW_CM)) this.objects.delete(id);
        }
        this.arriving = { at: ev.ts, inst: 0, target: 0 };
        if (this.mapInferred) { this.mapId = 0; this.mapInferred = false; this.version++; }
        this.placeGen++;
        break;
      case 'newconn':
        this.connAt = ev.ts;
        this.mapBeforeConn = this.mapInferred ? 0 : this.mapId;
        if (this.mapInferred) { this.mapId = 0; this.mapInferred = false; }
        this.placeGen++;
        this.zoneChanged(0, Infinity);
        this.objects.clear();
        this.lastGone = null;
        this.selfPos = null;
        this.selfPrev = null;
        this.arriving = null;
        this.serverClock = null;
        this.self = { id: 0, name: this.self.name, src: null };
        this.connSeq++;
        if (this.party.members.length) this.partyCheckAt = ev.ts + PARTY_RECHECK_MS;
        break;
      case 'link':
        if (ev.login && !ev.record) {
          this.selfAway = true;
          this._characterChange();
          this.selfJustLeft = this.self.id;
          this.self = { id: 0, name: null, src: null };
          this._hintOther = null;
          this.zoneChanged(0, ev.ts - 3000);
          this.selfJustLeft = 0;
          this.changeZoned = true;
          this.selfCharId = 0;
          this.selfCharSrc = null;
          const s = this.selfStats;
          const before = (at) => !(at >= ev.ts - 2000);
          if (before(s.cpAt)) { s.cp = 0; s.cpConn = 0; }
          if (before(s.epAt)) { s.ep = 0; s.epConn = 0; }
          this.selfServer = ev.serverId >= 1000 && ev.serverId <= 2999 ? ev.serverId : 0;
        }
        if (ev.serverId) {
          const key = `${ev.globalId}/${ev.serverId}`;
          const was = this.entityToChar.get(ev.sessionId);
          if (was && was !== key && !this.softChars.has(was)) this.partyHpIds.delete(ev.sessionId);
          if (was) this.softChars.delete(was);
          this.softChars.delete(key);
          this._linkChar(key, ev.sessionId);
        }
        if (!ev.record) {
          this.globalToSession.set(ev.globalId, ev.sessionId);
          if (ev.sessionId === this.self.id) { this.selfCharId = ev.globalId; this.selfCharSrc = 'link'; this._dropGuessFromOtherEntry(); }
        }
        for (const m of this.party.members) {
          if (m.charId !== ev.globalId || !m.name) continue;
          if ((ev.serverId || ev.record) && m.serverId !== ev.serverId) continue;
          this.bindName(ev.sessionId, m.name, 'party');
        }
        this._nameMembers();
        break;
      case 'party':
        this._party(ev);
        break;
      case 'partyUnread':
        this._partyUnread(ev.ts);
        break;
      case 'partyPing': {
        let member = ev.serverId
          ? this.party.members.find(m => m.charId === ev.charId && m.serverId === ev.serverId)
          : null;
        const rosterIsAuthoritative = this.party.complete === true && !this.party.provisional
          && Number.isInteger(this.party.size) && this.party.size > 0
          && this.party.members.length >= this.party.size;
        if (!member) {
          const same = rosterIsAuthoritative
            ? this.party.members.filter(m => m.charId === ev.charId && (!m.serverId || !ev.serverId))
            : [];
          if (same.length === 1) member = same[0];
        }
        const ambiguous = !member && this.party.members.some(m => m.charId === ev.charId && (!ev.serverId || !m.serverId));
        let created = false;
        if (!member && !ambiguous && ev.serverId && ev.lvl && (this.party.provisional || !this.party.members.length)) created = !!(member = this._provisionalMember(ev));
        else if (!member && !ambiguous && ev.serverId && ev.lvl && (this.party.stale || this.party.members.length < (this.party.size || 0))) created = !!(member = this._reportedMember(ev));
        if (!member) this._noteUnmatched(ev);
        if (member && Number.isInteger(ev.level) && ev.level >= 0 && ev.level <= 255) {
          member.pingLevel = ev.level;
          member.pingLevelAt = ev.ts;
        }
        if (member) {
          const k = `${member.charId}/${member.serverId}`;
          const seen = this.statusSeen.get(k) || { n: 0 };
          seen.n++; seen.level = ev.level; seen.at = ev.ts;
          if (!this.statusSeen.has(k) && this.statusSeen.size >= 40) this.statusSeen.delete(this.statusSeen.keys().next().value);
          this.statusSeen.set(k, seen);
          if (ev.cp > 0) member.gear = ev.cp;
          if (ev.ep > 0) member.cp = ev.ep;
          if (ev.lvl > 0) member.level = ev.lvl;
          if (ev.cls && !member.cls) member.cls = ev.cls;
          member.seenAt = ev.ts;
          member.statusAt = ev.ts;
          if (ev.map && member.mapId && ev.map !== member.mapId) { member.posX = undefined; member.posY = undefined; member.posZ = null; member.posAt = 0; member.speed = undefined; }
          if (ev.map) member.mapId = ev.map;
          if (ev.x != null && ev.y != null) {
            if (member.posAt && ev.ts - member.posAt >= 300) member.speed = Math.hypot(ev.x - member.posX, ev.y - member.posY) * 1000 / (ev.ts - member.posAt);
            member.posX = ev.x; member.posY = ev.y; member.posZ = ev.z ?? null; member.posAt = ev.ts;
          }
        }
        if (this.partySeen.size > 64) for (const [k, at] of this.partySeen) if (ev.ts - at > 60000) this.partySeen.delete(k);
        const firstSeen = !this.partySeen.has(`${ev.charId}/${ev.serverId}`);
        this.partySeen.set(`${ev.charId}/${ev.serverId}`, ev.ts);
        this._selfFromStatus(ev.ts);
        if (member && (created || firstSeen)) this._nameMembers();
        break;
      }
      case 'map':
        if (ev.weak && this.mapId && !(this.mapInferred && !ev.inferred)) break;
        if (!ev.weak && !ev.inferred && ev.id) {
          const afterConn = this.connAt > 0 && ev.ts >= this.connAt && ev.ts - this.connAt <= 5000 && this.mapBeforeConn > 0 && ev.id !== this.mapBeforeConn;
          if ((this.liveMapId > 0 && ev.id !== this.liveMapId) || afterConn) this.mapEnter = { id: ev.id, at: ev.ts, epoch: this.zoneEpoch };
          this.liveMapId = ev.id;
        }
        this.mapInferred = !!ev.inferred;
        if (!ev.weak) { this.mapLoadAt = ev.ts; this.placeEra++; }
        if (this.mapId !== ev.id) {
          if (this.mapId && !ev.weak) {
            const upTo = ev.ts - (this.lastTeleport || 0) <= 3000 && this.lastTeleport <= ev.ts ? this.teleportN : this.objN;
            for (const [id, o] of [...this.objects]) if (!(o.n > upTo)) this.objects.delete(id);
          }
          this.mapId = ev.id;
          if (ev.id && ev.id !== this.lastMapId) this.mapVisit++;
          if (ev.id) this.lastMapId = ev.id;
          this.version++;
        }
        break;
      case 'ping':
        this.ping = ev.rawMs ?? ev.ms;
        this.pingMedian = ev.ms;
        this.pingAt = ev.ts;
        break;
      case 'mv':
        if (!this.moveSince) this.moveSince = ev.ts;
        this.movers.add(ev.id);
        break;
      case 'pos': {
        const m = this.mobs.get(ev.id);
        if (this.followCodes && this._follows(m)) {
          if (Math.abs(ev.x) >= 1 || Math.abs(ev.y) >= 1) { m.x = ev.x; m.y = ev.y; m.movedAt = ev.ts; this._heardAgain(m, ev.ts); }
          break;
        }
        this._posVote(ev);
        break;
      }
      case 'cast':
        this._acted(ev.actor);
        this._summonCast(ev);
        {
          const cm = this.mobs.get(ev.actor);
          if (cm && cm.code) cm.castAt = ev.ts;
          this._heardAgain(cm, ev.ts);
        }
        if (this.arriving && ev.actor && ev.actor === this.self.id && ev.ts - this.arriving.at > 500) this.arriving = null;
        if (ev.x != null && ev.actor && ev.actor === this.self.id && (!ev.target || ev.target === ev.actor) && !(Math.abs(Math.hypot(ev.x, ev.y) - 100) < 15)) this._selfAt(ev.x, ev.y, ev.z ?? null, ev.ts);
        break;
      case 'cd':
        this._cd(ev);
        break;
      default:
        break;
    }
  }

  _summonCast(ev) {
    if (!ev.actor || !this.gd.isSummonSkill || !this.gd.isSummonSkill(ev.skill)) return;
    if (this.spawned.has(ev.actor) || this.mobs.get(ev.actor)?.code || this.summonOwner.has(ev.actor)) return;
    const list = this.summonCasts || (this.summonCasts = []);
    list.push([ev.ts, ev.actor, this.gd.skillName(ev.skill) || '']);
    while (list.length > 64 || (list.length && ev.ts - list[0][0] > 5000)) list.shift();
    const late = this.unownedSummons || [];
    for (let i = late.length - 1; i >= 0; i--) {
      const [ts, id, inherited] = late[i];
      if (ev.ts - ts > 300) { late.splice(0, i + 1); break; }
      const who = this._summonCasters(ts, this.mobs.get(id)?.name);
      const cur = this.summonOwner.get(id);
      if ((cur === undefined || cur === inherited) && who.size === 1 && who.has(ev.actor)) { this.summonOwner.set(id, ev.actor); late.splice(i, 1); }
    }
  }

  _summonCasters(ts, npcName) {
    if (!npcName || npcName === '???') return new Set();
    const near = (this.summonCasts || []).filter(([t, , nm]) => t >= ts - 600 && t <= ts + 300 && (nm === npcName || nm === `Summon: ${npcName}`));
    return new Set(near.map((c) => c[1]));
  }

  _linkSummon(ev) {
    const who = this._summonCasters(ev.ts, ev.code ? this.gd.npc(ev.code)?.n : null);
    if (who.size === 1) { this.summonOwner.set(ev.id, [...who][0]); return; }
    if (who.size === 0) {
      const late = this.unownedSummons || (this.unownedSummons = []);
      late.push([ev.ts, ev.id, this.summonOwner.get(ev.id)]);
      while (late.length > 32 || (late.length && ev.ts - late[0][0] > 1000)) late.shift();
    }
  }

  _stagger(id) {
    const m = this._mob(id);
    if (!m.stagger) m.stagger = { max: 0, cur: 0, at: 0, brokenAt: 0, until: 0, inst: 0 };
    return m.stagger;
  }

  _mob(id) {
    let m = this.mobs.get(id);
    if (!m) {
      m = { id, code: 0, name: null, boss: false, dummy: false, maxHp: 0, hp: -1, dead: false };
      this.mobs.set(id, m);
    }
    return m;
  }

  _provisionalMember(ev) {
    if (!this.party.provisional) {
      this.party = { members: [], dungeonId: 0, size: 0, at: ev.ts, provisional: true };
      this.partyCheckAt = 0;
    }
    if (this.party.members.length >= 11) return null;
    const m = { name: null, slot: 0, charId: ev.charId, serverId: ev.serverId, level: ev.lvl, gear: 0, cp: 0, pingLevel: 0, pingLevelAt: 0, seenAt: ev.ts };
    this._knownMember(m);
    this.party.members.push(m);
    this.party.grewAt = ev.ts;
    this.party.size = this.party.members.length + 1;
    this.version++;
    return m;
  }

  _reportedMember(ev) {
    const m = { name: null, slot: 0, charId: ev.charId, serverId: ev.serverId, level: ev.lvl, gear: 0, cp: 0, pingLevel: 0, pingLevelAt: 0, seenAt: ev.ts, reported: true };
    this._knownMember(m);
    this.party.members.push(m);
    if (this.party.stale) this.party.size = Math.max(this.party.size || 0, this.party.members.length);
    this.version++;
    return m;
  }

  _partyUnread(ts) {
    this.partyCheckAt = 0;
    this.partyUnreadHeard = true;
    if (!this.party.members.length || this.party.provisional || this.party.stale) return;
    this.party.stale = true;
    for (const m of this.party.members) m.seenAt = Math.max(m.seenAt || 0, ts);
    this.version++;
  }

  _noteUnmatched(ev) {
    const k = `${ev.charId}/${ev.serverId}`;
    const o = this.statusUnmatched.get(k) || { n: 0 };
    o.n++; o.level = ev.level; o.lvl = ev.lvl; o.at = ev.ts;
    if (this.statusUnmatched.size < 20 || this.statusUnmatched.has(k)) this.statusUnmatched.set(k, o);
  }

  _pruneProvisional(now) {
    this._provCheckAt = now;
    const me = this.selfMember();
    const isMe = (m) => m === me || (this._notOtherSelf(m) && ((!!this.selfName && m.name === this.selfName) || (!!this.selfCharId && m.charId === this.selfCharId)));
    const gone = this.party.members.filter((m) => !isMe(m) && !(now - (m.seenAt || 0) < 120000));
    if (!gone.length) return;
    this.party.members = this.party.members.filter((m) => !gone.includes(m));
    for (const m of gone) { const e = this.charToEntity.get(`${m.charId}/${m.serverId}`); if (e) this.partyHpIds.delete(e); }
    if (!this.party.members.some((m) => !isMe(m))) { this.party = { members: [], dungeonId: 0, size: 0, at: now }; this.partyHpIds.clear(); }
    else this.party.size = this.party.provisional ? this.party.members.length + 1 : this.party.members.length;
    this.version++;
  }

  _linkChar(key, id) {
    const old = this.entityToChar.get(id);
    if (old && old !== key) this.charToEntity.delete(old);
    const prev = this.charToEntity.get(key);
    if (prev && prev !== id) this.entityToChar.delete(prev);
    this.charToEntity.set(key, id);
    this.entityToChar.set(id, key);
  }

  wantsPosition(id) {
    if (this.followCodes && this._follows(this.mobs.get(id))) return true;
    if (!this.partyHpIds.has(id) || id === this.self.id || this.entityToChar.has(id) || !this.party.members.length) return false;
    if (!this.party.provisional) {
      const name = this.playerName(id);
      if ((name && this.party.members.some((m) => m.name === name)) || this.party.members.some((m) => this.globalToSession.get(m.charId) === id)) return false;
    }
    return this._posCandidates().length > 0;
  }

  _posCandidates() {
    const prov = !!this.party.provisional;
    const me = prov ? null : this.selfMember();
    const out = [];
    for (const m of this.party.members) {
      if (m === me || this.charToEntity.has(`${m.charId}/${m.serverId}`)) continue;
      if (!prov && ((m.name && this.nameIndex.get(m.name)) || this.globalToSession.get(m.charId))) continue;
      out.push(m);
    }
    return out;
  }

  _follows(m) {
    return !!m && !m.dead && !!m.code && Number.isFinite(m.x) && this.followCodes.has(m.code);
  }

  _posVote(ev) {
    const id = ev.id;
    if (!Number.isFinite(ev.x) || !Number.isFinite(ev.y) || !this.wantsPosition(id)) return;
    if (this.party.provisional && ev.ts - (this.party.grewAt || 0) < POS_SETTLE_MS) return;
    const cands = this._posCandidates();
    let speed = POS_BASE_SPEED;
    for (const m of cands) if (m.speed > speed) speed = m.speed;
    if (speed > POS_MAX_SPEED) return;
    const near = [];
    for (const m of cands) {
      const age = ev.ts - (m.posAt || 0);
      if (!m.posAt || age > POS_KNOWN_MS || age < -POS_WINDOW_MS) return;
      near.push({ m, d: Math.hypot(ev.x - m.posX, ev.y - m.posY), reach: speed * Math.max(age, 0) / 1000 });
    }
    let open = 0;
    for (const e of this.partyHpIds.keys()) if (e !== this.self.id && !this.entityToChar.has(e)) open++;
    if (!near.length || open > near.length) return;
    near.sort((a, b) => a.d - b.d);
    const b = near[0];
    if (b.d >= POS_NEAR || b.reach >= POS_NEAR) return;
    for (let i = 1; i < near.length; i++) if (near[i].d <= Math.max(POS_APART, 3 * b.d, near[i].reach + POS_NEAR)) return;
    const best = b.m;
    const key = `${best.charId}/${best.serverId}`;
    let votes = this.posVotes.get(id);
    if (!votes) {
      if (this.posVotes.size >= 24) this.posVotes.clear();
      votes = new Map();
      this.posVotes.set(id, votes);
    }
    const v = votes.get(key) || { n: 0, at: 0 };
    if (v.at === best.posAt) return;
    v.n++;
    v.at = best.posAt;
    votes.set(key, v);
    let others = 0;
    for (const [k, o] of votes) if (k !== key) others += o.n;
    if (v.n < POS_VOTES || v.n < 5 * others) return;
    this.posVotes.delete(id);
    this._linkChar(key, id);
    this.softChars.add(key);
    this.version++;
    this._nameMembers();
  }

  _party(ev) {
    const wasInParty = this.party.members.length >= 2;
    const key = (m) => `${m.charId}/${m.serverId}`;
    const before = new Set(this.party.members.map(key));
    const wasUnsure = !!this.party.unsure;
    this.partyCheckAt = 0;
    this.partyListHeard = true;
    const dungeonId = ev.complete ? (ev.dungeonId || 0) : (ev.dungeonId || this.party.dungeonId);
    this.party = { members: ev.members, dungeonId, size: ev.size, at: ev.ts, complete: ev.complete !== false };
    for (const m of ev.members) {
      m.rosterPing = Number.isInteger(m.pingLevel) ? m.pingLevel : null;
      m.pingLevelAt = Number.isInteger(m.pingLevel) && m.pingLevel > 0 && m.pingLevel <= 255 ? ev.ts : 0;
      const sid = this.globalToSession.get(m.charId);
      if (sid) this.bindName(sid, m.name, 'party');
    }
    const after = new Set(ev.members.map(key));
    if ([...before].some((k) => !after.has(k))) this.partyHpIds.clear();
    const subset = before.size > 0 && [...after].every((k) => before.has(k));
    const lostQuiet = [...before].some((k) => !after.has(k) && !(ev.ts - (this.partySeen.get(k) ?? -Infinity) < 10000));
    this.party.unsure = subset && ((after.size < before.size && lostQuiet) || (after.size === before.size && wasUnsure));
    const known = !this.selfUnnamed && (this.connSeq === 0 || this.selfConn === this.connSeq);
    const me = known ? this.selfName : null;
    const meChar = known && (this.selfCharSrc === 'link' || this.selfCharSrc === 'name') ? this.selfCharId : 0;
    const withoutMe = ev.complete && ev.members.length && (me ? !ev.members.some((m) => m.name === me) : meChar && !ev.members.some((m) => m.charId === meChar));
    if (!ev.members.length || (wasInParty && ev.complete !== false && ev.members.length <= 1) || withoutMe) {
      this.party = { members: [], dungeonId: 0, size: 0, at: ev.ts };
      this.partyHpIds.clear();
    } else if (!known && ev.complete !== false) this.party.checkSelf = true;
    this._selfCharFromName();
    this._selfFromStatus(ev.ts);
    this._nameSelf();
    this._nameSelfFromParty();
    this._nameSelfFromCache();
    if (known) this._rememberMembers(ev.ts);
    this._nameMembers();
    this.version++;
  }

  _selfHint(ev) {
    const id = ev.id;
    if (!id || this.spawned.has(id) || this.summonOwner.has(id) || this.mobs.get(id)?.code) return;
    if (this.self.id === id) {
      this._hintOther = null;
      if (this.self.src !== 'game' && this.self.src !== 'hp') this.self.src = 'hp';
      if (this.selfAway && this.awayCached) this._playedAgain();
      return;
    }
    const strong = this.self.src === 'game' || this.self.src === 'hp' || this.self.src === 'cache';
    const other = this.players.get(id);
    if (other?.name && other.rank >= NAME_RANK.party && this.self.name && other.name !== this.self.name) return;
    let reName = null;
    if (this.self.id && strong) {
      if (this._hintOther?.id === id) this._hintOther.n++;
      else this._hintOther = { id, n: 1 };
      if (this._hintOther.n < 2) return;
      reName = this.self.name;
      this._hintOther = null;
      if (this.beforeZoneLoad) this.beforeZoneLoad();
      this.self = { id: 0, name: reName, src: null };
      this.zoneChanged(id, (ev.ts || this.now || 0) - 3000);
    }
    const p = this.players.get(id);
    this.setSelf(id, p?.name && p.rank >= NAME_RANK.party ? p.name : null, 'hp');
    if (this.self.id === id) this._playedAgain();
    const known = reName || this.titleName;
    if (!this.playerName(id) && known) this.bindName(id, known, 'cache');
    this._selfCharFromLinks();
    this._nameSelf();
    this._nameSelfFromParty();
    this._nameSelfFromCache();
  }

  _monsterHp(id, m) {
    const p = this.players.get(id);
    if (p && !p.name) {
      this.players.delete(id);
      this.acts.delete(id);
      this.version++;
    }
    if (!m.boss && !m.dummy && (!m.code || this._newBoss(m))) { m.boss = true; this.version++; }
  }

  _newBoss(m) {
    return m.code >= 2300000 && m.code < 2400000 && m.maxHp >= NEW_BOSS_HP && !this.gd.npc(m.code);
  }

  _tough(id) {
    return (this.mobs.get(id)?.maxHp || 0) >= MONSTER_HP;
  }

  _bossLike(id) {
    const m = this.mobs.get(id);
    return !!m && (!!m.boss || Math.max(m.maxHp || 0, m.hp || 0) >= MONSTER_HP);
  }

  isSummon(id) {
    return (this.summonOwner.has(id) || this.summonSpawns.has(id)) && !this._bossLike(id);
  }

  _acted(id) {
    if (!id || this.spawned.has(id) || this.summonOwner.has(id) || this.mobs.get(id)?.code || this._tough(id)) return;
    this.acts.set(id, (this.acts.get(id) || 0) + 1);
  }

  _nameSelfFromParty() {
    if (!this.self.id || this.playerName(this.self.id) || !this.party.members.length || this.party.unsure || this.party.provisional) return;
    const free = this.party.members.filter((m) => {
      const id = this.nameIndex.get(m.name);
      return !id || id === this.self.id;
    });
    if (free.length === 1) this.bindName(this.self.id, free[0].name, 'cache');
  }

  _selfCharFromLinks() {
    if (!this.self.id) return;
    for (const [g, sid] of this.globalToSession) if (sid === this.self.id) { this.selfCharId = g; this.selfCharSrc = 'link'; }
    if (this.selfCharSrc === 'link') this._dropGuessFromOtherEntry();
  }

  _dropGuessFromOtherEntry() {
    const p = this.self.id ? this.players.get(this.self.id) : null;
    if (!p?.name || p.rank > NAME_RANK.cache) return;
    const m = this.party.members.find((x) => x.name === p.name);
    if (m && m.charId !== this.selfCharId) this._unnameSelf();
  }

  _unnameSelf() {
    const id = this.self.id;
    const p = id ? this.players.get(id) : null;
    if (!p?.name) return;
    if (this.nameIndex.get(p.name) === id) this.nameIndex.delete(p.name);
    p.name = null;
    p.rank = 0;
    this.version++;
  }

  _selfCharFromName() {
    const p = this.self.id ? this.players.get(this.self.id) : null;
    if (!p?.name || p.rank < NAME_RANK.game || this.selfCharSrc === 'link') return;
    const m = this.party.members.find((x) => x.name === p.name && this._notOtherSelf(x));
    if (m) { this.selfCharId = m.charId; this.selfCharSrc = 'name'; }
  }

  _selfFromStatus(now) {
    const ms = this.party.members;
    if (ms.length < 2 || this.selfCharId || this.party.unsure || this.party.provisional) return;
    const quiet = ms.filter((m) => !(now - (this.partySeen.get(`${m.charId}/${m.serverId}`) ?? -Infinity) < 10000));
    if (quiet.length !== 1) return;
    const m = quiet[0];
    const sid = this.globalToSession.get(m.charId);
    if (sid && sid !== this.self.id) return;
    const other = this.nameIndex.get(m.name);
    if (other && other !== this.self.id && (this.players.get(other)?.rank || 0) >= NAME_RANK.party) return;
    this.selfCharId = m.charId;
    this.selfCharSrc = 'status';
    this._nameSelf();
  }

  _nameSelf() {
    const id = this.self.id;
    const m = id ? this.selfMember() : null;
    if (!m) return;
    const sure = this.globalToSession.get(m.charId) === id || (m.charId === this.selfCharId && (this.selfCharSrc === 'link' || this.selfCharSrc === 'name'));
    const rank = NAME_RANK[sure ? 'party' : 'cache'];
    const p = this.players.get(id);
    if (!p?.name || p.rank < rank || (p.rank === rank && p.name !== m.name)) this.bindName(id, m.name, sure ? 'party' : 'cache');
  }

  _characterChange() {
    this.selfUnnamed = true;
    this.mapVisit = (this.mapVisit || 0) + 1;
    this.visitByRoster = true;
    this.awayCached = false;
    if (this.party.members.length) this.party.checkSelf = true;
  }

  _playedAgain() {
    this.selfAway = false;
    this.awayCached = false;
  }

  _checkGuess() {
    if (this.selfAway) return;
    const far = (a, b) => a > 0 && b > 0 && Math.abs(a - b) > 0.2 * b;
    const { cp, ep } = this.selfStats;
    const wrong = (gear, eq) => far(cp, gear) || far(ep, eq);
    if (this.selfCharSrc === 'status') {
      const m = this.party.members.find((x) => x.charId === this.selfCharId);
      if (m && wrong(m.gear, m.cp)) { this.selfCharId = 0; this.selfCharSrc = null; }
    }
    const id = this.self.id;
    const p = id ? this.players.get(id) : null;
    if (!p?.name || p.rank > NAME_RANK.cache) return;
    const c = this.characterNamed(p.name);
    const m = this.party.members.find((x) => x.name === p.name);
    if ((c && wrong(c.cp, c.ep)) || (m && wrong(m.gear, m.cp))) this._unnameSelf();
  }

  _nameSelfFromCache() {
    const id = this.self.id;
    if (!id || !this.characters.length || this.playerName(id)) return;
    const ms = this.party.members;
    let cands;
    const cls = this.playerClass(id);
    const sv = this.serverOf(id);
    const here = (c, s = sv) => !s || !c.server || c.server === s;
    if (ms.length >= 2 && !this.party.provisional) {
      if (this.party.unsure) return;
      cands = this.characters.filter((c) => {
        const m = ms.find((x) => x.name === c.name && here(c, x.serverId));
        return m && !this.partySeen.has(`${m.charId}/${m.serverId}`) && (!cls || !c.cls || c.cls === cls);
      });
    } else {
      cands = cls ? this.characters.filter((c) => c.cls === cls && here(c)) : [];
    }
    if (cands.length !== 1) return;
    const name = cands[0].name;
    const holder = this.nameIndex.get(name);
    if (holder && holder !== id && (this.players.get(holder)?.rank || 0) >= NAME_RANK.auth) return;
    this.bindName(id, name, 'cache');
  }

  _learnClass(actor, p, cls, fromHeal) {
    if (!cls) return;
    let sureNow = false;
    if (!fromHeal) {
      const v = p.clsVotes || (p.clsVotes = {});
      v[cls] = (v[cls] || 0) + 1;
      sureNow = v[cls] === 2;
    }
    if (p.cls && !(p.clsWeak && !fromHeal)) {
      if (sureNow && p.cls === cls && this.partyHpIds.has(actor)) this._nameMembers();
      return;
    }
    const changed = p.cls !== cls;
    p.cls = cls;
    p.clsWeak = fromHeal;
    if (!changed) return;
    this.version++;
    if (actor === this.self.id) this._nameSelfFromCache();
    if (this.partyHpIds.has(actor)) this._nameMembers();
  }

  _recordClass(id, cls) {
    const p = this.players.get(id);
    if (!p || !cls) return;
    p.clsRecord = true;
    p.clsWeak = false;
    if (p.cls === cls) return;
    p.cls = cls;
    this.version++;
    if (this.partyHpIds.has(id)) this._nameMembers();
  }

  _sureClass(id) {
    const p = this.players.get(id);
    if (!p?.cls || p.clsWeak) return 0;
    if (p.clsRecord) return p.cls;
    const v = p.clsVotes || {};
    let all = 0;
    for (const k in v) all += v[k];
    const n = v[p.cls] || 0;
    return n >= 2 && n >= 0.8 * all ? p.cls : 0;
  }

  _nameMembers() {
    const ms = this.party.members;
    if (!ms.length || this.party.unsure || this._namingMembers) return;
    this._namingMembers = true;
    try {
      const prov = !!this.party.provisional;
      const me = prov ? null : this.selfMember();
      const keyOf = (m) => `${m.charId}/${m.serverId}`;
      const frame = (id) => !!id && id !== this.self.id && this.partyHpIds.has(id) && !this.spawned.has(id) && !this.summonOwner.has(id) && !this.mobs.get(id)?.code;
      const nameIt = (id, m) => {
        if (!m.name || this.players.get(id)?.name) return;
        const holder = this.nameIndex.get(m.name);
        if (holder && holder !== id) return;
        this.bindName(id, m.name, 'cache');
      };
      for (const m of ms) {
        if (m === me) continue;
        const id = this.charToEntity.get(keyOf(m));
        if (frame(id)) nameIt(id, m);
      }
      if (!prov && (this.party.complete === false || (Number.isInteger(this.party.size) && this.party.size > ms.length))) return;
      let you = me;
      if (!prov && !you) {
        const unseen = ms.filter((m) => !this.partySeen.has(keyOf(m)));
        if (unseen.length !== 1) return;
        you = unseen[0];
      }
      const matched = (m) => this.charToEntity.has(keyOf(m)) || (m.name && this.nameIndex.get(m.name)) || (!prov && this.globalToSession.get(m.charId));
      const openMs = ms.filter((m) => m !== you && !matched(m));
      const openIds = [...this.partyHpIds.keys()].filter((id) => frame(id) && !this.entityToChar.has(id) && !this.players.get(id)?.name);
      if (!openIds.length || openIds.length > openMs.length || openMs.some((m) => !m.cls || !m.name)) return;
      for (const id of openIds) {
        const cls = this._sureClass(id);
        if (!cls || openIds.some((o) => o !== id && this._sureClass(o) === cls)) continue;
        const same = openMs.filter((m) => m.cls === cls);
        if (same.length !== 1) continue;
        const m = same[0];
        this._linkChar(keyOf(m), id);
        this.softChars.add(keyOf(m));
        this.version++;
        nameIt(id, m);
      }
    } finally {
      this._namingMembers = false;
    }
  }

  _rememberMembers(ts) {
    const known = this.knownMembers;
    for (const m of this.party.members) {
      if (!m.name || !(m.charId > 0) || !(m.serverId > 0)) continue;
      if (m.name === this.selfName || (this.selfCharId && m.charId === this.selfCharId)) continue;
      const k = `${m.charId}/${m.serverId}`;
      const old = known.get(k);
      known.delete(k);
      known.set(k, { name: m.name, cls: m.cls || old?.cls || 0, at: ts || old?.at || 0 });
    }
    while (known.size > 100) known.delete(known.keys().next().value);
  }

  _knownMember(m) {
    const k = this.knownMembers.get(`${m.charId}/${m.serverId}`);
    if (!k) return;
    m.name = k.name;
    m.cls = k.cls || 0;
    m.known = true;
  }

  exportKnownMembers() {
    return [...this.knownMembers].map(([k, v]) => [k, v.name, v.cls, v.at]);
  }

  setKnownMembers(list) {
    this.knownMembers = new Map();
    for (const e of Array.isArray(list) ? list : []) {
      if (!Array.isArray(e)) continue;
      const [k, name, cls, at] = e;
      if (typeof k !== 'string' || !/^\d{1,12}\/\d{1,5}$/.test(k) || typeof name !== 'string' || !name || name.length > 40) continue;
      this.knownMembers.set(k, { name, cls: Number.isInteger(cls) && cls >= 11 && cls <= 19 ? cls : 0, at: Number.isFinite(at) ? at : 0 });
    }
    while (this.knownMembers.size > 100) this.knownMembers.delete(this.knownMembers.keys().next().value);
  }

  noteSkillUse(actor, skill) {
    const gd = this.gd;
    if (!gd.isPlayerSkill(skill) || this.spawned.has(actor) || this.summonOwner.has(actor) || this.mobs.get(actor)?.code || this._tough(actor)) return;
    const p = this.players.get(actor);
    if (p) this._learnClass(actor, p, gd.classOf(skill), false);
  }

  noteAction(ev) {
    const { actor, skill } = ev;
    const gd = this.gd;
    if (gd.isPlayerSkill(skill) && !this.spawned.has(actor) && !this.summonOwner.has(actor) && !this.mobs.get(actor)?.code && !this._tough(actor)) {
      const p = this._player(actor);
      p.lastSeen = ev.ts;
      const cls = gd.classOf(skill);
      p.skillActs = (p.skillActs || 0) + 1;
      if (cls) p.classActs = (p.classActs || 0) + 1;
      this._learnClass(actor, p, cls, !!ev.heal);
      if (p.skills.size < 64) p.skills.add(gd.normalize(skill));
    }
    if (ev.scalar >= 1000 && ev.scalar <= 200_000) {
      let s = this.scalars.get(actor);
      if (!s) { s = new Set(); this.scalars.set(actor, s); }
      if (s.size < 16) s.add(ev.scalar);
    }
    if (gd.isPlayerSkill(skill)) this._acted(actor);
    if (ev.t === 'dmg') {
      this.recentCasts.push({ ts: ev.ts, actor, skill: gd.normalize(skill) });
      if (this.recentCasts.length > 256) this.recentCasts.splice(0, 128);
      this._matchCds(ev.ts);
    }
  }

  _cd(ev) {
    this.pendingCds.push({ ts: ev.ts, skill: this.gd.normalize(ev.skill) });
    if (this.pendingCds.length > 64) this.pendingCds.shift();
    this._matchCds(ev.ts);
  }

  _matchCds(now) {
    if (this.self.src === 'game' || this.self.src === 'hp') { this.pendingCds.length = 0; return; }
    this.pendingCds = this.pendingCds.filter((c) => now - c.ts < 2500);
    for (const cd of this.pendingCds) {
      const actors = new Set();
      for (const c of this.recentCasts) {
        if (c.skill === cd.skill && Math.abs(c.ts - cd.ts) < 2000 && this.players.has(c.actor)) actors.add(c.actor);
      }
      if (actors.size === 1) {
        const [a] = actors;
        const n = (this.cdVotes.get(a) || 0) + 1;
        this.cdVotes.set(a, n);
        cd.done = true;
        if (n >= 3 && this.self.id !== a) {
          const pa = this.players.get(a);
          this.setSelf(a, pa?.name && pa.rank >= NAME_RANK.party ? pa.name : null, 'cd');
          if (this.self.id === a) this._playedAgain();
          this._selfCharFromLinks();
          this._nameSelf();
          this._nameSelfFromCache();
        }
      }
    }
    this.pendingCds = this.pendingCds.filter((c) => !c.done);
  }

  resolve(id) {
    let cur = id;
    for (let i = 0; i < 8; i++) {
      const o = this.summonOwner.get(cur);
      if (!o || o === cur) break;
      if (this._bossLike(cur)) break;
      cur = o;
    }
    return cur;
  }

  isMob(id) {
    const m = this.mobs.get(id);
    return !!m && !this.players.has(id);
  }

  isPlayer(id) {
    return this.players.has(id) && !this.spawned.has(id);
  }

  isNamedPlayer(id) {
    return !!this.players.get(id)?.name;
  }

  partyIds() {
    const ids = new Set();
    const ms = this.party.members;
    for (const m of ms) {
      const e = this.charToEntity.get(`${m.charId}/${m.serverId}`);
      if (e) ids.add(e);
      if (this.party.provisional) continue;
      const sid = this.globalToSession.get(m.charId);
      if (sid && !this._otherChar(sid, m)) ids.add(sid);
      const byName = m.name ? this.nameIndex.get(m.name) : undefined;
      if (byName && !this._otherChar(byName, m)) ids.add(byName);
    }
    if (ms.length) for (const id of this.partyHpIds.keys()) if (id !== this.self.id && !this.spawned.has(id) && !this.mobs.get(id)?.code) ids.add(id);
    return ids;
  }

  memberFor(id) {
    const ms = this.party.members;
    if (!id || !ms.length) return null;
    const key = this.entityToChar.get(id);
    const byKey = () => ms.find((x) => `${x.charId}/${x.serverId}` === key) || null;
    const soft = !!key && this.softChars.has(key);
    if (key && !soft) { const m = byKey(); if (m) return m; }
    const prov = !!this.party.provisional;
    if (!prov) {
      const name = this.playerName(id);
      const byName = name ? ms.find((x) => x.name === name && !this._otherChar(id, x)) : null;
      if (byName) return byName;
      const byLink = ms.find((x) => this.globalToSession.get(x.charId) === id && !this._otherChar(id, x));
      if (byLink) return byLink;
    }
    if (soft) { const m = byKey(); if (m) return m; }
    if (key || !this.partyHpIds.has(id)) return null;
    const me = prov ? null : this.selfMember();
    const entityOf = (m) => this.charToEntity.get(`${m.charId}/${m.serverId}`) || (!prov && ((m.name && this.nameIndex.get(m.name)) || this.globalToSession.get(m.charId))) || 0;
    const free = ms.filter((m) => m !== me && !entityOf(m));
    return free.length === 1 ? free[0] : null;
  }

  _otherChar(id, m) {
    const k = this.entityToChar.get(id);
    if (!k || this.softChars.has(k)) return false;
    return m.serverId ? k !== `${m.charId}/${m.serverId}` : !k.startsWith(`${m.charId}/`);
  }

  _notOtherSelf(m) {
    const k = this.self.id ? this.entityToChar.get(this.self.id) : null;
    if (k && !this.softChars.has(k)) return m.serverId ? k === `${m.charId}/${m.serverId}` : k.startsWith(`${m.charId}/`);
    if (this.selfServer && m.serverId && m.serverId !== this.selfServer) return false;
    return !(this.selfCharSrc === 'link' && this.selfCharId && m.charId && m.charId !== this.selfCharId);
  }

  groupIds() {
    const g = this.partyIds();
    if (this.self.id) g.add(this.self.id);
    return g.size ? g : null;
  }

  playerName(id) {
    return this.players.get(id)?.name || null;
  }

  playerClass(id) {
    return this.players.get(id)?.cls || 0;
  }

}

module.exports = { World, STAGGER_MS, STAGGER_SKILL };
