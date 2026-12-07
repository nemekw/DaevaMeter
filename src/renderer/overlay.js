'use strict';
const { classInfo, rowColor, fmtNum, fmtPct, fmtTime, esc, applyTheme, ICONS } = DM;
const api = window.meter;
const $ = (id) => document.getElementById(id);
const EMBED = document.documentElement.dataset.embed === '1';
const NOMIX = document.documentElement.dataset.nomix === '1';
function mixVars(hex) {
  const h = String(hex || '').replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  if (!/^[0-9a-f]{6}$/i.test(v)) return '';
  const rgb = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)).join(',');
  return `;--c62:rgba(${rgb},0.62);--c22:rgba(${rgb},0.22);--c45:rgba(${rgb},0.45)`;
}

let S = null;
let snap = null;
let popKind = null;
let hoverInteractive = false;
let lastRegions = '';
let lastCols = '';
let histKey = '';
let linkCopiedAt = 0;

const TABS = {
  damage: {
    rowOk: (r) => r.dmg > 0 || (S?.columns?.rdps === true && r.rdGave > 0),
    cols: [
      { key: 'dps', label: 'DPS', v: (r) => r.dps, f: 'num', on: (s) => s.columns.dps !== false, main: true },
      { key: 'rdps', label: 'rDPS', v: (r) => (Number.isFinite(r.rdps) ? r.rdps : null), f: 'onum', on: (s) => s.columns.rdps === true, title: 'rDPS (an estimate): damage with what party members’ buffs and debuffs added credited to whoever put them on. A support’s share reads somewhat high' },
      { key: 'cur', label: 'Now', v: (r) => r.cur, f: 'num', on: (s) => !!s.columns.current },
      { key: 'total', label: 'Total', v: (r) => r.dmg, f: 'num', on: (s) => s.columns.total !== false },
      { key: 'share', label: '%', v: (r) => r.share, f: 'pct', on: (s) => s.columns.share !== false },
      { key: 'stagger', label: 'Stagger', v: (r) => r.staggerShare || 0, f: 'pct', w: 4.4, on: (s) => !!s.showStagger, title: 'Stagger (an estimate): share of the bosses’ stagger bars each player took off' },
      {
        key: 'uptime', get label() { return DM.t('Uptime'); }, v: (r) => (Number.isFinite(r.uptime) ? r.uptime : null), f: 'opct', w: 3.6,
        on: (s) => s.columns.uptime !== false,
        title: 'Uptime: how much of the fight each player was using their skills, dodges too. Each one counts for up to 2.5 seconds; pets, and damage or healing over time, don’t count',
      },
    ],
    sorts: [['dps', 'Average DPS'], ['rdps', 'rDPS (estimate)'], ['total', 'Total damage'], ['share', 'Damage share %'], ['cur', 'Current DPS (last 5s)'], ['adps', 'Active DPS (time dealing damage)'], ['crit', 'Crit rate'], ['max', 'Biggest hit'], ['stagger', 'Stagger (estimate)'], ['uptime', 'Uptime'], ['name', 'Name']],
    sortVal: { dps: (r) => r.dps, rdps: (r) => (Number.isFinite(r.rdps) ? r.rdps : -1), total: (r) => r.dmg, share: (r) => r.share, cur: (r) => r.cur, adps: (r) => r.adps, crit: (r) => r.crit, max: (r) => r.max, stagger: (r) => r.staggerShare || 0, uptime: (r) => (Number.isFinite(r.uptime) ? r.uptime : -1) },
  },
  healing: {
    rowOk: (r) => r.heal > 0,
    cols: [
      { key: 'hps', label: 'HPS', v: (r) => r.hps, f: 'num', on: () => true, main: true },
      { key: 'total', label: 'Total', v: (r) => r.heal, f: 'num', on: (s) => s.columns.total !== false },
      { key: 'share', label: '%', v: (r) => r.healShare, f: 'pct', on: (s) => s.columns.share !== false },
      { key: 'over', label: 'Over', v: (r) => r.overPct, f: 'opct', w: 3.4, on: (s) => s.columns.overheal !== false, title: 'Overheal: how much of the direct healing landed on players who were already at full HP. Heals over time aren’t counted' },
    ],
    sorts: [['hps', 'Healing per second'], ['total', 'Total healing'], ['share', 'Healing share %'], ['over', 'Overheal %'], ['uptime', 'Uptime'], ['name', 'Name']],
    sortVal: { hps: (r) => r.hps, total: (r) => r.heal, share: (r) => r.healShare, over: (r) => r.overPct ?? -1 },
  },
  taken: {
    rowOk: (r) => r.taken > 0 || r.deaths > 0,
    cols: [
      { key: 'dtps', label: 'DTPS', v: (r) => r.dtps, f: 'num', on: () => true, main: true },
      { key: 'total', label: 'Total', v: (r) => r.taken, f: 'num', on: (s) => s.columns.total !== false },
      { key: 'deaths', label: 'Deaths', v: (r) => r.deaths, f: 'int', on: () => true },
    ],
    sorts: [['dtps', 'Damage taken per second'], ['total', 'Total damage taken'], ['deaths', 'Deaths'], ['name', 'Name']],
    sortVal: { dtps: (r) => r.dtps, total: (r) => r.taken, deaths: (r) => r.deaths },
  },
};
TABS.healing.cols.push(TABS.damage.cols.find((c) => c.key === 'uptime'));
TABS.healing.sortVal.uptime = TABS.damage.sortVal.uptime;

function arrangeColumns(cols, t) {
  const order = Array.isArray(S?.columnOrder?.[t]) ? S.columnOrder[t] : [];
  const names = S?.columnNames?.[t] || {};
  const at = (c, i) => { const k = order.indexOf(c.key); return k >= 0 ? k : 1000 + i; };
  return cols.map((c, i) => ({ c, i, n: at(c, i) })).sort((a, b) => a.n - b.n || a.i - b.i)
    .map(({ c }) => { const name = String(names[c.key] || '').trim(); return name ? { ...c, label: name, title: name } : c; });
}
const nf = () => S?.numberFormat || 'short';
const tab = () => (TABS[S?.tab] ? S.tab : 'damage');
function sortOf(t) {
  const so = S?.sortBy?.[t];
  if (so) return so;
  return { key: TABS[t].cols[0].key, asc: false };
}
function fmt(v, f) {
  if (f === 'pct') return fmtPct(v, 0);
  if (f === 'opct') return v == null ? '–' : fmtPct(v, 0);
  if (f === 'int') return v ? String(v) : '–';
  if (f === 'onum') return v == null ? '–' : fmtNum(v, nf());
  if (f === 'stat') return v ? fmtNum(v, 'full') : '–';
  return fmtNum(v, nf());
}

const glide = new DM.Glide();
const glideEls = new Map();
const GLIDE_KIND = { num: 'num', pct: 'frac', hp: 'frac', w: 'width' };
const GLIDE_FRAME = 25;
let glidePrev = null;
let glideSeen = { enc: null, snap: null, keys: new Set(), fresh: new Set() };
let glideRaf = 0;
let glideAt = 0;
let glideFrom = 0;
let glideOrder = null;
const hpText = (v) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
function glideText(v, f) {
  if (f === 'w') return `${v.toFixed(1)}%`;
  return f === 'hp' ? hpText(v) : fmt(v, f);
}
function gv(id, to, f, o) { return glide.value(id, to, GLIDE_KIND[f], o); }
let lastUpdateAt = 0;
let updateGap = 250;
function noteUpdate() {
  const now = performance.now();
  const gap = now - lastUpdateAt;
  lastUpdateAt = now;
  const expected = 1000 / Math.max(1, Math.min(20, Math.round(Number(S?.updatesPerSecond) || 4)));
  if (updateGap < expected * 0.5 || updateGap > expected * 1.8) updateGap = expected;
  if (gap > expected * 0.5 && gap < expected * 1.8) updateGap += (gap - updateGap) * 0.2;
  glide.duration = Math.round(Math.min(1300, Math.max(40, updateGap * 1.25)));
}
const GLIDE_EARLY = 6;
function glideNext(now) {
  const wait = glideAt ? GLIDE_FRAME - (now - glideAt) - GLIDE_EARLY : 0;
  if (wait <= 0) { glideRaf = requestAnimationFrame(glideFrame); return; }
  glideRaf = setTimeout(() => { glideRaf = requestAnimationFrame(glideFrame); }, wait);
}
function glideFrame(now) {
  glideRaf = 0;
  if (glideAt && now - glideAt < GLIDE_FRAME) { glideNext(now); return; }
  const dt = Math.min(1000, Math.max(0, glideAt ? now - glideAt : now - glideFrom));
  glideAt = now;
  for (const id of glide.step(dt)) {
    const b = glideEls.get(id);
    if (!b) continue;
    const g = glide.get(id);
    const s = glideText(g.v, b.f);
    if (s !== b.txt) {
      if (b.f === 'w') b.el.style.width = s;
      else b.el.textContent = s;
      b.txt = s;
    }
    if (g.v !== g.to && s === glideText(g.to, b.f)) glide.land(id);
  }
  if (glide.moving) glideNext(now);
  else glideAt = 0;
  if (glidePassed()) render();
}
function glidePassed() {
  if (!glideOrder) return false;
  let above = null;
  for (const id of glideOrder.ids) {
    const v = glide.get(id)?.v;
    if (v == null) { above = null; continue; }
    if (above != null && (glideOrder.asc ? v < above : v > above)) return true;
    above = v;
  }
  return false;
}
function setHtml(el, html) {
  if (el._html === html) return;
  el._html = html;
  el.innerHTML = html;
}
function setText(el, s) { if (el.textContent !== s) el.textContent = s; }
function glideDrawn() {
  glide.prune();
  glideEls.clear();
  for (const el of $('meter').querySelectorAll('[data-g]')) {
    const id = el.dataset.g;
    const f = el.dataset.f;
    const g = f === 'w' ? glide.get(id) : null;
    glideEls.set(id, { el, f, txt: f === 'w' ? (g ? glideText(g.v, f) : null) : el.textContent });
  }
  if (!glideRaf && glide.moving) { glideAt = 0; glideFrom = performance.now(); glideRaf = requestAnimationFrame(glideFrame); }
}

$('bCt').innerHTML = ICONS.ct;
$('bSet').innerHTML = ICONS.gear;
$('bHistory').innerHTML = ICONS.history;
$('bReset').innerHTML = ICONS.reset;
$('bMore').innerHTML = ICONS.more;
$('bClose').innerHTML = ICONS.close;
$('bLive').innerHTML = `${ICONS.back}<span>Live</span>`;

function onPress(el, fn) {
  el.addEventListener('pointerdown', (e) => {
    if (EMBED || e.button !== 0 || el.disabled) return;
    e.preventDefault();
    fn(e);
  });
}
onPress($('bCt'), () => set({ clickThrough: !S.clickThrough }));
onPress($('bSet'), () => { closePop(); api.invoke('open-settings', 'meter'); });
onPress($('bHistory'), () => togglePop('history'));
onPress($('bMore'), () => togglePop('menu'));
onPress($('bReset'), () => api.invoke('reset'));
onPress($('bClose'), () => { closePop(); api.invoke('hide'); });
onPress($('bLive'), () => api.invoke('view', null));
document.querySelectorAll('#tabs button').forEach((b) => {
  onPress(b, () => { S.tab = b.dataset.tab; api.invoke('set-settings', { tab: S.tab }); render(); });
});
$('pop').addEventListener('pointerdown', (e) => {
  const b = e.target.closest('button');
  if (EMBED || e.button !== 0 || !b?._act) return;
  e.preventDefault();
  b._act();
});
$('cols').addEventListener('pointerdown', (e) => {
  const sp = e.target.closest('span[data-k]');
  if (EMBED || e.button !== 0 || !sp || sp.classList.contains('ns')) return;
  e.preventDefault();
  const t = tab();
  const k = sp.dataset.k;
  const cur = sortOf(t);
  setSort(t, cur.key === k ? { key: k, asc: !cur.asc } : { key: k, asc: k === 'name' });
});
$('cols').addEventListener('contextmenu', (e) => { e.preventDefault(); if (!EMBED) openPop('sort'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); });
document.addEventListener('pointerdown', (e) => {
  if (!popKind || $('pop').contains(e.target)) return;
  if (e.target.closest('#bMore, #bHistory') || (e.button === 2 && e.target.closest('#cols'))) return;
  closePop();
}, true);

const CT_BUTTONS = '#bCt, #bSet, #bHistory, #bReset, #bMore, #bClose, #bLive, #notice .btn';
document.addEventListener('mousemove', (e) => {
  if (EMBED) return;
  const want = S?.clickThrough ? !!(popKind || e.target.closest(`${CT_BUTTONS}, #pop`)) : true;
  if (want !== hoverInteractive) { hoverInteractive = want; api.invoke('set-ignore-mouse').catch(() => {}); }
});
document.addEventListener('mouseleave', () => {
  if (EMBED || !hoverInteractive) return;
  hoverInteractive = false;
  api.invoke('set-ignore-mouse').catch(() => {});
});

if (!EMBED) {
  const held = new Set();
  const press = (id, down) => {
    if (down) { held.add(id); api.invoke('meter-press', true).catch(() => {}); return; }
    if (!held.size) return;
    if (id == null) held.clear(); else held.delete(id);
    if (!held.size) api.invoke('meter-press', false).catch(() => {});
  };
  document.addEventListener('pointerdown', (e) => press(e.pointerId, true), true);
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) document.addEventListener(ev, (e) => press(e.pointerId, false), true);
  window.addEventListener('blur', () => press(null, false));
  document.addEventListener('pointermove', (e) => { if (held.has(e.pointerId) && e.buttons === 0) press(e.pointerId, false); }, true);
}

(() => {
  if (EMBED) return;
  const g = $('grip');
  let st = null;
  g.addEventListener('pointerdown', (e) => {
    if (popWin) return;
    try { g.setPointerCapture(e.pointerId); } catch {  }
    st = { id: e.pointerId, x: e.screenX, y: e.screenY, w: window.outerWidth, h: window.outerHeight };
  });
  let want = null, raf = 0;
  const send = () => { raf = 0; if (want) api.invoke('overlay-size', want); want = null; };
  g.addEventListener('pointermove', (e) => {
    if (!st || e.pointerId !== st.id) return;
    if (!(e.buttons & 1)) { end(); return; }
    const dy = e.screenY - st.y;
    const size = { width: st.w + (e.screenX - st.x) };
    if (!S.autoHeight) size.height = Math.max(minMeterHeight(), st.h + dy);
    want = size;
    if (!raf) raf = requestAnimationFrame(send);
  });
  const end = () => { if (!st) return; st = null; if (raf) { cancelAnimationFrame(raf); send(); } };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) g.addEventListener(ev, (e) => { if (st && e.pointerId === st.id) end(); });
  g.addEventListener('dblclick', () => set({ autoHeight: true }));
})();

(() => {
  if (EMBED) return;
  const rowsEl = $('rows');
  let press = null;
  rowsEl.addEventListener('mousedown', (e) => {
    const r = e.button === 0 ? e.target.closest('.row[data-key]') : null;
    press = r ? { key: r.dataset.key, x: e.clientX, y: e.clientY } : null;
  });
  rowsEl.addEventListener('mouseup', (e) => {
    const p = press;
    press = null;
    if (!p || e.button !== 0) return;
    const r = e.target.closest('.row[data-key]');
    if (!r || r.dataset.key !== p.key || Math.abs(e.clientX - p.x) > 6 || Math.abs(e.clientY - p.y) > 6) return;
    if (hudMode) return;
    if (p.key === 'others') return;
    api.invoke('open-details', snap?.enc?.id, Number(p.key));
  });
})();

function togglePop(kind) { if (popKind === kind) closePop(); else openPop(kind); }
let popWin = null;
let popLift = 0;
let popQueue = Promise.resolve();
let placeQueued = false;
let revealTimer = null;
function queuePop(fn) { popQueue = popQueue.then(fn).catch(() => {}); }
function queuePlace() {
  if (placeQueued) return;
  placeQueued = true;
  queuePop(() => { placeQueued = false; return placePop(); });
}
function painted() {
  return new Promise((resolve) => {
    if (document.visibilityState === 'hidden') { resolve(); return; }
    let done = false;
    const onVis = () => { if (document.visibilityState === 'hidden') finish(); };
    const finish = () => { if (done) return; done = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); resolve(); };
    const timer = setTimeout(finish, 400);
    document.addEventListener('visibilitychange', onVis);
    requestAnimationFrame(() => requestAnimationFrame(finish));
  });
}
async function whileHidden(fn) {
  const root = document.documentElement;
  root.classList.add('moving');
  try {
    await painted();
    await fn();
    await painted();
  } finally { root.classList.remove('moving'); }
}
function pageHeight(h) {
  return new Promise((resolve) => {
    if (!(h > 0) || Math.abs(window.innerHeight - h) <= 1) { resolve(); return; }
    const finish = () => { clearTimeout(t); window.removeEventListener('resize', check); resolve(); };
    const check = () => { if (Math.abs(window.innerHeight - h) <= 1) finish(); };
    const t = setTimeout(finish, 200);
    window.addEventListener('resize', check);
  });
}
function menuHeight(kind) {
  const pop = $('pop');
  const cs = getComputedStyle(pop);
  const h = Math.ceil(pop.scrollHeight + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0));
  return kind === 'history' ? Math.min(h, 600) : h;
}
function showPopAt(top, room) {
  const pop = $('pop');
  pop.style.top = `${top}px`;
  pop.style.maxHeight = room > 0 ? `${room}px` : '';
  document.documentElement.style.setProperty('--pop-top', `${top}px`);
}
function revealPop() { clearTimeout(revealTimer); delete $('pop').dataset.placing; }

function closePop() {
  const was = popKind;
  popKind = null;
  $('pop').hidden = true;
  revealPop();
  if (!was || EMBED) return;
  const s = popWin;
  if (!s) return;
  queuePop(async () => {
    await s.ready;
    if (popWin !== s || popKind) return;
    const done = async () => {
      popWin = null;
      const r = await api.invoke('pop-state', false).catch(() => null);
      await pageHeight(r?.height);
      if (popWin) return;
      $('meter').style.height = '';
      $('meter').style.marginTop = '';
      popLift = 0;
    };
    if (popLift) await whileHidden(done);
    else {
      await painted();
      if (popWin !== s || popKind) return;
      await done();
    }
    if (s.save && !popWin) await api.invoke('overlay-size', { height: s.save }).catch(() => {});
    fitHeight();
  });
}

function openPop(kind) {
  const pop = $('pop');
  const head = $('head');
  if (EMBED) {
    popKind = kind;
    const top = head.offsetTop + head.offsetHeight + $('meter').clientTop;
    showPopAt(top, 0);
    pop.hidden = false;
    renderPop(kind);
    return;
  }
  if (!popWin) {
    const s = { id: null, meterH: Math.ceil($('meter').getBoundingClientRect().height), plan: null, menuH: 0, save: 0 };
    s.ready = api.invoke('pop-state', kind).then((r) => {
      if (r && typeof r === 'object') { s.id = r.id ?? null; if (r.meterH > 0) s.meterH = r.meterH; }
    }, () => {});
    popWin = s;
    $('meter').style.height = `${s.meterH}px`;
  } else if (kind !== popKind) {
    api.invoke('pop-state', kind);
  }
  popKind = kind;
  if (!popWin.plan) showPopAt(Math.round(head.getBoundingClientRect().bottom), 0);
  pop.dataset.placing = '1';
  clearTimeout(revealTimer);
  revealTimer = setTimeout(revealPop, 400);
  pop.hidden = false;
  renderPop(kind);
  queuePlace();
  checkFrame('menu');
}

function renderPop(kind) {
  if (kind === 'history') renderHistory(true);
  else if (kind === 'menu') renderMenu();
  else if (kind === 'sort') renderSortMenu();
}

async function placePop() {
  const s = popWin;
  if (!s || !popKind) return;
  await s.ready;
  if (popWin !== s || !popKind) return;
  const kind = popKind;
  const meter = $('meter');
  meter.style.height = `${s.meterH}px`;
  const need = {
    id: s.id,
    below: Math.round($('head').getBoundingClientRect().bottom - meter.getBoundingClientRect().top),
    menuH: menuHeight(kind),
  };
  const plan = await api.invoke('pop-place', { ...need, apply: false }).catch(() => null);
  if (popWin !== s || popKind !== kind) return;
  if (!plan) { revealPop(); return; }
  const apply = async () => {
    const r = await api.invoke('pop-place', { ...need, apply: true }).catch(() => null);
    if (popWin !== s || !r) return;
    popLift = r.lift;
    meter.style.marginTop = popLift ? `${popLift}px` : '';
    s.plan = r;
    s.menuH = need.menuH;
    showPopAt(r.lift + r.top, r.room);
  };
  if (plan.lift !== popLift) await whileHidden(apply);
  else await apply();
  if (popWin === s && popKind === kind) revealPop();
}

function ownTips() {
  if (EMBED) return;
  for (const el of document.querySelectorAll('[title]')) {
    const text = el.getAttribute('title');
    el.removeAttribute('title');
    if (text && !el.dataset.tip) el.dataset.tip = text;
  }
}
function popContentChanged() {
  ownTips();
  const s = popWin;
  if (EMBED || !s?.plan || !popKind) return;
  if (Math.abs(menuHeight(popKind) - s.menuH) > 1) queuePlace();
}
let resizePlaceTimer = null;
window.addEventListener('resize', () => {
  const s = popWin;
  if (EMBED || !s?.plan || !popKind || window.innerHeight >= s.plan.height - 1) return;
  clearTimeout(resizePlaceTimer);
  resizePlaceTimer = setTimeout(() => { if (popWin === s && popKind && window.innerHeight < s.plan.height - 1) queuePlace(); }, 80);
});

function item(label, on, fn, key = '') {
  const b = document.createElement('button');
  b.className = 'it ' + (on === true ? 'on' : on === false ? 'off' : '');
  b.innerHTML = `<span>${esc(DM.t(label))}</span>${key ? `<span class="k">${esc(key)}</span>` : ''}`;
  b._act = fn;
  return b;
}
function sep() { const d = document.createElement('div'); d.className = 'sep'; return d; }
function hd(t) { const d = document.createElement('div'); d.className = 'hd'; d.textContent = DM.t(t); return d; }

function renderMenu() {
  const pop = $('pop');
  const ct = [
    ...(snap?.viewing ? [item('Back to live', null, () => { api.invoke('view', null); closePop(); })] : []),
    item('Fight history', null, () => openPop('history')),
    item('Reset fight', null, () => { api.invoke('reset'); closePop(); }, S.hotkeys?.reset || ''),
    sep(),
  ];
  pop.replaceChildren(
    ...ct,
    item('Copy summary for chat', null, () => { copySummary(); closePop(); }),
    sep(),
    ...(S.showTabs === false ? [hd('Tab'), ...Object.keys(TABS).map((k) => item(({ damage: 'Damage', healing: 'Healing', taken: 'Taken' })[k] || k, tab() === k, () => set({ tab: k })))] : []),
    hd('Show'),
    item('My party only', S.scope !== 'all', () => set({ scope: 'party' })),
    item('Everyone nearby', S.scope === 'all', () => set({ scope: 'all' })),
    sep(),
    item('Count only boss damage in dungeons', !!S.bossOnlyDungeon, () => set({ bossOnlyDungeon: !S.bossOnlyDungeon })),
    item('Fit height to players', !!S.autoHeight, () => set({ autoHeight: !S.autoHeight })),
    sep(),
    item('Lock position', !!S.locked, () => set({ locked: !S.locked })),
    item('Click-through', !!S.clickThrough, () => set({ clickThrough: !S.clickThrough }), S.hotkeys?.clickThrough || ''),
    sep(),
    item('Event Tracker', !!S.tracker, () => { api.invoke('toggle-tracker'); closePop(); }, S.hotkeys?.tracker || ''),
    item('Interactive map', S.map?.on === true, () => { api.invoke('toggle-map'); closePop(); }, S.hotkeys?.map || ''),
    item('Character panel', S.chars?.on === true, () => { api.invoke('toggle-chars'); closePop(); }, S.hotkeys?.chars || ''),
    item('Pet Tracker', S.pets?.on !== false, () => set({ pets: { on: S.pets?.on === false } })),
    item('Boss casts tracker', S.castBar?.on !== false, () => set({ castBar: { on: S.castBar?.on === false } }), S.hotkeys?.castBar || ''),
    item('Alerts', S.alerts?.on === true, () => set({ alerts: { on: S.alerts?.on !== true } })),
    sep(),
    item('Stream Window for Discord', !!S.streamWindow, () => set({ streamWindow: !S.streamWindow })),
    item(Date.now() - linkCopiedAt < 1500 ? 'Stream Overlay link copied' : 'Copy Stream Overlay link (OBS)', null, () => {
      api.invoke('copy-stream-overlay-link').then(() => {
        linkCopiedAt = Date.now();
        if (popKind === 'menu') renderMenu();
        setTimeout(() => { if (popKind === 'menu') closePop(); }, 900);
      }, () => closePop());
    }),
    sep(),
    item('Settings…', null, () => { api.invoke('open-settings', 'meter'); closePop(); }, S.hotkeys?.settings || ''),
    item('Edit HUD layout…', null, () => { closePop(); api.invoke('hud-edit', true).catch(() => {}); }),
    item('Hide meter', null, () => { api.invoke('hide'); closePop(); }, S.hotkeys?.toggle || ''),
    item('Exit DaevaMeter', null, () => { closePop(); api.invoke('quit'); }),
  );
  popContentChanged();
}

function renderSortMenu() {
  const t = tab();
  const cur = sortOf(t);
  const pop = $('pop');
  pop.replaceChildren(hd('Sort by'), ...TABS[t].sorts.filter(([k]) => k !== 'stagger' || S.showStagger).map(([k, label]) => item(label, cur.key === k, () => {
    setSort(t, { key: k, asc: k === 'name' });
    closePop();
  })));
  popContentChanged();
}

function renderHistory(force = false) {
  const pop = $('pop');
  const list = snap?.history || [];
  const key = JSON.stringify([snap?.viewing || null, nf(), S?.historyMode || null, list.slice(0, 40)]);
  if (!force && key === histKey) return;
  histKey = key;
  const els = [hd('Fights this session')];
  const live = document.createElement('button');
  live.className = 'hi' + (!snap?.viewing ? ' cur' : '');
  live.innerHTML = `<span class="n">● Live / current fight</span>`;
  live._act = () => { api.invoke('view', null); closePop(); };
  els.push(live);
  if (!list.length) {
    const d = document.createElement('div'); d.className = 'hd'; d.style.textTransform = 'none';
    d.textContent = S?.historyMode === 'off' ? DM.t('Fight history is off (Settings > Fights).') : DM.t('No finished fights yet.');
    els.push(d);
  }
  for (const h of list.slice(0, 40)) {
    const b = document.createElement('button');
    b.className = 'hi' + (snap?.viewing === h.id ? ' cur' : '');
    const when = new Date(h.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    b.innerHTML = `<span class="n">${esc(h.name)}${h.boss ? '<span class="tag">BOSS</span>' : ''}</span><span class="d">${fmtTime(h.duration)}</span>` +
      `<span class="m">${h.location ? `${esc(h.location)} · ` : ''}${when} · ${fmtNum(h.dps, nf())} DPS · ${fmtNum(h.dmg, nf())} total</span>`;
    b._act = () => { api.invoke('view', h.id); closePop(); };
    els.push(b);
  }
  els.push(sep());
  if (list.length) els.push(item('Clear history', null, () => { api.invoke('clear-history'); api.invoke('view', null); closePop(); }));
  els.push(item('Open saved fights folder', null, () => { api.invoke('open-folder', 'fights'); closePop(); }));
  pop.replaceChildren(...els);
  popContentChanged();
}

function set(patch) {
  Object.assign(S, patch);
  api.invoke('set-settings', patch);
  if (popKind === 'menu') renderMenu();
  render();
}

function setSort(t, so) {
  S.sortBy = { ...(S.sortBy || {}), [t]: so };
  api.invoke('set-settings', { sortBy: S.sortBy });
  render();
}

let hudMode = false;
const OTHERS_COLOR = '#8b93a1';
let hudRows = false;
function hudExampleRows() {
  const base = [[15, 41200], [14, 37800], [13, 35100], [17, 21400, true], [11, 18900], [18, 9300]];
  const sum = base.reduce((a, [, d]) => a + d, 0);
  const secs = 60;
  return base.map(([cls, dps, me], i) => {
    const hps = me ? 9800 : cls === 18 ? 5200 : 0;
    return {
      key: -(i + 1), name: me ? DM.t('You') : DM.t(classInfo(cls).name), cls, isSelf: !!me,
      dmg: dps * secs, dps, cur: Math.round(dps * 1.08), adps: Math.round(dps * 1.1), share: dps / sum, crit: 0.3, max: dps * 3, staggerShare: dps / sum,
      heal: hps * secs, hps, healShare: hps / 15000, overPct: hps ? 0.15 : null,
      taken: (3000 + i * 400) * secs, dtps: 3000 + i * 400, deaths: 0,
      uptime: [0.97, 0.94, 0.91, 0.98, 0.88, 0.95][i],
      isParty: true,
      combatPower: 3200 - i * 40, equipmentPower: 152000 - i * 2100, pingLevel: 1,
    };
  });
}
function visibleRows(t, onScreen = false) {
  const def = TABS[t];
  let rows = (snap?.rows || []).filter(def.rowOk);
  hudRows = hudMode && !EMBED;
  if (hudRows) rows = hudExampleRows().filter(def.rowOk);
  const so = sortOf(t);
  if (so.key === 'name') rows.sort((a, b) => a.name.localeCompare(b.name) * (so.asc ? 1 : -1));
  else {
    const g = def.sortVal[so.key] || def.cols[0].v;
    const v = onScreen ? (r) => glide.get(`${t}|${r.key}|${so.key}`)?.v ?? g(r) : g;
    rows.sort((a, b) => (v(b) - v(a)) * (so.asc ? -1 : 1) || b.dmg - a.dmg);
  }
  return rows;
}

function displayName(r, i) {
  return r.name;
}

function groupSums(t, rows) {
  const def = TABS[t];
  const list = rows.filter((r) => r && r.others !== true);
  if (list.length < 2) return null;
  const main = def.cols[0];
  const sum = (c) => list.reduce((a, r) => a + (Number(c.v(r)) || 0), 0);
  const party = list.every((r) => r.isSelf || ('inGroup' in r ? r.inGroup : r.isParty));
  return { n: list.length, main: sum(main), sum, party };
}
function groupLine(t, rows, rowGlide) {
  if (S.showGroupTotal === false) return '';
  const g = groupSums(t, rows);
  if (!g) return '';
  const def = TABS[t];
  const main = def.cols[0];
  const tot = def.cols.find((c) => c.key === 'total');
  const how = rowGlide('group');
  const num = (key, v) => `<b data-g="${t}|group|${key}" data-f="num">${glideText(gv(`${t}|group|${key}`, v, 'num', how), 'num')}</b>`;
  return `<span class="gl-n">${esc(DM.t(g.party ? 'Party' : 'Everyone'))}</span>` +
    `<span>${num('avg', g.main / g.n)} <i>${esc(DM.t('avg {x}', { x: DM.t(main.label) }))}</i></span>` +
    `<span>${num(main.key, g.main)} <i>${esc(DM.t(main.label))}</i></span>` +
    (tot ? `<span>${num('total', g.sum(tot))} <i>${esc(DM.t('total'))}</i></span>` : '');
}

function staggerBar(b, id, how) {
  const st = S.showStaggerBar !== false && !b.dead ? b.stagger : null;
  if (!st) return '';
  const broken = st.left > 0;
  const pct = broken ? (st.length > 0 ? Math.min(1, st.left / st.length) : 1) : Math.max(0, Math.min(1, st.cur / st.max));
  const gid = `${id}${broken ? 'sb' : 'sg'}`;
  const fill = gv(gid, pct * 100, 'w', how);
  const times = st.breaks ? ` · ${st.breaks}×` : '';
  const right = broken ? `${(st.left / 1000).toFixed(1)} s${times}` : `${st.cur.toLocaleString()} / ${st.max.toLocaleString()}${times}`;
  return `<div class="sb${broken ? ' broken' : ''}"><div class="fill" data-g="${gid}" data-f="w" style="width:${glideText(fill, 'w')}"></div>` +
    `<div class="txt"><span class="n">${esc(DM.t(broken ? 'Staggered' : 'Stagger'))}</span><span>${right}</span></div></div>`;
}

function titleText(enc) {
  const loc = enc ? enc.location : snap?.status?.location;
  if (!enc) return loc || 'DaevaMeter';
  if (!loc) return enc.name;
  if (enc.hasBoss === false) return loc;
  const who = enc.name.startsWith('Combat · ') ? enc.name.slice('Combat · '.length) : enc.name;
  return `${loc} · ${who}`;
}

function render() {
  if (!S) return;
  measureTextCentre();
  const t = tab();
  const def = TABS[t];
  const hudEx = hudMode && !EMBED;
  const enc = hudEx ? null : snap?.enc;
  const cap = snap?.capture || {};
  const ctx = { enc: enc?.id ?? null, viewing: snap?.viewing ?? null, t };
  const live = !!enc?.active && !snap?.viewing;
  const newCtx = !glidePrev || ctx.enc !== glidePrev.enc || ctx.viewing !== glidePrev.viewing || ctx.t !== glidePrev.t;
  const newFight = newCtx && !!glidePrev && ctx.t === glidePrev.t && !ctx.viewing && !glidePrev.viewing && live;
  glidePrev = ctx;
  if (snap !== glideSeen.snap) {
    if (ctx.enc !== glideSeen.enc) glideSeen = { enc: ctx.enc, snap: null, keys: new Set(), fresh: new Set() };
    glideSeen.fresh = new Set((snap?.rows || []).map((r) => r.key).filter((k) => !glideSeen.keys.has(k)));
    for (const r of snap?.rows || []) glideSeen.keys.add(r.key);
    glideSeen.snap = snap;
  }
  const rowGlide = (key) => (newCtx ? (newFight ? { from: 0, restart: true } : { jump: true }) : live && glideSeen.fresh.has(key) ? { from: 0 } : {});
  const bossGlide = newCtx ? { jump: true } : {};
  document.documentElement.dataset.locked = S.locked ? '1' : '0';
  document.documentElement.dataset.frame = S.meterFrame === false && !EMBED ? '0' : '1';
  document.documentElement.dataset.style = ['compact', 'bars', 'two'].includes(S.meterStyle) ? S.meterStyle : 'classic';
  $('tabs').hidden = S.showTabs === false;
  document.documentElement.dataset.ct = S.clickThrough ? '1' : '0';
  $('bCt').classList.toggle('on', !!S.clickThrough);
  $('bCt').dataset.tip = DM.t(S.clickThrough ? 'Click-through is on: clicks go to the game (only these buttons take them). Click to turn it off' : 'Click-through: let clicks go to the game');
  document.documentElement.dataset.autoheight = S.autoHeight ? '1' : '0';
  if (lastAutoHeight === true && !S.autoHeight && !EMBED) resetFixedHeight();
  lastAutoHeight = !!S.autoHeight;
  document.documentElement.dataset.hlself = S.highlightSelf ? '1' : '0';
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));

  const dot = $('dot');
  dot.className = 'dot ' + (snap?.viewing && !hudEx ? 'hist' : enc?.active ? 'live' : cap.error ? 'bad' : '');
  setText($('title'), titleText(enc));
  $('title').dataset.tip = $('title').textContent;
  $('bossOnly').hidden = !(enc && enc.bossOnly && t === 'damage');
  $('scopeAll').hidden = S.scope !== 'all';
  setText($('timer'), enc ? fmtTime(enc.active ? enc.duration + enc.idle : enc.duration) : '');
  $('viewing').hidden = !snap?.viewing || hudEx;
  if (snap?.viewing && enc) $('viewingText').textContent = `Viewing past fight · ${new Date(enc.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

  const boss = $('boss');
  const hudBoss = hudEx
    ? [{ id: -1, name: DM.t('Boss'), hpPct: 0.62, ttk: 95000, frenzy: 201000, stagger: { cur: 4200, max: 10000, left: 0, length: 0, breaks: 1 } }] : [];
  const bosses = S.showBossBar && t === 'damage' ? (enc ? enc.bosses || [] : hudBoss) : [];
  boss.hidden = !bosses.length;
  setHtml(boss, bosses.slice(0, 2).map((b, i) => {
    const pct = b.hpPct == null ? null : b.hpPct;
    const id = `boss${Number.isFinite(b.id) ? b.id : `#${i}`}`;
    const fill = pct == null ? 0 : gv(`${id}w`, pct * 100, 'w', bossGlide);
    const hp = pct == null || b.dead ? '' : `<span data-g="${id}hp" data-f="hp">${glideText(gv(`${id}hp`, pct, 'hp', bossGlide), 'hp')}</span>`;
    const right = b.dead ? 'Defeated' : pct == null ? '' : `${hp}${b.ttk ? ' · ' + fmtTime(b.ttk) : ''}`;
    const fz = b.dead || !Number.isFinite(b.frenzy) ? ''
      : `<span class="fz${b.frenzy <= 0 ? ' now' : b.frenzy <= 30000 ? ' soon' : ''}">${esc(b.frenzy <= 0 ? DM.t('Frenzied') : DM.t('Frenzy {time}', { time: fmtTime(b.frenzy + 999) }))}</span>`;
    return `<div class="bb"><div class="fill"${pct == null ? '' : ` data-g="${id}w" data-f="w"`} style="width:${glideText(fill, 'w')}"></div>` +
      `<div class="txt"><span class="n">${esc(b.name)}</span>${fz}<span>${right}</span></div></div>` + staggerBar(b, id, bossGlide);
  }).join(''));

  let cols = def.cols.filter((c) => c.on(S));
  if (S.showCombatPower) cols.push({ key: 'cp', label: DM.t('GS'), f: 'stat', w: 3, title: 'Gear Score', v: (r) => r.combatPower });
  if (S.showEquipmentPower) cols.push({ key: 'ep', label: DM.t('CP'), f: 'stat', w: 3.6, title: 'Combat Power', v: (r) => r.equipmentPower });
  if (S.showPartyPingLevel) cols.push({ key: 'ping', label: DM.t('Ping'), f: 'ping', w: 2.4, title: 'Ping: green good, yellow fair, red poor. Your ms are in the status line', v: (r) => r });
  cols = arrangeColumns(cols, t);
  const numW = nf() === 'full' ? 5.2 : 3.9;
  const widths = cols.map((c) => c.w || (c.f === 'pct' ? 3.1 : c.f === 'int' ? 3.2 : numW));
  const tmpl = `${S.showRank ? '1.3rem ' : ''}minmax(5rem,1fr) ${widths.map(w => w + 'rem').join(' ')}`;
  const tableRem = 1.525 + 5 + (S.showRank ? 1.3 : 0) + widths.reduce((a, b) => a + b, 0) + (cols.length + (S.showRank ? 1 : 0)) * 0.5;
  $('meter').style.setProperty('--table-width', `${tableRem}rem`);
  fitColumns(tableRem, t, cols.map((c) => c.key));
  const so = sortOf(t);
  const colsEl = $('cols');
  const sortable = (k) => k === 'name' || !!def.sortVal[k];
  const colsHtml = (S.showRank ? '<span class="ns">#</span>' : '') + `<span class="nm ${so.key === 'name' ? 'on' + (so.asc ? ' asc' : '') : ''}" data-k="name">${esc(DM.t('Name'))}</span>` +
    cols.map((c) => `<span data-k="${c.key}" class="${sortable(c.key) ? (so.key === c.key ? 'on' + (so.asc ? ' asc' : '') : '') : 'ns'}"${c.title && !S.clickThrough ? ` data-tip="${esc(DM.t(c.title))}"` : ''}>${esc(c.label)}</span>`).join('');
  const colsKey = tmpl + colsHtml;
  if (colsKey !== lastCols) {
    lastCols = colsKey;
    colsEl.style.gridTemplateColumns = tmpl;
    colsEl.innerHTML = colsHtml;
  }
  colsEl.dataset.tip = S.clickThrough ? '' : DM.t('Click a column to sort · right-click for more sort options');

  const rows = visibleRows(t, true);
  const barKey = def.sortVal[so.key] ? so.key : def.cols[0].key;
  const barVal = def.sortVal[barKey] || def.cols[0].v;
  const maxBar = Math.max(1e-9, ...rows.map(barVal));
  const lim = Math.max(1, S.maxRows || 10);
  const shown = S.autoHeight ? rows.slice(0, lim) : rows;
  glideOrder = so.key === 'name' ? null : { ids: shown.map((r) => `${t}|${r.key}|${so.key}`), asc: so.asc };
  const rowTip = !S.clickThrough && !EMBED && !hudRows ? ` data-tip="${esc(DM.t('Click for skill breakdown'))}"` : '';
  const html = shown.map((r, i) => {
    const how = rowGlide(r.key);
    const oth = r.others === true;
    const color = oth ? OTHERS_COLOR : rowColor(S, r.cls, r.isSelf);
    const w = Math.max(0, Math.min(100, (barVal(r) / maxBar) * 100));
    const wid = `${t}|${r.key}|w`;
    return `<div class="row${r.isSelf ? ' self' : ''}${oth ? ' others' : ''}" data-key="${esc(String(r.key))}"${oth ? ` data-tip="${esc(DM.t('Everyone else on the boss: the HP it lost past what the meter could count (the game sends damage numbers only for you and your party)'))}"` : rowTip} style="grid-template-columns:${tmpl};--c:${color}${NOMIX ? mixVars(color) : ''}">` +
      `<div class="bar" data-g="${wid}" data-f="w" style="width:${glideText(gv(wid, w, 'w', how), 'w')}"></div>` +
      (S.showRank ? `<span class="rk">${i + 1}</span>` : '') +
      `<span class="nm">${oth ? '' : DM.classBadge(S, r.cls)}<b>${esc(oth ? DM.t('Others') : displayName(r, i))}</b>${r.deaths && t !== 'taken' ? `<span class="skull" data-tip="Deaths">✝${r.deaths}</span>` : ''}</span>` +
      cols.map((c, k) => {
        const cls = `${k === 0 ? 'v1' : 'dim'}${c.f === 'ping' ? ' pc' : ''}`;
        if (c.f === 'ping') return `<span class="${cls}">${pingCell(r)}</span>`;
        if (oth && c.v(r) == null) return `<span class="${cls}">–</span>`;
        if (c.f !== 'num' && c.f !== 'pct') return `<span class="${cls}">${fmt(c.v(r), c.f)}</span>`;
        const id = `${t}|${r.key}|${c.key}`;
        return `<span class="${cls}" data-g="${id}" data-f="${c.f}">${glideText(gv(id, c.v(r), c.f, how), c.f)}</span>`;
      }).join('') +
      '</div>';
  }).join('') + (S.autoHeight && rows.length > lim ? `<div class="more">+${rows.length - lim} more</div>` : '');
  setHtml($('rows'), html);
  const gl = groupLine(t, shown, rowGlide);
  setHtml($('grpline'), gl);
  $('grpline').hidden = !gl;
  glideDrawn();
  $('rows').onscroll = () => { $('colsViewport').scrollLeft = $('rows').scrollLeft; };
  $('colsViewport').scrollLeft = $('rows').scrollLeft;
  $('cols').hidden = !rows.length || S.showColNames === false;

  renderEmpty(rows.length, t);
  renderFooter();
  if (popKind === 'history') renderHistory();
  ownTips();
  fitHeight();
  reportRegions();
}

let fitKeys = null;
let fitOld = new Set();
function fitColumns(tableRem, t, colKeys) {
  if (EMBED) return;
  const keys = [...colKeys, S.showRank && 'rank', nf(), `s${S.scale || 1}`, `f${S.fontSize || 13}`].filter(Boolean);
  const key = JSON.stringify(keys);
  if (!fitKeys) {
    fitKeys = {};
    try {
      const saved = JSON.parse(localStorage.getItem('meterFitByTab') || 'null');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) fitKeys = saved;
      const byTab = JSON.parse(localStorage.getItem('meterColumnsByTab') || 'null');
      if (byTab && typeof byTab === 'object' && !Array.isArray(byTab)) fitOld = new Set(Object.keys(byTab));
      else if (localStorage.getItem('meterColumns')) fitOld = new Set(['damage', 'healing', 'taken']);
    } catch {  }
  }
  if (fitKeys[t] === key) return;
  let before = null;
  try { before = JSON.parse(fitKeys[t] || 'null'); } catch {  }
  fitKeys[t] = key;
  try { localStorage.setItem('meterFitByTab', JSON.stringify(fitKeys)); } catch {  }
  if (before == null && fitOld.has(t)) return;
  if (Array.isArray(before) && keys.every((k) => before.includes(k))) return;
  const px = parseFloat(getComputedStyle(document.documentElement).fontSize) || 13;
  const need = Math.ceil((tableRem + 2.5) * px) + 2;
  if (need > window.innerWidth + 1) api.invoke('overlay-size', { width: need });
}

const frameCheck = { asked: 0, why: '', ticks: 0, gap: 0, last: 0, clock: 0, gen: 0 };
function checkFrame(why) {
  if (EMBED || document.visibilityState !== 'visible') return;
  const c = frameCheck;
  if (c.asked) { if (why === 'menu') c.why = 'menu'; return; }
  const now = performance.now();
  c.asked = now; c.why = why; c.ticks = 0; c.gap = 0; c.last = now;
  c.clock = setInterval(() => { const t = performance.now(); c.ticks++; c.gap = Math.max(c.gap, t - c.last); c.last = t; }, 100);
  const gen = c.gen;
  requestAnimationFrame(() => {
    if (gen !== c.gen) return;
    clearInterval(c.clock);
    const at = performance.now();
    const wait = at - c.asked;
    const report = { wait: Math.round(wait), ticks: c.ticks, gap: Math.round(Math.max(c.gap, at - c.last)), why: c.why };
    c.asked = 0;
    if (wait >= 3000) api.invoke('frame-wait', report).catch(() => {});
  });
}
document.addEventListener('visibilitychange', () => { frameCheck.gen++; frameCheck.asked = 0; clearInterval(frameCheck.clock); });

let drawTrouble = null;
let pageReady = false;
api.on('draw-trouble', (d) => { drawTrouble = d || {}; if (pageReady) showDrawTrouble(drawTrouble); });
let noticeHeight = null;
function hideDrawTrouble() {
  const el = $('notice');
  if (el.hidden) return;
  const grown = noticeHeight != null && S && !S.autoHeight && window.innerHeight > noticeHeight && window.innerHeight <= minMeterHeight() + 1;
  el.hidden = true;
  el.innerHTML = '';
  if (grown) api.invoke('overlay-size', { height: Math.max(noticeHeight, minMeterHeight()) });
  noticeHeight = null;
  fitHeight();
  reportRegions();
}
function showDrawTrouble(d) {
  if (EMBED) return;
  const el = $('notice');
  const sec = Math.max(3, Math.round((Number(d?.worst) || 0) / 1000));
  el.innerHTML = `<b>${esc(DM.t('DaevaMeter may not work properly on this PC'))}</b>${esc(DM.t('The meter wasn’t redrawn for up to {s} seconds at a time (its numbers stood still, a menu didn’t show): the graphics card didn’t draw it in time. Drawing without it should fix this.', { s: sec }))}` +
    `<div class="acts"><button class="btn pri" data-n="fix">${esc(DM.t('Fix it (restarts DaevaMeter)'))}</button><button class="btn" data-n="later">${esc(DM.t('Not now'))}</button></div>`;
  const fix = el.querySelector('[data-n="fix"]');
  const later = el.querySelector('[data-n="later"]');
  onPress(fix, () => {
    fix.disabled = true; later.disabled = true;
    fix.textContent = DM.t('Restarting…');
    api.invoke('draw-trouble-answer', true).then((ok) => { if (!ok) hideDrawTrouble(); }, hideDrawTrouble);
  });
  onPress(later, () => { drawTrouble = null; api.invoke('draw-trouble-answer', false).catch(() => {}); hideDrawTrouble(); });
  if (el.hidden && S && !S.autoHeight) noticeHeight = window.innerHeight;
  el.hidden = false;
  fitHeight();
  reportRegions();
}

function reportRegions() {
  if (EMBED) return;
  const regions = [];
  for (const el of document.querySelectorAll(CT_BUTTONS)) {
    const r = el.getBoundingClientRect();
    if (r.width && r.height) regions.push({ x: Math.max(0, r.x - 1), y: Math.max(0, r.y - 1), width: r.width + 2, height: r.height + 2 });
  }
  const key = JSON.stringify(regions);
  if (key === lastRegions) return;
  lastRegions = key;
  api.invoke('interactive-regions', regions).catch(() => { lastRegions = ''; });
}
window.addEventListener('resize', reportRegions);
if (typeof ResizeObserver === 'function') {
  const css = document.documentElement.style;
  let raf = 0;
  const apply = () => {
    raf = 0;
    const em = parseFloat(getComputedStyle($('head')).fontSize) || 13;
    const w = $('meter').clientWidth;
    $('meter').classList.toggle('tight', w < 19 * em);
    $('meter').classList.toggle('tighter', w < 14.5 * em);
    for (const [k, v] of [['--tabs-h', $('tabs').offsetHeight], ['--foot-h', $('foot').offsetHeight], ['--head-w', $('head').offsetWidth]]) if (css.getPropertyValue(k) !== `${v}px`) css.setProperty(k, `${v}px`);
  };
  const sizes = new ResizeObserver(() => { if (!raf) raf = requestAnimationFrame(apply); });
  for (const id of ['tabs', 'foot', 'head', 'meter']) sizes.observe($(id));
}

function loadingState(nrows) {
  const cap = snap?.capture || {};
  if (!snap || (!cap.mode && !cap.error)) return true;
  if (cap.gameState === 'closed') return false;
  return cap.state !== 'locked' && !snap.enc && !nrows;
}

function emptyAction(a) {
  if (a === 'npcap') api.invoke('npcap-install').catch(() => {});
  if (a === 'restart') api.invoke('restart-capture', {});
  if (a === 'admin') api.invoke('restart-capture', { elevate: true });
  if (a === 'everyone') set({ scope: 'all' });
}

function setEmptyHtml(el, html) {
  if (el.dataset.mode === 'text' && el._html === html) return;
  el.dataset.mode = 'text';
  el._html = html;
  el.innerHTML = html;
  el.querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => emptyAction(b.dataset.a); });
  showNpcapState();
}

let npcapState = null;
api.on('npcap-progress', (st) => { npcapState = st; showNpcapState(); });
function npcapLabel(st) {
  const v = st?.version || '';
  switch (st?.phase) {
    case 'download': return `${DM.t('Downloading Npcap {version}…', { version: v })} ${Math.floor((st.progress || 0) * 100)}%`;
    case 'install': return DM.t('Npcap’s installer is open');
    case 'done': return DM.t('Npcap installed: starting capture…');
    case 'error': return DM.t('Opened npcap.com instead');
    default: return DM.t('Get Npcap');
  }
}
function showNpcapState() {
  for (const b of document.querySelectorAll('[data-a="npcap"]')) {
    b.textContent = npcapLabel(npcapState);
    b.disabled = npcapState?.phase === 'download' || npcapState?.phase === 'install';
    b.dataset.tip = npcapState?.phase === 'error' ? npcapState.error || '' : '';
  }
}

function stateOf(el, kind) {
  const cls = `empty state${kind === 'empty' ? '' : ` ${kind}`}`;
  if (el.className !== cls) el.className = cls;
}
function renderEmpty(nrows, t) {
  const el = $('empty');
  const cap = snap?.capture || {};
  if (hudRows) { el.hidden = true; el.dataset.mode = ''; el._html = null; el.innerHTML = ''; return; }
  if (cap.error && (!cap.helper || cap.failed)) {
    const npcapMissing = cap.npcap === false || /wpcap|npcap/i.test(cap.error || '');
    stateOf(el, 'err');
    setEmptyHtml(el, npcapMissing
      ? `<b>Npcap is needed to read game traffic.</b><br>${esc(DM.t('Get Npcap downloads Npcap {version} (free, the version DaevaMeter is tested with) from npcap.com and opens its installer: install it with the default options.', { version: cap.npcapTested || '' }))}` +
        `<div class="acts"><button class="btn pri" data-a="npcap">Get Npcap</button><button class="btn" data-a="restart">Restart capture</button><button class="btn" data-a="admin">Run capture as admin</button></div>`
      : `<b>Capture problem:</b> ${esc(cap.error)}<div class="acts"><button class="btn pri" data-a="restart">Restart capture</button><button class="btn" data-a="admin">Run capture as admin</button></div>`);
    el.hidden = false;
    return;
  }
  if (loadingState(nrows)) {
    stateOf(el, 'load');
    setEmptyHtml(el, `<b>${esc(DM.t('Loading'))}</b><div class="lbar"><div class="lfill"></div></div>`);
    el.hidden = false;
    return;
  }
  let html = '';
  let kind = 'wait';
  if ((!snap?.enc || (!nrows && snap?.status?.needSelf)) && cap.gameState === 'closed') html = esc(DM.t('Game not running'));
  else if (!snap?.enc || (!nrows && snap?.status?.needSelf)) html = esc(DM.t('Waiting for combat'));
  else if (!nrows) { kind = 'empty'; html = esc(DM.t(t === 'healing' ? 'No healing in this fight' : t === 'taken' ? 'No damage taken in this fight' : 'No damage yet')); }
  stateOf(el, kind);
  el.hidden = !html;
  if (html) setEmptyHtml(el, html);
  else { el.dataset.mode = ''; el._html = null; el.innerHTML = ''; }
}

function livePing() {
  return snap?.capture?.state === 'locked' && !snap?.capture?.replaying && Number.isFinite(snap?.status?.ping) && snap.status.ping >= 0 && snap.status.ping <= 2000 ? snap.status.ping : null;
}

const PING_TIPS = { 1: 'Ping: good (as the game rates it)', 2: 'Ping: fair (as the game rates it)', 3: 'Ping: poor (as the game rates it)' };
function pingCell(r) {
  if (snap?.viewing) return '–';
  const ms = r.isSelf ? livePing() : null;
  const lv = Number.isInteger(r.pingLevel) && r.pingLevel > 0 && r.pingLevel <= 255 ? Math.min(3, r.pingLevel) : 0;
  if (ms == null && !lv) return '–';
  const q = lv || (ms < 100 ? 1 : ms < 200 ? 2 : 3);
  const tip = ms != null ? DM.t('Your ping: {ms} ms', { ms: Math.round(ms) }) : DM.t(PING_TIPS[q]);
  const dot = '<svg viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4"/></svg>';
  return `<span class="ping q${q}"${S.clickThrough ? '' : ` data-tip="${esc(tip)}"`}>${dot}</span>`;
}

let appVersion = '';

function renderFooter() {
  const f = $('foot');
  f.hidden = !S.showFooter;
  if (!S.showFooter) return;
  const cap = snap?.capture || {};
  const st = snap?.status || {};
  let cls = 'wait';
  let text = 'Starting…';
  if (cap.error && (!cap.helper || cap.failed)) { cls = 'bad'; text = 'Capture offline'; }
  else if (cap.gameState === 'closed' && cap.helper) text = 'Game not running';
  else if (cap.state === 'locked' && cap.lost) text = 'Reconnecting…';
  else if (cap.state === 'locked') {
    const stale = cap.stale ?? (cap.lastEventAt && Date.now() - cap.lastEventAt > 120000);
    cls = stale ? 'wait' : 'ok';
    const ping = livePing();
    const fps = S.showFps !== true ? '' : hudRows ? ' · 144 FPS' : Number.isFinite(st.fps) && st.fps > 0 ? ` · ${Math.round(st.fps)} FPS`
      : st.fpsErr === 'admin' ? ` · ${DM.t('FPS needs admin')}` : st.fpsErr ? ` · ${DM.t('no FPS')}` : '';
    text = `Connected${ping == null ? '' : ` · ${Math.round(ping)} ms`}${fps}`;
  } else if (cap.helper && cap.mode) { text = cap.game === false ? 'Game not running' : 'Searching for game…'; }
  const ver = appVersion ? `v${esc(appVersion)}` : '';
  if (!f.querySelector(':scope > .r.ver')) f.innerHTML = '<span class="s"></span><span></span><span class="r ver"></span>';
  const [dot, status, right] = f.children;
  dot.className = `s ${cls}`;
  setHtml(status, text);
  if (right.dataset.html !== ver) { right.innerHTML = ver; right.dataset.html = ver; }
}

function rowHeight() {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row-h')) || 24;
}

function chromeHeight() {
  const m = $('meter');
  let h = 0;
  for (const el of m.children) {
    if (el.id === 'rows' || el.id === 'empty' || el.hidden) continue;
    const cs = getComputedStyle(el);
    if (cs.position === 'absolute' || cs.display === 'none') continue;
    h += el.getBoundingClientRect().height;
  }
  const cs = getComputedStyle(m);
  return h + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
}

function minMeterHeight() {
  const rowH = rowHeight();
  const empty = $('empty');
  return Math.ceil(chromeHeight() + (empty.hidden ? rowH : Math.max(rowH, empty.getBoundingClientRect().height)));
}

const FIXED_ROWS = 6;
let lastAutoHeight = null;
function resetFixedHeight() {
  requestAnimationFrame(() => {
    const colsH = $('cols').hidden ? rowHeight() * 0.8 : 0;
    const h = Math.max(minMeterHeight(), Math.ceil(chromeHeight() + colsH + FIXED_ROWS * rowHeight()));
    if (popWin) { popWin.save = h; return; }
    api.invoke('overlay-size', { height: h });
  });
}

let fitTimer = null;
function fitHeight() {
  if (EMBED || !S || popKind || popWin) return;
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    if (popKind || popWin) return;
    const m = $('meter');
    const h = Math.ceil(m.getBoundingClientRect().height);
    if (!S.autoHeight) {
      const min = minMeterHeight();
      if (window.innerHeight < min) api.invoke('overlay-size', { height: min });
      return;
    }
    if (Math.abs(h - window.innerHeight) > 1) api.invoke('overlay-size', { height: h });
  }, 16);
}

function copySummary() {
  const enc = snap?.enc;
  if (!enc) return;
  const t = tab();
  const rows = visibleRows(t);
  const def = TABS[t];
  const main = def.cols[0];
  const share = t === 'damage' ? (r) => r.share : t === 'healing' ? (r) => r.healShare : (r) => r.takenShare;
  const bosses = enc.bosses || [];
  const standing = bosses.filter((x) => !x.dead);
  const b = standing[0];
  const out = enc.outcome;
  const result = out ? (out.killed ? ` ${DM.t('killed')}` : Number.isFinite(out.hpPct) ? ` ${DM.t('at {pct}', { pct: fmtPct(out.hpPct) })}` : '') : !bosses.length ? '' : !b ? ` ${DM.t('killed')}` : Number.isFinite(b.hpPct) ? ` ${DM.t('at {pct}', { pct: fmtPct(b.hpPct) })}` : '';
  const g = groupSums(t, rows);
  const group = g ? ` | ${DM.t('Group')} ${fmtNum(g.main, 'short')} ${DM.t('avg')} ${fmtNum(g.main / g.n, 'short')}` : '';
  let s = `[DaevaMeter] ${enc.name} ${fmtTime(enc.duration)}${result}${group} | ${main.label} `;
  s += rows.filter((r) => r.others !== true).map((r, i) => `${i + 1}.${displayName(r, i)} ${fmtNum(main.v(r), 'short')} (${fmtPct(share(r))})`).join(' ');
  api.invoke('copy', s.length > 250 ? s.slice(0, 247) + '...' : s);
}

const OPTICAL_PROBE = `<div class="meter piece">
  <header class="head"><span class="title">Hx</span><span class="tag">HX</span></header>
  <nav class="tabs"><button class="on">Hx</button></nav>
  <div class="viewing"><span class="vt">Hx</span></div>
  <div class="boss"><div class="bb"><div class="txt"><span class="n">Hx</span></div></div></div>
  <div class="cols"><span>HX</span></div>
  <div class="row" style="grid-template-columns:1.3rem minmax(5rem,1fr) 3rem"><span class="rk">1</span><span class="nm"><i>HX</i><b>Hx</b><span class="skull">✝</span></span><span class="v1">1</span></div>
  <div class="empty"><button class="btn">Hx</button></div>
  <footer class="foot"><span class="s"></span><span class="ft">Hx</span></footer>
</div>
<div class="pop"><button class="it on"><span class="lb">Hx</span><span class="k">Hx</span></button><button class="hi"><span class="n">Hx</span><span class="m">Hx</span></button></div>`;
let opticalKey = '';
function measureTextCentre() {
  const key = `${getComputedStyle(document.documentElement).fontSize}|${window.devicePixelRatio}|${getComputedStyle(document.body).fontFamily}`;
  if (key === opticalKey) return;
  opticalKey = key;
  const host = document.createElement('div');
  host.className = 'optical-probe';
  host.setAttribute('aria-hidden', 'true');
  host.innerHTML = OPTICAL_PROBE;
  document.body.appendChild(host);
  try {
    const q = (sel) => host.querySelector(sel);
    const ctx = document.createElement('canvas').getContext('2d');
    const glyphs = new Map();
    const heights = (cs) => {
      const font = `${cs.fontWeight} 100px ${cs.fontFamily}`;
      if (!glyphs.has(font)) { ctx.font = font; glyphs.set(font, { cap: ctx.measureText('H').actualBoundingBoxAscent / 100, x: ctx.measureText('x').actualBoundingBoxAscent / 100 }); }
      return glyphs.get(font);
    };
    const measure = (el) => {
      const cs = getComputedStyle(el);
      const mark = document.createElement('dm-baseline');
      mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      el.appendChild(mark);
      const r = el.getBoundingClientRect();
      const base = mark.getBoundingClientRect().top;
      mark.remove();
      const n = (v) => parseFloat(v) || 0;
      const top = r.top + n(cs.borderTopWidth) + n(cs.paddingTop);
      const mid = top + (r.bottom - n(cs.borderBottomWidth) - n(cs.paddingBottom) - top) / 2;
      const fs = n(cs.fontSize);
      const g = heights(cs);
      return { base, fs, mixed: base - ((g.cap + g.x) / 4) * fs - mid, caps: base - (g.cap / 2) * fs - mid };
    };
    const vars = {};
    const px = (v) => `${Math.max(-6, Math.min(6, v)).toFixed(2)}px`;
    const em = (v) => `${Math.max(0, Math.min(1, v)).toFixed(3)}em`;
    vars['--tx-head'] = px(-measure(q('.title')).mixed);
    const name = measure(q('.row .nm b'));
    vars['--tx-row'] = px(-name.mixed);
    vars['--tx-rank'] = px(name.base - name.mixed - measure(q('.row .rk')).base);
    vars['--tx-skull'] = px(name.base - name.mixed - measure(q('.row .skull')).base);
    vars['--tx-cols'] = px(-measure(q('.cols span')).caps);
    vars['--tx-bar'] = px(-measure(q('.bb .n')).mixed);
    vars['--tx-foot'] = px(-measure(q('.foot .ft')).mixed);
    vars['--tx-view'] = px(-measure(q('.viewing .vt')).mixed);
    vars['--tx-menu'] = px(-measure(q('.pop .it .lb')).mixed);
    vars['--tx-key'] = px(-measure(q('.pop .it .k')).mixed);
    vars['--tx-hist'] = px(-measure(q('.pop .hi .n')).mixed);
    vars['--tx-hist-m'] = px(-measure(q('.pop .hi .m')).mixed);
    const pill = (nm, el, p, caps) => {
      const m = measure(el);
      const d = (caps ? m.caps : m.mixed) / m.fs;
      vars[`--${nm}-pt`] = em(p - d);
      vars[`--${nm}-pb`] = em(p + d);
    };
    pill('tab', q('.tabs button'), 0.15, false);
    pill('btn', q('.btn'), 0.3, false);
    pill('badge', q('.row .nm i'), 0.12, true);
    pill('tag', q('.head .tag'), 0.15, true);
    const g = heights(getComputedStyle(q('.row .nm b')));
    vars['--cap-h'] = `${g.cap.toFixed(3)}em`;
    vars['--x-h'] = `${g.x.toFixed(3)}em`;
    if (!(g.cap > 0.4 && g.cap < 1 && g.x > 0.3 && g.x <= g.cap)) throw new Error('unusual font');
    for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
  } catch {  } finally {
    host.remove();
  }
}
(function watchScaling() {
  const mq = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`);
  mq?.addEventListener('change', () => { measureTextCentre(); render(); watchScaling(); }, { once: true });
})();

async function init() {
  await window.DMI18n?.ready;
  S = await api.invoke('get-settings');
  applyTheme(S);
  measureTextCentre();
  snap = await api.invoke('get-snapshot');
  render();
  api.on('piece-over', (over) => { document.documentElement.dataset.over = over ? '1' : '0'; if (!over) window.DMTip?.hide(); });
  api.on('settings', (s) => {
    if (!!s.clickThrough !== !!S?.clickThrough) hoverInteractive = false;
    S = s; applyTheme(S); render();
    if (popKind === 'menu') renderMenu();
  });
  api.on('snapshot', (d) => { if (d && !Array.isArray(d.history)) d.history = snap?.history || []; noteUpdate(); snap = d; render(); checkFrame('update'); });
  api.invoke('app-version').then((v) => { appVersion = String(v || ''); renderFooter(); reportRegions(); }).catch(() => {});
  api.on('connection', (on) => { if (on) api.invoke('app-version').then((v) => { appVersion = String(v || ''); renderFooter(); }).catch(() => {}); });
  const hudSet = (m) => {
    const on = !!m?.on;
    if (on === hudMode) return;
    hudMode = on;
    document.documentElement.dataset.hud = on ? '1' : '0';
    window.DMTip?.hide();
    if (on) closePop();
    render();
  };
  if (!EMBED) {
    api.on('hud-mode', hudSet);
    api.invoke('hud-state').then(hudSet).catch(() => {});
  }
  pageReady = true;
  if (drawTrouble) showDrawTrouble(drawTrouble);
  api.on('close-pop', async (id) => {
    const s = popWin;
    if (!popKind) return;
    if (s) {
      await s.ready;
      if (popWin !== s || !popKind || (id != null && s.id != null && s.id !== id)) return;
    }
    closePop();
  });
  setInterval(() => { if (snap?.enc?.active) setText($('timer'), fmtTime(snap.enc.duration + snap.enc.idle)); }, 1000);
}
init();
