'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILES = {
  '': ['stream-overlay.html', 'text/html; charset=utf-8'],
  'stream-overlay.css': ['stream-overlay.css', 'text/css; charset=utf-8'],
  'stream-overlay-link.js': ['stream-overlay-link.js', 'text/javascript; charset=utf-8'],
  'stream-overlay.js': ['stream-overlay.js', 'text/javascript; charset=utf-8'],
  'tokens.css': ['tokens.css', 'text/css; charset=utf-8'],
  'overlay.css': ['overlay.css', 'text/css; charset=utf-8'],
  'overlay.js': ['overlay.js', 'text/javascript; charset=utf-8'],
  'common.js': ['common.js', 'text/javascript; charset=utf-8'],
  'i18n.js': ['i18n.js', 'text/javascript; charset=utf-8'],
};
const PIECES = ['tracker', 'characters', 'abyss'];
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', webp: 'image/webp', png: 'image/png' };
const PIECE_FILES = new Set([
  'stream-piece.css', 'stream-piece.js', 'embed.js', 'tokens.css', 'i18n.js', 'common.js', 'tip.js',
  'tracker.html', 'tracker.css', 'tracker.js',
  'characters.html', 'characters.css', 'characters.js', 'currencies.js',
  'abyss.html', 'abyss.css', 'abyss.js',
]);
const ASSET_DIRS = new Set(['bosses', 'items', 'currency', 'events']);
const DEFAULT_PORT = 28920;
const MAX_CLIENTS = 16;
const MAX_BUFFERED = 4 << 20;
const KEY_RE = /^[0-9a-f]{32}$/;
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'";
const PIECE_CSP = `${CSP}; frame-src 'self'`;

function newKey() {
  return crypto.randomBytes(16).toString('hex');
}

function publicSettings(s) {
  const { bounds, streamOverlayKey, streamOverlayPort, ...rest } = s || {};
  return rest;
}

function frame(ch, data) {
  return `data: ${JSON.stringify({ ch, data })}\n\n`;
}

function sameKey(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

class StreamOverlayServer {
  constructor({ dir, log = () => {} }) {
    this.dir = dir;
    this.log = log;
    this.server = null;
    this.port = 0;
    this.key = '';
    this.clients = new Set();
    this.files = new Map();
    this.timer = null;
    this.lifecycle = Promise.resolve();
    this.state = { settings: null, snapshot: null, locales: [], layer: null, version: '' };
  }

  get running() { return !!this.server; }
  get url() { return this.server ? `http://127.0.0.1:${this.port}/${this.key}/` : ''; }

  start(key, port) {
    const run = this.lifecycle.then(() => this._start(key, port));
    this.lifecycle = run.catch(() => {});
    return run;
  }

  async _start(key, port) {
    if (!KEY_RE.test(String(key))) throw new Error('Invalid Stream Overlay key.');
    if (this.server && this.key === key) return this.url;
    await this._stop();
    const tries = [];
    if (Number.isInteger(port) && (port === 0 || (port >= 1024 && port <= 65535))) tries.push(port);
    for (let p = DEFAULT_PORT; p < DEFAULT_PORT + 10; p++) if (!tries.includes(p)) tries.push(p);
    let last = null;
    for (const p of tries) {
      try {
        this.server = await this._listen(p);
        this.port = this.server.address().port;
        this.key = key;
        this.timer = setInterval(() => this._write(': keep-alive\n\n'), 15000);
        this.timer.unref?.();
        return this.url;
      } catch (e) {
        last = e;
        if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') break;
      }
    }
    throw new Error(`The Stream Overlay could not start (${last?.code || last?.message || 'no free port'}).`);
  }

  _listen(port) {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        try { this._handle(req, res); } catch (e) { this.log(`stream overlay: ${e.message}`); try { res.destroy(); } catch {  } }
      });
      server.once('error', reject);
      server.listen({ port, host: '127.0.0.1', exclusive: true }, () => { server.off('error', reject); server.on('error', (e) => this.log(`stream overlay: ${e.message}`)); resolve(server); });
    });
  }

  stop() {
    const run = this.lifecycle.then(() => this._stop());
    this.lifecycle = run.catch(() => {});
    return run;
  }

  async _stop() {
    clearInterval(this.timer);
    this.timer = null;
    for (const c of this.clients) { try { c.end(); } catch {  } }
    this.clients.clear();
    const s = this.server;
    this.server = null;
    this.port = 0;
    if (s) await new Promise((resolve) => { s.close(() => resolve()); s.closeAllConnections?.(); });
  }

  push(ch, data) {
    this.state[ch] = data;
    if (this.clients.size) this._write(frame(ch, data));
  }

  _write(text) {
    for (const c of this.clients) {
      if (c.writableLength > MAX_BUFFERED) { this.clients.delete(c); c.destroy(); continue; }
      c.write(text);
    }
  }

  _deny(res, code) {
    res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(String(code));
  }

  _handle(req, res) {
    const host = String(req.headers.host || '').toLowerCase();
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) return this._deny(res, 403);
    if (req.method !== 'GET' && req.method !== 'HEAD') return this._deny(res, 405);
    let url;
    try { url = new URL(req.url, `http://127.0.0.1:${this.port}`); } catch { return this._deny(res, 400); }
    const p = /^\/([0-9a-f]{32})\/(?:([a-z]+)(\/?)|src\/renderer\/([a-z0-9-]+\.(?:html|css|js))|assets\/([a-z]+)\/([A-Za-z0-9_-]+\.(?:webp|png)))$/.exec(url.pathname);
    if (p && (p[2] === undefined || PIECES.includes(p[2]))) {
      if (!sameKey(p[1], this.key)) return this._deny(res, 404);
      if (p[2] !== undefined) {
        if (!p[3]) { res.writeHead(301, { Location: `/${this.key}/${p[2]}/${url.search}`, 'Cache-Control': 'no-store' }); return res.end(); }
        return this._send(req, res, this._file('stream-piece.html'), TYPES.html, PIECE_CSP);
      }
      if (p[4] !== undefined) {
        if (!PIECE_FILES.has(p[4])) return this._deny(res, 404);
        return this._send(req, res, this._file(p[4]), TYPES[p[4].split('.').pop()], PIECE_CSP);
      }
      if (!ASSET_DIRS.has(p[5])) return this._deny(res, 404);
      return this._send(req, res, this._asset(p[5], p[6]), TYPES[p[6].split('.').pop()], PIECE_CSP);
    }
    const m = /^\/([0-9a-f]{32})(\/[a-z0-9.-]*)?$/.exec(url.pathname);
    if (!m || !sameKey(m[1], this.key)) return this._deny(res, 404);
    if (m[2] === undefined) {
      res.writeHead(301, { Location: `/${this.key}/${url.search}`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    const name = m[2].slice(1);
    if (name === 'events') return this._events(req, res);
    const f = FILES[name];
    const body = f && this._file(f[0]);
    if (!body) return this._deny(res, 404);
    res.writeHead(200, {
      'Content-Type': f[1], 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': CSP,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  _send(req, res, body, type, csp) {
    if (!body || !type) return this._deny(res, 404);
    res.writeHead(200, {
      'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': csp,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  _asset(dir, name) {
    const key = `assets/${dir}/${name}`;
    if (!this.files.has(key)) {
      try { this.files.set(key, fs.readFileSync(path.join(this.dir, '..', '..', 'assets', dir, name))); } catch { return null; }
      if (this.files.size > 600) this.files.delete(this.files.keys().next().value);
    }
    return this.files.get(key);
  }

  _file(name) {
    if (!this.files.has(name)) {
      try { this.files.set(name, fs.readFileSync(path.join(this.dir, name))); } catch { return null; }
    }
    return this.files.get(name);
  }

  _events(req, res) {
    if (req.method !== 'GET') return this._deny(res, 405);
    if (this.clients.size >= MAX_CLIENTS) return this._deny(res, 503);
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Connection: 'keep-alive' });
    res.write('retry: 2000\n\n' + frame('hello', this.state));
    this.clients.add(res);
    const drop = () => this.clients.delete(res);
    req.on('close', drop);
    res.on('close', drop);
  }
}

module.exports = { StreamOverlayServer, publicSettings, newKey };
