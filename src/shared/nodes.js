'use strict';

function nodeAliases(objects) {
  const first = new Map();
  const out = new Map();
  const list = Object.entries(objects?.objects || objects || {})
    .filter(([c, o]) => /^\d+$/.test(c) && o && o.kind === 'node' && typeof o.name === 'string' && o.name)
    .map(([c, o]) => [Number(c), o])
    .sort((a, b) => a[0] - b[0]);
  for (const [code, o] of list) {
    const key = `${o.name}\u0001${o.faction || ''}\u0001${o.where || ''}`;
    if (first.has(key)) out.set(code, first.get(key));
    else first.set(key, code);
  }
  return out;
}

module.exports = { nodeAliases };
