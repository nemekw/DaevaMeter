'use strict';
const { esc, applyTheme } = DM;
const t = DM.t;
const api = window.meter;
const VIEW = new URLSearchParams(location.search).get('view') === 'target' ? 'target' : 'list';
const EMBED = window.DMEmbed === true;
if (VIEW === 'target') document.title = 'DaevaMeter — Killed pet';
document.documentElement.dataset.view = VIEW;
const $ = (id) => document.getElementById(id);
let S = null;
let V = null;

function look() {
  if (!S) return;
  const p = S.pets || {};
  const k = Math.max(0.6, Math.min(1.6, Number(VIEW === 'list' ? p.scale : p.targetScale) || 1));
  applyTheme(S, { noScale: true, fs: `${(13 * k).toFixed(2)}px`, alpha: String(Math.max(0.3, Math.min(1, Number(VIEW === 'list' ? p.opacity : (p.targetOpacity ?? p.opacity)) || 0.92))) });
  document.documentElement.dataset.bare = (VIEW === 'list' ? p.style : p.targetStyle) === 'bars' ? '1' : '0';
}

const pct = (r) => (r.need > 0 ? Math.max(0, Math.min(100, (r.souls / r.need) * 100)) : 100);
const lvl = (r) => `<span class="lv">${esc(r.level > 0 ? t('Lv {n}', { n: r.level }) : t('Locked'))}</span>`;
const iconSrc = (id) => `../../assets/pets/${Number(id)}.webp`;

function put(el, html) { if (el.dmHtml !== html) { el.dmHtml = html; el.innerHTML = html; } }
function setNums(el, r, known) {
  el.classList.toggle('max', !!known && r.need <= 0);
  const gain = r.gain > 0 ? Number(r.gain) : 0;
  const key = gain ? `${r.id}:${gain}` : '';
  if (el.dmGain !== key) {
    el.dmGain = key;
    el.querySelector('.gain')?.remove();
    if (gain) { const g = document.createElement('span'); g.className = 'gain'; g.textContent = `+${gain}`; el.prepend(g); }
  }
  put(el.querySelector('.v'), !known ? '<small>–</small>' : r.need <= 0 ? esc(t('Max')) : `${Number(r.souls)}<small> / ${Number(r.need)}</small>`);
}

const KINDS = new Set(DM.PETS.KINDS);
const kindOf = (r) => (VIEW === 'target' && KINDS.has(r.genus) ? r.genus : '');
function rowEl(id) {
  const el = document.createElement('div');
  el.dataset.id = String(id);
  el.innerHTML = `<i class="fill"></i><img class="ic" src="${iconSrc(id)}" alt="" draggable="false"><div class="nm"><b></b>${VIEW === 'target' ? '<small class="kd" hidden></small>' : ''}</div><div class="num"><span class="v"></span></div>`;
  return el;
}
function setRow(el, r, known) {
  el.className = `pet${r.need <= 0 ? ' max' : ''}${r.level === 0 ? ' locked' : ''}`;
  el.style.setProperty('--p', `${known ? pct(r).toFixed(1) : 0}%`);
  put(el.querySelector('.nm b'), `${known ? lvl(r) : ''}${esc(r.name)}`);
  const kd = el.querySelector('.kd');
  if (kd) {
    const k = kindOf(r);
    if (k) el.dataset.kind = k.toLowerCase(); else delete el.dataset.kind;
    kd.hidden = !k;
    put(kd, k ? esc(t(k)) : '');
  }
  setNums(el.querySelector('.num'), r, known);
}

const room = () => Math.max(120, Math.min(1400, Number(window.screen?.availHeight) || 1400) - 8);
function fitRoom(box, total, limit, setMore) {
  const els = [...box.querySelectorAll('.pet')];
  let n = els.length;
  while (n > 1 && box.getBoundingClientRect().height > limit) { els[--n].remove(); setMore(total - n); }
  return n;
}
const maxRows = () => Math.max(1, Math.min(30, Math.round(Number(S?.pets?.maxRows) || 8)));
function useful(rows) {
  const done = (r) => (V?.known && Number(r.need) <= 0 ? 1 : 0);
  const when = (r) => Number(r.last) || 0;
  return rows.map((r, i) => [r, i]).sort((a, b) => when(b[0]) - when(a[0]) || done(a[0]) - done(b[0]) || a[1] - b[1]).map(([r]) => r);
}
const still = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function slide(box, was) {
  const calm = still();
  for (const el of box.querySelectorAll('.pet')) {
    const top = was.get(el.dataset.id);
    if (top === undefined) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' }); continue; }
    el.dmSlide?.cancel();
    el.dmSlide = null;
    if (calm) continue;
    const dy = top - el.getBoundingClientRect().top;
    if (Math.abs(dy) >= 1) el.dmSlide = el.animate([{ transform: `translateY(${dy.toFixed(1)}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  }
}
function drawRows(box, rows, title) {
  if (!rows.length) { box.hidden = true; box.replaceChildren(); return; }
  let head = box.querySelector('.head');
  if (!head && title) {
    head = document.createElement('div');
    head.className = 'head';
    head.innerHTML = '<span class="dot"></span><span class="tt"></span>';
    if (VIEW === 'list' && !EMBED) {
      const btns = document.createElement('div');
      btns.className = 'btns';
      const c = document.createElement('button');
      c.className = 'ib ct';
      c.id = 'ct';
      c.type = 'button';
      c.innerHTML = DM.ICONS.ct;
      const onPress = (b, ch) => b.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); api.invoke(ch).catch(() => {}); });
      onPress(c, 'pets-ct');
      const g = document.createElement('button');
      g.className = 'ib gear';
      g.id = 'gear';
      g.type = 'button';
      g.innerHTML = DM.ICONS.gear;
      onPress(g, 'pets-gear');
      const x = document.createElement('button');
      x.className = 'ib x';
      x.id = 'px';
      x.type = 'button';
      x.innerHTML = DM.ICONS.close;
      onPress(x, 'pets-close');
      btns.append(c, g, x);
      head.appendChild(btns);
    }
    box.prepend(head);
  }
  if (head) put(head.querySelector('.tt'), esc(title));
  const gear = head?.querySelector('.gear');
  if (gear) {
    gear.hidden = !!V.hud;
    const tip = t('Settings');
    if (gear.dataset.tip !== tip) { gear.dataset.tip = tip; gear.setAttribute('aria-label', tip); }
  }
  const x = head?.querySelector('.x');
  if (x) {
    x.hidden = !!V.hud;
    const tip = t('Close the pet tracker');
    if (x.dataset.tip !== tip) { x.dataset.tip = tip; x.setAttribute('aria-label', tip); }
  }
  const ct = head?.querySelector('.ct');
  if (ct) {
    ct.hidden = !!V.hud;
    ct.classList.toggle('on', S?.pets?.clickThrough === true);
    const tip = t(S?.pets?.clickThrough === true ? 'Click-through is on: clicks go to the game (only these buttons take them). Click to turn it off' : 'Click-through: let clicks go to the game');
    if (ct.dataset.tip !== tip) { ct.dataset.tip = tip; ct.setAttribute('aria-label', tip); }
  }
  if (head) {
    head.classList.toggle('drag', draggable());
    head.dataset.tip = draggable() ? t('Drag to move') : '';
  }
  const all = rows;
  if (VIEW === 'list') rows = useful(rows).slice(0, maxRows());
  const old = new Map([...box.querySelectorAll('.pet')].map((el) => [el.dataset.id, el]));
  const was = old.size && rows.map((r) => String(r.id)).join() !== [...old.keys()].join()
    ? new Map([...old].map(([id, el]) => [id, el.getBoundingClientRect().top])) : null;
  let prev = head;
  for (const r of rows) {
    let el = old.get(String(r.id));
    if (el) old.delete(String(r.id));
    else el = rowEl(r.id);
    if ((prev ? prev.nextElementSibling : box.firstElementChild) !== el) {
      const there = el.isConnected;
      if (prev) prev.after(el); else box.prepend(el);
      if (there) void el.offsetWidth;
    }
    setRow(el, r, V.known || r.example);
    prev = el;
  }
  for (const el of old.values()) el.remove();
  const setMore = (left) => {
    let more = box.querySelector('.more');
    if (left > 0) {
      if (!more) { more = document.createElement('div'); more.className = 'more'; }
      put(more, esc(t('{n} more', { n: left })));
      if (box.lastElementChild !== more) box.appendChild(more);
    } else more?.remove();
  };
  setMore(all.length - rows.length);
  box.hidden = false;
  if (VIEW === 'list') fitRoom(box, all.length, room(), setMore);
  if (was) slide(box, was);
}

function render() {
  if (!V) return;
  const box = $('box');
  if (VIEW === 'list') drawRows(box, V.list || [], t('Pets'));
  else drawRows(box, Array.isArray(V.got) ? V.got : [], '');
  report();
}

let sizeSaid = -1;
let gearSaid = '';
const draggable = () => VIEW === 'list' && !EMBED && !!V && !V.hud && S?.pets?.clickThrough !== true;
const rectOf = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? [{ x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil(r.height) }] : []; };
function report() {
  const box = $('box');
  const h = box.hidden ? 0 : Math.ceil(box.getBoundingClientRect().height);
  if (Math.abs(h - sizeSaid) >= 1) { sizeSaid = h; api.invoke('pets-size', h).catch(() => {}); }
  if (VIEW !== 'list' || EMBED) return;
  const g = $('gear');
  const c = $('ct');
  const x = $('px');
  const head = box.querySelector('.head');
  const said = {
    gear: g && !box.hidden && !g.hidden ? rectOf(g) : [],
    ct: c && !box.hidden && !c.hidden ? rectOf(c) : [],
    close: x && !box.hidden && !x.hidden ? rectOf(x) : [],
    head: head && !box.hidden && draggable() ? rectOf(head) : [],
  };
  const key = JSON.stringify(said);
  if (key !== gearSaid) { gearSaid = key; api.invoke('pets-regions', said).catch(() => { gearSaid = ''; }); }
}
document.addEventListener('error', (e) => { const el = e.target; if (el && el.tagName === 'IMG' && el.classList.contains('ic')) el.style.visibility = 'hidden'; }, true);
document.addEventListener('load', () => report(), true);
window.addEventListener('resize', () => report());

async function init() {
  await window.DMI18n?.ready;
  S = await api.invoke('get-settings').catch(() => null);
  look();
  window.DMI18n?.apply();
  api.on('piece-over', (over) => { document.documentElement.dataset.over = over ? '1' : '0'; if (!over) window.DMTip?.hide(); });
  api.on('settings', (s) => { S = s; look(); render(); });
  api.on('pets', (v) => { V = v; render(); });
  const v0 = await api.invoke('pets-ready').catch(() => null);
  if (v0) V = v0;
  render();
}
init();
