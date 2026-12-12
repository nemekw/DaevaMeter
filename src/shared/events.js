'use strict';

const DAY = 86400000;
const WEEK = 7 * DAY;
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const pad = (n) => String(n).padStart(2, '0');

const fmts = new Map();
function formatter(tz) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' });
    fmts.set(tz, f);
  }
  return f;
}

function partsIn(t, tz) {
  const o = {};
  for (const p of formatter(tz).formatToParts(new Date(t))) o[p.type] = p.value;
  return { y: Number(o.year), mo: Number(o.month), d: Number(o.day), h: Number(o.hour) % 24, mi: Number(o.minute), s: Number(o.second), wd: WD[o.weekday] };
}

function offsetAt(t, tz) {
  const p = partsIn(t, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
}

function wallOf(t, tz) {
  const p = partsIn(t, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
}

function zonedToUtc(y, mo, d, h, mi, tz) {
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const cands = [...new Set([wall - 12 * 3600000, wall, wall + 12 * 3600000].map((probe) => wall - offsetAt(probe, tz)))];
  const ok = cands.filter((t) => wallOf(t, tz) === wall).sort((a, b) => a - b);
  return ok.length ? ok[0] : Math.max(...cands);
}

function serverInfo(id, servers, opts = {}) {
  id = Number(id);
  if (!Number.isInteger(id) || id < 1000 || id > 2999) return null;
  const faction = Math.floor(id / 1000);
  const digit = Math.floor(id / 100) % 10;
  const nn = id % 100;
  const regions = servers.regions || {};
  let region = Object.keys(regions).find((k) => regions[k].digit === digit && (digit !== 0 || k === (opts.asian === 'TW' ? 'TW' : 'KR'))) || null;
  if (digit > 5) region = null;
  const name = servers.names?.[String(faction)]?.[nn - 1] || `Server ${nn}`;
  return { id, faction: faction === 1 ? 'Elyos' : 'Asmodian', number: nn, name, region, regionName: region ? regions[region].name : null };
}

function asianOf(setting, tz) {
  if (setting === 'TW' || setting === 'KR') return setting;
  let zone = tz;
  if (zone === undefined) { try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { zone = ''; } }
  return zone === 'Asia/Taipei' ? 'TW' : 'KR';
}

function pickRegion(setting, serverId, servers) {
  const regions = servers.regions || {};
  if (setting && setting !== 'auto' && regions[setting]) return setting;
  const info = serverId ? serverInfo(serverId, servers, { asian: asianOf(setting) }) : null;
  return info?.region && regions[info.region] ? info.region : 'EU';
}

const UP_MS = 30 * 60000;
const RESPAWN_MIN = 10;
const RESPAWN_MAX = 2880;

function worldBossEvents(catalog) {
  const wb = catalog?.worldBosses;
  const lands = catalog?.lands || {};
  if (!wb || !Array.isArray(wb.list)) return [];
  const maint = wb.maintenance && typeof wb.maintenance === 'object' ? wb.maintenance : null;
  return wb.list.filter((b) => b && Number.isInteger(b.code) && typeof b.name === 'string' && b.respawn && typeof b.respawn === 'object').map((b) => ({
    id: `wb-${b.code}`, tab: 'world', name: b.name, color: lands[b.land]?.color || '#7fb7ff', world: true,
    ...(typeof b.alsoTab === 'string' ? { alsoTab: b.alsoTab } : {}),
    code: b.code, land: String(b.land || ''), area: String(b.area || ''), level: Number(b.level) || 0, respawn: b.respawn,
    about: String(b.about || wb.about || ''), join: String(wb.join || ''), rewards: String(wb.rewards || ''),
    ...(maint ? { maint } : {}),
  }));
}

function maintStarts(m, from, to) {
  if (!m || !Array.isArray(m.times) || !m.times.length || !(to > from) || to - from > 400 * DAY) return [];
  const tz = typeof m.tz === 'string' && m.tz ? m.tz : 'UTC';
  const p0 = partsIn(from - DAY, tz);
  let day = Date.UTC(p0.y, p0.mo - 1, p0.d);
  const out = [];
  for (let guard = 0; guard < 420; guard++) {
    const dt = new Date(day);
    const y = dt.getUTCFullYear();
    const mo = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    if (zonedToUtc(y, mo, d, 0, 0, tz) > to + DAY) break;
    if (!Array.isArray(m.days) || m.days.includes(dt.getUTCDay())) {
      for (const hm of m.times) {
        const [h, mi] = String(hm).split(':').map(Number);
        if (!Number.isFinite(h) || !Number.isFinite(mi)) continue;
        const t = zonedToUtc(y, mo, d, h, mi, tz);
        if (t >= from && t < to) out.push(t);
      }
    }
    day += DAY;
  }
  return out.sort((a, b) => a - b);
}

function timerOf(ev, sc, kill, ctx) {
  if (!sc?.world || !kill) return null;
  if (kill.next > 0 && kill.down > 0 && kill.down >= (kill.dead || 0) && !(kill.alive > kill.down)) return { from: kill.down, back: kill.next };
  if (!(kill.dead > 0) || kill.alive > kill.dead) return null;
  if (!(sc.respawn > 0)) return null;
  return { from: kill.dead, back: kill.dead + sc.respawn * 60000 + (Number(ctx?.adjust?.[ev.id]) || 0) * 60000 };
}

function maintOf(ev, sc, kill, ctx) {
  const tm = timerOf(ev, sc, kill, ctx);
  return tm && sc.maint ? maintStarts(sc.maint, tm.from + 1, tm.back)[0] || 0 : 0;
}

function allEvents(catalog) {
  return [...(Array.isArray(catalog?.events) ? catalog.events : []), ...worldBossEvents(catalog)];
}

function backOf(ev, sc, kill, ctx) {
  const tm = timerOf(ev, sc, kill, ctx);
  if (!tm) return null;
  return sc.maint && maintStarts(sc.maint, tm.from + 1, tm.back).length ? null : tm.back;
}

function scheduleFor(ev, region, ctx) {
  const reg = ctx.servers.regions?.[region];
  if (ev.world) {
    const none = !Object.keys(ev.respawn || {}).length;
    const base = none ? 0 : Number(ev.respawn?.[reg?.service || 'global']);
    if (!none && !(base > 0)) return null;
    const mine = Number(ctx.respawn?.[ev.id]);
    const respawn = none ? 0 : mine >= RESPAWN_MIN && mine <= RESPAWN_MAX ? Math.round(mine) : base;
    const maint = ev.maint?.[reg?.service || 'global'] || null;
    return { world: true, respawn, base, times: [], days: null, durs: [], window: null, tz: reg?.tz || 'UTC', utc: false, ...(maint ? { maint } : {}) };
  }
  const s = ev[reg?.service || 'global'];
  if (!s) return null;
  let times = Array.isArray(s.times) ? s.times.slice() : [];
  if (Array.isArray(s.hourly)) for (let h = 0; h < 24; h++) for (const m of s.hourly) times.push(`${pad(h)}:${pad(m)}`);
  if (s.groups) times = (s.groups[String(ctx.krGroup || 1)] || s.groups['1'] || []).slice();
  const dur = s.durByRegion?.[region] ?? s.dur ?? 0;
  const durs = times.map((_, i) => (Array.isArray(s.durs) ? s.durs[i] ?? dur : dur));
  return { times, days: Array.isArray(s.days) ? s.days : null, durs, window: s.window ?? null, tz: s.tz || reg?.tz || 'UTC', utc: s.tz === 'UTC' };
}

function groupFromMap(list, events, region, servers, now = Date.now()) {
  const reg = servers?.regions?.[region];
  if (!reg || !Array.isArray(list) || !Array.isArray(events)) return null;
  const svc = reg.service || 'global';
  const votes = new Map();
  for (const b of list) {
    const at = Number(b?.at);
    if (!Number.isFinite(at) || at <= now || at - now > WEEK || at % 60000 !== 0) continue;
    const says = new Set();
    for (const ev of events) {
      const s = ev?.[svc];
      if (!s || !s.groups || typeof s.groups !== 'object') continue;
      const p = partsIn(at, s.tz || reg.tz || 'UTC');
      if (Array.isArray(s.days) && !s.days.includes(p.wd)) continue;
      const hm = `${pad(p.h)}:${pad(p.mi)}`;
      for (const g of Object.keys(s.groups)) if (Array.isArray(s.groups[g]) && s.groups[g].includes(hm)) says.add(g);
    }
    if (says.size === 1) { const [g] = says; (votes.get(g) || votes.set(g, new Set()).get(g)).add(at); }
    else if (says.size > 1) return null;
  }
  if (votes.size !== 1) return null;
  const [[g, times]] = [...votes];
  const group = Number(g);
  return times.size >= 2 && Number.isInteger(group) && group >= 1 && group <= 9 ? group : null;
}

function byGame(ev) {
  return !!(ev && (ev.mapList || Number.isInteger(ev.siege)));
}

function shiftOf(ev, sc, ctx) {
  return ((sc.utc ? 0 : Number(ctx.shiftHours) || 0) * 60 + (Number(ctx.adjust?.[ev.id]) || 0)) * 60000;
}

function occurrences(ev, region, from, to, ctx) {
  const sc = scheduleFor(ev, region, ctx);
  if (sc?.world) {
    const kill = ctx.kills?.[ev.code];
    const start = backOf(ev, sc, kill, ctx);
    if (start == null) return [];
    const end = start + UP_MS;
    return end > from && start < to ? [{ id: ev.id, key: `${ev.id}~${kill.next && start === kill.next ? `m${kill.next}` : kill.dead}@${start}`, start, end }] : [];
  }
  if (!sc || !sc.times.length) {
    const m = byGame(ev) ? ctx.mapTimes?.[ev.id] : null;
    if (!m || !Number.isFinite(m.at) || !Number.isFinite(m.read) || !(m.at > m.read)) return [];
    const end = m.at + (Number(ev.global?.dur) || 30) * 60000;
    return Math.max(end, m.at + 1) > from && m.at < to ? [{ id: ev.id, key: `${ev.id}~r${m.read}@${m.at}`, start: m.at, end }] : [];
  }
  const shift = shiftOf(ev, sc, ctx);
  const slack = Math.abs(shift) + DAY;
  const p0 = partsIn(from - slack, sc.tz);
  let day = Date.UTC(p0.y, p0.mo - 1, p0.d);
  const out = [];
  for (let guard = 0; guard < 800; guard++) {
    const dt = new Date(day);
    const y = dt.getUTCFullYear();
    const mo = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    if (zonedToUtc(y, mo, d, 0, 0, sc.tz) + shift > to + DAY) break;
    if (!sc.days || sc.days.includes(dt.getUTCDay())) {
      sc.times.forEach((hm, i) => {
        const [h, m] = String(hm).split(':').map(Number);
        if (!Number.isFinite(h) || !Number.isFinite(m)) return;
        const start = zonedToUtc(y, mo, d, h, m, sc.tz) + shift;
        const dur = sc.durs[i] || 0;
        const join = sc.window > 0 && (!dur || sc.window < dur);
        const end = start + (join ? sc.window : dur) * 60000;
        if (out.some((o) => o.start === start)) return;
        if (Math.max(end, start + 1) > from && start < to) out.push({ id: ev.id, key: byGame(ev) ? `${ev.id}~${start}@${start}` : `${ev.id}@${start}`, start, end, ...(join ? { join: true } : {}) });
      });
    }
    day += DAY;
  }
  const m = byGame(ev) ? ctx.mapTimes?.[ev.id] : null;
  if (m && Number.isFinite(m.at) && Number.isFinite(m.read) && m.at > m.read) {
    const durMs = (sc.durs[0] || 0) * 60000;
    const span = Math.max(durMs, 60000);
    const sched = occurrences(ev, region, m.read - DAY, m.at + durMs + DAY, { ...ctx, mapTimes: null });
    const ref = Number.isFinite(m.first) ? m.first : m.at;
    const on = sched.find((o) => Math.abs(o.start - m.at) <= 60000);
    const onFirst = sched.find((o) => Math.abs(o.start - ref) <= 60000);
    if (on && (!onFirst ? !Number.isFinite(m.first) : onFirst.start === on.start)) return out.sort((a, b) => a.start - b.start);
    const onAtRead = (o) => Number.isInteger(ev.siege) && m.at >= o.end && o.start <= m.read && Math.max(o.end, o.start + 1) > m.read && !(Number(m.ended) >= o.start - 15 * 60000);
    const near = sched.filter((o) => !onAtRead(o) && Math.max(o.end, o.start + 1) > m.read && o.start < ref + span).sort((a, b) => Math.abs(a.start - ref) - Math.abs(b.start - ref))[0];
    const gone = (o) => !onAtRead(o) && ((Math.max(o.end, o.start + 1) > m.read && o.start < m.at + span) || (near && o.start === near.start));
    const kept = out.filter((o) => !gone(o));
    const moved = near ? near.start : `r${m.read}`;
    const end = m.at + durMs;
    if (Math.max(end, m.at + 1) > from && m.at < to) kept.push({ id: ev.id, key: `${ev.id}~${moved}@${m.at}`, start: m.at, end });
    return kept.sort((a, b) => a.start - b.start);
  }
  return out.sort((a, b) => a.start - b.start);
}

function allOccurrences(events, region, from, to, ctx) {
  return events.flatMap((ev) => occurrences(ev, region, from, to, ctx)).sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
}

function resetAnchor(region, servers) {
  const svc = servers.regions?.[region]?.service || 'global';
  return svc === 'kr' ? Date.UTC(2026, 0, 6, 20, 0) : svc === 'tw' ? Date.UTC(2026, 0, 6, 21, 0) : Date.UTC(2026, 0, 7, 7, 0);
}
const dayIndex = (t, anchor) => Math.floor((t - anchor) / DAY);
const weekIndex = (t, anchor) => Math.floor((t - anchor) / WEEK);

function sameOcc(a, b) {
  if (a === b) return true;
  if (typeof a !== 'string' || typeof b !== 'string' || !a.includes('~') || !b.includes('~')) return false;
  return a.slice(0, a.lastIndexOf('@')) === b.slice(0, b.lastIndexOf('@'));
}

function dueReminders(now, events, region, ctx, reminders, state, opts = {}) {
  const lead = Math.max(1, Math.min(60, Number(opts.lead) || 5)) * 60000;
  const lookback = opts.lookback ?? 90000;
  state.sent ||= {}; state.day ||= {}; state.week ||= {}; state.occ ||= {}; state.once ||= {}; state.picks ||= {};
  const anchor = resetAnchor(region, ctx.servers);
  const due = [];
  const done = [];
  const all = lead;
  for (const ev of events) {
    const r = reminders?.[ev.id];
    if (!r || !['once', 'daily', 'weekly', 'always'].includes(r.mode) || (!r.before && !r.start)) continue;
    const lead = Number(r.lead) > 0 ? Math.min(1440, Math.round(Number(r.lead))) * 60000 : all;
    const per = (ev.world || byGame(ev)) && ctx.server ? `${ctx.server}|${ev.id}` : ev.id;
    if (r.mode === 'once' && state.once[ev.id]) {
      const k = String(state.once[ev.id]);
      let began = Number(k.slice(k.lastIndexOf('@') + 1));
      if (ev.world || byGame(ev)) { const cur = occurrences(ev, region, now - lookback - lead, now + 3 * DAY, ctx).find((o) => sameOcc(o.key, k)); if (cur) began = cur.start; }
      if (!Number.isFinite(began) || now - began > lookback) { delete state.once[ev.id]; done.push(ev.id); continue; }
    }
    const occs = occurrences(ev, region, now - lookback - lead, now + lead + 1, ctx);
    const seen = ev.world && !occs.length ? opts.back?.[ev.code] : null;
    if (seen && seen.kill && Number.isFinite(seen.at)) {
      const was = occurrences(ev, region, seen.at, seen.at + lead + 1, { ...ctx, kills: { ...ctx.kills, [ev.code]: seen.kill } })[0];
      if (was) occs.push({ ...was, seen: Math.min(was.start, seen.at) });
    }
    for (const o of occs) {
      for (const kind of ['before', 'start']) {
        if (!r[kind]) continue;
        if (o.seen && kind === 'before') continue;
        const at = kind === 'before' ? o.start - lead : o.seen ?? o.start;
        const until = kind === 'before' ? o.start : !ev.world && !o.seen && o.end > o.start ? o.end : at;
        if (at > now || now - Math.max(at, until - lookback) > lookback) continue;
        if (kind === 'before' && now >= o.start) continue;
        const sk0 = `${o.key}#${kind}`;
        const sk = per !== ev.id ? `${ctx.server}|${sk0}` : sk0;
        if (state.sent[sk]) continue;
        const picks = Array.isArray(state.picks[per]) ? state.picks[per] : state.occ[per] && Number.isFinite(state.day[per]) ? [{ key: state.occ[per], day: state.day[per], week: state.week[per] }] : [];
        const day = dayIndex(o.start, anchor), week = weekIndex(o.start, anchor);
        const pick = picks.filter((p) => (r.mode === 'weekly' ? p.week === week : p.day === day)).pop();
        const mine = sameOcc(pick ? pick.key : state.occ[per], o.key);
        if (r.mode === 'daily' && !mine && (pick || state.day[per] === day)) continue;
        if (r.mode === 'weekly' && !mine && (pick || state.week[per] === week)) continue;
        if (r.mode === 'once' && state.once[ev.id] && !sameOcc(state.once[ev.id], o.key)) continue;
        state.sent[sk] = now;
        state.occ[per] = o.key;
        if (r.mode === 'once') state.once[ev.id] = o.key;
        state.day[per] = day;
        state.week[per] = week;
        state.picks[per] = [...picks.filter((p) => p.day !== day), { key: o.key, day, week }].slice(-8);
        due.push({ id: ev.id, name: ev.name, kind, start: o.start, end: o.end, key: o.key, world: !!ev.world, ...(byGame(ev) ? { mapList: true } : {}), ...(ev.world ? { code: ev.code } : {}), ...(o.join ? { join: true } : {}) });
        if (r.mode === 'once' && (kind === 'start' || !r.start)) done.push(ev.id);
      }
    }
  }
  for (const [k, ts] of Object.entries(state.sent)) if (now - ts > 2 * DAY) delete state.sent[k];
  return { due, done };
}

module.exports = { serverInfo, asianOf, pickRegion, scheduleFor, groupFromMap, occurrences, allOccurrences, dueReminders, sameOcc, resetAnchor, dayIndex, weekIndex, allEvents, backOf, maintOf, UP_MS, DAY };
