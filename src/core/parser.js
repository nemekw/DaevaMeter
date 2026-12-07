'use strict';

const { readVarint, u16, u24, u32, f32, decodeUtf8, sanitizeName, indexOf, hex } = require('./bytes');
const { Reader } = require('./reader');
const { expand } = require('./framing');

const MAX_ID = 9_999_999;
const OP_KEYS = new Array(65536);
const hex2 = (x) => (x < 16 ? '0' : '') + x.toString(16);
const opKey = (a, b) => OP_KEYS[(a << 8) | b] || (OP_KEYS[(a << 8) | b] = hex2(a) + ' ' + hex2(b));
const MOVE_OPS = new Set([0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x28, 0x29, 0x2a, 0x2f]);
const MOVE_POS = new Map([[0x1a, 2], [0x1b, 1], [0x1c, 1], [0x1e, 1], [0x1f, 1], [0x2f, 1]]);
const MAX_COORD = 1e7;
const MAX_DMG = 99_999_999;
const SERVER_MS_MIN = 1.5e12;
const SERVER_MS_MAX = 4.1e12;
const CURRENCY_MIN = 930100001;
const CURRENCY_MAX = 930100999;
const TICKETS = new Set([60000001, 1, 4, 8, 80000001]);

const JOB_CLASSES = [11, 12, 14, 13, 16, 15, 17, 18];
function classOfJob(job) {
  return Number.isInteger(job) && job >= 5 && job <= 36 ? JOB_CLASSES[Math.floor((job - 5) / 4)] : 0;
}
const CLASS_CODES = [0, 0, ...JOB_CLASSES];

function plausibleId(id) {
  return id >= 1 && id <= MAX_ID;
}

function where(x, y) {
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) < MAX_COORD && Math.abs(y) < MAX_COORD && (x !== 0 || y !== 0);
}

function readMaskedName(buf, gatePos, strict = false) {
  if (gatePos >= buf.length || (buf[gatePos] & 0x01) === 0) return null;
  const lv = readVarint(buf, gatePos + 1);
  if (!lv || lv.value < 1 || lv.value > 72) return null;
  const start = gatePos + 1 + lv.len;
  const end = start + lv.value;
  if (end > buf.length) return null;
  let raw = decodeUtf8(buf, start, end);
  if (raw == null || /[\x00-\x1f]/.test(raw)) {
    if (strict) return null;
    raw = decodeGameString(buf, start, end);
  }
  return { raw, end };
}

function readGear(p, from) {
  const entry = (i, slot) => {
    if (i + 21 > p.length || (p[i] !== 0x0e && p[i] !== 0x0f) || p[i + 5] > 40 || p[i + 6] !== slot) return false;
    for (let k = i + 7; k < i + 15; k++) if (p[k] !== 0) return false;
    return true;
  };
  let pos = -1;
  for (let i = from; i + 21 <= p.length; i++) if (entry(i, 1)) { pos = i; break; }
  if (pos < 0) return null;
  const items = [];
  let slot = 1;
  while (slot <= 40) {
    let j = pos;
    let found = 0;
    for (; j < pos + 48 && j + 21 <= p.length; j++) {
      const s = p[j + 6];
      if (s >= slot && s <= 40 && entry(j, s)) { found = s; break; }
    }
    if (!found) break;
    pos = j;
    slot = found;
    const item = u32(p, pos + 1);
    let look = 0;
    for (let k = pos + 19; k <= pos + 21 && k + 1 < p.length; k++) if (p[k] === 0 && p[k + 1] === 3) { look = u32(p, k - 4); break; }
    if (item >= 100_000_000 && item <= 999_999_999) items.push([slot, item, p[pos + 5], look >= 1_000_000 && look <= 999_999_999 ? look : 0]);
    pos += 15;
    slot++;
  }
  return items.length ? items : null;
}

function decodeGameString(buf, start, end) {
  const out = [];
  for (let i = start; i < end; i++) {
    const b = buf[i];
    if (b === 0) break;
    if (b < 32) {
      const n = Math.min(b, out.length);
      for (let j = 0; j < n; j++) out.push(out[j]);
    } else out.push(b);
  }
  try {
    return new TextDecoder('utf-8').decode(Uint8Array.from(out)).replace(/[^\p{L}\p{N}]/gu, '');
  } catch {
    return null;
  }
}

function isPlaceholderName(raw) {
  return typeof raw === 'string' && /^\$[A-Za-z0-9]{4,}$/.test(raw);
}

class Parser {
  constructor(o) {
    this.emit = o.emit;
    this.dotSkills = o.dotSkills || new Set();
    this.wantPos = o.wantPos || null;
    this.track = o.track || null;
    this.now = 0;
    this.opcodes = new Map();
    this.rejects = new Map();
    this.statusSamples = new Map();
    this.partySamples = new Map();
    this.unlistedDots = new Map();
    this.stats = { embeddedNames: 0, embeddedParty: 0, pingEchoes: 0 };
    this.movers = new Map();
  }

  frame(frame) {
    expand(frame, (p) => this.packet(p));
  }

  _reject(why) {
    this.rejects.set(why, (this.rejects.get(why) || 0) + 1);
  }

  packet(p) {
    const v = readVarint(p, 0);
    if (!v) return;
    const o = v.len;
    if (o + 2 > p.length) return;
    const a = p[o];
    const b = p[o + 1];
    const key = opKey(a, b);
    this.opcodes.set(key, (this.opcodes.get(key) || 0) + 1);
    const body = o + 2;
    try {
      if (b === 0x37 && MOVE_OPS.has(a)) {
        const v = readVarint(p, body);
        if (v) {
          const last = this.movers.get(v.value);
          if (!last || this.now - last > 20000) {
            if (this.movers.size > 5000) {
              for (const [id, ts] of this.movers) if (this.now - ts > 600000) this.movers.delete(id);
            }
            this.movers.set(v.value, this.now);
            this.emit({ t: 'mv', ts: this.now, id: v.value });
          }
          const at0 = MOVE_POS.get(a);
          if (at0 !== undefined) {
            const asked = this.wantPos && this.wantPos(v.value);
            const followed = this.track && this.track(v.value);
            if (asked || followed) {
              const at = at0 + ((p[body + v.len] ?? 0) & 1);
              const x = f32(p, body + v.len + at), y = f32(p, body + v.len + at + 4);
              if (asked && Math.abs(x) < MAX_COORD && Math.abs(y) < MAX_COORD) this.emit({ t: 'pos', ts: this.now, id: v.value, x, y });
              if (followed && where(x, y)) this.emit({ t: 'at', ts: this.now, id: v.value, x, y, src: 'move' });
            }
          }
        }
      } else if (b === 0x37 && a === 0x3c) {
        this.dash(p, body);
      } else if (b === 0x38 && a === 0x02) {
        this.cast(p, body);
      } else if (b === 0x38) {
        if (a === 0x04) this.damage(p, body);
        else if (a === 0x05) this.dot(p, body);
        else if (a === 0x2a || a === 0x2b) this.buff(p, body, a === 0x2b);
        else if (a === 0x2c) this.buffEnd(p, body);
        else if (a === 0x47) this.skillCd(p, body);
        else if (a === 0x1b) this.chargeStart(p, body);
        else if (a === 0x1e) this.chargeEnd(p, body);
        else if (a === 0x09) this.windup(p, body);
        else if (a === 0x48) this.aoe(p, body);
        else if (a === 0x0e) this.aoeMove(p, body);
        else if (a === 0x06) this.skillEnd(p, body);
        else if (a === 0x03) this.hitAt(p, body);
      } else if (b === 0x36) {
        if (a === 0x33) this.identity(p, body, true);
        else if (a === 0x45) this.identity(p, body, false);
        else if (a === 0x41) this.spawn(p, body);
        else if (a === 0x42) this.death(p, body);
        else if (a === 0x34) this.object(p, body);
        else if (a === 0x35) this.objectGone(p, body);
        else if (a === 0x23) { if (p[body] === 0x00) this.teleport(p, body); }
        else if (a === 0x20) this.link(p, body, true);
        else if (a === 0x03) this.ping(p);
        else if (a === 0x56) this.selfEp(p, body);
        else if (a === 0x26) this.roster(p, body);
      } else if (a === 0x1d && b === 0x56) {
        this.selfCp(p, body);
      } else if (a === 0x91 && b === 0x56) {
        this.shopList(p, body);
      } else if (a === 0x95 && b === 0x56) {
        this.shopBought(p, body);
      } else if (a === 0x93 && b === 0x56) {
        if (body + 3 === p.length) this.emit({ t: 'shopAsk', ts: this.now, ok: p[body] === 0 && p[body + 1] === 0, cat: p[body + 2] });
      } else if (b === 0x56 && (a === 0x11 || a === 0x1b)) {
        this.inventory(p, body, a === 0x11);
      } else if (b === 0x61 && (a === 0x0b || a === 0x0c)) {
        this.tickets(p, body, a === 0x0b);
      } else if (b === 0x8d) {
        if (a === 0x00) this.remainHp(p, body);
        else if (a === 0x04) { this.ownership(p, body); this.deathNotice(p, body); }
        else if (a === 0x21) this.combatState(p, body);
        else if (a === 0x57) this.abyssRank(p, body);
      } else if (a === 0x73 && b === 0xe2) {
        if (body + 9 === p.length && p[body] === 0) { const v = u32(p, body + 1) + u32(p, body + 5) * 4294967296; if (v >= 0 && v < 1e13) this.emit({ t: 'rankPoints', ts: this.now, points: v }); }
      } else if (b === 0x90) {
        if (a === 0x00) this.petCollection(p, body);
        else if (a === 0x0d) this.petSouls(p, body);
        else if (a === 0x09) this.petGot(p, body);
      } else if (a === 0x05 && b === 0xe0) {
        this.stagger(p, body);
      } else if (a === 0x07 && b === 0xe3) {
        this.siegeTimes(p, body);
      } else if ((a === 0x09 && b === 0x92) || ((a === 0x07 || a === 0x0e) && b === 0x97) || (a === 0x77 && b === 0xe2) || (a === 0x0f && b === 0xe3)) {
        this.sysAlert(p, body, a, b);
      } else if (a === 0x02 && b === 0x97) {
        this.party(p, body);
      } else if (a === 0x1b && b === 0x92) {
        this.hpMp(p, body);
      } else if (a === 0x1c && b === 0x92) {
        this.partyPing(p, body);
      } else if (a === 0x01 && b === 0x40) {
        if (body + 4 <= p.length) { const id = u32(p, body); if (id > 0 && id < 10000000) this.emit({ t: 'map', ts: this.now, id }); }
      } else if (a === 0x01 && b === 0x91) {
        this.mapBosses(p, body);
      } else if (a === 0x0c && b === 0x91) {
        if (body + 6 <= p.length && p[body] === 0 && p[body + 1] === 0) {
          const id = u32(p, body + 2);
          if (id > 0 && id < 10000000) this.emit({ t: 'map', ts: this.now, id, weak: true });
        }
      }
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      this._reject(key + ' truncated');
    }
    this.looseNames(p, body);
    this.embedded(p, body);
  }

  mapBosses(p, body) {
    if (body + 7 > p.length || p[body] !== 0 || p[body + 1] !== 0) return;
    const map = u32(p, body + 2);
    const n = p[body + 6];
    if (!(map > 0 && map < 10000000) || !(n > 0 && n <= 64)) return;
    const now = this.now;
    const sane = (t) => t === 0 || Math.abs(t - now) < 3 * 86400000;
    const u64 = (o) => u32(p, o) + u32(p, o + 4) * 4294967296;
    const failed = new Set();
    const read = (o, left) => {
      if (!left) return p.length - o <= 3 ? [] : null;
      if (o + 10 > p.length || p[o] > 1 || failed.has(o * 128 + left)) return null;
      const up = p[o] === 1;
      const idv = readVarint(p, o + 1);
      if (!idv || !(idv.value > 0)) return null;
      let q = o + 1 + idv.len;
      let x = 0, y = 0;
      if (up) { if (q + 12 > p.length) return null; x = f32(p, q); y = f32(p, q + 4); q += 12; }
      for (const extra of [0, 1]) {
        if (q + extra + 8 > p.length) continue;
        const at = u64(q + extra);
        if (!sane(at)) continue;
        const rest = read(q + extra + 8, left - 1);
        if (rest) return [{ id: idv.value, up, at, ...(up ? { x: Math.round(x), y: Math.round(y) } : {}) }, ...rest];
      }
      failed.add(o * 128 + left);
      return null;
    };
    const list = read(body + 7, n);
    if (list) this.emit({ t: 'mapBosses', ts: now, map, list });
  }

  petCollection(p, body) {
    if (body + 6 > p.length) return;
    const equipped = u32(p, body);
    for (const wide of [false, true]) {
      let at = body + 4;
      const count = () => {
        if (at >= p.length) return -1;
        if (!wide) return p[at++];
        const v = readVarint(p, at);
        if (!v) return -1;
        at += v.len;
        return v.value;
      };
      const owned = count();
      if (owned < 0 || owned > 400 || at + owned * 12 + 1 > p.length) continue;
      const list = new Map();
      let ok = true;
      for (let i = 0; i < owned && ok; i++, at += 12) {
        const id = u32(p, at), level = u32(p, at + 8);
        if (id < 1 || id > 20000 || u32(p, at + 4) !== id || level < 1 || level > 3 || list.has(id)) ok = false;
        else list.set(id, [id, level, 0]);
      }
      if (!ok) continue;
      const n = count();
      if (n < 0 || n > 400 || at + n * 8 > p.length) continue;
      const seen = new Set();
      for (let i = 0; i < n && ok; i++, at += 8) {
        const id = u32(p, at), souls = u32(p, at + 4);
        if (id < 1 || id > 20000 || souls > 100000 || seen.has(id)) ok = false;
        else {
          seen.add(id);
          const r = list.get(id);
          if (r) r[2] = souls; else list.set(id, [id, 0, souls]);
        }
      }
      if (!ok) continue;
      this.emit({ t: 'pets', ts: this.now, equipped, list: [...list.values()] });
      return;
    }
    this._reject('00 90 unreadable');
  }

  petSouls(p, body) {
    const n = p[body];
    if (!(n >= 1 && n <= 64) || body + 1 + n * 8 !== p.length) return;
    const list = [];
    const seen = new Set();
    for (let i = 0, at = body + 1; i < n; i++, at += 8) {
      const id = u32(p, at), k = u32(p, at + 4);
      if (id < 1 || id > 20000 || k < 1 || k > 1000 || seen.has(id)) return;
      seen.add(id);
      list.push([id, k]);
    }
    this.emit({ t: 'petSouls', ts: this.now, list });
  }

  sysAlert(p, body, a, b) {
    const named = (from, n) => {
      const name = Buffer.from(p.subarray(from, from + n)).toString('utf8');
      return /^[^\u0000-\u001f]{1,32}$/.test(name) ? name : null;
    };
    const lvl = (v) => (v >= 1 && v <= 99 ? v : 0);
    const card = (c) => {
      if (c + 21 > p.length) return null;
      const n = p[c + 20];
      if (n < 1 || n > 48 || c + 44 + n !== p.length) return null;
      const name = named(c + 21, n);
      if (!name) return null;
      const gs = u32(p, c + 16), cp = u32(p, c + 27 + n) + u32(p, c + 31 + n) * 4294967296;
      return { name, charId: u32(p, c), server: u16(p, c + 6), cls: classOfJob(u32(p, c + 8)), level: lvl(u32(p, c + 12)), gs: gs < 100000 ? gs : 0, cp: cp > 0 && cp < 10_000_000 ? cp : 0 };
    };
    const say = (kind, who, more = {}) => { if (who) this.emit({ t: 'sysAlert', ts: this.now, kind, ...who, ...more }); };
    if (a === 0x09) { say('invite', card(body + 8)); return; }
    if (a === 0x07) { say('finder', card(body + 4)); return; }
    if (a === 0x0e) {
      if (body + 9 > p.length) return;
      const map = u32(p, body + 4);
      say('finder', card(body + 9), { map: map > 0 && map < 10000000 ? map : 0 });
      return;
    }
    if (a === 0x77) {
      if (body + 12 > p.length) return;
      const n = p[body + 11];
      const e = body + 12 + n;
      if (n < 1 || n > 48 || e + 20 !== p.length || u16(p, body + 7) !== 0) return;
      const name = named(body + 12, n);
      const at = u32(p, e + 12) + u32(p, e + 16) * 4294967296;
      const level = lvl(u32(p, e + 2));
      if (!name || !level || !(at > SERVER_MS_MIN && at < SERVER_MS_MAX)) return;
      say('friend', { name, charId: u32(p, body + 3), server: u16(p, body + 1), cls: CLASS_CODES[p[e + 1]] || 0, level });
      return;
    }
    if (body + 5 !== p.length) return;
    const q = u32(p, body), stage = p[body + 4];
    if (q >= 1 && q <= 1000 && (stage === 2 || stage === 3)) this.emit({ t: 'sysAlert', ts: this.now, kind: 'ready', stage, q });
  }

  siegeTimes(p, body) {
    if (body + 4 > p.length) return;
    const n = p[body + 2];
    if (n < 1 || n > 8 || body + 4 + 23 * n > p.length) return;
    const ms = (o) => { const v = u32(p, o) + u32(p, o + 4) * 4294967296; return v > SERVER_MS_MIN && v < SERVER_MS_MAX ? v : 0; };
    const list = [];
    for (let i = 0; i < n; i++) {
      const o = body + 4 + 23 * i;
      const id = u32(p, o);
      if (id < 1 || id > 100000) return;
      list.push({ id, state: u16(p, o + 4), last: ms(o + 6), next: ms(o + 14) });
    }
    this.emit({ t: 'siegeTimes', ts: this.now, list });
  }

  petGot(p, body) {
    const v = readVarint(p, body);
    if (!v || !plausibleId(v.value) || body + v.len + 21 !== p.length) return;
    const pet = u32(p, body + v.len), level = u32(p, body + v.len + 4);
    if (pet < 1 || pet > 20000 || level < 1 || level > 3) return;
    this.emit({ t: 'petGot', ts: this.now, id: v.value, pet, level });
  }

  shopList(p, body) {
    const r = new Reader(p, body);
    const cat = r.u8();
    const n = r.varint();
    if (n < 0 || n > 32) return this._reject('91 56 count');
    const goods = [];
    for (let i = 0; i < n; i++) {
      const id = r.u32();
      const item = r.u32();
      r.u64();
      r.u8();
      r.u8();
      r.u64();
      r.u64();
      r.bit();
      const bought = r.bit();
      goods.push({ id, item, bought });
    }
    const next = r.u64().value;
    r.u32();
    if (r.remaining !== 0) return this._reject('91 56 length');
    if (new Set(goods.map((g) => g.id)).size !== goods.length) return this._reject('91 56 cards');
    this.emit({ t: 'shop', ts: this.now, cat, goods, next });
  }

  shopBought(p, body) {
    if (p.length - body !== 7 || p[body] !== 0 || p[body + 1] !== 0) return;
    const id = u32(p, body + 3);
    if (id > 0) this.emit({ t: 'shopBought', ts: this.now, cat: p[body + 2], id });
  }

  inventory(p, body, snap) {
    const r = new Reader(p, body);
    if (snap) r.u16();
    const n = r.varint();
    if (n > 4000) return this._reject((snap ? '11' : '1b') + ' 56 count');
    const got = new Map();
    const odd = new Set();
    for (let i = 0; i < n; i++) {
      const op = snap ? 0 : r.u8();
      if (op > 2) return this._reject('1b 56 op');
      const flags = r.u8();
      if (flags & ~1) return this._reject((snap ? '11' : '1b') + ' 56 item');
      r.skip(8);
      const id = r.u32();
      const lo = r.u32(), hi = r.u32();
      const where = r.u8();
      r.skip(4);
      r.bit();
      r.skip(r.varint());
      r.skip(8);
      r.bit();
      if (flags & 1) skipGear(r);
      if (!snap) r.skip(3);
      if (where !== 1 || id < CURRENCY_MIN || id > CURRENCY_MAX) continue;
      if (hi > 0x1fffff) return this._reject('1b 56 amount');
      const amount = op === 2 ? 0 : lo + hi * 0x100000000;
      if (got.has(id) && got.get(id) !== amount) odd.add(id);
      got.set(id, amount);
    }
    if (snap) r.skip(6);
    if (r.remaining !== 0) return this._reject((snap ? '11' : '1b') + ' 56 length');
    for (const id of odd) got.delete(id);
    if (got.size || snap) this.emit({ t: 'wallet', ts: this.now, snap, list: [...got] });
  }

  tickets(p, body, snap) {
    const r = new Reader(p, body);
    const flags = snap ? 0 : r.u8();
    if (flags & ~1) return;
    const n = snap ? r.varint() : 1;
    if (n > 400) return;
    const list = [];
    for (let i = 0; i < n; i++) {
      const m = r.u8();
      if (m & ~0x0f) return this._reject('61 ticket');
      const id = r.u32();
      if (m & 1) r.skip(8);
      if (m & 2) r.skip(8);
      const count = m & 4 ? r.varint() : 0;
      const bonus = m & 8 ? r.varint() : 0;
      if (count > 100000 || bonus > 100000) return this._reject('61 ticket');
      if (TICKETS.has(id)) list.push([id, count, bonus]);
    }
    if (!snap) { r.u8(); if (flags & 1) r.skip(4); }
    if (r.remaining !== 0) return this._reject((snap ? '0b' : '0c') + ' 61 length');
    if (list.length || snap) this.emit({ t: 'tickets', ts: this.now, snap, list });
  }

  roster(p, body) {
    const heads = [];
    for (let i = body; i + 20 < p.length; i++) {
      const n = p[i];
      if (n < 2 || n > 48) continue;
      const e = i + 1 + n;
      if (e + 18 > p.length || p[e + 4] !== 0x02 || (p[e + 5] !== 1 && p[e + 5] !== 2)) continue;
      const job = u32(p, e), level = u32(p, e + 6), gs = u32(p, e + 14);
      if (!(job >= 1 && job <= 60) || !(level >= 1 && level <= 99) || !(gs >= 0 && gs < 10_000_000)) continue;
      const raw = decodeUtf8(p, i + 1, e);
      if (raw == null || /[\x00-\x1f]/.test(raw)) continue;
      heads.push({ at: i, end: e + 18, raw, job, level, gs });
      i = e + 17;
    }
    const list = [];
    for (let k = 0; k < heads.length; k++) {
      const h = heads[k];
      const stop = k + 1 < heads.length ? heads[k + 1].at : p.length;
      let id = null;
      for (let i = h.end; i + 20 <= stop; i++) {
        if (p[i + 4] !== 0 || p[i + 5] !== 0 || u32(p, i + 8) !== 0) continue;
        const charId = u32(p, i), server = u16(p, i + 6), t = u32(p, i + 12) + u32(p, i + 16) * 0x100000000;
        if (charId >= 1 && charId <= 0x7fffffff && server >= 1000 && server <= 2999 && t > SERVER_MS_MIN && t < SERVER_MS_MAX) { id = { charId, server }; break; }
      }
      if (isPlaceholderName(h.raw)) continue;
      const name = sanitizeName(h.raw, true);
      if (!name || !id) continue;
      list.push({ charId: id.charId, server: id.server, name, job: h.job, cls: classOfJob(h.job), level: h.level, gs: h.gs });
    }
    if (list.length) this.emit({ t: 'roster', ts: this.now, list: list.slice(0, 24) });
  }

  damage(p, body) {
    let pos = body;
    let first = true;
    for (let guard = 0; guard < 32; guard++) {
      const rec = this._damageRecord(p, pos);
      if (!rec) { if (first && !this._noDamage) this._reject('dmg invalid'); return; }
      first = false;
      this.emit(rec.ev);
      pos = rec.next;
      if (pos + 8 < p.length && p[pos] === 0x01 && p[pos + 1] === 0x00) pos += 2;
      else return;
    }
  }

  _damageRecord(p, pos) {
    const r = new Reader(p, pos);
    const target = r.varint();
    if (!plausibleId(target)) return null;
    const sw = r.varint();
    if (sw > 255) return null;
    const layout = sw & 0x0f;
    this._noDamage = layout === 0;
    if (layout < 4 || layout > 7) return null;
    r.varint();
    const actor = r.varint();
    if (!plausibleId(actor)) return null;
    let skill = r.u32();
    if (skill >= 3_000_000 && skill <= 3_099_999) skill = skill * 10 + 1;
    if (skill < 1 || skill > 299_999_999) return null;
    const use = r.u8();
    const dtype = r.varint();
    let mods = 0;
    let dir = 0;
    if (layout === 4) {
      r.skip(8);
    } else {
      mods = r.u8();
      r.u8();
      dir = r.u8();
      r.skip(8);
    }
    let scalar = r.varint();
    let dmg = r.varint();
    if (scalar === 0 && r.remaining > 0) {
      const save = r.pos;
      try { scalar = dmg; dmg = r.varint(); } catch { r.pos = save; }
    }
    if (dmg < 0 || dmg > MAX_DMG) return null;

    const hits = [];
    let lifesteal = 0;
    const isMarker = (i) => i + 1 < p.length && p[i + 1] === 0x00 && p[i] >= 1 && p[i] <= 7;
    try {
      if ((sw & 0x30) === 0x30 && r.remaining > 0 && !isMarker(r.pos)) r.varint();
      if (r.remaining > 0 && !isMarker(r.pos)) {
        const save = r.pos;
        let count = r.varint();
        if (count > 25 && r.remaining > 0 && !isMarker(r.pos)) count = r.varint();
        if (count >= 1 && count <= 25) {
          const cap = Math.max(dmg, 500_000);
          let sum = 0;
          let bad = false;
          for (let i = 0; i < count && r.remaining > 0; i++) {
            if (isMarker(r.pos) || (p[r.pos] === 0x04 && p[r.pos + 1] === 0x38)) break;
            const hv = r.varint();
            if (hv < 50 || hv > cap) { bad = true; break; }
            hits.push(hv);
            sum += hv;
          }
          if (bad || sum > dmg) { hits.length = 0; r.pos = save; }
        } else if (count !== 0) {
          r.pos = save;
        }
      }
      if (r.remaining > 1 && p[r.pos] === 0x03 && p[r.pos + 1] === 0x00) {
        r.skip(2);
        const h = r.varint();
        if (h > 0 && h < 10_000_000) lifesteal = h;
      }
    } catch {
    }

    const multi = hits.reduce((s, x) => s + x, 0);
    const ev = {
      t: 'dmg',
      ts: this.now,
      actor,
      target,
      skill,
      dmg,
      dtype,
      crit: dtype === 3,
      back: dir === 1,
      front: dir === 2,
      parry: (mods & 0x02) !== 0,
      perfect: (mods & 0x04) !== 0,
      double: (mods & 0x08) !== 0,
      smite: (mods & 0x20) !== 0,
      shard: (mods & 0x40) !== 0,
      hits: 1 + hits.length,
      multi,
      lifesteal,
      scalar,
      use,
    };
    return { ev, next: r.pos };
  }

  dot(p, body) {
    const r = new Reader(p, body);
    const target = r.varint();
    const effect = r.u8();
    const actor = r.varint();
    r.varint();
    const skill = Math.floor(r.u32() / 100);
    const amount = r.varint();
    if (!plausibleId(target) || !plausibleId(actor)) return;
    if (skill < 1 || skill > 299_999_999 || amount <= 0 || amount > MAX_DMG) return;
    if (effect === 0x02 || effect === 0x0a) {
      if (actor === target) return;
      if (!this.dotSkills.has(skill)) {
        this.unlistedDots.set(skill, (this.unlistedDots.get(skill) || 0) + 1);
        return;
      }
      this.emit({ t: 'dot', ts: this.now, actor, target, skill, dmg: amount });
    } else if (effect === 0x09 || effect === 0x0b) {
      this.emit({ t: 'heal', ts: this.now, actor, target, skill, amount, hot: effect === 0x0b });
    }
  }

  cast(p, body) {
    const v = readVarint(p, body);
    if (!v || !plausibleId(v.value)) return;
    const ev = { t: 'cast', ts: this.now, actor: v.value };
    const at = body + v.len;
    if (at + 5 <= p.length && p[at] === 0x00) {
      let skill = u32(p, at + 1);
      if (skill >= 3_000_000 && skill <= 3_099_999) skill = skill * 10 + 1;
      if (skill >= 1 && skill <= 299_999_999) {
        ev.skill = skill;
        if (at + 6 <= p.length) ev.use = p[at + 5];
        this._aim(p, at + 5, ev);
      }
    }
    this.emit(ev);
  }

  _aim(p, o, ev) {
    if (o + 2 > p.length) return -1;
    const flags = p[o + 1];
    const t = readVarint(p, o + 2);
    if (!t || !plausibleId(t.value)) return -1;
    let q = o + 2 + t.len;
    const ang = f32(p, q);
    if (!Number.isFinite(ang) || Math.abs(ang) > 720) return -1;
    q += 4;
    ev.target = t.value;
    ev.ang = ang;
    if (flags & 0x02) {
      if (q + 12 > p.length) return -1;
      const x = f32(p, q), y = f32(p, q + 4), z = f32(p, q + 8);
      if (where(x, y)) { ev.x = x; ev.y = y; if (Number.isFinite(z) && Math.abs(z) < MAX_COORD) ev.z = z; }
      q += 12;
    }
    return q;
  }

  windup(p, body) {
    const v = readVarint(p, body);
    if (!v || !plausibleId(v.value)) return;
    const at = body + v.len;
    if (at + 5 > p.length) return;
    const skill = u32(p, at + 1);
    if (skill < 1 || skill > 299_999_999) return;
    const ev = { t: 'windup', ts: this.now, actor: v.value, skill };
    const end = this._aim(p, at + 5, ev);
    if (end < 0) return;
    const ms = readVarint(p, end);
    if (!ms || ms.value < 50 || ms.value > 120000) return;
    ev.ms = ms.value;
    this.emit(ev);
  }

  aoe(p, body) {
    const v = readVarint(p, body);
    if (!v || !plausibleId(v.value)) return;
    const o = body + v.len;
    if (o + 27 > p.length) return;
    const skill = u32(p, o);
    if (skill < 1 || skill > 299_999_999) return;
    const x = f32(p, o + 11), y = f32(p, o + 15), ang = f32(p, o + 23);
    if (!where(x, y) || !Number.isFinite(ang) || Math.abs(ang) > 720) return;
    this.emit({ t: 'aoe', ts: this.now, actor: v.value, skill, seq: p[o + 4], idx: u16(p, o + 9), x, y, ang });
  }

  aoeMove(p, body) {
    const v = readVarint(p, body);
    if (!v || !plausibleId(v.value)) return;
    const t = readVarint(p, body + v.len + 1);
    if (!t) return;
    const o = body + v.len + 1 + t.len;
    if (o + 27 > p.length) return;
    const skill = u32(p, o);
    if (skill < 1 || skill > 299_999_999) return;
    const x = f32(p, o + 9), y = f32(p, o + 13);
    if (!where(x, y)) return;
    let x2 = x, y2 = y;
    if (p[o + 27] === 0x01 && o + 40 <= p.length) {
      x2 = f32(p, o + 28); y2 = f32(p, o + 32);
      if (!where(x2, y2) || Math.hypot(x2 - x, y2 - y) > 5000) return;
    }
    this.emit({ t: 'aoeMove', ts: this.now, actor: v.value, target: t.value, skill, seq: p[o + 4], idx: u16(p, o + 25), x, y, x2, y2 });
  }

  skillEnd(p, body) {
    const v = readVarint(p, body);
    if (!v || !plausibleId(v.value) || !this.track || !this.track(v.value)) return;
    const o = body + v.len;
    if (o + 5 > p.length) return;
    const skill = u32(p, o);
    if (skill >= 1 && skill <= 299_999_999) this.emit({ t: 'skillEnd', ts: this.now, actor: v.value, skill, seq: p[o + 4] });
  }

  hitAt(p, body) {
    const a = readVarint(p, body);
    if (!a || !plausibleId(a.value)) return;
    const t = readVarint(p, body + a.len + 1);
    if (!t || !plausibleId(t.value) || !this.track || !this.track(t.value)) return;
    const o = body + a.len + 1 + t.len + 5;
    const n = readVarint(p, o);
    if (!n || o + n.len + 12 > p.length) return;
    const x = f32(p, o + n.len), y = f32(p, o + n.len + 4);
    if (where(x, y)) this.emit({ t: 'at', ts: this.now, id: t.value, x, y, src: 'hit' });
  }

  dash(p, body) {
    const v = readVarint(p, body);
    if (!v || !plausibleId(v.value) || !this.track || !this.track(v.value)) return;
    const o = body + v.len + 1;
    if (o + 12 > p.length) return;
    const x = f32(p, o), y = f32(p, o + 4);
    if (where(x, y)) this.emit({ t: 'at', ts: this.now, id: v.value, x, y, src: 'dash' });
  }

  chargeStart(p, body) {
    if (body + 6 > p.length || p[body] !== 0 || p[body + 1] !== 0) return;
    const skill = u32(p, body + 2);
    if (skill >= 10_000_000 && skill <= 19_999_999) this.emit({ t: 'charge', ts: this.now, skill });
  }

  chargeEnd(p, body) {
    if (body + 15 > p.length || p[body] !== 1) return;
    const skill = u32(p, body + 3);
    if (skill >= 10_000_000 && skill <= 19_999_999 && u32(p, body + 11) === skill) this.emit({ t: 'chargeEnd', ts: this.now, skill });
  }

  buff(p, body, renewed) {
    const r = new Reader(p, body);
    const target = r.varint();
    if (!renewed && r.u8() !== 1) return;
    r.u8();
    const inst = r.varint();
    const effect = r.u32();
    const durLo = r.u32();
    const durHi = r.u32();
    r.skip(8);
    const caster = r.varint();
    if (!plausibleId(target) || !plausibleId(caster) || effect < 10 || effect > 2_999_999_999) return;
    const dur = durHi ? -1 : durLo;
    const ev = { t: 'buff', ts: this.now, target, inst, effect, skill: Math.floor(effect / 10), dur, caster, renewed: !!renewed };
    const rest = r.remaining;
    if (rest >= 5) {
      const lvl = r.u8();
      const src = r.u32();
      if (lvl >= 1 && lvl <= 60) ev.lvl = lvl;
      if (src >= 1 && src <= 299_999_999) ev.src = src;
    }
    if (rest >= 14 && rest <= 24) {
      const cx = f32(p, p.length - 12), cy = f32(p, p.length - 8), cz = f32(p, p.length - 4);
      if (where(cx, cy)) {
        ev.cx = cx; ev.cy = cy;
        if (Number.isFinite(cz) && Math.abs(cz) < MAX_COORD) ev.cz = cz;
      }
    }
    this.emit(ev);
  }

  buffEnd(p, body) {
    const r = new Reader(p, body);
    const target = r.varint();
    if (!plausibleId(target)) return;
    const n = r.u8();
    if (n < 1 || n > 64) return;
    const out = [];
    for (let i = 0; i < n; i++) {
      const form = r.u8();
      const inst = r.varint();
      const why = r.u8();
      const e = { inst, why };
      if (form === 7) {
        e.by = r.varint();
        e.skill = r.u32();
        r.skip(4);
        if (!plausibleId(e.by) || e.skill < 1 || e.skill > 299_999_999) return;
      } else if (form !== 0) return;
      out.push(e);
    }
    if (r.remaining !== 0) return;
    for (const e of out) this.emit({ t: 'buffEnd', ts: this.now, target, ...e });
  }

  skillCd(p, body) {
    const r = new Reader(p, body);
    const n = r.u8();
    if (n > 64) return;
    for (let i = 0; i < n; i++) {
      const skill = r.u32();
      const ms = r.varint();
      if (skill > 0 && skill < 300_000_000) this.emit({ t: 'cd', ts: this.now, skill, ms });
    }
  }

  identity(p, body, isSelf, embedded = false) {
    const idv = readVarint(p, body);
    if (!idv || !plausibleId(idv.value)) return false;
    const gate = body + idv.len + 4;
    const nm = readMaskedName(p, gate, embedded);
    if (!nm) return false;
    if (embedded && isSelf && isPlaceholderName(nm.raw)) return false;
    if (isSelf && isPlaceholderName(nm.raw)) {
      this.emit({ t: 'self', ts: this.now, id: idv.value, name: null });
      return;
    }
    const name = sanitizeName(nm.raw, true);
    if (!name) return false;
    if (embedded && Buffer.byteLength(name) !== nm.end - (gate + 2)) return false;
    if (isSelf) {
      const e = nm.end;
      const server = u16(p, e);
      const job = e + 2 < p.length ? p[e + 2] : -1;
      const lv = u32(p, e + 7);
      const cp = u32(p, e + 11);
      const level = lv >= 1 && lv <= 200 ? lv : 0;
      const charId = embedded || e + 19 > p.length ? 0 : selfCharId(p, e + 19, server);
      this.emit({ t: 'self', ts: this.now, id: idv.value, name, server, job, cls: embedded ? 0 : classOfJob(job), level, cp: level && cp > 0 && cp < 10_000_000 ? cp : 0, ep: level ? selfRecordEp(p, e) : 0, embedded, ...(embedded ? {} : { legion: selfLegion(p, e, server), charId, complete: level > 0 && charId > 0 }) });
    } else {
      const cls = !embedded && nm.end + 4 <= p.length ? classOfJob(u32(p, nm.end)) : 0;
      this.emit({ t: 'player', ts: this.now, id: idv.value, name, cls, embedded });
      const dbid = recordCharId(p, nm.end);
      if (dbid) this.emit({ t: 'link', ts: this.now, sessionId: idv.value, globalId: dbid.charId, serverId: dbid.serverId, record: true });
    }
    if (!embedded) {
      const items = readGear(p, nm.end);
      if (items) this.emit({ t: 'gear', ts: this.now, id: idv.value, items });
    }
    return true;
  }

  embedded(p, body) {
    for (let i = body; i + 8 < p.length; i++) {
      const b = p[i + 1];
      if (b === 0x36) {
        const a = p[i];
        if ((a === 0x45 || a === 0x33) && (i === 0 || p[i - 1] !== 0x00)) {
          if (this.identity(p, i + 2, a === 0x33, true)) this.stats.embeddedNames++;
        } else if (a === 0x20 && i + 12 < p.length && p[i + 2] === 0 && p[i + 3] === 0) {
          try { this.link(p, i + 2); } catch {  }
        }
      } else if (b === 0x97 && p[i] === 0x02 && i + 24 < p.length) {
        let res = null;
        try { res = parsePartyStructured(p, i + 2); } catch { res = null; }
        if (res && res.members.length) { this.emit({ t: 'party', ts: this.now, ...res }); this.stats.embeddedParty++; }
      }
    }
  }

  link(p, body, top = false) {
    const r = new Reader(p, body);
    r.skip(2);
    const sessionId = r.varint();
    r.skip(4);
    const globalId = r.u32();
    let serverId = 0;
    if (r.remaining >= 4) { const hi = r.u32(); if (!(hi & 0xffff)) serverId = (hi >>> 16) & 0xffff; }
    if (!(plausibleId(sessionId) && globalId > 0)) return;
    const ev = { t: 'link', ts: this.now, sessionId, globalId, serverId: serverId > 0 && serverId < 10000 ? serverId : 0 };
    if (top && ev.serverId && r.remaining >= 12 && p[r.pos + 8] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(p[r.pos + 9])) ev.login = true;
    this.emit(ev);
  }

  spawn(p, body) {
    const idv = readVarint(p, body);
    if (!idv) return;
    const rawId = idv.value;
    const id = rawId > 1_000_000 ? ((rawId & 0x3fff) | 0x4000) : rawId;
    if (!plausibleId(id)) return;
    const off = body + idv.len;
    if (off + 4 > p.length) return;
    const kind = p[off];
    const mask = u32(p, off);

    let ownerName = null;
    let cursor = off + 5;
    for (const sub of [4, 2]) {
      const g = off + sub;
      if (g >= p.length || (p[g] & 1) === 0) continue;
      const len = p[g + 1];
      if (!(len >= 1 && len <= 36) || g + 2 + len > p.length) continue;
      const nm = sanitizeName(decodeUtf8(p, g + 2, g + 2 + len), true);
      if (nm && Buffer.byteLength(nm) === len) { ownerName = nm; cursor = g + 2 + len; break; }
    }

    let code = 0;
    let maxHp = 0;
    let curHp = 0;
    let at = null;
    const lim = Math.min(p.length - 2, off + 60);
    for (let i = off + 3; i < lim; i++) {
      if (p[i] === 0x00 && (p[i + 1] & 0xbf) === 0x00 && p[i + 2] === 0x02) {
        code = u24(p, i - 3);
        if (i + 15 <= p.length) {
          const x = f32(p, i + 3), y = f32(p, i + 7), z = f32(p, i + 11);
          if (where(x, y) && Number.isFinite(z) && Math.abs(z) < MAX_COORD) at = { x, y, z };
        }
        const hpEnd = Math.min(p.length - 2, i + 3 + 64);
        for (let j = i + 3; j < hpEnd; j++) {
          if (p[j] !== 0x01) continue;
          const c = readVarint(p, j + 1);
          if (!c || c.value <= 0) continue;
          const m = readVarint(p, j + 1 + c.len);
          if (m && m.value >= c.value) { curHp = c.value; maxHp = m.value; break; }
        }
        break;
      }
    }

    let ownerId = 0;
    if (kind === 0x5f) {
      if (mask & 0x10) ownerId = findParentKey(p, cursor, id);
      if (!ownerId) ownerId = findSummonOwnerLegacy(p, off);
    }
    this.emit({ t: 'spawn', ts: this.now, id, rawId, kind, code, maxHp, curHp, ownerId, ownerName, ...(at ? at : {}) });
  }

  death(p, body) {
    const r = new Reader(p, body);
    const id = r.varint();
    const zero = r.varint();
    const flag = r.varint();
    if (zero !== 0 || !plausibleId(id)) return;
    if (flag === 3) this.emit({ t: 'death', ts: this.now, id });
    else if (flag === 1) this.emit({ t: 'leave', ts: this.now, id });
    else if (flag === 7) this.emit({ t: 'despawn', ts: this.now, id });
  }

  object(p, body) {
    const v = readVarint(p, body);
    if (!v || !plausibleId(v.value)) return;
    const o = body + v.len;
    if (o + 18 > p.length) return;
    const kind = u16(p, o);
    const code = u32(p, o + 2);
    const x = f32(p, o + 6), y = f32(p, o + 10), z = f32(p, o + 14);
    if (kind < 1 || kind > 255 || code < 1_000_000 || code > 9_999_999 || !where(x, y) || !Number.isFinite(z) || Math.abs(z) >= MAX_COORD) return;
    this.emit({ t: 'object', ts: this.now, id: v.value, kind, code, x, y, z });
  }

  objectGone(p, body) {
    const v = readVarint(p, body);
    if (!v || !plausibleId(v.value) || body + v.len + 2 > p.length) return;
    this.emit({ t: 'gone', ts: this.now, id: v.value, why: p[body + v.len] });
  }

  teleport(p, body) {
    const x = body + 18 <= p.length ? f32(p, body + 6) : NaN, y = body + 18 <= p.length ? f32(p, body + 10) : NaN;
    const z = body + 18 <= p.length ? f32(p, body + 14) : NaN;
    const ok = [x, y, z].every((n) => Number.isFinite(n) && Math.abs(n) < 1e7);
    this.emit(ok ? { t: 'zone', ts: this.now, x, y, z } : { t: 'zone', ts: this.now });
  }

  stagger(p, body) {
    const v = readVarint(p, body);
    if (!v || !plausibleId(v.value)) return;
    const o = body + v.len;
    if (p[o] === 0x03 && p[o + 1] === 0x01 && o + 11 <= p.length) {
      const max = u32(p, o + 2);
      const cur = u32(p, o + 6);
      if (max > 0 && max <= 1_000_000 && cur <= max) this.emit({ t: 'stagger', ts: this.now, id: v.value, max, cur, st: p[o + 10] });
    } else if (p[o] === 0x00 && p[o + 1] === 0x03 && o + 3 <= p.length) {
      this.emit({ t: 'staggerBreak', ts: this.now, id: v.value });
    }
  }

  remainHp(p, body) {
    const r = new Reader(p, body);
    const id = r.varint();
    const d1 = r.varint();
    const d2 = r.varint();
    const d3 = r.varint();
    if (!plausibleId(id)) return;
    if (d1 === 1 || d1 === 3) {
      let value = null;
      if (r.pos + 4 <= p.length) value = r.u32();
      this.emit({ t: 'selfhint', ts: this.now, id, res: d3, value });
      return;
    }
    const lo = r.u32();
    const hi = r.u32();
    if (hi > 0x0f) return;
    const hp = lo + hi * 0x100000000;
    if (d1 === 2 && d2 === 1 && d3 === 0) this.emit({ t: 'hp', ts: this.now, id, hp });
  }

  hpMp(p, body) {
    const r = new Reader(p, body);
    const id = r.varint();
    const cur = r.varint();
    const max = r.varint();
    if (id >= 100 && id <= MAX_ID && max > 0 && cur <= max) this.emit({ t: 'partyHp', ts: this.now, id, max, cur });
  }

  ownership(p, body) {
    const r = new Reader(p, body);
    const summon = r.varint();
    if (summon < 100) return;
    r.skip(4);
    const owner = r.varint();
    if (owner < 100 || owner === summon || !plausibleId(owner)) return;
    let ownerName = null;
    try {
      r.varint();
      const len = r.u8();
      if (len >= 1 && len <= 36 && r.remaining >= len) {
        ownerName = sanitizeName(decodeUtf8(p, r.pos, r.pos + len), true);
      }
    } catch {  }
    this.emit({ t: 'owner', ts: this.now, summon, owner, ownerName });
  }

  deathNotice(p, body) {
    const r = new Reader(p, body);
    const victim = r.varint();
    const skill = r.u32();
    const killer = r.varint();
    const server = r.u16();
    const name = r.str8();
    r.str8();
    r.u16();
    r.varint();
    r.u32();
    r.u8();
    const kind = r.u8();
    if (r.pos !== p.length || !plausibleId(victim)) return;
    this.emit({ t: 'kill', ts: this.now, victim, skill, killer, server, name: name ? sanitizeName(name, true) : null, pvp: kind === 1, kind });
  }

  abyssRank(p, body) {
    const r = new Reader(p, body);
    if (r.u16() !== 0 || r.u8() !== 1) return;
    const board = r.u8();
    if (board !== 0 && board !== 8) return;
    const pos = r.u32();
    const charId = r.u32();
    r.u16();
    const server = r.u16();
    const name = sanitizeName(r.str8(), true);
    r.str8();
    r.skip(11);
    const points = r.u64().value;
    let j = null;
    try { j = JSON.parse(r.str8()); } catch { return; }
    const change = r.u32() | 0;
    r.u32();
    r.u32();
    const grade = r.u32();
    const total = r.u32();
    const next = r.u64().value;
    if (r.pos !== p.length || !name) return;
    const n = (k) => (Number.isSafeInteger(j?.[k]) && j[k] >= 0 ? j[k] : null);
    const kills = n('kill_count'), deaths = n('death_count'), assists = n('assist_count');
    if (kills == null || deaths == null || assists == null || !(next > SERVER_MS_MIN && next < SERVER_MS_MAX)) return;
    this.emit({ t: 'abyssRank', ts: this.now, board, pos, charId, server, name, points, kills, deaths, assists, change, grade, total, next });
  }

  ping(p) {
    if (p.length !== 21) return;
    const lo = u32(p, 5);
    const hi = u32(p, 9);
    const echo = lo + hi * 0x100000000;
    if (Number.isSafeInteger(echo) && echo > 0) {
      this.stats.pingEchoes++;
      this.emit({ t: 'pingEcho', ts: this.now, echo });
    }
    const server = u32(p, 13) + u32(p, 17) * 0x100000000;
    if (server > SERVER_MS_MIN && server < SERVER_MS_MAX) this.emit({ t: 'clock', ts: this.now, server });
  }

  combatState(p, body) {
    const r = new Reader(p, body);
    const id = r.varint();
    if (!plausibleId(id) || r.remaining < 2) return;
    const timed = r.u8();
    const on = r.u8();
    if (timed > 1 || on > 1) return;
    let until = null;
    if (timed === 1) {
      if (r.remaining < 8) return;
      const t = r.u64().value;
      if (!(t > SERVER_MS_MIN && t < SERVER_MS_MAX)) return;
      until = t;
    }
    if (r.remaining !== 0) return;
    this.emit({ t: 'combat', ts: this.now, id, on: on === 1, until });
  }

  selfCp(p, body) {
    if (p.length - body !== 8) return;
    const cp = u32(p, body);
    if (cp > 0 && cp < 10_000_000) this.emit({ t: 'selfCp', ts: this.now, cp });
  }

  selfEp(p, body) {
    if (p.length - body !== 16 || u32(p, body + 4) !== 0 || u32(p, body + 12) !== 0) return;
    const ep = cpOfPair(u32(p, body), u32(p, body + 8));
    if (ep > 0 && ep < 100_000_000) this.emit({ t: 'selfEp', ts: this.now, ep });
  }

  partyPing(p, body) {
    const r = new Reader(p, body);
    const dbid = r.u64();
    const serverId = serverOf(dbid.hi);
    if (!dbid.lo) return this._statusReject(p, body, 'id');
    const map = u32(p, body + 12);
    const cls = classOfJob(u32(p, body + 8));
    r.skip(16);
    const x = f32(p, r.pos), y = f32(p, r.pos + 4), z = f32(p, r.pos + 8);
    r.skip(12);
    const level = r.u32();
    if (level < 1 || level > 200) return this._statusReject(p, body, 'level');
    r.skip(4);
    const cp = r.u32();
    const legion = r.str8();
    if (Buffer.byteLength(legion) > 72) return this._statusReject(p, body, 'legion');
    r.skip(5);
    const ep = r.u64().value;
    const pingLevel = r.u8();
    if (r.remaining !== 0) return this._statusReject(p, body, 'length');
    const where = Math.abs(x) < MAX_COORD && Math.abs(y) < MAX_COORD && (x !== 0 || y !== 0);
    this.emit({ t: 'partyPing', ts: this.now, charId: dbid.lo, serverId, level: pingLevel, lvl: level, cls,
      cp: cp > 0 && cp < 10_000_000 ? cp : 0, ep: ep > 0 && ep < 100_000_000 ? ep : 0,
      x: where ? x : null, y: where ? y : null, z: where && Math.abs(z) < MAX_COORD ? z : null,
      map: map > 0 && map < 10_000_000 ? map : 0 });
  }

  _statusReject(p, body, why) {
    this._reject(`member status ${why}`);
    if (this.statusSamples.size < 4 && !this.statusSamples.has(p.length)) this.statusSamples.set(p.length, hex(p, body, Math.min(p.length, body + 160)));
  }

  party(p, body) {
    let res = null;
    try { res = parsePartyStructured(p, body); } catch { res = null; }
    if (!res || (!res.members.length && !res.empty)) {
      try { res = parsePartyAnchored(p, body); } catch { res = null; }
    }
    if (res && (res.members.length || res.empty)) { this.emit({ t: 'party', ts: this.now, ...res }); return; }
    this._reject('party list unreadable');
    this.emit({ t: 'partyUnread', ts: this.now });
    if (this.partySamples.size < 4 && !this.partySamples.has(p.length)) this.partySamples.set(p.length, hex(p, body, Math.min(p.length, body + 240)));
  }

  looseNames(p, from) {
    for (let i = from + 1; i + 3 < p.length; i++) {
      if ((p[i] !== 0xe2 && p[i] !== 0xe0) || p[i + 1] !== 0x07) continue;
      const len = p[i + 2];
      if (len < 2 || len > 36 || i + 3 + len > p.length) continue;
      const name = sanitizeName(decodeUtf8(p, i + 3, i + 3 + len), true);
      if (!name) continue;
      for (let vl = 1; vl <= 3; vl++) {
        if (i - vl < from) break;
        const v = readVarint(p, i - vl);
        if (v && v.len === vl && v.value >= 100 && v.value <= MAX_ID) {
          this.emit({ t: 'name', ts: this.now, id: v.value, name });
          break;
        }
      }
      i += 2 + len;
    }
  }
}

const RECORD_ID_TAIL = new Set([0x04, 0x05]);
function recordCharId(p, from) {
  let found = null;
  for (let i = from; i + 11 <= p.length; i++) {
    if (!RECORD_ID_TAIL.has(p[i + 8]) || p[i + 9] !== 0xcd || p[i + 10] !== 0x00 || p[i + 4] !== 0 || p[i + 5] !== 0) continue;
    const charId = u32(p, i);
    const serverId = u16(p, i + 6);
    if (charId <= 0 || serverId <= 0 || serverId >= 10000) continue;
    if (found) return null;
    found = { charId, serverId };
  }
  return found;
}

function skipGear(r) {
  r.u8(); r.skip(8); r.u8(); r.skip(8); r.bit(); r.u8();
  r.skip(r.varint() * 7);
  r.skip(8); r.u8();
  for (const size of [4, 6, 6, 6, 5, 5, 6, 5]) r.skip(r.varint() * size);
  r.u8();
}

function selfCharId(p, from, server) {
  let found = 0;
  for (let i = from; i + 8 <= p.length; i++) {
    if (p[i + 4] !== 0 || p[i + 5] !== 0 || u16(p, i + 6) !== server) continue;
    const id = u32(p, i);
    if (id < 1000 || id > 0x7fffffff) continue;
    if (found && found !== id) return 0;
    found = id;
  }
  return found;
}

function selfLegion(p, from, server) {
  let found = null;
  for (let i = from; i + 13 <= p.length; i++) {
    if (u32(p, i + 4) !== 0 || u16(p, i + 8) !== server) continue;
    const id = u32(p, i);
    const n = p[i + 10];
    if (!(id >= 1 && id <= MAX_ID) || n < 2 || n > 48 || i + 11 + n > p.length) continue;
    const raw = decodeUtf8(p, i + 11, i + 11 + n);
    if (raw == null || /[\x00-\x1f]/.test(raw)) continue;
    const name = sanitizeName(raw, true);
    if (!name || Buffer.byteLength(name) !== n) continue;
    if (found) return null;
    found = name;
  }
  return found;
}

function selfRecordEp(p, from) {
  for (let o = p.length - 18; o >= Math.max(from, p.length - 200); o--) {
    if (p[o + 16] !== 0x05 || p[o + 17] !== 0x01 || u32(p, o + 4) !== 0 || u32(p, o + 12) !== 0) continue;
    const first = u32(p, o), second = u32(p, o + 8);
    if (second >= 1000 && second < 100_000_000 && first >= 1000 && first * 2 >= second && first <= second * 2) return first;
  }
  return 0;
}

function cpOfPair(first, second) {
  return first >= 1000 && first < 100_000_000 && second > 0 && first * 2 >= second && first <= second * 2 ? first : second;
}

function findParentKey(p, from, selfId) {
  for (let i = Math.max(1, from); i + 13 <= p.length; i++) {
    if (p[i - 1] !== 0x06) continue;
    const parent = u32(p, i);
    if (parent <= 0 || parent > MAX_ID || parent === selfId) continue;
    if (u16(p, i + 8) !== 0) continue;
    const server = u16(p, i + 10);
    if (server <= 0 || server > 9999) continue;
    const len = p[i + 12];
    if (len > 40 || i + 13 + len > p.length) continue;
    if (len > 0 && decodeUtf8(p, i + 13, i + 13 + len) == null) continue;
    return parent;
  }
  return 0;
}

function findSummonOwnerLegacy(p, from) {
  const b = indexOf(p, [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], from);
  if (b < 0) return 0;
  const s = b + 8;
  let h = indexOf(p, [0x07, 0x02, 0x06], s);
  if (h < 0) h = indexOf(p, [0x07, 0x02, 0x01], s);
  if (h < 0) return 0;
  const owner = u16(p, h + 3);
  return owner > 1 ? owner : 0;
}

function serverOf(hi) {
  const s = ((hi >>> 16) & 0xffff) || (hi & 0xffff);
  return s > 0 && s < 10000 ? s : 0;
}

function parsePartyStructured(p, body) {
  const r = new Reader(p, body);
  r.u32();
  r.str8();
  const size = r.u8();
  const dungeonId = r.u32();
  r.u8(); r.u8();
  r.u64();
  r.bit();
  r.u8(); r.u8();
  const count = r.varint();
  if (count < 0 || count > 12 || size < 1 || size > 12) return null;
  if (count === 0) return { members: [], dungeonId, size, complete: true, empty: true };
  const members = [];
  for (let i = 0; i < count; i++) {
    const mask = r.u8();
    const slot = r.u8();
    const dbid = r.u64();
    const name = r.str8();
    const job = r.u32();
    const level = r.u32();
    if (mask & 0x01) r.u32();
    const gear = r.u32();
    if (mask & 0x02) r.bit();
    r.bit();
    if (mask & 0x04) r.u16();
    if (mask & 0x08) r.u16();
    r.u8();
    const cp = r.u64().value;
    const tickets = r.varint();
    if (tickets > 64) return null;
    for (let j = 0; j < tickets; j++) { r.u8(); r.u32(); }
    if (mask & 0x10) r.u64();
    r.u8();
    const pingLevel = r.u8();
    if (mask === 0 || !name) continue;
    const clean = sanitizeName(name, true);
    if (!clean || level < 1 || level > 200) return null;
    members.push({ name: clean, slot, charId: dbid.lo, serverId: serverOf(dbid.hi), level, gear, cp: cp > 1e9 ? 0 : cp, pingLevel, cls: classOfJob(job) });
  }
  return { members, dungeonId, size, complete: true };
}

function parsePartyAnchored(p, body) {
  let o = body + 4;
  const nl = p[o++];
  if (!(nl >= 1 && nl <= 40)) return null;
  o += nl;
  const size = p[o++];
  if (!(size >= 1 && size <= 12)) return null;
  const dungeonId = u32(p, o);
  o += 4 + 2 + 8 + 3;
  const cv = readVarint(p, o);
  if (!cv || cv.value < 1 || cv.value > 12) return null;
  o += cv.len;
  const members = [];
  for (let k = 0; k < cv.value; k++) {
    if (o + 20 > p.length) break;
    const slot = p[o + 1];
    o += 2;
    const lo = u32(p, o);
    const hi = u32(p, o + 4);
    o += 8;
    const serverId = serverOf(hi);
    const len = p[o++];
    if (len === 0 || len > 40 || o + len > p.length) break;
    const name = sanitizeName(decodeUtf8(p, o, o + len), true);
    if (!name) break;
    const job = u32(p, o + len);
    o += len + 4;
    const level = u32(p, o);
    const gear = u32(p, o + 4);
    o += 8;
    if (!(level >= 1 && level <= 200)) break;
    members.push({ name, slot, charId: lo, serverId, level, gear, cp: 0, cls: classOfJob(job) });
    let next = -1;
    for (let i = o; i < Math.min(o + 48, p.length - 12); i++) {
      if (p[i + 1] !== ((slot + 1) & 0xff)) continue;
      const sid = u16(p, i + 8);
      if (sid === 0 || sid > 9999) continue;
      const l2 = p[i + 10];
      if (l2 === 0 || l2 > 40 || i + 11 + l2 > p.length) continue;
      if (decodeUtf8(p, i + 11, i + 11 + l2) == null) continue;
      next = i;
      break;
    }
    if (next < 0) break;
    o = next;
  }
  return { members, dungeonId, size, complete: members.length === cv.value };
}

module.exports = { Parser };
