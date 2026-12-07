'use strict';
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { spawn } = require('node:child_process');
const { NPCAP } = require('../shared/npcap');

const HOSTS = new Set(['npcap.com', 'www.npcap.com']);

function npcapInstalled(env = process.env) {
  const sys = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows';
  return fs.existsSync(path.win32.join(sys, 'System32', 'Npcap', 'wpcap.dll'));
}

function get(url, { signal, redirects = 3 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { reject(new Error('bad download address')); return; }
    if (u.protocol !== 'https:' || !HOSTS.has(u.hostname) || u.username || u.password) { reject(new Error('unexpected download address')); return; }
    const req = https.get(u, { signal, minVersion: 'TLSv1.2', timeout: 20000, headers: { 'User-Agent': 'DaevaMeter' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, u).href; } catch { reject(new Error('bad redirect')); return; }
        resolve(get(next, { signal, redirects: redirects - 1 }));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`npcap.com answered ${res.statusCode}`)); return; }
      resolve(res);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('the download stalled')));
  });
}

async function download({ dir, fetch = get, onProgress = () => {}, timeoutMs = 5 * 60000, expected = NPCAP }) {
  const NPCAP = expected;
  const file = path.join(dir, `npcap-${NPCAP.version}-${crypto.randomBytes(6).toString('hex')}.exe`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  try {
    const res = await fetch(NPCAP.url, { signal: controller.signal });
    const declared = Number(res.headers?.['content-length']);
    if (declared && declared !== NPCAP.size) throw new Error(`the download isn't the Npcap ${NPCAP.version} installer (wrong size)`);
    const check = new Transform({
      transform(chunk, _enc, cb) {
        bytes += chunk.length;
        if (bytes > NPCAP.size) { cb(new Error(`the download isn't the Npcap ${NPCAP.version} installer (too big)`)); return; }
        hash.update(chunk);
        onProgress(bytes / NPCAP.size);
        cb(null, chunk);
      },
    });
    await pipeline(res, check, fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal: controller.signal });
    if (bytes !== NPCAP.size || hash.digest('hex') !== NPCAP.sha256) {
      throw new Error(`the download isn't the Npcap ${NPCAP.version} installer DaevaMeter is tested with (checksum mismatch)`);
    }
    return file;
  } catch (e) {
    try { fs.unlinkSync(file); } catch {  }
    throw controller.signal.aborted && !/installer/.test(e.message) ? new Error('the download took too long') : e;
  } finally {
    clearTimeout(timer);
  }
}

function runInstaller(file, { spawnImpl = spawn } = {}) {
  return new Promise((resolve) => {
    const env = { ...process.env, DAEVAMETER_NPCAP: file };
    const cmd = '$p = Start-Process -FilePath $env:DAEVAMETER_NPCAP -Verb RunAs -Wait -PassThru; exit $p.ExitCode';
    let child;
    try {
      child = spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', cmd], { windowsHide: true, stdio: 'ignore', env });
    } catch { resolve(null); return; }
    child.on('error', () => resolve(null));
    child.on('exit', (code) => resolve(code));
  });
}

class NpcapInstaller {
  constructor({ dir, onState = () => {}, installed = npcapInstalled, fetch = get, spawnImpl = spawn, openPage = () => {}, expected = NPCAP }) {
    Object.assign(this, { dir, onState, installed, fetch, spawnImpl, openPage, expected });
    this.job = null;
  }
  run() {
    if (!this.job) this.job = this._run().finally(() => { this.job = null; });
    return this.job;
  }
  async _run() {
    const state = (s) => { try { this.onState({ version: this.expected.version, ...s }); } catch {  } };
    let file = null;
    try {
      let shown = -1;
      state({ phase: 'download', progress: 0 });
      file = await download({
        dir: this.dir,
        fetch: this.fetch,
        expected: this.expected,
        onProgress: (f) => { const pct = Math.floor(f * 100); if (pct !== shown) { shown = pct; state({ phase: 'download', progress: f }); } },
      });
      state({ phase: 'install' });
      const code = await runInstaller(file, { spawnImpl: this.spawnImpl });
      const ok = this.installed();
      state({ phase: ok ? 'done' : 'cancelled', code });
      return { ok, code };
    } catch (e) {
      state({ phase: 'error', error: e.message });
      try { this.openPage(); } catch {  }
      return { ok: false, error: e.message };
    } finally {
      if (file) setTimeout(() => fs.unlink(file, () => {}), 15000).unref?.();
    }
  }
}

module.exports = { NpcapInstaller };
