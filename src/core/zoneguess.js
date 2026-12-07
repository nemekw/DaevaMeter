'use strict';

const MIN = 3;
const FRESH_MS = 300000;

function zonesOfCodes(mapData, petSpots) {
  const idx = new Map();
  const add = (code, zone) => {
    const c = Number(code), z = Number(zone);
    if (!Number.isInteger(c) || c <= 0 || !Number.isInteger(z) || z <= 0) return;
    let s = idx.get(c);
    if (!s) idx.set(c, s = new Set());
    s.add(z);
  };
  for (const kind of Object.values(mapData?.kinds || {})) {
    for (const [zone, o] of Object.entries(kind || {})) {
      const e = Array.isArray(o?.e) ? o.e : [];
      for (let i = 6; i < e.length; i += 7) add(e[i], zone);
    }
  }
  for (const [code, zones] of Object.entries(petSpots?.spots || {})) for (const zone of Object.keys(zones || {})) add(code, zone);
  return idx;
}

function guessZone(mobs, index, now) {
  const own = new Map();
  for (const m of mobs) {
    if (!m || !m.code || !(now - Math.max(m.spawnAt || 0, m.hpAt || 0) < FRESH_MS)) continue;
    const zs = index.get(m.code);
    if (!zs || zs.size !== 1) continue;
    const [z] = zs;
    let s = own.get(z);
    if (!s) own.set(z, s = new Set());
    s.add(m.code);
  }
  if (own.size !== 1) return 0;
  const [[zone, codes]] = own;
  return codes.size >= MIN ? zone : 0;
}

module.exports = { zonesOfCodes, guessZone };
