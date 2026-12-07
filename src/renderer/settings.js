'use strict';
const { esc, applyTheme, t, PETS, UI, PICK } = DM;
const api = window.meter;
const $ = (id) => document.getElementById(id);
let S = null;
let snap = null;

const get = (path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), S);
function patchFor(path, value) {
  const keys = path.split('.');
  const out = {};
  let o = out;
  keys.forEach((k, i) => { if (i === keys.length - 1) o[k] = value; else { o[k] = {}; o = o[k]; } });
  return out;
}
async function set(path, value) {
  S = await api.invoke('set-settings', patchFor(path, value));
  applyTheme(S, { solid: true, noScale: true, rest: true });
  if (/^(columns|showStagger|showCombatPower|showEquipmentPower|showPartyPingLevel)\b/.test(path)) redrawColumns();
}
function setFrom(path, value) {
  if (path === 'ring.on' && value === true) return api.invoke('set-settings', { ring: { on: true, follow: true } }).then((s) => { S = s; applyTheme(S, { solid: true, noScale: true, rest: true }); syncControls(); });
  return set(path, value);
}

const explain = (title) => (title ? `<span class="fx" role="tooltip">${esc(t(title))}</span>` : '');
let fxN = 0;
function describeRows(root) {
  for (const row of root.querySelectorAll('.f')) {
    const b = row.querySelector('.lb b[title]');
    if (!b) continue;
    let fx = row.querySelector('.lb .fx');
    if (!fx) { fx = document.createElement('span'); fx.className = 'fx'; fx.setAttribute('role', 'tooltip'); fx.textContent = b.title; row.querySelector('.lb').appendChild(fx); }
    if (!fx.id) fx.id = `fx${++fxN}`;
    for (const c of row.querySelectorAll('input, select, button, textarea')) {
      const ids = (c.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
      if (!ids.includes(fx.id)) c.setAttribute('aria-describedby', [...ids, fx.id].join(' '));
    }
  }
}
let describeWatch = null;
function describeLater(root) {
  if (describeWatch || typeof MutationObserver !== 'function') return;
  let queued = false;
  describeWatch = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; describeRows(root); });
  });
  describeWatch.observe(root, { childList: true, subtree: true });
}
const allNone = (attr, allTip, noneTip) => UI.allNone(attr, { all: t('All'), none: t('None'), allTip: t(allTip), noneTip: t(noneTip) });
function syncAllNone(attr, toAdd, toTake) {
  for (const b of document.querySelectorAll(`[${attr}]`)) b.disabled = b.dataset.on === '1' ? !toAdd : !toTake;
}
function field(label, hint, ctl, title = '') {
  return `<div class="f"><div class="lb"><b${title ? ` title="${esc(t(title))}"` : ''}>${esc(t(label))}</b>${hint ? `<small>${esc(t(hint))}</small>` : ''}${explain(title)}</div><div class="ctl">${ctl}</div></div>`;
}
function wideField(label, hint, ctl, title = '') {
  return `<div class="f wide"><div class="lb"><b${title ? ` title="${esc(t(title))}"` : ''}>${esc(t(label))}</b>${hint ? `<small>${esc(t(hint))}</small>` : ''}${explain(title)}</div><div class="ctl left">${ctl}</div></div>`;
}
const choose = (path, opts) => `<select data-pl="${path}">${opts.map(([v, l]) => `<option value="${esc(String(v))}" ${String(get(path)) === String(v) ? 'selected' : ''}>${esc(t(l))}</option>`).join('')}</select>`;
const colorControl = (key, fallback) => `<input type="color" aria-label="${esc(key)} color picker" data-color="${key}" value="${esc(get(key) || fallback)}"><input type="text" class="hex" aria-label="${esc(key)} HEX" data-hex="${key}" value="${esc(get(key) || fallback)}" maxlength="7" pattern="#[0-9A-Fa-f]{6}" spellcheck="false">`;
const sw = (path, o = {}) => UI.sw(`data-sw="${path}"`, o.not ? !get(path) : !!get(path), o);
const range = (path, min, max, step, fmt = (v) => v) => UI.range(`data-rg="${path}"`, { min, max, step, value: get(path), shown: fmt(get(path)), fmt: Object.keys(fmts).find((k) => fmts[k] === fmt) || '' });
const whenOn = (when) => String(when).split('|').some((g) => g.split('&').every((w) => get(w) === true));
const dep = (when, html) => `<div class="mmpart subrows" data-when="${when}"${whenOn(when) ? '' : ' hidden'}>${html}</div>`;
const depIs = (when, is, html) => `<div class="mmpart subrows" data-when="${when}" data-is="${is}"${String(get(when)) === is ? '' : ' hidden'}>${html}</div>`;
const depAny = (whens, html) => `<div class="mmpart" data-when="${whens.join('|')}"${whenOn(whens.join('|')) ? '' : ' hidden'}>${html}</div>`;
const partHidden = (p) => (p.dataset.is != null ? String(get(p.dataset.when)) !== p.dataset.is : !whenOn(p.dataset.when));
const soundRows = (key, test, tip, more = '') => field('Sound', '', `${sw(`${key}.sound`)}<button class="btn" data-act="${test}">${esc(t('Test'))}</button>`, tip)
  + dep(`${key}.sound`, field('Volume', '', range(`${key}.volume`, 0, 1, 0.05, pct))
  + soundFile({ testnotice: 'notice', testtrack: 'track', testcast: 'cast', testsys: 'system' }[test], `${key}.volume`) + more);
const alertSound = (key, test, kind) => field('Sound', '', `${sw(`alerts.${key}`)}<button class="btn" data-act="${test}">${esc(t('Test'))}</button>`) + dep(`alerts.${key}`, soundFile(kind, 'alerts.volume'));
function soundFile(kind, vol) {
  const own = S.sounds?.[kind];
  return field('Sound file', '', `<span class="sfile" data-sfile="${kind}"${own ? ` title="${esc(own.name)}"` : ''}>${esc(own?.name || t('Built-in'))}</span><button class="btn" data-act="soundpick" data-kind="${kind}" data-vol="${vol}">${esc(t('Choose'))}</button><button class="btn" data-act="soundclear" data-kind="${kind}"${own ? '' : ' hidden'}>${esc(t('Built-in'))}</button>`);
}
async function soundAct(a, kind, b) {
  if (a === 'soundclear') { await api.invoke('sound-clear', kind).catch(() => {}); return; }
  b.disabled = true;
  try {
    const r = await api.invoke('sound-pick', kind).catch(() => null);
    if (!r) return;
    if (r.error) { soundSay(kind, r.error === 'big' ? 'Too big: 5 MB at most' : 'That file can’t be played'); return; }
    let buf = null;
    try { buf = await DM.ownSound.decode(r.bytes); } catch { buf = null; }
    if (!buf || !(buf.duration > 0)) { soundSay(kind, 'That file can’t be played'); return; }
    if (!await api.invoke('sound-use', kind, { name: r.name, bytes: DM.ownSound.wavOf(buf) }).catch(() => false)) { soundSay(kind, 'Couldn’t keep that file'); return; }
    const vol = get(b.dataset.vol);
    try {
      const ac = new AudioContext();
      const len = DM.ownSound.playBuf(buf, vol ?? 0.5, ac);
      setTimeout(() => { ac.close().catch(() => {}); }, (len + 1) * 1000);
    } catch {  }
  } finally { b.disabled = false; }
}
function soundSay(kind, msg) {
  const el = document.querySelector(`[data-sfile="${kind}"]`);
  if (!el) return;
  el.textContent = t(msg);
  el.classList.add('bad');
  clearTimeout(el.dmSay);
  el.dmSay = setTimeout(() => { el.classList.remove('bad'); syncSoundFiles(); }, 3500);
}
function syncSoundFiles() {
  document.querySelectorAll('[data-sfile]').forEach((el) => {
    if (el.classList.contains('bad')) return;
    const own = S.sounds?.[el.dataset.sfile];
    el.textContent = own?.name || t('Built-in');
    if (own) el.title = own.name; else el.removeAttribute('title');
  });
  document.querySelectorAll('[data-act="soundclear"]').forEach((b) => { b.hidden = !S.sounds?.[b.dataset.kind]; });
}
const pills = (path, opts, num = false) => UI.seg(`data-pl="${path}"`, opts.map(([v, l]) => [v, t(l)]), get(path), { num });
const tgs = (list, own = []) => UI.chips(list.filter(([path]) => !own.includes(path)).map(([path, l]) => [DM.showAttr(path, get), t(l), !!get(path)]));
const METER_COLUMNS = {
  damage: [['dps', 'DPS', () => S.columns?.dps !== false], ['rdps', 'rDPS', () => S.columns?.rdps === true], ['cur', 'Now', () => !!S.columns?.current], ['total', 'Total', () => S.columns?.total !== false], ['share', '%', () => S.columns?.share !== false], ['stagger', 'Stagger', () => !!S.showStagger], ['uptime', 'Uptime', () => S.columns?.uptime !== false]],
  healing: [['hps', 'HPS', () => true], ['total', 'Total', () => S.columns?.total !== false], ['share', '%', () => S.columns?.share !== false], ['over', 'Over', () => S.columns?.overheal !== false], ['uptime', 'Uptime', () => S.columns?.uptime !== false]],
  taken: [['dtps', 'DTPS', () => true], ['total', 'Total', () => S.columns?.total !== false], ['deaths', 'Deaths', () => true]],
};
const PLAYER_COLUMNS = [['cp', 'GS', () => !!S.showCombatPower], ['ep', 'CP', () => !!S.showEquipmentPower], ['ping', 'Ping', () => !!S.showPartyPingLevel]];
const columnsOf = (tab) => [...METER_COLUMNS[tab], ...PLAYER_COLUMNS];
let colTab = null;
function columnOrderOf(tab) {
  const all = columnsOf(tab).map(([k]) => k);
  const set = (Array.isArray(S.columnOrder?.[tab]) ? S.columnOrder[tab] : []).filter((k) => all.includes(k));
  return [...new Set([...set, ...all])];
}
const columnLabel = (tab, k) => String(S.columnNames?.[tab]?.[k] || '').trim() || t(columnsOf(tab).find(([c]) => c === k)[1]);
function columnsEditor() {
  colTab ||= ['damage', 'healing', 'taken'].includes(S.tab) ? S.tab : 'damage';
  const on = Object.fromEntries(columnsOf(colTab).map(([k, , isOn]) => [k, isOn()]));
  const shown = columnOrderOf(colTab).filter((k) => on[k]);
  const tabs = [['damage', 'Damage'], ['healing', 'Healing'], ['taken', 'Taken']];
  return `<div class="f wide" id="colEdit"><div class="lb"><b>${esc(t('Columns on the meter'))}</b><small>${esc(t('Drag to move, click to rename'))}</small></div>`
    + `<div class="pills coltabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-coltab="${k}" class="${k === colTab ? 'on' : ''}" aria-selected="${k === colTab}">${esc(t(l))}</button>`).join('')}</div>`
    + `<div class="colstrip" id="colStrip" aria-label="${esc(t('Columns on the meter'))}"><span class="chip fixed">${esc(t('Name'))}</span>`
    + shown.map((k) => `<button class="chip${S.columnNames?.[colTab]?.[k] ? ' named' : ''}" draggable="true" data-k="${k}" title="${esc(t('Drag to move (or ← →) · click to rename'))}">${esc(columnLabel(colTab, k))}</button>`).join('')
    + `</div><div class="colfoot"><button class="btn" id="colReset">${esc(t('Usual order and names'))}</button></div></div>`;
}
function redrawColumns(focusKey) {
  const box = $('colEdit');
  if (!box) return;
  box.outerHTML = columnsEditor();
  bindColumns();
  if (focusKey) document.querySelector(`#colStrip .chip[data-k="${focusKey}"]`)?.focus();
}
async function moveColumn(key, to) {
  const order = columnOrderOf(colTab);
  const on = Object.fromEntries(columnsOf(colTab).map(([k, , isOn]) => [k, isOn()]));
  const shown = order.filter((k) => on[k] && k !== key);
  shown.splice(Math.max(0, Math.min(shown.length, to)), 0, key);
  await set(`columnOrder.${colTab}`, [...shown, ...order.filter((k) => !on[k])]);
  redrawColumns(key);
}
function renameColumn(chip) {
  const key = chip.dataset.k;
  const usual = t(columnsOf(colTab).find(([c]) => c === key)[1]);
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'chip edit';
  input.maxLength = 12;
  input.spellcheck = false;
  input.placeholder = usual;
  input.value = S.columnNames?.[colTab]?.[key] || '';
  input.setAttribute('aria-label', t('Name of the {c} column', { c: usual }));
  chip.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    if (save) await set(`columnNames.${colTab}.${key}`, input.value);
    redrawColumns(key);
  };
  input.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false);
  };
  input.onblur = () => finish(true);
}
function bindColumns() {
  const strip = $('colStrip');
  if (!strip) return;
  document.querySelectorAll('[data-coltab]').forEach((b) => { b.onclick = () => { colTab = b.dataset.coltab; redrawColumns(); }; });
  $('colReset').onclick = async () => {
    S = await api.invoke('set-settings', { columnOrder: { [colTab]: [] }, columnNames: { [colTab]: Object.fromEntries(columnsOf(colTab).map(([k]) => [k, ''])) } });
    redrawColumns();
  };
  const chips = () => [...strip.querySelectorAll('.chip[data-k]')];
  let dragging = null;
  const slot = (x) => chips().filter((c) => c.dataset.k !== dragging).findIndex((c) => { const r = c.getBoundingClientRect(); return x < r.left + r.width / 2; });
  const mark = (i) => {
    const others = chips().filter((c) => c.dataset.k !== dragging);
    others.forEach((c, k) => c.classList.toggle('drop-before', k === i));
    strip.classList.toggle('drop-end', i < 0);
  };
  for (const c of chips()) {
    c.onclick = () => renameColumn(c);
    c.onkeydown = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const i = chips().indexOf(c);
      moveColumn(c.dataset.k, i + (e.key === 'ArrowLeft' ? -1 : 1));
    };
    c.ondragstart = (e) => { dragging = c.dataset.k; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragging); c.classList.add('dragging'); };
    c.ondragend = () => { dragging = null; c.classList.remove('dragging'); mark(-2); strip.classList.remove('drop-end'); };
  }
  strip.ondragover = (e) => { if (!dragging) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; mark(slot(e.clientX)); };
  strip.ondragleave = (e) => { if (!strip.contains(e.relatedTarget)) { mark(-2); strip.classList.remove('drop-end'); } };
  strip.ondrop = (e) => {
    e.preventDefault();
    const key = dragging;
    if (!key) return;
    const i = slot(e.clientX);
    dragging = null;
    moveColumn(key, i < 0 ? 99 : i);
  };
}
const pct = (v) => `${Math.round(v * 100)}%`;
const px = (v) => `${v}px`;
const sec = (v) => `${v}s`;
const ups = (v) => `${v}/s`;
const mb = (v) => `${v} MB`;
const fights = (v) => t(Number(v) === 1 ? '1 fight' : '{n} fights', { n: v });
const mins = (v) => t('{n} min', { n: v });
const metres = (v) => t('{n} m', { n: Math.round(Number(v)) });
const msec = (v) => t('{n} ms', { n: Math.round(Number(v)) });
const fmts = { pct, px, sec, ups, mb, fights, mins, metres, msec, '': (v) => v };

const ALL_TABS = [
  ['about', 'About'],
  ['meter', 'DPS Meter'],
  ['events', 'Event Tracker'],
  ['castbar', 'Combat Assist'],
  ['sysalerts', 'System alerts'],
  ['tracking', 'Node/Cube Tracking'],
  ['pets', 'Pet Tracker'],
  ['map', 'Interactive map'],
  ['chars', 'Characters'],
  ['abyss', 'Abyss stats'],
  ['look', 'Appearance'],
  ['window', 'Window'],
  ['hotkeys', 'Hotkeys'],
  ['capture', 'Capture'],
];
const tabOf = (k) => (k === 'fights' ? 'meter' : k);
let F = { tracking: true };
let TABS = ALL_TABS;
let tab = 'about';
const HUD_PICK = { meter: 'meter', events: 'tracker', castbar: 'cast', tracking: 'ring', pets: 'pets', map: 'map' };
HUD_PICK.chars = 'chars';
HUD_PICK.abyss = 'abyss';
HUD_PICK.sysalerts = 'sys';

const TAB_ICONS = {
  about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h0"/>',
  look: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.4-.3-.4-.5-.8-.5-1.3 0-1 .8-1.800 1.800-1.800H17a4 4 0 0 0 4-4c0-4.100-4-7.500-9-7.500z"/><circle cx="7.500" cy="11.500" r="1"/><circle cx="10.500" cy="7.500" r="1"/><circle cx="15" cy="8" r="1"/>',
  window: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M7 6.500h0M10 6.500h0"/>',
  meter: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
  fights: '<path d="M14.500 17.500 3 6V3h3l11.500 11.500"/><path d="M13 19l6-6M16 16l4 4M19 21l2-2"/><path d="M14.500 6.500 18 3h3v3l-3.500 3.500"/><path d="M5 14l4 4M7 17l-3 3M3 19l2 2"/>',
  events: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="M12 13v3l2 1"/>',
  tracking: '<path d="M12 21s-7-6.200-7-11.500a7 7 0 0 1 14 0C19 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/>',
  castbar: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  sysalerts: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><circle cx="18" cy="5" r="2.5"/>',
  pets: '<circle cx="5.500" cy="10.500" r="1.900"/><circle cx="9.500" cy="5.500" r="1.900"/><circle cx="14.500" cy="5.500" r="1.900"/><circle cx="18.500" cy="10.500" r="1.900"/><path d="M12 11.500c-2.800 0-5.500 4-5.500 6.300A2.700 2.700 0 0 0 9.200 20.500c1.100 0 1.800-.5 2.800-.5s1.700.5 2.800.5a2.700 2.700 0 0 0 2.700-2.700c0-2.300-2.700-6.300-5.500-6.300z"/>',
  hotkeys: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h0M10 10h0M14 10h0M18 10h0M7 14h10"/>',
  capture: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  map: '<path d="M9 4 3 6.500v13.500l6-2.500 6 2.500 6-2.500V4l-6 2.500z"/><path d="M9 4v13.500M15 6.500V20"/>',
  chars: '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20c.6-3.600 3.300-5.500 6.500-5.500s5.900 1.900 6.500 5.500"/><path d="M15.500 4.700a3.500 3.500 0 0 1 0 6.600M18 14.800c1.900.8 3.200 2.600 3.500 5.200"/>',
  abyss: '<path d="M12 3 4 6v6c0 4.400 3.400 8.100 8 9 4.600-.9 8-4.600 8-9V6z"/><path d="M9 12l2 2 4-4"/>',
};
const tabIcon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${TAB_ICONS[k] || TAB_ICONS.about}</svg>`;

function renderTabs() {
  const nav = $('stabs');
  const key = TABS.map(([k]) => k).join(',');
  if (nav.dataset.key !== key) {
    nav.dataset.key = key;
    nav.innerHTML = TABS.map(([k, l]) => `<div class="tabgrp" data-grp="${k}"><button data-tab="${k}" title="${esc(t(l))}">${tabIcon(k)}<span>${esc(t(l))}</span></button><div class="subs"><div class="subs-in"></div></div></div>`).join('');
    nav.querySelectorAll('button[data-tab]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.tab === tab && !finding()) { spyHeld = null; $('wrap').scrollTo({ top: 0, behavior: 'smooth' }); spySubs(); return; }
        tab = b.dataset.tab;
        clearFind();
        render();
        $('wrap').scrollTop = 0;
      };
    });
  }
  for (const g of nav.querySelectorAll('.tabgrp')) {
    const on = g.dataset.grp === tab && !finding();
    g.classList.toggle('open', on);
    const b = g.querySelector('button[data-tab]');
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
}
function renderSubs() {
  const box = $('stabs').querySelector(`.tabgrp[data-grp="${tab}"] .subs-in`);
  if (!box) return;
  const page = (TABS.find(([k]) => k === tab) || [])[1];
  const pageName = page ? t(page).trim().toLowerCase() : '';
  const heads = finding() ? [] : [...$('wrap').querySelectorAll('h2')];
  const html = heads.map((h, i) => {
    const name = h.textContent.trim();
    return name.toLowerCase() === pageName || h.closest('[hidden]') ? '' : `<button class="sub" data-sub="${i}" title="${esc(name)}">${esc(name)}</button>`;
  }).join('');
  if (box.dmHtml !== html) {
    box.dmHtml = html;
    box.innerHTML = html;
    box.querySelectorAll('[data-sub]').forEach((b) => { b.onclick = () => goSub(Number(b.dataset.sub)); });
  }
  if (spyHeld && spyHeld.tab !== tab) spyHeld = null;
  spySubs();
}
let spyHeld = null;
function goSub(i) {
  const wrap = $('wrap');
  const h = wrap.querySelectorAll('h2')[i];
  if (!h) return;
  spyHeld = { tab, i };
  spySubs();
  const want = wrap.scrollTop + h.getBoundingClientRect().top - wrap.getBoundingClientRect().top - 12;
  h.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  if (want > wrap.scrollHeight - wrap.clientHeight + 4) {
    const box = h.nextElementSibling?.classList.contains('grp') ? h.nextElementSibling : null;
    for (const el of [h, box]) {
      if (!el) continue;
      el.classList.remove('found');
      void el.offsetWidth;
      el.classList.add('found');
      setTimeout(() => el.classList.remove('found'), 1700);
    }
  }
}
function spySubs() {
  const wrap = $('wrap');
  const box = $('stabs').querySelector(`.tabgrp[data-grp="${tab}"] .subs-in`);
  if (!wrap || !box || !box.childElementCount) return;
  let cur = -1;
  if (spyHeld && spyHeld.tab === tab) cur = spyHeld.i;
  else {
    const heads = [...wrap.querySelectorAll('h2')];
    const top = wrap.getBoundingClientRect().top + 28;
    heads.forEach((h, i) => { if (!h.closest('[hidden]') && h.getBoundingClientRect().top <= top) cur = i; });
    if (wrap.scrollTop > 0 && wrap.scrollTop + wrap.clientHeight >= wrap.scrollHeight - 4) cur = heads.length - 1;
  }
  box.querySelectorAll('[data-sub]').forEach((b) => {
    const on = Number(b.dataset.sub) === cur;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  });
}
let spyFrame = 0;

let findQuery = '';
let findIndex = null;
const finding = () => findQuery.trim().length > 0;
function clearFind() {
  findQuery = '';
  const box = $('find');
  if (box) box.value = '';
  const x = $('findClear');
  if (x) x.hidden = true;
}
function buildFindIndex() {
  const out = [];
  const div = document.createElement('div');
  for (const [k, l] of TABS) {
    try { div.innerHTML = pageHtml(k); } catch { continue; }
    let section = '';
    let n = 0;
    for (const el of div.querySelectorAll('h2, .f')) {
      if (el.tagName === 'H2') { section = el.textContent.trim(); continue; }
      const label = el.querySelector('.lb b')?.textContent.trim() || '';
      const hint = [...[...el.querySelectorAll('.lb small')].map((s) => s.textContent.trim()), el.querySelector('.lb b')?.title?.trim() || ''].filter(Boolean).join(' ');
      const more = [...el.querySelectorAll('.ctl button, .acts button, .ctl option')].map((b) => b.textContent.trim()).filter(Boolean).join(' ');
      if (label) out.push({ tab: k, page: t(l), section, label, hint, more, n });
      n++;
    }
    if (!n) {
      let at = '';
      for (const el of div.querySelectorAll('h2, .acts button')) {
        if (el.tagName === 'H2') { at = el.textContent.trim(); continue; }
        const label = el.textContent.trim();
        if (label) out.push({ tab: k, page: t(l), section: at, label, hint: '', more: '', n: -1 });
      }
    }
  }
  const hud = ['Position', 'Size', 'Text size', 'Row height', 'Max rows', 'Fit height to players', 'Fit height to its list', 'Width', 'Background opacity', 'Click-through', 'Snap to screen corner', 'Lock position', 'Where they show', 'Casts', 'Skill name size', 'Target name size'];
  for (const label of hud) out.push({ hud: true, page: t('Edit HUD layout'), section: '', label: t(label), hint: '', more: '', n: -1 });
  const moved = [
    ['meter', 'DPS meter', 'Columns', ['DPS', 'rDPS', 'Now', 'Total', '%', 'Stagger', 'Overheal', 'Uptime', 'GS', 'CP', 'Gear Score', 'Combat Power', 'Ping', 'Damage columns', 'Player columns']],
    ['meter', 'DPS meter', 'Parts', ['Rank numbers', 'Highlight me', 'Party average line', 'Boss HP bar & timers', 'Boss stagger bar', 'Status line', 'FPS', 'Frame & title bar', 'Tabs', 'Column names']],
    ['meter', 'DPS meter', 'Class badge', ['Short name', 'Icon']],
    ['cast', 'Boss casts tracker', 'What it shows', ['Skill name', 'Time left', 'Target', 'Lethal', 'Warnings']],
    ['cast', 'Boss casts tracker', 'Together', ['One under another', 'Side by side']],
    ['cast', 'Boss casts tracker', 'Space between', []],
    ['alerts', 'Alerts', 'Size', []],
    ['sys', 'System alerts', 'Size', []],
    ['pets', 'Pet Tracker', 'Click-through', []],
    ['map', 'Interactive map', 'Size', []],
    ['map', 'Interactive map', 'Background opacity', []],
  ];
  for (const [pick, part, label, parts] of moved) out.push({ hud: true, pick, page: t('Edit HUD layout'), section: t(part), label: t(label), hint: '', more: parts.map((p) => t(p)).join(' '), n: -1 });
  return out;
}
function findHits() {
  findIndex ||= buildFindIndex();
  const words = findQuery.toLowerCase().split(/\s+/).filter(Boolean);
  return findIndex.filter((it) => { const hay = `${it.label} ${it.hint} ${it.more} ${it.section} ${it.page}`.toLowerCase(); return words.every((w) => hay.includes(w)); }).slice(0, 60);
}
function renderFind() {
  const hits = findHits();
  const box = $('wrap');
  box.innerHTML = `<div class="hits">${hits.length ? hits.map((it, i) => `<button class="hit" data-hit="${i}">${it.hud ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 20V9"/></svg>' : tabIcon(it.tab)}<b>${esc(it.label)}</b><small>${esc([it.page, it.section].filter(Boolean).join(' › '))}</small></button>`).join('')
    : `<div class="none">${esc(t('Nothing found for “{q}”', { q: findQuery.trim() }))}</div>`}</div>`;
  box.querySelectorAll('[data-hit]').forEach((b) => {
    b.onclick = () => {
      const it = hits[Number(b.dataset.hit)];
      if (!it) return;
      if (it.hud) { api.invoke('hud-edit', true, it.pick ? { pick: it.pick } : undefined).catch(() => {}); return; }
      tab = it.tab;
      clearFind();
      render();
      const row = it.n >= 0 ? $('wrap').querySelectorAll('.f')[it.n] : null;
      if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('found'); setTimeout(() => row.classList.remove('found'), 1700); }
      else $('wrap').scrollTop = 0;
    };
  });
  ringPeekWatch();
}

let resetTimer = 0;
function wireReset() {
  const b = $('resetAll');
  if (!b) return;
  const label = (mode) => {
    b.dataset.mode = mode;
    b.classList.toggle('armed', mode === 'armed');
    b.textContent = mode === 'armed' ? t('Click again to reset all settings') : mode === 'undo' ? t('Undo reset') : t('Reset to defaults');
  };
  if (!b.dataset.mode) label('idle');
  const take = (s) => { if (!s) return; S = s; applyTheme(S, { solid: true, noScale: true, rest: true }); render(); };
  b.onclick = async () => {
    const mode = b.dataset.mode;
    clearTimeout(resetTimer);
    if (mode === 'armed') {
      label('idle');
      const s = await api.invoke('reset-settings').catch(() => null);
      take(s);
      if (s) { label('undo'); resetTimer = setTimeout(() => label('idle'), 30000); }
    } else if (mode === 'undo') {
      label('idle');
      take(await api.invoke('undo-reset-settings').catch(() => null));
    } else {
      label('armed');
      resetTimer = setTimeout(() => label('idle'), 5000);
    }
  };
}

function groupsHere() {
  const r = get('events.region') === 'auto' ? regionInfo?.region : get('events.region');
  return !!r && r !== 'TW';
}

function pageHtml(k) {
  const pages = {
    look: () => `
  <h2 data-i18n="Look">Look</h2>
  <div class="grp">
    ${field('Theme', '', pills('theme', [['dark', 'Dark'], ['daeva', 'Daeva'], ['glass', 'Glass'], ['light', 'Light'], ['contrast', 'High contrast']]), 'The meter, everything over the game, Settings and a player’s details')}
    ${field('Accent color', '', colorControl('accent', '#6fb3ff'), 'Tabs, your highlight, charts')}
    ${field('Custom UI colors', '', sw('customColors'))}
    ${S.customColors ? field('Background color', '', colorControl('backgroundColor', '#0f1116')) + field('Text color', '', colorControl('textColor', '#e9ecf2')) + field('Secondary text color', '', colorControl('secondaryColor', '#9aa3b3')) : ''}
  </div>

  <h2 data-i18n="Bars and numbers">Bars and numbers</h2>
  <div class="grp">
    ${field('Bar style', '', pills('barStyle', [['gradient', 'Gradient'], ['solid', 'Solid'], ['minimal', 'Thin line']]))}
    ${field('Bar colors', '', pills('colorBy', [['class', 'By class'], ['role', 'By role'], ['accent', 'Accent (me)'], ['custom', 'Custom']]), 'By role: healers green, tanks blue, DPS red')}
    ${S.colorBy === 'custom' ? Object.entries(DM.CLASSES).map(([id, c]) => `<div class="f"><div class="lb"><b class="cls">${DM.classBadge({ classDisplay: 'icon' }, Number(id))}${esc(t(c.name))}</b></div><div class="ctl">${colorControl('classColors.' + id, S.classColors?.[id] || c.color)}</div></div>`).join('') : ''}
    ${field('Number format', '', pills('numberFormat', [['short', '12.3k'], ['full', '12,345']]))}
  </div>`,
    window: () => `
  <h2 data-i18n="Visibility">Visibility</h2>
  <div class="grp">
    ${field('Only show over AION 2', '', sw('onlyOverGame'), 'Hides while another app is in front. Show / hide still brings it up')}
    <div class="f"><div class="lb"><b title="${esc(t('Map, inventory, guild, shop, Esc…: the meter steps aside while one is open and comes back when you close it'))}">${esc(t('Hide during game menus'))}</b><small class="note">${esc(t('Doesn’t work in AION 1 mode'))}</small><small class="live" id="menuStatus"></small></div><div class="ctl">${sw('hideInGameMenus')}</div></div>
    <div class="f" id="adminRow"><div class="lb"><b title="${esc(t('Windows asks for permission each time DaevaMeter starts'))}">${esc(t('Always run as administrator'))}</b>${explain('Windows asks for permission each time DaevaMeter starts')}<small class="note" id="adminNote"${S.hideInGameMenus ? '' : ' hidden'}>${esc(t('On while Hide during game menus is on'))}</small></div><div class="ctl"><label class="sw"><input type="checkbox" data-sw="captureAdmin" ${S.captureAdmin || S.hideInGameMenus ? 'checked' : ''} ${S.hideInGameMenus ? 'disabled' : ''}><span></span></label></div></div>
    ${field('Stay on screen while AION 2 is closed', '', sw('hideWhenGameClosed', { not: true }), 'On: the meter and the other pieces stay on screen while AION 2 is closed')}
    ${field('Start with Windows', '', sw('startWithWindows'), 'Waits in the tray and appears when Aion 2 starts, so it never misses names sent at login')}
  </div>

  <h2 data-i18n="Streaming">Streaming</h2>
  <div class="grp">
    ${field('Stream Window for Discord', '', sw('streamWindow'), 'The game with the meter on top, in one window that stays out of sight: in Discord, share the window “DaevaMeter Stream”')}
    ${field('Stream Overlay', '', sw('streamOverlay'), 'Just the meter for OBS / Streamlabs, exactly as on your screen (see-through, same size and colours). Add a Browser Source with its link above your game capture, size 1920 × 1080, then move it where you want it. Off: the link shows nothing')}
    <div class="mmpart" data-when="streamOverlay"${get('streamOverlay') === true ? '' : ' hidden'}><div class="f sub plain"><div class="lb"><b>${esc(t('Overlay link'))}</b></div><div class="ctl"><button class="btn" data-act="overlaylink" data-i18n="Copy link">Copy link</button></div></div>${[['tracker', 'Event Tracker'], ['characters', 'Character panel'], ['abyss', 'Abyss stats']].map(([k, l]) => `<div class="f sub plain"><div class="lb"><b>${esc(t(l))}</b></div><div class="ctl"><button class="btn" data-act="overlaylink" data-piece="${k}" data-i18n="Copy link">Copy link</button></div></div>`).join('')}</div>
  </div>

  <h2 data-i18n="Drawing">Drawing</h2>
  <div class="grp">
    <div class="f"><div class="lb"><b title="${esc(t('Turn this off if the meter’s numbers stop updating, or a menu only shows after Alt+Tab'))}">${esc(t('Use the graphics card'))}</b>${explain('Turn this off if the meter’s numbers stop updating, or a menu only shows after Alt+Tab')}<small class="note" id="gpuNote" hidden>${esc(t('Restart DaevaMeter to apply this'))}</small></div><div class="ctl">${sw('gpu')}<button class="btn" data-act="relaunch" id="relaunchBtn" hidden>${esc(t('Restart now'))}</button></div></div>
  </div>`,
    meter: () => `
  <h2 data-i18n="Meter window">Meter window</h2>
  <div class="grp">
    ${field('Show the meter', '', sw('showMeter'), 'Off: it still counts your fights. Also from the tray, its hotkey and Edit HUD layout')}
    ${dep('showMeter', field('Click-through', '', sw('clickThrough')))}
  </div>
  ${depAny(['showMeter', 'streamOverlay'], `
  <h2 data-i18n="What to show">What to show</h2>
  <div class="grp">
    ${field('Players', '', pills('scope', [['party', 'My party'], ['all', 'Everyone nearby']]), 'Party = you + your party members (and their pets)')}
    ${field('Party average line', '', sw('showGroupTotal'), 'Your party’s average DPS per player, its DPS and total, over the status line')}
    ${wideField('Columns', '', tgs(DM.SHOWS.meterColumns))}
    ${wideField('Parts', '', tgs(DM.SHOWS.meterParts, ['showGroupTotal']))}
    ${columnsEditor()}
    ${field('Updates per second', '', range('updatesPerSecond', 1, 20, 1, ups), 'How often the numbers change, from 1 to 20 a second. 4 is recommended: smooth and light on your PC. More is quicker but uses a little more CPU while you play')}
  </div>`)}${pages.fights()}`,
    fights: () => `
  <h2 data-i18n="Fight detection">Fight detection</h2>
  <div class="grp">
    ${field('End a fight after', '', range('idleSeconds', 3, 20, 1, sec), 'Seconds of no combat by your group')}
    ${field('Boss fights end after', '', range('bossIdleSeconds', 10, 120, 5, sec), 'Longer, so phase changes don’t split the fight')}
    ${field('Reset when a boss is pulled', '', sw('splitBoss'), 'Each boss starts its own fight, without the trash before it')}
    ${field('Count only boss damage in dungeons', '', sw('bossOnlyDungeon'), 'In dungeon boss fights, count only damage dealt to the boss — adds and trash don’t count')}
    ${field('Reset the meter 10 seconds after a fight', '', sw('autoReset'), 'The meter clears 10 seconds after a fight ends. The fight stays in the history')}
  </div>

  <h2 data-i18n="Fight history">Fight history</h2>
  <div class="grp">
    ${field('What to keep', '', pills('historyMode', [['count', 'Last fights'], ['size', 'Up to a size'], ['off', 'Current fight only']]))}
    ${S.historyMode === 'size' ? field('Size to keep', '', range('keepFightsMB', 10, 2000, 10, mb), 'When saved fights take up more, the oldest are deleted')
      : S.historyMode !== 'off' ? field('Fights to keep', '', range('keepFights', 1, 300, 1, fights), 'Older ones leave the history list, and their saved files are deleted') : ''}
    ${S.historyMode !== 'off' ? field('Save finished fights to disk', '', sw('saveFights'), 'JSON, in the fights folder (with a boss fight’s replay)') : ''}
    <div class="f"><div class="lb"><b>${esc(t('Saved fights'))}</b><small id="fightsInfo">…</small>${S.historyMode === 'off' ? `<small class="note">${esc(t('Fights saved before stay until you delete them'))}</small>` : ''}</div><div class="ctl"><button class="btn" data-act="fightsfolder">${esc(t('Open fights folder'))}</button></div></div>
  </div>`,
    events: () => `
  <h2 data-i18n="Event Tracker window">Event Tracker window</h2>
  <div class="grp">
    ${field('Show the Event Tracker', '', sw('tracker'), 'Shown unless you turn it off. Also from the ⋯ menu, the tray, and its hotkey')}
    ${dep('tracker', field('Click-through', '', sw('events.clickThrough')))}
  </div>

  <h2 data-i18n="Region &amp; clock">Region &amp; clock</h2>
  <div class="grp">
    ${field('Region', '', choose('events.region', [['auto', 'Auto'], ['NA-E', 'NA East'], ['NA-W', 'NA West'], ['EU', 'Europe'], ['LATAM', 'South America'], ['ASIA', 'Asia'], ['KR', 'Korea'], ['TW', 'Taiwan']]), 'The events follow your region’s server clock. Auto: your server’s region, as the meter last saw it in the game')}
    <div class="f sub"><div class="lb"><small class="live" id="regionNow">…</small></div></div>
    ${field('Clock', '', pills('events.clock', [['auto', 'Like your PC'], ['12', '12-hour'], ['24', '24-hour']]), 'Times are shown in your PC’s own time zone')}
    ${groupsHere() ? field('Abyss time group', '', pills('events.krGroup', [[1, 'Group 1'], [2, 'Group 2'], [3, 'Group 3']], true), 'The Artifact Siege and the Abyss bosses start at one of three times, by group of servers: 5 minutes apart (Korea: 30). The meter sets it by itself') : ''}
  </div>

  <h2 data-i18n="Events shown">Events shown</h2>
  <div class="grp">
    <div class="f wide"><div class="lb"><b>${esc(t('What the tracker shows'))}</b></div>
      <div class="trk">
        <input type="search" id="evSearch" placeholder="${esc(t('Search events'))}" aria-label="${esc(t('Search events'))}" value="${esc(evQuery)}" spellcheck="false" maxlength="60"><div class="trk-count"><small id="evCount" aria-live="polite"></small>${allNone('data-evall', 'Show every event the list shows', 'Hide the events the list shows')}</div>
        <div id="bossList" class="evlist">…</div>
      </div>
    </div>
  </div>

  <h2 class="hl"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg><span data-i18n="Reminders">Reminders</span></h2>
  <div class="grp">
    ${field('Show reminders', '', sw('events.remind'))}
    ${dep('events.remind', `${field('Keep reminders on screen', '', sw('events.keep'), 'Until you click it, or its event has started')}
    ${field('Show in dungeons', '', sw('events.quietInDungeons', { not: true }), 'Off: no reminders while you’re in a dungeon (Expedition, Transcendence…): the next one comes as usual')}
    ${field('Show while AION 2 is closed', '', sw('events.whenClosed'), 'Off: no reminders while AION 2 is closed: the next one comes as usual')}
    ${soundRows('events', 'testnotice', 'A soft chime with each reminder')}
    <div class="f wide"><div class="lb"><b title="${esc(t('Next one only, once a day, once a week or every time, and how long before'))}">${esc(t('Your reminders, by event'))}</b></div><div id="remList" class="remlist">…</div></div>`)}
  </div>`,
    tracking: () => `
  ${minimapPart()}

  <h2 data-i18n="Node notices">Node notices</h2>
  <div class="grp">
    ${field('Show node notices', '', sw('trackNotices.on'), 'A notice when a hidden cube or a node you track is in view')}
    ${dep('trackNotices.on', soundRows('trackNotices', 'testtrack', 'A soft chime when one comes into view'))}
  </div>

  <h2 data-i18n="Nodes and cubes">Nodes and cubes</h2>
  <div class="grp">
    <div class="f wide"><div class="lb"><b title="${esc(t('The hidden cube and the nodes you tick: a notice when one is in view'))}">${esc(t('Nodes and cubes to track'))}</b></div>
      <div class="trk">
        <input type="search" id="trkSearch" placeholder="${esc(t('Search nodes'))}" aria-label="${esc(t('Search nodes'))}" value="${esc(trkQuery)}" spellcheck="false" maxlength="60"><div class="trk-count"><small id="trkCount" aria-live="polite"></small>${allNone('data-trkall', 'Track every one the list shows', 'Stop tracking the ones the list shows')}</div>
        <div class="trklist" id="trkList" role="list" aria-label="${esc(t('Nodes and cubes'))}"></div>
      </div>
    </div>
  </div>`,
    castbar: () => `
  <h2 data-i18n="Boss casts tracker">Boss casts tracker</h2>
  <div class="grp">
    ${field('Show the boss casts tracker', '', sw('castBar.on'))}
    ${dep('castBar.on', `${field('Only in combat', '', sw('castBar.combatOnly'))}
    ${field('Show at most', '', pills('castBar.most', [[1, '1'], [2, '2'], [3, '3']], true))}
    ${wideField('What it shows', '', tgs(DM.SHOWS.cast, ['castBar.lands']))}
    ${wideField('Which casts', '', pills('castBar.show', [['all', 'Everything'], ['meAoe', 'At you and area attacks'], ['me', 'Only at you']]), 'Area attacks hit everyone around whom they’re aimed at: once the meter has seen a skill hit more than its target, it says AREA beside whom it’s aimed at')}
    ${field('Delay the bar by your ping', '', sw('castBar.pingEarly'))}
    ${field('Show when the hit lands', '', sw('castBar.lands'), 'Some skills hit a moment after they come out (an area that lands later): the bar shows that wait from the start, in red after the wind-up, a diamond where each hit lands; once it comes out, the red runs down to the hit, with HIT IN before the time. Only for a skill the meter has seen land at the same moments most times: it learns them as you fight, and keeps them. A skill with no wind-up shows only this way, red from the start')}
    ${soundRows('castBar', 'testcast', 'A short, soft alert when a cast is aimed at you, is a boss’s that could kill you, or is a break check', `
    ${field('When it plays', '', pills('castBar.soundAt', [['cast', 'When it appears'], ['hit', 'When each hit lands']]), 'When each hit lands: a sound at each hit, as the bar shows it (with Delay the bar by your ping, that much sooner)')}
    ${depIs('castBar.soundAt', 'hit', field('Before the hit', '', range('castBar.soundLead', 0, 1000, 10, msec), 'How long before each hit its sound plays: 0 ms is right on the hit'))}`)}`)}
  </div>

  <h2 data-i18n="Alerts">Alerts</h2>
  <div class="grp">
    ${field('Show alerts', '', sw('alerts.on'))}
    ${dep('alerts.on', `${field('Show party distance in the Abyss', '', sw('alerts.dist'), 'How far each member of your party is, with an arrow when they’re above or below you')}
    ${field('Show low HP alerts', 'Might not be 100% accurate', sw('alerts.lowHp'), 'You or a party member')}
    <div class="mmpart subrows" data-when="alerts.lowHp"${get('alerts.lowHp') === true ? '' : ' hidden'}>${field('Only in combat', '', sw('alerts.combatOnly'), 'Low HP alerts only while you’re fighting')}${field('When HP is under', '', pills('alerts.lowHpBelow', [[20, '20%'], [30, '30%'], [40, '40%'], [50, '50%']], true))}${alertSound('lowHpSound', 'testlowhp', 'lowhp')}</div>
    ${field('Show mechanic alerts', '', sw('alerts.mech'), 'Your aura on Eternal Ludra, a boss’s aura (Thamon)')}
    <div class="mmpart subrows" data-when="alerts.mech"${get('alerts.mech') === true ? '' : ' hidden'}>${alertSound('mechSound', 'testmech', 'mech')}</div>
    ${depAny(['alerts.lowHp&alerts.lowHpSound', 'alerts.mech&alerts.mechSound'], field('Volume', '', range('alerts.volume', 0, 1, 0.05, pct)))}`)}
  </div>`,
    sysalerts: () => `
  <h2 data-i18n="System alerts">System alerts</h2>
  <div class="grp">
    ${field('Show notices', '', sw('sysAlerts.show'), 'A notice over the game with who it is: their class, level, Combat Power and Gear Score')}
    ${dep('sysAlerts.show', field('Shown for', '', pills('sysAlerts.secs', [[3, '3 s'], [5, '5 s'], [8, '8 s'], [10, '10 s'], [15, '15 s']], true)))}
    ${field('Sound', '', `${sw('sysAlerts.sound')}<button class="btn" data-act="testsys">${esc(t('Test'))}</button>`, 'One sound for every system alert you tick, also while AION 2 isn’t in front')}
    ${dep('sysAlerts.sound', `${field('Volume', '', range('sysAlerts.volume', 0, 1, 0.05, pct))}
    ${soundFile('system', 'sysAlerts.volume')}`)}
    ${depAny(['sysAlerts.show', 'sysAlerts.sound'], `${field('Party invitations', '', sw('sysAlerts.invite'), 'Someone invites you to their party')}
    ${field('Party finder requests', '', sw('sysAlerts.finder'), 'Someone asks to join through the party finder, or a listing asks you to join')}
    ${field('Friend requests', '', sw('sysAlerts.friend'), 'Someone asks to be your friend')}
    ${field('Ready checks', '', sw('sysAlerts.ready'), 'A queue’s ready check comes up')}`)}
  </div>`,
    map: () => `
  ${F.tracking !== false ? minimapPart('map.on') : ''}
  <h2 data-i18n="Interactive map">Interactive map</h2>
  <div class="grp">
    ${field('Show the interactive map', '', sw('map.on'))}
  </div>

  <div class="mmpart" data-when="map.on"${get('map.on') === true ? '' : ' hidden'}>
  <h2 data-i18n="Map window">Map window</h2>
  <div class="grp">
    ${field('Follow me', '', sw('map.follow'))}
    ${field('Updates per second', '', range('map.rate', 5, 20, 1, ups), 'How often the map shows where you are, from 5 to 20 a second. 10 is recommended')}
    ${field('Frame', '', sw('map.frame'), 'Off: only the map, no border or background')}
    ${field('Click-through', '', sw('map.clickThrough'))}
  </div></div>`,
    pets: () => `
  ${F.tracking !== false ? minimapPart('pets.minimap') : ''}
  <h2 data-i18n="Pet Tracker">Pet Tracker</h2>
  <div class="grp">
    ${field('Show the pets you track', '', sw('pets.on'))}
    ${dep('pets.on', field('Click-through', '', sw('pets.clickThrough')))}
    ${field('Stop tracking pets once maxed', '', sw('pets.untrackMaxed'))}
    ${field('Show killed pets', '', sw('pets.target'))}
    ${F.tracking !== false ? field('Show spawn spots on the minimap', '', sw('pets.minimap')) : ''}
    ${F.tracking !== false ? dep('pets.minimap&ring.on', field('Show in dungeons', '', sw('pets.inDungeons'))) : ''}
    ${field('Show my progress in the shop', '', sw('pets.shop'))}
  </div>

  <h2 data-i18n="Your pets">Your pets</h2>
  <div class="grp">
    <div class="f wide"><div class="lb"><b>${esc(t('Pets to track'))}</b></div>
      <div class="trk">
        <input type="search" id="petSearch" placeholder="${esc(t('Search pets or monsters'))}" aria-label="${esc(t('Search pets or monsters'))}" value="${esc(petQuery)}" spellcheck="false" maxlength="60">
        <div class="trk-filter">
          <div class="pills" id="petFilter" role="radiogroup" aria-label="${esc(t('Show'))}">${PETS.SHOWS.map(([v, l]) => `<button data-pf="${v}" class="${petFilter === v ? 'on' : ''}" role="radio" aria-checked="${petFilter === v}">${esc(t(l))}</button>`).join('')}</div>
          <div class="chips" id="petKinds" role="group" aria-label="${esc(t('Kinds'))}">${PETS.KINDS.map((k) => `<button data-pk="${k}" class="${petKinds.includes(k) ? 'on' : ''}" aria-pressed="${petKinds.includes(k)}">${esc(t(k))}</button>`).join('')}</div>
        </div>
        <div class="trk-count"><small id="petCount" aria-live="polite"></small>${allNone('data-petall', 'Track every pet the list shows', 'Stop tracking the pets the list shows')}<button class="quietbtn" id="petClear" hidden>${esc(t('Clear filters'))}</button><small class="when" id="petsWhen"></small></div>
        <div class="petlist" id="petList" role="list" aria-label="${esc(t('Pets'))}"></div>
      </div>
    </div>
  </div>`,
    chars: () => `
  <h2 data-i18n="Character panel">Character panel</h2>
  <div class="grp">
    ${field('Show the character panel', '', sw('chars.on'))}
    ${dep('chars.on', `${field('Title', '', sw('chars.title'))}
    ${field('Click-through', '', sw('chars.clickThrough'))}
    ${field('Hide in combat', '', sw('chars.hideInCombat'), 'Hidden while you fight, back 3 s after')}`)}
    ${field('Warn before a reset', '', sw('chars.resetRemind'), 'A notice 30 minutes before a daily or weekly reset that would waste a character’s Nightmare, Dimensional Invasion or Ascension Trial entries')}
  </div>
  ${depAny(['chars.on'], `
  <h2 data-i18n="Currencies">Currencies</h2>
  <div class="grp">
    <div class="f wide"><div class="lb"><b>${esc(t('Currencies to show'))}</b></div>
      <div class="trk"><div class="trk-count"><small id="chrCount" aria-live="polite"></small>${allNone('data-chrall', 'Show every currency', 'Show none')}</div><div class="petlist chr-list" id="chrCur" role="list" aria-label="${esc(t('Currencies to show'))}"></div></div>
    </div>
  </div>`)}

  <h2 data-i18n="Your characters">Your characters</h2>
  <div class="grp">
    <div class="f wide"><div class="petlist chr-list" id="chrList" role="list" aria-label="${esc(t('Your characters'))}"></div></div>
  </div>`,
    abyss: () => `
  <h2 data-i18n="Abyss stats">Abyss stats</h2>
  <div class="grp">
    ${field('Show the Abyss stats', '', sw('abyss.on'), 'Only in the Abyss')}
    ${dep('abyss.on', `${field('Click-through', '', sw('abyss.clickThrough'))}
    ${wideField('What it shows', '', tgs(DM.SHOWS.abyss))}`)}
  </div>`,
    hotkeys: () => {
      const keys = (list) => list.map((x) => {
        const [k, l] = x.split(':');
        return field(l, '', `<input type="text" readonly class="hk" data-hk="${k}" value="${esc(S.hotkeys?.[k] || '')}" placeholder="click, then press keys">`);
      }).join('');
      return `
  <h2 data-i18n="Hotkeys">Hotkeys</h2>
  <div class="grp">
    ${keys(['toggle:Show / hide meter', 'reset:Reset fight', 'clickThrough:Toggle click-through', 'details:My skill breakdown', 'settings:Open settings'])}
  </div>

  <h2 data-i18n="Trackers and recording">Trackers and recording</h2>
  <div class="grp">
    ${keys(['tracker:Show / hide event tracker', 'map:Show / hide interactive map', 'chars:Show / hide character panel', 'abyss:Show / hide Abyss stats', 'castBar:Boss casts tracker on / off', 'record:Start / stop recording'])}
  </div>`;
    },
    capture: () => `
  <h2 data-i18n="Capture">Capture</h2>
  <div class="grp">
    <div class="capnow" id="capNow" aria-live="polite"><i></i><b>…</b></div>
    <details class="capmore"><summary>${esc(t('Details'))}</summary><div class="status" id="capStatus">…</div></details>
    <div class="acts">
      <button class="btn" data-act="restart" data-i18n="Restart capture">Restart capture</button>
      <button class="btn" data-act="admin" data-i18n="Run capture as admin">Run capture as admin</button>
      <button class="btn" data-act="npcap" id="npcapBtn">${esc(npcapLabel())}</button>
    </div>
  </div>

  <h2 data-i18n="Recordings and help">Recordings and help</h2>
  <div class="grp">
    <div class="acts top">
      <button class="btn" data-act="record" id="recBtn" data-i18n="Record raw capture">Record raw capture</button>
      <button class="btn" data-act="recfolder" data-i18n="Open recordings folder">Open recordings folder</button>
      <button class="btn" data-act="replay" data-i18n="Replay a recording…">Replay a recording…</button>
      <button class="btn" data-act="diag" data-i18n="Copy diagnostics">Copy diagnostics</button>
      <button class="btn" data-act="folder" data-i18n="Open data folder">Open data folder</button>
    </div>
  </div>`,
    about: () => `
  <div class="hero">
    <img src="../../assets/icon.png" alt="" class="hero-logo" draggable="false">
    <div class="hero-txt"><div class="hero-name"><b>DaevaMeter</b><span class="hero-ver" id="heroVer"></span></div><small data-i18n="Built by a player, for players">Built by a player, for players</small></div>
  </div>`,
  };
  return pages[k] ? pages[k]() : '';
}

function minimapPart(when = '') {
  return `<div class="mmpart"${when ? ` data-when="${when}"${get(when) === true ? '' : ' hidden'}` : ''}>
  <h2 data-i18n="Minimap markers">Minimap markers</h2>
  <div class="grp">
    ${field('Show them on your minimap', '', sw('ring.on'), when === 'map.on' ? 'The map follows you as you walk only while they’re on your minimap: the game says where you are only now and then (a teleport, a skill on yourself). They look at the minimap’s part of your screen only, a few times a second: nothing is saved or sent' : 'They look at the minimap’s part of your screen only, a few times a second: nothing is saved or sent')}
    ${ringGuide()}
  </div></div>`;
}
function ringGuide() {
  const placed = !!get('ring.bounds');
  const pic = `<svg class="rg-pic" viewBox="0 0 220 124" aria-hidden="true">
      <rect x="0" y="0" width="220" height="124" rx="8" class="rg-scr"/>
      <path d="M0 98 Q40 82 80 94 T160 88 T220 94 V124 H0 Z" class="rg-gnd"/>
      <clipPath id="rgLand"><rect x="138" y="16" width="74" height="55" rx="2"/></clipPath>
      <rect x="138" y="7" width="74" height="64" rx="3" class="rg-mm"/>
      <g clip-path="url(#rgLand)">
        <rect x="138" y="16" width="74" height="55" class="rg-sand"/>
        <path d="M138 16 H178 L171 43 L138 53 Z" class="rg-purple"/>
        <path d="M178 43 L212 29 V71 H184 Z" class="rg-green"/>
        <path d="M172 45 L148 71 H170 Z" class="rg-purple2"/>
        <circle cx="175" cy="44" r="17" class="rg-ring"/>
        <path d="M150 34 l2.4 -3 2.4 3 -2.4 3 Z M197 53 l2.4 -3 2.4 3 -2.4 3 Z M160 60 l2.4 -3 2.4 3 -2.4 3 Z" class="rg-gem"/>
        <circle cx="167" cy="39" r="1.7" class="rg-pt"/><circle cx="170.5" cy="35.5" r="1.7" class="rg-pt"/><circle cx="164" cy="47" r="1.7" class="rg-pt"/>
      </g>
      <rect x="138" y="7" width="74" height="9" rx="2" class="rg-title"/>
      <text x="141" y="13.4" class="rg-name">Purifying Forest</text>
      <path d="M175 38 l5 11 -5 -3.2 -5 3.2 Z" class="rg-you"/>
      <text x="210" y="68.6" class="rg-time">23:34</text>
      <g class="rg-box">
        <rect x="56" y="66" width="74" height="55" rx="3" class="rg-frame"/>
        <path d="M93 88 v11 M87.5 93.5 h11" class="rg-plus"/>
        <g class="rg-dots"><circle cx="70" cy="78" r="2.6" class="rg-d1"/><circle cx="116" cy="84" r="2.6" class="rg-d2"/><circle cx="104" cy="110" r="2.6" class="rg-d3"/></g>
      </g>
      <path d="M124 66 q12 -6 11 -20" class="rg-arrow"/>
    </svg>`;
  return `<div class="f wide ringguide${placed ? ' placed' : ''}">${pic}
    <div class="rg-txt">
      <b>${esc(t('Put the markers on your minimap'))}</b>
      <span class="rg-state">${esc(t(placed ? 'They’re on your minimap' : 'Not on your minimap yet'))}</span>
      <span class="rg-warn" hidden>${esc(t('Windows doesn’t let DaevaMeter see your minimap now: the markers and the map move only when the game says where you are'))}</span>
      <ol>
        <li>${esc(t('Click Place on minimap: Edit HUD layout opens with the markers’ box picked'))}</li>
        <li>${esc(t('Drag the box onto your minimap and size it to the minimap’s edge'))}</li>
        <li>${esc(t('Put its + on your arrow, then Save'))}</li>
      </ol>
      <button class="btn${placed ? '' : ' pri'}" data-act="ringplace" id="ringPlaceBtn">${esc(t(placed ? 'Move it' : 'Place on minimap'))}</button>
      <figure class="rg-peek" hidden><canvas width="1" height="1" role="img" aria-label="${esc(t('What the meter sees'))}"></canvas><figcaption>${esc(t('What the meter sees'))}</figcaption></figure>
    </div>
  </div>`;
}

function foldPart(p, hide) {
  const seen = p.hidden ? 0 : p.getBoundingClientRect().height;
  p.dmFold?.cancel();
  p.dmFold = null;
  p.hidden = false;
  const full = p.getBoundingClientRect().height;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !full) { p.hidden = hide; return; }
  const to = hide ? 0 : full;
  if (Math.abs(to - seen) < 1) { p.hidden = hide; return; }
  p.style.overflow = 'hidden';
  const a = p.animate([{ height: `${seen}px`, opacity: seen / full }, { height: `${to}px`, opacity: to / full }], { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  p.dmFold = a;
  a.onfinish = () => { if (p.dmFold !== a) return; p.dmFold = null; p.style.overflow = ''; p.hidden = hide; renderSubs(); };
}
function syncRingGuide() {
  let shown = false;
  for (const p of document.querySelectorAll('.mmpart[data-when]')) { const h = partHidden(p); if ((p.dmFold ? p.dmFoldTo : p.hidden) !== h) { p.dmFoldTo = h; foldPart(p, h); shown = true; } }
  if (shown) renderSubs();
  const el = document.querySelector('.ringguide');
  if (!el) return;
  const placed = !!get('ring.bounds');
  if (el.classList.contains('placed') === placed) return;
  el.classList.toggle('placed', placed);
  const st = el.querySelector('.rg-state');
  if (st) st.textContent = t(placed ? 'They’re on your minimap' : 'Not on your minimap yet');
  const b = el.querySelector('#ringPlaceBtn');
  if (b) { b.classList.toggle('pri', !placed); b.textContent = t(placed ? 'Move it' : 'Place on minimap'); }
}

function render() {
  wireReset();
  renderTabs();
  if (finding()) { renderFind(); return; }
  $('wrap').innerHTML = pageHtml(tab);
  $('wrap').querySelectorAll('.f').forEach(row => {
    const label = row.querySelector('.lb b')?.textContent;
    for (const control of row.querySelectorAll('input,select')) if (label && !control.hasAttribute('aria-label')) control.setAttribute('aria-label', label);
  });
  describeRows($('wrap'));
  describeLater($('wrap'));
  window.DMI18n?.apply($('wrap'));
  wire();
  renderStatus();
  renderMenuStatus();
  if (tab === 'meter') renderFightsInfo();
  if (tab === 'events') {
    if (!regionInfo) loadRegionInfo().then(() => { if (tab === 'events') render(); });
    wireEvSearch();
    renderRegionNow();
    renderReminderList();
    renderBossList();
  }
  if (tab === 'tracking') {
    trkOrder = null;
    wireTracking();
    renderRing();
    api.invoke('ring-state').then((r) => { if (r) { ring = r; renderRing(); } }).catch(() => {});
    renderTrackList(true);
    Promise.all([loadTracking(), regionInfo ? null : loadRegionInfo()]).then(() => { if (tab === 'tracking') { trkOrder = null; renderTrackList(true); } });
  }
  if (tab === 'pets' || tab === 'map') api.invoke('ring-state').then((r) => { if (r) { ring = r; ringWarnShow(); } }).catch(() => {});
  if (tab === 'chars') window.DMCharsTab?.mount({ get, set });
  if (tab === 'window') api.invoke('gpu-state').then((r) => { gpuRunning = r ? !!r.running : null; renderGpu(); }).catch(() => {});
  if (tab === 'hotkeys') renderHotkeyErrors();
  if (tab === 'about') renderAbout();
  if (tab === 'pets') {
    petOrder = null;
    wirePets();
    renderPets();
    if (!petData) loadPets().then(() => { if (tab === 'pets') { petOrder = null; renderPets(); } });
  }
  renderSubs();
  ringPeekWatch();
}

let gpuRunning = null;
function renderGpu() {
  const note = $('gpuNote');
  const btn = $('relaunchBtn');
  if (!note || !btn) return;
  const pending = gpuRunning != null && gpuRunning !== (S.gpu !== false);
  note.hidden = !pending;
  btn.hidden = !pending;
}

let regionInfo = null;
const eventShown = (e) => { const v = S?.events?.show?.[e.id]; return typeof v === 'boolean' ? v : (e.dflt ?? !e.world); };
async function loadRegionInfo() {
  try { regionInfo = await api.invoke('tracker-data'); } catch { regionInfo = null; }
  return regionInfo;
}
function renderRegionNow() {
  const el = $('regionNow');
  if (!el) return;
  const d = regionInfo;
  if (!d) { el.textContent = ''; return; }
  const srv = d.server ? t('{server} ({region})', { server: d.server.name, region: t(d.server.regionName || '') }) : '';
  el.textContent = d.source === 'server' ? t('Following your server: {s}', { s: srv })
    : d.source === 'chosen' ? (srv ? t('Your server: {s}. The events follow the region chosen above', { s: srv }) : t('The events follow the region chosen above'))
      : t('Your server isn’t known yet (it is once you’re in the game with the meter running): Europe until then');
}
const REM_MODES = [['off', 'Off'], ['once', 'Next one only'], ['daily', 'Once a day'], ['weekly', 'Once a week'], ['always', 'Every time']];
function leadText(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? (m ? t('{h} h {m} m before', { h, m }) : t('{h} h before', { h })) : t('{n} min before', { n: m });
}
const LEADS = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440];
const leadNext = (min, dir) => (dir > 0 ? (LEADS.find((v) => v > min) ?? 1440) : ([...LEADS].reverse().find((v) => v < min) ?? 1));
function leadSpan(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? (m ? t('{h} h {m} m', { h, m }) : t('{h} h', { h })) : t('{m} min', { m });
}
function leadInputs(min) {
  return `<span class="step"><button data-lead="-1"${min <= 1 ? ' disabled' : ''} title="${esc(t('Less time before'))}" aria-label="${esc(t('Less time before'))}">−</button>`
    + `<b>${esc(leadSpan(min))}</b><button data-lead="1"${min >= 1440 ? ' disabled' : ''} title="${esc(t('More time before'))}" aria-label="${esc(t('More time before'))}">+</button></span>`;
}
function leadEditor(min) {
  return `<div class="leadset"><span>${esc(t('Remind me'))}</span>${leadInputs(min)}<span>${esc(t('before'))}</span></div>`;
}
function wireLeadEditor(row, cur, save) {
  row.querySelectorAll('[data-lead]').forEach((b) => { b.onclick = () => save(leadNext(cur(), Number(b.dataset.lead))); });
}

const CAT_NAMES = { shugo: 'Shugo Festival', bosses: 'Abyss bosses' };
function eventCategories(events) {
  const tabs = (regionInfo?.tabs || []).filter(([k]) => k !== 'next');
  const lands = regionInfo?.lands || {};
  const keys = Object.keys(lands);
  const mine = keys.find((k) => lands[k].faction && lands[k].faction === regionInfo?.server?.faction);
  const order = mine ? [mine, ...keys.filter((k) => k !== mine)] : keys;
  const out = [];
  for (const [k, l] of tabs) {
    if (k === 'world') {
      for (const land of order) {
        const L = lands[land] || {};
        out.push({ key: `land:${land}`, title: t(L.name || land), sub: L.faction ? t('World bosses · {f} lands', { f: t(L.faction) }) : t('World bosses'), color: L.color || null, world: true, list: events.filter((e) => e.world && e.land === land) });
      }
    } else out.push({ key: `tab:${k}`, title: t(CAT_NAMES[k] || l), sub: '', color: null, world: false, list: events.filter((e) => !e.world && e.tab === k) });
  }
  return out.filter((c) => c.list.length);
}

const remOpen = new Map();
function renderReminderList() {
  const box = $('remList');
  if (!box) return;
  const list = (regionInfo?.events || []).filter((e) => e.on && eventShown(e));
  if (!list.length) { box.textContent = t('No events known for this region.'); return; }
  const row = (e) => {
    const r = S.events?.reminders?.[e.id] || {};
    const mode = r.mode || 'off';
    return `<div class="rem" data-rem="${esc(e.id)}"><b><i style="background:${esc(e.color || '')}"></i>${esc(t(e.name))}</b>`
      + `<div class="pills">${REM_MODES.map(([k, l]) => `<button data-mode="${k}" class="${mode === k ? 'on' : ''}">${esc(t(l))}</button>`).join('')}</div>`
      + (mode !== 'off' ? `<div class="chips"><button data-when="before" class="${r.before !== false ? 'on' : ''}">${esc(leadText(r.lead || S.events?.lead || 5))}</button><button data-when="start" class="${r.start !== false ? 'on' : ''}">${esc(t('When it starts'))}</button></div>` : '')
      + (mode !== 'off' && r.before !== false ? leadEditor(r.lead || S.events?.lead || 5) : '')
      + '</div>';
  };
  box.innerHTML = eventCategories(list).map((c) => {
    const on = c.list.filter((e) => (S.events?.reminders?.[e.id]?.mode || 'off') !== 'off').length;
    const open = remOpen.has(c.key) ? remOpen.get(c.key) : on > 0;
    return `<details class="remcat" data-cat="${esc(c.key)}"${open ? ' open' : ''}><summary><i style="background:${esc(c.color || 'var(--sub)')}"></i><b>${esc(c.title)}</b>${c.sub ? `<small>${esc(c.sub)}</small>` : ''}<small class="cnt">${esc(on ? t('{n} on', { n: on }) : t('none on'))}</small></summary>${c.list.map(row).join('')}</details>`;
  }).join('');
  box.querySelectorAll('details.remcat').forEach((d) => { d.ontoggle = () => { remOpen.set(d.dataset.cat, d.open); }; });
  box.querySelectorAll('.rem').forEach((row) => {
    const id = row.dataset.rem;
    row.querySelectorAll('button[data-mode], button[data-when]').forEach((b) => {
      b.onclick = async () => {
        const cur = S.events?.reminders?.[id] || {};
        let next;
        if (b.dataset.mode) {
          next = { mode: b.dataset.mode };
          if (b.dataset.mode !== 'off' && (!cur.mode || cur.mode === 'off')) { if (cur.before === undefined) next.before = true; if (cur.start === undefined) next.start = true; }
        } else {
          const k = b.dataset.when;
          const other = k === 'before' ? 'start' : 'before';
          next = cur[k] !== false && cur[other] === false ? { mode: 'off' } : { [k]: cur[k] === false };
        }
        S = await api.invoke('set-settings', { events: { reminders: { [id]: next } } });
        renderReminderList();
      };
    });
    wireLeadEditor(row, () => Number(S.events?.reminders?.[id]?.lead) || Number(S.events?.lead) || 5, async (minutes) => {
      S = await api.invoke('set-settings', { events: { reminders: { [id]: { lead: minutes } } } });
      renderReminderList();
    });
  });
}

let evQuery = '';
function evMatches(e, c, words) {
  if (!words.length) return true;
  const hay = [t(e.name), e.name, e.area ? t(e.area) : '', c.title, c.sub].join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}
function renderBossList() {
  const box = $('bossList');
  if (!box) return;
  const evs = (regionInfo?.events || []).filter((e) => e.on);
  const cats = eventCategories(evs);
  const count = $('evCount');
  if (count) count.textContent = cats.length ? t('{n} of {m} shown', { n: evs.filter(eventShown).length, m: evs.length }) : '';
  if (!cats.length) { box.innerHTML = `<div class="trk-empty">${esc(regionInfo ? t('No events known for this region.') : t('Loading…'))}</div>`; syncAllNone('data-evall', 0, 0); return; }
  const words = evQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const html = cats.map((c) => {
    const list = c.list.filter((e) => evMatches(e, c, words));
    if (!list.length) return '';
    const on = list.filter(eventShown).length;
    const allOn = on === list.length;
    return `<div class="evcat"><div class="evh"><i style="background:${esc(c.color || 'var(--sub)')}"></i><b>${esc(c.title)}</b>${c.sub ? `<small>${esc(c.sub)}</small>` : ''}`
      + `<small class="cnt">${esc(t('{n} of {m}', { n: on, m: list.length }))}</small>${UI.allNone(`data-bossall="${esc(c.key)}"`, { all: t('All'), none: t('None'), allOff: allOn, noneOff: !on })}</div>`
      + `<div class="evrows">${list.map((e) => `<label class="evi${eventShown(e) ? ' on' : ''}"><input type="checkbox" data-show="${esc(e.id)}"${eventShown(e) ? ' checked' : ''}><span>${esc(t(e.name))}</span>${e.world ? `<small>${esc(t(e.area))}</small>` : ''}</label>`).join('')}</div></div>`;
  }).join('');
  box.innerHTML = html || `<div class="trk-empty">${esc(t('Nothing found for “{q}”', { q: evQuery.trim() }))}</div>`;
  box.querySelectorAll('input[data-show]').forEach((el) => {
    el.onchange = async () => {
      S = await api.invoke('set-settings', { events: { show: { [el.dataset.show]: el.checked } } });
      el.closest('.evi')?.classList.toggle('on', el.checked);
      renderBossCounts();
      renderReminderList();
    };
  });
  document.querySelectorAll('[data-evall]').forEach((b) => {
    b.onclick = async () => {
      const ids = cats.flatMap((c) => c.list.filter((e) => evMatches(e, c, words)).map((e) => e.id));
      if (!ids.length) return;
      S = await api.invoke('set-settings', { events: { show: Object.fromEntries(ids.map((id) => [id, b.dataset.on === '1'])) } });
      renderBossList();
      renderReminderList();
    };
  });
  renderBossCounts();
  box.querySelectorAll('button[data-bossall]').forEach((b) => {
    b.onclick = async () => {
      const c = cats.find((x) => x.key === b.dataset.bossall);
      const ids = (c?.list || []).filter((e) => evMatches(e, c, words)).map((e) => e.id);
      S = await api.invoke('set-settings', { events: { show: Object.fromEntries(ids.map((id) => [id, b.dataset.on === '1'])) } });
      renderBossList();
      renderReminderList();
    };
  });
}
function renderBossCounts() {
  const box = $('bossList');
  if (!box) return;
  const evs = (regionInfo?.events || []).filter((e) => e.on);
  const count = $('evCount');
  if (count) count.textContent = t('{n} of {m} shown', { n: evs.filter(eventShown).length, m: evs.length });
  const all = [...box.querySelectorAll('input[data-show]')];
  syncAllNone('data-evall', all.filter((x) => !x.checked).length, all.filter((x) => x.checked).length);
  box.querySelectorAll('.evcat').forEach((cat) => {
    const boxes = [...cat.querySelectorAll('input[data-show]')];
    const on = boxes.filter((x) => x.checked).length;
    const cnt = cat.querySelector('.cnt');
    if (cnt) cnt.textContent = t('{n} of {m}', { n: on, m: boxes.length });
    for (const b of cat.querySelectorAll('button[data-bossall]')) b.disabled = b.dataset.on === '1' ? on === boxes.length : !on;
  });
}
function syncBossList() {
  const box = $('bossList');
  if (!box || !box.querySelector('input[data-show]')) { renderBossList(); return; }
  const evs = new Map((regionInfo?.events || []).map((e) => [e.id, e]));
  box.querySelectorAll('input[data-show]').forEach((el) => {
    const e = evs.get(el.dataset.show);
    const on = e ? eventShown(e) : el.checked;
    if (el.checked !== on) el.checked = on;
    el.closest('.evi')?.classList.toggle('on', on);
  });
  renderBossCounts();
}
let evSearchTimer = 0;
function wireEvSearch() {
  const q = $('evSearch');
  if (!q) return;
  q.oninput = () => {
    clearTimeout(evSearchTimer);
    evSearchTimer = setTimeout(() => { evQuery = q.value; renderBossList(); }, 120);
  };
}

let trk = null;
let trkQuery = '';
let trkOrder = null;
let trkPressed = false;
let trkWaiting = false;
const trkAfterPress = [];
let trkFrame = 0;
const TRK_ROWS = 200;
async function loadTracking() {
  try { const d = await api.invoke('tracking-list'); if (d && Array.isArray(d.items)) trk = d; } catch {  }
  return trk;
}
const tracked = () => (Array.isArray(S.track) ? S.track : []).filter((c) => !(Array.isArray(trk?.cubes) && trk.cubes.includes(c)));
const trkName = (it) => (it.known ? t(it.known) : t('Unnamed #{code}', { code: it.code }));
function landOf(faction) {
  const f = String(faction || '').toLowerCase();
  if (!f) return '';
  const L = Object.values(regionInfo?.lands || {}).find((l) => l && l.faction && f.startsWith(String(l.faction).toLowerCase()));
  return L ? t(L.name) : '';
}
function trkMatches(it, q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [trkName(it), it.known || '', `#${it.code}`, it.faction ? t(it.faction) : '', landOf(it.faction), it.type ? t(it.type) : '', it.where ? t(it.where) : '', ...(it.maps || []).map((m) => m.name || '')].join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}
function cubeMatches(q, big = false) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const hay = [t(big ? 'Large hidden cube' : 'Hidden cube'), big ? 'large hidden cube gold' : 'hidden cube', t('Cube'), t('Everywhere')].join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}
const CUBE_ROWS = [
  { code: 'cube', key: 'cubeNotice', name: 'Hidden cube', big: false },
  { code: 'cubebig', key: 'cubeBigNotice', name: 'Large hidden cube', big: true },
];
const cubeRowOf = (el) => CUBE_ROWS.find((r) => r.code === el?.dataset.code) || CUBE_ROWS[0];
function trkAll() {
  const items = trk?.items || [];
  const have = new Set(items.map((it) => it.code));
  return [...items, ...tracked().filter((c) => !have.has(c)).map((code) => ({ code, name: null, custom: false, known: null, uses: 0, last: 0, maps: [], missing: true }))];
}
function trkSort() {
  const track = tracked();
  const rank = (it) => (track.includes(it.code) ? track.indexOf(it.code) : Infinity);
  trkOrder = trkAll().filter((it) => trkMatches(it, trkQuery)).sort((a, b) => rank(a) - rank(b) || (b.last || 0) - (a.last || 0)).map((it) => it.code);
}
function trkMeta(it) {
  const maps = (it.maps || []).map((m) => m.name).filter(Boolean);
  const place = it.where ? t(it.where) : landOf(it.faction) || maps.slice(0, 2).join(', ');
  return [it.faction ? t(it.faction) : '', place, it.type ? t(it.type) : '', it.missing ? t('not in the list') : ''].filter(Boolean).join(' · ');
}
function cubeMake(row = CUBE_ROWS[0]) {
  const el = document.createElement('div');
  el.className = `trk-row cube${row.big ? ' big' : ''}`;
  el.setAttribute('role', 'listitem');
  el.dataset.code = row.code;
  el.innerHTML = `<label class="trk-check"><input type="checkbox" data-cube="1"></label>${row.big ? CUBE_BIG_ICON : CUBE_ICON}`
    + `<div class="trk-main"><div><span class="trk-name">${esc(t(row.name))}</span></div><small class="trk-meta">${esc([t('Everywhere'), t('Cube')].join(' · '))}</small></div><span></span>`;
  el.querySelector('[data-cube]').onchange = (e) => { set(row.key, e.target.checked).then(() => cubePatch(el)); };
  return el;
}
function cubePatch(el) {
  const row = cubeRowOf(el);
  const on = S?.[row.key] !== false;
  el.classList.toggle('on', on);
  const box = el.querySelector('[data-cube]');
  if (box.checked !== on) box.checked = on;
  box.setAttribute('aria-label', t('Track {name}', { name: t(row.name) }));
  el.querySelector('.trk-check').title = t(on ? 'Stop tracking it' : 'Track it: a notice when one is in view');
}
const NODE_ICONS = '../../assets/nodes/';
const CUBE_ICON = '<img class="trk-ic cube" src="../../assets/map/hidden-cube.webp" alt="" draggable="false" data-l="◆">';
const CUBE_BIG_ICON = '<img class="trk-ic cube" src="../../assets/map/large-hidden-cube.webp" alt="" draggable="false" data-l="◆">';
const badIcons = new Set();
const nodeIcon = (it) => (it.icon && /^[A-Za-z0-9_]+$/.test(it.icon) && !badIcons.has(it.icon) ? `<img class="trk-ic" src="${NODE_ICONS}${it.icon}.webp" alt="" loading="lazy" draggable="false" data-icon="${it.icon}" data-l="${esc((trkName(it)[0] || '?').toUpperCase())}">` : `<span class="trk-ic glyph" aria-hidden="true">${esc((trkName(it)[0] || '?').toUpperCase())}</span>`);
document.addEventListener('error', (e) => {
  const el = e.target;
  if (!el || el.tagName !== 'IMG' || !el.classList.contains('trk-ic')) return;
  if (el.dataset.icon) badIcons.add(el.dataset.icon);
  const sp = document.createElement('span');
  sp.className = 'trk-ic glyph';
  sp.setAttribute('aria-hidden', 'true');
  sp.textContent = el.dataset.l || '?';
  el.replaceWith(sp);
}, true);
function trkMake(it) {
  const el = document.createElement('div');
  el.className = 'trk-row';
  el.setAttribute('role', 'listitem');
  el.dataset.code = String(it.code);
  el.dataset.missing = it.missing ? '1' : '';
  el.innerHTML = `<label class="trk-check"><input type="checkbox" data-track="${it.code}"></label>${nodeIcon(it)}`
    + `<div class="trk-main"><div><span class="trk-name"></span></div><small class="trk-meta"></small></div><span></span>`;
  el.querySelector('[data-track]').onchange = (e) => trkTick(e.target);
  return el;
}
function trkPatch(el, it, track) {
  const on = track.includes(it.code);
  const name = trkName(it);
  el.classList.toggle('on', on);
  const box = el.querySelector('[data-track]');
  if (box.checked !== on) box.checked = on;
  box.setAttribute('aria-label', t('Track {name}', { name }));
  el.querySelector('.trk-check').title = t(on ? 'Stop tracking it' : 'Track it: a notice when one is in view');
  const nb = el.querySelector('.trk-name');
  if (nb && nb.textContent !== name) nb.textContent = name;
  const meta = trkMeta(it);
  const mt = el.querySelector('.trk-meta');
  if (mt.textContent !== meta) mt.textContent = meta;
}
function renderTrackList(force = false) {
  const box = $('trkList');
  if (!box) return;
  const active = document.activeElement;
  if (!force && (trkPressed || (active?.classList?.contains('trk-edit') && box.contains(active)))) { trkWaiting = true; return; }
  trkWaiting = false;
  const all = trkAll();
  const byCode = new Map(all.map((it) => [it.code, it]));
  if (!trkOrder) trkSort();
  const placed = new Set(trkOrder);
  const fresh = all.filter((it) => !placed.has(it.code) && trkMatches(it, trkQuery)).sort((a, b) => (b.last || 0) - (a.last || 0)).map((it) => it.code);
  trkOrder = [...fresh, ...trkOrder.filter((c) => byCode.has(c))];
  const track = tracked();
  const items = trk?.items || [];
  const count = $('trkCount');
  if (count) count.textContent = `${t('{n} nodes', { n: items.length.toLocaleString() })} · ${t('{k} tracked', { k: track.length })}`;
  const cubesShown = CUBE_ROWS.filter((r) => cubeMatches(trkQuery, r.big));
  syncAllNone('data-trkall', trkShown().filter((c) => !track.includes(c)).length + cubesShown.filter((r) => S?.[r.key] === false).length, trkShown().filter((c) => track.includes(c)).length + cubesShown.filter((r) => S?.[r.key] !== false).length);
  const note = (text) => { box.innerHTML = `<div class="trk-empty">${esc(text)}</div>`; };
  if (!trk) return note(t('Loading…'));
  const shown = trkOrder.slice(0, TRK_ROWS);
  const withCube = cubesShown.length > 0;
  if (!shown.length && !withCube) return note(all.length ? t('Nothing found for “{q}”', { q: trkQuery.trim() }) : t('No nodes in the list'));
  const rows = new Map([...box.querySelectorAll('.trk-row:not(.cube)')].map((el) => [Number(el.dataset.code), el]));
  for (const el of box.querySelectorAll('.trk-empty, .trk-more')) el.remove();
  let prev = null;
  for (const row of CUBE_ROWS) {
    let cubeEl = box.querySelector(`.trk-row.cube[data-code="${row.code}"]`);
    if (cubesShown.includes(row)) {
      if (!cubeEl) cubeEl = cubeMake(row);
      cubePatch(cubeEl);
      const at = prev ? prev.nextSibling : box.firstChild;
      if (cubeEl !== at) box.insertBefore(cubeEl, at);
      prev = cubeEl;
    } else cubeEl?.remove();
  }
  for (const code of shown) {
    const it = byCode.get(code);
    let el = rows.get(code);
    rows.delete(code);
    if (el && el.dataset.missing !== (it.missing ? '1' : '')) { el.remove(); el = null; }
    if (!el) el = trkMake(it);
    trkPatch(el, it, track);
    const at = prev ? prev.nextSibling : box.firstChild;
    if (el !== at) box.insertBefore(el, at);
    prev = el;
  }
  for (const el of rows.values()) el.remove();
  if (trkOrder.length > shown.length) {
    const more = document.createElement('div');
    more.className = 'trk-empty trk-more';
    more.textContent = t('{n} more: search to find them', { n: (trkOrder.length - shown.length).toLocaleString() });
    box.appendChild(more);
  }
}
function redrawTracking() {
  renderCubeDot();
  if (trkFrame || tab !== 'tracking') return;
  trkFrame = requestAnimationFrame(() => { trkFrame = 0; renderTrackList(); });
}
async function trkTick(box) {
  const code = Number(box.dataset.track);
  const cur = tracked();
  const next = box.checked ? (cur.includes(code) ? cur : [...cur, code]) : cur.filter((c) => c !== code);
  await set('track', next);
  renderTrackList(true);
}
let trkSearchTimer = null;
function wireTracking() {
  const q = $('trkSearch');
  if (q) {
    q.oninput = () => {
      clearTimeout(trkSearchTimer);
      trkSearchTimer = setTimeout(() => {
        trkQuery = q.value;
        trkOrder = null;
        const box = $('trkList');
        if (box) box.textContent = '';
        renderTrackList(true);
      }, 120);
    };
  }
  const box = $('trkList');
  if (box) box.addEventListener('pointerdown', () => { trkPressed = true; }, true);
  document.querySelectorAll('[data-trkall]').forEach((b) => {
    b.onclick = async () => {
      const all = b.dataset.on === '1', shown = trkShown();
      const patch = { track: all ? PICK.all(tracked(), shown).next : PICK.none(tracked(), shown) };
      for (const r of CUBE_ROWS) if (cubeMatches(trkQuery, r.big)) patch[r.key] = all;
      S = await api.invoke('set-settings', patch);
      renderTrackList(true);
    };
  });
}
const trkShown = () => (trkOrder || []).filter((c) => (trk?.items || []).some((it) => it.code === c));
for (const ev of ['pointerup', 'pointercancel']) {
  window.addEventListener(ev, () => {
    if (!trkPressed) return;
    trkPressed = false;
    setTimeout(() => {
      for (const fn of trkAfterPress.splice(0)) { try { fn(); } catch {  } }
      if (trkWaiting) renderTrackList();
    }, 0);
  }, true);
}
api.on('tracking', (d) => { if (d && Array.isArray(d.items)) { trk = d; redrawTracking(); } });

let ring = null;
function renderCubeDot() {
  for (const el of document.querySelectorAll('#trkList .trk-row.cube')) cubePatch(el);
}
function ringWarnShow() { for (const el of document.querySelectorAll('.rg-warn')) el.hidden = !ring?.blocked; }
function renderRing() {
  ringWarnShow();
  if (!$('ringPlaceBtn')) return;
  redrawTracking();
}
api.on('ring-mode', (r) => { if (r && typeof r === 'object') { ring = r; renderRing(); } });

let peekObs = null;
let peekInView = false;
let peekOn = false;
let peekLast = 0;
let peekTimer = 0;
function ringPeekWatch() {
  peekObs?.disconnect();
  peekObs = null;
  const card = document.querySelector('.ringguide');
  if (card && typeof IntersectionObserver === 'function') {
    peekObs = new IntersectionObserver((es) => { peekInView = es.some((e) => e.isIntersecting); ringPeekAsk(); });
    peekObs.observe(card);
    return;
  }
  peekInView = false;
  ringPeekAsk();
}
function ringPeekAsk() {
  const on = peekInView && document.visibilityState === 'visible';
  if (on === peekOn) return;
  peekOn = on;
  api.invoke('ring-peek', on).catch(() => {});
  clearInterval(peekTimer);
  peekTimer = on ? setInterval(ringPeekStale, 1000) : 0;
}
function ringPeekStale() {
  const fig = document.querySelector('.rg-peek');
  if (!fig || fig.hidden || Date.now() - peekLast < 3000) return;
  fig.classList.add('stale');
  const cap = fig.querySelector('figcaption');
  if (cap) cap.textContent = t('No picture now');
}
document.addEventListener('visibilitychange', ringPeekAsk);
api.on('ring-pic', (p) => {
  const fig = document.querySelector('.rg-peek');
  const cv = fig?.querySelector('canvas');
  if (!peekOn || !cv || !p || !Number.isInteger(p.w) || !Number.isInteger(p.h) || p.w < 1 || p.h < 1 || !p.g || p.g.length !== p.w * p.h) return;
  if (cv.width !== p.w) cv.width = p.w;
  if (cv.height !== p.h) cv.height = p.h;
  const cx = cv.getContext('2d');
  const img = cx.createImageData(p.w, p.h);
  for (let i = 0, j = 0; i < p.g.length; i++, j += 4) { const v = p.g[i]; img.data[j] = v; img.data[j + 1] = v; img.data[j + 2] = v; img.data[j + 3] = 255; }
  cx.putImageData(img, 0, 0);
  peekLast = Date.now();
  fig.hidden = false;
  fig.classList.remove('stale');
  const cap = fig.querySelector('figcaption');
  if (cap) cap.textContent = t('What the meter sees');
});
setInterval(() => { if (tab === 'tracking' && document.visibilityState === 'visible') renderTrackList(); }, 30000);

let petData = null;
let petQuery = '';
let petFilter = 'all';
let petKinds = [];
let petOrder = null;
async function loadPets() {
  try { const d = await api.invoke('pets-data'); if (d && Array.isArray(d.pets)) petData = d; } catch {  }
  return petData;
}
api.on('pets-state', (st) => { if (!petData) return; petData.state = st; if (tab === 'pets' && !finding()) renderPets(); });
const petSide = () => { const s = Number(S?.lastServer) || 0; return s >= 2000 && s <= 2999 ? 'A' : s >= 1000 && s < 2000 ? 'E' : ''; };
function agoText(at) {
  const m = Math.floor((Date.now() - at) / 60000);
  if (m < 1) return t('just now');
  if (m < 60) return t('{n} min ago', { n: m });
  if (m < 24 * 60) return t('{n} h ago', { n: Math.floor(m / 60) });
  return new Date(at).toLocaleDateString();
}
function renderPetsWhen() {
  const el = $('petsWhen');
  if (!el) return;
  const st = petData?.state;
  el.textContent = !st?.at ? t('Your pets show once you enter the game')
    : t(st.fresh ? '{name}: read {ago}' : '{name}: as of {ago}', { name: st.char || '', ago: agoText(st.at) });
}
function petEntries(track) {
  const ids = new Set(petData.pets.map((p) => p.id));
  return [...petData.pets, ...track.filter((id) => !ids.has(id)).map((id) => ({ id, name: `#${id}`, genus: '', from: [], missing: true }))];
}
function petMake(p) {
  const el = document.createElement('div');
  el.className = 'pet-row';
  el.setAttribute('role', 'listitem');
  el.dataset.id = String(p.id);
  el.innerHTML = `<label class="trk-check"><input type="checkbox" data-pet="${Number(p.id)}" aria-label="${esc(t('Track {name}', { name: p.name }))}"></label>`
    + (p.missing ? '<span class="pet-ic" aria-hidden="true"></span>' : `<img class="pet-ic" src="../../assets/pets/${Number(p.id)}.webp" alt="" loading="lazy" draggable="false">`)
    + '<div class="trk-main"><span class="trk-name"></span><small class="trk-meta"></small></div>'
    + '<div class="pet-prog"><b></b><span class="pet-bar"><i></i></span></div>';
  return el;
}
function petPatch(el, p, have, known, track, levels, side) {
  const r = have.get(p.id) || [0, 0];
  const on = track.includes(p.id);
  const need = levels[r[0]] || 0;
  const mine = known && !p.missing;
  el.classList.toggle('on', on);
  el.classList.toggle('max', mine && !need);
  const box = el.querySelector('[data-pet]');
  if (box.checked !== on) box.checked = on;
  el.querySelector('.trk-check').title = t(on ? 'Stop tracking it' : 'Track it: on screen with its level and souls');
  const lv = !mine ? '' : r[0] > 0 ? t('Lv {n}', { n: r[0] }) : t('Locked');
  const name = `${lv ? `<span class="pet-lv">${esc(lv)}</span>` : ''}${esc(p.name)}`;
  const nm = el.querySelector('.trk-name');
  if (nm.dmHtml !== name) { nm.dmHtml = name; nm.innerHTML = name; }
  const from = p.from.filter((f) => !side || !f[3] || f[3] === side);
  const names = [...new Set((from.length ? from : p.from).map((f) => f[1]))];
  const where = p.missing ? t('not in the list') : names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '');
  const kind = !p.missing && /^(Fera|Cogni|Natura|Varian)$/.test(p.genus || '') ? `<span class="pet-kind">${esc(t(p.genus))}</span>` : '';
  const metaHtml = kind && where ? `${kind}<span class="pet-sep"> · </span>${esc(where)}` : kind + esc(where);
  const meta = el.querySelector('.trk-meta');
  if (meta.dmHtml !== metaHtml) { meta.dmHtml = metaHtml; meta.innerHTML = metaHtml; }
  meta.hidden = !metaHtml;
  el.querySelector('.pet-prog b').textContent = !mine ? '–' : need ? `${r[1]} / ${need}` : t('Max');
  el.querySelector('.pet-bar i').style.width = `${mine ? (need ? Math.min(100, (r[1] / need) * 100) : 100).toFixed(1) : 0}%`;
}
function renderPets() {
  renderPetsWhen();
  const box = $('petList');
  if (!box) return;
  const empty = (text) => { if (box.dmEmpty !== text) { box.dmEmpty = text; box.innerHTML = `<div class="trk-empty">${esc(text)}</div>`; } };
  if (!petData) { empty(t('Loading…')); return; }
  const st = petData.state || {};
  const have = new Map((st.pets || []).map(([id, l, n]) => [id, [l, n]]));
  const known = have.size > 0;
  const track = petTicks();
  const levels = Array.isArray(petData.levels) ? petData.levels : [5, 25, 75];
  const all = petEntries(track);
  const byId = new Map(all.map((p) => [p.id, p]));
  const words = petQuery.toLowerCase().split(/\s+/).filter(Boolean);
  if (!petOrder) {
    const hay = (p) => `${p.name} ${p.from.map((f) => `${f[1]} ${f[4] || ''}`).join(' ')}`.toLowerCase();
    const list = all.filter((p) => words.every((w) => hay(p).includes(w)) && PETS.passes(p, { show: petFilter, kinds: petKinds }, track, have, levels));
    const rank = (p) => { const i = track.indexOf(p.id); return i < 0 ? Infinity : i; };
    list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    petOrder = list.map((p) => p.id);
  }
  const ids = petOrder.filter((id) => byId.has(id));
  const narrowed = words.length > 0 || petFilter !== 'all' || petKinds.length > 0;
  const count = $('petCount');
  if (count) count.textContent = `${narrowed ? t('{n} of {all} pets', { n: ids.length, all: petData.pets.length }) : t('{n} pets', { n: petData.pets.length })} · ${t('{k} tracked', { k: track.length })}`;
  if ($('petClear')) $('petClear').hidden = !narrowed;
  const listed = ids.filter((id) => !byId.get(id)?.missing);
  syncAllNone('data-petall', listed.filter((id) => !track.includes(id)).length, ids.filter((id) => track.includes(id)).length);
  if (!ids.length) { empty(t('No pets match')); return; }
  if (box.dmEmpty != null) { box.dmEmpty = null; box.replaceChildren(); }
  const rows = new Map([...box.querySelectorAll('.pet-row')].map((el) => [Number(el.dataset.id), el]));
  const side = petSide();
  let prev = null;
  for (const id of ids) {
    let el = rows.get(id);
    if (el) rows.delete(id);
    else el = petMake(byId.get(id));
    petPatch(el, byId.get(id), have, known, track, levels, side);
    if ((prev ? prev.nextElementSibling : box.firstElementChild) !== el) { if (prev) prev.after(el); else box.prepend(el); }
    prev = el;
  }
  for (const el of rows.values()) el.remove();
}
let petSearchTimer = null;
function wirePets() {
  const q = $('petSearch');
  if (q) q.oninput = () => { clearTimeout(petSearchTimer); petSearchTimer = setTimeout(() => { petQuery = q.value; petOrder = null; renderPets(); }, 120); };
  document.querySelectorAll('[data-pf]').forEach((b) => {
    b.onclick = () => {
      petFilter = b.dataset.pf;
      petOrder = null;
      document.querySelectorAll('[data-pf]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
      renderPets();
    };
  });
  document.querySelectorAll('[data-pk]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.pk;
      petKinds = petKinds.includes(k) ? petKinds.filter((x) => x !== k) : [...petKinds, k];
      petOrder = null;
      b.classList.toggle('on', petKinds.includes(k));
      b.setAttribute('aria-pressed', String(petKinds.includes(k)));
      renderPets();
    };
  });
  const clear = $('petClear');
  if (clear) {
    clear.onclick = () => {
      petQuery = ''; petFilter = 'all'; petKinds = []; petOrder = null;
      if (q) q.value = '';
      document.querySelectorAll('[data-pf]').forEach((x) => { x.classList.toggle('on', x.dataset.pf === 'all'); x.setAttribute('aria-checked', String(x.dataset.pf === 'all')); });
      document.querySelectorAll('[data-pk]').forEach((x) => { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
      renderPets();
    };
  }
  document.querySelectorAll('[data-petall]').forEach((b) => {
    b.onclick = async () => {
      if (!petData || !petOrder) return;
      const ids = petOrder.filter((id) => petData.pets.some((p) => p.id === id));
      const cur = petTicks();
      const next = b.dataset.on === '1' ? PICK.all(cur, ids).next : PICK.none(cur, petOrder);
      petTrack = next;
      try { await set('pets.track', next); } finally { if (petTrack === next) petTrack = null; }
      renderPets();
    };
  });
  const box = $('petList');
  if (box) {
    box.onchange = async (e) => {
      const el = e.target.closest?.('[data-pet]');
      if (!el) return;
      const id = Number(el.dataset.pet);
      const cur = petTicks();
      const next = el.checked ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((x) => x !== id);
      petTrack = next;
      try { await set('pets.track', next); } finally { if (petTrack === next) petTrack = null; }
      renderPets();
    };
  }
}
let petTrack = null;
const petTicks = () => petTrack || (Array.isArray(S.pets?.track) ? S.pets.track : []);
setInterval(() => { if (tab === 'pets' && document.visibilityState === 'visible') renderPetsWhen(); }, 30000);

function renderAbout() {
  api.invoke('app-version').then((v) => { const el = $('heroVer'); if (el && v) el.textContent = `v${v}`; }).catch(() => {});
  document.querySelectorAll('[data-goto]').forEach((b) => {
    b.onclick = () => { tab = b.dataset.goto; clearFind(); render(); $('wrap').scrollTop = 0; };
  });
}

function renderFightsInfo() {
  api.invoke('fights-info').then((r) => {
    const el = $('fightsInfo');
    if (!el || !r) return;
    const size = r.bytes >= 1048576 ? `${(r.bytes / 1048576).toFixed(r.bytes >= 104857600 ? 0 : 1)} MB` : `${Math.max(r.count ? 1 : 0, Math.round(r.bytes / 1024))} KB`;
    el.textContent = r.count ? t(r.count === 1 ? '1 fight saved, {size}' : '{n} fights saved, {size}', { n: r.count.toLocaleString(), size }) : t('None saved yet');
  }).catch(() => {});
}
setInterval(() => { if (tab === 'meter' && document.visibilityState === 'visible') renderFightsInfo(); }, 5000);

function wire() {
  document.querySelectorAll('[data-sw]').forEach((el) => { el.onchange = async () => { await setFrom(el.dataset.sw, el.dataset.not ? !el.checked : el.checked); if (el.dataset.sw === 'customColors' || el.dataset.sw === 'hideInGameMenus') render(); }; });
  document.querySelectorAll('[data-tg]').forEach((b) => { b.onclick = async () => { await setFrom(b.dataset.tg, !get(b.dataset.tg)); syncTgs(); }; });
  document.querySelectorAll('[data-rg]').forEach((el) => {
    el.oninput = () => {
      const v = Number(el.value);
      el.nextElementSibling.textContent = fmts[el.dataset.fmt || ''](v);
      set(el.dataset.rg, v);
    };
  });
  const chosen = async (el, v) => {
    await set(el.dataset.pl, el.dataset.num ? Number(v) : v);
    if (el.dataset.pl === 'events.region') regionInfo = null;
    if (el.dataset.pl === 'colorBy' || el.dataset.pl === 'historyMode' || el.dataset.pl === 'events.region') render();
  };
  document.querySelectorAll('[data-pl]').forEach((el) => {
    if (el.tagName === 'SELECT') { el.onchange = () => chosen(el, el.value); return; }
    el.querySelectorAll('button').forEach((b) => {
      b.onclick = async () => {
        el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        await chosen(el, b.dataset.v);
      };
    });
  });
  document.querySelectorAll('[data-color]').forEach((el) => { el.oninput = () => { const hex = document.querySelector(`[data-hex="${el.dataset.color}"]`); hex.value = el.value; hex.setCustomValidity(''); set(el.dataset.color, el.value); }; });
  document.querySelectorAll('[data-hex]').forEach(el => {
    el.oninput = async () => {
      const valid = /^#[0-9a-f]{6}$/i.test(el.value);
      el.setCustomValidity(valid ? '' : t('Enter a HEX color such as #6FB3FF.'));
      el.setAttribute('aria-invalid', String(!valid));
      if (valid) {
        const value = el.value.toLowerCase(), picker = document.querySelector(`[data-color="${el.dataset.hex}"]`);
        await set(el.dataset.hex, value);
        if (el.isConnected && picker?.isConnected && el.value.toLowerCase() === value) picker.value = value;
      }
    };
    el.onchange = () => { el.reportValidity(); };
  });
  bindColumns();
  document.querySelectorAll('[data-hk]').forEach((el) => {
    el.onclick = () => { el.classList.add('rec'); el.value = 'press keys…'; };
    el.onblur = () => { el.classList.remove('rec'); el.value = S.hotkeys?.[el.dataset.hk] || ''; };
    el.onkeydown = (e) => {
      e.preventDefault();
      if (e.key === 'Escape') { el.blur(); return; }
      if (e.key === 'Backspace' || e.key === 'Delete') { set('hotkeys.' + el.dataset.hk, ''); el.blur(); return; }
      const k = acceleratorKey(e);
      if (!k) return;
      const parts = [];
      if (e.ctrlKey) parts.push('Ctrl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      if (!parts.length && !/^(F\d{1,2}|num.+)$/.test(k)) { el.value = 'add Ctrl / Alt / Shift'; return; }
      parts.push(k);
      set('hotkeys.' + el.dataset.hk, parts.join('+')).then(() => { el.blur(); setTimeout(renderHotkeyErrors, 300); });
    };
  });
  document.querySelectorAll('[data-act]').forEach((b) => {
    b.onclick = async () => {
      const a = b.dataset.act;
      if (a === 'restart') api.invoke('restart-capture', {});
      if (a === 'admin') api.invoke('restart-capture', { elevate: true });
      if (a === 'npcap') api.invoke('npcap-install').catch(() => {});
      if (a === 'record') api.invoke('record', !snap?.capture?.recording);
      if (a === 'replay') api.invoke('replay');
      if (a === 'folder') api.invoke('open-folder', 'user');
      if (a === 'fightsfolder') api.invoke('open-folder', 'fights');
      if (a === 'recfolder') api.invoke('open-folder', 'recordings');
      if (a === 'relaunch') { b.disabled = true; api.invoke('relaunch').catch(() => { b.disabled = false; }); }
      if (a === 'overlaylink') {
        const ok = await api.invoke('copy-stream-overlay-link', b.dataset.piece || undefined).then(() => true, () => false);
        b.textContent = t(ok ? 'Copied!' : 'Try again');
        setTimeout(() => { b.textContent = t('Copy link'); }, 1500);
      }
      if (a === 'testnotice') api.invoke('test-notice').catch(() => {});
      if (a === 'testsys') api.invoke('test-sysalert').catch(() => {});
      if (a === 'testtrack') api.invoke('test-track-notice').catch(() => {});
      if (a === 'testcast') api.invoke('test-cast').catch(() => {});
      if (a === 'testlowhp' || a === 'testmech') api.invoke('test-alert', a === 'testmech' ? 'mech' : 'lowhp').catch(() => {});
      if (a === 'soundpick' || a === 'soundclear') soundAct(a, b.dataset.kind, b);
      if (a === 'ringplace') api.invoke('hud-edit', true, 'ring').catch(() => {});
      if (a === 'diag') {
        const d = await api.invoke('diag').catch((e) => ({ error: e.message }));
        await api.invoke('copy', JSON.stringify(d, null, 1));
        b.textContent = 'Copied!';
        setTimeout(() => { b.textContent = 'Copy diagnostics'; }, 1500);
      }
    };
  });
  wireReset();
}

function syncTgs() {
  DM.syncShows(document, get);
}

function syncControls(prev) {
  findIndex = null;
  syncRingGuide();
  if (tab === 'about' || !$('wrap') || finding()) return;
  const active = document.activeElement;
  const typing = active && active.closest?.('#wrap') && ((active.tagName === 'INPUT' && active.type !== 'checkbox') || active.tagName === 'SELECT');
  if (prev && !typing && ['customColors', 'colorBy', 'historyMode', 'hideInGameMenus'].some((k) => JSON.stringify(prev[k]) !== JSON.stringify(S[k]))) {
    const top = $('wrap').scrollTop;
    render();
    $('wrap').scrollTop = top;
    return;
  }
  document.querySelectorAll('[data-sw]').forEach((el) => { el.checked = (el.dataset.not ? !get(el.dataset.sw) : !!get(el.dataset.sw)) || (el.dataset.sw === 'captureAdmin' && !!S.hideInGameMenus); });
  syncTgs();
  renderGpu();
  syncSoundFiles();
  document.querySelectorAll('[data-pl]').forEach((el) => {
    const v = String(get(el.dataset.pl));
    if (el.tagName === 'SELECT') { if (el !== active && el.value !== v) el.value = v; return; }
    el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  });
  if (prev && !(active && active.classList?.contains('edit')) && ['columnOrder', 'columnNames', 'columns', 'showStagger', 'showCombatPower', 'showEquipmentPower', 'showPartyPingLevel'].some((k) => JSON.stringify(prev[k]) !== JSON.stringify(S[k]))) redrawColumns();
  document.querySelectorAll('[data-rg]').forEach((el) => {
    const v = get(el.dataset.rg);
    if (el === active || v == null) return;
    el.value = v;
    el.nextElementSibling.textContent = fmts[el.dataset.fmt || ''](Number(v));
  });
  document.querySelectorAll('[data-color]').forEach((el) => { const v = get(el.dataset.color); if (el !== active && v) el.value = v; });
  document.querySelectorAll('[data-hex]').forEach((el) => { const v = get(el.dataset.hex); if (el !== active && v) { el.value = v; el.setCustomValidity(''); } });
  document.querySelectorAll('[data-hk]').forEach((el) => { if (!el.classList.contains('rec')) el.value = S.hotkeys?.[el.dataset.hk] || ''; });
  if (tab === 'events' && prev && JSON.stringify([prev.events?.reminders, prev.events?.lead, prev.events?.show]) !== JSON.stringify([S.events?.reminders, S.events?.lead, S.events?.show])) renderReminderList();
  if (tab === 'events' && prev && JSON.stringify(prev.events?.show) !== JSON.stringify(S.events?.show)) syncBossList();
  if (tab === 'events' && prev && prev.lastServer !== S.lastServer) loadRegionInfo().then(() => { renderRegionNow(); renderBossList(); renderReminderList(); });
  if (tab === 'tracking' && prev && JSON.stringify([prev.track, prev.cubeNotice, prev.cubeBigNotice, prev.ring?.on]) !== JSON.stringify([S.track, S.cubeNotice, S.cubeBigNotice, S.ring?.on])) redrawTracking();
  if (tab === 'pets' && prev && JSON.stringify([prev.pets?.track, prev.lastServer]) !== JSON.stringify([S.pets?.track, S.lastServer])) renderPets();
  if (tab === 'chars' && prev && JSON.stringify(prev.chars?.show) !== JSON.stringify(S.chars?.show)) window.DMCharsTab?.changed();
}

function acceleratorKey(e) {
  const c = e.code || '';
  let m;
  if ((m = /^Key([A-Z])$/.exec(c))) return m[1];
  if ((m = /^Digit(\d)$/.exec(c))) return m[1];
  if ((m = /^Numpad(\d)$/.exec(c))) return `num${m[1]}`;
  const numpad = { NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec' };
  if (numpad[c]) return numpad[c];
  if (/^F\d{1,2}$/.test(c)) return c;
  const named = {
    Space: 'Space', Tab: 'Tab', Enter: 'Enter', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
    ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
  };
  return named[c] || null;
}

async function renderHotkeyErrors() {
  const errs = await api.invoke('hotkey-errors').catch(() => ({}));
  document.querySelectorAll('[data-hk]').forEach((el) => {
    const bad = errs[el.dataset.hk];
    el.classList.toggle('bad', !!bad);
    el.title = bad ? 'This key combination is used by another program (or not allowed): pick another one' : '';
  });
}

function captureWords(c) {
  if (c.error && (!c.helper || c.failed)) return ['bad', 'Capture problem'];
  if (c.gameState === 'closed' || c.game === false) return ['wait', 'Waiting for AION 2'];
  if (c.state === 'locked' && c.lost) return ['wait', 'Reconnecting…'];
  if (c.state === 'locked') return ['ok', 'Reading the game'];
  return ['wait', 'Looking for the game’s connection'];
}
const CAP_STATS = ['candidates', 'segments', 'events', 'frames', 'resyncs', 'tcp', 'lastEventAt', 'accuracy'];
let capStats = null;
function renderStatus() {
  const el = $('capStatus');
  if (!el) return;
  const c = { ...(snap?.capture || {}), ...(capStats || {}) };
  const now = $('capNow');
  if (now) {
    const [cls, words] = snap ? captureWords(c) : ['wait', '…'];
    now.className = `capnow ${cls}`;
    now.querySelector('b').textContent = words === '…' ? words : t(words);
  }
  const lines = [];
  lines.push(`<b>State:</b> ${c.state === 'locked' ? 'connected to game' : c.state === 'detecting' ? 'detecting game connection' : 'searching'}${c.connection ? ` (${esc(c.connection)}${c.loopback ? ', via loopback' : ''})` : ''}`);
  lines.push(`<b>Method:</b> ${c.mode === 'npcap' ? 'Npcap' : c.mode === 'raw' ? 'raw socket (admin)' : '—'}${c.admin ? ' · running as admin' : ''}${c.helper ? '' : ' · helper not connected'}`);
  if (c.npcapVersion) lines.push(`<b>Npcap:</b> ${esc(c.npcapVersion)}${c.npcapTested && c.npcapVersion !== c.npcapTested ? ` · ${esc(t('DaevaMeter is tested with {version}', { version: c.npcapTested }))}` : ''}`);
  else if (c.npcap === false) lines.push(`<b>Npcap:</b> ${esc(t('not installed'))}`);
  if (c.error) lines.push(`<b>Problem:</b> ${esc(c.error)}`);
  lines.push(`<b>Game window:</b> ${c.game === true ? 'found' : c.game === false ? 'not found' : '—'}  <b>Traffic:</b> ${c.segments || 0} segments, ${c.events || 0} events${c.resyncs ? `, ${c.resyncs} resyncs` : ''}`);
  if (c.tcp) lines.push(`<b>TCP:</b> ${c.tcp.dup} retransmits removed, ${c.tcp.gaps} capture gaps`);
  const a = c.accuracy;
  if (a && a.hpUpdates > 0) {
    lines.push(`<b>Data check:</b> ${a.hpMatchedPct.toFixed(a.hpMatchedPct >= 99.95 ? 0 : 1)}% of monster HP loss matched to hits the meter decoded (${a.hpUpdates} HP updates${a.unmatched ? `, ${a.unmatched} unmatched` : ''}${a.silentHits ? `, ${a.silentHits} hits with no effect` : ''})`);
  }
  el.innerHTML = lines.join('\n');
  const rb = $('recBtn');
  if (rb) rb.textContent = c.recording ? 'Stop recording' : 'Record raw capture';
}

let npcapState = null;
api.on('npcap-progress', (st) => {
  npcapState = st;
  const b = $('npcapBtn');
  if (!b) return;
  b.textContent = npcapLabel();
  b.disabled = st?.phase === 'download' || st?.phase === 'install';
  b.title = st?.phase === 'error' ? st.error || '' : '';
});
function npcapLabel(st = npcapState) {
  const v = st?.version || snap?.capture?.npcapTested || '';
  switch (st?.phase) {
    case 'download': return `${t('Downloading Npcap {version}…', { version: v })} ${Math.floor((st.progress || 0) * 100)}%`;
    case 'install': return t('Npcap’s installer is open');
    case 'done': return t('Npcap installed: starting capture…');
    case 'error': return t('Opened npcap.com instead');
    default: return v ? t('Get Npcap {version}', { version: v }) : t('Get Npcap');
  }
}

function menuStatusText(st) {
  if (st.mode === 'aion1') return t('You play with the AION 1 style controls (cursor always shown): game menus can’t be told apart there, so this stays off');
  if (st.mode !== 'aion2') return '';
  if (st.keysHidden) return t('Paused until DaevaMeter starts as administrator: Windows hides held keys from it this time');
  if (!st.watching) return t('Ready: works while the game is in front');
  if (!st.live) return t('Waiting for the capture helper…');
  if (st.menuOpen) return t('A game menu is open: meter hidden');
  return st.cursor ? t('Cursor showing (a peek): meter stays') : t('Under testing');
}

async function renderMenuStatus() {
  if (!$('menuStatus') || document.visibilityState !== 'visible') return;
  let st;
  try { st = await api.invoke('menu-status'); } catch { return; }
  const el = $('menuStatus');
  if (el) el.textContent = st?.on ? menuStatusText(st) : '';
}
setInterval(renderMenuStatus, 500);

async function init() {
  await window.DMI18n?.ready;
  S = await api.invoke('get-settings');
  applyTheme(S, { solid: true, noScale: true, rest: true });
  F = (await api.invoke('features').catch(() => null)) || F;
  api.invoke('app-version').then((v) => { if (v) $('about').textContent = `DaevaMeter v${v} · by Nemesis`; }).catch(() => {});
  TABS = ALL_TABS.filter(([k]) => k !== 'tracking' || F.tracking !== false);
  applyTheme(S, { solid: true, noScale: true, rest: true });
  snap = await api.invoke('get-snapshot');
  capStats = Object.fromEntries(CAP_STATS.filter((k) => snap?.capture && k in snap.capture).map((k) => [k, snap.capture[k]]));
  api.on('cap-stats', (d) => { capStats = d; renderStatus(); });
  const asked = tabOf(new URLSearchParams(location.search).get('tab'));
  if (asked && TABS.some(([k]) => k === asked)) tab = asked;
  render();
  api.on('snapshot', (d) => { snap = d; renderStatus(); });
  api.on('settings-tab', (asked) => {
    const k = tabOf(asked);
    if ((k === tab && !finding()) || !TABS.some(([key]) => key === k)) return;
    tab = k;
    clearFind();
    render();
    $('wrap').scrollTop = 0;
  });
  api.on('settings', (s) => {
    const prev = S;
    S = s;
    applyTheme(S, { solid: true, noScale: true, rest: true });
    syncControls(prev);
  });
  const find = $('find');
  find.oninput = () => {
    findQuery = find.value;
    $('findClear').hidden = !finding();
    render();
    $('wrap').scrollTop = 0;
  };
  find.onkeydown = (e) => {
    if (e.key === 'Escape') { clearFind(); render(); } else if (e.key === 'Enter') $('wrap').querySelector('.hit')?.click();
  };
  $('findClear').onclick = () => { clearFind(); render(); find.focus(); };
  $('wrap').addEventListener('scroll', () => { if (!spyFrame) spyFrame = requestAnimationFrame(() => { spyFrame = 0; spySubs(); }); }, { passive: true });
  const letGo = () => { if (spyHeld) { spyHeld = null; spySubs(); } };
  for (const ev of ['wheel', 'pointerdown', 'touchstart']) $('wrap').addEventListener(ev, letGo, { passive: true });
  document.addEventListener('keydown', (e) => { if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(e.key) && e.target.closest?.('#wrap')) letGo(); });
  window.addEventListener('resize', () => spySubs());
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyF') { e.preventDefault(); find.focus(); find.select(); } });
  $('hudEdit').onclick = () => api.invoke('hud-edit', true, HUD_PICK[tab] ? { pick: HUD_PICK[tab] } : undefined).catch(() => {});
}
init();
