'use strict';

const { displayFor, screenOf } = require('./ring-screens');

const isRect = (r) => !!r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0;
const rectOf = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
const samePlace = (a, b) => isRect(a) && isRect(b) && a.x === b.x && a.y === b.y;
const asDisplay = (s) => ({ id: s.id, bounds: rectOf(s), scaleFactor: s.scale });

function follow(places, kept, displays) {
  const ds = Array.isArray(displays) ? displays : [];
  const was = Array.isArray(kept?.was) && kept.was.length ? kept.was.map(asDisplay) : ds;
  const moves = {}, homes = {};
  for (const [id, r] of Object.entries(places || {})) {
    if (!isRect(r)) continue;
    const h = kept?.homes?.[id];
    const home = h && h.screen && samePlace(h.rect, r) ? h.screen : screenOf(displayFor(r, was));
    if (!home) continue;
    const own = home.id ? ds.find((d) => String(d.id) === String(home.id)) : null;
    if (!own) { homes[id] = { rect: rectOf(r), screen: home }; continue; }
    const scale = home.scale > 0 ? home.scale : 1;
    const alike = own.bounds.width === home.width && own.bounds.height === home.height && Math.abs((own.scaleFactor || 1) - scale) < 0.001;
    const dx = alike ? own.bounds.x - home.x : 0, dy = alike ? own.bounds.y - home.y : 0;
    const rect = dx || dy ? { x: r.x + dx, y: r.y + dy, width: r.width, height: r.height } : rectOf(r);
    if (dx || dy) moves[id] = rect;
    homes[id] = { rect, screen: screenOf(own) };
  }
  return { moves, homes, was: ds.map(screenOf) };
}

const num = (v) => Number.isFinite(v) && Math.abs(v) <= 100000;
const cleanRect = (r) => (r && typeof r === 'object' && [r.x, r.y].every(num) && [r.width, r.height].every((v) => num(v) && v > 0) ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null);
function cleanScreen(s) {
  const r = cleanRect(s);
  if (!r) return null;
  return { ...r, scale: Number.isFinite(s.scale) && s.scale > 0 && s.scale <= 10 ? Math.round(s.scale * 1000) / 1000 : 1, id: typeof s.id === 'string' && /^-?\d{1,24}$/.test(s.id) ? s.id : '' };
}
const PIECE = /^[a-zA-Z0-9]{1,16}$/;
function clean(v) {
  if (v === null) return null;
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.key !== 'string' || v.key.length > 4000) return undefined;
  const was = Array.isArray(v.was) ? v.was.slice(0, 16).map(cleanScreen).filter(Boolean) : [];
  const homes = {};
  if (v.homes && typeof v.homes === 'object' && !Array.isArray(v.homes)) {
    for (const [id, h] of Object.entries(v.homes).slice(0, 32)) {
      const rect = PIECE.test(id) ? cleanRect(h?.rect) : null;
      const screen = rect ? cleanScreen(h?.screen) : null;
      if (screen) homes[id] = { rect, screen };
    }
  }
  return { key: v.key, was, homes };
}

function homeGone(id, place, kept, displays) {
  const h = kept?.homes?.[id];
  if (!h?.screen?.id || !samePlace(h.rect, place)) return false;
  return !(displays || []).some((d) => String(d.id) === String(h.screen.id));
}

module.exports = { follow, clean, homeGone };
