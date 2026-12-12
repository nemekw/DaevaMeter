'use strict';

const fs = require('fs');
const path = require('path');
const E = require('../shared/events');

const SPAN_BEFORE = 2 * 3600000;
const SPAN_AFTER = 30 * 3600000;
const NEXT_SPAN = 8 * 86400000;
const SIEGE_AHEAD = 8 * 86400000;
const siegeDur = (ev) => (Number(ev?.global?.dur) || 30) * 60000;
const KILLS_KEPT = 7 * 86400000;
const ALIVE_AFTER_MS = 10 * 60000;
const DEAD_AGAIN_MS = 25 * 60000;

class EventsHost {
  constructor({ dataDir, userDir, log }) {
    this.log = log || (() => {});
    this.dataDir = dataDir;
    const load = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')); } catch { return null; } };
    const catalog = load('events.json');
    this.catalog = catalog && Array.isArray(catalog.events) ? catalog : { events: [], tabs: [] };
    this.events = E.allEvents(this.catalog);
    this.worldCodes = new Set(this.events.filter((e) => e.world).map((e) => e.code));
    const servers = load('servers.json');
    this.servers = servers && servers.regions ? servers : { regions: {}, names: {} };
    this.stateFile = userDir ? path.join(userDir, 'reminders.json') : null;
    this.state = {};
    if (this.stateFile) {
      try {
        const s = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
        if (s && typeof s === 'object' && !Array.isArray(s)) this.state = s;
      } catch {  }
    }
    const sieges = new Set(this.events.filter((e) => Number.isInteger(e.siege)).map((e) => e.id));
    const carry = (k) => { const m = typeof k === 'string' ? /^([^~@#]+)@(\d+)(#.*)?$/.exec(k) : null; return m && sieges.has(m[1]) ? `${m[1]}~${m[2]}@${m[2]}${m[3] || ''}` : k; };
    if (this.state.sent && typeof this.state.sent === 'object') for (const k of Object.keys(this.state.sent)) { const n = carry(k); if (n !== k) { this.state.sent[n] = this.state.sent[k]; delete this.state.sent[k]; } }
    for (const f of ['occ', 'once']) if (this.state[f] && typeof this.state[f] === 'object') for (const [id, k] of Object.entries(this.state[f])) this.state[f][id] = carry(k);
    this.saveTimer = null;
    this.killsFile = userDir ? path.join(userDir, 'boss-kills.json') : null;
    this.kills = {};
    if (this.killsFile) {
      try {
        const k = JSON.parse(fs.readFileSync(this.killsFile, 'utf8'));
        if (k && k.version === 1 && k.servers && typeof k.servers === 'object' && !Array.isArray(k.servers)) this.kills = EventsHost.cleanKills(k.servers, Date.now());
      } catch {  }
    }
    this.killsTimer = null;
    this.mapFile = userDir ? path.join(userDir, 'map-times.json') : null;
    this.mapTimes = {};
    this.mapTimer = null;
    const nowMs = Date.now();
    if (this.mapFile) {
      try {
        const j = JSON.parse(fs.readFileSync(this.mapFile, 'utf8'));
        for (const [sid, list] of Object.entries(j?.servers || {}).slice(0, 50)) {
          if (!/^\d{1,4}$/.test(sid) || !list || typeof list !== 'object') continue;
          for (const [id, x] of Object.entries(list)) {
            const ev = this.events.find((e) => e.id === id && (e.mapList || Number.isInteger(e.siege)));
            if (!ev) continue;
            const fine = (t) => t && Number.isFinite(t.at) && Number.isFinite(t.read) && t.at > t.read && t.at <= nowMs + SIEGE_AHEAD;
            let y = x;
            if (!ev.mapList && fine(x?.then) && Number.isFinite(x?.at) && nowMs >= x.at + siegeDur(ev)) y = { at: x.then.at, read: x.then.read, first: x.then.at, ended: Math.max(Number(x.then.ended) || 0, x.at + siegeDur(ev)) };
            if (!Number.isFinite(y?.at) || !Number.isFinite(y?.read) || !(y.at > y.read) || y.at < nowMs - 2 * 3600000 || y.at > nowMs + (ev.mapList ? 2 * E.DAY : SIEGE_AHEAD)) continue;
            const end = Number(y.ended) > 0 ? Math.round(y.ended) : 0;
            (this.mapTimes[sid] ||= {})[id] = { at: Math.round(y.at), read: Math.round(y.read), ...(Number.isFinite(y.first) ? { first: Math.round(y.first) } : {}), ...(!ev.mapList && end ? { ended: end } : {}), ...(!ev.mapList && y === x && fine(x.then) ? { then: { at: Math.round(x.then.at), read: Math.round(x.then.read), ...(Number(x.then.ended) > 0 ? { ended: Math.round(x.then.ended) } : {}) } } : {}) };
          }
        }
      } catch {  }
    }
    for (const [sid, list] of Object.entries(this.kills)) {
      const k = list?.['2600068'];
      if (!k) continue;
      delete list['2600068'];
      if (Object.keys(list).length === 0) delete this.kills[sid];
      this.killsMigrated = true;
      if (!(k.next > nowMs) || k.next > nowMs + 2 * E.DAY || this.mapTimes[sid]?.['argo-spirit-king'] || Math.max(k.alive || 0, k.dead || 0) >= (k.down || 0)) continue;
      (this.mapTimes[sid] ||= {})['argo-spirit-king'] = { at: k.next, read: Number.isFinite(k.down) && k.down < k.next ? k.down : nowMs };
      const said = Object.entries(this.state?.sent || {}).filter(([key]) => key.startsWith('wb-2600068~') && key.endsWith(`@${k.next}#before`) || key.startsWith('wb-2600068~') && key.endsWith(`@${k.next}#start`)).map(([key, ts]) => ({ kind: key.slice(key.lastIndexOf('#') + 1), ts }));
      if (said.length) (this.state.argoSaid ||= []).push(...said.map((x) => ({ ...x, at: k.next, sid })));
      if (this.state?.once?.['wb-2600068']) (this.state.argoOnce ||= {})[sid] = k.next;
    }
    if (this.killsMigrated) { this.saveKillsLater(); this.saveMapLater(); }
    this.cameBack = {};
  }

  dropsFor(id) {
    const ev = this.events.find((e) => e.id === id);
    if (!ev || !(ev.world || ev.boss)) return null;
    if (this.drops === undefined) {
      try { this.drops = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'drops.json'), 'utf8')); } catch { this.drops = null; }
    }
    const D = this.drops;
    if (!D || !Array.isArray(D.bosses) || !Array.isArray(D.items)) return null;
    const name = String(ev.name || '').toLowerCase();
    const b = (ev.code && D.bosses.find((x) => Array.isArray(x.ids) && x.ids.includes(ev.code))) || D.bosses.find((x) => String(x.name).toLowerCase() === name);
    if (!b) return null;
    const one = (e) => {
      const [i, c] = Array.isArray(e) ? e : [e, null];
      const it = D.items[i];
      if (!Array.isArray(it) || typeof it[0] !== 'string') return null;
      return { n: it[0], ...(it[1] ? { icon: it[1] } : {}), ...(Number.isFinite(it[2]) ? { lv: it[2] } : {}), ...(it[3] ? { r: it[3] } : {}), ...(Number.isFinite(c) ? { c } : {}) };
    };
    const items = (list) => (Array.isArray(list) ? list.map(one).filter(Boolean) : []);
    const out = { drops: items(b.drops), pool: Number.isInteger(b.pool) ? items(D.pools?.[b.pool]) : [], chests: (b.chests || []).map((c) => ({ name: c.name, items: items(c.items) })), ...(typeof b.pic === 'string' ? { pic: b.pic } : {}) };
    return out.drops.length || out.pool.length || out.chests.length ? out : null;
  }

  static cleanKills(servers, now) {
    const out = {};
    for (const [sid, list] of Object.entries(servers).slice(0, 50)) {
      if (!/^\d{1,4}$/.test(sid) || !list || typeof list !== 'object' || Array.isArray(list)) continue;
      const keep = {};
      for (const [code, k] of Object.entries(list).slice(0, 200)) {
        if (!/^\d{7}$/.test(code) || !k || typeof k !== 'object') continue;
        const x = {};
        const ok = (v) => Number.isFinite(v) && v > 0 && v <= now + 86400000 && now - v < KILLS_KEPT;
        if (ok(k.dead)) { x.dead = Math.round(k.dead); x.by = k.by === 'you' ? 'you' : 'seen'; }
        if (ok(k.alive)) x.alive = Math.round(k.alive);
        if (ok(k.down) && Number.isFinite(k.next) && k.next > 0 && k.next <= now + 2 * 86400000) { x.down = Math.round(k.down); x.next = Math.round(k.next); }
        if (x.dead || x.alive || x.down) keep[code] = x;
      }
      if (Object.keys(keep).length) out[sid] = keep;
    }
    return out;
  }

  static serverOf(settings, serverId) {
    const id = Number(serverId) || Number(settings?.lastServer) || 0;
    return id >= 1000 && id <= 2999 ? id : 0;
  }

  where(settings, serverId) {
    const ev = settings?.events || {};
    const server = EventsHost.serverOf(settings, serverId);
    const info = server ? E.serverInfo(server, this.servers, { asian: E.asianOf(ev.region) }) : null;
    const region = E.pickRegion(ev.region || 'auto', server, this.servers);
    const source = ev.region && ev.region !== 'auto' && this.servers.regions[ev.region] ? 'chosen' : info?.region ? 'server' : 'default';
    const reg = this.servers.regions[region] || {};
    return { region, regionName: reg.name || region, tz: reg.tz || 'UTC', service: reg.service || 'global', source, server: info };
  }

  shownByDefault(ev, faction) {
    if (!ev.world) return true;
    const land = this.catalog.lands?.[ev.land];
    return !faction || !land?.faction || land.faction === faction;
  }

  shownEvents(settings, serverId) {
    const ev = settings?.events || {};
    const show = ev.show && typeof ev.show === 'object' ? ev.show : {};
    const faction = this.where(settings, serverId).server?.faction || null;
    return this.events.filter((e) => (typeof show[e.id] === 'boolean' ? show[e.id] : this.shownByDefault(e, faction)));
  }

  ctx(settings, serverId, now = Date.now()) {
    const ev = settings?.events || {};
    const server = String(EventsHost.serverOf(settings, serverId) || 0);
    this.promote(server, now);
    return { servers: this.servers, server: Number(server) || 0, krGroup: EventsHost.groupOf(ev, server), kills: this.killsOn(server), mapTimes: this.mapTimes[server] || {} };
  }

  static groupOf(ev, server) {
    const g = Number(ev?.krGroups?.[String(server || 0)]);
    return g >= 1 && g <= 3 ? g : ev?.krGroup || 1;
  }

  promote(server, now = Date.now()) {
    const mine = this.mapTimes[String(server || 0)];
    if (!mine) return;
    for (const [id, x] of Object.entries(mine)) {
      if (!x?.then) continue;
      const ev = this.events.find((e) => e.id === id);
      if (now < x.at + siegeDur(ev)) continue;
      const t = x.then;
      mine[id] = { at: t.at, read: t.read, first: t.at, ended: Math.max(Number(t.ended) || 0, x.at + siegeDur(ev)) };
      this.saveMapLater();
    }
  }

  groupFromMap(settings, serverId, list, now = Date.now()) {
    return E.groupFromMap(list, this.events, this.where(settings, serverId).region, this.servers, now);
  }

  noteMapTimes(server, map, list, now = Date.now()) {
    if (!Array.isArray(list)) return false;
    const sid = String(server || 0);
    let changed = false;
    for (const ev of this.events) {
      const ml = ev.mapList;
      if (!ml || ml.map !== map) continue;
      const b = list.find((x) => Number(x?.id) === ml.no);
      const at = Number(b?.at);
      const mine = (this.mapTimes[sid] ||= {});
      if (b?.up) { if (mine[ev.id] && now < mine[ev.id].at - 60000) { delete mine[ev.id]; changed = true; this.saveMapLater(); } continue; }
      if (!b || !Number.isFinite(at) || at <= now || at - now > 2 * E.DAY) continue;
      const old = mine[ev.id];
      if (old?.at === at) continue;
      const keep = old && old.at > now && Math.abs(old.at - at) < 6 * 3600000;
      mine[ev.id] = { at, read: keep ? old.read : now, first: keep ? (Number.isFinite(old.first) ? old.first : old.at) : at };
      changed = true;
      this.saveMapLater();
    }
    return changed;
  }

  noteSiegeTimes(server, list, now = Date.now()) {
    if (!Array.isArray(list)) return [];
    const sid = String(server || 0);
    const out = [];
    for (const ev of this.events) {
      if (!Number.isInteger(ev.siege)) continue;
      const s = list.find((x) => Number(x?.id) === ev.siege);
      const at = Number(s?.next);
      if (!s || !Number.isFinite(at) || at <= now || at - now > SIEGE_AHEAD || at % 60000 !== 0) continue;
      const ended = Number(s.last) > 0 ? Number(s.last) : 0;
      const mine = (this.mapTimes[sid] ||= {});
      const old = mine[ev.id];
      if (old && old.at <= now && now < old.at + siegeDur(ev) && at >= old.at + siegeDur(ev) && !(ended >= old.at)) {
        if (old.then?.at === at) continue;
        old.then = { at, read: now, ...(ended ? { ended } : {}) };
        out.push({ id: ev.id, name: ev.name, at });
        this.saveMapLater();
        continue;
      }
      if (old?.at === at) continue;
      const keep = old && old.at > now && Math.abs(old.at - at) < 6 * 3600000;
      mine[ev.id] = { at, read: keep ? old.read : now, first: keep ? (Number.isFinite(old.first) ? old.first : old.at) : at, ...(ended ? { ended } : {}) };
      out.push({ id: ev.id, name: ev.name, at });
      this.saveMapLater();
    }
    return out;
  }

  killsOn(server) {
    return this.kills[String(server || 0)] || {};
  }

  noteBoss(server, code, state, at) {
    if (!this.worldCodes.has(code) || !Number.isFinite(at) || at <= 0) return false;
    const sid = String(server || 0);
    const list = (this.kills[sid] ||= {});
    const k = (list[code] ||= {});
    if (state === 'dead') {
      if (k.dead && k.by === 'seen' && !(k.alive > k.dead) && at >= k.dead - 120000 && at - k.dead < DEAD_AGAIN_MS) return false;
      k.dead = Math.round(at);
      k.by = 'seen';
    } else if (state === 'alive') {
      if (k.alive && at - k.alive < 60000 && !(k.dead > k.alive)) return false;
      if (k.dead && at >= k.dead && at - k.dead < ALIVE_AFTER_MS) return false;
      this.sawBack(sid, code, k, at);
      k.alive = Math.round(at);
    } else return false;
    this.saveKillsLater();
    return true;
  }

  sawBack(sid, code, k, at) {
    const timed = k.dead > 0 || (k.next > 0 && k.down > 0);
    if (!timed || k.alive > Math.max(k.dead || 0, k.down || 0)) return;
    (this.cameBack[sid] ||= {})[code] = { kill: { ...k }, at: Math.round(at) };
  }

  noteTimes(server, list, seen) {
    if (!Array.isArray(list) || !Number.isFinite(seen)) return false;
    const sid = String(server || 0);
    let changed = false;
    for (const b of list) {
      if (!b || !this.worldCodes.has(b.code)) continue;
      const k = ((this.kills[sid] ||= {})[b.code] ||= {});
      if (b.up) {
        if (k.alive && seen - k.alive < 60000 && !(Math.max(k.dead || 0, k.down || 0) > k.alive)) continue;
        this.sawBack(sid, b.code, k, seen);
        k.alive = Math.round(seen);
        delete k.next; delete k.down;
      } else {
        const at = Number(b.at);
        if (!(at > seen - 60000) || at > seen + 2 * 86400000) continue;
        if (k.next === Math.round(at) && k.down && !(k.alive > k.down) && seen - k.down < 60000) continue;
        k.next = Math.round(at);
        k.down = Math.round(seen);
      }
      changed = true;
    }
    if (changed) this.saveKillsLater();
    return changed;
  }

  bossNow(settings, serverId, code) {
    const ev = this.events.find((e) => e.world && e.code === code);
    if (!ev) return null;
    const ctx = this.ctx(settings, serverId);
    const sc = E.scheduleFor(ev, this.where(settings, serverId).region, ctx);
    const k = ctx.kills[ev.code] || null;
    return { back: sc && k ? E.backOf(ev, sc, k, ctx) : null, dead: k?.dead || 0 };
  }

  markBoss(server, id, op, now = Date.now()) {
    const ev = this.events.find((e) => e.world && e.id === id);
    if (!ev) return false;
    const sid = String(server || 0);
    if (op === 'now') {
      const list = (this.kills[sid] ||= {});
      list[ev.code] = { ...(list[ev.code] || {}), dead: Math.round(now), by: 'you' };
      delete list[ev.code].next; delete list[ev.code].down;
      if (list[ev.code].alive <= now) delete list[ev.code].alive;
    } else if (op === 'forget') {
      if (!this.kills[sid]?.[ev.code]) return false;
      delete this.kills[sid][ev.code];
      if (!Object.keys(this.kills[sid]).length) delete this.kills[sid];
    } else return false;
    this.saveKillsLater();
    return true;
  }

  adoptKills(from, to) {
    if (!to || String(from || 0) === String(to)) return false;
    const ma = this.mapTimes[String(from || 0)];
    if (ma) { const mb = (this.mapTimes[String(to)] ||= {}); for (const [id, x] of Object.entries(ma)) if (!mb[id] || x.read > mb[id].read) mb[id] = x; delete this.mapTimes[String(from || 0)]; this.saveMapLater(); }
    const a = this.kills[String(from || 0)];
    if (!a) return !!ma;
    const b = (this.kills[String(to)] ||= {});
    for (const [code, k] of Object.entries(a)) {
      const was = b[code];
      if (!was || Math.max(k.dead || 0, k.alive || 0, k.down || 0) > Math.max(was.dead || 0, was.alive || 0, was.down || 0)) b[code] = k;
    }
    delete this.kills[String(from || 0)];
    this.saveKillsLater();
    return true;
  }

  perServerOnce(settings) {
    const st = this.state;
    if (st.perServerV === 1) return;
    const sid = EventsHost.serverOf(settings, null);
    if (!sid) return;
    st.perServerV = 1;
    const per = new Set(this.events.filter((e) => e.world || e.mapList || e.siege).map((e) => e.id));
    for (const k of ['day', 'week', 'occ', 'picks']) for (const id of Object.keys(st[k] || {})) if (per.has(id)) { st[k][`${sid}|${id}`] ??= st[k][id]; delete st[k][id]; }
    for (const [k, ts] of Object.entries(st.sent || {})) {
      const id = String(k).split('~')[0].split('@')[0];
      if (per.has(id) && !/^\d{4}\|/.test(k)) { st.sent[`${sid}|${k}`] ??= ts; delete st.sent[k]; }
    }
    this.saveLater();
  }

  carryArgoSaid(settings, serverId, region) {
    const list = this.state?.argoSaid;
    if (!Array.isArray(list) || !list.length) return;
    const sid = String(EventsHost.serverOf(settings, serverId) || 0);
    const now = Date.now();
    const ev = this.events.find((e) => e.id === 'argo-spirit-king');
    const ctx = this.ctx(settings, serverId);
    const st = this.state;
    st.sent ||= {}; st.occ ||= {}; st.day ||= {}; st.week ||= {};
    const anchor = E.resetAnchor(region, this.servers);
    const left = [];
    for (const x of list) {
      if (String(x.sid ?? sid) !== sid) { if (x.at > now - 3600000) left.push(x); continue; }
      const o = ev && E.occurrences(ev, region, x.at - 60000, x.at + 60000, ctx).find((q) => Math.abs(q.start - x.at) <= 60000);
      if (!o) continue;
      const per = Number(sid) ? `${sid}|${ev.id}` : ev.id;
      st.sent[`${Number(sid) ? `${sid}|` : ''}${o.key}#${x.kind}`] = x.ts;
      st.occ[per] = o.key;
      st.day[per] = E.dayIndex(o.start, anchor);
      st.week[per] = E.weekIndex(o.start, anchor);
      if (st.argoOnce?.[sid] === x.at) { (st.once ||= {})[ev.id] = o.key; delete st.argoOnce[sid]; }
    }
    if (left.length) st.argoSaid = left; else { delete st.argoSaid; delete st.argoOnce; if (st.once) delete st.once['wb-2600068']; }
    this.saveLater();
  }

  saveMapLater() {
    if (!this.mapFile || this.mapTimer) return;
    this.mapTimer = setTimeout(() => this.saveMap(), 2000);
    this.mapTimer.unref?.();
  }
  saveMap() {
    clearTimeout(this.mapTimer);
    this.mapTimer = null;
    if (!this.mapFile) return;
    const now = Date.now();
    const servers = {};
    for (const [sid, list] of Object.entries(this.mapTimes)) for (const [id, x] of Object.entries(list || {})) if (x.at > now - 2 * 3600000) (servers[sid] ||= {})[id] = x;
    try { const tmp = `${this.mapFile}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ version: 1, servers })); fs.renameSync(tmp, this.mapFile); } catch (e) { this.log(`events: map times not saved: ${e.message}`); }
  }

  startOf(evId, key, settings, serverId, now = Date.now()) {
    const ev = this.events.find((e) => e.id === evId);
    if (!ev) return null;
    const o = E.occurrences(ev, this.where(settings, serverId).region, now - E.DAY, now + 3 * E.DAY, this.ctx(settings, serverId)).find((x) => E.sameOcc(x.key, key));
    return o ? o.start : null;
  }

  saveKillsLater() {
    if (!this.killsFile || this.killsTimer) return;
    this.killsTimer = setTimeout(() => this.saveKills(), 2000);
    this.killsTimer.unref?.();
  }

  saveKills() {
    clearTimeout(this.killsTimer);
    this.killsTimer = null;
    if (!this.killsFile) return;
    try {
      this.kills = EventsHost.cleanKills(this.kills, Date.now());
      fs.writeFileSync(this.killsFile + '.tmp', JSON.stringify({ version: 1, servers: this.kills }));
      fs.renameSync(this.killsFile + '.tmp', this.killsFile);
    } catch {  }
  }

  data(now, settings, serverId) {
    const w = this.where(settings, serverId);
    const ctx = this.ctx(settings, serverId);
    const events = this.events.map((ev) => {
      const sc = E.scheduleFor(ev, w.region, ctx);
      const out = {
        id: ev.id, tab: ev.tab, name: ev.name, color: ev.color || null,
        ...(ev.boss ? { boss: true } : {}),
        ...(ev.alsoTab ? { alsoTab: ev.alsoTab } : {}),
        about: ev.about || '', join: ev.join || '', rewards: ev.rewards || '',
        on: !!(sc && (sc.world || sc.times.length)) || !!ev.mapList, window: sc?.window ?? null, utc: !!sc?.utc,
        ...(ev.mapList ? { mapList: true } : {}),
        days: sc?.days || null,
        dflt: this.shownByDefault(ev, w.server?.faction || null),
      };
      if (ev.world) {
        const k = ctx.kills[ev.code] || null;
        const maint = sc && k ? E.maintOf(ev, sc, k, ctx) : 0;
        Object.assign(out, {
          world: true, code: ev.code, land: ev.land, area: ev.area, level: ev.level,
          respawn: sc?.respawn ?? null, base: sc?.base ?? null,
          kill: k ? { dead: k.dead || 0, by: k.by || '', alive: k.alive || 0, down: k.down || 0, next: k.next || 0 } : null,
          back: sc ? E.backOf(ev, sc, k, ctx) : null,
          ...(maint ? { maint } : {}),
        });
      }
      return out;
    });
    const occ = E.allOccurrences(this.events, w.region, now - SPAN_BEFORE, now + SPAN_AFTER, ctx)
      .map((o) => ({ id: o.id, start: o.start, end: o.end }));
    const next = {};
    for (const ev of this.events) {
      const o = occ.find((x) => x.id === ev.id && Math.max(x.end, x.start + 1) > now)
        || E.occurrences(ev, w.region, now, now + NEXT_SPAN, ctx).find((x) => Math.max(x.end, x.start + 1) > now);
      if (o) next[ev.id] = { id: ev.id, start: o.start, end: o.end };
    }
    const reg = this.servers.regions || {};
    return {
      now, ...w, regions: Object.entries(reg).map(([k, r]) => [k, r.name]),
      tabs: this.catalog.tabs || [], about: this.catalog.about || '', checked: this.catalog.checked || '',
      lands: this.catalog.lands || {}, upMs: E.UP_MS,
      events, occ, next,
    };
  }

  tick(now, settings, serverId, quiet = false) {
    const sid = String(EventsHost.serverOf(settings, serverId) || 0);
    const back = this.cameBack[sid] || null;
    delete this.cameBack[sid];
    if (quiet) return { due: [], done: [] };
    const ev = settings?.events || {};
    const w = this.where(settings, serverId);
    const before = JSON.stringify(this.state);
    const shown = this.shownEvents(settings, serverId);
    this.carryArgoSaid(settings, serverId, w.region);
    this.perServerOnce(settings);
    const r = E.dueReminders(now, shown, w.region, this.ctx(settings, serverId), ev.reminders || {}, this.state, { lead: ev.lead || 5, back });
    if (JSON.stringify(this.state) !== before) this.saveLater();
    const byId = new Map(this.events.map((e) => [e.id, e]));
    return { due: r.due.map((d) => ({ ...d, color: byId.get(d.id)?.color || null })), done: r.done };
  }

  rearm(ids) {
    let changed = false;
    for (const id of ids || []) {
      if (this.state.once && this.state.once[id]) { delete this.state.once[id]; changed = true; }
    }
    if (changed) this.saveLater();
  }

  saveLater() {
    if (!this.stateFile || this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.save(), 2000);
    this.saveTimer.unref?.();
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.stateFile) return;
    try {
      fs.writeFileSync(this.stateFile + '.tmp', JSON.stringify(this.state));
      fs.renameSync(this.stateFile + '.tmp', this.stateFile);
    } catch {  }
  }
}

module.exports = { EventsHost };
