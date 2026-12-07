'use strict';
const KINDS = {
  invite: { title: 'Party invitation', log: 'party invitation' },
  finder: { title: 'Party finder request', log: 'party finder request' },
  friend: { title: 'Friend request', log: 'friend request' },
  ready: { title: 'Ready check', log: 'ready check' },
};
const SECS = [3, 5, 8, 10, 15];
const SECS_DEFAULT = 5;
const SAME_MS = 2000;
const MOMENT_MS = 1500;
const READY = 3;
const QUEUED = 2;
const secsOf = (v) => (SECS.includes(v) ? v : SECS_DEFAULT);
const whole = (n) => Math.round(n).toLocaleString('en-US');

function sysNotice(d, o = {}) {
  const k = d && KINDS[d.kind];
  if (!k) return null;
  const name = typeof d.name === 'string' ? d.name.slice(0, 32) : '';
  const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  const server = Number.isInteger(d.server) && d.server > 0 && Number.isInteger(d.own) && d.own > 0 && d.server !== d.own ? String(o.serverName?.(d.server) || '').slice(0, 40) : '';
  const l2 = [];
  if (server) l2.push({ text: server });
  if (num(d.level)) l2.push({ key: 'Lv {n}', vals: { n: num(d.level) } });
  if (num(d.cp)) l2.push({ key: 'CP {n}', vals: { n: whole(d.cp) } });
  if (num(d.gs)) l2.push({ key: 'GS {n}', vals: { n: whole(d.gs) } });
  const title = { key: k.title };
  const place = typeof d.place === 'string' && d.place ? { text: d.place.slice(0, 60) } : '';
  return {
    id: d.kind === 'ready' ? 'sys:ready' : `sys:${d.kind}:${name}@${Number(d.server) || 0}`,
    sys: k.log, who: name, icon: 'system', ttl: secsOf(o.secs) * 1000,
    cls: Number.isInteger(d.cls) && d.cls >= 11 && d.cls <= 19 ? d.cls : 0,
    title, body: [...(name ? [{ text: name }] : []), ...l2, ...(place ? [place] : [])],
    row: { name: title, v: '', sub: place, ...(name ? { who: name, l2 } : {}) },
  };
}

class SysAlerts {
  constructor() {
    this.seen = new Map();
    this.soundAt = -Infinity;
  }
  take(d, s = {}, now = Date.now(), o = {}) {
    if (!d || !KINDS[d.kind]) return null;
    const q = Number.isInteger(d.q) && d.q > 0 ? d.q : 0;
    const qs = q ? ` (queue ${q})` : '';
    if (s[d.kind] === false || (s.show === false && s.sound === false)) return null;
    if (d.kind === 'ready' && d.stage !== READY) return d.stage === QUEUED ? { notice: null, sound: false, remove: null, log: `system alert: in a queue${qs}: its ready check is said when the match is found` } : null;
    const n = sysNotice({ ...d, own: o.own || d.own || 0 }, { secs: s.secs, serverName: o.serverName });
    const last = this.seen.get(n.id);
    if (last != null && now - last < SAME_MS) return null;
    this.seen.set(n.id, now);
    if (this.seen.size > 100) this.seen.delete(this.seen.keys().next().value);
    const show = s.show !== false;
    const sound = s.sound !== false && now - this.soundAt >= MOMENT_MS;
    if (sound) this.soundAt = now;
    const volume = Number.isFinite(s.volume) ? s.volume : 0.5;
    const log = `system alert: ${n.sys}${n.who ? ` from ${n.who}` : ''}${d.place ? ` (${d.place})` : ''}${d.kind === 'ready' ? qs : ''}`
      + `${show ? '' : ', no notice (off)'}${s.sound === false ? ', no sound (off)' : sound ? '' : ', no sound (one a moment)'}`;
    return { notice: show ? { ...n, sound, volume } : null, sound, volume, n, remove: null, log };
  }
}

module.exports = { SECS, sysNotice, SysAlerts };
