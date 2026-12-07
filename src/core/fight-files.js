'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const LIST_MAX = 80;
const RESUME_KEEP = 5;

function historyPlan(s = {}) {
  const mode = ['count', 'size', 'off'].includes(s.historyMode) ? s.historyMode : 'count';
  const keep = Math.max(1, Math.min(10000, Math.round(Number(s.keepFights) || 200)));
  const keepMB = Math.max(10, Math.min(5000, Math.round(Number(s.keepFightsMB) || 100)));
  const list = mode === 'off' ? 0 : mode === 'count' ? Math.min(keep, LIST_MAX) : LIST_MAX;
  return {
    mode, keep, keepMB,
    listSize: list,
    historySize: Math.max(list, RESUME_KEEP),
    save: mode !== 'off' && s.saveFights !== false,
  };
}

const KILL_EXT = '.dmkill';
function fightOf(name) {
  if (name.endsWith('.json')) return name.slice(0, -5);
  if (name.endsWith(KILL_EXT)) return name.slice(0, -KILL_EXT.length).replace(/ \(\d+\)$/, '');
  return null;
}

async function fightFiles(dir) {
  let names;
  try { names = await fs.promises.readdir(dir); } catch { return []; }
  names = names.filter((f) => fightOf(f) != null).sort();
  const sized = [];
  for (let i = 0; i < names.length; i += 64) {
    const part = await Promise.all(names.slice(i, i + 64).map(async (name) => {
      try { const st = await fs.promises.stat(path.join(dir, name)); return st.isFile() ? { name, bytes: st.size } : null; } catch { return null; }
    }));
    for (const f of part) if (f) sized.push(f);
  }
  const by = new Map();
  for (const f of sized) {
    const k = fightOf(f.name);
    let g = by.get(k);
    if (!g) { g = { name: null, bytes: 0, files: [] }; by.set(k, g); }
    g.files.push(f.name);
    g.bytes += f.bytes;
    if (f.name.endsWith('.json')) g.name = f.name;
    else if (!g.name) g.name = f.name;
  }
  return [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, g]) => g);
}

async function pruneFights(dir, plan, isCurrent = () => true) {
  const files = await fightFiles(dir);
  const del = [];
  if (plan.mode === 'count') {
    del.push(...files.slice(0, Math.max(0, files.length - plan.keep)));
  } else if (plan.mode === 'size') {
    const cap = plan.keepMB * 1024 * 1024;
    let total = files.reduce((a, f) => a + f.bytes, 0);
    for (let i = 0; i < files.length - 1 && total > cap; i++) { del.push(files[i]); total -= files[i].bytes; }
  }
  const gone = new Set();
  for (const f of del) {
    if (!plan.save || !isCurrent()) break;
    let left = 0;
    for (const n of f.files || [f.name]) { try { await fs.promises.unlink(path.join(dir, n)); } catch { left++;  } }
    if (!left) gone.add(f.name);
  }
  const left = files.filter((f) => !gone.has(f.name));
  return { deleted: [...gone], count: left.length, bytes: left.reduce((a, f) => a + f.bytes, 0) };
}

function saveFight(file, doc) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(doc), { flag: 'wx', flush: true });
    fs.renameSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch {  }
  }
}

async function fightsInfo(dir) {
  const files = await fightFiles(dir);
  return { count: files.length, bytes: files.reduce((a, f) => a + f.bytes, 0) };
}

module.exports = { historyPlan, pruneFights, fightsInfo, saveFight };
