'use strict';

const clean = (x, most = 80) => String(x ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, most);

function noticeKind(id) {
  const s = String(id ?? '');
  if (s === 'cube') return 'hidden cube notice';
  if (s === 'cube:big') return 'large hidden cube notice';
  if (s.startsWith('track:test-')) return 'test node notice (Settings)';
  if (s.startsWith('track:')) return 'tracked notice';
  if (s.startsWith('test-')) return 'test reminder (Settings)';
  return 'reminder';
}

function soundLine(info, where = {}) {
  if (!info || typeof info !== 'object') return null;
  let what;
  if (info.from === 'cast') {
    const why = (Array.isArray(info.why) ? info.why : []).map((w) => clean(w, 20)).filter(Boolean).slice(0, 3);
    const who = info.test === true ? 'test Combat Assist (Settings)' : `Combat Assist: ${clean(info.boss) || 'a boss'}`;
    const h = info.hit && typeof info.hit === 'object' ? info.hit : null;
    const n = Math.round(Number(h?.n)), of = Math.round(Number(h?.of)), before = Math.round(Number(h?.before));
    const hit = n >= 1 && of >= n && of <= 99 ? `, hit ${n} of ${of}${before > 0 && before <= 1000 ? `, ${before} ms before it` : ''}` : '';
    what = `${who}: ${clean(info.name) || 'an unnamed skill'}${why.length ? ` (${why.join(', ')})` : ''}${hit}`;
  } else if (info.from === 'alert') {
    what = `Combat Assist alert: ${clean(info.name) || 'an alert'}`;
  } else if (info.from === 'system') {
    what = `system alert: ${clean(info.sys) || 'an alert'}${clean(info.name) ? ` from ${clean(info.name)}` : ''}`;
  } else if (info.from === 'notice') {
    const body = clean(info.body, 100);
    what = `${noticeKind(info.id)}: ${clean(info.title, 100) || 'no title'}${body ? ` · ${body}` : ''}`;
  } else return null;
  const how = [where.shown === true ? 'its window shown' : where.shown === false ? 'its window hidden' : null,
    where.front === true ? 'the game in front' : where.front === false ? 'the game not in front' : null].filter(Boolean);
  return `sound: ${what}${how.length ? ` [${how.join(', ')}]` : ''}`;
}

function soundBudget({ most = 30, minute = 60000, say = () => {}, later = (fn, ms) => setTimeout(fn, ms) } = {}) {
  const kinds = {};
  const over = (kind) => {
    const b = kinds[kind];
    if (b.timer) { clearTimeout(b.timer); b.timer = null; }
    if (b.over) say(`sound: ${b.over} more ${kind === 'cast' ? 'Combat Assist' : 'notice'} sounds in that minute, not written (${most} a minute at most)`);
    b.over = 0;
  };
  return {
    take(kind, now) {
      const b = (kinds[kind] ||= { at: -Infinity, n: 0, over: 0, timer: null });
      if (now - b.at > minute) { over(kind); b.at = now; b.n = 0; }
      if (++b.n <= most) return true;
      if (!b.over++) { b.timer = later(() => over(kind), Math.max(0, b.at + minute - now) + 50); b.timer?.unref?.(); }
      return false;
    },
  };
}

module.exports = { soundLine, soundBudget };
