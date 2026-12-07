'use strict';

const LEVELS = [5, 25, 75];
const MAX_LEVEL = LEVELS.length;
const PENDING_MS = 3000;
const PENDING_MAX = 15000;
const GAIN_MS = 8000;
const HELD_MS = 10000;
const MAX_CHARS = 16;

const keyOf = (name, server) => (typeof name === 'string' && name.length > 0 && name.length <= 72 && Number.isInteger(server) && server >= 1000 && server <= 2999 ? `${server}:${name}` : null);
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const acctOk = (s) => typeof s === 'string' && /^\d{4}:/.test(s) && s.length <= 80 && !/[\x00-\x1f\x7f]/.test(s);
const ahead = (a, b) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

function addSouls(rec, n) {
  let [level, souls] = rec;
  souls += n;
  while (level < MAX_LEVEL && souls >= LEVELS[level]) { souls -= LEVELS[level]; level++; }
  return [level, souls];
}

class PetWatch {
  constructor(world, data, saved = null, now = Date.now) {
    this.world = world;
    this.now = now;
    this.chars = new Map();
    this.servers = new Map();
    this.char = null;
    this.sure = false;
    this.pending = null;
    this.prov = new Map();
    this.provLast = new Map();
    this.held = [];
    this.gains = new Map();
    this.restoredSeen = 0;
    this.loginServer = 0;
    this.since = now();
    this.dirty = true;
    this.unsaved = false;
    this.import(saved);
  }

  import(d) {
    if (!d || typeof d !== 'object' || d.v !== 1 || !d.chars || typeof d.chars !== 'object') return;
    const ok = Object.entries(d.chars).slice(0, MAX_CHARS)
      .filter(([key, c]) => c && keyOf(c.name, c.server) === key && Number.isFinite(c.at) && c.pets && typeof c.pets === 'object');
    for (const [key, c] of ok) this.chars.set(key, { name: c.name, server: c.server, acct: acctOk(c.acct) ? c.acct : null });
    for (const [key, c] of [...ok].sort((a, b) => b[1].at - a[1].at)) {
      const coll = PetWatch.coll(c.server, this.chars.get(key).acct);
      const s = this.servers.get(coll) || { at: c.at, pets: new Map(), last: new Map(), ...(c.inh === true ? { inherited: true } : {}) };
      s.at = Math.max(s.at, c.at);
      for (const [id, r] of Object.entries(c.pets)) {
        const n = Number(id);
        if (!int(n, 1, 20000) || !Array.isArray(r) || !int(r[0], 0, MAX_LEVEL) || !int(r[1], 0, 100000)) continue;
        const had = s.pets.get(n);
        if (!had || ahead(r, had)) s.pets.set(n, [r[0], r[1]]);
      }
      if (c.last && typeof c.last === 'object') {
        for (const [id, at] of Object.entries(c.last)) {
          const n = Number(id);
          if (int(n, 1, 20000) && Number.isFinite(at) && at > 0) PetWatch.noteLast(s.last, [[n, at]]);
        }
      }
      this.servers.set(coll, s);
    }
    if (typeof d.last === 'string' && this.chars.has(d.last)) this.char = d.last;
  }

  export() {
    const chars = {};
    for (const [key, c] of this.chars) {
      const s = this.servers.get(this.collOf(key, c.server));
      if (!s) continue;
      const acct = this.acctOf(key);
      chars[key] = { name: c.name, server: c.server, ...(acct ? { acct } : {}), ...(s.inherited ? { inh: true } : {}), at: s.at, pets: Object.fromEntries([...s.pets].map(([id, r]) => [id, r])) };
      if (s.last.size) chars[key].last = Object.fromEntries(s.last);
    }
    return { v: 1, last: this.char, chars };
  }

  static coll(server, acct) {
    return acct ? `${server}|${acct}` : String(server);
  }

  acctOf(key) {
    const c = this.chars.get(key);
    if (c) return c.acct || null;
    return (typeof this.accountOf === 'function' && this.accountOf(key)) || null;
  }

  collOf(key, server) {
    return PetWatch.coll(server, this.acctOf(key));
  }

  syncAccounts() {
    let changed = false;
    for (const [key, c] of this.chars) {
      const a = typeof this.accountOf === 'function' ? this.accountOf(key) : null;
      if (!a || a === c.acct) continue;
      const from = PetWatch.coll(c.server, c.acct), to = PetWatch.coll(c.server, a);
      const s = this.servers.get(from), t = this.servers.get(to);
      if (s && (!t || s.at > t.at)) this.servers.set(to, { at: s.at, pets: new Map([...s.pets].map(([id, r]) => [id, [r[0], r[1]]])), last: new Map(s.last), inherited: !c.acct || !!s.inherited });
      c.acct = a;
      changed = true;
    }
    if (!changed) return;
    const used = new Set([...this.chars].map(([k, c]) => PetWatch.coll(c.server, c.acct)));
    for (const s of [...this.servers.keys()]) if (!used.has(s)) this.servers.delete(s);
    this.dirty = true;
    this.unsaved = true;
  }

  static noteLast(last, list) {
    for (const [id, at] of list) if (!(last.get(id) >= at)) last.set(id, at);
  }

  addChar(key, name, server) {
    const acct = this.acctOf(key);
    this.chars.delete(key);
    this.chars.set(key, { name, server, acct });
    while (this.chars.size > MAX_CHARS) this.chars.delete(this.chars.keys().next().value);
    const used = new Set([...this.chars].map(([k, c]) => this.collOf(k, c.server)));
    for (const s of [...this.servers.keys()]) if (!used.has(s)) this.servers.delete(s);
  }

  onServer(key, server, acct = null) {
    if (key && this.chars.has(key)) return key;
    let last = null;
    for (const [k, c] of this.chars) if (c.server === server && (!acct || c.acct === acct)) last = k;
    return last;
  }

  shown() {
    const c = this.char ? this.chars.get(this.char) : null;
    return c ? this.servers.get(this.collOf(this.char, c.server)) || null : null;
  }

  restored() {
    const w = this.world, r = w?.restored;
    if (!r || r.conn !== w.connSeq || !w.self?.id || !(w.self.id === r.id || w.self.name === r.name) || !keyOf(r.name, r.server)) return null;
    return r;
  }

  onEvent(ev) {
    switch (ev.t) {
      case 'pets': this.letGo(); this.pending = { list: ev.list, ops: new Map(), last: [], seenAt: this.now() }; break;
      case 'self': this.onSelf(ev); break;
      case 'petSouls': if (this.held.length) this.held.push({ ev, at: this.now() }); else this.credit(ev.list); break;
      case 'petGot': this.petGot(ev); break;
      case 'roster':
      case 'link':
        if (ev.t === 'link' && !ev.login) break;
        this.dirty = true;
        this.sure = false;
        if (ev.t === 'roster') this.pending = null;
        this.held = [];
        this.dropProv();
        this.loginServer = ev.t === 'link' && ev.serverId >= 1000 && ev.serverId <= 2999 ? ev.serverId : 0;
        break;
      case 'newconn':
        if (this.sure) this.dirty = true;
        this.sure = false;
        this.pending = null;
        this.held = [];
        this.dropProv();
        break;
      default: break;
    }
  }

  away() {
    this.pending = null;
    this.held = [];
    if (this.sure) this.dirty = true;
    this.sure = false;
    this.loginServer = 0;
    this.dropProv();
  }

  dropProv(items = false) {
    this.provLast.clear();
    if (!this.prov.size) return;
    for (const [id, list] of this.prov) {
      const kept = items ? list.filter(([kind]) => kind === 'l') : [];
      if (kept.length) this.prov.set(id, kept); else this.prov.delete(id);
    }
    this.dirty = true;
  }

  static raise(pets, id, level) {
    const r = pets.get(id) || [0, 0];
    if (r[0] >= level) return false;
    pets.set(id, [level, r[1]]);
    return true;
  }

  static hold(ops, id, kind, v) {
    const list = ops.get(id) || [];
    const end = list[list.length - 1];
    if (end?.[0] === kind) end[1] = kind === 's' ? end[1] + v : Math.max(end[1], v);
    else list.push([kind, v]);
    ops.set(id, list);
  }

  static replay(pets, ops) {
    for (const [id, list] of ops) {
      for (const [kind, v] of list) {
        if (kind === 's') pets.set(id, addSouls(pets.get(id) || [0, 0], v));
        else PetWatch.raise(pets, id, v);
      }
    }
  }

  petGot(ev) {
    const me = this.world?.self?.id;
    if (me && !this.held.length) {
      if (ev.id === me) this.gotPet(ev.pet, ev.level);
      return;
    }
    this.held.push({ ev, at: this.now() });
  }

  letGo() {
    if (!this.held.length) return;
    const list = this.held, me = this.world?.self?.id;
    this.held = [];
    for (const { ev, at } of list) {
      if (ev.t === 'petSouls') this.credit(ev.list, at);
      else if (me && ev.id === me) this.gotPet(ev.pet, ev.level);
    }
  }

  gotPet(id, level) {
    const s = this.shown();
    if (this.pending) PetWatch.hold(this.pending.ops, id, 'l', level);
    else if (s && this.sure) {
      if (PetWatch.raise(s.pets, id, level)) { this.unsaved = true; this.dirty = true; }
    } else {
      PetWatch.hold(this.prov, id, 'l', level);
      this.dirty = true;
    }
  }

  onSelf(ev) {
    if (ev.embedded !== false) return;
    const key = keyOf(ev.name, ev.server);
    if (!key) return;
    this.loginServer = 0;
    if (key !== this.char) {
      const wasC = this.char ? this.chars.get(this.char) : null;
      const was = wasC ? this.collOf(this.char, wasC.server) : '';
      this.char = key; this.dirty = true; this.unsaved = true;
      if (was !== this.collOf(key, ev.server)) this.dropProv(true);
    }
    if (!this.sure) this.dirty = true;
    this.sure = true;
    const order = [...this.chars.keys()];
    if (order[order.length - 1] !== key && (this.chars.has(key) || this.servers.has(this.collOf(key, ev.server)))) { this.addChar(key, ev.name, ev.server); this.unsaved = true; }
    if (this.pending && this.now() - this.pending.seenAt <= PENDING_MAX) this.apply(key, ev.name, ev.server);
    else if (this.prov.size) {
      const s = this.servers.get(this.collOf(key, ev.server));
      if (s) {
        PetWatch.replay(s.pets, this.prov);
        PetWatch.noteLast(s.last, this.provLast);
        this.unsaved = true;
      }
      this.dropProv();
    }
    this.letGo();
  }

  apply(key, name, server) {
    const p = this.pending;
    this.pending = null;
    const coll = this.collOf(key, server);
    const had = this.servers.get(coll);
    const last = new Map(had?.last || []);
    PetWatch.noteLast(last, this.provLast);
    PetWatch.noteLast(last, p.last);
    const others = had?.inherited && [...this.servers.keys()].some((k) => k !== coll && k.startsWith(`${server}|`));
    if (!p.list.length && had?.pets.size && !others) {
      const changed = this.prov.size || p.ops.size;
      PetWatch.replay(had.pets, this.prov);
      PetWatch.replay(had.pets, p.ops);
      had.last = last;
      if (!this.chars.has(key)) { this.addChar(key, name, server); this.unsaved = true; }
      if (changed) { this.dirty = true; this.unsaved = true; }
      this.dropProv();
      return;
    }
    const pets = new Map();
    for (const [id, level, souls] of p.list) pets.set(id, [level, souls]);
    PetWatch.replay(pets, p.ops);
    this.servers.set(coll, { at: this.now(), pets, last });
    this.addChar(key, name, server);
    this.dropProv();
    this.dirty = true;
    this.unsaved = true;
  }

  credit(list, at = this.now()) {
    const s = this.shown();
    if (this.pending) {
      for (const [id, n] of list) { PetWatch.hold(this.pending.ops, id, 's', n); this.pending.last.push([id, at]); }
    } else if (s && this.sure) {
      for (const [id, n] of list) s.pets.set(id, addSouls(s.pets.get(id) || [0, 0], n));
      PetWatch.noteLast(s.last, list.map(([id]) => [id, at]));
      this.unsaved = true;
    } else if (s) {
      for (const [id, n] of list) PetWatch.hold(this.prov, id, 's', n);
      PetWatch.noteLast(this.provLast, list.map(([id]) => [id, at]));
    }
    for (const [id, n] of list) {
      if (this.now() - at > GAIN_MS) break;
      const g = this.gains.get(id);
      this.gains.set(id, { n: (g && at - g.at < GAIN_MS ? g.n : 0) + n, at });
    }
    this.dirty = true;
  }

  tick(identity = true) {
    const at = this.now();
    this.syncAccounts();
    const rs = this.restored()?.server || 0;
    if (rs !== this.restoredSeen) { this.restoredSeen = rs; this.dirty = true; }
    if (identity && !this.sure) {
      const w = this.world;
      const name = w.self?.id && typeof w.self.name === 'string' && w.self.name ? w.self.name : null;
      const shown = this.char ? this.chars.get(this.char) : null;
      const r = this.restored();
      let to = this.char;
      if (this.loginServer) {
        const cur = typeof this.currentOf === 'function' ? this.currentOf() : null;
        const k = typeof cur === 'string' && cur.startsWith(`${this.loginServer}:`) ? cur : null;
        const a = k ? this.acctOf(k) : null;
        if (k && this.chars.has(k)) to = k;
        else if (shown && shown.server === this.loginServer && (!a || this.acctOf(this.char) === a)) to = this.char;
        else to = this.onServer(null, this.loginServer, a);
      } else if (r) to = this.onServer(keyOf(r.name, r.server), r.server);
      else if (name && shown && shown.name !== name) { const k = keyOf(name, shown.server); to = this.chars.has(k) ? k : null; }
      if (to !== this.char) {
        this.char = to;
        this.dirty = true;
        if (!this.char || !shown || this.chars.get(this.char).server !== shown.server) this.dropProv(true);
      }
    }
    if (this.held.length && (this.world?.self?.id || at - this.held[0].at > HELD_MS)) this.letGo();
    const p = this.pending;
    if (p && at - p.seenAt > PENDING_MS) {
      const c = this.sure && this.char ? this.whoIs(this.char) : null;
      if (identity && c && at - p.seenAt <= PENDING_MAX) this.apply(this.char, c.name, c.server);
      else if (at - p.seenAt > PENDING_MAX) this.pending = null;
    }
    for (const [id, g] of this.gains) if (at - g.at > GAIN_MS) { this.gains.delete(id); this.dirty = true; }
  }

  whoIs(key) {
    const c = this.chars.get(key);
    if (c) return { name: c.name, server: c.server };
    const i = key.indexOf(':');
    return { name: key.slice(i + 1), server: Number(key.slice(0, i)) };
  }

  state() {
    const c = this.char ? this.chars.get(this.char) : null;
    const s = c ? this.servers.get(this.collOf(this.char, c.server)) || null : null;
    let pets = s ? s.pets : null;
    let last = s ? s.last : null;
    if (s && this.prov.size) {
      pets = new Map(s.pets);
      PetWatch.replay(pets, this.prov);
      last = new Map(s.last);
      PetWatch.noteLast(last, this.provLast);
    }
    const r = s && !this.sure ? this.restored() : null;
    const w = this.world;
    const named = w?.self?.id && typeof w.self.name === 'string' && w.self.name ? w.self.name : null;
    const byLast = !!s && !this.sure && !r && (!named || named === c.name) && (!this.loginServer || c.server === this.loginServer);
    return {
      char: s ? c.name : null,
      key: s ? this.char : null,
      server: s ? c.server : 0,
      at: s ? s.at : 0,
      fresh: !!s && s.at >= this.since,
      sure: !!s && this.sure,
      here: !!s && (this.sure || (!!r && r.server === c.server) || byLast),
      lastPlayed: byLast,
      pets: pets ? [...pets].map(([id, r2]) => [id, r2[0], r2[1]]) : [],
      gains: [...this.gains].map(([id, g]) => [id, g.n, g.at]),
      last: last ? [...last] : [],
    };
  }
}

function trackedFor(track, state, hideMaxed) {
  const list = Array.isArray(track) ? track : [];
  if (!hideMaxed || !state || !Array.isArray(state.pets) || !state.pets.length) return list;
  const maxed = new Set();
  for (const p of state.pets) if (Array.isArray(p) && p[1] >= MAX_LEVEL) maxed.add(p[0]);
  return maxed.size ? list.filter((id) => !maxed.has(id)) : list;
}

module.exports = { PetWatch, trackedFor };
