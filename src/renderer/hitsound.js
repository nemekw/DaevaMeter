'use strict';
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.DMHitSound = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const LEAD_MAX = 1000;
  const PREP_MS = 250;
  const SAME_MS = 5;
  const LATE_MS = 60;
  const MOMENT_MS = 80;

  const leadOf = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(LEAD_MAX, Math.round(v))) : 0);

  function hitsAt(end, { later = false, land = 0, hits = null } = {}) {
    if (!Number.isFinite(end)) return [];
    if (!later || !(Number(land) > 0)) return [end];
    const hs = (Array.isArray(hits) ? hits : []).filter((h) => Number.isFinite(h) && h >= 0);
    return [...new Set(hs.length ? hs : [Number(land)])].sort((a, b) => a - b).map((h) => end + h);
  }

  function scheduler(o) {
    const { now, later, cancel = () => {}, wake = () => null, sound, say = () => {}, quiet = () => false } = o;
    const plans = new Map();
    const notes = new Set();
    const live = (e) => plans.get(e.key)?.[e.i] === e;

    function arm(e) {
      cancel(e.timer);
      e.gen++;
      e.state = 'wait';
      e.by = null;
      const gen = e.gen;
      e.timer = later(() => { e.timer = null; ready(e, gen); }, Math.max(0, e.at - PREP_MS - now()));
    }
    function ready(e, gen) {
      if (e.gen !== gen || e.state !== 'wait' || !live(e)) return;
      let w = null;
      try { w = wake(); } catch { w = null; }
      if (w && typeof w.then === 'function') { e.state = 'waking'; w.then(() => put(e, gen), () => put(e, gen)); } else put(e, gen);
    }
    function put(e, gen) {
      if (e.gen !== gen || (e.state !== 'wait' && e.state !== 'waking') || !live(e)) return;
      const t = now();
      if (t > e.at + LATE_MS || (!e.test && quiet())) { finish(e, false); return; }
      for (const n of notes) {
        if (n.at < t - MOMENT_MS) { notes.delete(n); continue; }
        if (Math.abs(n.at - e.at) < MOMENT_MS) { e.state = 'covered'; e.by = n; return; }
      }
      let h = null;
      try { h = sound(e.at, e); } catch { h = null; }
      if (!h) { finish(e, false); return; }
      e.state = 'set';
      e.handle = h;
      notes.add(e);
      e.timer = later(() => { e.timer = null; if (e.state === 'set' && live(e)) finish(e, true); }, Math.max(0, e.at - now()));
    }
    function finish(e, played) {
      cancel(e.timer);
      e.timer = null;
      e.gen++;
      e.state = 'done';
      if (played) { try { say(e); } catch {  } }
    }
    function stop(e) {
      if (e.state === 'set' && now() >= e.at) { finish(e, true); return; }
      cancel(e.timer);
      e.timer = null;
      e.gen++;
      if (e.state === 'set') {
        try { e.handle?.stop?.(); } catch {  }
        notes.delete(e);
        free(e);
      }
      if (e.state !== 'done') e.state = 'idle';
    }
    function free(n) {
      const t = now();
      for (const list of plans.values()) {
        for (const e of list) {
          if (!e || e.state !== 'covered' || e.by !== n) continue;
          if (t > e.at + LATE_MS) finish(e, false); else arm(e);
        }
      }
    }
    function set(key, ats, opt = {}) {
      const moments = Array.isArray(ats) ? ats : [];
      let list = plans.get(key);
      if (!list) plans.set(key, (list = []));
      const t = now();
      const n = moments.filter(Number.isFinite).length;
      for (let i = 0; i < Math.max(moments.length, list.length); i++) {
        const at = moments[i];
        let e = list[i];
        if (!Number.isFinite(at)) { if (e) { list[i] = null; stop(e); } continue; }
        if (!e) {
          e = list[i] = { key, i, n, at, gen: 0, state: 'idle', timer: null, by: null, handle: null, test: !!opt.test, info: opt.info };
          if (at < t) { finish(e, false); continue; }
          arm(e);
          continue;
        }
        e.n = n;
        e.info = opt.info;
        e.test = !!opt.test;
        if (e.state === 'done') continue;
        if (e.state === 'set' && t >= e.at) { finish(e, true); continue; }
        if (Math.abs(at - e.at) <= SAME_MS) continue;
        stop(e);
        if (e.state === 'done') continue;
        e.at = at;
        if (t > at + LATE_MS) { finish(e, false); continue; }
        arm(e);
      }
      while (list.length && !list[list.length - 1]) list.pop();
    }
    function drop(key) {
      const list = plans.get(key);
      if (!list) return;
      plans.delete(key);
      for (const e of list) if (e) stop(e);
    }
    function hush() {
      const t = now();
      for (const list of plans.values()) {
        for (const e of list) {
          if (!e || e.test || e.state !== 'set' || t >= e.at) continue;
          stop(e);
          finish(e, false);
        }
      }
    }
    return {
      set,
      drop,
      hush,
      keep(keys) { for (const k of [...plans.keys()]) if (!keys.has(k)) drop(k); },
      clear() { for (const k of [...plans.keys()]) drop(k); },
      list: () => [...plans.values()].flat().filter(Boolean).map((e) => ({ key: e.key, i: e.i, n: e.n, at: e.at, state: e.state })),
    };
  }

  return { LEAD_MAX, PREP_MS, SAME_MS, LATE_MS, MOMENT_MS, leadOf, hitsAt, scheduler };
});
