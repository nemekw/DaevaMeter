'use strict';
const api = window.meter;
const { esc, applyTheme, PETS, UI } = DM;
const t = DM.t;
const $ = (id) => document.getElementById(id);
const EMBED = !!window.DMEmbed;
const ICONS = {
  follow: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
  show: '<svg viewBox="0 0 24 24"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
  ct: '<svg viewBox="0 0 24 24"><path d="M5 3l6.5 17 2.4-7.1L21 10.5z"/><path d="M14 14l5.5 5.5"/></svg>',
  close: DM.ICONS.close,
  find: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>',
  paw: '<svg viewBox="0 0 24 24"><circle cx="6.5" cy="10" r="2"/><circle cx="10" cy="5.5" r="2"/><circle cx="14" cy="5.5" r="2"/><circle cx="17.5" cy="10" r="2"/><path d="M12 11c-3 0-5.5 3.6-5.5 6 0 1.8 1.6 2.6 3 2.3 1-.2 1.7-.6 2.5-.6s1.5.4 2.5.6c1.4.3 3-.5 3-2.3 0-2.4-2.5-6-5.5-6z"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  arrow: '<svg viewBox="0 0 24 24"><path d="M12 2.5l7.5 18-7.5-4.6-7.5 4.6z"/></svg>',
};
const A = '../../assets/';
const PET_KINDS = PETS.KINDS;
const SIDES = [['E', 'Elyos'], ['A', 'Asmodians'], ['abyss', 'Abyss'], ['expedition', 'Expedition'], ['transcendence', 'Transcendence'], ['raid', 'Raid']];
const DRAW_ORDER = ['monsters', 'quests', 'services', 'gathering', 'places', 'travel', 'collect', 'bosses', 'pets'];
const BY_NAME = new Set(['pets', 'bosses', 'monsters', 'services', 'quests']);
const EV = 'evboss';
const fieldish = (kind) => kind === 'field' || kind === EV;
const TRK = 'trknodes';
const MARK_PX = 10, PET_PX = 11.5, BOSS_PX = 14.5, GAP_PX = 5;
const MOST_ICONS = 90;
const radiusOf = (kind) => (kind === 'pets' ? PET_PX : fieldish(kind) ? BOSS_PX : groupOf.get(kind) === 'bosses' ? MARK_PX + 1.5 : MARK_PX);
const FOLLOW_ZOOM = 3;
const MIN_W = 60;
const FOUND_MAX = 40;
const PAD = 0.25;
const rate = () => Math.max(5, Math.min(20, Math.round(Number(M().rate) || 10)));
const posMs = () => Math.round(1000 / rate());
const POS_MS = 100;
const ok = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(k);

let S = null;
let D = null;
let W = null;
let zone = null;
let picked = false;
let view = null;
let off = { x: 0, y: 0 };
let viewZone = null;
let box = { w: 1, h: 1 };
let panel = false;
let listOpenedForEmpty = false;
let hudMode = false;
let focus = null;
let evTracked = [];
const openGroups = new Set();
let opened = false;
const openKinds = new Set();
const nameQ = new Map();
const PICK_MOST = 2000;
let keepTyping = false;
let petInfo = new Map(), monster = new Map(), kindMeta = new Map(), groupOf = new Map(), bossOf = new Map();
const zoneCache = new Map();

const M = () => S?.map || {};
const shown = () => new Set(Array.isArray(M().show) ? M().show : []);
const petOpts = () => ({ show: PETS.showOf(M().pets), kinds: Array.isArray(M().pets?.kinds) ? M().pets.kinds.filter((k) => PET_KINDS.includes(k)) : [] });
const tracked = () => {
  const tr = Array.isArray(S?.pets?.track) ? S.pets.track : [];
  if (S?.pets?.untrackMaxed !== true || !Array.isArray(D?.state?.pets)) return tr;
  const top = Array.isArray(D?.levels) ? D.levels.length : 3;
  const maxed = new Set(D.state.pets.filter((p) => Array.isArray(p) && p[1] >= top).map((p) => p[0]));
  return maxed.size ? tr.filter((id) => !maxed.has(id)) : tr;
};
const set = async (patch) => { if (EMBED) return; const s = await api.invoke('set-settings', { map: patch }).catch(() => null); if (s) adopt(s); };
let setGen = 0, petsGen = 0, evGen = 0;
let seenKey = '';
const mapKey = (s) => JSON.stringify([s?.map, s?.pets?.track, s?.pets?.untrackMaxed === true, s?.track, s?.fontSize, s?.scale, s?.ring?.rot, s?.ring?.flip]);
function adopt(s) {
  S = s;
  const key = mapKey(s);
  if (key === seenKey) return false;
  seenKey = key;
  setGen++;
  return true;
}
const ks = () => Math.max(0.7, Math.min(1.6, Number(M().scale) || 1));
let paused = false;
const following = () => M().follow !== false && !focus && !paused && !picked;

function toMap(x, y) {
  const r = D?.rot || 0, c = Math.cos(r), s = Math.sin(r), ey = D?.flip ? -y : y;
  return [c * x - s * ey, s * x + c * ey];
}
function fromMap(u, v) {
  const r = D?.rot || 0, c = Math.cos(r), s = Math.sin(r), ey = -s * u + c * v;
  return [c * u + s * v, D?.flip ? -ey : ey];
}
const quarterTurn = (rot) => Math.round(rot / (Math.PI / 2)) * (Math.PI / 2);
function turnTo(rot, flip) {
  freeze();
  const mid = view ? fromMap(view.x + off.x + view.w / 2, view.y + off.y + view.h / 2) : null;
  D.rot = rot;
  D.flip = flip;
  zoneCache.clear();
  boundsCache.clear();
  regsFor = null;
  landFor = null;
  meTo = meShown = meVel = meSaid = meHeldAt = null;
  meCarried = false;
  headFrom = null;
  if (mid) { const [u, v] = toMap(mid[0], mid[1]); view = { ...view, x: u - view.w / 2, y: v - view.h / 2 }; off = { x: 0, y: 0 }; keepOnZone(); }
}
const have = () => new Map((D?.state?.pets || []).map(([id, lv, souls]) => [id, [lv, souls]]));
const statusOf = (id, h) => PETS.status(h.get(id), D?.levels);
function progress(id, h) {
  const st = statusOf(id, h);
  if (st === 'none') return t('Not started');
  if (st === 'done') return t('Done');
  const r = h.get(id);
  return `${t('Level {n}', { n: r[0] })} · ${t('{s} of {need} souls', { s: r[1], need: D.levels[r[0]] || 0 })}`;
}

function index() {
  petInfo = new Map((D.pets || []).map((p) => [p.id, p]));
  monster = new Map();
  for (const p of D.pets || []) for (const f of p.from || []) monster.set(f[0], { pet: p.id, name: f[1], level: f[2] });
  kindMeta = new Map();
  groupOf = new Map();
  for (const g of D.groups || []) {
    if (g.id === 'bosses') { kindMeta.set(EV, { id: EV, label: 'In my Event Tracker', icon: g.kinds?.find((k) => k.id === 'field')?.icon || null }); groupOf.set(EV, g.id); }
    if (g.id === 'gathering') { kindMeta.set(TRK, { id: TRK, label: 'Nodes I track', icon: null }); groupOf.set(TRK, g.id); }
    for (const k of g.kinds || []) { kindMeta.set(k.id, k); groupOf.set(k.id, g.id); }
  }
  bossOf = new Map();
  for (const k of ['field', 'heroic', 'elite']) for (const d of Object.values(D.kinds?.[k] || {})) for (let i = 0; i + 6 < d.e.length; i += 7) {
    const code = d.e[i + 6];
    if (code && !bossOf.has(code)) bossOf.set(code, { kind: k, n: d.n[d.e[i]] || '', lv: d.e[i + 3], pic: d.e[i + 4] >= 0 ? d.i[d.e[i + 4]] : '', mk: d.e[i + 5] >= 0 ? d.i[d.e[i + 5]] : '', code });
  }
  zoneCache.clear();
  boundsCache.clear();
}
const inTracker = (p) => evTracked.some((b) => (b.code && b.code === p.code) || (b.name && b.name === p.n));
function zoneData(z) {
  let m = zoneCache.get(z);
  if (m) return m;
  m = new Map();
  for (const [k, zs] of Object.entries(D.kinds || {})) {
    const d = zs?.[z];
    if (!d || !Array.isArray(d.e)) continue;
    const list = [];
    for (let i = 0; i + 6 < d.e.length; i += 7) list.push(onMap({ n: d.n[d.e[i]] || '', x: d.e[i + 1], y: d.e[i + 2], lv: d.e[i + 3], pic: d.e[i + 4] >= 0 ? d.i[d.e[i + 4]] : '', mk: d.e[i + 5] >= 0 ? d.i[d.e[i + 5]] : '', code: d.e[i + 6] }));
    if (list.length) m.set(k, list);
  }
  const pets = [];
  for (const [code, maps] of Object.entries(D.spots || {})) {
    const mo = monster.get(Number(code));
    const xy = mo && maps?.[z];
    if (!Array.isArray(xy)) continue;
    for (let i = 0; i + 1 < xy.length; i += 2) pets.push(onMap({ pet: mo.pet, code: Number(code), n: mo.name, lv: mo.level, x: xy[i] / 100, y: xy[i + 1] / 100 }));
  }
  if (pets.length) m.set('pets', pets);
  zoneCache.set(z, m);
  return m;
}
function onMap(p) {
  [p.u, p.v] = toMap(p.x, p.y);
  return p;
}
const nodeKind = (code) => { const n = D.nodes?.[code]; return n ? `g-${n.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : null; };
const trackedNodes = () => (Array.isArray(S?.track) ? S.track : []).filter((c) => D.nodes?.[c]);
const hasGathering = (z) => [...zoneData(z).keys()].some((k) => k.startsWith('g-'));
function allOf(z, k) {
  const zd = zoneData(z);
  if (k === EV) return (zd.get('field') || []).filter(inTracker);
  if (k === TRK) return trackedNodes().flatMap((c) => { const gk = nodeKind(c); return (zd.get(gk) || []).map((p) => ({ ...p, gk })); });
  return zd.get(k) || [];
}
const keyOf = (k, p) => (k === 'pets' ? p.pet : p.n);
const keyCache = new Map();
function keysOf(z, k) {
  const fixed = k !== EV && k !== TRK;
  const id = `${z}|${k}`;
  if (fixed && keyCache.has(id)) return keyCache.get(id);
  const s = new Set(allOf(z, k).map((p) => keyOf(k, p)).filter((x) => x !== '' && x != null));
  if (fixed) keyCache.set(id, s);
  return s;
}
function pickHere(z, k) {
  const P = M().pick?.[k];
  if (!Array.isArray(P) || !P.length) return null;
  const here = keysOf(z, k);
  const s = new Set(P.filter((x) => here.has(x)));
  return s.size ? s : null;
}
const petOk = (pt, o, tr, h) => PETS.passes(petInfo.get(pt.pet) || { id: pt.pet, genus: '' }, o, tr, h, D?.levels);
function points(z, k, h) {
  let list = allOf(z, k);
  const pk = pickHere(z, k);
  if (pk) list = list.filter((p) => pk.has(keyOf(k, p)));
  if (k !== 'pets') return list;
  const o = petOpts(), tr = tracked();
  return list.filter((pt) => petOk(pt, o, tr, h));
}
function countOf(k, list) {
  if (k === 'pets') return new Set(list.map((p) => p.pet)).size;
  return BY_NAME.has(groupOf.get(k)) ? new Set(list.map((p) => p.n)).size : list.length;
}
const kindLabel = (k) => (k === 'pets' ? t('Pets') : t(kindMeta.get(k)?.label || k));
const markSrc = (k) => (ok(k) ? `${A}map/${k}.webp` : '');
const kindIcon = (k) => (k === 'pets' ? '' : k === TRK ? markSrc(kindMeta.get(nodeKind(trackedNodes()[0]))?.icon || 'odyle--e66ab3d1') : markSrc(kindMeta.get(k)?.icon));

function pickZone() {
  if (!D) return;
  const was = zone;
  const here = W && D.zones[W.map] ? W.map : null;
  if (here != null && !picked) zone = here;
  const last = Number(M().zone);
  if (zone == null || !D.zones[zone]) zone = here ?? (D.zones[last] ? last : (Number(Object.keys(D.zones).find((z) => D.zones[z].side === sideOfServer())) || Number(Object.keys(D.zones)[0])));
  if (zone !== was) nameQ.clear();
}
const sideOfServer = () => { const s = Number(S?.lastServer) || 0; return s >= 2000 && s <= 2999 ? 'A' : 'E'; };
let headSays = '';
function renderHead() {
  const says = [!!D, zone, picked, W?.map, panel, $('zones').hidden, M().follow, paused, !!focus, M().clickThrough, shown().size].join('|');
  if (says === headSays) return;
  headSays = says;
  const Z = D?.zones?.[zone];
  const unsure = !!Z && !picked && !(W && W.map);
  $('zoneName').textContent = Z ? `${t(Z.name)}${unsure ? ' ?' : ''}` : t('Map');
  $('side').className = `side ${Z?.side || ''}`;
  const away = W && W.map && zone != null && W.map !== zone;
  $('away').hidden = !away;
  $('away').innerHTML = away ? `${ICONS.arrow}<span>${esc(D.zones[W.map] ? t(D.zones[W.map].name) : t('elsewhere'))}</span>` : '';
  $('zone').dataset.tip = t(unsure ? 'Not sure where you are yet: the zone you were last in. It follows you as soon as the game says, or from the monsters around you' : 'Pick a zone');
  const n = shown().size;
  $('badge').hidden = !n;
  $('badge').textContent = String(n);
  $('bShow').classList.toggle('on', panel);
  $('bShow').dataset.tip = t('Show on this map');
  $('bFollow').classList.toggle('on', following());
  $('bFollow').dataset.tip = t(following() ? 'Following you: drag the map to look around' : 'Follow me');
  $('followChip').hidden = !(M().follow !== false && paused && !focus);
  $('bCt').classList.toggle('on', M().clickThrough === true);
  $('bCt').dataset.tip = t(M().clickThrough ? 'Click-through is on: clicks go to the game (only these buttons take them). Click to turn it off' : 'Click-through: let clicks go to the game');
  $('bSet').dataset.tip = t('Settings');
  $('bClose').dataset.tip = t('Close the map');
  document.documentElement.dataset.ui = panel || !$('zones').hidden ? '1' : '';
}
function renderZones() {
  const el = $('zones');
  if (el.hidden) return;
  el.innerHTML = SIDES.map(([side, label]) => {
    const all = Object.entries(D.zones).filter(([, z]) => z.side === side);
    const list = all.filter(([id, z]) => {
      if (!z.dungeon) return true;
      const mine = all.filter(([, y]) => y.dungeon === z.dungeon).map(([i]) => Number(i));
      const pick = mine.find((i) => i === W?.map) ?? mine.find((i) => i === zone) ?? mine[0];
      return Number(id) === pick;
    });
    if (!list.length) return '';
    return `<h4>${esc(t(label))}</h4>` + list.map(([id, z]) => `<button data-zone="${esc(id)}" class="${Number(id) === zone ? 'cur' : ''}" role="option" aria-selected="${Number(id) === zone}"><span>${esc(t(z.name))}</span>${W?.map === Number(id) ? `<span class="here">${ICONS.arrow}</span>` : ''}</button>`).join('');
  }).join('');
}

function zoneGroups(h) {
  const out = [];
  for (const g of D.groups || []) {
    const ids = [...(g.id === 'bosses' ? [EV] : []), ...(g.id === 'gathering' ? [TRK] : []), ...(g.kinds || []).map((k) => k.id)];
    const kinds = ids.filter((id) => allOf(zone, id).length || (id === TRK && hasGathering(zone))).map((id) => ({ id, n: countOf(id, allOf(zone, id)) }));
    if (kinds.length) out.push({ id: g.id, label: g.label, kinds });
  }
  return out;
}
const chevron = (attr, key, isOpen, label) => `<button class="cv" ${attr}="${esc(key)}" aria-expanded="${isOpen}" aria-label="${esc(label)}">${ICONS.chev}</button>`;
const noChevron = '<span class="cv" aria-hidden="true"></span>';
function kindRow(k, on, h) {
  const icon = `<img class="ki" src="${esc(kindIcon(k.id))}" alt="">`;
  const pk = on.has(k.id) ? pickHere(zone, k.id) : null;
  const many = keysOf(zone, k.id).size >= 2;
  const isOpen = many && openKinds.has(k.id);
  const n = pk ? t('{n} of {all}', { n: pk.size, all: keysOf(zone, k.id).size.toLocaleString() }) : k.n.toLocaleString();
  let html = `<div class="kind${isOpen ? ' open' : ''}">${many ? chevron('data-kopen', k.id, isOpen, t('Pick which ones: {k}', { k: kindLabel(k.id) })) : noChevron}`
    + `<label><input type="checkbox" data-kind="${esc(k.id)}" ${on.has(k.id) && !pk ? 'checked' : ''} data-some="${pk ? '1' : ''}">${icon}<span class="kl">${esc(kindLabel(k.id))}</span><span class="n">${esc(n)}</span></label></div>`;
  if (k.id === TRK && on.has(TRK)) html += `<div class="opts"><small>${esc(trackedNodes().length ? trackedNodes().map((c) => t(D.nodes[c])).join(' · ') : t('None yet: pick them in Settings > Node/Cube Tracking'))}</small></div>`;
  if (isOpen) html += namesBlock(k.id, on, h);
  return html;
}

const genusOf = (id) => petInfo.get(id)?.genus || '';
const petsOn = (z, g = null) => [...keysOf(z, 'pets')].filter((id) => !g || genusOf(id) === g);
const petPick = (z) => ({ P: shown().has('pets'), K: petOpts().kinds, X: pickHere(z, 'pets') });
const petShows = (id, { P, K, X }) => P && (!K.length || K.includes(genusOf(id))) && (!X || X.has(id));
function genusState(z, g) {
  const ids = petsOn(z, g), st = petPick(z);
  const n = ids.filter((id) => petShows(id, st)).length;
  return { ids, n, state: !n ? 'off' : n === ids.length ? 'on' : 'some' };
}
async function savePets(z, { P, K, X }) {
  const here = keysOf(z, 'pets');
  const others = (Array.isArray(M().pick?.pets) ? M().pick.pets : []).filter((x) => !here.has(x));
  if (K.length >= PET_KINDS.length) K = [];
  if (X && petsOn(z).filter((id) => !K.length || K.includes(genusOf(id))).every((id) => X.has(id))) X = null;
  if (!P) { K = []; X = null; }
  const on = shown();
  if (P) on.add('pets'); else on.delete('pets');
  await set({ show: [...on], pets: { kinds: K }, pick: { pets: X ? [...X, ...others].slice(0, PICK_MOST) : others } });
}
async function genusTick(z, g, on) {
  const st = petPick(z);
  let { P } = st;
  let K = [...st.K];
  const X = st.X ? new Set(st.X) : null;
  const ids = petsOn(z, g);
  if (on) {
    if (!P) { await savePets(z, { P: true, K: [g], X: null }); return; }
    if (K.length && !K.includes(g)) K.push(g);
    if (X) for (const id of ids) X.add(id);
  } else {
    if (!P) return;
    K = (K.length ? K : PET_KINDS).filter((x) => x !== g);
    if (X) for (const id of ids) X.delete(id);
    if (!K.length || (X && !X.size)) P = false;
  }
  await savePets(z, { P, K, X });
}
async function petTicks(z, ids, on) {
  const st = petPick(z);
  let { P } = st;
  const K = [...st.K];
  let X = st.X ? new Set(st.X) : null;
  if (on && !P) { await savePets(z, { P: true, K: [], X: new Set(ids) }); return; }
  if (!P) return;
  if (!X) X = new Set(petsOn(z).filter((x) => petShows(x, st)));
  for (const id of ids) {
    if (on) { X.add(id); if (K.length && !K.includes(genusOf(id))) K.push(genusOf(id)); } else X.delete(id);
  }
  if (!X.size) P = false;
  await savePets(z, { P, K, X });
}
async function nameSel(k, all) {
  const q = (nameQ.get(k) || '').trim().toLowerCase();
  const found = () => namesOf(k, have()).filter((x) => !q || x.name.toLowerCase().includes(q)).map((x) => x.key);
  if (k.startsWith('pets:')) { const keys = found(); if (keys.length) await petTicks(zone, keys, all); return; }
  if (q) { const keys = found(); if (keys.length) await pickMany(k, keys, all); return; }
  const on = shown();
  if (all) on.add(k); else on.delete(k);
  await set({ show: [...on], pick: unpick([k]) });
}
async function petTick(z, id, on) {
  const st = petPick(z);
  let { P } = st;
  const K = [...st.K];
  let X = st.X ? new Set(st.X) : null;
  if (on) {
    if (!P) { await savePets(z, { P: true, K: [], X: new Set([id]) }); return; }
    if (!X) X = new Set(petsOn(z).filter((x) => petShows(x, st)));
    X.add(id);
    if (K.length && !K.includes(genusOf(id))) K.push(genusOf(id));
  } else {
    if (!P) return;
    if (!X) X = new Set(petsOn(z).filter((x) => petShows(x, st)));
    X.delete(id);
    if (!X.size) P = false;
  }
  await savePets(z, { P, K, X });
}
function petsBody(h) {
  const show = petOpts().show;
  let html = `<div class="seg" role="radiogroup" aria-label="${esc(t('Show'))}">${PETS.SHOWS.map(([v, l]) => `<button data-petshow="${v}" role="radio" aria-checked="${show === v}" class="${show === v ? 'on' : ''}">${esc(t(l))}</button>`).join('')}</div>`;
  for (const g of PET_KINDS) {
    const { ids, n, state } = genusState(zone, g);
    if (!ids.length) continue;
    const key = `pets:${g}`;
    const isOpen = ids.length >= 2 && openKinds.has(key);
    const icon = kindMeta.get(g.toLowerCase())?.icon;
    html += `<div class="kind${isOpen ? ' open' : ''}">${ids.length >= 2 ? chevron('data-kopen', key, isOpen, t('Pick which ones: {k}', { k: t(g) })) : noChevron}`
      + `<label><input type="checkbox" data-pkind="${esc(g)}" ${state === 'on' ? 'checked' : ''} data-some="${state === 'some' ? '1' : ''}">${ok(icon) ? `<img class="ki" src="${markSrc(icon)}" alt="">` : `<span class="ki glyph">${ICONS.paw}</span>`}`
      + `<span class="kl">${esc(t(g))}</span><span class="n">${esc(state === 'some' ? t('{n} of {all}', { n, all: ids.length }) : ids.length.toLocaleString())}</span></label></div>`;
    if (isOpen) html += namesBlock(key, shown(), h);
  }
  return html;
}
function groupState(g, on) {
  if (g.id === 'pets') {
    const sts = PET_KINDS.map((x) => genusState(zone, x)).filter((s) => s.ids.length);
    const n = sts.filter((s) => s.state !== 'off').length;
    return { n, all: sts.length, state: sts.length && sts.every((s) => s.state === 'on') ? 'on' : n ? 'some' : 'off' };
  }
  const full = g.kinds.filter((k) => on.has(k.id) && !pickHere(zone, k.id)).length;
  const n = g.kinds.filter((k) => on.has(k.id)).length;
  return { n, all: g.kinds.length, state: full === g.kinds.length ? 'on' : n ? 'some' : 'off' };
}
function groupRow(g, on, h) {
  const isOpen = openGroups.has(g.id);
  const { n, all, state } = groupState(g, on);
  const label = t(g.label);
  return `<div class="grp${isOpen ? ' open' : ''}"><div class="gh">${chevron('data-open', g.id, isOpen, label)}`
    + `<input type="checkbox" data-group="${esc(g.id)}" aria-label="${esc(t('All of {g}', { g: label }))}" ${state === 'on' ? 'checked' : ''} data-some="${state === 'some' ? '1' : ''}">`
    + `<button class="gt" data-open="${esc(g.id)}" aria-expanded="${isOpen}" tabindex="-1"><span>${esc(label)}</span><span class="gn">${state === 'some' ? esc(t('{n} of {all}', { n, all })) : ''}</span></button></div>`
    + (isOpen ? `<div class="gk">${g.id === 'pets' ? petsBody(h) : g.kinds.map((k) => kindRow(k, on, h)).join('')}</div>` : '') + '</div>';
}
function namesOf(k, h) {
  const g = k.startsWith('pets:') ? k.slice(5) : null;
  if (g) k = 'pets';
  const by = new Map();
  const o = { show: petOpts().show }, tr = tracked();
  for (const p of allOf(zone, k)) {
    if (k === 'pets' && (genusOf(p.pet) !== g || !petOk(p, o, tr, h))) continue;
    const key = keyOf(k, p);
    if (key === '' || key == null) continue;
    const e = by.get(key);
    if (e) e.n++; else by.set(key, { key, n: 1, p });
  }
  const out = [];
  for (const { key, n, p } of by.values()) {
    if (k === 'pets') {
      const pi = petInfo.get(key);
      if (pi) out.push({ key, name: pi.name, sub: progress(key, h), pic: picOf({ kind: 'pets', pet: key }, 'ki') });
    } else out.push({ key, name: String(key), sub: [p.lv ? t('Level {n}', { n: p.lv }) : '', n > 1 ? t('{n} places', { n }) : ''].filter(Boolean).join(' · '), pic: picOf({ ...p, kind: p.gk || k }, 'ki') });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
function namesBlock(k, on, h) {
  const list = namesOf(k, h);
  const search = list.length > 12 || (nameQ.get(k) || '').trim() ? `<input class="nq" data-nq="${esc(k)}" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(t('Find'))}" aria-label="${esc(t('Find'))}" value="${esc(nameQ.get(k) || '')}">` : '<span></span>';
  const both = UI.allNone(`data-nsel="${esc(k)}"`, { all: t('All'), none: t('None') });
  return `<div class="names"><div class="nh">${search}${both}</div><div class="nl" data-nl="${esc(k)}">${nameRows(k, list, on)}</div></div>`;
}
function nameRows(k, list, on) {
  const pp = k.startsWith('pets:') ? petPick(zone) : null;
  const pk = !pp && on.has(k) ? pickHere(zone, k) : null;
  const all = !pp && on.has(k) && !pk;
  const isOn = (key) => (pp ? petShows(key, pp) : all || !!pk?.has(key));
  const q = (nameQ.get(k) || '').trim().toLowerCase();
  const rows = list.filter((x) => !q || x.name.toLowerCase().includes(q));
  return rows.map((x) => `<label class="nm"><input type="checkbox" data-pick="${esc(pp ? 'pets' : k)}" data-key="${esc(String(x.key))}" ${isOn(x.key) ? 'checked' : ''}>${x.pic}<span class="nn"><span>${esc(x.name)}</span>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span></label>`).join('')
    || `<small class="none">${esc(t('None by that name'))}</small>`;
}
async function pickOne(k, raw, on) {
  return pickMany(k, [k === 'pets' ? Number(raw) : raw], on);
}
async function pickMany(k, keys, on) {
  const listed = namesOf(k, have()).map((x) => x.key);
  const show = shown();
  const cur = pickHere(zone, k) || new Set(show.has(k) ? listed : []);
  for (const key of keys) if (on) cur.add(key); else cur.delete(key);
  const here = keysOf(zone, k);
  const others = (Array.isArray(M().pick?.[k]) ? M().pick[k] : []).filter((x) => !here.has(x));
  const every = listed.length > 0 && listed.every((x) => cur.has(x));
  if (cur.size) show.add(k); else show.delete(k);
  await set({ show: [...show], pick: { [k]: cur.size && !every ? [...cur, ...others].slice(0, PICK_MOST) : others } });
}
function unpick(kinds) {
  const out = {};
  for (const k of kinds) {
    const P = M().pick?.[k];
    if (!Array.isArray(P) || !P.length) continue;
    const here = keysOf(zone, k);
    out[k] = P.filter((x) => !here.has(x));
  }
  return out;
}
function renderPanel() {
  const el = $('panel');
  el.hidden = !panel;
  if (!panel) { if (document.activeElement === $('find')) $('find').blur(); takeKeys(false); }
  if (!panel || !D) return;
  const h = have(), on = shown();
  $('clear').hidden = !on.size;
  const groups = zoneGroups(h);
  if (!opened) { opened = true; for (const g of groups) if (g.kinds.some((k) => on.has(k.id))) openGroups.add(g.id); }
  const typing = document.activeElement?.dataset?.nq || null;
  const caret = typing ? document.activeElement.selectionStart : 0;
  keepTyping = !!typing;
  const scrolled = new Map([...$('groups').querySelectorAll('[data-nl]')].filter((x) => x.scrollTop).map((x) => [x.dataset.nl, x.scrollTop]));
  $('groups').innerHTML = groups.map((g) => groupRow(g, on, h)).join('') || `<small class="none">${esc(t('Nothing to show on this zone yet.'))}</small>`;
  for (const x of $('groups').querySelectorAll('[data-some="1"]')) x.indeterminate = true;
  if (scrolled.size) for (const x of $('groups').querySelectorAll('[data-nl]')) if (scrolled.has(x.dataset.nl)) x.scrollTop = scrolled.get(x.dataset.nl);
  keepTyping = false;
  if (typing) {
    const q = $('groups').querySelector(`[data-nq="${CSS.escape(typing)}"]`);
    if (q) { q.focus(); try { q.setSelectionRange(caret, caret); } catch {  } } else takeKeys(false);
  }
  renderFound();
}
function renderFound() {
  const q = $('find').value.trim().toLowerCase();
  const el = $('found');
  $('groups').hidden = q.length >= 2;
  if (q.length < 2) { el.hidden = true; el.innerHTML = ''; return; }
  const hits = new Map();
  for (const [k, list] of zoneData(zone)) for (const p of list) {
    const pet = k === 'pets' ? petInfo.get(p.pet) : null;
    const name = pet ? pet.name : p.n;
    if (!name || !(name.toLowerCase().includes(q) || (pet && p.n.toLowerCase().includes(q)))) continue;
    const key = `${k}|${name}`;
    const hit = hits.get(key) || { kind: k, name, n: 0, lv: p.lv, pic: p.pic, mk: p.mk, pet: p.pet, code: p.code, starts: name.toLowerCase().startsWith(q) };
    hit.n++;
    hits.set(key, hit);
  }
  const kinds = [...zoneData(zone).keys(), ...(allOf(zone, EV).length ? [EV] : []), ...(allOf(zone, TRK).length ? [TRK] : [])].filter((k) => kindLabel(k).toLowerCase().includes(q))
    .map((k) => ({ kind: k, name: null, n: allOf(zone, k).length, all: true }));
  const list = [...kinds, ...[...hits.values()].sort((a, b) => Number(b.starts) - Number(a.starts) || a.name.localeCompare(b.name))].slice(0, FOUND_MAX);
  el.hidden = false;
  el.innerHTML = list.length ? list.map((x, i) => (x.all
    ? `<button class="hit" data-hit="${i}">${x.kind === 'pets' ? `<span class="ki glyph">${ICONS.paw}</span>` : `<img class="ki" src="${esc(kindIcon(x.kind))}" alt="">`}<span class="hn"><b>${esc(kindLabel(x.kind))}</b><small>${esc(t('All of them here: {n}', { n: x.n.toLocaleString() }))}</small></span></button>`
    : `<button class="hit" data-hit="${i}">${picOf(x, 'ki')}<span class="hn"><b>${esc(x.name)}</b><small>${esc([kindLabel(x.kind), x.lv > 0 ? t('level {n}', { n: x.lv }) : '', x.n > 1 ? t('{n} places', { n: x.n }) : ''].filter(Boolean).join(' · '))}</small></span></button>`)).join('')
    : `<small class="none">${esc(t('Nothing by that name on this zone.'))}</small>`;
  el.dataset.hits = JSON.stringify(list.map((x) => [x.kind, x.name]));
}
function picOf(x, cls) {
  if (x.kind === 'pets' && Number.isInteger(x.pet)) return `<img class="${cls} round" src="${A}pets/${x.pet}.webp" alt="">`;
  const b = D.bosses?.[x.code];
  if (b?.pic && ok(b.pic)) return `<img class="${cls} sq" src="${A}bosses/${esc(b.pic)}.webp" alt="">`;
  if (ok(x.pic)) return `<img class="${cls} round" src="${A}map/e/${esc(x.pic)}.webp" alt="">`;
  const mk = ok(x.mk) ? x.mk : kindMeta.get(x.kind)?.icon;
  return ok(mk) ? `<img class="${cls}" src="${markSrc(mk)}" alt="">` : `<span class="${cls}"></span>`;
}

function landSvg(z) {
  const L = D.zones?.[z]?.land;
  if (!L) return '';
  const bits = Uint8Array.from(atob(L.bits), (c) => c.charCodeAt(0));
  const n = L.n, cw = (L.x1 - L.x0) / n / 100, ch = (L.y1 - L.y0) / n / 100, x0 = L.x0 / 100, y0 = L.y0 / 100;
  const on = (k) => (bits[k >> 3] >> (k & 7)) & 1;
  const rects = [];
  for (let j = 0; j < n; j++) {
    let i = 0;
    while (i < n) {
      if (!on(j * n + i)) { i++; continue; }
      let e = i;
      while (e + 1 < n && on(j * n + e + 1)) e++;
      rects.push(`<rect x="${(x0 + i * cw - cw).toFixed(1)}" y="${(y0 + j * ch - ch).toFixed(1)}" width="${((e - i + 1) * cw + 2 * cw).toFixed(1)}" height="${(ch * 3).toFixed(1)}" rx="${(cw * 1.2).toFixed(1)}"/>`);
      i = e + 1;
    }
  }
  return `<defs><filter id="soft" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="${(cw * 1.1).toFixed(1)}"/></filter></defs>`
    + `<g class="landc" filter="url(#soft)" transform="${turn()}">${rects.join('')}</g>`;
}
function turn() {
  const r = D.rot || 0, c = Math.cos(r), s = Math.sin(r), fl = D.flip ? -1 : 1;
  return `matrix(${c} ${s} ${-s * fl} ${c * fl} 0 0)`;
}
function pictureSvg(z) {
  const img = D.zones?.[z]?.img;
  if (!Array.isArray(img) || img.length !== 4 || !img.every(Number.isFinite)) return '';
  const [x0, y0, x1, y1] = img;
  const pic = D.zones[z].pic;
  const href = typeof pic === 'string' && /^[a-z0-9/-]+$/.test(pic) ? `${A}map/${pic}.webp` : `${A}map/zones/${Number(z)}.webp`;
  return `<g class="pic" transform="${turn()}"><image href="${href}" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" preserveAspectRatio="none"/></g>`;
}
let regs = [], regsFor = null;
function regions(z) {
  if (regsFor === z) return regs;
  regsFor = z;
  regs = (D.zones?.[z]?.regions || []).map(([name, cx, cy, flat]) => {
    const pts = [];
    for (let i = 0; i + 1 < flat.length; i += 2) pts.push(toMap(flat[i], flat[i + 1]));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, a = 0;
    pts.forEach(([u, v], i) => { x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); const [u2, v2] = pts[(i + 1) % pts.length]; a += u * v2 - u2 * v; });
    const at = cx || cy ? toMap(cx, cy) : [(x0 + x1) / 2, (y0 + y1) / 2];
    return { name, at, pts, box: { x0, y0, x1, y1 }, area: Math.abs(a / 2) };
  }).filter((r) => r.pts.length >= 3).sort((p, q) => q.area - p.area);
  return regs;
}
const boundsCache = new Map();
function bounds(z) {
  let b = boundsCache.get(z);
  if (!b) { b = Object.freeze(edges(z)); boundsCache.set(z, b); }
  return b;
}
function edges(z) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const take = (u, v) => { x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); };
  const rs = regions(z);
  if (rs.length) for (const r of rs) { take(r.box.x0, r.box.y0); take(r.box.x1, r.box.y1); }
  else {
    const L = D.zones?.[z]?.land;
    if (L) for (const [x, y] of [[L.x0, L.y0], [L.x1, L.y0], [L.x0, L.y1], [L.x1, L.y1]]) take(...toMap(x / 100, y / 100));
    else for (const list of zoneData(z).values()) for (const p of list) take(...toMap(p.x, p.y));
  }
  if (!Number.isFinite(x0)) return { x: -2000, y: -2000, w: 4000, h: 4000 };
  const pad = Math.max(x1 - x0, y1 - y0) * 0.04;
  return { x: x0 - pad, y: y0 - pad, w: Math.max(400, x1 - x0 + 2 * pad), h: Math.max(400, y1 - y0 + 2 * pad) };
}
function layout() {
  const r = $('view').getBoundingClientRect();
  box = { w: Math.max(1, r.width), h: Math.max(1, r.height) };
  const s = $('pan').style;
  s.left = `${-PAD * box.w}px`;
  s.top = `${-PAD * box.h}px`;
  s.width = `${(1 + 2 * PAD) * box.w}px`;
  s.height = `${(1 + 2 * PAD) * box.h}px`;
}
function fit(b = bounds(zone), all = false) {
  freeze();
  const aspect = Math.max(0.2, box.w / box.h);
  let w = b.w, h = b.h;
  if ((w / h < aspect) === all) w = h * aspect; else h = w / aspect;
  view = { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
  keepOnZone();
  off = { x: 0, y: 0 };
  viewZone = zone;
}
function inZone(x, y, w, h) {
  const b = bounds(zone);
  const one = (p, size, b0, bsize) => (size >= bsize ? b0 + bsize / 2 - size / 2 : Math.max(b0, Math.min(b0 + bsize - size, p)));
  return [one(x, w, b.x, b.w), one(y, h, b.y, b.h)];
}
function keepOnZone() { if (view) [view.x, view.y] = inZone(view.x, view.y, view.w, view.h); }
const cur = () => { freeze(); return { x: view.x + off.x, y: view.y + off.y, w: view.w, h: view.h }; };
const shownNow = () => { const o = panAnim && meShown ? followOff(glideAt(performance.now())) : off; return { x: view.x + o.x, y: view.y + o.y, w: view.w, h: view.h }; };
function px() { return box.w / view.w; }
let landFor = null;
function drawLand() {
  if (landFor === zone) return;
  const rs = regions(zone);
  const poly = (r) => `<polygon points="${r.pts.map(([u, v]) => `${u.toFixed(1)},${v.toFixed(1)}`).join(' ')}"/>`;
  const pic = pictureSvg(zone);
  $('land').dataset.pic = pic ? '1' : '';
  $('land').innerHTML = pic ? `${pic}<g class="edge">${rs.map(poly).join('')}</g>`
    : rs.length ? `<g class="fill">${rs.map(poly).join('')}</g><g class="edge">${rs.map(poly).join('')}</g>` : landSvg(zone);
  landFor = zone;
}
let drawnAt = null;
function setViewBox() {
  view = cur();
  off = { x: 0, y: 0 };
  applyView();
}
let svgMoved = '';
let viewBox = '';
function applyView() {
  freeze();
  const vb = `${view.x - PAD * view.w} ${view.y - PAD * view.h} ${view.w * (1 + 2 * PAD)} ${view.h * (1 + 2 * PAD)}`;
  if (vb !== viewBox) { viewBox = vb; $('svg').setAttribute('viewBox', vb); $('svgm').setAttribute('viewBox', vb); }
  const k = px();
  const tr = off.x || off.y ? `translate(${(-off.x * k).toFixed(2)}px, ${(-off.y * k).toFixed(2)}px)` : '';
  if (tr !== svgMoved) { svgMoved = tr; $('pan').style.transform = tr; }
}
function moveTo(x, y) {
  freeze();
  [x, y] = inZone(x, y, view.w, view.h);
  off = { x: x - view.x, y: y - view.y };
  if (Math.abs(off.x) > PAD * 0.8 * view.w || Math.abs(off.y) > PAD * 0.8 * view.h) {
    setViewBox();
    if (!drawnAt || Math.abs(view.x - drawnAt.x) > 0.15 * view.w || Math.abs(view.y - drawnAt.y) > 0.15 * view.h) redrawSoon();
  } else applyView();
  show();
}
let redrawTimer = 0;
function redrawSoon() { if (!redrawTimer) redrawTimer = setTimeout(() => { redrawTimer = 0; redraw(); }, 0); }
let labelsHtml = '';
function drawLabels() {
  const k = px(), fs = (10.5 * ks()) / k, rs = regions(zone);
  const placed = [], out = [];
  const m = view.w * PAD;
  for (const r of rs) {
    const [u, v] = r.at;
    if (u < view.x - m || u > view.x + view.w + m || v < view.y - m || v > view.y + view.h + m) continue;
    const wpx = (r.box.x1 - r.box.x0) * k;
    if (wpx < 70) continue;
    const w = r.name.length * fs * 0.55, h = fs * 1.3;
    const b = [u - w / 2, v - h / 2, u + w / 2, v + h / 2];
    if (placed.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) continue;
    placed.push(b);
    out.push(`<text x="${u.toFixed(1)}" y="${v.toFixed(1)}" font-size="${fs.toFixed(2)}" style="stroke-width:${(3 / k).toFixed(2)}px">${esc(r.name)}</text>`);
  }
  const html = out.join('');
  if (html !== labelsHtml) { labelsHtml = html; $('labels').innerHTML = html; }
}
const markCls = (c) => `mk k-${c.kind}${c.live ? ' live' : ''}${c.seen ? ' seen' : ''}${c.focus ? ' found' : ''}${c.st ? ` st-${c.st}` : ''}`;
function markSvg(c, u, v, r) {
  return `<g class="${markCls(c)}" transform="translate(${u.toFixed(2)} ${v.toFixed(2)})">${markBody(c, r)}</g>`;
}
function markBody(c, r) {
  const pulse = (c.focus ? `<circle class="halo" r="${(r * 1.45).toFixed(2)}"/>` : '')
    + ((c.live && !c.seen) || c.focus ? `<circle class="pulse" r="${(r * 1.05).toFixed(2)}"/>` : '');
  const at = `x="${(-r).toFixed(2)}" y="${(-r).toFixed(2)}" width="${(2 * r).toFixed(2)}" height="${(2 * r).toFixed(2)}"`;
  let body;
  if (c.kind === 'pets') body = `<image href="${A}pets/${c.pet}.webp" ${at} clip-path="url(#cp)"/><circle class="ring" r="${r.toFixed(2)}"/>`;
  else if (c.bossPic) body = `<image href="${A}bosses/${esc(c.bossPic)}.webp" ${at} clip-path="url(#cq)"/><rect class="frame" ${at} rx="${(r * 0.44).toFixed(2)}"/>`;
  else body = `<image href="${markSrc(c.mk)}" ${at}/>`;
  return pulse + body;
}
function lookOf(c, h) {
  const top = c.top;
  if (c.kind === 'pets') { c.pet = top.pet; c.st = statusOf(top.pet, h); return c; }
  const b = fieldish(c.kind) ? D.bosses?.[top.code] : null;
  if (b?.pic && ok(b.pic)) c.bossPic = b.pic;
  c.mk = ok(top.mk) ? top.mk : kindMeta.get(top.gk || c.kind)?.icon;
  return c;
}
const SVGNS = 'http://www.w3.org/2000/svg';
function svgEl(html) {
  const tmp = document.createElementNS(SVGNS, 'g');
  tmp.innerHTML = html;
  return tmp.firstElementChild;
}
const markOf = new WeakMap();
let markEls = new Map();
let markOrder = null;
let cardEl = null;
function drawMarks() {
  if (!view) return;
  drawnAt = { x: view.x, y: view.y, w: view.w };
  const h = have(), on = shown(), k = px(), s = ks();
  const m = view.w * (PAD + 0.2);
  const inView = (u, v) => u > view.x - m && u < view.x + view.w + m && v > view.y - m && v < view.y + view.h + m;
  const layers = [];
  const kinds = [...on].filter((x) => (x === 'pets' || kindMeta.has(x)) && !(x === EV && on.has('field'))).sort((a, b) => DRAW_ORDER.indexOf(groupOf.get(a) || 'pets') - DRAW_ORDER.indexOf(groupOf.get(b) || 'pets'));
  const byWho = (kind) => (p) => (kind === 'pets' ? p.pet : p.n);
  for (const kind of kinds) {
    const pts = kind === TRK ? points(zone, kind, h).filter((p) => !on.has(p.gk)) : points(zone, kind, h);
    const r = (radiusOf(kind) * s) / k;
    const groups = groupsOf(kind, pts, ((2 * radiusOf(kind) + GAP_PX) * s) / k, inView, r);
    layers.push([kind, groups.map((g) => { const c = lookOf({ kind, pts: g.pts, top: g.top || most(g.pts, byWho(kind)) }, h); return [markSvg(c, g.u, g.v, r), c]; })]);
  }
  if (focus) {
    const fr = radiusOf(focus.kind) + 2;
    const found = [];
    for (const g of groupsOf(focus.kind, foundOf(focus), ((2 * fr + GAP_PX) * s) / k, inView, (fr * s) / k, false)) {
      const c = lookOf({ kind: focus.kind, pts: g.pts, top: g.top || most(g.pts, byWho(focus.kind)), focus: true }, h);
      found.push([markSvg(c, g.u, g.v, (fr * s) / k), c]);
    }
    layers.push(['@found', found]);
  }
  putMarks(layers);
  syncCard();
  drawLabels();
}
function putMarks(layers) {
  const root = $('marks');
  const order = layers.map(([id]) => id).join('\n');
  const next = new Map();
  const keyIn = (html) => { let key = html; for (let n = 2; next.has(key); n++) key = `${html}#${n}`; return key; };
  if (order !== markOrder) {
    markOrder = order;
    root.innerHTML = layers.map(([id, list]) => `<g data-k="${esc(id)}">${list.map(([html]) => html).join('')}</g>`).join('');
    layers.forEach(([, list], n) => {
      let el = root.children[n]?.firstElementChild;
      for (const [html, c] of list) { if (!el) break; next.set(keyIn(html), el); markOf.set(el, c); el = el.nextElementSibling; }
    });
  } else {
    layers.forEach(([, list], n) => {
      const g = root.children[n];
      let fresh = '';
      const made = [];
      for (const [html, c] of list) {
        const key = keyIn(html);
        const el = markEls.get(key);
        if (el) { markEls.delete(key); next.set(key, el); markOf.set(el, c); } else { fresh += html; made.push([key, c]); next.set(key, null); }
      }
      if (!made.length) return;
      const tmp = document.createElementNS(SVGNS, 'g');
      tmp.innerHTML = fresh;
      const els = [...tmp.children];
      made.forEach(([key, c], j) => { if (els[j]) { next.set(key, els[j]); markOf.set(els[j], c); } else next.delete(key); });
      g.append(...els);
    });
    for (const el of markEls.values()) el.remove();
  }
  markEls = next;
}
const CELL = 1 << 20;
function groupsOf(kind, pts, reach0, inView, r, capped = true) {
  const widen = (make) => {
    let reach = reach0, g = make(reach);
    for (let i = 0; capped && i < 4 && g.length > MOST_ICONS; i++) { reach *= Math.sqrt(g.length / MOST_ICONS) * 1.05; g = make(reach); }
    return g;
  };
  if (kind !== 'pets') return widen((rch) => cluster(pts, rch, inView));
  const byPet = new Map();
  for (const p of pts) { const a = byPet.get(p.pet); if (a) a.push(p); else byPet.set(p.pet, [p]); }
  const g = widen((rch) => [...byPet.values()].flatMap((ps) => cluster(ps, rch, inView)));
  if (capped && g.length > 2 * MOST_ICONS) return tops(widen((rch) => cluster(pts, rch, inView)));
  return tops(apart(g, r));
}
function tops(gs) {
  const seen = new Set(), mixed = [];
  for (const x of gs) {
    const first = x.pts[0]?.pet;
    if (x.pts.every((p) => p.pet === first)) seen.add(first); else mixed.push(x);
  }
  const opts = mixed.map((x) => {
    const n = new Map();
    for (const p of x.pts) if (!seen.has(p.pet)) n.set(p.pet, (n.get(p.pet) || 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([pet]) => pet);
  });
  const owner = new Map(), pick = mixed.map(() => null);
  const take = (i, tried) => {
    for (const pet of opts[i]) {
      if (tried.has(pet)) continue;
      tried.add(pet);
      const j = owner.get(pet);
      if (j == null || take(j, tried)) { owner.set(pet, i); pick[i] = pet; return true; }
    }
    return false;
  };
  for (let i = 0; i < mixed.length; i++) take(i, new Set());
  mixed.forEach((x, i) => { if (pick[i] != null) x.top = x.pts.find((p) => p.pet === pick[i]); });
  return gs;
}
const PILE_MOST = 6;
function apart(g, r) {
  if (g.length < 2) return g;
  const near = 2 * r, D = 2.2 * r;
  const petOf = (x) => Number(x.pts[0]?.pet) || 0;
  const piles = cluster(g.map((x) => ({ u: x.u, v: x.v, x })), near, () => true).map((p) => ({ u: p.u, v: p.v, gs: p.pts.map((q) => q.x), one: p.pts.length > PILE_MOST }));
  const where = (p) => {
    if (p.gs.length < 2 || p.one) return [[p.u, p.v]];
    const n = p.gs.length;
    const cu = p.gs.reduce((s, x) => s + x.u, 0) / n, cv = p.gs.reduce((s, x) => s + x.v, 0) / n;
    const rho = D / (2 * Math.sin(Math.PI / n));
    return p.gs.map((_, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return [cu + rho * Math.cos(a), cv + rho * Math.sin(a)]; });
  };
  for (const p of piles) if (p.gs.length > 1) p.gs.sort((x, y) => petOf(x) - petOf(y) || x.u - y.u || x.v - y.v);
  for (let pass = 0; pass <= piles.length; pass++) {
    const at = piles.map(where);
    const grid = new Map();
    const hit = new Set();
    at.forEach((list, i) => list.forEach(([u, v]) => {
      const gx = Math.floor(u / near), gy = Math.floor(v / near);
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b++) {
          for (const [j, uj, vj] of grid.get(`${gx + a},${gy + b}`) || []) {
            if (j === i || (u - uj) ** 2 + (v - vj) ** 2 >= near * near) continue;
            for (const k of [i, j]) if (at[k].length > 1) hit.add(k);
          }
        }
      }
      const key = `${gx},${gy}`;
      const cell = grid.get(key);
      if (cell) cell.push([i, u, v]); else grid.set(key, [[i, u, v]]);
    }));
    if (!hit.size) break;
    for (const k of hit) piles[k].one = true;
  }
  const out = [];
  for (const p of piles) {
    if (p.gs.length < 2) out.push(p.gs[0]);
    else if (p.one) out.push({ u: p.u, v: p.v, pts: p.gs.flatMap((x) => x.pts) });
    else where(p).forEach(([u, v], i) => { p.gs[i].u = u; p.gs[i].v = v; out.push(p.gs[i]); });
  }
  return out;
}
function cluster(pts, reach, inView) {
  const reach2 = reach * reach, seeds = [], grid = new Map();
  for (const p of pts) {
    let u = p.u, v = p.v;
    if (u === undefined) [u, v] = toMap(p.x, p.y);
    if (!inView(u, v)) continue;
    const gx = Math.floor(u / reach), gy = Math.floor(v / reach);
    let hit = null;
    for (let i = -1; i <= 1 && !hit; i++) {
      for (let j = -1; j <= 1 && !hit; j++) {
        const cell = grid.get((gx + i) * CELL + gy + j);
        if (cell) for (const g of cell) if ((g.u - u) ** 2 + (g.v - v) ** 2 < reach2) { hit = g; break; }
      }
    }
    if (hit) { hit.pts.push(p); continue; }
    const g = { u, v, pts: [p] };
    seeds.push(g);
    const id = gx * CELL + gy;
    const cell = grid.get(id);
    if (cell) cell.push(g); else grid.set(id, [g]);
  }
  return seeds;
}
function most(list, key) {
  if (list.length === 1) return list[0];
  const n = new Map();
  let best = list[0], bn = 0;
  for (const p of list) { const id = key(p); const c = (n.get(id) || 0) + 1; n.set(id, c); if (c > bn) { bn = c; best = p; } }
  return best;
}
let liveEls = new Map();
let liveAt = 0;
function liveNow(e, t) {
  if (!e.anim || !e.from || !(e.ms > 0)) return [e.u, e.v];
  const k = Math.max(0, Math.min(1, (t - e.t0) / e.ms));
  return [e.from[0] + (e.u - e.from[0]) * k, e.from[1] + (e.v - e.from[1]) * k];
}
let petCodes = null, petCodesFor = '';
function drawLive() {
  const want = [];
  const add = (c, u, v, r, id) => want.push({ c, u, v, r, id: id ?? null, look: `${markCls(c)}|${markBody(c, r)}` });
  if (W && W.map === zone && view) {
    const k = px(), h = have(), on = shown(), s = ks();
    const m = view.w * (PAD + 0.2);
    const inView = (u, v) => u > view.x - m && u < view.x + view.w + m && v > view.y - m && v < view.y + view.h + m;
    const pk = `${zone}|${setGen}|${petsGen}`;
    if (petCodesFor !== pk) { petCodesFor = pk; petCodes = on.has('pets') ? new Set(points(zone, 'pets', h).map((p) => p.code)) : null; }
    for (const l of W.live || []) {
      const mo = monster.get(l.code), b = bossOf.get(l.code);
      const [u, v] = toMap(l.x / 100, l.y / 100);
      if (!inView(u, v)) continue;
      if (mo && (petCodes?.has(l.code) || (focus?.kind === 'pets' && (focus.name == null || petInfo.get(mo.pet)?.name === focus.name)))) {
        const p = { pet: mo.pet, code: l.code, n: mo.name, lv: mo.level };
        add(lookOf({ kind: 'pets', pts: [p], top: p, live: true, seen: !!l.seen }, h), u, v, ((PET_PX + 2.5) * s) / k, l.id);
      } else if (b) {
        const kind = on.has(b.kind) ? b.kind : on.has(EV) && b.kind === 'field' && inTracker(b) ? EV : focus?.kind === b.kind && (focus.name == null || focus.name === b.n) ? b.kind : null;
        if (!kind) continue;
        const pk = focus?.kind === kind ? null : pickHere(zone, kind);
        if (pk && !pk.has(b.n)) continue;
        add(lookOf({ kind, pts: [b], top: b, live: true, seen: !!l.seen }, h), u, v, ((radiusOf(kind) + 2.5) * s) / k, l.id);
      }
    }
    for (const th of W.things || []) {
      const gk = th.cube ? null : nodeKind(th.code);
      const kind = th.cube ? (on.has('cube') ? 'cube' : null) : on.has(gk) ? gk : on.has(TRK) ? TRK : null;
      const [u, v] = toMap(th.x / 100, th.y / 100);
      if (!kind || !inView(u, v)) continue;
      const pk = kind === TRK ? pickHere(zone, TRK) : null;
      if (pk && !pk.has(D.nodes?.[th.code])) continue;
      const p = { n: th.cube ? t(th.big ? 'Large hidden cube' : 'Hidden cube') : t(D.nodes?.[th.code] || ''), code: th.code, gk, mk: th.cube ? (th.big ? 'large-hidden-cube' : kindMeta.get('cube')?.icon) : kindMeta.get(gk)?.icon || '' };
      add(lookOf({ kind, pts: [p], top: p, live: true }, h), u, v, ((radiusOf(kind) + 2.5) * s) / k);
    }
  }
  const g = $('live');
  const next = new Map();
  const { kept, gone } = liveMatch(liveEls, want, view ? Math.max(30, 80 / px()) ** 2 : 0);
  const tNow = performance.now();
  const stepMs = Math.max(100, Math.min(1000, liveAt ? tNow - liveAt : 300));
  liveAt = tNow;
  want.forEach((w, i) => {
    let e = kept[i];
    if (e) {
      if (e.u !== w.u || e.v !== w.v) {
        const from = liveNow(e, tNow);
        e.u = w.u; e.v = w.v;
        e.el.setAttribute('transform', `translate(${w.u.toFixed(2)} ${w.v.toFixed(2)})`);
        e.anim?.cancel();
        e.anim = null;
        if (typeof e.el.animate === 'function' && Math.hypot(w.u - from[0], w.v - from[1]) < 30) {
          e.anim = e.el.animate([{ transform: `translate(${from[0].toFixed(2)}px, ${from[1].toFixed(2)}px)` }, { transform: `translate(${w.u.toFixed(2)}px, ${w.v.toFixed(2)}px)` }], { duration: stepMs, easing: 'linear' });
          e.from = from; e.t0 = tNow; e.ms = stepMs;
        }
      }
    } else {
      const el = svgEl(markSvg(w.c, w.u, w.v, w.r));
      if (!el) return;
      g.appendChild(el);
      e = { el, u: w.u, v: w.v, id: w.id };
    }
    markOf.set(e.el, w.c);
    const list = next.get(w.look);
    if (list) list.push(e); else next.set(w.look, [e]);
  });
  for (const e of gone) e.el.remove();
  liveEls = next;
  syncCard();
}
function liveMatch(pool, want, reach2) {
  const left = new Map([...pool].map(([k, l]) => [k, l.slice()]));
  const same = (e, w) => (w.id != null ? e.id === w.id : e.id == null && e.u === w.u && e.v === w.v);
  const kept = want.map((w) => { const l = left.get(w.look); const j = l ? l.findIndex((e) => same(e, w)) : -1; return j >= 0 ? l.splice(j, 1)[0] : null; });
  want.forEach((w, i) => {
    if (kept[i] || w.id != null) return;
    const l = left.get(w.look);
    let best = -1, bd = reach2;
    if (l) for (let j = 0; j < l.length; j++) { if (l[j].id != null) continue; const d = (l[j].u - w.u) ** 2 + (l[j].v - w.v) ** 2; if (d < bd) { bd = d; best = j; } }
    if (best >= 0) kept[i] = l.splice(best, 1)[0];
  });
  return { kept, gone: [...left.values()].flat() };
}
let drawnFor = '';
function redraw() {
  const key = view ? [zone, view.x, view.y, view.w, view.h, box.w, box.h, setGen, petsGen, evGen, focus ? `${focus.kind}\n${focus.name}` : ''].join('|') : '';
  if (key && key === drawnFor) return;
  drawnFor = key;
  drawMarks();
  drawLive();
}

const EASE_MS = 70;
const REST = 0.02;
let meTo = null, meShown = null, meVel = null, meGot = 0, meStep = POS_MS, meLast = 0;
let meCarried = false;
let meSaid = null;
let meHeldAt = null;
let meLag = 0;
const carryMs = () => Math.min(700, meStep + meLag + 50);
const meAim = (now) => { const a = meVel ? Math.max(0, Math.min(now - meGot, carryMs())) : 0; return [meTo[0] + (meVel ? meVel[0] * a : 0), meTo[1] + (meVel ? meVel[1] * a : 0)]; };
const ME_LAG_MS = 70, ME_BLEND_MS = 160, ME_STILL = 0.35;
const ME_AHEAD_MS = 450, ME_STALE_MS = 350;
let meModel = null;
let meRest = null;
const meAhead = (dt, h) => { if (dt <= h) return dt; const s = h / 2, e = Math.min(dt - h, s); return h + e - (e * e) / (2 * s); };
const meLeft = (u) => (!(u > 0) ? 1 : u >= 1 ? 0 : 1 - u * u * (3 - 2 * u));
function meModelAt(m, t) {
  const a = meAhead(t - m.at - ME_LAG_MS, m.h), u = meLeft((t - m.ct) / m.bt);
  return [m.to[0] + m.vel[0] * a + m.cx * u, m.to[1] + m.vel[1] * a + m.cy * u];
}
function meModelRest(m) {
  return Math.max(m.ct + m.bt, m.vel[0] || m.vel[1] ? m.at + ME_LAG_MS + 1.5 * m.h : 0);
}
function meLive(me, to, now, seenAt) {
  const live = me.carried && Array.isArray(me.v) && me.v.every(Number.isFinite);
  const said = !live && !me.carried && meModel && now - (meModel.lt ?? meModel.ct) < 1000 && Number.isFinite(me.age);
  if ((!live && !said) || !meShown || !meTo) return false;
  if (said) seenAt = Math.max(now - 600, now - Math.max(0, me.age));
  const step = posMs();
  settle(now);
  if (live && meModel && Number.isFinite(me.t) && meModel.pt === me.t && Date.now() - me.t >= ME_STALE_MS) {
    if (meModel.vel[0] || meModel.vel[1]) { meModel = { to: meShown.slice(), vel: [0, 0], at: now, h: 50, cx: 0, cy: 0, ct: now, bt: ME_BLEND_MS, pt: me.t, lt: meModel.lt }; meVel = null; show(now); }
    return true;
  }
  const far = !live && Math.hypot(meShown[0] - to[0], meShown[1] - to[1]) > 150;
  if (far) seenAt = now;
  const vel = live ? toMap(me.v[0] / 100, me.v[1] / 100) : far ? [0, 0] : meModel.vel;
  const still = !vel[0] && !vel[1];
  meSaid = to;
  const off = meModel && !meModel.vel[0] && !meModel.vel[1] && meRest && meRest.n >= 2 && Math.hypot(to[0] - meRest.x, to[1] - meRest.y) >= ME_STILL;
  if (still && meModel && !meModel.vel[0] && !meModel.vel[1] && meRest && Math.hypot(to[0] - meRest.x, to[1] - meRest.y) < ME_STILL) {
    meRest.n++;
    meRest.x += (to[0] - meRest.x) / meRest.n;
    meRest.y += (to[1] - meRest.y) / meRest.n;
    if (Math.hypot(meRest.x - meShown[0], meRest.y - meShown[1]) < ME_STILL / 4) return true;
    to = [meRest.x, meRest.y];
  } else meRest = still ? { n: 1, x: to[0], y: to[1] } : null;
  const m = { to, vel, at: seenAt, h: Math.max(50, Math.min(ME_AHEAD_MS, now - seenAt + 1.25 * step) - ME_LAG_MS), cx: 0, cy: 0, ct: now, bt: off ? ME_BLEND_MS / 2 : ME_BLEND_MS, pt: live ? me.t : meModel.pt, lt: live ? now : meModel.lt };
  const p = meModelAt(m, now);
  if (Math.hypot(meShown[0] - p[0], meShown[1] - p[1]) <= 150) { m.cx = meShown[0] - p[0]; m.cy = meShown[1] - p[1]; }
  meModel = m;
  meLag = now - seenAt;
  meTo = to;
  meSaid = to;
  meVel = still ? null : vel;
  meGot = seenAt;
  meStep = step;
  if (headFrom && Math.hypot(to[0] - headFrom[0], to[1] - headFrom[1]) > 1.5) { heading = Math.atan2(to[1] - headFrom[1], to[0] - headFrom[0]); headFrom = to; }
  show(now);
  return true;
}
let meAt = null;
let heading = -Math.PI / 2;
let headFrom = null;
function glideAt(t) {
  if (!meShown || !meTo || !(t > meLast)) return meShown;
  if (meModel) return meModelAt(meModel, t);
  let t0 = meLast, s = meShown;
  const tb = meVel ? Math.max(t0, meGot + carryMs()) : t0;
  if (t0 < tb) {
    const a = meAim(t0), V = meVel, t1 = Math.min(t, tb), e = Math.exp(-(t1 - t0) / EASE_MS);
    s = [a[0] + V[0] * (t1 - t0 - EASE_MS) + (s[0] - a[0] + V[0] * EASE_MS) * e, a[1] + V[1] * (t1 - t0 - EASE_MS) + (s[1] - a[1] + V[1] * EASE_MS) * e];
    if (t <= tb) return s;
    t0 = tb;
  }
  const A = meAim(t0), d = Math.hypot(s[0] - A[0], s[1] - A[1]), e = Math.exp(-(t - t0) / EASE_MS);
  return d * e < REST ? A : [A[0] + (s[0] - A[0]) * e, A[1] + (s[1] - A[1]) * e];
}
function restAt() {
  if (!meShown || !meTo) return meLast;
  if (meModel) return Math.max(meLast, meModelRest(meModel));
  const tb = meVel ? Math.max(meLast, meGot + carryMs()) : meLast;
  const s = glideAt(tb), A = meAim(tb), d = Math.hypot(s[0] - A[0], s[1] - A[1]);
  return d < REST ? tb : tb + EASE_MS * Math.log(d / REST);
}
function settle(now) { if (meShown) { meShown = glideAt(now); meLast = now; } }
let meTp = null;
function meSample(me) {
  if (!me || W?.map !== zone) { freeze(); meTo = meShown = meVel = meSaid = meHeldAt = null; meCarried = false; headFrom = null; meAt = null; meTp = null; show(); return; }
  const tp = Number.isFinite(me.tp) ? me.tp : null;
  const to = toMap(me.x / 100, me.y / 100);
  const jump = me.dungeon && meShown && Math.hypot(to[0] - meShown[0], to[1] - meShown[1]) > 6;
  if (((tp != null && tp !== meTp) || jump) && meShown) { settle(performance.now()); meModel = null; meShown = null; meTo = null; meSaid = null; meVel = null; meCarried = false; meHeldAt = null; meAt = null; }
  if (tp != null) meTp = tp;
  $('me').classList.toggle('old', !me.carried && me.age > 10000);
  const same = Number.isFinite(me.at) && me.at === meAt;
  meAt = Number.isFinite(me.at) ? me.at : null;
  if (same && !me.carried && meShown && meTo && meCarried && meModel) { settle(performance.now()); meModel = null; }
  if (same && !me.carried && meShown && meTo && (meCarried || meHeldAt === meAt)) {
    if (meCarried) { const now = performance.now(); settle(now); meTo = meAim(now); meVel = null; meCarried = false; meHeldAt = meAt; show(now); }
    return;
  }
  meHeldAt = null;
  meCarried = !!me.carried;
  const now = performance.now();
  const seenAt = Number.isFinite(me.t) ? Math.min(now, Math.max(now - 600, now - (Date.now() - me.t))) : now;
  if (meLive(me, to, now, seenAt)) return;
  if (meModel) { settle(now); meModel = null; }
  if (meSaid && Math.abs(to[0] - meSaid[0]) < 0.01 && Math.abs(to[1] - meSaid[1]) < 0.01) {
    if (meVel && now - meGot > meStep * 2) { settle(now); meTo = meSaid.slice(); meVel = null; show(now); }
    return;
  }
  settle(now);
  meLag = now - seenAt;
  if (!meShown || Math.hypot(to[0] - meShown[0], to[1] - meShown[1]) > 150) { meShown = to; meTo = to; meSaid = to; meVel = null; meGot = seenAt; meLast = now; headFrom = to; }
  else {
    const dt = seenAt - meGot;
    const from = meSaid || meTo;
    meVel = dt >= 20 && dt <= 600 ? [(to[0] - from[0]) / dt, (to[1] - from[1]) / dt] : null;
    meSaid = to;
    meStep = Math.max(20, Math.min(600, dt));
    meTo = to;
    meGot = seenAt;
  }
  if (headFrom && Math.hypot(to[0] - headFrom[0], to[1] - headFrom[1]) > 1.5) { heading = Math.atan2(to[1] - headFrom[1], to[0] - headFrom[0]); headFrom = to; }
  show(now);
}
let mePlaced = '';
function placeMe() {
  const el = $('me');
  if (!meShown || !view) { if (!el.hidden) el.hidden = true; mePlaced = ''; return; }
  const k = px(), c = cur();
  const x = (meShown[0] - c.x) * k, y = (meShown[1] - c.y) * k;
  const tr = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${((heading * 180) / Math.PI).toFixed(1)}deg)`;
  if (tr === mePlaced) return;
  mePlaced = tr;
  el.hidden = false;
  el.style.transform = tr;
}
const FRAME_MS = 1000 / 60;
let meAnim = null, panAnim = null;
let wayTimer = 0;
function followOff(s) {
  const [x, y] = inZone(s[0] - view.w / 2, s[1] - view.h / 2, view.w, view.h);
  return { x: x - view.x, y: y - view.y };
}
function freeze(now = performance.now()) {
  if (wayTimer) { clearTimeout(wayTimer); wayTimer = 0; }
  if (!meAnim && !panAnim) return;
  settle(now);
  if (meAnim) { meAnim.cancel(); meAnim = null; mePlaced = ''; }
  if (panAnim) {
    panAnim.cancel();
    panAnim = null;
    if (meShown && view) off = followOff(meShown);
    svgMoved = null;
    applyView();
  }
  placeMe();
}
function show(now = performance.now()) {
  freeze(now);
  settle(now);
  const el = $('me');
  if (!meShown || !view) { placeMe(); return; }
  const fol = following();
  const end = Math.max(now, restAt());
  const times = [];
  for (let t = now; ; t += FRAME_MS) { if (t > end - FRAME_MS / 2) { times.push(end); break; } times.push(t); }
  const ss = times.map(glideAt);
  let oo = null;
  if (fol) {
    oo = ss.map(followOff);
    const lx = PAD * 0.8 * view.w, ly = PAD * 0.8 * view.h;
    const bx = fitWay(oo.map((o) => o.x), lx), by = fitWay(oo.map((o) => o.y), ly);
    if (bx || by) {
      off = { x: bx, y: by };
      setViewBox();
      oo = oo.map((o) => ({ x: o.x - bx, y: o.y - by }));
      if (!drawnAt || Math.abs(view.x - drawnAt.x) > 0.15 * view.w || Math.abs(view.y - drawnAt.y) > 0.15 * view.h) redrawSoon();
    }
    off = oo[0];
    applyView();
    const out = oo.findIndex((o) => Math.abs(o.x) > lx + 1e-6 || Math.abs(o.y) > ly + 1e-6);
    if (out > 0) wayTimer = setTimeout(() => { wayTimer = 0; show(); }, Math.max(0, times[out - 1] - performance.now()));
  }
  if (end - now < 1) { placeMe(); return; }
  const k = px(), deg = ((heading * 180) / Math.PI).toFixed(1), D = end - now;
  const pan = [], me = [];
  times.forEach((at, i) => {
    const s = ss[i], o = fol ? oo[i] : off, offset = Math.min(1, (at - now) / D);
    if (fol) pan.push({ offset, transform: `translate(${(-o.x * k).toFixed(2)}px, ${(-o.y * k).toFixed(2)}px)` });
    me.push({ offset, transform: `translate(${((s[0] - view.x - o.x) * k).toFixed(2)}px, ${((s[1] - view.y - o.y) * k).toFixed(2)}px) rotate(${deg}deg)` });
  });
  el.hidden = false;
  mePlaced = me[me.length - 1].transform;
  el.style.transform = mePlaced;
  meAnim = el.animate(me, { duration: D, fill: 'backwards' });
  meAnim.startTime = now;
  if (fol) {
    svgMoved = pan[pan.length - 1].transform;
    $('pan').style.transform = svgMoved;
    panAnim = $('pan').animate(pan, { duration: D, fill: 'backwards' });
    panAnim.startTime = now;
  }
}
function fitWay(xs, l) {
  let lo = Infinity, hi = -Infinity;
  for (const x of xs) { if (x < lo) lo = x; if (x > hi) hi = x; }
  if (lo >= -l && hi <= l) return 0;
  if (hi - lo <= 2 * l) return (lo + hi) / 2;
  const o = xs[0], far = hi - o > o - lo ? hi : lo;
  return o + l * Math.sign(far - o);
}
function backToYourZone() {
  const here = W && D?.zones?.[W.map] ? W.map : null;
  if (!picked || here == null) return;
  picked = false;
  nameQ.clear();
  const keep = view ? { w: view.w, h: view.h } : null;
  zone = here;
  regsFor = null;
  if (W) meSample(W.me);
  if (keep && meShown) { freeze(); viewZone = zone; view = { x: meShown[0] - keep.w / 2, y: meShown[1] - keep.h / 2, ...keep }; coverView(); keepOnZone(); landFor = null; unpin(); }
  else viewZone = null;
}
async function resumeFollow() {
  paused = false;
  focus = null;
  if (M().follow === false) await set({ follow: true });
  backToYourZone();
  render();
  centreOnYou();
  reportRegions();
}
function centreOnYou() {
  freeze();
  if (!meShown || !view) return false;
  moveTo(meShown[0] - view.w / 2, meShown[1] - view.h / 2);
  return true;
}

function renderHint() {
  const el = $('hint');
  const on = shown();
  el.innerHTML = '';
  el.hidden = true;
  if (!on.size && !focus && !hudMode && !panel && !listOpenedForEmpty) {
    listOpenedForEmpty = true;
    panel = true;
    renderHead();
    renderPanel();
    reportRegions();
  }
  $('fchip').hidden = !focus;
  document.documentElement.dataset.found = focus ? '1' : '0';
  if (focus) $('fchipName').textContent = focus.name ?? kindLabel(focus.kind);
}
function coverView() {
  if (focus || !view || viewZone !== zone) return;
  const b = bounds(zone), aspect = view.w / view.h;
  const most = Math.min(b.w, b.h * aspect);
  if (!(view.w > most + 1e-6)) return;
  const cx = view.x + view.w / 2, cy = view.y + view.h / 2;
  view = { x: cx - most / 2, y: cy - most / aspect / 2, w: most, h: most / aspect };
  keepOnZone();
}
function render() {
  if (!D || !S) return;
  freeze();
  pickZone();
  coverView();
  if (viewZone !== zone || !view) {
    fit();
    if (following() && meShown) { view = { ...view, w: view.w / FOLLOW_ZOOM, h: view.h / FOLLOW_ZOOM }; view.x = meShown[0] - view.w / 2; view.y = meShown[1] - view.h / 2; keepOnZone(); }
    landFor = null;
    unpin();
  }
  renderHead();
  renderZones();
  renderPanel();
  drawLand();
  applyView();
  redraw();
  show();
  renderHint();
  reportRegions();
}

let keys = false;
function takeKeys(on) {
  if (EMBED || keys === on) return Promise.resolve();
  keys = on;
  return api.invoke('map-keys', on).catch(() => {});
}

let pinned = false;
let cardOf = null, cardSize = [0, 0], cardAt = [0, 0], cardRaf = 0;
function placeCard() {
  cardRaf = 0;
  const el = $('card'), r = $('view').getBoundingClientRect();
  const x = Math.min(cardAt[0] - r.left + 14, r.width - cardSize[0] - 6), y = Math.min(cardAt[1] - r.top + 14, r.height - cardSize[1] - 6);
  el.style.left = `${Math.max(6, x)}px`;
  el.style.top = `${Math.max(6, y)}px`;
}
function unpin() {
  if (!pinned && $('card').hidden) return;
  pinned = false;
  $('card').classList.remove('pin');
  $('card').hidden = true;
  reportRegions();
}
let cardSays = '';
function syncCard() {
  const el = $('card');
  if (pinned || el.hidden || !cardEl) return;
  if (!cardEl.isConnected) { el.hidden = true; return; }
  const c = markOf.get(cardEl);
  if (!c || c === cardOf) return;
  cardOf = c;
  const html = cardHtml(c, false);
  if (!html) { el.hidden = true; return; }
  if (html === cardSays) return;
  cardSays = html;
  el.innerHTML = html;
  cardSize = [el.offsetWidth, el.offsetHeight];
  placeCard();
}
const chanceText = (c) => (c >= 10 ? `${Math.round(c)}%` : c >= 1 ? `${Number(c.toFixed(1))}%` : `${Number(c.toFixed(2))}%`);
function cardHtml(c, pin) {
  const h = have();
  let html = '';
  if (c.kind === 'pets') {
    const ids = [...new Set(c.pts.map((p) => p.pet))].filter((x) => petInfo.has(x)).sort((a, b) => (a === c.pet ? -1 : b === c.pet ? 1 : 0));
    if (!ids.length) return '';
    const lines = ids.slice(0, 4).map((id) => {
      const p = petInfo.get(id);
      const mons = [...new Set(c.pts.filter((x) => x.pet === id).map((x) => t('{name}, level {l}', { name: x.n, l: x.lv })))];
      return `<b>${esc(p.name)}</b><small>${esc([t(p.genus || ''), tracked().includes(id) ? t('Tracked') : '', progress(id, h)].filter(Boolean).join(' · '))}</small><small>${esc(mons.join(' · '))}</small>`;
    });
    if (ids.length > 4) lines.push(`<small>${esc(t('and {n} more', { n: ids.length - 4 }))}</small>`);
    const n = c.pts.length;
    html = `<img class="pic round" src="${A}pets/${ids[0]}.webp" alt="" style="--rc:var(--${statusOf(ids[0], h)})"><div class="t">${lines.join('')}${c.live ? (c.seen ? `<small>${esc(t('Out of view now'))}</small>` : '') : `<small>${esc(n > 1 ? t('{n} spawn spots here', { n }) : t('A spawn spot'))}</small>`}</div>`;
  } else {
    const top = c.top || c.pts[0];
    const names = [...new Set(c.pts.map((p) => p.n).filter(Boolean))];
    const others = names.filter((x) => x !== top.n);
    const lv = top.lv > 0 ? t('level {n}', { n: top.lv }) : '';
    const drops = (fieldish(c.kind) ? D.bosses?.[top.code]?.drops || [] : []).filter(([icon]) => ok(icon));
    const rc = (r) => `r-${esc(String(r || 'none').toLowerCase())}`;
    const n = c.pts.length;
    html = `${picOf({ ...top, kind: c.kind }, 'pic')}<div class="t"><b>${esc(top.n || kindLabel(c.kind))}</b><small>${esc([kindLabel(c.kind), lv].filter(Boolean).join(' · '))}</small>`
      + (!c.live && n > 1 ? `<small>${esc(t('{n} here', { n }))}</small>` : '')
      + (c.seen ? `<small>${esc(t('Out of view now'))}</small>` : '')
      + (!drops.length ? '' : pin ? `<div class="dl">${drops.map(([icon, name, r, lv, ch]) => { const sub = [Number.isFinite(lv) ? t('Item level {n}', { n: lv }) : '', Number.isFinite(ch) ? chanceText(ch) : ''].filter(Boolean).join(' · '); return `<div class="${rc(r)}"><img src="${A}items/${esc(icon)}.webp" alt=""><span>${esc(name)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></div>`; }).join('')}</div>`
        : `<div class="drops">${drops.map(([icon, name, r]) => `<img class="${rc(r)}" src="${A}items/${esc(icon)}.webp" alt="${esc(name)}">`).join('')}</div>`)
      + (others.length ? `<small>${esc(t('Also here: {names}', { names: others.slice(0, 3).join(', ') + (others.length > 3 ? '…' : '') }))}</small>` : '') + '</div>';
  }
  if (pin) html += `<button class="x" data-unpin="1" aria-label="${esc(t('Close'))}" data-tip="${esc(t('Close'))}">${ICONS.close}</button>`;
  return html;
}
function card(mk, cx, cy, pin = false) {
  const el = $('card');
  if (pinned && !pin) return;
  const c = mk ? markOf.get(mk) : null;
  if (!c || hudMode) { if (pin) unpin(); else el.hidden = true; return; }
  cardAt = [cx, cy];
  cardEl = mk;
  if (!pin && !el.hidden && cardOf === c) { if (!cardRaf) cardRaf = requestAnimationFrame(placeCard); return; }
  const html = cardHtml(c, pin);
  if (!html) { if (pin) unpin(); else el.hidden = true; return; }
  el.innerHTML = html;
  cardSays = html;
  el.classList.toggle('pin', pin);
  el.hidden = false;
  pinned = pin;
  cardOf = c;
  cardSize = [el.offsetWidth, el.offsetHeight];
  cancelAnimationFrame(cardRaf);
  placeCard();
  if (pin) reportRegions();
}
function refreshPinned() {
  const el = $('card');
  if (!pinned || el.hidden || cardOf?.kind !== 'pets') return;
  const html = cardHtml(cardOf, true);
  if (!html) { unpin(); return; }
  const top = el.scrollTop;
  el.innerHTML = html;
  el.scrollTop = top;
  cardSize = [el.offsetWidth, el.offsetHeight];
  placeCard();
  reportRegions();
}

let drawTimer = 0;
const drawSoon = () => { clearTimeout(drawTimer); drawTimer = setTimeout(redraw, 60); };
function zoomAt(f, cx, cy) {
  const b = bounds(zone);
  const c = cur();
  const mx = c.x + (cx / box.w) * c.w, my = c.y + (cy / box.h) * c.h;
  const most = focus ? Math.max(b.w, b.h * (c.w / c.h)) : Math.min(b.w, b.h * (c.w / c.h));
  const w = Math.min(Math.max(c.w * f, MIN_W), most), h = w * (c.h / c.w);
  const keep = following() && meShown;
  view = keep ? { x: meShown[0] - w / 2, y: meShown[1] - h / 2, w, h } : { x: mx - (cx / box.w) * w, y: my - (cy / box.h) * h, w, h };
  keepOnZone();
  off = { x: 0, y: 0 };
  setViewBox();
  show();
  drawSoon();
}
function notches(e) {
  const d = e.deltaMode === 1 ? e.deltaY * (100 / 3) : e.deltaMode === 2 ? e.deltaY * 300 : e.deltaY;
  return Math.abs(d) >= 30 ? Math.sign(d) : d / 100;
}
const foundOf = (f) => allOf(zone, f.kind).filter((p) => f.name == null || (f.kind === 'pets' ? petInfo.get(p.pet)?.name : p.n) === f.name);
async function goTo(kind, name) {
  focus = { kind, name };
  const list = foundOf(focus);
  if (list.length) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of list) { const [u, v] = toMap(p.x, p.y); x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
    const zb = bounds(zone), w = Math.max(x1 - x0, y1 - y0, Math.max(zb.w, zb.h) / 6) * 1.3;
    fit({ x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - w / 2, w, h: w }, true);
  }
  panel = false;
  render();
}
function wire() {
  $('bFollow').innerHTML = ICONS.follow;
  $('bShow').insertAdjacentHTML('afterbegin', ICONS.show);
  $('bCt').innerHTML = ICONS.ct;
  $('bSet').innerHTML = DM.ICONS.gear;
  $('bSet').setAttribute('aria-label', t('Settings'));
  $('bClose').innerHTML = ICONS.close;
  $('panelX').innerHTML = ICONS.close;
  $('panelX').dataset.tip = t('Close');
  $('panelX').setAttribute('aria-label', t('Close'));
  $('findIc').innerHTML = ICONS.find;
  $('fchipX').innerHTML = ICONS.close;
  $('followChip').innerHTML = `${ICONS.follow}<b>${esc(t('Follow me'))}</b>`;
  $('me').innerHTML = `<img src="${A}map/player-arrow.webp" alt="" draggable="false">`;
  $('find').placeholder = t('Find on this map');
  $('panelTitle').textContent = t('Show on this map');
  $('clear').textContent = t('Clear');
  $('fchipX').dataset.tip = t('Stop showing it');
  if (EMBED) return;
  $('bFollow').onclick = async () => { if (following()) { await set({ follow: false }); show(); renderHead(); reportRegions(); } else resumeFollow(); };
  $('followChip').onclick = () => resumeFollow();
  $('bShow').onclick = () => { panel = !panel; $('zones').hidden = true; renderHead(); renderPanel(); reportRegions(); };
  $('bCt').onclick = async () => { await set({ clickThrough: !M().clickThrough }); applyLook(); renderHead(); reportRegions(); };
  $('bSet').onclick = () => api.invoke('open-settings', 'map');
  $('bClose').onclick = () => api.invoke('map-close');
  $('zone').onclick = () => { const z = $('zones'); z.hidden = !z.hidden; panel = false; renderPanel(); renderZones(); renderHead(); reportRegions(); };
  $('zones').onclick = (e) => {
    const b = e.target.closest('[data-zone]');
    if (!b) return;
    if (Number(b.dataset.zone) !== zone) nameQ.clear();
    zone = Number(b.dataset.zone);
    picked = !(W && W.map === zone);
    focus = null;
    $('zones').hidden = true;
    viewZone = null;
    regsFor = null;
    if (W) meSample(W.me);
    render();
  };
  $('panel').addEventListener('change', async (e) => {
    const k = e.target.dataset.kind, pg = e.target.dataset.pkind, g = e.target.dataset.group, pk = e.target.dataset.pick;
    if (k) { const on = shown(); if (e.target.checked) on.add(k); else on.delete(k); await set({ show: [...on], pick: unpick([k]) }); }
    else if (pg) await genusTick(zone, pg, e.target.checked);
    else if (g === 'pets') { if (e.target.checked) openGroups.add(g); await savePets(zone, { P: e.target.checked, K: [], X: null }); }
    else if (g) {
      const kinds = zoneGroups(have()).find((x) => x.id === g)?.kinds.map((x) => x.id) || [];
      const on = shown();
      for (const x of kinds) if (e.target.checked) on.add(x); else on.delete(x);
      if (e.target.checked) openGroups.add(g);
      await set({ show: [...on], pick: unpick(kinds) });
    } else if (pk === 'pets') await petTick(zone, Number(e.target.dataset.key), e.target.checked);
    else if (pk) await pickOne(pk, e.target.dataset.key, e.target.checked);
    render();
  });
  $('panel').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.kopen) { e.preventDefault(); const k = b.dataset.kopen; if (openKinds.has(k)) openKinds.delete(k); else openKinds.add(k); renderPanel(); reportRegions(); return; }
    if (b.dataset.nsel) { await nameSel(b.dataset.nsel, b.dataset.on === '1'); render(); return; }
    if (b.id === 'clear') { await set({ show: [], pets: { kinds: [] }, pick: Object.fromEntries(Object.keys(M().pick || {}).map((x) => [x, []])) }); render(); }
    else if (b.id === 'panelX') { panel = false; renderHead(); renderPanel(); reportRegions(); }
    else if (b.dataset.open) { if (openGroups.has(b.dataset.open)) openGroups.delete(b.dataset.open); else openGroups.add(b.dataset.open); renderPanel(); reportRegions(); }
    else if (b.dataset.petshow) { await set({ pets: PETS.flagsOf(b.dataset.petshow) }); render(); }
    else if (b.dataset.hit) {
      const hit = JSON.parse($('found').dataset.hits || '[]')[Number(b.dataset.hit)];
      if (hit) { $('find').value = ''; await goTo(hit[0], hit[1]); }
    }
  });
  $('find').addEventListener('pointerdown', () => { takeKeys(true).then(() => $('find').focus()); });
  $('find').addEventListener('blur', () => takeKeys(false));
  $('groups').addEventListener('pointerdown', (e) => { const q = e.target.closest?.('[data-nq]'); if (q) takeKeys(true).then(() => q.focus()); });
  $('groups').addEventListener('focusout', (e) => { if (e.target.dataset?.nq && !keepTyping) takeKeys(false); });
  $('groups').addEventListener('input', (e) => {
    const k = e.target.dataset?.nq;
    if (!k) return;
    nameQ.set(k, e.target.value);
    const box = $('groups').querySelector(`[data-nl="${CSS.escape(k)}"]`);
    if (box) box.innerHTML = nameRows(k, namesOf(k, have()), shown());
    reportRegions();
  });
  $('groups').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.dataset?.nq) { e.target.value = ''; e.target.dispatchEvent(new Event('input', { bubbles: true })); e.preventDefault(); } });
  window.addEventListener('blur', () => takeKeys(false));
  const typing = (on) => { document.documentElement.dataset.typing = on ? '1' : ''; };
  $('panel').addEventListener('focusin', (e) => typing(e.target.matches?.('input[type="search"]')));
  $('panel').addEventListener('focusout', () => typing(false));
  $('card').addEventListener('click', (e) => { if (e.target.closest('[data-unpin]')) unpin(); });
  let findTimer = 0;
  $('find').addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(renderFound, 120); });
  $('find').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if ($('find').value) { $('find').value = ''; renderFound(); } else { panel = false; renderHead(); renderPanel(); reportRegions(); } e.preventDefault(); }
    if (e.key === 'Enter') { const first = $('found').querySelector('[data-hit]'); if (first) first.click(); }
  });
  $('fchipX').onclick = () => { focus = null; render(); if (following()) centreOnYou(); };
  $('hint').addEventListener('click', (e) => { if (e.target.closest('[data-act="open"]')) { panel = true; renderHead(); renderPanel(); reportRegions(); } });
  const v = $('view');
  let wheelBy = 0, wheelAt = [0, 0], wheelRaf = 0;
  v.addEventListener('wheel', (e) => { if (hudMode || !view || e.target.closest('.card')) return; e.preventDefault(); const r = v.getBoundingClientRect(); wheelBy += notches(e); wheelAt = [e.clientX - r.left, e.clientY - r.top]; if (!wheelRaf) wheelRaf = requestAnimationFrame(() => { wheelRaf = 0; const n = Math.max(-4, Math.min(4, wheelBy)); wheelBy = 0; if (n && view) zoomAt(1.25 ** n, wheelAt[0], wheelAt[1]); }); }, { passive: false });
  let drag = null;
  v.addEventListener('pointerdown', (e) => {
    if (!hudMode && !$('zones').hidden) { $('zones').hidden = true; renderHead(); reportRegions(); }
    if (hudMode || e.button !== 0 || e.target.closest('.zoom, .hint button, .fchip, .card') || !view) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, at: shownNow(), moved: false, mk: e.target.closest('.mk') };
    try { v.setPointerCapture(e.pointerId); } catch {  }
  });
  const endDrag = () => {
    if (!drag) return;
    if (drag.moved) { setViewBox(); show(); drawSoon(); }
    drag = null;
    v.classList.remove('drag');
  };
  v.addEventListener('lostpointercapture', (e) => { if (drag && e.pointerId === drag.id) endDrag(); });
  v.addEventListener('pointermove', (e) => {
    if (drag && e.pointerId === drag.id && !(e.buttons & 1)) endDrag();
    if (drag) {
      if (e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 3) { drag.moved = true; v.classList.add('drag'); unpin(); if (following()) { paused = true; renderHead(); reportRegions(); } }
      if (drag.moved) { const k = px(); moveTo(drag.at.x - dx / k, drag.at.y - dy / k); }
      return;
    }
    card(e.target.closest?.('.mk'), e.clientX, e.clientY);
  });
  const up = (e) => {
    if (drag && e.pointerId !== drag.id) return;
    if (drag?.moved) { setViewBox(); show(); drawSoon(); } else if (drag && e.type === 'pointerup') { if (drag.mk) card(drag.mk, e.clientX, e.clientY, true); else unpin(); }
    drag = null;
    v.classList.remove('drag');
  };
  v.addEventListener('pointerup', up);
  v.addEventListener('pointercancel', up);
  v.addEventListener('pointerleave', () => { if (!pinned) $('card').hidden = true; });
  v.addEventListener('dblclick', (e) => { if (hudMode || e.target.closest('.zoom, .fchip')) return; const r = v.getBoundingClientRect(); zoomAt(1 / 1.8, e.clientX - r.left, e.clientY - r.top); });
  $('zin').onclick = () => zoomAt(1 / 1.5, box.w / 2, box.h / 2);
  $('zout').onclick = () => zoomAt(1.5, box.w / 2, box.h / 2);
  window.addEventListener('resize', () => {
    if (!view) return;
    const c = cur(), k = px();
    layout();
    view = { x: c.x + c.w / 2 - box.w / k / 2, y: c.y + c.h / 2 - box.h / k / 2, w: box.w / k, h: box.h / k };
    keepOnZone();
    off = { x: 0, y: 0 };
    coverView();
    setViewBox();
    drawSoon();
    show();
    if (pinned) { const el = $('card'); el.style.left = `${Math.max(6, Math.min(el.offsetLeft, box.w - el.offsetWidth - 6))}px`; el.style.top = `${Math.max(6, Math.min(el.offsetTop, box.h - el.offsetHeight - 6))}px`; }
    reportRegions();
  });
  const held = new Set();
  const press = (id, down) => {
    if (down) { held.add(id); api.invoke('map-press', true).catch(() => {}); return; }
    if (!held.size) return;
    if (id == null) held.clear(); else held.delete(id);
    if (!held.size) api.invoke('map-press', false).catch(() => {});
  };
  document.addEventListener('pointerdown', (e) => press(e.pointerId, true), true);
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) document.addEventListener(ev, (e) => press(e.pointerId, false), true);
  window.addEventListener('blur', () => press(null, false));
  document.addEventListener('pointermove', (e) => { if (held.has(e.pointerId) && e.buttons === 0) press(e.pointerId, false); }, true);
  const g = $('grip');
  let st = null;
  g.addEventListener('pointerdown', (e) => { try { g.setPointerCapture(e.pointerId); } catch {  } st = { id: e.pointerId, x: e.screenX, y: e.screenY, w: window.outerWidth, h: window.outerHeight }; e.stopPropagation(); });
  let want = null, sizeRaf = 0;
  const send = () => { sizeRaf = 0; if (want) api.invoke('map-size', want).catch(() => {}); want = null; };
  const gripEnd = () => { if (!st) return; st = null; if (sizeRaf) { cancelAnimationFrame(sizeRaf); send(); } };
  g.addEventListener('pointermove', (e) => { if (!st || e.pointerId !== st.id) return; if (!(e.buttons & 1)) { gripEnd(); return; } want = { width: st.w + (e.screenX - st.x), height: st.h + (e.screenY - st.y) }; if (!sizeRaf) sizeRaf = requestAnimationFrame(send); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) g.addEventListener(ev, (e) => { if (st && e.pointerId === st.id) gripEnd(); });
}

let lastRegions = '';
function reportRegions() {
  if (EMBED) return;
  const regions = [];
  const put = (r) => { if (r.width && r.height) regions.push({ x: Math.max(0, r.x - 1), y: Math.max(0, r.y - 1), width: r.width + 2, height: r.height + 2 }); };
  const add = (el) => put(el.getBoundingClientRect());
  const laid = (el) => { const o = el.offsetParent, p = o?.getBoundingClientRect() || { x: 0, y: 0 }; put({ x: p.x + (o?.clientLeft || 0) + el.offsetLeft, y: p.y + (o?.clientTop || 0) + el.offsetTop, width: el.offsetWidth, height: el.offsetHeight }); };
  for (const el of document.querySelectorAll('#btns .ib, #zone')) add(el);
  for (const id of ['panel', 'zones', 'fchip', 'followChip']) if (!$(id).hidden) (id === 'panel' || id === 'zones' ? laid : add)($(id));
  if (pinned && !$('card').hidden) add($('card'));
  const key = JSON.stringify(regions);
  if (key === lastRegions) return;
  lastRegions = key;
  api.invoke('map-regions', regions).catch(() => { lastRegions = ''; });
}
function applyLook() {
  applyTheme(S, { alpha: String(Math.max(0.3, Math.min(1, Number(M().opacity) || 0.92))), fs: `${(S.fontSize || 13) * (S.scale || 1) * ks()}px` });
  document.documentElement.dataset.ct = M().clickThrough ? '1' : '0';
  document.documentElement.dataset.frame = M().frame === false ? '0' : '1';
}

let asks = 0;
async function where() {
  if (EMBED || document.hidden) return;
  const live = asks++ % Math.max(1, Math.round(rate() / 3)) === 0;
  const w = await api.invoke('map-where', { live }).catch(() => null);
  if (!w || typeof w !== 'object') return;
  const was = W?.map;
  const moved = w.map !== was;
  W = { map: w.map, me: w.me || null, live: Array.isArray(w.live) ? w.live : moved ? [] : W?.live || [], things: Array.isArray(w.things) ? w.things : moved ? [] : W?.things || [] };
  if (moved && !live) asks = 0;
  keepZone();
  if (W.map !== was) {
    if (D?.zones?.[W.map]) { picked = false; if (zone !== W.map) { freeze(); focus = null; paused = false; meTo = meShown = meVel = meSaid = meHeldAt = null; meCarried = false; } }
    pickZone();
    meSample(W.me);
    render();
    return;
  }
  meSample(W.me);
  if (live) { drawLive(); renderHead(); }
}
function keepZone() {
  if (EMBED || !W || !D?.zones?.[W.map] || Number(M().zone) === W.map) return;
  set({ zone: W.map }).catch?.(() => {});
}
let whereIdle = false;
function whereLoop() {
  if (document.hidden && !EMBED) { whereIdle = true; return; }
  const t0 = performance.now();
  where().finally(() => setTimeout(whereLoop, Math.max(posMs() / 4, posMs() - (performance.now() - t0))));
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && whereIdle) { whereIdle = false; whereLoop(); } });
async function trackerBosses() {
  const list = await api.invoke('map-tracked').catch(() => null);
  const next = Array.isArray(list) ? list : [];
  if (JSON.stringify(next) === JSON.stringify(evTracked)) return false;
  evTracked = next;
  evGen++;
  return true;
}

async function init() {
  await window.DMI18n?.ready;
  window.DMI18n?.apply();
  adopt(await api.invoke('get-settings'));
  applyLook();
  wire();
  layout();
  D = await api.invoke('map-data').catch(() => null);
  if (!D) return;
  index();
  await trackerBosses();
  await where();
  render();
  const later = { render: false, centre: false, pets: false };
  api.on('settings', async (s) => {
    const was = M().follow !== false; const ev = evGen;
    S = s;
    applyLook();
    await trackerBosses();
    if (!adopt(s) && ev === evGen) return;
    const rot = quarterTurn(Number(S.ring?.rot) || 0), flip = S.ring?.flip === true;
    if (rot !== (D.rot || 0) || flip !== (D.flip === true)) turnTo(rot, flip);
    const back = M().follow !== false && !was;
    if (back) { focus = null; paused = false; backToYourZone(); }
    if (document.hidden) { later.render = true; later.centre ||= back; return; }
    render();
    if (back) centreOnYou();
  });
  let petsKey = JSON.stringify(D.state?.pets || []);
  api.on('pets-state', (st) => {
    D.state = st;
    const key = JSON.stringify(st?.pets || []);
    if (key === petsKey) return;
    petsKey = key;
    petsGen++;
    if (panel) renderPanel();
    refreshPinned();
    if (!(shown().has('pets') || focus?.kind === 'pets')) return;
    if (document.hidden) { later.pets = true; return; }
    redraw();
    renderHint();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (later.render) { later.render = later.pets = false; render(); if (later.centre) centreOnYou(); later.centre = false; }
    if (later.pets) { later.pets = false; redraw(); renderHint(); }
  });
  const hud = (m) => { hudMode = !!m?.on; document.documentElement.dataset.hud = hudMode ? '1' : ''; };
  api.on('hud-mode', (m) => { hud(m); unpin(); $('card').hidden = true; });
  api.on('map-over', (over) => {
    document.documentElement.dataset.over = over ? '1' : '0';
    if (!over) { window.DMTip?.hide(); if (!pinned) $('card').hidden = true; }
  });
  api.invoke('hud-state').then(hud).catch(() => {});
  let nudged = false;
  api.on('map-nudge', () => {
    if (nudged || EMBED || document.hidden) return;
    nudged = true;
    where().finally(() => { nudged = false; });
  });
  whereLoop();
}
init();
