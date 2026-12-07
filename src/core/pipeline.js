'use strict';

const { TcpStream, FIN, RST, seqDiff } = require('./tcp');
const { FrameDecoder, HEARTBEAT } = require('./framing');
const { Parser } = require('./parser');
const { indexOf, u32 } = require('./bytes');
const { AccuracyCheck } = require('./accuracy');
const { HeartbeatPing } = require('./ping');

const LOCK_HEARTBEATS = 5;
const LOCK_GRACE_MS = 1500;
const SWITCH_SILENCE_MS = 12000;
const STALE_MS = 90000;
const MAX_HELD_EVENTS = 50000;
const MAX_GARBAGE = 0.5;
const MAX_GARBAGE_TO_SWITCH = 0.25;
const KEEP_ALIVES_KEPT = 4000;
const ANCHOR_RUN = 6;
const ANCHORS_KEPT = 400;
const BEHIND = -2;
const SYN_AGAIN_MS = 5000;
const CLOSE_WAIT_MS = 1000;
const BIND_MS = 30000;
const BIND_AHEAD = 1 << 20;
const PLACE = Symbol('place');
const placeOf = { get: (ev) => ev[PLACE], set: (ev, p) => { ev[PLACE] = p; } };
const placeCmp = (a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]);
const placed = (ev) => { const p = ev[PLACE]; return p && p[0] != null ? p : null; };
function mergeByPlace(a, b) {
  const out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    const pa = i < a.length ? placed(a[i]) : null, pb = j < b.length ? placed(b[j]) : null;
    if (j >= b.length || (i < a.length && !pa)) { out.push(a[i++]); continue; }
    if (i >= a.length || !pb) { out.push(b[j++]); continue; }
    const d = placeCmp(pa, pb);
    if (d < 0) out.push(a[i++]);
    else if (d > 0) out.push(b[j++]);
    else {
      while (i < a.length && placed(a[i]) && placeCmp(placed(a[i]), pa) === 0) out.push(a[i++]);
      while (j < b.length && placed(b[j]) && placeCmp(placed(b[j]), pa) === 0) j++;
    }
  }
  return out;
}
function inStream(numbers, run) {
  const n = numbers.get(run[0]);
  if (n === undefined) return false;
  for (let k = 1; k < run.length; k++) if (run[k] == null || numbers.get(run[k]) !== n - k) return false;
  return true;
}
const OPCODE_FAMILIES = new Set(['36', '37', '38', '8d', '90', '92', '95', '97', '56', '8a']);
const KNOWN_OPCODES = ['04 38', '05 38', '33 36', '45 36', '41 36', '42 36', '00 8d', '02 97', '20 36', '23 36', '2a 38', '2b 38', '47 38', '03 36', '1b 92'];

class Candidate {
  constructor(key, seg, pipeline) {
    this.key = key;
    this.loop = !!seg.loop;
    this.dev = seg.dev;
    this.desc = `${seg.srcIp}:${seg.sport} -> ${seg.dstIp}:${seg.dport}`;
    this.serverPort = seg.sport;
    this.serverIp = seg.srcIp;
    this.clientPort = seg.dport;
    this.clientIp = seg.dstIp;
    this.heartbeats = 0;
    this.frames = 0;
    this.firstHb = 0;
    this.lastFrame = 0;
    this.lastSeen = seg.ts;
    this.born = seg.ts;
    this.held = [];
    this.closed = false;
    this.closedAt = 0;
    this.endAt = null;
    this.pipeline = pipeline;
    this.now = seg.ts;
    this.keepAlive = null;
    this.keepAliveAt = null;
    this.keepAliveNo = 0;
    this.sinceKeepAlive = 0;
    this.keepAliveRun = new Array(ANCHOR_RUN).fill(null);
    this.keepAlives = new Map();
    this.runs = [];
    this.parser = new Parser({
      emit: (ev) => this._event(ev),
      dotSkills: pipeline.gd.dotSkills,
      wantPos: (id) => pipeline.locked === this && pipeline.world.wantsPosition(id),
      track: (id) => pipeline.locked === this && !!pipeline.replay && pipeline.replay.tracks(id),
    });
    this.decoder = new FrameDecoder((f) => this._frame(f));
    this.stream = new TcpStream(
      (buf, ts) => { this.now = ts; this.parser.now = ts; this.decoder.push(buf); },
      () => this.decoder.gap(),
    );
  }

  _frame(f) {
    this.frames++;
    this.lastFrame = this.now;
    if (f.length === 11 && f[0] === 0x0e && f[1] === 0x00 && f[2] === 0x36) {
      this.heartbeats++;
      if (!this.firstHb) this.firstHb = this.now;
      this.keepAlive = `${u32(f, 7)}:${u32(f, 3)}`;
      this.keepAliveAt = u32(f, 7) * 4294967296 + u32(f, 3);
      this.keepAliveRun = [this.keepAlive, ...this.keepAliveRun.slice(0, ANCHOR_RUN - 1)];
      this.keepAliveNo++;
      this.sinceKeepAlive = 0;
      this.keepAlives.set(this.keepAlive, this.keepAliveNo);
      if (this.keepAlives.size > KEEP_ALIVES_KEPT) this.keepAlives.delete(this.keepAlives.keys().next().value);
      if (this.keepAliveRun[ANCHOR_RUN - 1] != null) {
        this.runs.push(this.keepAliveRun);
        if (this.runs.length > ANCHORS_KEPT) this.runs.shift();
      }
    } else this.sinceKeepAlive++;
    const p = this.pipeline;
    if (p.locked === this) {
      if (p.spareSent.size && p.spareSent.has(`${this.keepAliveAt}:${this.sinceKeepAlive}`)) return;
      if (p.spare.length) p._spareUpTo([this.keepAliveAt, this.sinceKeepAlive]);
    }
    this.parser.frame(f);
  }

  _event(ev) {
    placeOf.set(ev, [this.keepAliveAt, this.sinceKeepAlive]);
    if (this.pipeline.locked === this) {
      this.pipeline._dispatch(ev);
    } else {
      this.held.push(ev);
      if (this.held.length > MAX_HELD_EVENTS) this.held.splice(0, this.held.length - MAX_HELD_EVENTS / 2);
    }
  }
}

class Pipeline {
  constructor({ gd, world, engine, replay, onLock, log, clockOffset, tap }) {
    this.gd = gd;
    this.replay = replay || null;
    this.tap = tap || null;
    this.clockOffset = clockOffset || null;
    this.world = world;
    this.engine = engine;
    this.onLock = onLock || (() => {});
    this.log = log || (() => {});
    this.cands = new Map();
    this.ignored = new Map();
    this.tails = new Map();
    this.excludePorts = new Set();
    this.locked = null;
    this.hadLock = false;
    this.accuracy = new AccuracyCheck(world);
    this.segments = 0;
    this.eventCount = 0;
    this.lastEventAt = 0;
    this.now = 0;
    this.heartbeatPing = new HeartbeatPing();
    this.lastPlace = null;
    this.followedRuns = [];
    this.spare = [];
    this.spareSent = new Set();
    this.synAcks = new Map();
  }

  reset() {
    this.cands.clear();
    this.ignored.clear();
    this.tails.clear();
    this.locked = null;
    this.hadLock = false;
    this.lastEventAt = 0;
    this.lastPlace = null;
    this.followedRuns = [];
    this.spare = [];
    this.spareSent.clear();
    this.synAcks.clear();
    this.now = 0;
    this.accuracy.reset();
    this._resetPing();
  }

  _resetPing() {
    this.heartbeatPing.reset();
    this.pingNoted = false;
    this.pingCheckAt = 0;
    this.world.ping = 0;
    this.world.pingMedian = 0;
    this.world.pingAt = 0;
    for (const member of this.world.party.members) member.pingLevelAt = 0;
  }

  static key(seg) {
    return `${seg.dev}|${seg.srcIp}:${seg.sport}>${seg.dstIp}:${seg.dport}`;
  }

  segment(seg) {
    this.segments++;
    if (this.excludePorts.size && (this.excludePorts.has(seg.sport) || this.excludePorts.has(seg.dport)) && isLoopbackIp(seg.srcIp)) return;
    if (seg.ts > this.now) this.now = seg.ts;
    const key = Pipeline.key(seg);
    const locked = this.locked;
    if (locked && seg.dev === locked.dev) {
      const reverse = seg.srcIp === locked.clientIp && seg.dstIp === locked.serverIp && seg.sport === locked.clientPort && seg.dport === locked.serverPort;
      if ((reverse || key === locked.key) && (seg.flags & (0x02 | FIN | RST))) this._resetPing();
      if (reverse && (seg.flags & (FIN | RST))) { locked.closed = true; if (!locked.closedAt) locked.closedAt = seg.ts; this.synAcks.delete(locked.key); }
      if (reverse && !locked.closed && seg.payload.length === 12 && !(seg.flags & (0x02 | FIN | RST))) this.heartbeatPing.sent(seg.ts, seg.seq);
    }
    let c = this.cands.get(key);
    if (seg.flags & 0x02) {
      const ack = !!(seg.flags & 0x10);
      const fwd = ack ? key : `${seg.dev}|${seg.dstIp}:${seg.dport}>${seg.srcIp}:${seg.sport}`;
      const old = ack ? c : this.cands.get(fwd);
      let again = false;
      if (ack) {
        const seen = this.synAcks.get(key);
        if (this.synAcks.size > 4096) this.synAcks.clear();
        this.synAcks.set(key, { seq: seg.seq >>> 0, ts: seg.ts, end: (seg.seq + 1) >>> 0 });
        if (old && !old.closed) {
          if (seen !== undefined) again = seen.seq === seg.seq >>> 0;
          else if (old.stream.next != null && seg.ts - old.born < SYN_AGAIN_MS) { const ahead = seqDiff(old.stream.next, (seg.seq + 1) >>> 0); again = ahead >= 0 && ahead <= 1 << 20; }
        }
      }
      if (again) return;
      this.ignored.delete(fwd);
      if (!ack) this.synAcks.delete(fwd);
      if (old) { old.closed = true; this.cands.delete(old.key); if (old === c) c = null; }
    }
    if (!c) {
      if (!seg.payload.length) return;
      const hs = this.synAcks.get(key);
      const bound = hs && seg.ts - hs.ts < BIND_MS ? hs : null;
      let off = 0;
      if (bound) {
        off = seqDiff(seg.seq >>> 0, bound.end);
        if (off < 0 || off >= BIND_AHEAD) return;
        if (off === 0) bound.end = (bound.end + seg.payload.length) >>> 0;
      }
      const ig = this.ignored.get(key);
      if (ig !== undefined && seg.ts - ig < 60000) return;
      if (looksLikeOtherProtocol(seg.payload)) { this.ignored.set(key, seg.ts); return; }
      const prev = this.tails.get(key);
      const tail = prev && prev.end === seg.seq >>> 0 ? prev : null;
      if (indexOf(seg.payload, HEARTBEAT) < 0) {
        const pl = seg.payload;
        let hit = false;
        if (tail) {
          const joined = new Uint8Array(tail.bytes.length + Math.min(2, pl.length));
          joined.set(tail.bytes);
          joined.set(pl.subarray(0, Math.min(2, pl.length)), tail.bytes.length);
          hit = indexOf(joined, HEARTBEAT) >= 0;
        }
        if (this.tails.size > 4096) this.tails.clear();
        const last = tail && pl.length < 2 ? Uint8Array.from([...tail.bytes, ...pl]).slice(-2) : pl.slice(Math.max(0, pl.length - 2));
        this.tails.set(key, { bytes: last, end: (seg.seq + pl.length) >>> 0 });
        if (!hit) return;
      }
      this.tails.delete(key);
      c = new Candidate(key, seg, this);
      if (bound && off !== 0) c.stream.next = bound.end;
      this.cands.set(key, c);
      this.log('info', `candidate connection ${c.desc}${c.loop ? ' (loopback)' : ''}`);
      if (tail) c.stream.segment((seg.seq - tail.bytes.length) >>> 0, 0, tail.bytes, seg.ts);
    }
    c.lastSeen = seg.ts;
    c.stream.segment(seg.seq, seg.flags, seg.payload, seg.ts);
    if (seg.flags & (FIN | RST)) {
      c.closed = true;
      if (!c.closedAt) c.closedAt = seg.ts;
      if (c.endAt == null) c.endAt = (seg.seq + (seg.flags & FIN ? seg.payload.length : 0)) >>> 0;
      this.synAcks.delete(key);
    }
    if (this.locked !== c) this._maybeLock(c, seg.ts);
  }

  _quality(c, { garbage = true } = {}) {
    const frames = c.frames;
    if (c.heartbeats < LOCK_HEARTBEATS || frames < 12) return 0;
    if (!c.decoder.confirmed) return 0;
    let known = 0;
    for (const k of KNOWN_OPCODES) if (c.parser.opcodes.get(k)) known++;
    if (known < 2 && c.parser.stats.pingEchoes < 2) return 0;
    let total = 0;
    let family = 0;
    for (const [k, n] of c.parser.opcodes) {
      total += n;
      if (OPCODE_FAMILIES.has(k.slice(3))) family += n;
    }
    if (family / Math.max(1, total) < 0.5) return 0;
    const resyncRate = Math.max(0, c.decoder.stats.resyncs - c.stream.stats.gaps) / Math.max(1, frames);
    if (resyncRate > 0.02) return 0;
    const { garbageBytes, lead } = c.decoder.stats;
    if (garbage && garbageBytes - lead > MAX_GARBAGE * Math.max(1, c.stream.stats.bytes - lead)) return 0;
    return 1 + known - resyncRate * 10;
  }

  _clean(c) {
    return c.decoder.stats.garbageBytes <= MAX_GARBAGE_TO_SWITCH * c.stream.stats.bytes;
  }

  _maybeLock(c, now) {
    if (this._quality(c) <= 0) return;
    if (now - c.lastFrame > SWITCH_SILENCE_MS) return;
    const cur = this.locked;
    if (cur) {
      const mute = now - (cur.lastFrame || cur.lastSeen) > SWITCH_SILENCE_MS;
      const curBad = cur.closed || mute || this._quality(cur) <= 0;
      const better = cur.loop && !c.loop && this._clean(c);
      if (!curBad && !better) return;
      const from = this._aligned(c);
      if (from === BEHIND || (!curBad && from < 0)) return;
      if (mute && !cur.closed) this.log('info', `nothing readable from ${cur.desc} for ${Math.round((now - (cur.lastFrame || cur.lastSeen)) / 1000)} s`);
    } else {
      if (this.hadLock && this._aligned(c) === BEHIND) return;
      if (c.loop && now - c.firstHb < LOCK_GRACE_MS * 2) return;
    }
    this._lock(c);
  }

  _lock(c) {
    const prev = this.locked;
    const switching = this.hadLock && prev !== c;
    let from = switching ? this._aligned(c) : -1;
    if (from === BEHIND) return;
    if (switching && from < 0) {
      if (prev) prev.stream.flushAll();
      from = this._aligned(c);
      if (from === BEHIND) return;
      if (from < 0) this._spareRest();
    }
    if (switching && prev && from >= 0) {
      this.locked = null;
      prev.stream.flushAll();
      const late = prev.held.filter((ev) => { const p = placed(ev); return !p || !this.lastPlace || this.lastPlace[0] == null || placeCmp(p, this.lastPlace) > 0; });
      prev.held = [];
      this.spare = mergeByPlace(this.spare, late);
    }
    this._resetPing();
    this.locked = c;
    this.spareSent.clear();
    this.log('info', `locked on game connection ${c.desc}${c.loop ? ' (loopback)' : ''}`);
    let held = c.held;
    c.held = [];
    if (this.hadLock && prev !== c) {
      if (prev && this.cands.get(prev.key) === prev) this.cands.delete(prev.key);
      if (from >= 0) {
        this.log('info', `the same game data as before: ${held.length - from} new events`);
        held = held.slice(from);
      } else {
        this.lastPlace = null;
        this._dispatch({ t: 'newconn', ts: c.now });
      }
    }
    this.hadLock = true;
    this.followedRuns = c.runs;
    for (const ev of held) {
      if (this.spare.length) { const p = placed(ev); if (p) this._spareUpTo(p); }
      this._dispatch(ev);
    }
    this.onLock(c);
  }

  _spareUpTo(p) {
    if (!p || p[0] == null) return;
    const s = this.spare;
    let i = 0;
    for (; i < s.length; i++) {
      const q = placed(s[i]);
      const d = q ? placeCmp(q, p) : -1;
      if (d > 0) break;
      if (d < 0) this._dispatch(s[i]);
    }
    if (i) this.spare = s.slice(i);
  }

  _spareRest(mark = false) {
    const s = this.spare;
    this.spare = [];
    for (const ev of s) {
      const p = placed(ev);
      if (mark && p && this.spareSent.size < MAX_HELD_EVENTS) this.spareSent.add(`${p[0]}:${p[1]}`);
      this._dispatch(ev);
    }
  }

  _aligned(c) {
    const at = this.lastPlace, runs = this.followedRuns;
    if (!at || at[0] == null || c.runs === runs) return -1;
    let copy = false;
    for (let k = runs.length - 1; k >= 0 && !copy; k--) copy = inStream(c.keepAlives, runs[k]);
    if (!copy) return -1;
    if (c.keepAliveAt == null || c.keepAliveAt < at[0] || (c.keepAliveAt === at[0] && c.sinceKeepAlive < at[1])) return BEHIND;
    const held = c.held;
    let i = held.length;
    for (; i > 0; i--) {
      const p = placeOf.get(held[i - 1]);
      if (!p || p[0] == null || p[0] < at[0] || (p[0] === at[0] && p[1] <= at[1])) break;
    }
    return i;
  }

  _dispatch(ev) {
    const place = placeOf.get(ev);
    if (place && place[0] != null && (!this.lastPlace || this.lastPlace[0] == null || placeCmp(place, this.lastPlace) > 0)) this.lastPlace = place;
    if (ev.t === 'pingEcho') {
      const hb = this.heartbeatPing;
      let off = null;
      try { off = this.clockOffset ? this.clockOffset() : null; } catch {  }
      const ms = hb.echoed(ev.ts, ev.echo, off);
      this._pingNote(ev.ts);
      if (ms != null) this._dispatch({ t: 'ping', ts: ev.ts, ms, rawMs: hb.samples.at(-1) });
      return;
    }
    if (ev.t === 'clock') { this.world.setServerClock(ev.ts, ev.server); return; }
    this.eventCount++;
    if (this.engine.lastTs && ev.ts - this.engine.lastTs > 5000) this.engine.tick(ev.ts);
    this.lastEventAt = ev.ts;
    if (ev.t === 'newconn') this.engine.onEvent(ev);
    this.world.apply(ev);
    this.accuracy.onEvent(ev);
    if (ev.t !== 'newconn') this.engine.onEvent(ev);
    if (this.replay) this.replay.onEvent(ev);
    if (this.tap) { try { this.tap(ev); } catch {  } }
  }

  _pingNote(ts) {
    const hb = this.heartbeatPing;
    if (!this.pingNoted && hb.echoes >= 3 && hb.sends === 0) {
      this.pingNoted = true;
      this.log('info', hb.lastClock != null
        ? `ping: the game's outgoing packets aren't visible here (ExitLag, a VPN or another ping reducer?): measured from the game's own clock (${hb.lastClock.toFixed(1)} ms)`
        : `ping: the game's outgoing packets aren't visible here (ExitLag, a VPN or another ping reducer?), and the game's clock can't be read: no ping`);
    }
    if (hb.lastClock != null && hb.lastDirect != null && (!this.pingCheckAt || ts - this.pingCheckAt >= 600000)) {
      this.pingCheckAt = ts;
      this.log('info', `ping check: ${hb.lastDirect.toFixed(1)} ms from heartbeats seen leaving, ${hb.lastClock.toFixed(1)} ms from the game's clock`);
    }
  }

  tick(now) {
    if (now > this.now) this.now = now;
    for (const c of this.cands.values()) {
      c.stream.flush(now);
      if (c !== this.locked && (c.closed || now - c.lastSeen > STALE_MS)) this.cands.delete(c.key);
      else if (c !== this.locked) this._maybeLock(c, now);
    }
    const own = (c) => this.cands.get(c.key) === c;
    if (this.locked && !own(this.locked)) this.locked.stream.flush(now);
    const L = this.locked;
    if (this.spare.length && L && L.closed && !L.stream.pending.size
      && ((L.endAt != null && L.stream.next != null && seqDiff(L.endAt, L.stream.next) <= 0) || now - L.closedAt >= CLOSE_WAIT_MS)) this._spareRest(true);
    if (this.locked && this.locked.frames > 200 && this._quality(this.locked, { garbage: false }) <= 0) {
      this.log('warn', `connection ${this.locked.desc} no longer decodes as game traffic, searching again`);
      if (own(this.locked)) { this.cands.delete(this.locked.key); this.ignored.set(this.locked.key, now); }
      this.locked = null;
      this._resetPing();
    } else if (this.locked && now - this.locked.lastSeen > STALE_MS * 2) {
      this.log('warn', 'game connection silent, searching again');
      if (own(this.locked)) this.cands.delete(this.locked.key);
      this.locked = null;
      this._resetPing();
    }
    if (this.ignored.size > 5000) this.ignored.clear();
    this.engine.tick(now);
    if (this.replay) this.replay.tick(now);
  }

  status() {
    const c = this.locked;
    return {
      state: c ? 'locked' : this.cands.size ? 'detecting' : 'searching',
      connection: c ? c.desc : null,
      loopback: c ? c.loop : false,
      candidates: this.cands.size,
      segments: this.segments,
      events: this.eventCount,
      frames: c ? c.frames : 0,
      resyncs: c ? c.decoder.stats.resyncs : 0,
      tcp: c ? c.stream.stats : null,
      lastEventAt: this.lastEventAt,
      accuracy: this.accuracy.summary(),
    };
  }

  diagnostics() {
    const c = this.locked;
    return {
      status: this.status(),
      opcodes: c ? Object.fromEntries([...c.parser.opcodes].sort((a, b) => b[1] - a[1]).slice(0, 40)) : {},
      rejects: c ? Object.fromEntries(c.parser.rejects) : {},
      statusSamples: c ? Object.fromEntries(c.parser.statusSamples) : {},
      partySamples: c ? Object.fromEntries(c.parser.partySamples || []) : {},
      unlistedDots: c ? Object.fromEntries([...c.parser.unlistedDots].slice(0, 40)) : {},
      ping: (({ source, sends, echoes, lastClock, lastDirect }) => ({ source, sends, echoes, clock: lastClock, direct: lastDirect }))(this.heartbeatPing),
      candidates: [...this.cands.values()].slice(0, 12).map((x) => ({
        connection: x.desc, loopback: x.loop, locked: x === c, closed: x.closed, frames: x.frames, keepAlives: x.heartbeats,
        bytes: x.stream.stats.bytes, garbage: x.decoder.stats.garbageBytes, lead: x.decoder.stats.lead, resyncs: x.decoder.stats.resyncs,
        quality: Math.round(this._quality(x) * 100) / 100, lastFrame: x.lastFrame, lastSeen: x.lastSeen,
      })),
    };
  }
}

function isLoopbackIp(ip) {
  return ip.startsWith('127.') || ip === '0:0:0:0:0:0:0:1';
}

function looksLikeOtherProtocol(p) {
  if (p.length >= 5 && p[0] >= 0x14 && p[0] <= 0x17 && p[1] === 0x03 && p[2] <= 0x04 && p[3] < 0x48) return true;
  if (p.length >= 4) {
    const s = String.fromCharCode(p[0], p[1], p[2], p[3]);
    if (s === 'GET ' || s === 'POST' || s === 'HTTP' || s === 'PUT ' || s === 'HEAD') return true;
  }
  return false;
}

module.exports = { Pipeline };
