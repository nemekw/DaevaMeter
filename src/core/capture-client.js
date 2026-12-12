'use strict';

const net = require('net');
const fs = require('fs');
const zlib = require('zlib');
const { pipeline } = require('stream');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { CaptureClock } = require('./ping');

const counterMs = () => Number(process.hrtime.bigint()) / 1e6;

const MSG_HELLO = 0, MSG_SEGMENT = 1, MSG_LOG = 2, MSG_STATUS = 3, MSG_WINDOW = 4, MSG_FOCUS = 5, MSG_CLICK = 6, MSG_CURSOR = 7, MSG_FPS = 8;
const CMD_WATCH_CLICKS = 10, CMD_WATCH_CURSOR = 11, CMD_WATCH_FPS = 12;

function ipString(b, v) {
  if (v === 4) return `${b[0]}.${b[1]}.${b[2]}.${b[3]}`;
  const parts = [];
  for (let i = 0; i < 16; i += 2) parts.push(((b[i] << 8) | b[i + 1]).toString(16));
  return parts.join(':');
}

const CAPTURE_MODES = ['auto', 'npcap', 'raw'];

function decodeSegment(body) {
  if (body.length < 29 || ![4, 6].includes(body[11]) || body.length < (body[11] === 6 ? 53 : 29)) throw new Error('invalid capture segment');
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let p = 0;
  const ts = dv.getFloat64(p, true); p += 8;
  if (!Number.isFinite(ts) || ts < 0) throw new Error('invalid capture timestamp');
  const dev = dv.getUint16(p, true); p += 2;
  const loop = body[p++] === 1;
  const v = body[p++];
  const n = v === 6 ? 16 : 4;
  const srcIp = ipString(body.subarray(p, p + n), v); p += n;
  const dstIp = ipString(body.subarray(p, p + n), v); p += n;
  const sport = dv.getUint16(p, true); p += 2;
  const dport = dv.getUint16(p, true); p += 2;
  const seq = dv.getUint32(p, true); p += 4;
  const flags = body[p++];
  return { ts, dev, loop, srcIp, dstIp, sport, dport, seq, flags, payload: body.subarray(p) };
}

class MessageReader {
  constructor(onMessage) {
    this.onMessage = onMessage;
    this.buf = Buffer.alloc(0);
  }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    let p = 0;
    while (this.buf.length - p >= 5) {
      const len = this.buf.readUInt32LE(p);
      if (len < 1 || len > 1 << 22) throw new Error('corrupt capture stream');
      if (this.buf.length - p < 4 + len) break;
      const type = this.buf[p + 4];
      const body = this.buf.subarray(p + 5, p + 4 + len);
      this.onMessage(type, body, this.buf.subarray(p, p + 4 + len));
      p += 4 + len;
    }
    this.buf = p === this.buf.length ? Buffer.alloc(0) : Buffer.from(this.buf.subarray(p));
  }
}

class CaptureClient {
  constructor(o) {
    this.o = o;
    this.server = null;
    this.child = null;
    this.sock = null;
    this.token = crypto.randomBytes(16).toString('hex');
    this.recorder = null;
    this.connected = false;
    this.skew = null;
    this.clock = new CaptureClock();
    this.opts = null;
    this.restartTimer = null;
    this.restarts = 0;
    this.connectedAt = 0;
    this.sockets = new Set();
    this.want = { clicks: false, cursor: false, fps: false };
  }

  _scheduleRestart() {
    if (this.stopping || this.restartTimer || !this.opts) return;
    if (this.opts.elevate) {
      if (this.opts.fallback) this._fallBack('the capture helper (admin) stopped');
      return;
    }
    const stable = this.connectedAt && Date.now() - this.connectedAt > 60000;
    this.connectedAt = 0;
    if (stable) this.restarts = 0;
    const delay = [3000, 10000, 30000, 60000][Math.min(this.restarts, 3)];
    this.restarts++;
    this.o.onLog('warn', `capture helper stopped; restarting in ${delay / 1000}s`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start(this.opts).catch((e) => this.o.onStatus({ error: `cannot restart capture helper: ${e.message}` }));
    }, delay);
  }

  now() {
    return Date.now() - (this.skew ?? 0);
  }

  _fallBack(why) {
    if (this.stopping || this.restartTimer || !this.opts?.fallback) return;
    const { mode } = this.opts;
    this.o.onLog('warn', `${why}; capturing without admin rights`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start({ mode, elevate: false }).catch((e) => this.o.onStatus({ error: `cannot start capture helper: ${e.message}` }));
    }, 500);
  }

  start(o) {
    return this._inTurn(() => this._start(o));
  }

  _inTurn(fn) {
    const run = (this._turn || Promise.resolve()).then(fn, fn);
    this._turn = run.catch(() => {});
    return run;
  }

  async _start({ mode = 'auto', elevate = false, fallback = false } = {}) {
    if (!CAPTURE_MODES.includes(mode)) mode = 'auto';
    await this._stop({ restart: true });
    this.opts = { mode, elevate, fallback };
    this.server = net.createServer((sock) => this._accept(sock));
    this.token = crypto.randomBytes(16).toString('hex');
    const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\DaevaMeter-' + crypto.randomBytes(16).toString('hex') : null;
    await new Promise((res, rej) => { this.server.once('error', rej); if (pipe) this.server.listen(pipe, res); else this.server.listen(0, '127.0.0.1', res); });
    const port = pipe ? 0 : this.server.address().port;
    this.port = port;
    if (this.o.onPort) this.o.onPort(port);
    const args = ['--connect', pipe || `127.0.0.1:${port}`, '--token', this.token, '--mode', mode];
    if (!fs.existsSync(this.o.exe)) {
      this.o.onStatus({ error: `capture helper missing: ${this.o.exe}` });
      return;
    }
    let child;
    if (elevate && process.platform === 'win32') {
      if (!args.every((a) => /^[A-Za-z0-9_.:\\-]+$/.test(a))) throw new Error('unexpected capture helper argument');
      const env = { ...process.env, DAEVAMETER_HELPER: this.o.exe, DAEVAMETER_HELPER_ARGS: args.join(' ') };
      const cmd = 'Start-Process -FilePath $env:DAEVAMETER_HELPER -ArgumentList $env:DAEVAMETER_HELPER_ARGS -Verb RunAs -WindowStyle Hidden';
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', cmd], { windowsHide: true, stdio: 'ignore', env });
      child.on('exit', (code) => {
        if (this.child !== child || !code || this.connected) return;
        this.o.onStatus({ error: 'capture as admin was not started (the Windows prompt was cancelled?)' });
        this._fallBack('capture as admin was not started');
      });
      const waited = setTimeout(() => {
        if (this.child !== child || this.connected) return;
        this.o.onStatus({ error: 'capture as admin did not start' });
        this._fallBack('capture as admin did not start');
      }, 60000);
      waited.unref?.();
    } else {
      child = spawn(this.o.exe, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      child.stderr?.on('data', (d) => this.o.onLog('error', String(d).trim()));
      child.on('exit', (code) => {
        if (this.child !== child) return;
        if (!this.connected) {
          this.o.onStatus({ error: `capture helper exited (code ${code})` });
          this._scheduleRestart();
        }
      });
    }
    this.child = child;
    child.on('error', (e) => {
      if (this.child !== child) return;
      this.o.onStatus({ error: `cannot start capture helper: ${e.message}` });
      this._scheduleRestart();
    });
  }

  _accept(sock) {
    if (this.sockets.size >= 4) { sock.destroy(); return; }
    this.sockets.add(sock);
    sock.setTimeout(5000, () => sock.destroy());
    let authed = false;
    sock.setNoDelay(true);
    const reader = new MessageReader((type, body, raw) => {
      if (!authed) {
        if (type === MSG_HELLO && body.toString() === this.token) {
          authed = true;
          sock.setTimeout(0);
          this.connected = true;
          this.connectedAt = Date.now();
          if (this.sock && this.sock !== sock) this.sock.destroy();
          this.sock = sock;
          this.clock.reset();
          this.skew = null;
          if (this.want.clicks) this.command(CMD_WATCH_CLICKS, Buffer.from([1]));
          if (this.want.cursor) this.command(CMD_WATCH_CURSOR, Buffer.from([1]));
          if (this.want.fps) this.command(CMD_WATCH_FPS, Buffer.from([1]));
          return;
        }
        sock.destroy();
        return;
      }
      if (type === MSG_SEGMENT) {
        const seg = decodeSegment(body);
        this.clock.observe(seg.ts, counterMs());
        const s = Date.now() - seg.ts;
        if (this.skew === null || s < this.skew || s - this.skew > 5000) this.skew = s;
        else this.skew += (s - this.skew) * 0.002;
        this.o.onSegment(seg, raw);
      } else if (type === MSG_STATUS) {
        this.o.onStatus(JSON.parse(body.toString()));
      } else if (type === MSG_LOG) {
        const m = JSON.parse(body.toString());
        this.o.onLog(m.level, m.msg);
      } else if (type === MSG_WINDOW) {
        this.o.onWindow(JSON.parse(body.toString()));
      } else if (type === MSG_FOCUS) {
        this.o.onFocus?.(JSON.parse(body.toString()));
      } else if (type === MSG_CLICK) {
        this.o.onClick?.(JSON.parse(body.toString()));
      } else if (type === MSG_CURSOR) {
        this.o.onCursor?.(JSON.parse(body.toString()));
      } else if (type === MSG_FPS) {
        this.o.onFps?.(JSON.parse(body.toString()));
      }
    });
    sock.on('data', (d) => {
      try { reader.push(d); } catch (e) { this.o.onLog('error', e.message); sock.destroy(); }
    });
    sock.on('close', () => {
      this.sockets.delete(sock);
      if (this.sock === sock) {
        this.sock = null;
        this.connected = false;
        this.o.onStatus({ error: 'capture helper disconnected' });
        this._scheduleRestart();
      }
    });
    sock.on('error', () => {});
  }

  startRecording(file) {
    this.stopRecording();
    const out = fs.createWriteStream(file, { flags: 'wx' });
    const recorder = zlib.createGzip({ level: 6 });
    this.recorder = recorder;
    const done = new Promise((resolve) => {
      pipeline(recorder, out, (e) => {
        if (e) {
          if (this.recorder === recorder) this.recorder = null;
          this.o.onLog('error', 'Recording stopped: ' + e.message);
          this.o.onStatus({ recording: false });
        }
        resolve();
      });
    });
    (this.writing ||= new Set()).add(done);
    done.then(() => this.writing.delete(done));
    recorder.dmDone = done;
    recorder.on('error', () => {});
    out.on('error', () => {});
    this.recorder.write(Buffer.from('DMCAP1\n'));
    this.recordedBytes = 0;
    return file;
  }

  record(raw) {
    if (!this.recorder) return;
    this.recordedBytes += raw.length;
    if (this.recorder.writableLength > 8 * 1024 * 1024) { this.stopRecording(); this.o.onLog('warn', 'Recording stopped because the disk could not keep up.'); return; }
    if (this.recordedBytes > 400 * 1024 * 1024) { this.stopRecording(); return; }
    this.recorder.write(Buffer.from(raw));
  }

  command(type, body = Buffer.alloc(0)) {
    if (!this.sock || !this.connected) return;
    const h = Buffer.alloc(5);
    h.writeUInt32LE(body.length + 1, 0);
    h[4] = type;
    this.sock.write(Buffer.concat([h, body]));
  }

  watchClicks(on) {
    this.want.clicks = !!on;
    this.command(CMD_WATCH_CLICKS, Buffer.from([on ? 1 : 0]));
  }

  watchCursor(on) {
    this.want.cursor = !!on;
    this.command(CMD_WATCH_CURSOR, Buffer.from([on ? 1 : 0]));
  }

  watchFps(on) {
    this.want.fps = !!on;
    this.command(CMD_WATCH_FPS, Buffer.from([on ? 1 : 0]));
  }

  stopRecording() {
    const r = this.recorder;
    if (!r) return Promise.resolve();
    this.recorder = null;
    r.end();
    return r.dmDone || Promise.resolve();
  }

  stop() {
    clearTimeout(this.restartTimer);
    this.restartTimer = null;
    return this._inTurn(() => this._stop());
  }

  async _stop({ restart = false } = {}) {
    this.stopping = true;
    clearTimeout(this.restartTimer);
    this.restartTimer = null;
    if (!restart) {
      this.stopRecording();
      const writing = [...(this.writing || [])];
      if (writing.length) await Promise.race([Promise.all(writing), new Promise((r) => { const t = setTimeout(r, 3000); t.unref?.(); })]);
    }
    if (this.sock) { this.sock.destroy(); this.sock = null; }
    for (const sock of this.sockets) sock.destroy();
    this.sockets.clear();
    const ch = this.child;
    if (ch && ch.exitCode === null) await new Promise((r) => { const t = setTimeout(r, 800); t.unref?.(); ch.once('exit', () => { clearTimeout(t); r(); }); });
    if (ch && ch.exitCode === null) { try { ch.kill(); } catch {  } }
    this.child = null;
    if (this.server) { await new Promise((r) => this.server.close(() => r())); this.server = null; }
    this.connected = false;
    this.clock.reset();
    this.skew = null;
    this.stopping = false;
  }
}

function openRecording(buf) {
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) return zlib.gunzipSync(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 420 * 1024 * 1024, chunkSize: 1 << 20 });
  return buf;
}

function* readRecording(file) {
  const buf = openRecording(file);
  const head = 'DMCAP1\n';
  let p = buf.subarray(0, head.length).toString() === head ? head.length : 0;
  while (p + 5 <= buf.length) {
    const len = buf.readUInt32LE(p);
    if (len < 1 || len > 1 << 22) throw new Error('corrupt capture recording');
    if (p + 4 + len > buf.length) break;
    const type = buf[p + 4];
    if (type === MSG_SEGMENT) yield decodeSegment(buf.subarray(p + 5, p + 4 + len));
    p += 4 + len;
  }
}

module.exports = { CaptureClient, readRecording, openRecording };
