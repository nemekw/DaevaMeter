'use strict';

const DAY = 86400000;
const WEEK = 7 * DAY;
const RULES = {
  nightmare: { id: 4, max: 14, add: 2, every: 'day', shared: false, label: 'Nightmare' },
  invasion: { id: 8, max: 7, add: 1, every: 'day', shared: true, label: 'Dimensional Invasion Keys' },
  awakening: { id: 80000001, max: 3, add: 3, every: 'week', shared: false, label: 'Ascension Trial' },
};

function ticketAt(rule, count, at, now, anchor) {
  const step = rule.every === 'week' ? WEEK : DAY;
  const idx = (t) => Math.floor((t - anchor) / step);
  const passed = Math.max(0, Math.min(400, idx(now) - idx(at)));
  let c = count;
  for (let i = 0; i < passed && c < rule.max; i++) c = Math.min(rule.max, c + rule.add);
  const lost = c >= rule.max ? rule.add : Math.max(0, c + rule.add - rule.max);
  return { count: c, lost, next: anchor + (idx(now) + 1) * step };
}

function lossesOf(view, anchorOf, now, current = null) {
  const out = {};
  const chars = Array.isArray(view?.chars) ? view.chars : [];
  const group = (c) => `${c.server}|${c.acct || ''}`;
  const shared = new Map();
  for (const c of chars) {
    for (const x of c.tickets || []) {
      const rule = RULES[x.key];
      if (!rule?.shared || !Number.isFinite(x.at) || !(x.at > 0)) continue;
      const k = `${group(c)}:${x.key}`;
      const was = shared.get(k);
      if (!was || x.at > was.at) shared.set(k, { count: x.count, at: x.at, owner: c.key, server: c.server, key: x.key });
    }
  }
  for (const c of chars) {
    if (c.key !== current) continue;
    for (const [k, v] of shared) if (k.startsWith(`${group(c)}:`)) v.owner = c.key;
  }
  for (const c of chars) {
    const anchor = anchorOf(c.server);
    if (!Number.isFinite(anchor)) continue;
    const list = [];
    for (const x of c.tickets || []) {
      const rule = RULES[x.key];
      if (!rule || !Number.isInteger(x.count) || x.count < 0) continue;
      if (rule.shared || !Number.isFinite(x.at) || !(x.at > 0)) continue;
      const r = ticketAt(rule, x.count, x.at, now, anchor);
      if (r.lost > 0) list.push({ key: x.key, name: rule.label, lost: r.lost, every: rule.every, next: r.next, shared: false });
    }
    for (const v of shared.values()) {
      if (v.owner !== c.key) continue;
      const rule = RULES[v.key];
      if (!Number.isInteger(v.count) || v.count < 0) continue;
      const r = ticketAt(rule, v.count, v.at, now, anchor);
      if (r.lost > 0) list.push({ key: v.key, name: rule.label, lost: r.lost, every: rule.every, next: r.next, shared: true });
    }
    if (list.length) out[c.key] = list.sort((a, b) => a.next - b.next || a.key.localeCompare(b.key));
  }
  return out;
}

module.exports = { lossesOf };
