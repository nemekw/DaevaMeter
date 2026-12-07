'use strict';

const { readVarint, indexOf, u32 } = require('./bytes');
const { decompressBlock } = require('./lz4');

const HEARTBEAT = [0x0e, 0x00, 0x36];
const MAX_PACKET = 65535;
const MAX_BUNDLE = 1 << 20;
const MAX_BUFFER = 8 << 20;

function frameSize(buf, off, end = buf.length) {
  const v = readVarint(end < buf.length ? buf.subarray(0, end) : buf, off);
  if (!v) return end - off >= 5 ? -1 : 0;
  if (v.value > 2_000_000) return -1;
  const total = v.value + v.len - 4;
  if (total < v.len + 2) return -1;
  const bundle = isBundleAt(buf, off + v.len, end);
  if (total > (bundle ? MAX_BUNDLE : MAX_PACKET)) return -1;
  return total;
}

function isBundleAt(buf, p, end) {
  if (p + 1 < end && buf[p] === 0xff && buf[p + 1] === 0xff) return true;
  if (p + 2 < end && (buf[p] & 0xf0) === 0xf0 && buf[p] !== 0xff && buf[p + 1] === 0xff && buf[p + 2] === 0xff) return true;
  return false;
}

function unbundle(frame) {
  const v = readVarint(frame, 0);
  if (!v) return null;
  let p = v.len;
  if (p < frame.length && (frame[p] & 0xf0) === 0xf0 && frame[p] !== 0xff) p++;
  if (p + 6 > frame.length || frame[p] !== 0xff || frame[p + 1] !== 0xff) return null;
  const size = u32(frame, p + 2);
  if (size <= 0 || size > 10_000_000) return null;
  return decompressBlock(frame, p + 6, frame.length, size);
}

function* innerFrames(data) {
  let pos = 0;
  while (pos < data.length) {
    if (data[pos] === 0x00) { pos++; continue; }
    const size = frameSize(data, pos);
    if (size <= 0 || pos + size > data.length) return;
    yield data.subarray(pos, pos + size);
    pos += size;
  }
}

function expand(frame, emit, depth = 0) {
  if (depth > 4) return;
  const inner = unbundle(frame);
  if (!inner) { emit(frame); return; }
  for (const f of innerFrames(inner)) expand(f, emit, depth + 1);
}

class FrameDecoder {
  constructor(onFrame) {
    this.onFrame = onFrame;
    this.buf = new Uint8Array(64 * 1024);
    this.len = 0;
    this.synced = false;
    this.stats = { frames: 0, resyncs: 0, garbageBytes: 0, lead: 0 };
    this.confirmed = false;
    this.runKeepAlives = 0;
  }

  reset() {
    this.len = 0;
    this.synced = false;
    this.runKeepAlives = 0;
  }

  gap() {
    this.len = 0;
    this.synced = false;
    this.runKeepAlives = 0;
    this.stats.resyncs++;
  }

  _skipped(n) {
    this.stats.garbageBytes += n;
    if (!this.confirmed) this.stats.lead += n;
  }

  push(chunk) {
    if (this.len + chunk.length > this.buf.length) {
      if (this.len + chunk.length > MAX_BUFFER) {
        this.gap();
      }
      let cap = this.buf.length;
      while (cap < this.len + chunk.length) cap *= 2;
      const nb = new Uint8Array(cap);
      nb.set(this.buf.subarray(0, this.len));
      this.buf = nb;
    }
    this.buf.set(chunk, this.len);
    this.len += chunk.length;
    this._drain();
  }

  _consume(n) {
    if (n >= this.len) { this.len = 0; return; }
    this.buf.copyWithin(0, n, this.len);
    this.len -= n;
  }

  _chainOk(start, end) {
    let p = start;
    let hops = 0;
    while (p < end && hops < 4) {
      const size = frameSize(this.buf, p, end);
      if (size < 0) return false;
      if (size === 0 || p + size > end) return true;
      p += size;
      hops++;
    }
    return true;
  }

  _drain() {
    const buf = this.buf;
    for (;;) {
      if (!this.synced) {
        let from = 0;
        let found = -1;
        for (;;) {
          const idx = indexOf(buf, HEARTBEAT, from, this.len);
          if (idx < 0) break;
          if (this._chainOk(idx, this.len)) { found = idx; break; }
          from = idx + 1;
        }
        if (found < 0) {
          const keep = Math.min(this.len, 2);
          this._skipped(this.len - keep);
          this._consume(this.len - keep);
          return;
        }
        this._skipped(found);
        this._consume(found);
        this.synced = true;
        this.runKeepAlives = 0;
      }
      if (this.len === 0) return;
      const size = frameSize(buf, 0, this.len);
      if (size === 0) return;
      if (size < 0) {
        this.synced = false;
        this.runKeepAlives = 0;
        this.stats.resyncs++;
        this._skipped(1);
        this._consume(1);
        continue;
      }
      if (size > this.len) return;
      const frame = buf.slice(0, size);
      this._consume(size);
      this.stats.frames++;
      if (!this.confirmed && size === 11 && frame[0] === 0x0e && frame[1] === 0x00 && frame[2] === 0x36 && ++this.runKeepAlives >= 2) this.confirmed = true;
      this.onFrame(frame);
    }
  }
}

module.exports = { FrameDecoder, expand, HEARTBEAT };
