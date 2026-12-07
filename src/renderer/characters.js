'use strict';
const { esc, applyTheme, t } = DM;
const CUR = window.DMCurrencies;
const api = window.meter;
const $ = (id) => document.getElementById(id);
let S = null;
let V = { v: 1, current: null, guess: null, chars: [] };
let hud = false;
let told = false;
function room(r) {
  if (!r || !(r.width > 0) || !(r.height > 0)) return;
  const st = document.documentElement.style;
  st.setProperty('--room-w', `${Math.floor(r.width)}px`);
  st.setProperty('--room-h', `${Math.floor(r.height)}px`);
}
const flash = { key: null, seen: new Map() };

function look() {
  if (!S) return;
  const c = S.chars || {};
  const k = Math.max(0.6, Math.min(1.6, Number(c.scale) || 1));
  applyTheme(S, { noScale: true, fs: `${(13 * k).toFixed(2)}px`, alpha: String(Math.max(0.3, Math.min(1, Number(c.opacity) || 0.92))) });
  document.documentElement.dataset.bare = c.style === 'text' ? '1' : '0';
  document.documentElement.dataset.title = c.title === false ? '0' : '1';
  document.documentElement.dataset.ct = c.clickThrough === true ? '1' : '0';
  document.documentElement.dataset.hud = hud ? '1' : '0';
}

function amount(v) {
  if (!Number.isFinite(v)) return '–';
  return S?.numberFormat === 'full' || Math.abs(v) < 10000 ? Math.round(v).toLocaleString('en-US') : DM.fmtNum(v, 'short');
}
function when(ms) {
  if (!(ms > 0)) return '';
  const d = new Date(ms);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return t('just now');
  if (s < 3600) return t('{n} min ago', { n: Math.round(s / 60) });
  if (s < 86400) return t('{n} h ago', { n: Math.round(s / 3600) });
  return t('{n} d ago', { n: Math.round(s / 86400) });
}
const JOIN_ONE = 'Join this character with DaevaMeter running to get it';
const classIcon = (cls) => DM.CLASS_ICONS?.[cls] || '';
const className = (cls) => (cls ? t(DM.classInfo(cls).name) : '');
const iconHtml = (key) => `<img src="${CUR.icon(key)}" alt="" draggable="false">`;

const guessed = () => (V.guess ? { ...V.guess, current: true, guess: true, currencies: [], tickets: [], walletAt: 0, seenAt: 0, lost: (V.chars || []).find((c) => c.key === V.guess.key)?.lost } : null);
const headChar = () => V.chars.find((c) => c.current) || guessed() || V.chars[0] || null;
const waiting = () => ({ key: 'waiting', name: t('Your character'), cls: 0, level: 0, gs: 0, cp: 0, current: false, currencies: [], tickets: [], walletAt: 0, waiting: true });
const example = () => ({ key: 'example', name: t('Your character'), cls: 0, level: 0, gs: 0, cp: 0, current: true, currencies: [], tickets: [], walletAt: 0, example: true });
const shown = () => CUR.picked(S?.chars?.show);
const isOpen = () => S?.chars?.open === true;

function put(el, html) { if (el.dmHtml !== html) { el.dmHtml = html; el.innerHTML = html; } }

function drawHead(c) {
  const img = $('cls');
  const src = classIcon(c.cls);
  if (img.getAttribute('src') !== src) { if (src) img.setAttribute('src', src); else img.removeAttribute('src'); }
  img.dataset.tip = className(c.cls);
  put($('name'), esc(c.name));
  put($('lv'), c.level ? esc(t('Lv {n}', { n: c.level })) : '');
  const v = (n) => (n > 0 ? Math.round(n).toLocaleString('en-US') : '–');
  put($('pw'), `<span data-tip="${esc(t('Gear Score'))}">${esc(t('GS'))}<b>${v(c.gs)}</b></span><span data-tip="${esc(t('Combat Power'))}">${esc(t('CP'))}<b>${v(c.cp)}</b></span>`);
  const b = $('bOpen');
  b.classList.toggle('open', isOpen());
  b.classList.toggle('on', isOpen());
  const tip = isOpen() ? t('Hide other characters') : t('Show other characters');
  if (b.dataset.tip !== tip) { b.dataset.tip = tip; b.setAttribute('aria-label', tip); }
  b.setAttribute('aria-expanded', String(isOpen()));
  const old = !c.current && !c.example && !c.waiting;
  $('bOpen').hidden = !V.chars.length;
  $('bSet').hidden = hud;
  $('bClose').hidden = hud;
  const ct = $('bCt');
  ct.hidden = hud;
  ct.classList.toggle('on', S?.chars?.clickThrough === true);
  const ctTip = t(S?.chars?.clickThrough === true ? 'Click-through is on: clicks go to the game (only these buttons take them). Click to turn it off' : 'Click-through: let clicks go to the game');
  if (ct.dataset.tip !== ctTip) { ct.dataset.tip = ctTip; ct.setAttribute('aria-label', ctTip); }
  $('pw').hidden = !!c.waiting;
  $('box').classList.toggle('old', old);
  $('box').classList.toggle('waiting', !!c.waiting);
  $('box').classList.toggle('open', isOpen() && V.chars.length > 0);
  $('head').dataset.tip = old ? t('As of {t}', { t: when(c.seenAt || c.listedAt) }) : '';
  const dot = $('dot');
  dot.classList.toggle('live', !old && !c.example && !c.waiting);
  dot.dataset.tip = c.example || c.waiting ? '' : old ? t('As of {t}', { t: when(c.seenAt || c.listedAt) }) : t('Playing now');
  $('head').classList.toggle('fixed', hud || S?.chars?.clickThrough === true);
}

function drawCur(c) {
  const box = $('cur');
  const keys = shown();
  const live = c.current && !c.example;
  if (flash.key !== c.key) { flash.key = c.key; flash.seen = new Map(); clearRises(box); }
  box.hidden = (isOpen() && V.chars.length > 0) || !!c.waiting;
  if (box.hidden) clearRises(box);
  const old = new Map([...box.children].map((el) => [el.dataset.k, el]));
  let prev = null;
  for (const key of keys) {
    const k = CUR.byKey[key];
    let el = old.get(key);
    if (el) old.delete(key);
    else {
      el = document.createElement('span');
      el.className = 'c';
      el.dataset.k = key;
      el.innerHTML = `${iconHtml(key)}<span class="vw"><b></b></span><small></small><span class="bn"></span>`;
    }
    const x = CUR.valueOf(c, key);
    const vb = el.querySelector('b');
    put(vb, x ? esc(amount(x.v)) : '–');
    put(el.querySelector('small'), x && x.max ? esc(`/ ${amount(x.max)}`) : '');
    put(el.querySelector('.bn'), x && x.bonus > 0 ? esc(`+${amount(x.bonus)}`) : '');
    el.dataset.tip = !x ? `${t(k.name)}: ${t(JOIN_ONE)}` : x.bonus > 0 ? t('{name}: {n}, {b} extra', { name: t(k.name), n: x.v.toLocaleString('en-US'), b: x.bonus.toLocaleString('en-US') }) : `${t(k.name)}: ${x.v.toLocaleString('en-US')}${x.max ? ` / ${x.max.toLocaleString('en-US')}` : ''}`;
    if ((prev ? prev.nextElementSibling : box.firstElementChild) !== el) { if (prev) prev.after(el); else box.prepend(el); }
    prev = el;
    const total = x ? x.v + (x.bonus || 0) : null;
    const was = flash.seen.get(key);
    if (live && !box.hidden && total != null && was != null && total > was) rise(el.querySelector('.vw'), `+${amount(total - was)}`);
    if (total != null) flash.seen.set(key, total);
  }
  for (const el of old.values()) el.remove();
}
function rise(vw, text) {
  vw.querySelector('.up')?.remove();
  const up = document.createElement('i');
  up.className = 'up';
  up.textContent = text;
  vw.appendChild(up);
  const room = vw.getBoundingClientRect().width, need = up.getBoundingClientRect().width;
  up.style.setProperty('--k', String(need > room && room > 0 ? Math.floor((room / need) * 1000) / 1000 : 1));
  vw.classList.remove('rising');
  void vw.offsetWidth;
  vw.classList.add('rising');
  const done = () => { if (!up.isConnected) return; up.remove(); vw.classList.remove('rising'); };
  up.addEventListener('animationend', done, { once: true });
  up.addEventListener('animationcancel', done, { once: true });
}
function clearRises(box) {
  box.querySelectorAll('.up').forEach((el) => el.remove());
  box.querySelectorAll('.vw.rising').forEach((v) => v.classList.remove('rising'));
}

function drawAll() {
  const box = $('all');
  if (!isOpen() || !V.chars.length) { box.hidden = true; put(box, ''); return; }
  const keys = shown();
  const v = (n) => (n > 0 ? Math.round(n).toLocaleString('en-US') : '–');
  const head = `<tr><th>${esc(t('Character'))}</th><th>${esc(t('Lv'))}</th><th>${esc(t('GS'))}</th><th>${esc(t('CP'))}</th>${keys.map((key) => `<th class="cc" data-tip="${esc(t(CUR.byKey[key].name))}">${iconHtml(key)}</th>`).join('')}<th></th></tr>`;
  const rows = V.chars.map((c) => {
    const server = c.serverName || (c.server ? String(c.server) : '');
    const from = c.current ? t('playing now') : c.seenAt ? ago(c.seenAt) : t('not joined with DaevaMeter yet');
    const where = [server, from].filter(Boolean).join(' · ');
    const cells = keys.map((key) => {
      const x = CUR.valueOf(c, key);
      return x ? `<td class="v cc" data-tip="${esc(`${t(CUR.byKey[key].name)}: ${x.v.toLocaleString('en-US')}${x.bonus > 0 ? ` +${x.bonus.toLocaleString('en-US')}` : ''}${c.current ? '' : ` · ${t('As of {t}', { t: when(x.at || c.seenAt) })}`}`)}">${esc(amount(x.v))}${x.bonus > 0 ? ` <small class="bn">+${esc(amount(x.bonus))}</small>` : ''}</td>` : `<td class="u cc" data-tip="${esc(t(JOIN_ONE))}">–</td>`;
    }).join('');
    const rm = c.current || hud ? '' : `<button class="ib rm" type="button" data-rm="${esc(c.key)}" data-tip="${esc(t('Remove until you play it again'))}" aria-label="${esc(t('Remove {name}', { name: c.name }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    const seen = [className(c.cls), c.legion, c.seenAt ? t('Last played {t}', { t: when(c.seenAt) }) : ''].filter(Boolean).join(' · ');
    const lost = lostWords(c);
    return `<tr class="${c.current ? 'now' : 'old'}"><td><span class="who" data-tip="${esc(seen)}">${classIcon(c.cls) ? `<img src="${classIcon(c.cls)}" alt="">` : '<span class="cls"></span>'}<span><b>${esc(c.name)}</b><small>${esc(where || '–')}</small>${lost.map((x) => `<small class="lost">${esc(x)}</small>`).join('')}</span></span></td>`
      + `<td>${c.level || '–'}</td><td>${v(c.gs)}</td><td>${v(c.cp)}</td>${cells}<td class="x">${rm}</td></tr>`;
  }).join('');
  put(box, `<table>${head}${rows}</table>`);
  box.hidden = false;
}

function render() {
  if (!S) return;
  const c = headChar() || (hud ? example() : waiting());
  const box = $('box');
  box.hidden = false;
  drawHead(c);
  drawCur(c);
  drawHint(c);
  drawLost(c);
  drawAll();
  report();
}

function resetTime(at, weekly) {
  const c = S?.events?.clock || 'auto';
  const o = { hour: 'numeric', minute: '2-digit' };
  const pc = c === 'auto' ? S?.pcClock : '';
  if (c === '12' || pc === '12') o.hour12 = true;
  if (c === '24' || pc === '24') o.hourCycle = 'h23';
  const tm = new Intl.DateTimeFormat(undefined, o).format(new Date(at));
  return weekly ? `${new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(at))} ${tm}` : tm;
}
const lostName = (l) => t(l.key === 'invasion' ? 'Invasion Keys' : CUR.byKey[l.key]?.name || l.name || '');
function lostWords(c) {
  const list = (c.lost || []).filter((l) => l && l.lost > 0 && l.next > Date.now());
  if (!list.length) return [];
  const parts = [];
  for (const every of ['day', 'week']) {
    const of = list.filter((l) => l.every === every);
    if (!of.length) continue;
    const items = of.map((l) => `${lostName(l)}\u00a0${l.lost}`).join(' · ');
    const at = resetTime(Math.min(...of.map((l) => l.next)), every === 'week');
    parts.push(t(every === 'week' ? 'Lost at the weekly reset ({t}): {list}' : 'Lost at the daily reset ({t}): {list}', { t: at, list: items }));
  }
  return parts;
}
function drawLost(c) {
  const el = $('lost');
  const say = !isOpen() && !c.waiting && !c.example ? lostWords(c) : [];
  put(el, say.map((x) => `<span>${esc(x)}</span>`).join(''));
  el.hidden = !say.length;
}

function drawHint(c) {
  const el = $('hint');
  let say = '';
  if (c.waiting) say = t('Join a character with DaevaMeter running to see it here');
  else if (c.current && !c.example && !isOpen() && shown().some((key) => !CUR.valueOf(c, key))) say = t('Join this character once with DaevaMeter running to get its currencies');
  put(el, esc(say));
  el.hidden = !say;
}

function roomForBar() {
  const box = $('box'), head = $('head');
  const was = box.style.paddingBottom;
  if (document.documentElement.getAttribute('data-title') !== '0' || box.hidden || isOpen()) { if (was) box.style.paddingBottom = ''; return; }
  if (was) box.style.paddingBottom = '';
  const hr = head.getBoundingClientRect();
  if (!(hr.width > 0)) return;
  const hits = (r) => r.width > 0 && r.right > hr.left + 1 && r.left < hr.right - 1 && r.bottom > hr.top + 1 && r.top < hr.bottom - 1;
  const shows = (el) => { const r = document.createRange(); r.selectNodeContents(el); return [...r.getClientRects()].some(hits); };
  const under = [...$('cur').children].some(shows) || (!$('hint').hidden && shows($('hint'))) || (!$('lost').hidden && shows($('lost')));
  if (under) box.style.paddingBottom = `${Math.ceil(hr.height + 4)}px`;
}

let sizeSaid = '';
let regionsSaid = '';
const rectOf = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil(r.height) } : null; };
function report() {
  roomForBar();
  const box = $('box');
  const r = box.hidden ? { width: 0, height: 0 } : box.getBoundingClientRect();
  const size = { width: Math.ceil(r.width), height: Math.ceil(r.height) };
  const key = `${size.width}x${size.height}`;
  if (size.width > 0 && key !== sizeSaid) { sizeSaid = key; api.invoke('chars-size', size).catch(() => { sizeSaid = ''; }); }
  const regions = box.hidden ? [] : [$('bCt'), $('bSet'), $('bOpen'), $('bClose'), $('grip'), ...(isOpen() && !$('all').hidden ? [$('all')] : [])].map(rectOf).filter(Boolean);
  const rk = JSON.stringify(regions);
  if (rk !== regionsSaid) { regionsSaid = rk; api.invoke('chars-regions', regions).catch(() => { regionsSaid = ''; }); }
}

function wire() {
  $('bCt').innerHTML = DM.ICONS.ct;
  $('bCt').onclick = (e) => {
    e.preventDefault();
    api.invoke('set-settings', { chars: { clickThrough: S?.chars?.clickThrough !== true } }).then((s) => { if (s) { S = s; look(); render(); } }).catch(() => {});
  };
  $('bClose').innerHTML = DM.ICONS.close;
  $('bClose').dataset.tip = t('Close the character panel');
  $('bClose').setAttribute('aria-label', t('Close the character panel'));
  $('bClose').onclick = (e) => { e.preventDefault(); api.invoke('set-settings', { chars: { on: false } }).catch(() => {}); };
  const gear = $('bSet');
  gear.innerHTML = DM.ICONS.gear;
  gear.dataset.tip = t('Settings');
  gear.setAttribute('aria-label', t('Settings'));
  gear.onclick = (e) => { e.preventDefault(); api.invoke('open-settings', 'chars').catch(() => {}); };
  $('bOpen').onclick = (e) => {
    e.preventDefault();
    api.invoke('set-settings', { chars: { open: !isOpen() } }).then((s) => { if (s) { S = s; look(); render(); } }).catch(() => {});
  };
  $('all').addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-rm]');
    if (!b) return;
    if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = t('Remove'); report(); return; }
    api.invoke('characters-remove', b.dataset.rm).catch(() => {});
  });
  $('all').addEventListener('mouseout', (e) => {
    const row = e.target.closest?.('tr');
    if (!row || row.contains(e.relatedTarget)) return;
    const b = row.querySelector('.rm.arm');
    if (b) { b.classList.remove('arm'); b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'; report(); }
  });
  const held = new Set();
  const press = (id, down) => {
    if (down) { held.add(id); api.invoke('chars-press', true).catch(() => {}); return; }
    if (!held.size) return;
    if (id == null) held.clear(); else held.delete(id);
    if (!held.size) api.invoke('chars-press', false).catch(() => {});
  };
  document.addEventListener('pointerdown', (e) => press(e.pointerId, true));
  document.addEventListener('pointerup', (e) => press(e.pointerId, false));
  document.addEventListener('pointercancel', (e) => press(e.pointerId, false));
  document.addEventListener('lostpointercapture', (e) => press(e.pointerId, false));
  window.addEventListener('blur', () => press(null, false));
  document.addEventListener('pointermove', (e) => { if (held.has(e.pointerId) && e.buttons === 0) press(e.pointerId, false); });
  const g = $('grip');
  let drag = null;
  g.addEventListener('pointerdown', (e) => {
    try { g.setPointerCapture(e.pointerId); } catch {  }
    drag = { id: e.pointerId, x: e.screenX, w: $('box').getBoundingClientRect().width || 1, k: Math.max(0.6, Math.min(1.6, Number(S?.chars?.scale) || 1)), said: null };
  });
  g.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!(e.buttons & 1)) { gripEnd(); return; }
    const k = Math.round(Math.max(0.6, Math.min(1.6, drag.k * ((drag.w + (e.screenX - drag.x)) / drag.w))) * 20) / 20;
    if (k === drag.said) return;
    drag.said = k;
    if (S?.chars) { S = { ...S, chars: { ...S.chars, scale: k } }; look(); render(); }
  });
  function gripEnd() {
    if (!drag) return;
    const k = drag.said;
    drag = null;
    if (k != null) api.invoke('set-settings', { chars: { scale: k } }).then((s) => { if (s) { S = s; look(); render(); } }).catch(() => {});
  }
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) g.addEventListener(ev, (e) => { if (drag && e.pointerId === drag.id) gripEnd(); });
  document.addEventListener('error', (e) => { const el = e.target; if (el && el.tagName === 'IMG') el.style.visibility = 'hidden'; }, true);
  document.addEventListener('load', () => report(), true);
}

async function init() {
  api.on('piece-over', (over) => { document.documentElement.dataset.over = over ? '1' : '0'; if (!over) window.DMTip?.hide(); });
  api.on('settings', (s) => { S = s; look(); render(); });
  api.on('characters', (d) => { if (d && Array.isArray(d.chars)) { V = d; told = true; render(); } });
  api.on('hud-mode', (m) => { hud = !!m?.on; look(); render(); });
  api.on('chars-room', (r) => { room(r); render(); });
  api.invoke('hud-state').then((m) => { hud = !!m?.on; look(); render(); }).catch(() => {});
  await window.DMI18n?.ready;
  const s = await api.invoke('get-settings').catch(() => null);
  if (s && !S) S = s;
  look();
  window.DMI18n?.apply();
  wire();
  const d = await api.invoke('characters-get').catch(() => null);
  if (d && Array.isArray(d.chars) && !told) V = d;
  render();
}
init();
