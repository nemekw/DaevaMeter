'use strict';

const MAX_CHARS = 24;
const MAX_REMOVED = 64;
const PENDING_MS = 120000;
const LOOSE_MS = 600000;
const STAT_MS = 1500;

const CURRENCIES = [
  [930100031, 'kina', 'Kina'],
  [930100001, 'boundKina', 'Kina (Bound)'],
  [930100003, 'abyss', 'Abyss Points'],
  [930100019, 'oath', 'Oath Coin'],
  [930100024, 'pass', 'Daeva Pass Shop Coin'],
  [930100017, 'phantasmal', 'Phantasmal Fragment'],
  [930100011, 'centuryroot', 'Centuryroot Token'],
  [930100023, 'enhance', 'Enhance Stone'],
  [930100013, 'medal', 'Silver Medal of Merit'],
  [930100021, 'voucher', 'Customization Voucher (Bound)'],
];
const TICKETS = [
  [60000001, 'odyle', 'Odyle Energy', 840],
  [1, 'shugo', 'Shugo Festival Keys', 30],
  [8, 'invasion', 'Dimensional Invasion Keys', 7],
  [4, 'nightmare', 'Nightmare', 0],
  [80000001, 'awakening', 'Awakening', 0],
];
const CUR_IDS = new Map(CURRENCIES.map((c, i) => [c[0], i]));
const TIX_IDS = new Map(TICKETS.map((c, i) => [c[0], i]));
const CLASSES = new Set([11, 12, 13, 14, 15, 16, 17, 18]);

const keyOf = (name, server) => (typeof name === 'string' && name.length > 0 && name.length <= 72 && !/[\x00-\x1f\x7f]/.test(name) && Number.isInteger(server) && server >= 1000 && server <= 2999 ? `${server}:${name}` : null);
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const idOf = (server, charId) => `${server}:${charId}`;
const amountOk = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 1e15;
const acctOk = (s) => typeof s === 'string' && /^\d{4}:/.test(s) && s.length <= 80 && !/[\x00-\x1f\x7f]/.test(s);
const cleanName = (s, max = 48) => (typeof s === 'string' && s.length > 0 && s.length <= max && !/[\x00-\x1f\x7f<>]/.test(s) ? s : null);
const legionOf = (s) => { const v = cleanName(s); return v && v.trim() && !/^none$/i.test(v.trim()) ? v : null; };

class CharWatch {
  constructor(saved = null, now = Date.now) {
    this.now = now;
    this.chars = new Map();
    this.removed = new Set();
    this.current = null;
    this.ids = new Map();
    this.pending = null;
    this.statQ = [];
    this.guessed = null;
    this.listedAcct = new Map();
    this.dirty = true;
    this.unsaved = false;
    this.import(saved);
  }

  import(d) {
    if (!d || typeof d !== 'object' || d.v !== 1 || !d.chars || typeof d.chars !== 'object') return;
    for (const [key, c] of Object.entries(d.chars).slice(0, MAX_CHARS)) {
      if (!c || typeof c !== 'object' || keyOf(c.name, c.server) !== key) continue;
      const rec = this.blank(c.name, c.server);
      if (int(c.charId, 1, 0x7fffffff)) { rec.charId = c.charId; this.ids.set(idOf(c.server, c.charId), key); }
      if (CLASSES.has(c.cls)) rec.cls = c.cls;
      if (int(c.level, 1, 99)) rec.level = c.level;
      if (int(c.gs, 1, 9999999)) rec.gs = c.gs;
      if (int(c.cp, 1, 99999999) && d.cpV === 2) rec.cp = c.cp;
      rec.legion = legionOf(c.legion);
      if (Number.isFinite(c.seenAt) && c.seenAt > 0) rec.seenAt = c.seenAt;
      if (Number.isFinite(c.listedAt) && c.listedAt > 0) rec.listedAt = c.listedAt;
      if (Number.isFinite(c.walletAt) && c.walletAt > 0) rec.walletAt = c.walletAt;
      if (acctOk(c.acct)) rec.acct = c.acct;
      if (int(c.listedId, 1, 0x7fffffff)) rec.listedId = c.listedId;
      for (const [id, v] of Object.entries(c.cur || {})) {
        const n = Number(id);
        if (CUR_IDS.has(n) && Array.isArray(v) && amountOk(v[0]) && Number.isFinite(v[1])) rec.cur.set(n, [v[0], v[1]]);
      }
      for (const [id, v] of Object.entries(c.tix || {})) {
        const n = Number(id);
        if (TIX_IDS.has(n) && Array.isArray(v) && int(v[0], 0, 100000) && int(v[1], 0, 100000) && Number.isFinite(v[2])) rec.tix.set(n, [v[0], v[1], v[2]]);
      }
      this.chars.set(key, rec);
    }
    if (Array.isArray(d.removed)) for (const k of d.removed.slice(0, MAX_REMOVED)) if (typeof k === 'string' && /^\d{4}:/.test(k) && !this.chars.has(k)) this.removed.add(k);
    if (typeof d.last === 'string' && this.chars.has(d.last)) this.last = d.last;
  }

  export() {
    const chars = {};
    for (const [key, c] of this.chars) {
      chars[key] = {
        name: c.name, server: c.server, ...(c.charId ? { charId: c.charId } : {}), cls: c.cls, level: c.level, gs: c.gs, cp: c.cp,
        legion: c.legion, seenAt: c.seenAt, listedAt: c.listedAt, walletAt: c.walletAt,
        ...(c.acct ? { acct: c.acct } : {}), ...(c.listedId ? { listedId: c.listedId } : {}),
        cur: Object.fromEntries(c.cur), tix: Object.fromEntries(c.tix),
      };
    }
    return { v: 1, cpV: 2, last: this.current || this.last || null, removed: [...this.removed], chars };
  }

  blank(name, server) {
    return { name, server, charId: 0, listedId: 0, cls: 0, level: 0, gs: 0, cp: 0, legion: null, seenAt: 0, listedAt: 0, walletAt: 0, acct: null, cur: new Map(), tix: new Map() };
  }

  accountOf(key) {
    return this.chars.get(key)?.acct || this.listedAcct.get(key) || null;
  }

  ensure(key, name, server, played) {
    let c = this.chars.get(key);
    if (c) return c;
    if (this.removed.has(key)) {
      if (!played) return null;
      this.removed.delete(key);
    }
    c = this.blank(name, server);
    c.acct = this.listedAcct.get(key) || null;
    this.chars.set(key, c);
    while (this.chars.size > MAX_CHARS) {
      let old = null;
      for (const [k, x] of this.chars) if (k !== key && k !== this.current && (!old || (x.seenAt || x.listedAt) < (old[1].seenAt || old[1].listedAt))) old = [k, x];
      if (!old) break;
      this.chars.delete(old[0]);
    }
    return c;
  }

  onEvent(ev) {
    switch (ev.t) {
      case 'roster': this.onRoster(ev.list); break;
      case 'link': if (ev.login) this.onLogin(ev); break;
      case 'self': this.onSelf(ev); break;
      case 'wallet': this.onWallet(ev); break;
      case 'tickets': this.onTickets(ev); break;
      case 'selfCp': if (int(ev.cp, 1, 9999999)) this.statQ.push(['gs', ev.cp, this.now()]); break;
      case 'selfEp': if (int(ev.ep, 1, 99999999)) this.statQ.push(['cp', ev.ep, this.now()]); break;
      case 'newconn': {
        this.current = null;
        this.pending = null;
        this.statQ = [];
        this.guessed = null;
        this.dirty = true;
        break;
      }
      default: break;
    }
  }

  onRoster(list) {
    if (!Array.isArray(list)) return;
    const at = this.now();
    const was = this.current ? this.chars.get(this.current) : null;
    const held = this.statQ.splice(0);
    if (was) for (const [field, v] of held) was[field] = v;
    this.current = null;
    this.pending = null;
    this.guessed = null;
    const listed = [];
    for (const e of list.slice(0, MAX_CHARS)) {
      const key = keyOf(e?.name, e?.server);
      if (!key || !int(e.charId, 1, 0x7fffffff)) continue;
      this.ids.set(idOf(e.server, e.charId), key);
      listed.push(key);
      const c = this.ensure(key, e.name, e.server, false);
      if (!c) continue;
      if (c.listedId && c.listedId !== e.charId) { Object.assign(c, this.blank(c.name, c.server)); this.listedAcct.delete(key); }
      c.charId = e.charId;
      c.listedId = e.charId;
      if (CLASSES.has(e.cls)) c.cls = e.cls;
      if (int(e.level, 1, 99)) c.level = e.level;
      if (int(e.gs, 1, 9999999)) c.gs = e.gs;
      c.listedAt = at;
    }
    if (listed.length) {
      const had = new Set(listed.map((k) => this.chars.get(k)?.acct || this.listedAcct.get(k)).filter(Boolean));
      const acct = had.size ? [...had].sort()[0] : [...listed].sort()[0];
      const mine = new Set(listed);
      for (const [k, c] of this.chars) if (mine.has(k) || (c.acct && had.has(c.acct))) c.acct = acct;
      for (const k of listed) this.listedAcct.set(k, acct);
      for (const [k, a] of this.listedAcct) if (had.has(a)) this.listedAcct.set(k, acct);
      if (this.listedAcct.size > 128) this.listedAcct = new Map([...this.listedAcct].slice(-64));
    }
    if (this.ids.size > 256) this.ids = new Map([...this.ids].slice(-128));
    this.dirty = true;
    this.unsaved = true;
  }

  onLogin(ev) {
    if (!int(ev.globalId, 1, 0x7fffffff)) return;
    this.current = null;
    this.guessed = null;
    this.pending = { charId: ev.globalId, server: ev.serverId, at: this.now(), cur: new Map(), tix: new Map(), snapCur: false, snapTix: false, stats: {} };
    for (const [field, v] of this.statQ.splice(0)) this.pending.stats[field] = v;
    this.dirty = true;
    this.resolve();
  }

  resolve() {
    const p = this.pending;
    if (!p || !p.charId) return;
    const key = this.ids.get(idOf(p.server, p.charId));
    if (!key) return;
    const c = this.chars.get(key);
    if (!c && this.removed.has(key)) {
      const i = key.indexOf(':');
      this.ensure(key, key.slice(i + 1), Number(key.slice(0, i)), true);
    }
    this.play(key);
  }

  play(key) {
    const c = this.chars.get(key);
    if (!c) return;
    this.current = key;
    this.guessed = null;
    c.seenAt = this.now();
    const p = this.pending;
    this.pending = null;
    if (p) {
      if (p.charId && p.server === c.server) { c.charId = p.charId; c.listedId = p.charId; this.ids.set(idOf(c.server, p.charId), key); }
      if (p.snapCur) { c.cur = new Map(); c.walletAt = p.snapCurAt || this.now(); c.snapCurAt = p.snapCurAt || 0; }
      if (p.snapTix) { c.tix = new Map(); c.snapTixAt = p.snapTixAt || 0; }
      for (const [id, v] of p.cur) c.cur.set(id, v);
      for (const [id, v] of p.tix) c.tix.set(id, v);
      for (const [field, v] of Object.entries(p.stats || {})) c[field] = v;
    }
    for (const [field, v] of this.statQ.splice(0)) c[field] = v;
    this.dirty = true;
    this.unsaved = true;
  }

  onSelf(ev) {
    if (ev.embedded !== false) return;
    if (ev.complete !== true || !int(ev.level, 1, 99)) return;
    const key = keyOf(ev.name, ev.server);
    if (!key) return;
    const p = this.pending;
    const named = p && p.charId ? this.ids.get(idOf(p.server, p.charId)) : undefined;
    const other = int(ev.charId, 1, 0x7fffffff) && (ev.charId !== p?.charId || ev.server !== p?.server);
    if (p && p.charId && (other || (named !== undefined && named !== key))) { this.pending = null; this.statQ = []; }
    if (int(ev.charId, 1, 0x7fffffff)) this.ids.set(idOf(ev.server, ev.charId), key);
    const c = this.ensure(key, ev.name, ev.server, true);
    if (!c) return;
    if (CLASSES.has(ev.cls)) c.cls = ev.cls;
    if (int(ev.charId, 1, 0x7fffffff)) c.charId = ev.charId;
    if (int(ev.level, 1, 99)) c.level = ev.level;
    if (int(ev.cp, 1, 9999999)) c.gs = ev.cp;
    if (int(ev.ep, 1, 99999999)) c.cp = ev.ep;
    if (typeof ev.legion === 'string') c.legion = legionOf(ev.legion);
    if (this.current !== key || this.pending) this.play(key);
    else { c.seenAt = this.now(); this.dirty = true; this.unsaved = true; }
  }

  target() {
    if (this.pending) return this.pending;
    const c = this.current ? this.chars.get(this.current) : null;
    if (c) return c;
    this.pending = { charId: 0, at: this.now(), cur: new Map(), tix: new Map(), snapCur: false, snapTix: false, stats: {} };
    return this.pending;
  }

  onWallet(ev) {
    if (!Array.isArray(ev.list)) return;
    const t = this.target();
    const at = this.now();
    if (ev.snap) {
      if (!(t.snapCurAt && at - t.snapCurAt < 3000)) t.cur = new Map();
      t.snapCurAt = at;
      if (t === this.pending) t.snapCur = true;
      else t.walletAt = at;
    }
    for (const [id, amount] of ev.list) if (CUR_IDS.has(id) && amountOk(amount)) t.cur.set(id, [amount, at]);
    this.changed(t);
  }

  onTickets(ev) {
    if (!Array.isArray(ev.list)) return;
    const t = this.target();
    const at = this.now();
    if (ev.snap) {
      if (!(t.snapTixAt && at - t.snapTixAt < 3000)) t.tix = new Map();
      t.snapTixAt = at;
      if (t === this.pending) t.snapTix = true;
    }
    for (const [id, count, bonus] of ev.list) if (TIX_IDS.has(id) && int(count, 0, 100000) && int(bonus, 0, 100000)) t.tix.set(id, [count, bonus, at]);
    this.changed(t);
  }

  changed(t) {
    if (t === this.pending) return;
    t.seenAt = this.now();
    this.dirty = true;
    this.unsaved = true;
  }

  flushStats() {
    const at = this.now();
    while (this.statQ.length && at - this.statQ[0][2] >= STAT_MS) {
      if (!this.pending && !(this.current && this.chars.get(this.current))) break;
      const [field, v] = this.statQ.shift();
      if (this.pending) { this.pending.stats[field] = v; continue; }
      const c = this.chars.get(this.current);
      if (c[field] === v) continue;
      c[field] = v;
      this.dirty = true;
      this.unsaved = true;
    }
    if (this.statQ.length > 64) this.statQ.splice(0, this.statQ.length - 64);
  }

  remove(key) {
    if (typeof key !== 'string' || !this.chars.has(key)) return false;
    this.chars.delete(key);
    this.removed.add(key);
    while (this.removed.size > MAX_REMOVED) this.removed.delete(this.removed.values().next().value);
    if (this.current === key) this.current = null;
    if (this.last === key) this.last = null;
    this.dirty = true;
    this.unsaved = true;
    return true;
  }

  tick() {
    this.flushStats();
    const p = this.pending;
    if (p && this.now() - p.at > (p.charId ? PENDING_MS : LOOSE_MS)) this.pending = null;
  }

  away() {
    this.pending = null;
    this.statQ = [];
    if (this.guessed) { this.guessed = null; this.dirty = true; }
    if (this.current) { this.last = this.current; this.current = null; this.dirty = true; }
  }

  guess(g) {
    let next = null;
    if (g && !this.current && !(this.pending && this.pending.charId)) {
      const same = [...this.chars.keys()].filter((k) => k.slice(k.indexOf(':') + 1) === g.name);
      const own = keyOf(g.name, g.server);
      const key = own || (same.length === 1 ? same[0] : null);
      if (key && !this.removed.has(key)) {
        const c = this.chars.get(key);
        const i = key.indexOf(':');
        next = {
          key, name: key.slice(i + 1), server: Number(key.slice(0, i)),
          cls: CLASSES.has(g.cls) ? g.cls : c?.cls || 0, level: c?.level || 0,
          gs: int(g.gs, 1, 9999999) ? g.gs : c?.gs || 0, cp: int(g.cp, 1, 99999999) ? g.cp : c?.cp || 0,
          legion: c?.legion || null,
        };
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(this.guessed)) { this.guessed = next; this.dirty = true; }
  }

  state() {
    const list = [...this.chars.entries()].sort((a, b) => (b[0] === this.current) - (a[0] === this.current) || (b[1].seenAt - a[1].seenAt) || (b[1].listedAt - a[1].listedAt) || (a[0] < b[0] ? -1 : 1));
    return {
      v: 1,
      current: this.current,
      guess: !this.current && this.guessed ? { ...this.guessed } : null,
      chars: list.map(([key, c]) => ({
        key,
        name: c.name,
        server: c.server,
        cls: c.cls || 0,
        level: c.level || 0,
        gs: c.gs || 0,
        cp: c.cp || 0,
        legion: c.legion || null,
        current: key === this.current,
        seenAt: c.seenAt || 0,
        listedAt: c.listedAt || 0,
        walletAt: c.walletAt || 0,
        acct: c.acct || null,
        currencies: CURRENCIES.filter(([id]) => c.cur.has(id)).map(([id, k, name]) => ({ id, key: k, name, amount: c.cur.get(id)[0], at: c.cur.get(id)[1] })),
        tickets: TICKETS.filter(([id]) => c.tix.has(id)).map(([id, k, name, max]) => ({ id, key: k, name, count: c.tix.get(id)[0], bonus: c.tix.get(id)[1], max: max || null, at: c.tix.get(id)[2] })),
      })),
    };
  }
}

function viewOf(d, server = () => null) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.chars)) return { v: 1, current: null, guess: null, chars: [] };
  const num = (v, hi) => (Number.isSafeInteger(v) && v >= 0 && v <= hi ? v : 0);
  const time = (v) => (Number.isFinite(v) && v > 0 && v < 4.1e12 ? Math.round(v) : 0);
  const chars = [];
  for (const c of d.chars.slice(0, MAX_CHARS)) {
    const key = keyOf(c?.name, c?.server);
    if (!key || key !== c.key) continue;
    const sv = server(c.server) || null;
    chars.push({
      key,
      name: c.name,
      server: c.server,
      serverName: typeof sv?.name === 'string' ? sv.name.slice(0, 40) : null,
      faction: sv?.faction === 'Elyos' || sv?.faction === 'Asmodian' ? sv.faction : null,
      cls: CLASSES.has(c.cls) ? c.cls : 0,
      level: num(c.level, 99),
      gs: num(c.gs, 9999999),
      cp: num(c.cp, 99999999),
      legion: legionOf(c.legion),
      current: key === d.current,
      seenAt: time(c.seenAt),
      listedAt: time(c.listedAt),
      walletAt: time(c.walletAt),
      acct: acctOk(c.acct) ? c.acct : null,
      currencies: (Array.isArray(c.currencies) ? c.currencies : []).filter((x) => CUR_IDS.has(x?.id) && amountOk(x.amount)).slice(0, CURRENCIES.length)
        .map((x) => { const [id, k, name] = CURRENCIES[CUR_IDS.get(x.id)]; return { id, key: k, name, amount: x.amount, at: time(x.at) }; }),
      tickets: (Array.isArray(c.tickets) ? c.tickets : []).filter((x) => TIX_IDS.has(x?.id) && int(x.count, 0, 100000) && int(x.bonus, 0, 100000)).slice(0, TICKETS.length)
        .map((x) => { const [id, k, name, max] = TICKETS[TIX_IDS.get(x.id)]; return { id, key: k, name, count: x.count, bonus: x.bonus, max: max || null, at: time(x.at) }; }),
    });
  }
  const current = chars.some((c) => c.key === d.current) ? d.current : null;
  const g = d.guess;
  const gk = !current && g && typeof g === 'object' ? keyOf(g.name, g.server) : null;
  const sv = gk && gk === g.key ? server(g.server) || null : null;
  const guess = gk && gk === g.key ? {
    key: gk, name: g.name, server: g.server, serverName: typeof sv?.name === 'string' ? sv.name.slice(0, 40) : null,
    cls: CLASSES.has(g.cls) ? g.cls : 0, level: num(g.level, 99), gs: num(g.gs, 9999999), cp: num(g.cp, 99999999), legion: legionOf(g.legion),
  } : null;
  return { v: 1, current, guess, chars };
}

module.exports = { CharWatch, viewOf };
