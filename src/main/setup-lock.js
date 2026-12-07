'use strict';
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'setup-running.json';
const MAX_AGE_MS = 15 * 60 * 1000;

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function setupRunning(dir, { now = Date.now(), alive = processAlive } = {}) {
  let lock;
  try { lock = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')); } catch { return false; }
  const pid = Number(lock?.pid);
  const at = Number(lock?.startedAt);
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid || !Number.isFinite(at)) return false;
  if (now - at > MAX_AGE_MS || at - now > 60000) return false;
  return alive(pid);
}

module.exports = { setupRunning };
