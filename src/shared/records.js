'use strict';

const CONTENT = require('../../data/content.json');

const BY_MAP = new Map();
for (const d of CONTENT.dungeons) {
  const named = d.labels && typeof d.labels === 'object' ? d.labels : null;
  const numbered = named && Object.values(named).some((v) => /^Level \d+$/.test(String(v)));
  d.maps.forEach((m, i) => BY_MAP.set(m, { dungeon: d, level: i + 1, label: named ? (typeof named[m] === 'string' && named[m]) || (numbered ? `Map ${m}` : `Level ${i + 1}`) : `Level ${i + 1}` }));
  for (const [m, to] of Object.entries(d.same && typeof d.same === 'object' ? d.same : {})) {
    const t = BY_MAP.get(Number(to));
    if (t && !BY_MAP.has(Number(m))) BY_MAP.set(Number(m), t);
  }
}

function dungeonOfMap(mapId) {
  return BY_MAP.get(Number(mapId)) || null;
}

function mapsOf(d) {
  return [...(Array.isArray(d?.maps) ? d.maps : []), ...Object.keys(d?.same && typeof d.same === 'object' ? d.same : {}).map(Number)];
}

function dungeonOfBoss(name) {
  if (typeof name !== 'string' || !name.trim()) return null;
  const found = CONTENT.dungeons.filter((d) => bossOf(d, name));
  return found.length === 1 ? found[0] : null;
}

function bossOf(dungeon, name) {
  if (!dungeon || typeof name !== 'string') return null;
  const n = name.trim();
  for (const b of dungeon.bosses) if (b.name === n || (b.also || []).includes(n)) return b.name;
  return null;
}

module.exports = { dungeonOfMap, mapsOf, dungeonOfBoss, bossOf };
