'use strict';

const fs = require('fs');
const path = require('path');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else if (!fs.existsSync(d)) fs.copyFileSync(s, d);
  }
}

function migrate(old, base, log = () => {}) {
  if (!old || path.resolve(old) === path.resolve(base) || !fs.existsSync(path.join(old, 'settings.json'))) return false;
  if (fs.existsSync(path.join(base, 'settings.json'))) return false;
  try {
    for (const d of ['fights', 'recordings']) {
      const s = path.join(old, d);
      if (!fs.existsSync(s)) continue;
      if (fs.existsSync(path.join(base, d))) copyDir(s, path.join(base, d));
      else {
        try { fs.renameSync(s, path.join(base, d)); } catch { copyDir(s, path.join(base, d)); }
      }
    }
    for (const f of ['identity.json', 'meter.log', 'settings.json']) {
      const s = path.join(old, f);
      if (fs.existsSync(s)) fs.copyFileSync(s, path.join(base, f));
    }
  } catch (e) {
    log(`moving data from ${old} failed (will retry next start): ${e.message}`);
    return false;
  }
  log(`moved data from ${old} to ${base}`);
  return true;
}

function setupDataDir(app) {
  const old = app.getPath('userData');
  const local = process.platform === 'win32' ? process.env.LOCALAPPDATA : null;
  if (!local) return { dir: old, old: null };
  const base = path.join(local, 'DaevaMeter');
  try { fs.mkdirSync(base, { recursive: true }); } catch { return { dir: old, old: null }; }
  app.setPath('userData', base);
  app.setPath('sessionData', path.join(base, 'cache'));
  try { app.setPath('crashDumps', path.join(base, 'cache', 'Crashpad')); } catch {  }
  return { dir: base, old };
}

function migrateOldData({ dir, old }) {
  if (!old) return;
  migrate(old, dir, (m) => { try { fs.appendFileSync(path.join(dir, 'meter.log'), `${new Date().toISOString()} INFO ${m}\n`); } catch {  } });
}

module.exports = { setupDataDir, migrateOldData };
