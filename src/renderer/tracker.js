'use strict';
const { esc, applyTheme } = DM;
const t = DM.t;
const api = window.meter;
const $ = (id) => document.getElementById(id);

const ICONS = {
  ct: DM.ICONS.ct,
  gear: DM.ICONS.gear,
  close: DM.ICONS.close,
  bell: '<svg viewBox="0 0 24 24"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
};
const MODES = [['off', 'Off'], ['once', 'Next one only'], ['daily', 'Once a day'], ['weekly', 'Once a week'], ['always', 'Every time']];
const SPAN_MIN = 120, SPAN_MAX = 240;

let S = null;
let D = null;
let sel = null;
const WBMORE = '~nontime';
let wbOpen = false;
let lastRegions = '';
let fetching = null;
const EMBED = !!window.DMEmbed;

const evOf = (id) => D?.events.find((e) => e.id === id) || null;
const isShown = (e) => { const v = S?.events?.show?.[e.id]; return typeof v === 'boolean' ? v : (e.dflt ?? !e.world); };
const shown = () => (D ? D.events.filter((e) => e.on && isShown(e)) : []);
const tab = () => (D?.tabs.some(([k]) => k === S?.events?.tab) ? S.events.tab : 'next');

let timeFmt = null;
let serverFmt = null;
let dayFmt = null;
function formats() {
  const c = S?.events?.clock || 'auto';
  const o = { hour: 'numeric', minute: '2-digit' };
  const pc = c === 'auto' ? S?.pcClock : '';
  if (c === '12' || pc === '12') o.hour12 = true;
  if (c === '24' || pc === '24') o.hourCycle = 'h23';
  timeFmt = new Intl.DateTimeFormat(undefined, o);
  try { serverFmt = D?.tz ? new Intl.DateTimeFormat(undefined, { ...o, timeZone: D.tz }) : null; } catch { serverFmt = null; }
  dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
}
const hm = (ms) => timeFmt.format(new Date(ms));
function dayOf(ms, now) {
  const a = new Date(now); a.setHours(0, 0, 0, 0);
  const b = new Date(ms); b.setHours(0, 0, 0, 0);
  const d = Math.round((b - a) / 86400000);
  return d <= 0 ? '' : d === 1 ? t('tomorrow') : dayFmt.format(new Date(ms));
}
function dhm(min) {
  const d = Math.floor(min / 1440), h = Math.floor(min % 1440 / 60), m = min % 60;
  if (!d && !h) return t('{m} min', { m });
  return [d ? t('{n} d', { n: d }) : '', h ? t('{n} h', { n: h }) : '', m ? t('{n} m', { n: m }) : ''].filter(Boolean).join(' ');
}
function until(ms) {
  const m = Math.max(0, ms);
  const min = Math.floor(m / 60000);
  if (m < 60000) return t('in {s} s', { s: Math.max(1, Math.ceil(m / 1000)) });
  if (min < 10) return t('in {m}:{s}', { m: min, s: String(Math.floor(m / 1000) % 60).padStart(2, '0') });
  return t('in {time}', { time: dhm(min) });
}
function leftOf(ms) {
  return t('{time} left', { time: dhm(Math.max(1, Math.ceil(ms / 60000))) });
}
function nextOf(id, now) {
  const o = D.occ.find((x) => x.id === id && Math.max(x.end, x.start + 1) > now);
  if (o) return o;
  const n = D.next?.[id];
  return n && Math.max(n.end, n.start + 1) > now ? n : null;
}
function timesOf(id, now, n) {
  const list = D.occ.filter((x) => x.id === id && Math.max(x.end, x.start + 1) > now).slice(0, n);
  const more = D.next?.[id];
  if (!list.length && more && Math.max(more.end, more.start + 1) > now) list.push(more);
  return list;
}

function applyLook() {
  const k = Math.max(0.7, Math.min(1.6, Number(S.events?.scale) || 1));
  applyTheme(S, { alpha: String(Math.max(0.3, Math.min(1, Number(S.events?.opacity) || 0.92))), fs: k !== 1 ? `${(S.fontSize || 13) * (S.scale || 1) * k}px` : '' });
  document.documentElement.dataset.auto = S.events?.autoHeight ? '1' : '0';
  document.documentElement.dataset.bare = S.events?.style === 'text' ? '1' : '0';
  fitHeight();
  document.documentElement.dataset.ct = S.events?.clickThrough ? '1' : '0';
  $('bCt').classList.toggle('on', !!S.events?.clickThrough);
  const ctTip = t(S.events?.clickThrough ? 'Click-through is on: clicks go to the game (only these buttons take them). Click to turn it off' : 'Click-through: let clicks go to the game');
  if ($('bCt').dataset.tip !== ctTip) { $('bCt').dataset.tip = ctTip; $('bCt').setAttribute('aria-label', ctTip); }
}

function renderWhere(now) {
  if (!D) { $('where').textContent = ''; $('where')._html = ''; return; }
  const srv = serverFmt ? serverFmt.format(new Date(now)) : '';
  const same = srv === hm(now);
  const clock = srv && !same ? ` · ${t('server time {t}', { t: srv })}` : '';
  let html;
  if (D.source === 'default') html = `<b class="ask">${esc(t(D.regionName))}?</b> ${esc(t('(your server isn’t known yet: it’s set once you’re in the game)'))}`;
  else if (D.source === 'server' && D.server) html = `<b>${esc(t(D.regionName))}</b> · ${esc(D.server.name)}`;
  else html = `<b>${esc(t(D.regionName))}</b>`;
  const w = $('where');
  if (w._html !== html) { w._html = html; w.innerHTML = html; }
  const tip = (D.source === 'chosen' ? t('Region chosen in Settings > Event Tracker') : D.source === 'server' ? t('From your server: {s}', { s: D.server?.name || '' }) : t('Choose your region in Settings > Event Tracker, or log in with the meter running')) + clock;
  if (w.dataset.tip !== tip) w.dataset.tip = tip;
}

function renderTabs() {
  const cur = tab();
  $('tabs').innerHTML = (D?.tabs || []).map(([k, l]) => `<button data-tab="${esc(k)}" class="${k === cur ? 'on' : ''}">${esc(t(l))}</button>`).join('');
}

const bell = (id) => {
  const m = S.events?.reminders?.[id]?.mode;
  const on = !!m && m !== 'off';
  return `<span class="bell${on ? ' on' : ''}" data-tip="${esc(on ? t('Reminder: {m}', { m: t(MODES.find(([k]) => k === m)?.[1] || m) }) : t('No reminder'))}">${ICONS.bell}</span>`;
};

const colsBar = (first) => `<div class="cols"><span class="nm">${esc(t(first))}</span><span>${esc(t('Time'))}</span><span>${esc(t('Status'))}</span><span></span></div>`;
function renderDot(now) {
  let st = '';
  for (const e of shown()) {
    if (e.world) continue;
    const o = nextOf(e.id, now);
    if (!o) continue;
    if (o.start <= now && now < o.end) { st = 'live'; break; }
    if (o.start > now && o.start - now < 15 * 60000) st = 'soon';
  }
  const d = $('dot');
  if (d) d.className = `dot${st ? ` ${st}` : ''}`;
}
function statusOf(e, o, now) {
  if (!o) return { text: '–', cls: 'dim' };
  const live = o.start <= now && now < o.end;
  const zero = o.end <= o.start;
  const soon = !live && o.start - now < 15 * 60000;
  const join = live && e.window && now < o.start + e.window * 60000 ? o.start + e.window * 60000 - now : 0;
  const text = live ? (e.world ? t('should be up') : join ? t('{m} min to get in', { m: Math.max(1, Math.ceil(join / 60000)) }) : leftOf(o.end - now)) : zero && o.start <= now && now - o.start < 60000 ? t('now') : until(o.start - now);
  return { text, cls: live ? 'now' : soon ? 'soon' : '' };
}
function renderNext(now) {
  const rows = shown().map((e) => ({ e, o: nextOf(e.id, now) })).filter((r) => r.o).sort((a, b) => a.o.start - b.o.start || (a.e.name < b.e.name ? -1 : 1));
  if (!rows.length) return `<div class="state">${esc(t('No events known for this region.'))}</div>`;
  return `${colsBar('Event')}<div class="list">${rows.map(({ e, o }) => {
    const st = statusOf(e, o, now);
    const day = dayOf(o.start, now);
    return `<div class="ev${sel === e.id ? ' sel' : ''}" data-id="${esc(e.id)}" style="--c:${esc(e.color || '')}" data-tip="${esc(t(e.name))}">`
      + `<span class="n"><span class="sw"></span><b>${esc(t(e.name))}</b></span>`
      + `<span class="at">${day ? `${esc(day)} ` : ''}${esc(hm(o.start))}</span>`
      + `<span class="in${st.cls ? ` ${st.cls}` : ''}">${esc(st.text)}</span>${bell(e.id)}</div>`;
  }).join('')}</div>`;
}

let trackPx = 0;
let stPx = 0;
let tlView = null;
let tlFont = { fs: 13, fam: 'sans-serif' };
const textW = (() => {
  let ctx = null;
  const cache = new Map();
  return (text, em, w = 400) => {
    const font = `${w} ${tlFont.fs * em}px ${tlFont.fam}`;
    const key = `${font}|${text}`;
    let v = cache.get(key);
    if (v == null) {
      if (!ctx) ctx = document.createElement('canvas').getContext('2d');
      ctx.font = font;
      v = ctx.measureText(text).width;
      if (cache.size > 600) cache.clear();
      cache.set(key, v);
    }
    return v;
  };
})();
function renderTimeline(now, k) {
  const list = shown().filter((e) => e.tab === k || e.alsoTab === k);
  if (!list.length) return `<div class="state">${esc(t('None of these on your region’s service, or none shown.'))}</div>`;
  const cs = getComputedStyle(document.body);
  tlFont = { fs: parseFloat(cs.fontSize) || 13, fam: cs.fontFamily || 'sans-serif' };
  const W = trackPx;
  const span = (W ? Math.max(SPAN_MIN, Math.min(SPAN_MAX, Math.round(W / 1.15))) : SPAN_MAX) * 60000;
  const t0 = now - span / 8;
  const t1 = t0 + span;
  tlView = { t0, t1 };
  const x = (ms) => ((ms - t0) / (t1 - t0)) * 100;
  const px = (pct) => (pct / 100) * W;
  const pc = (p) => ((p / W) * 100).toFixed(2);
  const nowTxt = hm(now);
  const nowHalf = textW(nowTxt, 0.75, 700) / 2 + 5;
  const nowC = W ? Math.max(nowHalf, Math.min(W - nowHalf, px(x(now)))) : 0;
  const taken = W ? [[nowC - nowHalf - 1, nowC + nowHalf + 1]] : [];
  const d = new Date(t0);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60);
  const ticks = [];
  for (let tk = d.getTime(); tk <= t1; tk += 1800000) ticks.push(tk);
  const full = (tk) => !new Date(tk).getMinutes();
  const shownTicks = [];
  for (const hour of [true, false]) {
    for (const tk of ticks) {
      if (full(tk) !== hour) continue;
      if (!W) { shownTicks.push(tk); continue; }
      const c = px(x(tk)), half = textW(hm(tk), 0.75) / 2 + 2;
      if (c - half < 0 || c + half > W || taken.some(([a, b]) => c + half > a && c - half < b)) continue;
      taken.push([c - half, c + half]);
      shownTicks.push(tk);
    }
  }
  const axis = shownTicks.map((tk) => `<span class="${full(tk) ? '' : 'half'}" style="left:${x(tk).toFixed(2)}%">${esc(hm(tk))}</span>`).join('')
    + (W ? `<span class="np" style="left:${pc(nowC)}%">${esc(nowTxt)}</span>` : '');
  const grid = ticks.filter(full).map((tk) => `<i class="grid" style="left:${x(tk).toFixed(2)}%"></i>`).join('');
  const sts = [];
  const lanes = list.map((e) => {
    const n = nextOf(e.id, now);
    const wb = e.world ? bossRow(e, bossNow(e, now), now) : null;
    const st = wb ? { text: wb.status, cls: wb.cls.trim() } : statusOf(e, n, now);
    sts.push(st.text);
    const head = `<div class="lane${sel === e.id ? ' sel' : ''}" data-id="${esc(e.id)}" style="--c:${esc(e.color || '')}"><div class="ln"><span class="sw"></span><b>${esc(t(e.name))}</b>${bell(e.id)}</div>`;
    const tail = `<span class="st${st.cls ? ` ${st.cls}` : ''}">${esc(st.text)}</span></div>`;
    const occ = D.occ.filter((o) => o.id === e.id && Math.max(o.end, o.start + 1) > t0 && o.start < t1).sort((a, b) => a.start - b.start);
    if (!occ.length) {
      const day = n ? dayOf(n.start, now) : '';
      const txt = n ? t('next: {when}', { when: `${day ? `${day} ` : ''}${hm(n.start)}` }) : wb ? wb.at || (wb.st === 'unknown' ? t('No time yet') : '') : e.mapList ? t('No time yet') : t('not in the next days');
      return `${head}<div class="track"><span class="later">${esc(txt)}</span></div>${tail}`;
    }
    let free = 0;
    const marks = occ.map((o, i) => {
      const zero = o.end <= o.start;
      const a = Math.max(0, x(o.start));
      const b = zero ? a : Math.min(100, x(o.end));
      if (!zero && b <= a) return '';
      const gone = zero ? o.start < now - 60000 : o.end <= now;
      const label = esc(hm(o.start));
      const lw = W ? textW(hm(o.start), 0.72, 600) : 0;
      const A = px(a), B = px(b);
      const nextA = i + 1 < occ.length ? px(Math.max(0, x(occ[i + 1].start))) : W;
      let inside = false;
      let beside = '';
      if (W && !gone && o.start >= t0) {
        if (!zero && B - A >= lw + 8) { inside = true; free = B; }
        else if (B + 4 + lw <= Math.min(nextA - 4, W)) { beside = `<span class="bl" style="left:calc(${pc(B)}% + 4px)">${label}</span>`; free = B + 4 + lw; }
        else if (A - 4 - lw >= free + 2) { beside = `<span class="bl before" style="left:calc(${pc(A)}% - 4px)">${label}</span>`; free = Math.max(free, B); }
        else free = Math.max(free, B);
      } else free = Math.max(free, B);
      const at = `data-s="${o.start}" data-e="${o.end}"`;
      if (zero) return `<i class="mark" style="left:${a.toFixed(2)}%" ${at}></i>${beside}`;
      const cls = gone ? ' past' : o.start <= now ? ' live' : '';
      const win = e.window ? Math.min(100, (e.window * 60000 / (o.end - o.start)) * 100) : 0;
      return `<div class="blk${cls}" style="left:${a.toFixed(2)}%;width:${(b - a).toFixed(2)}%" ${at}>${win && o.start >= t0 ? `<i style="width:${win.toFixed(1)}%"></i>` : ''}${inside ? `<span>${label}</span>` : ''}</div>${beside}`;
    }).join('');
    return `${head}<div class="track">${grid}${marks}</div>${tail}`;
  }).join('');
  const need = Math.ceil(Math.max(...sts.map((s) => textW(s, 0.85, 600))) + 0.6 * tlFont.fs + 6);
  if (need > stPx || need < stPx - 12) stPx = need;
  const nowAt = (now - t0) / (t1 - t0);
  return `<div class="tl" style="--lane-st:${stPx}px"><div class="axis">${axis}</div>${lanes}<div class="now" style="left:calc(var(--lane-name) + (100% - var(--lane-name) - var(--lane-st) - 0.5em) * ${nowAt.toFixed(4)})"></div></div>`;
}
let hoverAt = null;
function showHover() {
  const tl = $('body').querySelector('.tl');
  const axis = tl?.querySelector('.axis');
  let line = tl?.querySelector('.hl');
  let read = tl?.querySelector('.hr');
  for (const el of tl?.querySelectorAll('.axis span.aside') || []) el.classList.remove('aside');
  const ar = axis?.getBoundingClientRect();
  const tr = tl?.getBoundingClientRect();
  const off = () => { line?.remove(); read?.remove(); };
  if (!tl || !hoverAt || !tlView || !ar.width || hoverAt.x < ar.left || hoverAt.x > ar.right || hoverAt.y < tr.top || hoverAt.y > tr.bottom) { off(); return; }
  const hit = document.elementsFromPoint(hoverAt.x, hoverAt.y).find((el) => el.matches?.('.blk, .mark'));
  const s = Number(hit?.dataset.s), e = Number(hit?.dataset.e);
  const tm = tlView.t0 + ((hoverAt.x - ar.left) / ar.width) * (tlView.t1 - tlView.t0);
  const text = Number.isFinite(s) ? (Number.isFinite(e) && e > s ? `${hm(s)} – ${hm(e)}` : hm(s)) : hm(tm);
  if (!line) { line = document.createElement('div'); line.className = 'hl'; tl.appendChild(line); }
  line.style.left = `${(hoverAt.x - tr.left).toFixed(1)}px`;
  if (!read) { read = document.createElement('span'); read.className = 'hr'; tl.appendChild(read); }
  if (read.textContent !== text) read.textContent = text;
  const w = read.offsetWidth;
  const cx = hoverAt.x - tr.left;
  const lo = 2, hi = tr.width - 2 - w;
  let left = Math.max(lo, Math.min(hi, cx - w / 2));
  const np = axis.querySelector('.np');
  if (np) {
    const nr = np.getBoundingClientRect();
    const a = nr.left - tr.left - 3, b = nr.right - tr.left + 3;
    if (left < b && left + w > a) {
      const right = b, leftSide = a - w;
      left = cx >= (a + b) / 2 ? (right <= hi ? right : leftSide) : (leftSide >= lo ? leftSide : right);
      left = Math.max(lo, Math.min(hi, left));
    }
  }
  read.style.left = `${left.toFixed(1)}px`;
  const rr = { l: tr.left + left - 3, r: tr.left + left + w + 3 };
  for (const el of axis.querySelectorAll('span:not(.np)')) {
    const b = el.getBoundingClientRect();
    if (b.right > rr.l && b.left < rr.r) el.classList.add('aside');
  }
}
if (!EMBED) {
  $('body').addEventListener('mousemove', (e) => { hoverAt = { x: e.clientX, y: e.clientY }; showHover(); }, { passive: true });
  $('body').addEventListener('mouseleave', () => { hoverAt = null; showHover(); });
}

const landOf = (e) => D?.lands?.[e.land] || {};
function landOrder() {
  const keys = Object.keys(D?.lands || {});
  const mine = keys.find((k) => D.lands[k].faction && D.lands[k].faction === D.server?.faction);
  return mine ? [mine, ...keys.filter((k) => k !== mine)] : keys;
}
function span(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? (m ? t('{h} h {m} m', { h, m }) : t('{h} h', { h })) : t('{m} min', { m });
}
function bossNow(e, now) {
  const k = e.kill;
  if (k && k.alive > Math.max(k.dead || 0, k.down || 0)) return { st: 'up', at: k.alive };
  if (e.back != null) return { st: e.back > now ? 'down' : 'due', at: e.back };
  if (e.maint > 0) return e.maint > now ? { st: 'maint', at: e.maint } : { st: 'due', at: e.maint, maint: true };
  return { st: 'unknown', at: 0 };
}
const RANK = { down: 0, maint: 0, up: 1, due: 2, unknown: 3 };
function bossRow(e, b, now) {
  let at = '';
  let status = '';
  let cls = '';
  let tip = '';
  if (b.st === 'down') {
    const day = dayOf(b.at, now);
    at = `${day ? `${day} ` : ''}${hm(b.at)}`;
    status = until(b.at - now);
    cls = b.at - now < 15 * 60000 ? ' soon' : '';
    tip = e.kill?.next === b.at ? t('Back at {t}', { t: hm(b.at) }) : t('Back around {t}', { t: hm(b.at) });
  } else if (b.st === 'maint') {
    const day = dayOf(b.at, now);
    status = t('after maintenance');
    cls = ' dim';
    tip = t('Back after the maintenance ({t}): every field boss is up when the servers come back', { t: `${day ? `${day} ` : ''}${hm(b.at)}` });
  } else if (b.st === 'up') {
    at = t('seen {t}', { t: hm(b.at) });
    status = t('up');
    cls = ' now';
    tip = t('Up at {t}', { t: hm(b.at) });
  } else if (b.st === 'due' && b.maint) {
    at = t('after maintenance');
    status = t('should be up');
    cls = ' dim';
    tip = t('Up again since the maintenance, unless someone killed it again');
  } else if (b.st === 'due') {
    at = hm(b.at);
    status = t('should be up');
    cls = now - b.at < (D.upMs || 1800000) ? ' now' : ' dim';
    tip = t('Back since about {t}, unless someone killed it again', { t: hm(b.at) });
  } else {
    at = '';
    status = '–';
    cls = ' dim';
    tip = t('No time yet');
  }
  return { st: b.st, at, status, cls, tip };
}

function renderWorld(now) {
  const all = (D?.events || []).filter((e) => e.world && e.on);
  if (!all.length) return `<div class="state">${esc(t('None of these on your region’s service.'))}</div>`;
  const list = all.filter(isShown);
  if (!list.length) return `<div class="state">${esc(t('No world bosses shown: choose the ones you want in Settings > Event Tracker (the gear button up here)'))}</div>`;
  const lands = landOrder();
  const idx = (e) => lands.indexOf(e.land) * 1000 + all.indexOf(e);
  const rows = list.map((e) => ({ e, b: bossNow(e, now) }))
    .sort((a, b) => RANK[a.b.st] - RANK[b.b.st] || (RANK[a.b.st] === 0 ? a.b.at - b.b.at : b.b.at - a.b.at) || idx(a.e) - idx(b.e));
  const blank = rows.filter(({ b }) => !['down', 'maint', 'up', 'due'].includes(b.st));
  const unknown = blank.length;
  const fold = unknown > 0 && unknown < rows.length;
  const note = unknown && !fold ? `<div class="wbnote">${esc(t('No time yet'))}</div>` : '';
  const more = fold ? `<div class="ev wb wbmore${wbOpen ? ' open' : ''}" data-id="${WBMORE}"><span class="n"><span class="cv">${ICONS.chev}</span><b>${esc(t('No time yet'))}</b><small>${unknown}</small></span><span class="at"></span><span class="in"></span></div>` : '';
  const shown = fold && !wbOpen ? rows.slice(0, rows.length - unknown) : rows;
  return `${colsBar('World boss')}${note}<div class="list">${shown.map(({ e, b }, i) => {
      const head = fold && i === rows.length - unknown ? more : '';
      const { at, status, cls, tip } = bossRow(e, b, now);
      return `${head}<div class="ev wb${sel === e.id ? ' sel' : ''}" data-id="${esc(e.id)}" style="--c:${esc(e.color || '')}" data-tip="${esc(`${t(e.name)} · ${t(e.area)} — ${tip}`)}">`
        + `<span class="n"><span class="sw"></span><b>${esc(t(e.name))}</b><small>${esc(t(e.area))}</small></span>`
        + `<span class="at">${esc(at)}</span><span class="in${cls}">${esc(status)}</span>${bell(e.id)}</div>`;
    }).join('')}${fold && !wbOpen ? more : ''}</div>`;
}

let bodyHtml = '';
let bodyPressed = false;
let failed = false;
function renderWaiting() {
  const body = $('body');
  const html = failed ? `<div class="state err">${esc(t('The times couldn’t be loaded'))}<div class="acts"><button class="btn" data-act="retry">${esc(t('Try again'))}</button></div></div>`
    : `<div class="state load"><b>${esc(t('Loading'))}</b><div class="lbar"><div class="lfill"></div></div></div>`;
  if (bodyHtml !== html) { body.innerHTML = html; bodyHtml = html; }
}
function renderBody(force = false, again = false) {
  if (!S) return;
  if (!D) { renderWaiting(); return; }
  const now = Date.now();
  const k = tab();
  const body = $('body');
  const html = k === 'next' ? renderNext(now) : k === 'world' ? renderWorld(now) : renderTimeline(now, k);
  renderDot(now);
  if (force || (html !== bodyHtml && !bodyPressed)) {
    const top = body.scrollTop;
    body.innerHTML = html;
    bodyHtml = html;
    body.scrollTop = EMBED && view ? view.scroll : top;
    const tr = body.querySelector('.tl .track');
    if (tr && !again) {
      const w = tr.clientWidth;
      if (w && Math.abs(w - trackPx) > 1) { trackPx = w; renderBody(true, true); return; }
    }
    if (!EMBED) showHover();
  }
  renderWhere(now);
  reportView();
  fitHeight();
}

let fitSaid = 0;
let fitRaf = 0;
let gripping = false;
function fitHeight() {
  if (EMBED || !S?.events?.autoHeight || fitRaf || gripping) return;
  fitRaf = requestAnimationFrame(() => {
    fitRaf = 0;
    if (!S?.events?.autoHeight || gripping) return;
    const body = $('body');
    const first = body.firstElementChild, last = body.lastElementChild;
    if (!first || !last) return;
    const top = first.getBoundingClientRect().top;
    const rows = body.querySelectorAll('.ev, .lane');
    const max = Math.max(3, Math.min(24, Math.round(Number(S.events?.maxRows) || 8)));
    const end = rows.length > max ? rows[max - 1].getBoundingClientRect().bottom : last.getBoundingClientRect().bottom;
    const list = Math.max(24, end - top) + (parseFloat(getComputedStyle(body).paddingBottom) || 0);
    const info = $('info');
    const infoH = info.hidden ? 0 : info.scrollHeight + 1;
    const fixed = $('head').offsetHeight + $('tabs').offsetHeight + $('foot').offsetHeight + 2;
    const h = Math.ceil(Math.max(fixed + list + infoH, infoH / 0.6));
    if (Math.abs(h - fitSaid) < 2) return;
    fitSaid = h;
    api.invoke('tracker-fit', h).then((ok) => { if (ok === false) fitSaid = 0; }).catch(() => { fitSaid = 0; });
  });
}

function renderInfo() {
  const box = $('info');
  const e = sel && evOf(sel);
  if (!e || !D || !S) { box.hidden = true; box.innerHTML = ''; reportRegions(); reportView(); return; }
  if (e.world) { renderBossInfo(e, box); return; }
  const now = Date.now();
  const times = timesOf(e.id, now, 6).map((o) => {
    if (o.start <= now && now < o.end) return `<span class="live">${esc(t('on now, until {t}', { t: hm(o.end) }))}</span>`;
    const day = dayOf(o.start, now);
    return `<b>${day ? `${esc(day)} ` : ''}${esc(hm(o.start))}</b>`;
  });
  const r = S.events?.reminders?.[e.id] || {};
  const mode = r.mode || 'off';
  box.innerHTML = infoHead(e)
    + `<div class="times">${times.length ? times.join(' · ') : esc(t('Not on your region’s service.'))}${e.utc ? ` · <span data-tip="${esc(t('Daily and weekly resets are at the same moment in every Global region'))}">${esc(t('the same moment everywhere'))}</span>` : ''}</div>`
    + irow('Remind me', `<div class="pills">${MODES.map(([k, l]) => `<button data-mode="${k}" class="${mode === k ? 'on' : ''}">${esc(t(l))}</button>`).join('')}</div>`)
    + (mode !== 'off' ? irow('When', `<div class="chips"><button data-when="before" class="${r.before !== false ? 'on' : ''}">${esc(leadText(r.lead || S.events?.lead || 5))}</button><button data-when="start" class="${r.start !== false ? 'on' : ''}">${esc(t('When it starts'))}</button></div>`) : '')
    + (mode !== 'off' && r.before !== false ? leadRow(r.lead || S.events?.lead || 5) : '')
    + (e.tab === 'bosses' || e.boss ? irow('In the tracker', `<button class="btn" data-act="hide">${esc(t('Hide this boss'))}</button>`) : '')
    + (e.boss ? dropsBlock(e) : '')
    + (e.about ? `<p>${esc(t(e.about))}</p>` : '')
    + (e.join ? `<p><b>${esc(t('How to join'))}</b>${esc(t(e.join))}</p>` : '')
    + (e.rewards ? `<p><b>${esc(t('Rewards'))}</b>${esc(t(e.rewards))}</p>` : '');
  box.hidden = false;
  reportRegions();
  reportView();
}
const infoHead = (e) => `<h3 style="--c:${esc(e.color || '')}">${drops.get(e.id)?.pic ? `<img class="bpic" src="../../assets/bosses/${esc(drops.get(e.id).pic)}.webp" alt="" draggable="false">` : '<span class="sw"></span>'}<span>${esc(t(e.name))}</span><button class="ib x" data-act="close" data-tip="${esc(t('Close'))}">${ICONS.close}</button></h3>`;
const irow = (label, html) => `<div class="row"><span data-tip="${esc(t(label))}">${esc(t(label))}</span><div class="rc">${html}</div></div>`;

const drops = new Map();
const dropsOpen = new Set();
function dropsBlock(e) {
  if (EMBED) return '';
  if (!drops.has(e.id)) {
    drops.set(e.id, undefined);
    api.invoke('tracker-drops', e.id).then((d) => { drops.set(e.id, d || null); if (sel === e.id) renderInfo(); }).catch(() => drops.set(e.id, null));
    return '';
  }
  const d = drops.get(e.id);
  if (!d) return '';
  const fold = (key, label, items) => {
    if (!items.length) return '';
    const open = dropsOpen.has(`${e.id}|${key}`);
    return `<div class="drop-sub"><button class="drop-fold" data-drops="${esc(key)}" aria-expanded="${open}">${open ? '▾' : '▸'} ${esc(label)} <span class="small">(${items.length})</span></button>${open ? setsHtml(items) : ''}</div>`;
  };
  return `<div class="drops"><b>${esc(t('Drops'))}</b>${setsHtml(d.drops)}${(d.chests || []).map((c, i) => fold(`chest${i}`, c.name, c.items)).join('')}${fold('pool', t('Shared drops'), d.pool || [])}</div>`;
}
const RARITY = { heroic: 6, unique: 5, special: 4, epic: 3, rare: 2, common: 1 };
const chanceText = (c) => (c >= 10 ? `${Math.round(c)}%` : c >= 1 ? `${Number(c.toFixed(1))}%` : `${Number(c.toFixed(2))}%`);
function setsHtml(items) {
  const rk = (x) => RARITY[String(x.r || '').toLowerCase()] || 0;
  const list = [...(items || [])].sort((a, b) => rk(b) - rk(a) || (Number.isFinite(b.c) ? b.c : -1) - (Number.isFinite(a.c) ? a.c : -1));
  if (!list.length) return '';
  return `<div class="drop-list"><div class="drop-head"><span></span><span>${esc(t('Item'))}</span><span>${esc(t('Item level'))}</span><span>${esc(t('Chance'))}</span></div>${list.map((x) => {
    const r = esc(String(x.r || 'none').toLowerCase());
    return `<div class="drop-row" data-tip="${esc([x.n, x.r ? t(x.r) : ''].filter(Boolean).join(' · '))}">`
      + (x.icon ? `<span class="drop-ic r-${r}"><img src="../../assets/items/${esc(x.icon)}.webp" alt="" draggable="false"></span>` : `<span class="drop-ic r-${r}"></span>`)
      + `<span class="dn r-${r}">${esc(x.n)}</span><span class="dl">${Number.isFinite(x.lv) ? x.lv : ''}</span><span class="dc">${Number.isFinite(x.c) ? chanceText(x.c) : ''}</span></div>`;
  }).join('')}</div>`;
}

function renderBossInfo(e, box) {
  const now = Date.now();
  const b = bossNow(e, now);
  const k = e.kill;
  const L = landOf(e);
  const fromMap = !!(k?.next && b.at === k.next);
  const known = e.respawn > 0;
  const when = (x) => `${dayOf(x, now) ? `${dayOf(x, now)} ` : ''}${hm(x)}`;
  let state;
  if (b.st === 'up') state = `<span class="live">${esc(t('Up since {t}', { t: hm(k.alive) }))}</span>`;
  else if (b.st === 'down' && fromMap) state = `<b>${esc(t('back at {t}', { t: when(b.at) }))}</b> (${esc(until(b.at - now))})`;
  else if (b.st === 'down') state = `${esc(t('Killed at {k}', { k: hm(k.dead) }))} · <b>${esc(t('back around {t}', { t: when(b.at) }))}</b> (${esc(until(b.at - now))})`;
  else if (b.st === 'maint' || b.maint) {
    const killed = !(k.next && k.down >= (k.dead || 0)) && k.dead > 0 ? `${esc(t('Killed at {k}', { k: hm(k.dead) }))} · ` : '';
    state = `${killed}<b>${esc(b.st === 'maint' ? t('back after the maintenance ({t})', { t: when(b.at) }) : t('up again since the maintenance'))}</b>`;
  }
  else if (b.st === 'due' && fromMap) state = '';
  else if (b.st === 'due') state = esc(t('Killed at {k}', { k: hm(k.dead) }));
  else state = esc(t('No time yet'));
  const r = S.events?.reminders?.[e.id] || {};
  const mode = r.mode || 'off';
  const where = [t(e.area), L.name ? (L.faction ? t('{land} ({f} lands)', { land: t(L.name), f: t(L.faction) }) : t(L.name)) : '', e.level ? t('level {n}', { n: e.level }) : ''].filter(Boolean).join(' · ');
  box.innerHTML = infoHead(e)
    + `<div class="times">${esc(where)}</div>`
    + (state ? `<div class="times">${state}</div>` : '')
    + (known || k ? irow('Timer', `${known ? `<button class="btn" data-act="killed">${esc(t('Killed just now'))}</button>` : ''}${k ? `<button class="btn" data-act="forget">${esc(t('Forget'))}</button>` : ''}`) : '')
    + (known ? irow('Comes back after', `<b class="small strong">${esc(span(e.respawn))}</b>`) : '')
    + irow('Remind me', `<div class="pills">${MODES.map(([key, l]) => `<button data-mode="${key}" class="${mode === key ? 'on' : ''}">${esc(t(l))}</button>`).join('')}</div>`)
    + (mode !== 'off' ? irow('When', `<div class="chips"><button data-when="before" class="${r.before !== false ? 'on' : ''}">${esc(leadText(r.lead || S.events?.lead || 5))}</button><button data-when="start" class="${r.start !== false ? 'on' : ''}">${esc(t('When it’s back'))}</button></div>`) : '')
    + (mode !== 'off' && r.before !== false ? leadRow(r.lead || S.events?.lead || 5) : '')
    + irow('In the tracker', `<button class="btn" data-act="hide">${esc(t('Hide this boss'))}</button>`)
    + dropsBlock(e)
    + (e.about ? `<p>${esc(t(e.about))}</p>` : '');
  box.hidden = false;
  reportRegions();
  reportView();
}

function leadText(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? (m ? t('{h} h {m} m before', { h, m }) : t('{h} h before', { h })) : t('{n} min before', { n: m });
}
const LEADS = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440];
const leadNext = (min, dir) => (dir > 0 ? (LEADS.find((v) => v > min) ?? 1440) : ([...LEADS].reverse().find((v) => v < min) ?? 1));
function leadRow(min) {
  return irow('How long before', `<span class="step"><button data-lead="-1"${min <= 1 ? ' disabled' : ''} data-tip="${esc(t('Less time before'))}" aria-label="${esc(t('Less time before'))}">−</button><b>${esc(span(min))}</b><button data-lead="1"${min >= 1440 ? ' disabled' : ''} data-tip="${esc(t('More time before'))}" aria-label="${esc(t('More time before'))}">+</button></span>`);
}

async function setReminder(id, patch) {
  const cur = S.events?.reminders?.[id] || {};
  const next = { ...patch };
  if (patch.mode && patch.mode !== 'off' && (!cur.mode || cur.mode === 'off')) {
    if (cur.before === undefined) next.before = true;
    if (cur.start === undefined) next.start = true;
  }
  S = await api.invoke('set-settings', { events: { reminders: { [id]: next } } });
  renderInfo();
  renderBody();
}

$('info').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || !sel || EMBED) return;
  if (b.dataset.act === 'close') { sel = null; renderInfo(); renderBody(); return; }
  if (b.dataset.drops) { const k = `${sel}|${b.dataset.drops}`; if (dropsOpen.has(k)) dropsOpen.delete(k); else dropsOpen.add(k); renderInfo(); return; }
  if (b.dataset.lead) {
    const cur = Number(S.events?.reminders?.[sel]?.lead) || Number(S.events?.lead) || 5;
    await setReminder(sel, { lead: leadNext(cur, Number(b.dataset.lead)) });
    return;
  }
  if (b.dataset.act === 'killed' || b.dataset.act === 'forget') {
    await api.invoke('world-boss', { id: sel, op: b.dataset.act === 'killed' ? 'now' : 'forget' }).catch(() => {});
    await refresh();
    return;
  }
  if (b.dataset.act === 'hide') {
    const id = sel;
    sel = null;
    S = await api.invoke('set-settings', { events: { show: { [id]: false } } });
    renderInfo();
    renderBody();
    return;
  }
  if (b.dataset.mode) { await setReminder(sel, { mode: b.dataset.mode }); return; }
  if (b.dataset.when) {
    const r = S.events?.reminders?.[sel] || {};
    const k = b.dataset.when;
    const other = k === 'before' ? 'start' : 'before';
    if (r[k] !== false && r[other] === false) { await setReminder(sel, { mode: 'off' }); return; }
    await setReminder(sel, { [k]: r[k] === false });
    return;
  }
});

let pressId = null;
$('body').addEventListener('mousedown', (e) => {
  const r = e.button === 0 && !EMBED ? e.target.closest('[data-id]') : null;
  pressId = r ? r.dataset.id : null;
  if (e.button === 0 && !EMBED) bodyPressed = true;
});
for (const ev of ['mouseup', 'mouseleave']) $('body').addEventListener(ev, () => { if (bodyPressed) { bodyPressed = false; setTimeout(() => renderBody(), 0); } });
window.addEventListener('blur', () => { bodyPressed = false; });
$('body').addEventListener('mouseup', (e) => {
  if (e.button === 0 && !EMBED && e.target.closest('[data-act="retry"]')) { failed = false; renderWaiting(); refresh(); return; }
  const r = e.button === 0 ? e.target.closest('[data-id]') : null;
  if (!r || r.dataset.id !== pressId) return;
  if (pressId === WBMORE) { wbOpen = !wbOpen; pressId = null; renderBody(true); return; }
  sel = sel === pressId ? null : pressId;
  pressId = null;
  renderBody();
  renderInfo();
});
$('tabs').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b || EMBED) return;
  S = await api.invoke('set-settings', { events: { tab: b.dataset.tab } });
  if (sel) { sel = null; renderInfo(); }
  renderTabs();
  $('body').scrollTop = 0;
  renderBody();
});

let view = null;
let viewSaid = '';
let viewRaf = 0;
function reportView() {
  if (EMBED || viewRaf) return;
  viewRaf = requestAnimationFrame(() => {
    viewRaf = 0;
    const v = { sel: sel || null, scroll: Math.round($('body').scrollTop), info: Math.round($('info').scrollTop), picking: false, wb: wbOpen };
    const key = JSON.stringify(v);
    if (key === viewSaid) return;
    viewSaid = key;
    api.invoke('tracker-view', v).catch(() => { viewSaid = ''; });
  });
}
if (!EMBED) {
  $('body').addEventListener('scroll', reportView, { passive: true });
  $('info').addEventListener('scroll', reportView, { passive: true });
}
function takeView(v) {
  if (!v || typeof v !== 'object') return;
  view = { sel: typeof v.sel === 'string' ? v.sel : null, scroll: Number(v.scroll) || 0, info: Number(v.info) || 0 };
  sel = view.sel;
  wbOpen = v.wb === true;
  renderBody(true);
  renderInfo();
  $('info').scrollTop = view.info;
}

$('bCt').innerHTML = ICONS.ct;
$('bSet').innerHTML = ICONS.gear;
$('bClose').innerHTML = ICONS.close;
$('bCt').onclick = async () => { S = await api.invoke('set-settings', { events: { clickThrough: !S.events?.clickThrough } }); applyLook(); reportRegions(); };
$('bSet').onclick = () => api.invoke('open-settings', 'events');
$('bClose').onclick = () => api.invoke('tracker-close');

function reportRegions() {
  const regions = [];
  for (const el of document.querySelectorAll('#btns .ib')) {
    const r = el.getBoundingClientRect();
    if (r.width && r.height) regions.push({ x: Math.max(0, r.x - 1), y: Math.max(0, r.y - 1), width: r.width + 2, height: r.height + 2 });
  }
  const key = JSON.stringify(regions);
  if (key === lastRegions) return;
  lastRegions = key;
  api.invoke('tracker-regions', regions).catch(() => { lastRegions = ''; });
}
let tlRaf = 0;
window.addEventListener('resize', () => { reportRegions(); fitSaid = 0; fitHeight(); if (!tlRaf && $('body').querySelector('.tl')) tlRaf = requestAnimationFrame(() => { tlRaf = 0; renderBody(true); }); });
let hudMode = false;
(() => {
  const held = new Set();
  const press = (id, down) => {
    if (down) { held.add(id); api.invoke('tracker-press', true).catch(() => {}); return; }
    if (!held.size) return;
    if (id == null) held.clear(); else held.delete(id);
    if (!held.size) api.invoke('tracker-press', false).catch(() => {});
  };
  document.addEventListener('pointerdown', (e) => press(e.pointerId, true), true);
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) document.addEventListener(ev, (e) => press(e.pointerId, false), true);
  window.addEventListener('blur', () => press(null, false));
  document.addEventListener('pointermove', (e) => { if (held.has(e.pointerId) && e.buttons === 0) press(e.pointerId, false); }, true);
})();
(() => {
  const g = $('grip');
  let st = null, want = null, raf = 0;
  const send = (end = false) => {
    raf = 0;
    if (!want) return;
    api.invoke('tracker-size', { ...want, ...(end ? { end: true } : {}) }).catch(() => {});
    if (end) want = null;
  };
  g.addEventListener('pointerdown', (e) => {
    try { g.setPointerCapture(e.pointerId); } catch {  }
    st = { id: e.pointerId, x: e.screenX, y: e.screenY, w: window.outerWidth, h: window.outerHeight };
    gripping = true;
    if (fitRaf) { cancelAnimationFrame(fitRaf); fitRaf = 0; }
  });
  g.addEventListener('pointermove', (e) => {
    if (!st || e.pointerId !== st.id) return;
    if (!(e.buttons & 1)) { end(); return; }
    const fit = !!S?.events?.autoHeight;
    want = { width: st.w + (e.screenX - st.x), height: fit ? st.h : st.h + (e.screenY - st.y) };
    if (!raf) raf = requestAnimationFrame(() => send());
  });
  const end = () => {
    if (!st) return;
    st = null;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    send(true);
    gripping = false;
    fitSaid = 0;
    fitHeight();
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) g.addEventListener(ev, (e) => { if (st && e.pointerId === st.id) end(); });
})();

async function refresh() {
  if (fetching) return fetching;
  fetching = api.invoke('tracker-data').then((d) => {
    if (d && Array.isArray(d.events)) { D = d; failed = false; } else if (!D) failed = true;
    formats();
    renderTabs();
    renderBody();
    renderInfo();
  }).catch(() => { if (!D) { failed = true; renderWaiting(); } }).finally(() => { fetching = null; });
  return fetching;
}

async function init() {
  await window.DMI18n?.ready;
  S = await api.invoke('get-settings');
  applyLook();
  formats();
  window.DMI18n?.apply();
  await refresh();
  reportRegions();
  api.on('piece-over', (over) => { document.documentElement.dataset.over = over ? '1' : '0'; if (!over) window.DMTip?.hide(); });
  api.on('settings', (s) => {
    const prev = S;
    S = s;
    applyLook();
    formats();
    const ev = (o) => JSON.stringify([o?.events?.region, o?.events?.krGroup, o?.lastServer]);
    if (ev(prev) !== ev(S)) refresh();
    else { renderTabs(); renderBody(); renderInfo(); }
  });
  api.on('tracker-dirty', () => refresh());
  if (EMBED) api.on('tracker-view', takeView);
  else {
    const hudSet = (m) => { hudMode = !!m?.on; document.documentElement.dataset.hud = hudMode ? '1' : '0'; };
    api.on('hud-mode', hudSet);
    api.invoke('hud-state').then(hudSet).catch(() => {});
  }
  let n = 0;
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (++n % 60 === 0) refresh();
    else renderBody();
  }, 1000);
}
init();
