'use strict';
const { classInfo, fmtNum, fmtPct, fmtTime, esc, applyTheme, t } = DM;
const api = window.meter;
const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
let encId = Number(q.get('enc')) || null;
let key = Number(q.get('key')) || null;
let S = null;
let F = { ncProfile: false };
let D = null;
let tabName = 'skills';
let skillSort = { k: 'dmg', asc: false };
let chartKind = 'dps';
let deathPick = 0;
let phase = 0;
let loadSeq = 0;
let refreshNeeded = true;

const nf = () => S?.numberFormat || 'short';

const ICON_CDN = 'https://assets.playnccdn.com/static-aion2-gamedata/resources/';
const SWORD = '<svg viewBox="0 0 24 24"><path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/></svg>';
const FLASK = '<svg viewBox="0 0 24 24"><path d="M9 3h6M10 3v6L4.8 17.6A2.3 2.3 0 0 0 6.8 21h10.4a2.3 2.3 0 0 0 2-3.4L14 9V3M7.2 15h9.6"/></svg>';
const badIcons = new Set();
function skillIcon(icon, name) {
  if (icon === 'basic') return `<span class="ic glyph" title="Basic attack">${SWORD}</span>`;
  if (icon === 'item') return `<span class="ic glyph item" title="Consumable">${FLASK}</span>`;
  const letter = esc((String(name || '?').trim()[0] || '?').toUpperCase());
  if (!icon || !/^[A-Za-z0-9_]+$/.test(icon) || badIcons.has(icon)) return `<span class="ic glyph">${letter}</span>`;
  return `<img class="ic" src="${ICON_CDN}${icon}.png" alt="" loading="lazy" data-l="${letter}" data-i="${icon}">`;
}
document.addEventListener('error', (e) => {
  const t = e.target;
  if (t && t.tagName === 'IMG' && t.closest?.('.pf, .tip') && !t.classList.contains('ic')) {
    if (!t.dataset.l) { t.remove(); return; }
    const sp = document.createElement('span');
    sp.className = 'pf-gl';
    sp.textContent = t.dataset.l;
    t.replaceWith(sp);
    return;
  }
  if (t && t.tagName === 'IMG' && t.classList.contains('ic')) {
    if (t.dataset.i) badIcons.add(t.dataset.i);
    const sp = document.createElement('span');
    sp.className = 'ic glyph';
    sp.textContent = t.dataset.l || '?';
    t.replaceWith(sp);
  }
}, true);

document.querySelectorAll('#tabs button').forEach((b) => {
  b.onclick = () => {
    tabName = b.dataset.t;
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
    hideTip();
    window.DMReplay?.hide();
    $('body').innerHTML = '';
    delete $('body').dataset.pl;
    delete $('body').dataset.pf;
    $('body').scrollTop = 0;
    document.body.classList.toggle('replaying', tabName === 'replay');
    renderBody();
  };
});
$('player').onchange = () => {
  key = Number($('player').value);
  deathPick = 0;
  D = null;
  clearDetails();
  refreshNeeded = true;
  resetLog(); resetRot();
  load();
};
if ($('phase')) $('phase').onchange = () => {
  phase = Number($('phase').value) || 0;
  deathPick = 0;
  refreshNeeded = true;
  resetLog(); resetRot();
  load();
};
function drawPhases() {
  const sel = $('phase');
  if (!sel) return;
  const list = Array.isArray(D?.phases) && D.phases.length > 1 ? D.phases : null;
  if (!list) { sel.hidden = true; return; }
  const html = [`<option value="0">${esc(t('All phases'))}</option>`, ...list.map((p) => `<option value="${p.n}">${esc(t('Phase {n} ({from} to {to})', { n: p.n, from: fmtTime(p.from), to: fmtTime(p.to) }))}</option>`)].join('');
  if (sel.dataset.html !== html) { sel.innerHTML = html; sel.dataset.html = html; }
  sel.value = String(phase);
  sel.hidden = false;
}
$('copy').onclick = () => {
  if (!D) return;
  const lines = [`${D.name} — ${D.enc.name}${D.phase ? `, ${t('Phase {n}', { n: D.phase })}` : ''} (${fmtTime(D.enc.duration)}): ${fmtNum(D.dps)} DPS, ${fmtNum(D.dmg)} total, crit ${fmtPct(D.crit)}`];
  for (const s of D.skills.slice(0, 12)) lines.push(`  ${s.name}: ${fmtNum(s.dmg)} (${fmtPct(s.share)}), ${s.hits} hits, crit ${fmtPct(s.crit)}, max ${fmtNum(s.max)}`);
  api.invoke('copy', lines.join('\n'));
};

async function load(keep = false) {
  const seq = ++loadSeq;
  const requestedEnc = encId;
  const requestedKey = key;
  const requestedPhase = phase;
  let next;
  try { next = await api.invoke('details', requestedEnc, requestedKey, requestedPhase); } catch {
    if (seq === loadSeq && requestedEnc === encId && requestedKey === key && requestedPhase === phase) refreshNeeded = true;
    return false;
  }
  if (seq !== loadSeq || requestedEnc !== encId || requestedKey !== key || requestedPhase !== phase) return false;
  if (keep && !next && D) { refreshNeeded = false; return false; }
  D = next;
  refreshNeeded = !!(D?.enc?.active || D?.enc?.live);
  if (!D) { clearDetails(); return true; }
  encId = D.enc.id;
  if ((D.phase || 0) !== phase) { phase = D.phase || 0; resetLog(); resetRot(); }
  drawPhases();
  render();
  loadPlayers(seq);
  profWant();
  return true;
}

function clearDetails() {
  window.DMReplay?.hide();
  $('name').textContent = 'No data for this player';
  if ($('srv')) $('srv').textContent = '';
  if ($('winTitle')) $('winTitle').textContent = '';
  for (const id of ['badge', 'meta', 'cards', 'body']) $(id).innerHTML = '';
  if ($('phase')) $('phase').hidden = true;
  delete $('body').dataset.pl;
  hideTip();
  stopGlide();
}

async function loadPlayers(seq = loadSeq) {
  const requestedEnc = encId;
  const requestedKey = key;
  try {
    const snap = await api.invoke('enc-rows', requestedEnc);
    if (seq !== loadSeq || requestedEnc !== encId || requestedKey !== key) return;
    const rows = (snap?.rows || []).slice();
    if (D && !rows.some((r) => r.key === key)) rows.push({ key, name: D.name, dmg: D.dmg, dps: D.dps });
    rows.sort((a, b) => b.dmg - a.dmg);
    const sel = $('player');
    const html = rows.map((r) => `<option value="${esc(String(r.key))}" ${r.key === key ? 'selected' : ''}>${esc(r.name)} — ${fmtNum(r.dps, nf())} DPS</option>`).join('');
    if (sel.dataset.rows !== html) { sel.innerHTML = html; sel.dataset.rows = html; }
    sel.value = String(key);
    sel.hidden = rows.length < 2;
  } catch {  }
}

function card(label, value, sub = '') {
  return `<div class="card"><div class="l">${esc(t(label))}</div><div class="v">${value}</div><div class="s" title="${esc(sub)}">${esc(sub)}</div></div>`;
}

function render() {
  const ci = classInfo(D.cls);
  $('badge').innerHTML = DM.classBadge(S || {}, D.cls);
  $('badge').style.color = ci.color;
  $('badge').style.setProperty('--c', ci.color);
  const sid = D.player?.server || 0;
  const sv = sid ? playerCache.servers.get(sid) || null : null;
  const where = sv ? [sv.name, sv.faction ? t(sv.faction) : ''].filter(Boolean).join(' · ') : '';
  $('name').textContent = D.name;
  const srvEl = $('srv');
  if (srvEl) srvEl.textContent = where;
  document.title = `${D.name} — ${D.enc.name}`;
  const bar = $('winTitle');
  if (bar) bar.textContent = document.title;
  $('meta').innerHTML = `${esc(ci.name)} · ${esc(D.enc.name)}${D.phase ? ` · ${esc(t('Phase {n}', { n: D.phase }))}` : ''} · ${fmtTime(D.enc.duration)}${D.enc.active ? ' · <span class="live">LIVE</span>' : ''}`;
  if (sid && !playerCache.servers.has(sid) && !playerCache.asking) {
    playerCache.asking = true;
    api.invoke('player-info', { server: sid }).then((r) => {
      playerCache.servers.set(sid, r?.server || null);
    }).catch(() => { playerCache.servers.set(sid, null); }).finally(() => { playerCache.asking = false; if (D) render(); });
  }
  const replayTab = $('tabReplay');
  if (replayTab) replayTab.hidden = false;
  $('cards').innerHTML = [
    card('Average DPS', fmtNum(D.dps, nf()), 'damage ÷ fight time'),
    card('Total damage', fmtNum(D.dmg, nf()), hitsText(D)),
    card('Active DPS', fmtNum(D.adps, nf()), `active ${fmtTime(D.active)}`),
    Number.isFinite(D.skillUptime) ? card('Uptime', fmtPct(D.skillUptime, 0), t('using their skills')) : '',
    S?.columns?.rdps === true && D.rd ? rdCard(D.rd) : '',
    card('Crit rate', fmtPct(D.crit, 1), `perfect ${fmtPct(D.perfect)} · double ${fmtPct(D.double)}`),
    card('Back attacks', fmtPct(D.back, 1), `front ${fmtPct(D.front)} · parried ${fmtPct(D.parry)}`),
    card('Biggest hit', fmtNum(D.max, nf()), D.maxSkill || ''),
    card('Healing', fmtNum(D.heal, nf()), `${fmtNum(D.hps, nf())} HPS${D.overPct != null ? ` · ${t('overheal {p}', { p: fmtPct(D.overPct, 0) })}` : ''}`),
    card('Damage taken', fmtNum(D.taken, nf()), D.deaths ? `${Number(D.deaths) || 0} death${D.deaths > 1 ? 's' : ''}` : 'no deaths'),
    S?.showStagger && D.stagger > 0 ? card('Stagger', fmtPct(D.staggerShare, 1), t('{n} of the bar · an estimate', { n: Math.round(D.stagger).toLocaleString() })) : '',
  ].join('');
  renderBody();
}

function rdCard(rd) {
  const line = (x) => `${x.name} · ${x.skill}: ${fmtNum(x.dmg, nf())}`;
  const tip = [
    rd.from.length ? `${t('From their buffs')}\n${rd.from.map(line).join('\n')}` : '',
    rd.to.length ? `${t('To others, from yours')}\n${rd.to.map(line).join('\n')}` : '',
    t('An estimate: buffs and debuffs that add damage'),
  ].filter(Boolean).join('\n\n');
  const sub = t('got {a} · gave {b}', { a: fmtNum(rd.got, nf()), b: fmtNum(rd.gave, nf()) });
  return `<div class="card" title="${esc(tip)}"><div class="l">rDPS</div><div class="v">${fmtNum(rd.rdps, nf())}</div><div class="s">${esc(sub)}</div></div>`;
}

function hitsText(d) {
  const all = Number(d.hits) || 0;
  const direct = Number.isFinite(d.dhits) ? d.dhits : all;
  const ticks = Math.max(0, all - direct);
  return ticks ? t('{n} hits · {m} DoT ticks', { n: direct.toLocaleString(), m: ticks.toLocaleString() }) : t(direct === 1 ? '1 hit' : '{n} hits', { n: direct.toLocaleString() });
}

function table(cols, rows, sortState, onSort) {
  const head = cols.map((c) => `<th data-k="${c.k}" tabindex="0" class="${sortState && sortState.k === c.k ? 'on' : ''}${c.left ? ' l' : ''}">${esc(t(c.l))}</th>`).join('');
  const body = rows.map((r) => `<tr>${cols.map((c) => `<td${c.left ? ' class="l"' : ''}>${c.f(r)}</td>`).join('')}</tr>`).join('');
  setTimeout(() => {
    document.querySelectorAll('table.t th').forEach((th) => {
      const go = (key) => { if (!onSort) return; const k = th.dataset.k; onSort(k); if (key) setTimeout(() => document.querySelector(`table.t th[data-k="${k}"]`)?.focus()); };
      th.onclick = () => go(false);
      th.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(true); } };
    });
  });
  return `<table class="t"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function focusKey() {
  const a = document.activeElement;
  const b = $('body');
  if (!a || !b || !b.contains(a)) return null;
  if (a.matches('th[data-k]')) { const tables = [...b.querySelectorAll('table')]; return { sel: `th[data-k="${CSS.escape(a.dataset.k)}"]`, table: tables.indexOf(a.closest('table')) }; }
  if (a.matches('#rot .cast[data-f], #rot .bicon[data-f]')) return { sel: `#rot ${a.classList.contains('bicon') ? '.bicon' : '.cast'}[data-f="${CSS.escape(a.dataset.f)}"]` };
  return null;
}
function refocus(k) {
  if (!k) return;
  const b = $('body');
  const scope = k.table >= 0 ? b?.querySelectorAll('table')[k.table] : b;
  const el = scope?.querySelector(k.sel);
  if (el && el !== document.activeElement) { rot.refocusing = true; try { el.focus({ preventScroll: true }); } finally { rot.refocusing = false; } }
}

function renderBody() {
  const fk = focusKey();
  drawBody();
  refocus(fk);
}

function drawBody() {
  const b = $('body');
  if (!D) { b.innerHTML = ''; return; }
  if (tabName === 'skills') {
    const rows = D.skills.slice();
    const k = skillSort.k;
    rows.sort((x, y) => (k === 'name' ? x.name.localeCompare(y.name) : (y[k] ?? 0) - (x[k] ?? 0)) * (skillSort.asc ? -1 : 1));
    if (!rows.length) { b.innerHTML = '<div class="empty">No damage recorded for this player in this fight.</div>'; return; }
    b.innerHTML = table([
      { k: 'name', l: 'Skill', f: (s) => `<span class="sk">${skillIcon(s.icon, s.name)}<b>${esc(s.name)}</b>${s.specs?.length ? `<span class="chip" title="Specializations">${esc(s.specs.join('·'))}</span>` : ''}</span>` },
      { k: 'dmg', l: 'Damage', f: (s) => `${fmtNum(s.dmg, nf())}<span class="sharebar"><i style="width:${(s.share * 100).toFixed(1)}%"></i></span>` },
      { k: 'share', l: '%', f: (s) => fmtPct(s.share, 1) },
      { k: 'dps', l: 'DPS', f: (s) => fmtNum(s.dps, nf()) },
      { k: 'hits', l: 'Hits', f: (s) => (Number(s.hits) || 0) + (s.sub ? ` <span class="muted" title="extra multi-hits">+${Number(s.sub) || 0}</span>` : '') },
      { k: 'avg', l: 'Avg', f: (s) => fmtNum(s.avg, nf()) },
      { k: 'max', l: 'Max', f: (s) => fmtNum(s.max, nf()) },
      { k: 'crit', l: 'Crit', f: (s) => fmtPct(s.crit) },
      { k: 'back', l: 'Back', f: (s) => fmtPct(s.back) },
      { k: 'perfect', l: 'Perfect', f: (s) => fmtPct(s.perfect) },
      { k: 'double', l: 'Double', f: (s) => fmtPct(s.double) },
    ], rows, skillSort, (kk) => { skillSort = { k: kk, asc: skillSort.k === kk ? !skillSort.asc : false }; renderBody(); });
  } else if (tabName === 'targets') {
    b.innerHTML = D.targets.length ? table([
      { k: 'name', l: 'Target', f: (t) => `${esc(t.name)}${t.boss ? ' <span class="chip">boss</span>' : ''}` },
      { k: 'dmg', l: 'Damage', f: (t) => `${fmtNum(t.dmg, nf())}<span class="sharebar"><i style="width:${(t.share * 100).toFixed(1)}%"></i></span>` },
      { k: 'share', l: '%', f: (t) => fmtPct(t.share, 1) },
    ], D.targets) : '<div class="empty">No targets.</div>';
  } else if (tabName === 'healing') {
    b.innerHTML = D.heals.length ? table([
      { k: 'name', l: 'Skill', f: (h) => `<span class="sk">${skillIcon(h.icon, h.name)}<b>${esc(h.name)}</b></span>` },
      { k: 'amount', l: 'Healing', f: (h) => `${fmtNum(h.amount, nf())}<span class="sharebar"><i style="width:${(h.share * 100).toFixed(1)}%"></i></span>` },
      { k: 'share', l: '%', f: (h) => fmtPct(h.share, 1) },
      { k: 'hps', l: 'HPS', f: (h) => fmtNum(h.hps, nf()) },
      { k: 'ticks', l: 'Casts/ticks', f: (h) => Number(h.ticks) || '–' },
      { k: 'avg', l: 'Avg', f: (h) => (h.ticks ? fmtNum(h.avg, nf()) : '–') },
      { k: 'max', l: 'Max', f: (h) => (h.max ? fmtNum(h.max, nf()) : '–') },
      { k: 'over', l: 'Overheal', f: (h) => (h.overPct == null ? '–' : fmtPct(h.overPct, 0)) },
    ], D.heals) + `<div class="note">${esc(t('Healing is what each heal restored, overheal included. Overheal: the part of the direct heals that went past full HP, for players whose HP the meter knew. Heals over time count each tick and aren’t part of overheal.'))}</div>` : '<div class="empty">No healing done in this fight.</div>';
  } else if (tabName === 'taken') {
    const rows = new Map();
    for (const r of D.takenBy) {
      const source = r.source === '???' ? t('Unknown') : r.source;
      const k = `${source}\u0000${r.skill}`;
      const o = rows.get(k);
      if (o) { o.dmg += Number(r.dmg) || 0; o.hits += Number(r.hits) || 0; o.max = Math.max(o.max, Number(r.max) || 0); } else rows.set(k, { ...r, source, dmg: Number(r.dmg) || 0, hits: Number(r.hits) || 0, max: Number(r.max) || 0 });
    }
    b.innerHTML = D.takenBy.length ? table([
      { k: 'source', l: 'From', f: (t) => esc(t.source) },
      { k: 'skill', l: 'Skill', left: true, f: (t) => esc(t.skill) },
      { k: 'dmg', l: 'Damage', f: (t) => fmtNum(t.dmg, nf()) },
      { k: 'hits', l: 'Hits', f: (t) => Number(t.hits) || 0 },
      { k: 'max', l: 'Max', f: (t) => fmtNum(t.max, nf()) },
    ], [...rows.values()].sort((a, b) => b.dmg - a.dmg)) : '<div class="empty">No damage taken in this fight.</div>';
  } else if (tabName === 'deaths') {
    renderDeaths(b);
  } else if (tabName === 'log') {
    renderLog(b);
  } else if (tabName === 'rotation') {
    renderRotation(b);
  } else if (tabName === 'timeline') {
    renderChart(b);
  } else if (tabName === 'replay') {
    if (D.enc.replay) {
      document.body.classList.add('replaying');
      window.DMReplay?.show(b, { encId: D.enc.id, key, api, S });
    } else {
      window.DMReplay?.hide();
      document.body.classList.remove('replaying');
      if (!b.querySelector('.replay-none')) b.innerHTML = `<div class="empty replay-none">${esc(t('The combat replay is only for boss fights inside a dungeon: Expeditions, Ascension and Nightmare. This fight has none.'))}</div>`;
    }
  } else if (tabName === 'player') {
    renderPlayer(b);
  } else if (tabName === 'profile') {
    renderProfile(b);
  }
}

const playerCache = { servers: new Map(), asking: false };
function renderPlayer(host) {
  const P = D?.player;
  if (!P) { host.innerHTML = `<div class="empty">${esc(t('No player information for this row.'))}</div>`; return; }
  const html = gameGearHtml(P);
  if (host.dataset.pl !== html || !host.firstChild) { host.innerHTML = html; host.dataset.pl = html; }
}

const GAME_SLOTS = ['Weapon', 'Helmet', 'Shoulders', 'Chest', 'Pants', 'Gloves', 'Boots', 'Cape', 'Necklace', 'Earring', 'Earring'];
const ITEM_KINDS = { 1150: 'Guard', 2101: 'Chest', 2102: 'Pants', 2103: 'Helmet', 2104: 'Shoulders', 2105: 'Gloves', 2106: 'Boots', 2107: 'Cape', 2151: 'Belt', 2152: 'Belt', 3101: 'Necklace', 3102: 'Earring', 3103: 'Ring', 3104: 'Bracelet', 3109: 'Rune', 3110: 'Amulet' };
const SLOT_ORDER = ['Weapon', 'Guard', 'Helmet', 'Shoulders', 'Chest', 'Pants', 'Gloves', 'Boots', 'Cape', 'Belt', 'Necklace', 'Earring', 'Ring', 'Bracelet', 'Amulet', 'Rune', 'Arcana'];
const ITEM_GRADES = { 0: 'Special', 3: 'Unique', 4: 'Legend', 5: 'Rare', 6: 'Common' };
function gameItem(slot, id) {
  const head = Math.floor(id / 100000);
  const kind = ITEM_KINDS[head] || (head >= 1100 && head < 1150 ? 'Weapon' : head >= 8100 && head < 8200 ? 'Arcana' : GAME_SLOTS[slot - 1] || 'Other');
  const grade = ITEM_GRADES[Math.floor(id / 10000) % 10] || '';
  return { kind, grade };
}
function gameGearHtml(P) {
  const parts = [];
  const nums = [];
  if (P.cp > 0) nums.push([t('Gear Score'), P.cp.toLocaleString()]);
  if (P.ep > 0) nums.push([t('Combat Power'), P.ep.toLocaleString()]);
  if (nums.length) parts.push(`<div class="pl-grid pl-nums">${nums.map(([l, v]) => `<div><span>${esc(l)}</span><b>${esc(v)}</b></div>`).join('')}</div>`);
  const fight = (P.gear || []).filter((g) => Array.isArray(g) && g[1] > 0);
  if (!fight.length) {
    parts.push(`<div class="note">${esc(t('No gear seen for them yet: the game sends it when a player comes into view (or you change zone).'))}</div>`);
    return parts.join('');
  }
  const rows = fight.map((g) => ({ ...gameItem(g[0], g[1]), slot: g[0], ench: g[2] || 0 }));
  const order = (k) => { const i = SLOT_ORDER.indexOf(k); return i < 0 ? SLOT_ORDER.length : i; };
  rows.sort((a, b) => order(a.kind) - order(b.kind) || a.slot - b.slot);
  const count = {};
  for (const r of rows) count[r.kind] = (count[r.kind] || 0) + 1;
  const seen = {};
  const body = rows.map((r) => {
    seen[r.kind] = (seen[r.kind] || 0) + 1;
    const label = count[r.kind] > 1 ? `${t(r.kind)} ${seen[r.kind]}` : t(r.kind);
    return `<tr><td class="l"><span class="it g-${esc(r.grade)}"${r.grade ? ` title="${esc(t(r.grade))}"` : ''}>${esc(label)}</span>${r.grade ? ` <span class="gr">${esc(t(r.grade))}</span>` : ''}</td><td>${r.ench ? `+${Number(r.ench) || 0}` : '–'}</td></tr>`;
  }).join('');
  parts.push(`<div class="pl-sec">${esc(t('Gear'))} · ${esc(t(P.live ? 'Worn now (from the game)' : 'Worn in this fight (from the game)'))}</div><table class="t gear"><thead><tr><th class="l">${esc(t('Slot'))}</th><th>${esc(t('Enchant'))}</th></tr></thead><tbody>${body}</tbody></table>`);
  parts.push(`<div class="note">${esc(t('What the game sends when a player comes into view: each piece, its grade and its enchant level. The off-hand, rings and bracelets aren’t in it.'))}</div>`);
  return parts.join('');
}

const PROF = new Map();
const profKeyOf = () => (D?.player ? `${D.player.name}/${D.player.server || 0}` : '');
function profWant(retry = false) {
  if (!F.ncProfile || !D?.player || !D.enc) return;
  const k = profKeyOf();
  const had = PROF.get(k);
  if (had && !(retry && had.state === 'error')) return;
  const st = { state: 'loading', p: null, who: null, error: null, code: null, items: {}, itemErr: {}, asking: new Set(), itemsAsked: false, boards: {}, boardErr: {} };
  PROF.delete(k);
  PROF.set(k, st);
  if (PROF.size > 30) PROF.delete(PROF.keys().next().value);
  api.invoke('player-profile', { encId: D.enc.id, key, retry }).then((r) => {
    st.who = r?.who || null;
    if (r?.profile && st.who) { st.state = 'ok'; st.p = r.profile; } else Object.assign(st, { state: 'error', error: r?.error || '', code: r?.code || 'error' });
  }).catch((e) => Object.assign(st, { state: 'error', error: e?.message || '', code: 'error' }))
    .finally(() => { if (tabName === 'profile' && profKeyOf() === k) renderBody(); });
}
function profItemsWant(st) {
  if (st.state !== 'ok' || st.itemsAsked || !st.p.gear.some((g) => g.slot > 0 && g.id > 0 && !st.items[g.slot])) return;
  st.itemsAsked = true;
  api.invoke('player-profile-items', { name: st.who.name, server: st.who.server }).then((r) => {
    for (const [s, d] of Object.entries(r?.items || {})) if (d && !st.items[s]) st.items[s] = d;
    if (!r?.error) st.itemsAsked = false;
  }).catch(() => { st.itemsAsked = false; }).finally(() => pfTipRefresh(st));
}
function pfFailed(st, errs, k, key, e) {
  errs[k] = e;
  (st.errAt || (st.errAt = {}))[key] = Date.now();
}
function pfAskItem(st, g, retry = false) {
  if (!st.who || st.items[g.slot] || st.itemErr[g.slot] || st.asking.has(g.slot)) return;
  st.asking.add(g.slot);
  api.invoke('player-profile-item', { name: st.who.name, server: st.who.server, slot: g.slot, id: g.id, enchant: g.enchant, retry }).then((r) => {
    if (r?.item) st.items[g.slot] = r.item;
    else if (r?.code !== 'cancelled') pfFailed(st, st.itemErr, g.slot, `g${g.slot}`, r?.error || t('no answer'));
  }).catch(() => { pfFailed(st, st.itemErr, g.slot, `g${g.slot}`, t('no answer')); }).finally(() => { st.asking.delete(g.slot); pfTipRefresh(st); });
}
function pfAskBoard(st, b, retry = false) {
  const k = `b${b.id}`;
  if (!st.who || st.boards[b.id] || st.boardErr[b.id] || st.asking.has(k)) return;
  st.asking.add(k);
  api.invoke('player-profile-board', { name: st.who.name, server: st.who.server, id: b.id, retry }).then((r) => {
    if (r?.board) st.boards[b.id] = r.board;
    else if (r?.code !== 'cancelled') pfFailed(st, st.boardErr, b.id, k, r?.error || t('no answer'));
  }).catch(() => { pfFailed(st, st.boardErr, b.id, k, t('no answer')); }).finally(() => { st.asking.delete(k); pfTipRefresh(st); });
}
const PF_DV = '../../assets/daevanion/';
const PF_DV_GRADES = new Set(['common', 'rare', 'legend', 'unique']);
const PF_DV_CLASS = [null, 'gladiator', 'templar', 'ranger', 'assassin', 'spiritmaster', 'sorcerer', 'cleric', 'chanter', 'fighter'];
const pfDvTile = (g, on) => `${PF_DV}${PF_DV_GRADES.has(g) ? g : 'common'}${on ? '-open' : ''}.png`;
function pfBoardSvg(d, label) {
  const S = 10;
  const id = Number(d.id);
  const start = (id % 10 >= 1 && id % 10 <= 6 && PF_DV_CLASS[Math.floor(id / 10)]) || null;
  const node = (x) => {
    const say = x.k === 'o' ? t('Start') : `${x.e || x.n}${x.on ? '' : ` · ${t('not opened')}`}`;
    const tip = `<title>${esc(say)}</title>`;
    if (x.k === 'o' && !start) return `<circle class="o" cx="${x.c * S + S / 2}" cy="${x.r * S + S / 2}" r="3">${tip}</circle>`;
    const src = x.k === 'o' ? `${PF_DV}start-${start}.png` : pfDvTile(x.g, x.on);
    return `<image href="${src}" x="${x.c * S + 0.25}" y="${x.r * S + 0.25}" width="${S - 0.5}" height="${S - 0.5}">${tip}</image>`;
  };
  return `<svg class="dvg" viewBox="0 0 ${d.cols * S} ${d.rows * S}" role="img" aria-label="${esc(label)}">${d.nodes.map(node).join('')}</svg>`;
}
const pfEffect = (s) => { const m = /^(.*?)\s*([+-]\s?[\d.,]+%?)$/.exec(String(s)); return m ? [m[1], m[2].replace(/\s/g, '')] : [String(s), '']; };

const PF_GRADES = { common: 'common', rare: 'rare', legend: 'legend', legendary: 'legend', unique: 'unique', epic: 'epic', heroic: 'epic', mythic: 'mythic', special: 'special' };
const pfQ = (g) => `q-${PF_GRADES[String(g || '').toLowerCase()] || 'common'}`;
const PF_SLOTS = { MainHand: 'Weapon', SubHand: 'Off-hand', Helmet: 'Helmet', Shoulder: 'Shoulders', Torso: 'Chest', Pants: 'Pants', Gloves: 'Gloves', Boots: 'Boots', Cape: 'Cape', Belt: 'Belt', Necklace: 'Necklace', Earring: 'Earring', Ring: 'Ring', Bracelet: 'Bracelet', Amulet: 'Amulet', Rune: 'Rune', Arcana: 'Arcana' };
const PF_ORDER = ['Weapon', 'Off-hand', 'Helmet', 'Shoulders', 'Chest', 'Pants', 'Gloves', 'Boots', 'Cape', 'Belt', 'Necklace', 'Earring', 'Ring', 'Bracelet', 'Amulet', 'Rune', 'Arcana'];
function pfSlotWord(n) {
  const base = String(n || '').replace(/\d+$/, '');
  return PF_SLOTS[base] || (/Main$/.test(base) ? 'Weapon' : /Sub$/.test(base) ? 'Off-hand' : '');
}
const pfOrder = (x) => { const i = PF_ORDER.indexOf(pfSlotWord(x.slotName)); return i < 0 ? PF_ORDER.length : i; };
const PF_TITLE_KINDS = { Attack: 'Attack', Defense: 'Defense', Etc: 'Other' };
const pfSkillKind = (c) => (/^(dp|stigma)$/i.test(String(c || '')) ? 'Stigma' : String(c || ''));
const pfLetter = (s) => esc((String(s || '?').trim()[0] || '?').toUpperCase());
const pfImg = (src, name) => (src ? `<img src="${esc(src)}" alt="" loading="lazy" data-l="${pfLetter(name)}">` : `<span class="pf-gl">${pfLetter(name)}</span>`);
const pfNum = (n) => (Number(n) || 0).toLocaleString();

function pfIcon(x, badge = '') {
  return `<span class="pf-ic ${pfQ(x.grade)}">${pfImg(x.icon, x.name)}${badge ? `<i class="en">${esc(badge)}</i>` : ''}</span>`;
}
const PF_DOLL = { armour: [1, 2, 3, 4, 5, 17, 6, 7, 19, 8], acc: [11, 12, 10, 22, 13, 14, 15, 16, 23, 24] };
function pfSlot(x, pk) {
  const label = [x.name || '', x.enchant ? `+${x.enchant}` : '', x.exceed ? t('{n} ★', { n: x.exceed }) : ''].filter(Boolean).join(' ');
  return `<span class="pf-slot" tabindex="0" role="img" data-pk="${esc(pk)}" aria-label="${esc(label)}">${pfIcon(x, x.enchant ? `+${x.enchant}` : '')}${x.exceed ? `<i class="xd${x.exceed >= 6 ? ' hi' : ''}" aria-hidden="true"><b>${esc(x.exceed)}</b></i>` : ''}</span>`;
}
const pfHole = () => '<span class="pf-slot hole" aria-hidden="true"></span>';

function profileHtml(st) {
  const who = D?.player?.name || '';
  if (!st || st.state === 'loading') return `<div class="empty">${esc(t('Looking up {name} on NC’s character pages…', { name: who }))}</div>`;
  if (st.state === 'error') {
    const c = st.code;
    const say = c === 'noname' || c === 'noserver' ? t('No name or server known for this player, so NC’s character pages can’t be asked.')
      : c === 'notfound' ? t('NC’s character pages don’t list {name} on this server (a new character, or not listed yet).', { name: st.who?.name || who })
        : c === 'paused' || c === 'refused' ? t('NC’s site asked the meter to wait. Try again in a few minutes.')
          : c === 'network' ? t('Couldn’t reach NC’s character pages.')
            : t('NC’s character pages: {e}', { e: st.error || t('no answer') });
    const again = !['noname', 'noserver', 'notfound', 'off'].includes(c) ? ` <button class="btn" data-act="pfretry">${esc(t('Try again'))}</button>` : '';
    return `<div class="pf"><div class="empty pf-msg">${esc(say)}${again}</div></div>`;
  }
  const p = st.p;
  const parts = [];
  const line = [p.level ? t('Level {n}', { n: p.level }) : '', p.className, p.legion ? t('Legion: {l}', { l: p.legion }) : ''].filter(Boolean);
  parts.push(`<div class="pf-who"><b>${esc(line.join(' · '))}</b><span class="pf-src">${esc(t('From NC’s character pages at {t}', { t: new Date(p.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }))}</span></div>`);
  const nums = [];
  if (p.cp) nums.push(`<div><span>${esc(t('Combat Power'))}</span><b>${pfNum(p.cp)}</b></div>`);
  if (p.itemLevel) nums.push(`<div><span>${esc(t('Item level'))}</span><b>${pfNum(p.itemLevel)}</b></div>`);
  if (p.title) nums.push(`<div><span>${esc(t('Title'))}</span><b class="${pfQ(p.titleGrade)}">${esc(p.title)}</b></div>`);
  if (nums.length) parts.push(`<div class="pl-grid pl-nums pf-nums">${nums.join('')}</div>`);
  const left = [];
  const gear = p.gear.filter((g) => g.name || g.id);
  const arcana = gear.filter((g) => pfSlotWord(g.slotName) === 'Arcana' || (g.slot >= 41 && g.slot <= 50));
  const byOrder = (a, b) => pfOrder(a) - pfOrder(b) || a.slot - b.slot;
  const worn = new Map(gear.filter((g) => !arcana.includes(g)).map((g) => [g.slot, g]));
  const placed = new Set([...PF_DOLL.armour, ...PF_DOLL.acc]);
  const more = [...worn.values()].filter((g) => !placed.has(g.slot)).sort(byOrder);
  const doll = (title, slots, extra = []) => `<div class="pf-doll" role="group" aria-label="${esc(t(title))}">${slots.map((s) => (worn.has(s) ? pfSlot(worn.get(s), `g:${s}`) : pfHole())).join('')}${extra.map((g) => pfSlot(g, `g:${g.slot}`)).join('')}</div>`;
  if (worn.size) left.push(`<div class="pl-sec">${esc(t('Gear'))}</div><div class="pf-gear">${doll('Weapons and armour', PF_DOLL.armour)}${doll('Accessories', PF_DOLL.acc, more)}</div>`);
  const row = (title, list) => (list.length ? `<div class="pl-sec">${esc(t(title))}</div><div class="pf-row">${list.join('')}</div>` : '');
  left.push(row('Arcana', arcana.slice().sort((a, b) => a.slot - b.slot).map((g) => pfSlot(g, `g:${g.slot}`))));
  left.push(row('Wings and pet', [['wing'], ['wingLook'], ['pet']].filter(([k]) => p[k]).map(([k]) => pfSlot({ ...p[k], enchant: k === 'pet' ? 0 : p[k].level }, `w:${k}`))));
  left.push(row('Appearance', p.skins.map((x, i) => [x, i]).sort((a, b) => pfOrder(a[0]) - pfOrder(b[0])).map(([x, i]) => pfSlot({ ...x, enchant: 0 }, `s:${i}`))));
  if (!gear.length) left.push(`<div class="note">${esc(t('NC’s character pages show no gear for them.'))}</div>`);
  const right = [];
  if (p.stats.length) right.push(`<div class="pl-sec">${esc(t('Stats'))}</div><div class="pl-grid pf-stats">${p.stats.map((s, i) => `<div${s.more.length ? ` tabindex="0" data-pk="st:${i}"` : ''}><span>${esc(s.name)}</span><b>${pfNum(s.value)}</b></div>`).join('')}</div>`);
  if (p.boards.length) {
    right.push(`<div class="pl-sec">${esc(t('Daevanion'))}</div><div class="pf-boards">${p.boards.map((b) => `<div class="pf-bd"${b.id > 0 ? ` tabindex="0" data-pk="b:${b.id}"` : ''}>${b.icon ? `<img src="${esc(b.icon)}" alt="" loading="lazy">` : ''}<span class="tx"><b>${esc(b.name)}</b><span class="sharebar"><i style="width:${Math.max(0, Math.min(100, Number(b.pct) || 0))}%"></i></span></span><small>${esc(t('{a} of {b}', { a: pfNum(b.open), b: pfNum(b.total) }))}</small></div>`).join('')}</div>`);
  }
  if (p.titles.list.length || p.titles.total) {
    const head = p.titles.total ? `${t('Titles')} · ${t('{a} of {b}', { a: pfNum(p.titles.owned), b: pfNum(p.titles.total) })}` : t('Titles');
    right.push(`<div class="pl-sec">${esc(head)}</div><div class="pf-titles">${p.titles.list.map((x) => `<div class="pf-tt"><div class="hd"><b class="${pfQ(x.grade)}">${esc(x.name)}</b>${x.category ? `<span>${esc(t(PF_TITLE_KINDS[x.category] || x.category))}</span>` : ''}</div>${x.stats.length ? `<div class="st">${x.stats.map(esc).join(' · ')}</div>` : ''}</div>`).join('')}</div>`);
  }
  if (p.ranking.length) {
    right.push(`<div class="pl-sec">${esc(t('Rankings'))}</div><table class="t pf-rank"><thead><tr><th class="l">${esc(t('Ranking'))}</th><th>${esc(t('Place'))}</th><th>${esc(t('Tier'))}</th></tr></thead><tbody>${p.ranking.map((x) => `<tr><td class="l">${esc(x.name)}</td><td>${pfNum(x.rank)}</td><td>${esc(x.tier || (x.point ? pfNum(x.point) : '–'))}</td></tr>`).join('')}</tbody></table>`);
  }
  const skills = p.skills.map((s, i) => [s, i]).filter(([s]) => s.acquired !== false);
  if (skills.length) {
    const kinds = ['Active', 'Stigma', 'Passive'];
    const kOf = (s) => { const i = kinds.findIndex((k) => k.toLowerCase() === pfSkillKind(s.category).toLowerCase()); return i < 0 ? kinds.length : i; };
    const rows = [...new Set(skills.map(([s]) => kOf(s)))].sort((a, b) => a - b).map((ki) => {
      const list = skills.filter(([s]) => kOf(s) === ki).sort((a, b) => b[0].level - a[0].level || a[0].name.localeCompare(b[0].name));
      return `<div class="pf-skrow"><span class="lb">${esc(t(kinds[ki] || 'Other'))}</span><div class="pf-sks">${list.map(([s, i]) => `<span class="pf-sk" tabindex="0" role="img" data-pk="k:${i}" aria-label="${esc([s.name, s.level ? t('level {n}', { n: s.level }) : ''].filter(Boolean).join(', '))}">${pfImg(s.icon, s.name)}${s.level ? `<i class="en" aria-hidden="true">${s.level}</i>` : ''}</span>`).join('')}</div></div>`;
    }).join('');
    right.push(`<div class="pl-sec">${esc(t('Skills'))}</div><div class="pf-skills">${rows}</div>`);
  }
  parts.push(`<div class="pf-cols"><div class="pf-col">${left.join('')}</div><div class="pf-col">${right.join('')}</div></div>`);
  return `<div class="pf">${parts.join('')}</div>`;
}

function renderProfile(host) {
  if (!PROF.has(profKeyOf())) profWant();
  const st = PROF.get(profKeyOf());
  const html = profileHtml(st);
  if (host.dataset.pf !== html || !host.firstChild) { host.innerHTML = html; host.dataset.pf = html; }
  const root = host.querySelector('.pf');
  if (root) pfWire(root);
  if (st?.state === 'ok') profItemsWant(st);
}
const PF_GRACE_MS = 150;
const PF_SWITCH_MS = 120;
let pfGrace = 0;
let pfSwitch = 0;
let pfOver = null;
let pfOnCard = false;
let pfShut = null;
const pfKeep = () => { clearTimeout(pfGrace); pfGrace = 0; };
const pfLater = () => { pfKeep(); pfGrace = setTimeout(() => { pfGrace = 0; if (pfTipFor && !pfOnCard) pfTipHide(pfTipFor); }, PF_GRACE_MS); };
function pfWire(root) {
  pfWireCard();
  const pkEl = (e) => { const el = e.target?.closest?.('[data-pk]'); return el && root.contains(el) ? el : null; };
  const inCard = (n) => !!(n && $('tip').contains(n));
  const left = (e, el) => !(e.relatedTarget && el.contains(e.relatedTarget));
  root.onpointerover = (e) => {
    const el = pkEl(e);
    if (!el || el === pfShut) return;
    pfOver = el;
    clearTimeout(pfSwitch);
    if (pfShowing(el)) { pfKeep(); return; }
    if (!pfTipFor || $('tip').hidden) { pfKeep(); pfTipShow(el); return; }
    pfSwitch = setTimeout(() => { pfSwitch = 0; if (pfOver === el && !pfOnCard && el.isConnected) { pfKeep(); pfTipShow(el); } }, PF_SWITCH_MS);
  };
  root.onpointerout = (e) => {
    const el = pkEl(e);
    if (!el || !left(e, el)) return;
    if (el === pfOver) pfOver = null;
    if (el === pfShut) pfShut = null;
    if (!inCard(e.relatedTarget) && el === pfTipFor) pfLater();
  };
  if (!root.pfWired) {
    root.pfWired = true;
    root.addEventListener('focusin', (e) => { const el = pkEl(e); if (!el) return; clearTimeout(pfSwitch); pfSwitch = 0; pfKeep(); if (!pfShowing(el)) pfTipShow(el); });
    root.addEventListener('focusout', (e) => { const el = pkEl(e); if (!el) return; if (el === pfShut) pfShut = null; if (!pfOnCard) pfTipHide(el); });
  }
  root.onkeydown = (e) => {
    const el = pkEl(e);
    const tip = $('tip');
    if (!el || !pfShowing(el) || !tip.classList.contains('pfcard') || tip.scrollHeight <= tip.clientHeight) return;
    const page = Math.max(40, tip.clientHeight - 40);
    const by = { ArrowDown: 40, ArrowUp: -40, PageDown: page, PageUp: -page, End: tip.scrollHeight, Home: -tip.scrollHeight }[e.key];
    if (by == null) return;
    e.preventDefault();
    tip.scrollTop += by;
  };
  const again = root.querySelector('[data-act="pfretry"]');
  if (again) again.onclick = () => { profWant(true); renderBody(); };
}
let pfCardWired = false;
function pfWireCard() {
  if (pfCardWired) return;
  pfCardWired = true;
  const tip = $('tip');
  tip?.addEventListener?.('pointerenter', () => { if (!tip.classList.contains('pfcard')) return; pfOnCard = true; pfKeep(); });
  tip?.addEventListener?.('pointerleave', (e) => {
    pfOnCard = false;
    if (!tip.classList.contains('pfcard') || (pfTipFor && e.relatedTarget && pfTipFor.contains(e.relatedTarget))) return;
    pfLater();
  });
  if (typeof document !== 'undefined') document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || tip?.hidden || !String(tip?.dataset.i || '').startsWith('pf:')) return;
    e.preventDefault();
    pfKeep();
    clearTimeout(pfSwitch);
    pfSwitch = 0;
    pfOnCard = false;
    pfShut = pfTipFor;
    hideTip();
    pfTipFor?.removeAttribute?.('aria-describedby');
    pfTipFor = null;
  });
}
let pfTipFor = null;
const pfShowing = (el) => pfTipFor === el && !$('tip').hidden && $('tip').dataset.i === `pf:${el.dataset.pk}`;
const PF_AGAIN_MS = 5000;
function pfTipShow(el, anew = true) {
  const st = PROF.get(profKeyOf());
  if (st?.state !== 'ok') return;
  const pk = el.dataset.pk;
  const [kind, id] = [pk.slice(0, pk.indexOf(':')), pk.slice(pk.indexOf(':') + 1)];
  const again = (errs, k) => anew && errs[k] && Date.now() - (st.errAt?.[`${kind}${k}`] || 0) >= PF_AGAIN_MS && (delete errs[k], true);
  if (kind === 'g') { const g = st.p.gear.find((x) => String(x.slot) === id); if (g && !st.items[g.slot]) pfAskItem(st, g, again(st.itemErr, g.slot)); }
  if (kind === 'b') { const b = st.p.boards.find((x) => String(x.id) === id); if (b && !st.boards[b.id]) pfAskBoard(st, b, again(st.boardErr, b.id)); }
  const tip = $('tip');
  const same = tip.dataset.i === `pf:${pk}` && !tip.hidden;
  const top = same ? tip.scrollTop : 0;
  if (pfTipFor && pfTipFor !== el) pfTipFor.removeAttribute?.('aria-describedby');
  el.setAttribute?.('aria-describedby', 'tip');
  pfTipFor = el;
  tip.dataset.i = `pf:${pk}`;
  const html = pfTipHtml(st, kind, id);
  tip.classList.toggle('rich', kind !== 'st');
  tip.classList.toggle('pfcard', kind === 'g' || kind === 'b');
  tip.classList.toggle('dv', kind === 'b' && !!st.boards[id]);
  tip.innerHTML = html;
  tip.hidden = false;
  tip.scrollTop = top;
  placeTipAround(el.getBoundingClientRect());
}
function pfTipHide(el) {
  if ($('tip').dataset.i === `pf:${el.dataset.pk}`) { pfKeep(); pfOnCard = false; hideTip(); pfTipFor = null; el.removeAttribute?.('aria-describedby'); }
}
function pfTipRefresh(st) {
  const el = pfTipFor;
  if (!el || !el.isConnected || $('tip').hidden || PROF.get(profKeyOf()) !== st || $('tip').dataset.i !== `pf:${el.dataset.pk}`) return;
  pfTipShow(el, false);
}
function pfTipHtml(st, kind, id) {
  const p = st.p;
  const head = (x, sub) => `<div class="th">${pfIcon(x)}<div><div class="nm ${pfQ(x.grade)}">${esc(x.name || '–')}</div><div class="sub">${sub}</div></div></div>`;
  if (kind === 'st') {
    const s = p.stats[Number(id)];
    return s ? `<b>${esc(s.name)} ${pfNum(s.value)}</b>${s.more.map((m) => `<br><span class="muted">${esc(m)}</span>`).join('')}` : '';
  }
  if (kind === 'k') {
    const s = p.skills[Number(id)];
    return s ? head({ ...s, grade: '' }, esc([t(pfSkillKind(s.category) || 'Skill'), s.level ? t('level {n}', { n: s.level }) : ''].filter(Boolean).join(' · '))) : '';
  }
  if (kind === 'w') {
    const x = p[id];
    const label = { wing: 'Wings', wingLook: 'Wings’ look', pet: 'Pet' }[id] || '';
    return x ? head(x, esc([t(label), id === 'pet' ? (x.level ? t('level {n}', { n: x.level }) : '') : x.level ? `+${x.level}` : '', x.grade ? t(x.grade) : ''].filter(Boolean).join(' · '))) : '';
  }
  if (kind === 's') {
    const x = p.skins[Number(id)];
    return x ? head(x, esc([t('Appearance'), t(pfSlotWord(x.slotName) || 'Other'), x.grade ? t(x.grade) : ''].filter(Boolean).join(' · '))) : '';
  }
  const rows = (list) => `<div class="tb">${list.map(([k, v]) => `<span class="k">${esc(k)}</span><span class="v">${v}</span>`).join('')}</div>`;
  if (kind === 'b') {
    const b = p.boards.find((x) => String(x.id) === id);
    if (!b) return '';
    const d = st.boards[b.id];
    const out = [`<div class="th">${b.icon ? `<img class="dvi" src="${esc(b.icon)}" alt="">` : ''}<div><div class="nm">${esc(b.name)}</div><div class="sub">${esc(t('{a} of {b} opened', { a: pfNum(d ? d.open : b.open), b: pfNum(d ? d.total : b.total) }))}</div></div></div>`];
    if (d) {
      const fx = (list) => rows(list.map(pfEffect).map(([k, v]) => [k, esc(v)]));
      const stats = d.stats.length ? `<div class="tsec">${esc(t('Stats'))}</div>${fx(d.stats)}` : '';
      const skills = d.skills.length ? `<div class="tsec">${esc(t('Skill levels'))}</div>${fx(d.skills)}` : '';
      const right = skills || stats || `<div class="tf">${esc(t('Nothing opened yet.'))}</div>`;
      const key = `<div class="dvk" aria-hidden="true"><span><img src="${pfDvTile('common', true)}" alt="">${esc(t('Opened'))}</span><span><img src="${pfDvTile('common', false)}" alt="">${esc(t('Not opened'))}</span></div>`;
      out.push(`<div class="dvw"><div class="dvl"><div class="dvp">${pfBoardSvg(d, t('{name}: {a} of {b} opened', { name: b.name, a: pfNum(d.open), b: pfNum(d.total) }))}${key}</div>${skills ? stats : ''}</div><div class="dvr">${right}</div></div>`);
    } else if (st.boardErr[b.id]) {
      out.push(`<div class="tf bad">${esc(t('NC’s character pages: {e}', { e: st.boardErr[b.id] }))}</div>`);
    } else {
      out.push(`<div class="tf">${esc(t('Loading the board…'))}</div>`);
    }
    return out.join('');
  }
  const g = p.gear.find((x) => String(x.slot) === id);
  if (!g) return '';
  const d = st.items[g.slot];
  const sub = [d?.category || t(pfSlotWord(g.slotName) || 'Other'), d?.level ? t('Item level {n}', { n: d.level }) : '', g.grade ? t(g.grade) : ''].filter(Boolean);
  const out = [head(g, esc(sub.join(' · ')))];
  const top = [[t('Enchant'), `+${g.enchant}${d?.maxEnchant ? ` <span class="muted">/ ${d.maxEnchant}</span>` : ''}`]];
  if (g.exceed || d?.maxExceed) top.push([t('Breakthrough'), `${g.exceed}${d?.maxExceed ? ` <span class="muted">/ ${d.maxExceed}</span>` : ''}`]);
  out.push(rows(top));
  if (d) {
    const plus = (x) => (x && x !== '0' ? ` <small>${esc(/^[+-]/.test(x) ? x : `+${x}`)}</small>` : '');
    if (d.main.length) out.push(`<div class="tsec">${esc(t('Stats'))}</div>${rows(d.main.map((x) => [x.name, `${esc(x.min ? `${x.min}–${x.value}` : x.value)}${plus(x.extra)}${x.exceed ? ' <span class="ex">★</span>' : ''}`]))}`);
    if (d.sub.length) out.push(`<div class="tsec">${esc(d.soul ? t('Soul binding {p}%', { p: d.soul }) : t('Bonus stats'))}</div>${rows(d.sub.map((x) => [x.name, `${esc(x.value)}${plus(x.extra)}`]))}`);
    if (d.stones.length || d.stoneSlots) out.push(`<div class="tsec">${esc(t('Manastones ({a} of {b})', { a: d.stones.length, b: Math.max(d.stoneSlots, d.stones.length) }))}</div>${d.stones.length ? rows(d.stones.map((x) => [x.name, esc(x.value)])) : `<div class="tb"><span class="k">${esc(t('none set'))}</span></div>`}`);
    if (d.skills.length) out.push(`<div class="tsec">${esc(t('Skills'))}</div>${rows(d.skills.map((x) => [x.name, x.level ? esc(t('level {n}', { n: x.level })) : '']))}`);
    for (const x of d.gods) out.push(`<div class="ds"><div><span class="fn">${esc(x.name)}</span>${esc(x.desc)}</div></div>`);
  } else if (st.itemErr[g.slot]) {
    out.push(`<div class="tf bad">${esc(t('NC’s character pages: {e}', { e: st.itemErr[g.slot] }))}</div>`);
  } else {
    out.push(`<div class="tf">${esc(t('Loading its stats…'))}</div>`);
  }
  return out.join('');
}

function renderChart(host) {
  const src = chartKind === 'dps' ? D.series : D.healSeries;
  const label = chartKind === 'dps' ? 'DPS' : 'HPS';
  host.innerHTML = `<div class="seg"><button data-k="dps" class="${chartKind === 'dps' ? 'on' : ''}">Damage per second</button><button data-k="hps" class="${chartKind === 'hps' ? 'on' : ''}">Healing per second</button></div><div class="chart" id="chart"></div><div class="note">${esc(t('The average since the fight began. Hover for exact values.'))}</div>`;
  host.querySelectorAll('.seg button').forEach((b) => { b.onclick = () => { chartKind = b.dataset.k; renderBody(); }; });
  const n = Math.max(src.length, Math.ceil(D.enc.duration / 1000));
  if (!n || !src.some((v) => v > 0)) { $('chart').innerHTML = `<div class="empty">No ${label} data.</div>`; return; }
  const vals = [];
  let acc = 0;
  const secs = D.enc.duration > 0 ? D.enc.duration / 1000 : Infinity;
  for (let i = 0; i < n; i++) {
    acc += src[i] || 0;
    vals.push(acc / Math.min(i + 1, secs));
  }
  const W = $('chart').clientWidth || 800;
  const H = 280;
  const pad = { l: 52, r: 12, t: 12, b: 26 };
  const max = niceMax(Math.max(...vals));
  const x = (i) => pad.l + (i / Math.max(1, n - 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  let path = '';
  vals.forEach((v, i) => { path += `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
  const area = `${path}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;
  const breaks = (D.breaks || []).map((b) => [b.t / 1000, (b.t + b.len) / 1000]).filter(([a]) => a < n);
  let bands = '';
  for (const [a, z] of breaks) {
    const x1 = x(Math.max(0, a));
    const x2 = x(Math.min(n - 1, z));
    if (x2 > x1) bands += `<rect class="brk" x="${x1.toFixed(1)}" y="${pad.t}" width="${(x2 - x1).toFixed(1)}" height="${H - pad.t - pad.b}"/>`;
  }
  let grid = '';
  for (let k = 0; k <= 4; k++) {
    const v = (max / 4) * k;
    grid += `<line class="ax" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end">${fmtNum(v)}</text>`;
  }
  const ticks = Math.min(8, n - 1);
  for (let k = 0; k <= ticks; k++) {
    const i = ticks ? Math.round(((n - 1) / ticks) * k) : 0;
    grid += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${fmtTime(i * 1000)}</text>`;
  }
  if (breaks.length) host.querySelector('.note').textContent = t('The average since the fight began. Hover for exact values. Shaded: the boss was staggered.');
  $('chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${bands}${grid}<path class="ar" d="${area}"/><path class="ln" d="${path}"/><line class="xh" id="xh" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/><circle class="pt" id="pt" r="4" visibility="hidden"/></svg>`;
  const svg = $('chart').querySelector('svg');
  const tip = $('tip');
  svg.onpointermove = (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (n - 1))));
    const xh = $('xh'); const pt = $('pt');
    xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('visibility', 'visible');
    pt.setAttribute('cx', x(i)); pt.setAttribute('cy', y(vals[i])); pt.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.classList.remove('rich');
    const staggered = breaks.some(([a, z]) => i + 0.5 >= a && i - 0.5 <= z);
    tip.innerHTML = `<b>${fmtNum(vals[i], 'full')}</b> ${esc(t('avg {x}', { x: label }))}<br><span class="muted">at ${fmtTime(i * 1000)} · ${fmtNum(src[i] || 0, 'full')} in that second</span>${staggered ? `<br><span class="brkt">${esc(t('Boss staggered'))}</span>` : ''}`;
    placeTip(e);
  };
  svg.onpointerleave = () => { tip.hidden = true; $('xh').setAttribute('visibility', 'hidden'); $('pt').setAttribute('visibility', 'hidden'); };
}

function hpThen(reports, ms) {
  let v = null;
  for (const r of reports) { if (r.t <= ms + 100) v = r.pct; else break; }
  return v;
}
function renderDeaths(host) {
  const list = Array.isArray(D.deathsList) ? D.deathsList : null;
  if (!list) { host.innerHTML = `<div class="empty">${esc(t('Fights saved before 2.3.34 have no deaths to show.'))}</div>`; return; }
  if (!list.length) { host.innerHTML = `<div class="empty">${esc(t('No deaths in this fight.'))}</div>`; return; }
  const i = Math.max(0, Math.min(list.length - 1, deathPick));
  const d = list[i];
  const rows = (Array.isArray(d.rows) ? d.rows : []).filter((r) => r && Number.isFinite(r.t));
  const k = d.killer;
  const by = k ? [k.who, k.skill].filter(Boolean).map(esc).join(' · ') : '';
  const head = `<div class="dhead">${list.length > 1 ? `<div class="seg dpick" role="tablist">${list.map((x, j) => `<button data-i="${j}" class="${j === i ? 'on' : ''}" role="tab">${esc(fmtTime(x.t))}</button>`).join('')}</div>` : ''}`
    + `<div class="dsay"><b>${esc(t('Died at {t}', { t: fmtTime(d.t) }))}</b>${k ? `<span>${esc(t('Killed by'))} ${by}${Number.isFinite(k.amount) ? ` · ${esc(fmtNum(k.amount, nf()))}` : ''}</span>` : `<span class="muted">${esc(t('The meter didn’t see the hit that killed them'))}</span>`}</div>`
    + (D.enc.replay ? `<button class="btn" data-act="rp">${esc(t('Show in the Replay'))}</button>` : '') + '</div>';
  const seen = rows.filter((r) => r.kind !== 'hp');
  const reports = rows.filter((r) => r.kind === 'hp' && r.pct != null);
  const own = d.self === true;
  const hpOf = (r) => (own && r.pct != null ? r.pct : reports.length ? hpThen(reports, r.t) : r.pct);
  const killRow = k ? [...seen].reverse().find((x) => x.kind === 'hit' && x.t >= -1500) : null;
  const what = (r) => (r.kind === 'hit' ? t('Hit') : r.item ? t('Potion') : t('Heal'));
  const table = seen.length ? `<table class="t dtab"><thead><tr><th class="l">${esc(t('Before'))}</th><th class="l">${esc(t('What'))}</th><th class="l">${esc(t('From'))}</th><th class="l">${esc(t('Skill'))}</th><th>${esc(t('Amount'))}</th><th>${esc(t('HP'))}</th></tr></thead><tbody>`
    + seen.slice().reverse().map((r) => `<tr class="${r.kind}${r === killRow ? ' kill' : ''}"><td class="l">${esc(beforeText(r.t))}</td><td class="l"><span class="dk ${r.kind}">${esc(what(r))}</span></td><td class="l">${esc(r.who || '–')}</td><td class="l">${r.kind === 'heal' ? `<span class="sk">${skillIcon(r.item ? 'item' : r.icon, r.skill)}<b>${esc(r.skill || '–')}</b></span>` : esc(r.skill || '–')}</td><td>${Number.isFinite(r.amount) ? `${r.kind === 'heal' ? '+' : '−'}${esc(fmtNum(r.amount, nf()))}` : '–'}</td><td>${hpOf(r) != null ? esc(fmtPct(hpOf(r), 0)) : '–'}</td></tr>`).join('')
    + '</tbody></table>' : `<div class="empty">${esc(t('No hits or heals on them that the meter saw in the 10 seconds before.'))}</div>`;
  host.innerHTML = head + '<div class="chart dchart" id="dchart"></div>' + table;
  host.querySelectorAll('.dpick button').forEach((b) => { b.onclick = () => { deathPick = Number(b.dataset.i) || 0; renderBody(); }; });
  const rp = host.querySelector('[data-act="rp"]');
  if (rp) rp.onclick = () => {
    const tab = document.querySelector('#tabs button[data-t="replay"]');
    if (!tab) return;
    tab.click();
    window.DMReplay?.jump?.(d.t, key);
  };
  drawDeathHp($('dchart'), own || !reports.length ? rows.filter((r) => r.pct != null) : reports, seen.map((r) => [r.t, hpOf(r), r.kind]));
}
function beforeText(ms) {
  const s = Math.max(0, -ms) / 1000;
  return t('{s} s', { s: s < 10 ? s.toFixed(1) : String(Math.round(s)) });
}
function drawDeathHp(el, line0, marks) {
  if (!el) return;
  const pts = line0.map((r) => [r.t, r.pct]);
  if (!pts.length) { el.innerHTML = ''; el.hidden = true; return; }
  el.hidden = false;
  const W = el.clientWidth || 700;
  const H = 150;
  const pad = { l: 40, r: 12, t: 10, b: 22 };
  const t0 = Math.min(-10000, ...pts.map((p) => p[0]));
  const t1 = Math.max(0, ...pts.map((p) => p[0]));
  const x = (ms) => pad.l + ((ms - t0) / Math.max(1, t1 - t0)) * (W - pad.l - pad.r);
  const y = (f) => pad.t + (1 - f) * (H - pad.t - pad.b);
  let grid = '';
  for (const f of [0, 0.5, 1]) grid += `<line class="ax" x1="${pad.l}" x2="${W - pad.r}" y1="${y(f)}" y2="${y(f)}"/><text x="${pad.l - 6}" y="${y(f) + 4}" text-anchor="end">${Math.round(f * 100)}%</text>`;
  for (let s = Math.ceil(t0 / 2000) * 2; s <= 0; s += 2) grid += `<text x="${x(s * 1000).toFixed(1)}" y="${H - 6}" text-anchor="middle">${s === 0 ? '0' : `${s} s`}</text>`;
  let line = '';
  pts.forEach(([ms, f], j) => { line += j ? `H${x(ms).toFixed(1)}V${y(f).toFixed(1)}` : `M${x(ms).toFixed(1)},${y(f).toFixed(1)}`; });
  const dots = marks.filter((m) => m[1] != null && m[0] >= t0).map(([ms, f, kind]) => `<circle class="${kind === 'hit' ? 'dh' : 'dg'}" cx="${x(ms).toFixed(1)}" cy="${y(f).toFixed(1)}" r="3.5"/>`).join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">${grid}<line class="d0" x1="${x(0).toFixed(1)}" x2="${x(0).toFixed(1)}" y1="${pad.t}" y2="${H - pad.b}"/><path class="ln" d="${line}"/>${dots}</svg>`;
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function fmtClock(ms) {
  const neg = ms < 0;
  const a = Math.abs(ms);
  return `${neg ? '−' : ''}${fmtTime(a)}.${Math.floor((a % 1000) / 100)}`;
}
function hideTip() {
  const tip = $('tip');
  tip.hidden = true;
  tip.classList.remove('rich', 'pfcard', 'dv');
  try { pfTipFor?.removeAttribute?.('aria-describedby'); } catch {  }
  tip.scrollTop = 0;
  tip.dataset.i = '';
}
function placeTip(e) {
  const tip = $('tip');
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  let x = e.clientX + 16;
  let y = e.clientY + 16;
  if (x + w > window.innerWidth - 6) x = Math.max(6, e.clientX - w - 12);
  if (y + h > window.innerHeight - 6) y = Math.max(6, e.clientY - h - 12);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}
function placeTipAround(r) {
  const tip = $('tip');
  tip.style.maxHeight = '';
  const w = tip.offsetWidth;
  const ceil = Math.max(6, ($('tabs')?.getBoundingClientRect().bottom || 0) + 6);
  const below = window.innerHeight - 6 - (r.bottom + 8), above = r.top - 8 - ceil;
  const down = tip.offsetHeight <= below || below >= above;
  const room = Math.max(120, down ? below : above);
  if (tip.offsetHeight > room) tip.style.maxHeight = `${Math.round(room)}px`;
  const h = tip.offsetHeight;
  const x = Math.max(6, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - 6 - w));
  tip.style.left = `${x}px`;
  tip.style.top = `${Math.max(down ? 6 : ceil, down ? r.bottom + 8 : r.top - 8 - h)}px`;
}
function placeTipBeside(r) {
  const tip = $('tip');
  tip.style.maxHeight = '';
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  let x = r.right + 10;
  if (x + w > window.innerWidth - 6) x = r.left - 10 - w;
  if (x < 6) x = Math.max(6, window.innerWidth - 6 - w);
  const y = Math.max(6, Math.min(r.top - 4, window.innerHeight - 6 - h));
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}
const FLAG_NAMES = [[1, 'c', 'CRIT'], [2, 'b', 'BACK'], [32, 'b', 'FRONT'], [4, 'p', 'PERFECT'], [8, 'p', 'DOUBLE'], [64, 'b', 'PARRIED'], [16, 'd', 'DoT']];
const flagChips = (f) => `<span class="flags">${FLAG_NAMES.filter(([bit]) => f & bit).map(([, c, n]) => `<span class="${c}">${n}</span>`).join('')}</span>`;

let logRowH = 35;
let hl = { sig: null, rows: [], total: 0, truncated: false, newest: false, loading: null };
function resetLog() { hl = { sig: null, rows: [], total: 0, truncated: false, newest: hl.newest, loading: null }; }

function fetchLog() {
  const state = hl;
  if (state.loading) return state.loading;
  const requestedEnc = encId;
  const requestedKey = key;
  const requestedPhase = phase;
  state.loading = (async () => {
    try {
      let r = await api.invoke('hit-log', requestedEnc, requestedKey, state.sig ? state.rows.length : 0, requestedPhase);
      if (state !== hl || requestedEnc !== encId || requestedKey !== key || requestedPhase !== phase) return;
      if (r && state.sig && (r.sig !== state.sig || r.from !== state.rows.length)) {
        r = await api.invoke('hit-log', requestedEnc, requestedKey, 0, requestedPhase);
        if (state !== hl || requestedEnc !== encId || requestedKey !== key || requestedPhase !== phase) return;
      }
      if (!r) return;
      state.rows = r.from === 0 ? r.entries : state.rows.concat(r.entries);
      state.sig = r.sig;
      state.total = r.total;
      state.truncated = r.truncated;
    } catch {  } finally { state.loading = null; }
  })();
  return state.loading;
}

function renderLog(host) {
  if (!host.querySelector('table.vlog')) {
    host.innerHTML = `<div class="logbar"><div class="seg"><button data-o="old">${esc(t('Oldest first'))}</button><button data-o="new">${esc(t('Newest first'))}</button></div><span class="cnt" id="logCnt"></span></div>`
      + `<table class="t vlog"><thead><tr><th class="l">${esc(t('Time'))}</th><th class="l">${esc(t('Skill'))}</th><th>${esc(t('Damage'))}</th><th>${esc(t('Target'))}</th></tr></thead><tbody id="logBody"></tbody></table><div class="note" id="logNote"></div>`;
    host.querySelectorAll('.logbar .seg button').forEach((b) => {
      b.onclick = () => { hl.newest = b.dataset.o === 'new'; host.scrollTop = 0; drawLog(); };
    });
  }
  drawLog();
  const state = hl;
  fetchLog().then(() => { if (tabName === 'log' && state === hl) drawLog(); });
}

function drawLog() {
  const tb = $('logBody');
  if (!tb) return;
  const host = $('body');
  document.querySelectorAll('.logbar .seg button').forEach((b) => b.classList.toggle('on', (b.dataset.o === 'new') === hl.newest));
  const n = hl.rows.length;
  $('logCnt').textContent = n ? t(hl.truncated ? 'The first {n} hits' : '{n} hits', { n: n.toLocaleString() }) : '';
  $('logNote').textContent = '';
  if (!n) {
    tb.innerHTML = `<tr><td colspan="4" class="l muted">${esc(t(hl.sig ? 'No hits yet.' : 'Loading…'))}</td></tr>`;
    return;
  }
  const tbTop = tb.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop;
  const top = Math.max(0, host.scrollTop - tbTop);
  const first = Math.max(0, Math.floor(top / logRowH) - 10);
  const last = Math.min(n, Math.ceil((top + host.clientHeight) / logRowH) + 10);
  let html = `<tr class="spacer"><td colspan="4" class="pad" style="height:${first * logRowH}px"></td></tr>`;
  for (let i = first; i < last; i++) {
    const e = hl.rows[hl.newest ? n - 1 - i : i];
    html += `<tr><td class="l"><span class="muted">${fmtClock(e.t)}</span></td><td class="l"><span class="sk">${skillIcon(e.icon, e.skill)}<span>${esc(e.skill)}</span>${flagChips(e.flags)}</span></td><td>${fmtNum(e.dmg, 'full')}</td><td>${esc(e.target)}</td></tr>`;
  }
  html += `<tr class="spacer"><td colspan="4" class="pad" style="height:${(n - last) * logRowH}px"></td></tr>`;
  tb.innerHTML = html;
  const row = tb.rows[1];
  if (row && row.offsetHeight && Math.abs(row.offsetHeight - logRowH) > 0.5) { logRowH = row.offsetHeight; drawLog(); }
}

const ZOOMS = [10, 15, 20, 30, 40, 50, 70, 100, 140, 200, 280];
const ZOOM_100 = 100;
const WEAVE_MS = 425;
const ROT_ICON = 28;
const ROT_ROW = ROT_ICON + 6;
const ROT_HEAD = 24;
const ROT_SKILLS = 12;
const ROT_FEW = 2;
const ROT_STRIP = 64;
let rot = { data: null, zoom: ZOOM_100, procs: true, dps: true, boons: true, loading: null, follow: true, left: 0, geom: null, pointer: null, hid: [], more: new Set() };
function resetRot() { rot = { data: null, zoom: rot.zoom, procs: rot.procs, dps: rot.dps, boons: rot.boons, loading: null, follow: true, left: 0, geom: null, pointer: null, hid: [], more: new Set() }; }

function fetchRotation() {
  const state = rot;
  if (state.loading) return state.loading;
  const requestedEnc = encId;
  const requestedKey = key;
  const requestedPhase = phase;
  state.loading = api.invoke('rotation', requestedEnc, requestedKey, requestedPhase)
    .then((r) => {
      if (state !== rot || requestedEnc !== encId || requestedKey !== key || requestedPhase !== phase) return;
      if (r) { r.casts.forEach((c, i) => { c.i = i; }); markWeaves(r); state.data = r; }
    })
    .catch(() => {})
    .finally(() => { state.loading = null; });
  return state.loading;
}

const LASTING_MS = 30 * 60000;
const PULSE_MS = 1500;
function drawRotSummary(R) {
  const box = $('rotSum');
  if (!box) return;
  const kindOf = (code) => R.skills[code]?.kind;
  const boons = (c) => (c.on || []).filter((e) => e.self || e.allies > 0 || !(e.enemies > 0));
  const lasting = new Map();
  const times = new Map();
  for (const c of R.casts) {
    if (c.cancelled) continue;
    (times.get(c.code) || times.set(c.code, []).get(c.code)).push(c.t);
    const fx = boons(c);
    if (!fx.length) continue;
    const stays = fx.every((e) => e.dur < 0 || e.dur >= LASTING_MS);
    lasting.set(c.code, (lasting.get(c.code) ?? true) && stays);
  }
  const pulsing = (code) => {
    const ts = times.get(code) || [];
    if (ts.length < 5) return false;
    const gaps = ts.slice(1).map((x, i) => x - ts[i]).sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length / 2)] <= PULSE_MS;
  };
  const buffs0 = new Set();
  for (const c of R.casts) if (!c.cancelled && (boons(c).length || c.heal > 0)) buffs0.add(c.code);
  const permanent = (code) => buffs0.has(code) && kindOf(code) !== 'damage' && !R.skills[code]?.damaging && (lasting.get(code) === true || pulsing(code));
  const used = R.casts.filter((c) => !c.cancelled && R.skills[c.code] && !['proc', 'item', 'dodge'].includes(kindOf(c.code)) && !permanent(c.code));
  if (!used.length) { box.innerHTML = ''; return; }
  const name = (code) => R.skills[code]?.name || `#${code}`;
  const opener = used.filter((c) => c.t >= -1500).slice(0, 8);
  const min = Math.max(1, R.enc.duration) / 60000;
  const by = new Map();
  for (const c of used) {
    let x = by.get(c.code);
    if (!x) { x = { code: c.code, n: 0, first: c.t, last: null, gaps: 0, gapN: 0, heal: 0, fx: new Set() }; by.set(c.code, x); }
    x.n++;
    if (x.last != null) { x.gaps += c.t - x.last; x.gapN++; }
    x.last = c.t;
    x.heal += c.heal || 0;
    for (const e of c.on || []) if (e.self && e.code) x.fx.add(e.code);
  }
  const share = new Map();
  for (const s of D?.skills || []) share.set(s.code, (share.get(s.code) || 0) + (s.share || 0));
  const specs = new Map((D?.skills || []).map((s) => [s.code, s.specs || []]));
  const specOf = (code) => (R.skills[code]?.specs?.length ? R.skills[code].specs : specs.get(code));
  const cells = (x) => `<td class="l"><span class="sk">${skillIcon(R.skills[x.code]?.icon, name(x.code))}<b>${esc(name(x.code))}</b></span></td><td>${x.n}</td><td>${(x.n / min).toFixed(1)}</td><td>${x.gapN ? `${(x.gaps / x.gapN / 1000).toFixed(1)} s` : '–'}</td><td>${x.first < 0 ? esc(t('before the pull')) : `${(x.first / 1000).toFixed(1)} s`}</td><td>${specOf(x.code)?.length ? esc(specOf(x.code).join('·')) : '–'}</td>`;
  const all = [...by.values()];
  const buffLike = new Set();
  for (const c of used) if (!R.skills[c.code]?.damaging && (boons(c).length || c.heal > 0)) buffLike.add(c.code);
  const hits = all.filter((x) => !buffLike.has(x.code)).sort((a, b) => (share.get(b.code) || 0) - (share.get(a.code) || 0) || b.n - a.n).slice(0, 24);
  const up = (x) => { let best = null; for (const c of x.fx) { const u = R.uptimes?.[c]?.up; if (Number.isFinite(u) && (best == null || u > best)) best = u; } return best; };
  const buffs = all.filter((x) => buffLike.has(x.code)).sort((a, b) => b.n - a.n || b.heal - a.heal).slice(0, 24);
  const healing = buffs.some((x) => x.heal > 0);
  const specTip = esc(t('Specializations, from the skill ids the game sent (a Stigma’s come by themselves, one every 5 levels)'));
  let html = `<div class="pl-sec">${esc(t('Opening'))}</div><div class="opener">${opener.map((c) => `<span title="${esc(`${(c.t / 1000).toFixed(1)} s`)}">${skillIcon(R.skills[c.code]?.icon, name(c.code))}<b>${esc(name(c.code))}</b></span>`).join('<i>→</i>')}</div>`;
  if (hits.length) {
    html += `<div class="pl-sec">${esc(t('Rotation in short'))}</div><table class="t"><thead><tr><th>${esc(t('Skill'))}</th><th>${esc(t('Hits'))}</th><th>${esc(t('Per min'))}</th><th title="${esc(t('Average time between two uses'))}">${esc(t('Every'))}</th><th>${esc(t('First'))}</th><th title="${specTip}">${esc(t('Specs'))}</th><th>${esc(t('Damage'))}</th></tr></thead><tbody>`
      + hits.map((x) => `<tr>${cells(x)}<td>${share.get(x.code) ? fmtPct(share.get(x.code), 0) : '–'}</td></tr>`).join('') + '</tbody></table>';
  }
  if (buffs.length) {
    html += `<div class="pl-sec">${esc(t(healing ? 'Buffs and heals' : 'Buffs'))}</div><table class="t"><thead><tr><th>${esc(t('Skill'))}</th><th>${esc(t('Uses'))}</th><th>${esc(t('Per min'))}</th><th title="${esc(t('Average time between two uses'))}">${esc(t('Every'))}</th><th>${esc(t('First'))}</th><th title="${specTip}">${esc(t('Specs'))}</th><th title="${esc(t('How much of the fight its effect was on this player'))}">${esc(t('On them'))}</th>${healing ? `<th>${esc(t('Healing'))}</th>` : ''}</tr></thead><tbody>`
      + buffs.map((x) => { const u = up(x); return `<tr>${cells(x)}<td>${u != null ? fmtPct(u, 0) : '–'}</td>${healing ? `<td>${x.heal ? fmtNum(x.heal, nf()) : '–'}</td>` : ''}</tr>`; }).join('') + '</tbody></table>';
  }
  box.innerHTML = html;
}

function markWeaves(R) {
  const prev = {};
  let last = null;
  for (const c of R.casts) {
    c.weave = null;
    c.since = null;
    if (c.cancelled) continue;
    const p = prev[c.lane];
    if (p && c.t - p.t < WEAVE_MS) c.weave = { gap: c.t - p.t, code: p.code };
    prev[c.lane] = c;
    if (R.skills[c.code]?.kind === 'proc') continue;
    c.since = last ? { ms: Math.max(0, c.t - last.t), code: last.code } : { ms: 0, code: null };
    last = c;
  }
}
function fmtGap(ms) {
  if (ms <= 0) return '0 s';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return ms < 10000 ? `${(ms / 1000).toFixed(2)} s` : `${(ms / 1000).toFixed(1)} s`;
}

function renderRotation(host) {
  if (!host.querySelector('#rot')) {
    host.innerHTML = `<div class="rotbar">`
      + `<span class="zoom"><button data-z="-1" title="${esc(t('Zoom out'))}">−</button><span id="rotZoom"></span><button data-z="1" title="${esc(t('Zoom in'))}">+</button></span>`
      + `<label><input type="checkbox" id="rotProcs"> ${esc(t('Show passives'))}</label>`
      + `<label title="${esc(t('What the rest of your party put on this player (a mantra, a blessing, a heal over time...): an icon each time one of them put it on'))}"><input type="checkbox" id="rotBoons"> ${esc(t('Ally boons'))}</label>`
      + `<label title="${esc(t('Your average DPS so far behind the skills, as on the Timeline tab'))}"><input type="checkbox" id="rotDps"> <i class="dpskey"></i>${esc(t('DPS over time'))}</label>`
      + `<label title="${esc(t('How much of the boss\'s stagger bar you took off in the last 5 seconds. This is an estimate'))}"><input type="checkbox" id="rotStag"> <i class="stgkey"></i>${esc(t('Stagger over time'))}</label>`
      + `<span class="key"><span id="rotBrkKey" hidden><i class="brk"></i>${esc(t('Boss staggered'))}</span><span><i></i>${esc(t('Used'))}</span><span><i class="heal"></i>${esc(t('Heal'))}</span><span><i class="miss"></i>${esc(t('No hit / cancelled'))}</span></span>`
      + `</div><div class="rot" id="rot"><div class="canvas" id="rotCanvas"></div></div><div class="note" id="rotNote"></div><div class="rotsum" id="rotSum"></div>`;
    host.querySelectorAll('.zoom button').forEach((b) => { b.onclick = () => zoomRot(Number(b.dataset.z)); });
    $('rotProcs').checked = rot.procs;
    $('rotProcs').onchange = () => { rot.procs = $('rotProcs').checked; drawRotation(); };
    $('rotBoons').checked = rot.boons;
    $('rotBoons').onchange = () => { rot.boons = $('rotBoons').checked; drawRotation(); };
    $('rotDps').checked = rot.dps;
    $('rotDps').onchange = () => { rot.dps = $('rotDps').checked; drawRotation(); };
    $('rotStag').checked = !!S?.rotStagger;
    $('rotStag').onchange = () => {
      const on = $('rotStag').checked;
      S = { ...S, rotStagger: on };
      api.invoke('set-settings', { rotStagger: on }).catch(() => {});
      drawRotation();
    };
    const box = $('rot');
    box.addEventListener('wheel', (e) => {
      rot.lastInput = 'pointer';
      if (e.ctrlKey) { e.preventDefault(); stopGlide(); zoomRot(e.deltaY < 0 ? 1 : -1, e.clientX); return; }
      const r = box.getBoundingClientRect();
      if (e.shiftKey || !e.deltaY || e.clientY <= r.top + box.clientHeight || box.scrollWidth <= box.clientWidth) return;
      e.preventDefault();
      box.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? box.clientWidth : 1);
    }, { passive: false });
    let pan = null;
    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.pointerType === 'touch' || box.scrollWidth <= box.clientWidth) return;
      const r = box.getBoundingClientRect();
      if (e.clientY > r.top + box.clientHeight) return;
      pan = { id: e.pointerId, x: e.clientX, left: box.scrollLeft, moved: false };
    });
    box.addEventListener('pointermove', (e) => {
      if (!pan || e.pointerId !== pan.id) return;
      if (!(e.buttons & 1)) { endPan(); return; }
      const dx = e.clientX - pan.x;
      if (!pan.moved && Math.abs(dx) < 4) return;
      if (!pan.moved) { pan.moved = true; stopGlide(); box.classList.add('panning'); try { box.setPointerCapture(pan.id); } catch {  } hideTip(); }
      box.scrollLeft = pan.left - dx;
    });
    function endPan(e) { if (!pan || (e && e.pointerId !== pan.id)) return; pan = null; box.classList.remove('panning'); }
    box.addEventListener('dragstart', (e) => e.preventDefault());
    box.addEventListener('pointerup', endPan);
    box.addEventListener('pointercancel', endPan);
    box.addEventListener('lostpointercapture', endPan);
    box.addEventListener('scroll', () => { rot.follow = box.scrollLeft + box.clientWidth >= box.scrollWidth - 24; rot.left = box.scrollLeft; const k = rotKeyIcon(); if (k) rotTrackEl(k); else if (rot.pointer && !box.classList.contains('panning')) rotTrack(rot.pointer); else hideTip(); });
    box.addEventListener('pointermove', (e) => { rot.pointer = { x: e.clientX, y: e.clientY }; rot.lastInput = 'pointer'; if (!box.classList.contains('panning')) rotTrack(rot.pointer); });
    box.addEventListener('pointerleave', () => { rot.pointer = null; rotUntrack(); });
    box.addEventListener('focusin', (e) => { const b = e.target.closest?.('.bicon, .cast'); if (!b || rot.refocusing) return; rotTrackEl(b, true); });
    box.addEventListener('focusout', () => { if (!rot.pointer) rotUntrack(); });
    box.addEventListener('click', (e) => {
      const b = e.target.closest?.('.skl.more');
      if (!b) return;
      const id = b.dataset.more;
      if (rot.more.has(id)) rot.more.delete(id); else rot.more.add(id);
      drawRotation(true);
      box.querySelector(`.skl.more[data-more="${id}"]`)?.focus({ preventScroll: true });
    });
  }
  $('rotStag').checked = !!S?.rotStagger;
  drawRotation();
  const state = rot;
  fetchRotation().then(() => { if (tabName === 'rotation' && state === rot) drawRotation(); });
}

document.addEventListener('keydown', () => { rot.lastInput = 'key'; }, true);
function rotKeyIcon() {
  const a = document.activeElement;
  return rot.lastInput === 'key' && a?.matches?.('#rot .bicon, #rot .cast') ? a : null;
}
function rotTrackEl(el, reveal = false) {
  const box = $('rot');
  const g = rot.geom;
  let r = el.getBoundingClientRect();
  if (box && g) {
    const br = box.getBoundingClientRect();
    const minL = br.left + g.LABEL + 4;
    const maxR = br.right - 4;
    const mid = r.left + r.width / 2;
    if (!reveal && (mid < br.left + g.LABEL || mid > br.right)) { rotUntrack(); return; }
    if (reveal) {
      if (r.left < minL) box.scrollLeft -= minL - r.left;
      else if (r.right > maxR) box.scrollLeft += r.right - maxR;
      r = el.getBoundingClientRect();
    }
  }
  rotTrack({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, el);
}

let glide = null;
function stopGlide() { if (glide?.raf) cancelAnimationFrame(glide.raf); glide = null; }

function zoomRot(dir, atX) {
  const i = ZOOMS.indexOf(rot.zoom);
  const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? ZOOMS.indexOf(ZOOM_100) : i) + dir))];
  if (next === rot.zoom) return;
  const box = $('rot');
  const r = box.getBoundingClientRect();
  const px = (atX ?? r.left + r.width / 2) - r.left;
  const LABEL = rot.geom?.LABEL || 96;
  const tAt = (box.scrollLeft + px - LABEL) / rot.zoom;
  rot.zoom = next;
  stopGlide();
  drawRotation(true);
  box.scrollLeft = Math.max(0, tAt * rot.zoom + LABEL - px);
}

function drawRotation(keepScroll = false) {
  const canvas = $('rotCanvas');
  if (!canvas) return;
  $('rotZoom').textContent = `${Math.round((rot.zoom / ZOOM_100) * 100)}%`;
  const R = rot.data;
  if (!R) { canvas.dataset.sig = ''; canvas.innerHTML = `<div class="empty" style="padding:24px 14px">${esc(t('Loading…'))}</div>`; return; }
  const list = R.casts.filter((c) => rot.procs || R.skills[c.code]?.kind !== 'proc');
  const procs = R.casts.length - list.length;
  if (!list.length) {
    canvas.dataset.sig = '';
    canvas.innerHTML = `<div class="empty" style="padding:24px 14px">${esc(t('No skill uses recorded for this player in this fight.'))}</div>`;
    $('rotNote').textContent = '';
    return;
  }
  const lastC = list[list.length - 1];
  const vals = dpsSeries();
  const svals = S?.rotStagger ? staggerSeries() : [];
  const boonSig = rot.boons ? `${(R.boons || []).length}:${R.boons?.[R.boons.length - 1]?.t ?? ''}` : '-';
  let usesHash = 0x811c9dc5;
  const txt = JSON.stringify([R.casts, R.uptimes, R.uptimesYou, R.boons]);
  for (let i = 0; i < txt.length; i++) usesHash = Math.imul(usesHash ^ txt.charCodeAt(i), 16777619);
  const sig = `${boonSig}|${[...rot.more].sort().join()}|${rot.zoom}|${rot.procs}|${rot.dps}|${S?.rotStagger ? 1 : 0}:${svals.reduce((a, v) => a + v, 0)}|${list.length}|${lastC.t}|${lastC.dmg}|${lastC.heal}|${R.enc.duration}|${usesHash}|${vals.length}|${vals[vals.length - 1] || 0}|${(D?.breaks || []).map((b) => `${b.t}:${b.len}`).join(',')}`;
  if (canvas.dataset.sig === sig) return;
  const fresh = !canvas.dataset.sig;
  canvas.dataset.sig = sig;
  drawRotSummary(R);
  const box = $('rot');
  const atEnd = rot.follow && R.enc.active;
  const prevScroll = fresh ? rot.left : box.scrollLeft;
  const pps = rot.zoom / 1000;
  const lw = parseFloat(getComputedStyle(box).getPropertyValue('--rot-label'));
  const LABEL = lw > 0 ? lw : 176;
  const t0 = Math.min(0, list[0].t) - 600;
  const end = Math.max(R.enc.duration, lastC.t);
  const t1 = end + 1500;
  const x = (tm) => LABEL + (tm - t0) * pps;
  const width = Math.ceil(x(t1)) + 12;
  const lanes = [
    { id: 'buff', name: t('Buffs & support') },
    { id: 'dmg', name: t('Damage') },
    { id: 'proc', name: t('Passives') },
  ];
  let html = '';
  let lanesH = 0;
  const strip = (rot.dps && vals.some((v) => v > 0)) || (S?.rotStagger && svals.some((v) => v > 0)) ? ROT_STRIP : 0;
  if (strip) { html += `<div class="lane dpsl" style="height:${strip}px"><span class="lname" style="height:${strip}px">${esc(t('Average DPS'))}</span></div>`; lanesH += strip + 1; }
  const size = ROT_ICON;
  const button = (c, top) => {
    const s = R.skills[c.code] || { name: '?', icon: null, kind: 'buff' };
    const cls = `cast${c.cancelled ? ' cancel' : c.noHit ? ' miss' : ''}${!c.dmg && c.heal ? ' heal' : ''}${s.kind === 'proc' ? ' proc' : ''}`;
    return `<button class="${cls}" data-i="${c.i}" data-f="${esc(`${c.code}@${c.t}${c.cancelled ? 'x' : ''}`)}" aria-label="${esc(s.name || '')}" style="left:${(x(c.t) - size / 2).toFixed(1)}px;top:${top}px;width:${size}px;height:${size}px">${skillIcon(s.icon, s.name)}</button>`;
  };
  for (const L of lanes) {
    const items = list.filter((c) => c.lane === L.id);
    if (L.id === 'proc' && !items.length) continue;
    if (L.id === 'dmg' || L.id === 'proc') {
      const open = rot.more.has(L.id);
      const share = new Map();
      for (const k of D?.skills || []) if (!k.pet) share.set(k.code, (share.get(k.code) || 0) + (k.share || 0));
      const order = [];
      const uses = new Map();
      for (const c of items) { if (!order.includes(c.code)) order.push(c.code); if (!c.cancelled) uses.set(c.code, (uses.get(c.code) || 0) + 1); }
      order.sort((a, b) => (share.get(b) || 0) - (share.get(a) || 0) || (uses.get(b) || 0) - (uses.get(a) || 0) || a - b);
      const rowIx = new Map(order.map((code, r) => [code, r]));
      let other = null;
      const many = order.length > ROT_SKILLS;
      if (many && !open) {
        const rest = order.splice(ROT_SKILLS - 1);
        other = { n: rest.reduce((a, c) => a + (uses.get(c) || 0), 0), k: rest.length, names: rest.map((c) => R.skills[c]?.name).filter(Boolean) };
        for (const c of rest) rowIx.set(c, order.length);
      }
      const rows = Math.max(1, order.length + (other || (many && open) ? 1 : 0));
      const h = ROT_HEAD + rows * ROT_ROW + 4;
      const moreRow = (glyph, words, n, tip) => `<button type="button" class="skl more" data-more="${L.id}" aria-expanded="${open ? 'true' : 'false'}" style="top:${ROT_HEAD + order.length * ROT_ROW}px;height:${ROT_ROW}px" title="${esc(tip)}"><span class="ic glyph">${glyph}</span><em>${esc(words)}</em>${n == null ? '' : `<small>${n}</small>`}</button>`;
      let back = `<div class="lhead" style="width:${width}px;height:${ROT_HEAD}px"></div>`;
      for (let r = 1; r < rows; r += 2) back += `<div class="rstripe" style="top:${ROT_HEAD + r * ROT_ROW}px;height:${ROT_ROW}px;width:${width}px"></div>`;
      const labels = order.map((code, r) => { const k = R.skills[code] || {}; return `<i class="skl" style="top:${ROT_HEAD + r * ROT_ROW}px;height:${ROT_ROW}px" title="${esc(k.name || '')}">${skillIcon(k.icon, k.name)}<em>${esc(k.name || '')}</em><small>${uses.get(code) || 0}</small></i>`; }).join('')
        + (other ? moreRow('+', t('{n} other skills', { n: other.k }), other.n, other.names.join(', ')) : many && open ? moreRow('−', t('Show fewer'), null, t('Show fewer')) : '');
      let icons = '';
      for (const c of items) icons += button(c, ROT_HEAD + rowIx.get(c.code) * ROT_ROW + (ROT_ROW - size) / 2);
      html += `<div class="lane per" style="height:${h}px">${back}<span class="lname skls" style="height:${h}px"><b class="lgrp">${esc(L.name)}</b>${labels}</span>${icons}</div>`;
      lanesH += h + 1;
      continue;
    }
    const ends = [];
    const rowOf = [];
    let prevRow = -1;
    for (const c of items) {
      const left = x(c.t) - size / 2;
      const start = c.weave && prevRow >= 0 ? (prevRow + 1) % ROT_FEW : 0;
      let r = -1;
      for (let k = 0; k < ROT_FEW; k++) { const rr = (start + k) % ROT_FEW; if (rr >= ends.length || left >= ends[rr] + 2) { r = rr; break; } }
      if (r < 0) { r = 0; for (let k = 1; k < ROT_FEW; k++) if (ends[k] < ends[r]) r = k; }
      ends[r] = left + size;
      rowOf.push(r);
      if (!c.cancelled) prevRow = r;
    }
    const pad = 7;
    const h = pad * 2 + Math.max(1, ends.length) * (size + 3) - 3;
    let icons = '';
    items.forEach((c, k) => { icons += button(c, pad + rowOf[k] * (size + 3)); });
    html += `<div class="lane" style="height:${h}px"><span class="lname" style="height:${h}px">${esc(L.name)}</span>${icons}</div>`;
    lanesH += h + 1;
  }
  const every = rot.zoom >= 140 ? 1 : rot.zoom >= 50 ? 2 : rot.zoom >= 20 ? 5 : 10;
  let ruler = '';
  const firstSec = Math.ceil(t0 / 1000);
  for (let sec = firstSec; sec * 1000 <= t1; sec++) {
    const px = x(sec * 1000).toFixed(1);
    const major = sec % every === 0;
    if (rot.zoom >= 20 || major) ruler += `<b class="${major ? 'major' : ''}" style="left:${px}px"></b>`;
    if (major) ruler += `<span data-s="${sec}" style="left:${px}px">${sec < 0 ? '−' : ''}${fmtTime(Math.abs(sec) * 1000)}</span>`;
  }
  let bg = '';
  const peak = vals.reduce((b, v, i) => (v > b.v ? { v, i } : b), { v: 0, i: -1 });
  const top = niceMax(peak.v);
  const padT = 10;
  const chartH = strip || lanesH;
  const y = (v) => padT + (1 - v / top) * (chartH - padT - 4);
  const showDps = rot.dps && peak.v > 0;
  const speak = svals.reduce((b, v, i) => (v > b.v ? { v, i } : b), { v: 0, i: -1 });
  const showStag = speak.v > 0;
  const stop = niceMax(speak.v);
  const ys = (v) => padT + (1 - v / stop) * (chartH - padT - 4);
  if (showDps || showStag) {
    let paths = '';
    if (showDps) {
      let line = '';
      vals.forEach((v, i) => { line += `${i ? 'L' : 'M'}${x(i * 1000 + 500).toFixed(1)},${y(v).toFixed(1)}`; });
      const area = `${line}L${x((vals.length - 1) * 1000 + 500).toFixed(1)},${y(0).toFixed(1)}L${x(500).toFixed(1)},${y(0).toFixed(1)}Z`;
      paths += `<path class="ar" d="${area}"/><path class="ln" d="${line}"/>`;
    }
    if (showStag) {
      let sl = '';
      svals.forEach((v, i) => { sl += `${i ? 'L' : 'M'}${x(i * 1000 + 500).toFixed(1)},${ys(v).toFixed(1)}`; });
      paths += `<path class="sl" d="${sl}"/>`;
    }
    bg = `<svg class="dpsbg" width="${width}" height="${chartH}" aria-hidden="true">${paths}<circle class="pt" id="rotDot" r="3.5" visibility="hidden"/><circle class="spt" id="rotSDot" r="3.5" visibility="hidden"/></svg>`;
  }
  const boons = rot.boons ? boonLane(R, x, t0) : '';
  rot.geom = { x, y, ys, t0, pps, LABEL, width, every, end, vals: showDps ? vals : [], svals: showStag ? svals : [] };
  let bands = '';
  for (const b of D?.breaks || []) {
    const x1 = x(b.t);
    const x2 = Math.min(x(b.t + b.len), width);
    if (x2 > x1) bands += `<div class="brk" style="left:${x1.toFixed(1)}px;width:${(x2 - x1).toFixed(1)}px;height:${lanesH}px"></div>`;
  }
  $('rotBrkKey').hidden = !bands;
  canvas.style.width = `${width}px`;
  canvas.style.setProperty("--lw", `${LABEL}px`);
  const fk = focusKey();
  canvas.innerHTML = `${bands}${bg}${html}${boons}<div class="ruler" style="width:${width}px">${ruler}</div>${t0 < 0 ? `<div class="zero" style="left:${x(0).toFixed(1)}px" title="${esc(t('First hit of the fight'))}"></div>` : ''}<div class="vline" id="rotLine" hidden></div><div class="vread" id="rotRead" hidden></div>`;
  refocus(fk);
  if (atEnd) stopGlide();
  if (atEnd) box.scrollLeft = box.scrollWidth;
  else if (!keepScroll) box.scrollLeft = prevScroll;
  const used = list.filter((c) => !c.cancelled).length;
  const notes = [t('{n} skill uses', { n: used.toLocaleString() })];
  if (procs && !rot.procs) notes.push(t('{n} passive procs hidden', { n: procs.toLocaleString() }));
  if (rot.dps && peak.v > 0) notes.push(t('Average DPS: {v}', { v: fmtNum(vals[vals.length - 1] || 0, nf()) }));
  if (S?.rotStagger) notes.push(showStag ? t('Stagger (5 s) at its highest: {v} at {at} (an estimate)', { v: fmtNum(speak.v, 'full'), at: fmtTime(speak.i * 1000) }) : t('No stagger from this player in this fight'));
  $('rotNote').textContent = notes.join(' · ');
  const kIcon = rotKeyIcon();
  if (kIcon) rotTrackEl(kIcon);
  else if (rot.pointer) rotTrack(rot.pointer);
  fitWindow();
}

function boonLane(R, x, t0) {
  const all = R.boons || [];
  const size = ROT_ICON;
  const pad = 7;
  const ends = [];
  let icons = '';
  all.forEach((b, i) => {
    const early = b.t < t0;
    const left = early ? x(t0) + 2 : x(b.t) - size / 2;
    let r = 0;
    while (r < ends.length && r < ROT_FEW && left < ends[r] + 2) r++;
    if (r >= ROT_FEW) { r = 0; for (let k = 1; k < ROT_FEW; k++) if (ends[k] < ends[r]) r = k; }
    ends[r] = left + size;
    icons += `<button class="bicon${b.mantra ? ' mantra' : ''}${early ? ' early' : ''}" data-b="${i}" data-f="${esc(`${b.code}@${b.t}@${b.by}`)}" aria-label="${esc(b.name || '')}" style="left:${left.toFixed(1)}px;top:${pad + r * (size + 3)}px;width:${size}px;height:${size}px;--c:${DM.classInfo(b.byCls).color}">${skillIcon(b.icon, b.name)}</button>`;
  });
  const h = pad * 2 + Math.max(1, ends.length) * (size + 3) - 3;
  const note = all.length ? '' : `<span class="bnone" style="left:${(x(Math.max(0, t0)) + 8).toFixed(1)}px;top:${pad + 8}px">${esc(t('Nothing from the rest of the party on {name} in this fight', { name: D?.name || '' }))}</span>`;
  return `<div class="lane boons" style="height:${h}px"><span class="lname" style="height:${h}px">${esc(t('Ally boons'))}</span>${icons}${note}</div>`;
}

function boonTip(b) {
  const ci = DM.classInfo(b.byCls);
  const rows = [];
  const add = (k, v) => rows.push(`<span class="k">${esc(t(k))}</span><span class="v">${v}</span>`);
  const early = b.t < (rot.geom?.t0 ?? -Infinity);
  const dur = b.dur < 0 ? t('until removed') : b.dur > 0 ? t('for {s} s', { s: secs(b.dur) }) : '';
  add('Used at', `${esc(early ? t('before the pull') : fmtClock(b.t))}${dur ? ` <span class="muted">(${esc(dur)})</span>` : ''}`);
  const note = upBlock(add, b.code, `${esc(b.fromYou ? t('you') : b.byName || t('a party member'))} <span class="muted">(${esc(t(ci.name))})</span>`);
  const sub = b.fromYou ? (b.mantra ? 'Mantra · from you' : 'Effect from you') : b.mantra ? 'Mantra · from an ally' : 'Effect from an ally';
  const what = b.text ? `<div class="ds"><div>${esc(b.text)}</div></div>` : '';
  return `<div class="th">${skillIcon(b.icon, b.name)}<div><div class="nm">${esc(b.name)}</div><div class="sub">${esc(t(sub))}</div></div></div><div class="tb">${rows.join('')}${note}</div>${what}`;
}

function fitWindow() {
  const b = $('body');
  const need = b.scrollHeight - b.clientHeight;
  if (need > 2) api.invoke('details-fit', need).catch(() => {});
}

function dpsSeries() {
  const src = D?.series || [];
  const n = Math.max(src.length, Math.ceil((D?.enc?.duration || 0) / 1000));
  const vals = [];
  let acc = 0;
  const secs = D?.enc?.duration > 0 ? D.enc.duration / 1000 : Infinity;
  for (let i = 0; i < n; i++) {
    acc += src[i] || 0;
    vals.push(acc / Math.min(i + 1, secs));
  }
  return vals;
}
function staggerSeries() {
  const src = D?.staggerSeries || [];
  const n = Math.max(src.length, Math.ceil((D?.enc?.duration || 0) / 1000));
  const breaks = (D?.breaks || []).map((b) => [b.t / 1000, (b.t + b.len) / 1000]);
  const vals = [];
  for (let i = 0; i < n; i++) {
    const mid = i + 0.5;
    if (breaks.some(([a, z]) => mid >= a && mid < z)) { vals.push(0); continue; }
    let from = i - 4;
    for (const [, z] of breaks) if (z <= mid) from = Math.max(from, Math.floor(z));
    let acc = 0;
    for (let j = Math.max(0, from); j <= i; j++) acc += src[j] || 0;
    vals.push(acc);
  }
  return vals;
}
function dpsAt(vals, tm) {
  if (!vals.length || tm < 0 || tm > vals.length * 1000) return null;
  const f = (tm - 500) / 1000;
  if (f <= 0) return vals[0];
  const i = Math.floor(f);
  return i >= vals.length - 1 ? vals[vals.length - 1] : vals[i] + (vals[i + 1] - vals[i]) * (f - i);
}

function rotTrack(pt, own = null) {
  const box = $('rot');
  const g = rot.geom;
  if (!box || !g || !$('rotLine')) return;
  const br = box.getBoundingClientRect();
  if (pt.x < br.left || pt.x >= br.right || pt.y < br.top || pt.y >= br.bottom) { rotUntrack(); return; }
  const under = own || document.elementFromPoint(pt.x, pt.y);
  const bel = under?.closest?.('#rot .bicon');
  const boon = bel && rot.data?.boons?.[Number(bel.dataset.b)];
  if (boon) {
    rotLineAt(boon.t < g.t0 ? null : boon.t, true);
    const tip = $('tip');
    const id = `b${bel.dataset.b}`;
    if (tip.dataset.i !== id || tip.hidden) {
      tip.dataset.i = id;
      tip.classList.add('rich');
      tip.innerHTML = boonTip(boon);
      tip.hidden = false;
    }
    placeTipBeside(bel.getBoundingClientRect());
    return;
  }
  const el = under?.closest?.('#rot .cast');
  const c = el && rot.data?.casts[Number(el.dataset.i)];
  if (c) {
    rotLineAt(c.t, true);
    const tip = $('tip');
    if (tip.dataset.i !== el.dataset.i || tip.hidden) {
      tip.dataset.i = el.dataset.i;
      tip.classList.add('rich');
      tip.innerHTML = rotTip(c);
      tip.hidden = false;
    }
    placeTipBeside(el.getBoundingClientRect());
    return;
  }
  hideTip();
  const px = pt.x - $('rotCanvas').getBoundingClientRect().left;
  if (pt.x - br.left < g.LABEL || px > g.width - 12) { rotLineAt(null); return; }
  rotLineAt(g.t0 + (px - g.LABEL) / g.pps, false);
}
function rotUntrack() { hideTip(); rotLineAt(null); }
function rotLineAt(tm, onIcon) {
  const line = $('rotLine');
  const read = $('rotRead');
  const dot = $('rotDot');
  const g = rot.geom;
  if (!line || !g) return;
  if (tm == null || tm > g.end) { line.hidden = true; read.hidden = true; dot?.setAttribute('visibility', 'hidden'); $('rotSDot')?.setAttribute('visibility', 'hidden'); rulerMakeRoom(null); return; }
  const px = g.x(tm);
  line.style.left = `${px.toFixed(1)}px`;
  line.hidden = false;
  const v = dpsAt(g.vals, tm);
  if (dot) {
    if (v == null) dot.setAttribute('visibility', 'hidden');
    else { dot.setAttribute('cx', px.toFixed(1)); dot.setAttribute('cy', g.y(v).toFixed(1)); dot.setAttribute('visibility', 'visible'); }
  }
  const sv = dpsAt(g.svals || [], tm);
  const sdot = $('rotSDot');
  if (sdot) {
    if (sv == null) sdot.setAttribute('visibility', 'hidden');
    else { sdot.setAttribute('cx', px.toFixed(1)); sdot.setAttribute('cy', g.ys(sv).toFixed(1)); sdot.setAttribute('visibility', 'visible'); }
  }
  if (onIcon) { read.hidden = true; rulerMakeRoom(null); return; }
  read.textContent = [fmtClock(tm), v == null ? null : `${fmtNum(v, nf())} ${t('avg {x}', { x: t('DPS') })}`, sv == null ? null : t('{v} stagger (5 s)', { v: fmtNum(Math.round(sv), 'full') })].filter(Boolean).join(' · ');
  read.hidden = false;
  const box = $('rot');
  const left = box.scrollLeft + g.LABEL + 2;
  const right = box.scrollLeft + box.clientWidth - 4;
  const w = read.offsetWidth;
  read.style.left = `${Math.max(left, Math.min(px - w / 2, right - w)).toFixed(1)}px`;
  rulerMakeRoom(read);
}
function rulerMakeRoom(read) {
  for (const el of rot.hid || []) el.style.visibility = '';
  rot.hid = [];
  const g = rot.geom;
  const canvas = $('rotCanvas');
  if (!read || !g || !canvas) return;
  const b = read.getBoundingClientRect();
  const left = canvas.getBoundingClientRect().left;
  const at = (px) => (g.t0 + (px - left - g.LABEL) / g.pps) / 1000;
  for (let sec = Math.floor(at(b.left - 40)); sec <= Math.ceil(at(b.right + 40)); sec++) {
    if (sec % g.every) continue;
    const el = canvas.querySelector(`.ruler span[data-s="${sec}"]`);
    const r = el?.getBoundingClientRect();
    if (r && r.right > b.left - 3 && r.left < b.right + 3) { el.style.visibility = 'hidden'; rot.hid.push(el); }
  }
}

function upPct(v) {
  return v > 0 && v < 0.005 ? '<1%' : `${Math.round(v * 100)}%`;
}
function srcList(u) {
  const who = u.from.map((f) => (f.you ? t('you') : f.name || t('a party member')));
  const list = who.slice(0, 3);
  if (who.length > 3) list.push(t('{n} more', { n: who.length - 3 }));
  if (u.others) list.push(u.others === 1 ? t('1 other player') : t('{n} other players', { n: u.others }));
  return list.length > 1 ? t('{list} and {last}', { list: list.slice(0, -1).join(', '), last: list[list.length - 1] }) : list[0] || '';
}
function upBlock(add, code, from) {
  const R = rot.data;
  const them = R?.uptimes?.[code] || null;
  const mine = R?.you ? them : R?.uptimesYou?.[code] || null;
  const share = (u, none) => (u ? `<b>${upPct(u.up)}</b> <span class="muted">${esc(t('of the fight'))}</span>` : `<span class="muted">${esc(t(none))}</span>`);
  add('From', from);
  if (!R?.you) add('Total uptime on them', share(them, 'not on them'));
  if (R?.you || R?.uptimesYou) add('Total uptime on you', share(mine, 'not on you'));
  const a = them ? srcList(them) : '';
  const b = !R?.you && mine ? srcList(mine) : '';
  let note = '';
  if (a && b && a !== b) note = `${t('On them from {who}', { who: a })} · ${t('on you from {who}', { who: b })}`;
  else if (a || b) {
    const u = them || mine;
    note = u.from.length + u.others === 1 ? t('Only from {who}', { who: a || b }) : t('From {who}', { who: a || b });
  }
  return note ? `<span class="nt">${esc(note)}</span>` : '';
}
function upCode(c) {
  const R = rot.data;
  if (!R || c.cancelled) return null;
  const has = (code) => code != null && !!(R.uptimes?.[code] || R.uptimesYou?.[code]);
  const on = c.on || [];
  const ef = on.find((e) => e.self && has(e.code)) || on.find((e) => e.allies && has(e.code));
  if (ef) return ef.code;
  return !on.some((e) => e.code === c.code) && R.uptimes?.[c.code] ? c.code : null;
}

const KIND_NAMES = { damage: 'Damage skill', heal: 'Heal', buff: 'Buff / support', proc: 'Passive (triggers by itself)', item: 'Consumable', dodge: 'Dodge', basic: 'Basic attack' };
const secs = (ms) => (ms < 10000 ? (ms / 1000).toFixed(1).replace(/\.0$/, '') : String(Math.round(ms / 1000)));
function onWhom(ef) {
  const parts = [];
  if (ef.self) parts.push(t(rot.data?.you ? 'yourself' : 'themselves'));
  if (ef.allies) parts.push(...(ef.allyNames || [ef.allies === 1 ? t('1 ally') : t('{n} allies', { n: ef.allies })]));
  if (ef.enemies) parts.push(...(ef.enemyNames || [ef.enemies === 1 ? t('1 enemy') : t('{n} enemies', { n: ef.enemies })]));
  return parts.length > 1 ? t('{list} and {last}', { list: parts.slice(0, -1).join(', '), last: parts[parts.length - 1] }) : parts[0] || '';
}
function didLines(c) {
  if (c.cancelled) return [];
  const out = [];
  const num = (v) => fmtNum(v, 'full');
  if (c.dmg) out.push(c.targets > 1 ? t('Dealt {d} damage to {n} enemies', { d: num(c.dmg), n: c.targets }) : t('Dealt {d} damage', { d: num(c.dmg) }));
  if (c.dotTicks) out.push(t('{d} damage over time', { d: num(c.dot) }));
  if (c.heal) {
    if (c.item) out.push(t('Restored {h} HP', { h: num(c.heal) }));
    else out.push(c.healed > 1 ? t('Healed {n} allies for {h}', { n: c.healed, h: num(c.heal) }) : t('Healed {h}', { h: num(c.heal) }));
  }
  if (c.off?.debuffs) {
    const what = c.off.debuffs === 1 ? t('Removed 1 debuff') : t('Removed {n} debuffs', { n: c.off.debuffs });
    const who = c.off.from > 1 ? ` ${t('from {n} allies', { n: c.off.from })}` : '';
    out.push(`${what}${who}${c.off.names.length ? `: ${c.off.names.join(', ')}` : ''}`);
  }
  if (c.off?.marks) out.push((c.off.marks === 1 ? t('Used up 1 mark') : t('Used up {n} marks', { n: c.off.marks })) + (c.off.marked > 1 ? ` ${t('on {n} enemies', { n: c.off.marked })}` : ''));
  if (c.off?.stacks) out.push(c.off.stacks === 1 ? t('Used up 1 stack') : t('Used up {n} stacks', { n: c.off.stacks }));
  const nums = (c.dmg ? 1 : 0) + (c.dotTicks ? 1 : 0) + (c.heal ? 1 : 0);
  const lines = out.map((text, i) => ({ text, num: i < nums }));
  for (const ef of c.on || []) {
    const who = onWhom(ef);
    if (!who) continue;
    const dur = ef.dur < 0 ? ` ${t('until removed')}` : ef.dur > 0 ? ` ${t('for {s} s', { s: secs(ef.dur) })}` : '';
    lines.push({ text: t('Put {what} on {who}', { what: ef.name || t('its effect'), who }) + dur, about: ef.name && ef.text ? { name: ef.name, text: ef.text } : null });
  }
  return lines;
}
function rotTip(c) {
  const s = rot.data.skills[c.code] || { name: '?', icon: null, kind: 'buff', uses: 0 };
  const did = didLines(c);
  const rows = [];
  const add = (k, v) => rows.push(`<span class="k">${esc(t(k))}</span><span class="v">${v}</span>`);
  const muted = (s) => ` <span class="muted">(${esc(s)})</span>`;
  if (!c.cancelled) {
    if (c.dmg) add('Damage', `<b>${fmtNum(c.dmg, 'full')}</b>${c.targets > 1 ? muted(t('{n} enemies', { n: c.targets })) : ''}`);
    if (c.dotTicks) add('Damage over time', `${fmtNum(c.dot, 'full')}${muted(t('{n} ticks', { n: c.dotTicks }))}`);
    if (c.heal) {
      const how = [c.healed > 1 ? t('{n} allies', { n: c.healed }) : '', c.healTicks > 1 ? t('{n} ticks', { n: c.healTicks }) : ''].filter(Boolean).join(' · ');
      add(c.item ? 'Restored' : 'Healing', `<b>${fmtNum(c.heal, 'full')}</b>${how ? muted(how) : ''}`);
    }
    const kinds = [[c.crit, 'crit'], [c.back, 'back'], [c.front, 'front'], [c.double, 'double'], [c.perfect, 'perfect'], [c.parry, 'parried']].filter(([v]) => v).map(([v, n]) => `${v} ${t(n)}`);
    if (c.hits) add('Hits', esc(c.hits === 1 && kinds.length ? kinds.join(' · ') : [String(c.hits), ...kinds].join(' · ')));
    if (c.first != null) add('Landed after', `${(c.first / 1000).toFixed(2)} s`);
    if (S?.rotStagger && c.stagger) add('Stagger', `${fmtNum(c.stagger, 'full')}${muted(t('an estimate'))}`);
  }
  if (c.charge != null) add('Charged for', `${(c.charge / 1000).toFixed(2)} s`);
  add(c.cancelled ? 'Charge started at' : 'Used at', fmtClock(c.t));
  if (c.since) add('Since last skill', `${esc(fmtGap(c.since.ms))}${c.since.code != null ? muted(rot.data.skills[c.since.code]?.name || '?') : ''}`);
  const dpsThen = dpsAt(rot.geom?.vals || [], c.t);
  if (dpsThen != null) add('Average DPS so far', fmtNum(dpsThen, 'full'));
  if (S?.rotStagger && !c.cancelled) {
    const sThen = dpsAt(rot.geom?.svals || [], c.t);
    if (sThen != null) add('Stagger (last 5 s)', fmtNum(Math.round(sThen), 'full'));
  }
  const code = upCode(c);
  const note = code == null ? '' : upBlock(add, code, rot.data.you ? esc(t('you')) : `${esc(D?.name || '')} <span class="muted">(${esc(t(classInfo(D?.cls).name))})</span>`);
  const use = c.n ? ` · ${esc(t(s.stone || s.set ? 'went off {n} of {of} times' : 'cast {n} of {of}', { n: c.n, of: s.uses }))}` : '';
  const foot = c.cancelled ? `<div class="tf bad">${esc(t('Charge let go of without the skill: interrupted or cancelled'))}</div>`
    : c.noHit ? `<div class="tf bad">${esc(t('Nothing landed: interrupted, missed or out of range'))}</div>`
      : s.from ? `<div class="tf">${esc(t('Set off by {name} by itself: not a use of its own', { name: s.from }))}</div>`
        : s.stone === 'hit' ? `<div class="tf">${esc(t('Went off by itself when hit: not a use of its own'))}</div>`
        : s.stone ? `<div class="tf">${esc(t(did.length ? 'Went off by itself on an attack: not a use of its own' : 'Went off by itself on an attack: nothing of its own seen (a boss may not take its effect)'))}</div>`
        : s.set ? `<div class="tf">${esc(t('Went off by itself: an Arcana set\'s effect, not a use of its own'))}</div>`
        : !did.length && s.kind !== 'damage' ? `<div class="tf">${esc(t(s.kind === 'proc' ? 'Triggered by a passive skill' : 'No damage, healing or effect of its own seen (movement, or an effect on yourself the game doesn\'t report)'))}</div>` : '';
  const said = did.filter((l) => !l.num);
  const desc = said.length ? `<div class="td">${said.map((l) => `<div>${esc(l.text)}</div>${l.about ? `<div class="ab"><span class="fn">${esc(l.about.name)}:</span> ${esc(l.about.text)}</div>` : ''}`).join('')}</div>` : '';
  const what = s.desc && !did.some((l) => l.about?.text === s.desc) ? `<div class="ds"><div>${esc(s.desc)}</div></div>` : '';
  return `<div class="th">${skillIcon(s.icon, s.name)}<div><div class="nm">${esc(s.name)}</div><div class="sub">${esc(t(s.stone ? 'Theostone (goes off by itself)' : s.set ? 'Arcana set effect (goes off by itself)' : KIND_NAMES[s.kind] || 'Skill'))}${use}</div></div></div>${desc}<div class="tb">${rows.join('')}${note}</div>${foot}${what}`;
}

async function init() {
  S = await api.invoke('get-settings');
  applyTheme(S, { solid: true, noScale: true, rest: true });
  F = (await api.invoke('features').catch(() => null)) || F;
  if ($('tabProfile')) $('tabProfile').hidden = !F.ncProfile;
  await load();
  api.on('settings', (s) => {
    const boss = !!S?.bossOnlyDungeon;
    S = s;
    applyTheme(S, { solid: true, noScale: true, rest: true });
    if (D) render();
    if (boss !== !!s.bossOnlyDungeon) load(true).then((ok) => { if (ok && D) { resetLog(); resetRot(); render(); } });
  });
  api.on('enc-live', (id) => {
    if (!D || D.enc.id !== id) return;
    refreshNeeded = true;
    load();
    window.DMReplay?.wake?.(id);
  });
  let refreshing = false;
  setInterval(async () => {
    if (refreshNeeded && !refreshing && document.visibilityState === 'visible') {
      refreshing = true;
      const keepScroll = $('body').scrollTop;
      const requestedEnc = encId;
      const requestedKey = key;
      try {
        const loaded = await load();
        if (loaded && D && requestedEnc === encId && requestedKey === key) $('body').scrollTop = keepScroll;
      } finally { refreshing = false; }
    }
  }, 1500);
  window.addEventListener('resize', () => { if (tabName === 'timeline' || tabName === 'deaths') renderBody(); else if (tabName === 'log') drawLog(); });
  let logFrame = 0;
  $('body').addEventListener('scroll', () => {
    if (tabName !== 'log' || logFrame) return;
    logFrame = requestAnimationFrame(() => { logFrame = 0; drawLog(); });
  });
}
init();
