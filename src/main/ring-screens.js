'use strict';

function box(r) {
  return r ? `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}×${Math.round(r.height)}` : '?';
}
const isRect = (r) => !!r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0;
const rectOf = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}
function apart(a, b) {
  const dx = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width));
  const dy = Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height));
  return Math.hypot(dx, dy);
}
function displayFor(r, displays) {
  if (!isRect(r) || !Array.isArray(displays) || !displays.length) return null;
  let best = null, most = 0;
  for (const d of displays) { const o = overlap(r, d.bounds); if (o > most) { most = o; best = d; } }
  if (best) return best;
  let near = Infinity;
  for (const d of displays) { const g = apart(r, d.bounds); if (g < near) { near = g; best = d; } }
  return best;
}
function pxOf(d, toPx) {
  let p = null;
  if (typeof toPx === 'function') { try { p = toPx(rectOf(d.bounds)); } catch { p = null; } }
  if (isRect(p)) return { x: Math.round(p.x), y: Math.round(p.y), width: Math.round(p.width), height: Math.round(p.height) };
  const s = d.scaleFactor > 0 ? d.scaleFactor : 1;
  return { x: Math.round(d.bounds.x * s), y: Math.round(d.bounds.y * s), width: Math.round(d.bounds.width * s), height: Math.round(d.bounds.height * s) };
}
function union(rs) {
  const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
  const x1 = Math.max(...rs.map((r) => r.x + r.width)), y1 = Math.max(...rs.map((r) => r.y + r.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
function layoutKey(displays) {
  return JSON.stringify((displays || []).map((d) => [String(d.id), d.bounds.x, d.bounds.y, d.bounds.width, d.bounds.height, d.scaleFactor, d.rotation || 0]));
}

function desktopArea(displays, frame, toPx) {
  if (!Array.isArray(displays) || !displays.length) return { err: 'no screens' };
  if (!isRect(frame)) return { err: 'no frame' };
  const pxs = displays.map((d) => pxOf(d, toPx));
  const px = union(pxs);
  const d = displayFor(frame, displays);
  const p = pxs[displays.indexOf(d)];
  const s = d.scaleFactor > 0 ? d.scaleFactor : 1;
  const fx = p.x + (frame.x - d.bounds.x) * s, fy = p.y + (frame.y - d.bounds.y) * s;
  return { display: { x: frame.x - (fx - px.x) / s, y: frame.y - (fy - px.y) / s, width: px.width / s, height: px.height / s }, px, d };
}

const WHOLE = 'screen:-1:0';
const SHAPE_NEAR = 0.03;
function shapeFits(thumb, want) {
  const got = Math.log(thumb.w / thumb.h);
  return Math.abs(got - want) <= 0.6 / Math.min(thumb.w, thumb.h) + 0.6 / Math.max(thumb.w, thumb.h) + 0.005;
}
function pickScreenSource(d, displays, sources) {
  if (!d) return { err: 'no screen under the frame' };
  const ds = Array.isArray(displays) ? displays : [];
  const list = (Array.isArray(sources) ? sources : []).filter((s) => s && typeof s.id === 'string' && s.id.startsWith('screen:') && s.id !== WHOLE);
  if (!list.length) return { err: 'Windows listed no screen' };
  const named = (s) => s.display_id != null && String(s.display_id) !== '';
  const byId = list.filter((s) => named(s) && String(s.display_id) === String(d.id));
  if (byId.length === 1) return { src: byId[0], by: 'its id' };
  if (list.length === 1 && ds.length <= 1) return { src: list[0], by: 'the only one' };
  const others = new Set(ds.filter((x) => x !== d).map((x) => String(x.id)));
  const open = list.filter((s) => !(named(s) && others.has(String(s.display_id))));
  if (!open.length) return { err: `none of Windows' ${list.length} screens is this one` };
  if (!open.every((s) => s.thumb && s.thumb.w > 0 && s.thumb.h > 0)) return { need: 'shape' };
  const want = Math.log(d.bounds.width / d.bounds.height);
  const fits = open.filter((s) => shapeFits(s.thumb, want));
  const alike = ds.filter((x) => Math.abs(Math.log(x.bounds.width / x.bounds.height) - want) <= SHAPE_NEAR).length;
  if (fits.length === 1 && alike <= 1) return { src: fits[0], by: 'its shape' };
  if (!fits.length) return { err: `none of Windows' ${list.length} screens has its shape` };
  return { err: `${Math.max(fits.length, alike)} screens of its shape, none sure` };
}

function screenOf(d) {
  return d ? { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, scale: d.scaleFactor > 0 ? d.scaleFactor : 1, id: String(d.id) } : null;
}
function frameNow(bounds, was, displays, game) {
  if (!isRect(bounds) || !was || !isRect(was) || !Array.isArray(displays) || !displays.length) return null;
  const scale = was.scale > 0 ? was.scale : 1;
  const sized = (d) => d.bounds.width === was.width && d.bounds.height === was.height && Math.abs((d.scaleFactor || 1) - scale) < 0.001;
  const still = (d) => sized(d) && d.bounds.x === was.x && d.bounds.y === was.y;
  const own = was.id ? displays.find((d) => String(d.id) === String(was.id)) : null;
  if (own && !sized(own)) return null;
  let to = null;
  if (own) to = own;
  else if (game && displays.includes(game) && sized(game)) to = game;
  else if (displays.some(still)) return { bounds: rectOf(bounds), moved: false, to: displays.find(still) };
  else {
    const c = displays.filter(sized);
    to = c.length === 1 ? c[0] : null;
  }
  if (!to) return null;
  const dx = to.bounds.x - was.x, dy = to.bounds.y - was.y;
  if (!dx && !dy) return { bounds: rectOf(bounds), moved: false, to };
  return { bounds: { x: bounds.x + dx, y: bounds.y + dy, width: bounds.width, height: bounds.height }, moved: true, to };
}

function screensLine(displays, { primary = null, game = null, frame = null, toPx = null } = {}) {
  const ds = Array.isArray(displays) ? displays : [];
  if (!ds.length) return 'none';
  const gd = game ? displayFor(game, ds) : null, fd = frame ? displayFor(frame, ds) : null;
  return ds.map((d, i) => {
    const px = pxOf(d, toPx), b = d.bounds;
    const same = px.x === b.x && px.y === b.y && px.width === b.width && px.height === b.height;
    const tags = [String(primary) === String(d.id) ? 'primary' : '', d === gd ? 'the game' : '', d === fd ? 'the frame' : ''].filter(Boolean);
    return `${i + 1}) ${d.id} at ${box(b)}, work ${box(d.workArea)}, ×${Math.round((d.scaleFactor || 1) * 1000) / 1000}${same ? '' : `, px ${box(px)}`}${tags.length ? `, ${tags.join(', ')}` : ''}`;
  }).join('; ');
}

function toPx(screen, r) {
  if (process.platform !== 'win32' || !screen || typeof screen.dipToScreenRect !== 'function') return null;
  return screen.dipToScreenRect(null, r);
}
function gameDip(screen, r) {
  if (!r || !(r.w > 0) || !(r.h > 0) || r.x <= -30000 || r.y <= -30000) return null;
  const q = { x: r.x, y: r.y, width: r.w, height: r.h };
  if (process.platform !== 'win32' || !screen || typeof screen.screenToDipRect !== 'function') return q;
  try { return screen.screenToDipRect(null, q); } catch { return null; }
}

module.exports = { box, displayFor, layoutKey, desktopArea, pickScreenSource, screenOf, frameNow, screensLine, toPx, gameDip };
