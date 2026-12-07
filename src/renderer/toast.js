'use strict';
const { esc, applyTheme } = DM;
const api = window.meter;
const $ = (id) => document.getElementById(id);

const TTL = 9000;
const SOON_MS = 60000;
const picOf = (p) => (typeof p === 'string' && /^[a-z0-9_\-/]{1,120}\.(?:webp|png)$/i.test(p) ? `<img src="../../assets/${esc(p)}" alt="" draggable="false">` : '');
const iconOf = (n) => {
  const cls = Number.isInteger(n.cls) ? DM.CLASS_ICONS?.[n.cls] : null;
  return cls ? `<img src="${esc(cls)}" alt="${esc(DM.t(DM.classInfo(n.cls).name))}" draggable="false">` : picOf(n.pic);
};
const shown = new Map();
const EMBED = !!window.DMEmbed;
const TRACK = new URLSearchParams(location.search).get('kind') === 'track';
const SYS = new URLSearchParams(location.search).get('kind') === 'sys';
const CH = TRACK ? { toast: 'track-toast', mode: 'track-mode' } : SYS ? { toast: 'sys-toast', mode: 'sys-mode' } : { toast: 'toast', mode: 'toast-mode' };
let moving = false;
let hudOn = false;
let size = 1;
function sized(el, scale) {
  const k = Number(scale);
  if (Number.isFinite(k) && k >= 0.6 && k <= 1.6) el.style.fontSize = k === 1 ? '' : `calc(var(--fs) * var(--nk, 1) * ${k})`;
}

let audio = null;
function chime(kind, volume) {
  const v = Math.max(0, Math.min(1, Number(volume) || 0));
  if (!v) return false;
  try {
    audio ||= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    const own = globalThis.DM?.ownSound?.play(kind === 'cube' || kind === 'find' ? 'track' : kind === 'system' ? 'system' : 'notice', v, audio) || 0;
    if (own) {
      sleepAfter(Math.max(3000, own * 1000 + 800));
      return true;
    }
    const now = audio.currentTime + 0.02;
    const out = audio.createGain();
    out.gain.value = v * 0.2;
    const soft = audio.createBiquadFilter();
    soft.type = 'lowpass';
    soft.frequency.value = 2200;
    out.connect(soft);
    soft.connect(audio.destination);
    const notes = kind === 'cube' ? [[987.77, 0]] : kind === 'find' ? [[783.99, 0]] : kind === 'start' ? [[659.25, 0], [987.77, 0.17]] : kind === 'system' ? [[783.99, 0], [987.77, 0.12], [1174.66, 0.24]] : [[880, 0], [659.25, 0.19]];
    for (const [f, at] of notes) {
      for (const [mult, level] of [[1, 1], [2, 0.12]]) {
        const o = audio.createOscillator();
        o.type = 'sine';
        o.frequency.value = f * mult;
        const g = audio.createGain();
        g.gain.setValueAtTime(0.0001, now + at);
        g.gain.exponentialRampToValueAtTime(level, now + at + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, now + at + 1.1);
        o.connect(g);
        g.connect(out);
        o.start(now + at);
        o.stop(now + at + 1.2);
      }
    }
    sleepAfter(3000);
    return true;
  } catch { return false;  }
}
let audioIdle = 0;
let audioBusyUntil = 0;
function sleepAfter(ms) {
  audioBusyUntil = Math.max(audioBusyUntil, Date.now() + ms);
  clearTimeout(audioIdle);
  audioIdle = setTimeout(() => { audio?.suspend?.().catch(() => {}); }, Math.max(0, audioBusyUntil - Date.now()));
}

function words(x) {
  if (Array.isArray(x)) return x.map(words).filter(Boolean).join(' · ');
  if (x && typeof x === 'object') {
    if (typeof x.until === 'number') return leftText(x.until);
    if (typeof x.text === 'string') return x.text;
    const vals = {};
    if (x.vals && typeof x.vals === 'object') for (const [k, v] of Object.entries(x.vals)) vals[k] = typeof v === 'string' ? DM.t(v) : v && typeof v === 'object' ? words(v) : v;
    return DM.t(String(x.key || ''), vals);
  }
  return String(x ?? '');
}
const plain = (x) => words(x).replace(/\*\*(.+?)\*\*/g, '$1');
function rowOf(n) {
  const r = n.row && typeof n.row === 'object' ? n.row : null;
  return r || { name: n.title, v: '', sub: n.body };
}
function rowHtml(n) {
  const r = rowOf(n);
  let soon = false, bar = '', barW = '';
  const b = r.bar;
  if (b && Number.isFinite(b.from) && Number.isFinite(b.to) && b.to > b.from) {
    const left = b.to - Date.now();
    soon = r.soon === true && left > 0 && left <= SOON_MS;
    const f = Number.isFinite(b.f) ? Math.max(0, Math.min(1, b.f)) : Math.max(0, Math.min(1, left / (soon ? SOON_MS : b.to - b.from)));
    barW = `${(f * 100).toFixed(1)}%`;
    bar = `<i class="bar" style="width:${barW}"></i>`;
  }
  const xn = Number.isInteger(r.n) && r.n > 1 ? `<span class="xn">×${r.n}</span>` : '';
  const names = Array.isArray(r.name) ? r.name.map(plain).filter(Boolean) : [];
  const multi = names.length > 1;
  const nm = `${multi ? names.map((x, i) => `<span class="nn">${esc(x)}${i < names.length - 1 ? ' ·' : ''}</span>`).join(' ') : esc(plain(r.name))}${xn}`, v = plain(r.v), sub = plain(r.sub);
  const two = typeof r.who === 'string' && r.who !== '';
  const l2 = two ? `<b>${esc(r.who)}</b>${(() => { const rest = plain(r.l2); return rest ? ` · ${esc(rest)}` : ''; })()}` : '';
  return { soon, multi, two, parts: { nm, v, sub, barW, l2 }, html: `${bar}<span class="ic">${iconOf(n)}</span><b class="nm">${nm}</b><span class="v1">${esc(v)}</span><span class="dim">${esc(sub)}</span>${two ? `<span class="l2">${l2}</span>` : ''}` };
}
function drawRow(el, n) {
  const { soon, multi, two, html, parts } = rowHtml(n);
  const wasMulti = el.classList.contains('multi'), wasTwo = el.classList.contains('two');
  el.classList.toggle('multi', multi);
  el.classList.toggle('two', two);
  if (el.dmHtml !== html) {
    const q = (sel) => (typeof el.querySelector === 'function' ? el.querySelector(sel) : null);
    const pic = `${typeof n.pic === 'string' ? n.pic : ''}|${Number.isInteger(n.cls) ? n.cls : ''}`;
    const nm = q('.nm'), v1 = q('.v1'), dim = q('.dim'), bar = q('.bar'), l2 = q('.l2');
    if (el.dmPic === pic && !!bar === !!parts.barW && !!l2 === two && nm && v1 && dim) {
      nm.innerHTML = parts.nm; v1.textContent = parts.v; dim.textContent = parts.sub;
      if (bar) bar.style.width = parts.barW;
      if (l2) l2.innerHTML = parts.l2;
    } else el.innerHTML = html;
    el.dmHtml = html;
    el.dmPic = pic;
  }
  const was = el.classList.contains('soon');
  el.classList.toggle('soon', soon);
  if ((was !== soon || wasMulti !== multi || wasTwo !== two) && el.isConnected) sayHeight();
}
document.addEventListener('error', (e) => { const t = e.target; if (t && t.tagName === 'IMG' && t.closest?.('.toast')) t.remove(); }, true);
function leftText(until) {
  const s = Math.max(0, Math.ceil((Number(until) - Date.now()) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (v) => String(v).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(x)}` : `${m}:${p(x)}`;
}
const counts = (b) => (Array.isArray(b) ? b.some(counts) : !!b && typeof b === 'object' && (typeof b.until === 'number' || (!!b.vals && typeof b.vals === 'object' && Object.values(b.vals).some(counts))));
let countTimer = 0;
function countOn(item, n) {
  item.n = n;
  const r = rowOf(n);
  item.count = counts(r.v) || counts(r.sub) || !!(r.bar && Number.isFinite(r.bar.to));
  if (item.count && !countTimer) countTimer = setInterval(countDown, 250);
}
function countDown() {
  let any = false;
  for (const item of shown.values()) {
    if (!item.count) continue;
    any = true;
    drawRow(item.el, item.n);
  }
  if (!any) { clearInterval(countTimer); countTimer = 0; }
}

function add(n) {
  if (!n || !n.id) return;
  const old = shown.get(n.id);
  if (old) { update(n, true); return; }
  const el = document.createElement('div');
  el.className = 'toast';
  if (n.tone === 'good' || n.tone === 'bad') el.classList.add(`tone-${n.tone}`);
  el.style.setProperty('--c', /^#[0-9a-f]{6}$/i.test(n.color || '') ? n.color : 'var(--accent)');
  drawRow(el, n);
  sized(el, n.scale);
  $('stack').appendChild(el);
  const item = { el, timer: null, sticky: !!n.sticky, keep: !!n.keep };
  shown.set(n.id, item);
  countOn(item, n);
  if (item.keep) { if (!EMBED) { el.classList.add('keep'); el.dataset.id = n.id; } }
  else if (!n.sticky) item.timer = setTimeout(() => remove(n.id), Math.max(2000, Math.min(60000, Number(n.ttl) || TTL)));
  if (shown.size > (n.sys ? 6 : 4)) {
    const old = [...shown].find(([id, x]) => !x.sticky && id !== n.id);
    if (old) remove(old[0]);
  }
  if (n.sound && !EMBED && chime(n.icon === 'system' ? 'system' : ['cube', 'find', 'start'].includes(n.icon) ? n.icon : 'before', n.volume)) {
    api.invoke('sound-played', n.sys ? { from: 'system', sys: String(n.sys), name: String(n.who || '') } : { from: 'notice', id: String(n.id), title: words(n.title), body: words(n.body) }).catch(() => {});
  }
  sayHeight();
}

function update(n, again = false) {
  const item = shown.get(n.id);
  if (!item) { if (n.title != null) add({ ...n, sound: false }); return; }
  const next = { ...item.n };
  for (const k of ['title', 'body', 'row', 'pic']) if (n[k] != null) next[k] = n[k];
  countOn(item, next);
  drawRow(item.el, next);
  if (/^#[0-9a-f]{6}$/i.test(n.color || '')) item.el.style.setProperty('--c', n.color);
  if (n.tone !== undefined) for (const x of ['good', 'bad']) item.el.classList.toggle(`tone-${x}`, n.tone === x);
  if (n.scale != null) sized(item.el, n.scale);
  if (again) {
    clearTimeout(item.timer);
    item.timer = null;
    item.sticky = !!n.sticky;
    item.keep = !!n.keep;
    item.el.classList.toggle('keep', item.keep && !EMBED);
    if (item.keep) { if (!EMBED) item.el.dataset.id = n.id; }
    else if (!n.sticky) item.timer = setTimeout(() => remove(n.id), Math.max(2000, Math.min(60000, Number(n.ttl) || TTL)));
  }
  sayHeight();
}

function remove(id, said = false) {
  const item = shown.get(id);
  if (!item) return;
  shown.delete(id);
  clearTimeout(item.timer);
  if (item.keep && !said && !EMBED) api.invoke('toast-dismiss', id).catch(() => {});
  item.el.classList.add('out');
  setTimeout(() => {
    item.el.remove();
    sayHeight();
    if (!shown.size && !moving) api.invoke('toast-idle').catch(() => {});
  }, 380);
}

function setMoving(on) {
  moving = !!on;
  document.documentElement.classList.toggle('moving', moving);
  let ex = $('example');
  if (moving && !ex) {
    ex = document.createElement('div');
    ex.id = 'example';
    ex.className = 'toast example';
    ex.style.setProperty('--c', 'var(--accent)');
    ex.innerHTML = rowHtml(hudOn
      ? (TRACK
        ? { pic: 'nodes/icon_item_gather_od_l_lv2_02a.webp', row: { name: { key: 'Odyle' }, v: { key: '{m} m', vals: { m: 42 } }, sub: { key: '↑ {m} m', vals: { m: 6 } } } }
        : SYS ? { cls: 15, row: { name: { key: 'Party invitation' }, v: '', sub: '', who: 'Daeva', l2: [{ key: 'Lv {n}', vals: { n: 45 } }] } }
          : { pic: 'events/shugo-festa.png', row: { name: { key: 'Shugo Festival' }, v: '4:52', sub: '20:00', bar: { from: 0, to: Date.now() + 1, f: 0.97 } } })
      : { row: { name: { key: TRACK ? 'Tracking notices show here' : SYS ? 'System alerts show here' : 'Notices show here' }, v: '', sub: '' } }).html;
    if (hudOn) ex.style.setProperty('--c', TRACK ? '#35ce31' : SYS ? 'var(--accent)' : '#dbb557');
    sized(ex, size);
    if (hudOn) { ex.classList.add('hud'); $('stack').prepend(ex); }
    else {
      const bar = document.createElement('div');
      bar.id = 'moveBar';
      bar.className = 'move';
      bar.innerHTML = `<span>${esc(DM.t(TRACK ? 'Drag to move the tracking notices' : SYS ? 'Drag to move the system alerts' : 'Drag to move the notices'))}</span><button id="moveDone">${esc(DM.t('Done'))}</button>${TRACK ? `<span class="grip" id="moveGrip" data-tip="${esc(DM.t('Drag to make them bigger or smaller'))}">⇲</span>` : ''}`;
      $('stack').prepend(ex, bar);
      $('moveDone').onclick = () => api.invoke('toast-move', false).catch(() => {});
    }
  } else if (!moving && ex) {
    ex.remove();
    $('moveBar')?.remove();
    if (!shown.size) api.invoke('toast-idle').catch(() => {});
  }
  regionsSaid = '';
  sayHeight();
}
let regionsSaid = '';
function boxOf(e) {
  let x = 0, y = 0;
  for (let n = e; n; n = n.offsetParent) { x += n.offsetLeft || 0; y += n.offsetTop || 0; }
  return { x: Math.max(0, Math.floor(x)), y: Math.max(0, Math.floor(y)), width: Math.ceil(e.offsetWidth || 0), height: Math.ceil(e.offsetHeight || 0) };
}
function sayRegions() {
  if (EMBED) return;
  const els = moving ? [$('example'), $('moveBar')] : [...shown.values()].filter((x) => x.keep && !x.el.classList.contains('out')).map((x) => x.el);
  const rects = els.filter(Boolean).map(boxOf).filter((r) => r.width > 0 && r.height > 0);
  const key = JSON.stringify(rects);
  if (key === regionsSaid) return;
  regionsSaid = key;
  api.invoke('toast-regions', rects).catch(() => { regionsSaid = ''; });
}
let drag = null;
function dragTo(dx, dy) {
  drag.busy = true;
  api.invoke('toast-drag', { phase: 'move', dx, dy }).catch(() => {}).finally(() => {
    if (!drag) return;
    drag.busy = false;
    if (drag.next) { const [x, y] = drag.next; drag.next = null; dragTo(x, y); }
  });
}
function pressAt(x, y) {
  if (moving || EMBED || !Number.isFinite(x) || !Number.isFinite(y)) return;
  for (const [id, it] of shown) {
    if (!it.keep || it.el.classList.contains('out')) continue;
    const r = it.el.getBoundingClientRect();
    if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) { remove(id); return; }
  }
}
document.addEventListener('click', (e) => {
  if (moving || EMBED || e.button !== 0) return;
  const el = e.target.closest?.('.toast.keep');
  if (el && el.dataset.id) remove(el.dataset.id);
});
document.addEventListener('pointerdown', (e) => {
  if (!moving || hudOn || EMBED || e.button !== 0 || e.target.closest?.('#moveDone') || !e.target.closest?.('#example, #moveBar')) return;
  const grip = !!e.target.closest?.('#moveGrip');
  drag = { id: e.pointerId, x: e.screenX, y: e.screenY, busy: false, next: null, grip };
  try { document.body.setPointerCapture(e.pointerId); } catch {  }
  api.invoke('toast-drag', { phase: grip ? 'size-start' : 'start' }).catch(() => {});
  e.preventDefault();
});
function sizeTo(dx) {
  drag.busy = true;
  api.invoke('toast-drag', { phase: 'size', dx }).catch(() => {}).finally(() => {
    if (!drag) return;
    drag.busy = false;
    if (drag.next) { const [x] = drag.next; drag.next = null; sizeTo(x); }
  });
}
document.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!(e.buttons & 1)) { dragEnd(e); return; }
  const dx = e.screenX - drag.x;
  const dy = e.screenY - drag.y;
  if (drag.busy) drag.next = [dx, dy];
  else if (drag.grip) sizeTo(dx);
  else dragTo(dx, dy);
});
function dragEnd(e) {
  if (!drag || (e && e.pointerId !== drag.id)) return;
  const last = drag.next;
  const { grip, x: x0 } = drag;
  drag = null;
  if (grip) {
    const dx = e?.type === 'pointerup' && Number.isFinite(e.screenX) ? e.screenX - x0 : last ? last[0] : null;
    api.invoke('toast-drag', { phase: 'size-end', dx }).catch(() => {});
    return;
  }
  const end = () => api.invoke('toast-drag', { phase: 'end' }).catch(() => {});
  if (last) api.invoke('toast-drag', { phase: 'move', dx: last[0], dy: last[1] }).catch(() => {}).finally(end);
  else end();
}
document.addEventListener('pointerup', dragEnd);
document.addEventListener('pointercancel', dragEnd);
window.addEventListener('blur', () => dragEnd());

let heightSaid = 0;
function sayHeight() {
  requestAnimationFrame(() => {
    let h = 14;
    for (const el of document.querySelectorAll('.toast, .move')) h += el.getBoundingClientRect().height + (el.classList.contains('move') ? 16 : 0);
    h = Math.ceil(h);
    sayRegions();
    if (Math.abs(h - heightSaid) < 2) return;
    heightSaid = h;
    api.invoke('toast-size', h).catch(() => {});
  });
}

async function init() {
  await window.DMI18n?.ready;
  const bare = (s) => { document.documentElement.dataset.bare = (TRACK ? s?.trackNotices?.style : s?.events?.toastStyle) === 'text' ? '1' : '0'; };
  const sounds = TRACK ? ['notice', 'track'] : SYS ? ['system'] : ['notice', 'track', 'system'];
  try { const s = await api.invoke('get-settings'); applyTheme(s, { noScale: true }); bare(s); if (!EMBED) DM.ownSound?.want(s, sounds); } catch {  }
  api.on('settings', (s) => { applyTheme(s, { noScale: true }); bare(s); if (!EMBED) DM.ownSound?.want(s, sounds); sayHeight(); });
  const side = (at) => { if (at === 'bottom' || at === 'top') document.documentElement.dataset.at = at; };
  api.on(CH.toast, (m) => {
    if (!m || typeof m !== 'object') return;
    side(m.at);
    if (m.op === 'sound') { if (!EMBED && chime('system', m.volume)) api.invoke('sound-played', { from: 'system', sys: String(m.sys || ''), name: String(m.name || '') }).catch(() => {}); return; }
    if (m.op === 'remove') remove(m.id, true);
    else if (m.op === 'update') update(m);
    else if (m.op === 'press') pressAt(m.x, m.y);
    else add(m);
  });
  api.on(CH.mode, (m) => {
    side(m?.at);
    if (Number.isFinite(m?.scale)) { size = m.scale; const ex = $('example'); if (ex) sized(ex, size); }
    if (!!m?.hud !== hudOn) { hudOn = !!m?.hud; if (m?.move && moving) { $('example')?.remove(); $('moveBar')?.remove(); } }
    if (!!m?.move !== moving || (moving && !$('example'))) setMoving(!!m?.move); else sayHeight();
  });
  window.addEventListener('resize', () => { regionsSaid = ''; sayRegions(); });
  api.invoke('toast-ready').catch(() => {});
}
init();
