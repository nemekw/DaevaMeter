'use strict';

const HOUR = 3600000;
const LAG_MS = 30000;
const OPEN_MS = 300;
const ASSIST_MIN = 50;
const FIRST_MS = 60;
const MAX_EV = 2000;
const VERSION = 1;

const num = (v) => (Number.isFinite(v) ? v : 0);

class AbyssWatch {
  constructor(saved, now = Date.now()) {
    this.chars = new Map();
    this.cur = null;
    this.selfEntity = 0;
    this.ownKills = [];
    this.pendLive = null;
    this.curSelf = null;
    this.skewKnown = false;
    this.skew = 0;
    this.pend = [];
    this.open = [];
    this.dirty = false;
    this.unsaved = false;
    this.logs = [];
    this.loaded = now;
    this.pcOff = 0;
    this.measured = false;
    this.unsureFrom = Infinity;
    const kept = Number.isFinite(saved?.wallSkew) ? saved.wallSkew : saved?.skew;
    if (Number.isFinite(kept) && Math.abs(kept) < 12 * HOUR) { this.skew = kept; this.skewKnown = true; }
    this.savedSkew = this.skewKnown ? this.skew : NaN;
    if (saved && saved.v === VERSION && saved.chars && typeof saved.chars === 'object') {
      for (const [key, c] of Object.entries(saved.chars)) {
        if (!c || typeof c !== 'object' || !c.base || !Number.isFinite(c.next)) continue;
        const ch = {
          name: String(c.name || ''), server: num(c.server), id: num(c.id),
          base: { kills: num(c.base.kills), deaths: num(c.base.deaths), assists: num(c.base.assists), points: num(c.base.points), at: num(c.base.at) },
          rank: c.rank && typeof c.rank === 'object' ? c.rank : {}, grade: num(c.grade),
          next: c.next, period: c.period >= 30 * 60000 && c.period <= 3 * HOUR ? c.period : HOUR,
          ev: Array.isArray(c.ev) ? c.ev.filter((e) => Array.isArray(e) && Number.isFinite(e[0]) && 'kda'.includes(e[1])).slice(-MAX_EV) : [],
          live: c.live && Number.isFinite(c.live.points) ? { points: c.live.points, at: num(c.live.at) } : null,
          edge: c.edge && Number.isFinite(c.edge.points) ? { points: c.edge.points, at: num(c.edge.at) } : null,
          rolled: num(c.rolled), stale: false,
        };
        if (ch.next + LAG_MS < this.loaded + this.skew) { ch.stale = true; ch.ev = []; ch.live = null; ch.edge = null; }
        this.chars.set(key, ch);
      }
    }
  }

  static keyOf(server, name) { return `${server}:${name}`; }

  _curOr(self) {
    const sk = self?.name && self.server ? AbyssWatch.keyOf(self.server, self.name) : null;
    if (sk && sk === this.cur && !this.curSelf) this.curSelf = sk;
    if (this.cur && this.chars.has(this.cur) && (sk ? sk === this.curSelf || sk === this.cur : !this.curSelf)) return this.chars.get(this.cur);
    return sk ? this.chars.get(sk) || null : null;
  }

  onEvent(ev, self = {}) {
    if (!ev) return;
    if (ev.t === 'clock') { this.setSkew(Number(ev.server) - (Number(ev.ts) || 0)); return; }
    const ts = (Number(ev.ts) || 0) + this.skew;
    if (!this.measured && ts < this.unsureFrom && (ev.t === 'kill' || ev.t === 'rankPoints' || ev.t === 'abyssRank')) this.unsureFrom = ts;
    if (ev.t === 'newconn') { this.cur = null; this.curSelf = null; this.selfEntity = 0; this.ownKills = []; this.open = []; this.dirty = true; return; }
    if (ev.t === 'map') { this.dirty = true; return; }
    if (ev.t === 'abyssRank') { this._entry(ev, ts, self); return; }
    const c = this._curOr(self);
    if (ev.t === 'kill') {
      if (!ev.pvp) return;
      const mine = (c ? ev.name && ev.name === c.name && ev.server === c.server : ev.name && ev.name === self.name && ev.server === self.server) || (self.id && ev.killer === self.id);
      if (mine) {
        if (ev.killer) this.selfEntity = ev.killer;
        if (c) this._count(c, ts, 'k'); else this._pend(ts, 'k', self);
        this.ownKills.push(ts);
        if (this.ownKills.length > 20) this.ownKills.shift();
        return;
      }
      const me = self.id || this.selfEntity;
      if (me && ev.victim === me) { this.selfEntity = ev.victim; if (c) this._count(c, ts, 'd'); else this._pend(ts, 'd', self); return; }
      this.open.push({ ts, victim: ev.victim, claimed: false });
      if (this.open.length > 50) this.open.splice(0, this.open.length - 50);
      return;
    }
    if (ev.t === 'rankPoints') {
      const p = Number(ev.points);
      if (!Number.isFinite(p)) return;
      if (!c) {
        if (!self?.name || !self.server) return;
        const key = AbyssWatch.keyOf(self.server, self.name);
        const was = this.pendLive?.key === key ? this.pendLive.points : null;
        if (was != null && p - was >= ASSIST_MIN) this._riseFor(ts, () => this._pend(ts, 'a', self));
        else if (was == null) this.ownKills = [];
        this.pendLive = { key, points: p, at: ts };
        return;
      }
      const first = !c.live || !c.liveNow;
      const before = c.live ? c.live.points : c.stale ? null : c.base.points;
      this.open = this.open.filter((o) => ts - o.ts <= OPEN_MS);
      const o = this.open.filter((x) => !x.claimed).pop();
      if (before == null) {  } else if (p - before >= ASSIST_MIN && first) {
        this.ownKills = this.ownKills.filter((x) => ts - x <= OPEN_MS);
        if (this.ownKills.length) this.ownKills.shift();
        else if (o && ts - o.ts <= FIRST_MS && (self.id || this.selfEntity)) { o.claimed = true; this._count(c, ts, 'a'); }
      } else if (p - before >= ASSIST_MIN) {
        this._riseFor(ts, () => this._count(c, ts, 'a'));
      } else if (first) {
        this.ownKills = [];
      } else if (p < before && o && !this.selfEntity && !self.id) {
        o.claimed = true; this.selfEntity = o.victim; this._count(c, ts, 'd');
      }
      c.live = { points: p, at: ts };
      c.liveNow = true;
      if (ts < c.next) c.edge = c.live;
      this.dirty = true; this.unsaved = true;
    }
  }

  _riseFor(ts, assist) {
    this.ownKills = this.ownKills.filter((k) => ts - k <= OPEN_MS);
    if (this.ownKills.length) { this.ownKills.shift(); return; }
    this.open = this.open.filter((o) => ts - o.ts <= OPEN_MS);
    const o = this.open.filter((x) => !x.claimed).pop();
    if (o) { o.claimed = true; assist(); }
  }

  _count(c, ts, kind) {
    c.ev.push([ts, kind]);
    if (c.ev.length > MAX_EV) c.ev.splice(0, c.ev.length - MAX_EV);
    this.dirty = true; this.unsaved = true;
  }

  _pend(ts, kind, self) {
    if (!self?.name || !self.server) return;
    this.pend.push([ts, kind, AbyssWatch.keyOf(self.server, self.name)]);
    if (this.pend.length > 200) this.pend.splice(0, this.pend.length - 200);
  }

  _entry(ev, ts, self = {}) {
    const key = AbyssWatch.keyOf(ev.server, ev.name);
    let c = this.chars.get(key);
    const fresh = !c;
    if (!c) {
      c = { name: ev.name, server: ev.server, id: ev.charId, base: null, rank: {}, grade: 0, next: 0, period: HOUR, ev: [], live: null, rolled: 0, stale: false };
      this.chars.set(key, c);
    }
    this.cur = key;
    this.curSelf = self?.name && self.server ? AbyssWatch.keyOf(self.server, self.name) : null;
    c.id = ev.charId || c.id;
    c.rank[ev.board] = { pos: ev.pos, total: ev.total, change: ev.change, at: ts };
    c.grade = ev.grade || c.grade;
    if (fresh || c.stale || ev.next > c.next || (ev.next === c.next && c.rolled > 0)) {
      const old = c.base, counted = c.base && !c.stale ? this._gains(c, ev.next > c.next ? c.next : Infinity) : null;
      const step = ev.next - c.next;
      if (!fresh && !c.stale && !c.rolled && step >= 30 * 60000 && step <= 90 * 60000) c.period = step;
      c.base = { kills: ev.kills, deaths: ev.deaths, assists: ev.assists, points: ev.points, at: ts };
      const from = ev.next - c.period;
      c.ev = c.ev.filter((e) => e[0] >= from);
      for (const [t, k, who] of this.pend) if (who === key && t >= from) c.ev.push([t, k]);
      this.pend = this.pend.filter((x) => x[2] !== key);
      c.ev.sort((a, b) => a[0] - b[0]);
      if (this.pendLive && this.pendLive.key === key) { if (this.pendLive.at >= from && (!c.live || c.live.at < this.pendLive.at)) c.live = { points: this.pendLive.points, at: this.pendLive.at }; this.pendLive = null; }
      if (c.live && c.live.at < from) c.live = null;
      if (old && !fresh && c.rolled && ev.next === c.next) {
        const f = (n) => Math.round(n).toLocaleString('en-US');
        this.logs.push(`abyss: ${ev.name}: the game's update: ${f(ev.kills)}/${f(ev.deaths)}/${f(ev.assists)}, points ${f(ev.points)}; the meter had worked it out as ${f(old.kills)}/${f(old.deaths)}/${f(old.assists)}, points ${f(old.points)}`);
      } else if (old && counted && !fresh) {
        const f = (n) => Math.round(n).toLocaleString('en-US');
        const d = (n) => (n >= 0 ? `+${f(n)}` : f(n));
        this.logs.push(`abyss: ${ev.name}: the game's update: ${f(ev.kills)}/${f(ev.deaths)}/${f(ev.assists)} (${d(ev.kills - old.kills)}/${d(ev.deaths - old.deaths)}/${d(ev.assists - old.assists)}), points ${f(ev.points)} (${d(ev.points - old.points)}); the meter counted ${d(counted.kills)}/${d(counted.deaths)}/${d(counted.assists)}, points ${counted.points == null ? 'none seen' : d(counted.points)}${c.rolled ? ` (the gains against the numbers the meter had worked out itself over ${c.rolled} update${c.rolled > 1 ? 's' : ''}, so they may hold what came before it started)` : ''}`);
      }
      c.next = ev.next; c.rolled = 0; c.stale = false;
      c.edge = c.live && c.live.at >= ev.next - c.period && c.live.at < ev.next ? c.live : null;
    }
    this.dirty = true;
    this.unsaved = true;
  }

  _gains(c, upto = Infinity) {
    const from = c.next - c.period;
    let kills = 0, deaths = 0, assists = 0;
    for (const [t, k] of c.ev) if (t >= from && t < upto) { if (k === 'k') kills++; else if (k === 'd') deaths++; else assists++; }
    const last = upto === Infinity ? c.live : [c.live, c.edge].filter((x) => x && x.at < upto).sort((a, b) => b.at - a.at)[0];
    const points = last && last.at >= from ? last.points - c.base.points : null;
    return { kills, deaths, assists, points };
  }

  tick(now) {
    if (!this.skewKnown) return;
    for (const c of this.chars.values()) {
      if (!c.base || c.stale || !c.next) continue;
      let n = 0;
      const t = now + this.skew;
      while (t > c.next + LAG_MS && n < 48) {
        const g = this._gains(c, c.next);
        const edge = c.edge && c.edge.at >= c.next - c.period && c.edge.at < c.next ? c.edge : c.live && c.live.at >= c.next - c.period && c.live.at < c.next ? c.live : null;
        c.base = { kills: c.base.kills + g.kills, deaths: c.base.deaths + g.deaths, assists: c.base.assists + g.assists, points: edge ? edge.points : c.base.points, at: t };
        c.next += c.period;
        c.rolled++;
        c.ev = c.ev.filter((e) => e[0] >= c.next - c.period);
        c.edge = c.live && c.live.at >= c.next - c.period && c.live.at < c.next ? c.live : null;
        n++;
      }
      if (n) { this.dirty = true; this.unsaved = true; }
    }
  }

  away() { if (this.cur) { this.cur = null; this.dirty = true; } this.selfEntity = 0; this.open = []; this.ownKills = []; }

  setSkew(k) {
    if (!Number.isFinite(k) || Math.abs(k) >= 12 * HOUR) return;
    if (!this.measured && this.unsureFrom < Infinity && k !== this.skew) this._shift(this.unsureFrom, k - this.skew);
    this.measured = true;
    if (!(Math.abs(k - this.savedSkew) <= 1000)) this.unsaved = true;
    this.skew = k;
    this.skewKnown = true;
  }

  _shift(from, d) {
    const mv = (x) => (x && x.at >= from ? { ...x, at: x.at + d } : x);
    for (const c of this.chars.values()) {
      c.ev = c.ev.map((e) => (e[0] >= from ? [e[0] + d, e[1]] : e));
      c.live = mv(c.live); c.edge = mv(c.edge);
      for (const r of Object.values(c.rank || {})) if (r && r.at >= from) r.at += d;
    }
    this.pend = this.pend.map((e) => (e[0] >= from ? [e[0] + d, e[1], e[2]] : e));
    this.pendLive = mv(this.pendLive);
    for (const o of this.open) if (o.ts >= from) o.ts += d;
    this.ownKills = this.ownKills.map((x) => (x >= from ? x + d : x));
  }

  setPcOff(off) { if (Number.isFinite(off)) this.pcOff = off; }

  state(self = {}, inAbyss = false, pcOff = 0) {
    const c = this._curOr(self);
    if (!c || !c.base) return { known: false, inAbyss: !!inAbyss, name: c?.name || self.name || null };
    const g = c.stale ? { kills: null, deaths: null, assists: null, points: null } : this._gains(c);
    const r = c.rank[0] || c.rank[8] || null;
    return {
      known: true, inAbyss: !!inAbyss, name: c.name, server: c.server,
      rank: r ? { pos: r.pos, total: r.total, change: r.change } : null,
      grade: c.grade || 0,
      points: { v: c.base.points, gain: g.points },
      kills: { v: c.base.kills, gain: g.kills },
      deaths: { v: c.base.deaths, gain: g.deaths },
      assists: { v: c.base.assists, gain: g.assists },
      next: c.stale ? 0 : Math.round((c.next - this.skew + pcOff) / 1000) * 1000,
    };
  }

  export() {
    const chars = {};
    for (const [k, c] of this.chars) {
      if (!c.base) continue;
      chars[k] = { name: c.name, server: c.server, id: c.id, base: c.base, rank: c.rank, grade: c.grade, next: c.next, period: c.period, ev: c.ev.slice(-MAX_EV), live: c.live, edge: c.edge || null, rolled: c.rolled };
    }
    if (this.skewKnown) this.savedSkew = this.skew;
    return { v: VERSION, ...(this.skewKnown ? { skew: this.skew, wallSkew: this.skew - this.pcOff } : {}), chars };
  }
}

module.exports = { AbyssWatch, LAG_MS };
