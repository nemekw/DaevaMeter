'use strict';

const MAX_PENDING = 512;
const MAX_PENDING_BYTES = 4 << 20;
const HOLE_TIMEOUT_MS = 1000;
const STRAY_MAX = 4;

const SYN = 0x02;
const FIN = 0x01;
const RST = 0x04;

function seqDiff(a, b) {
  return (a - b) | 0;
}

class TcpStream {
  constructor(onData, onGap) {
    this.onData = onData;
    this.onGap = onGap;
    this.next = null;
    this.pending = new Map();
    this.pendingBytes = 0;
    this.holeSince = 0;
    this.lastInOrder = 0;
    this.closed = false;
    this.stats = { bytes: 0, dup: 0, ooo: 0, gaps: 0, strays: 0 };
  }

  segment(seq, flags, payload, ts) {
    if (flags & RST) { this.closed = true; return; }
    if (flags & SYN) {
      this.next = (seq + 1) >>> 0;
      this.closed = false;
      this.pending.clear();
      this.pendingBytes = 0;
      this.holeSince = 0;
      return;
    }
    if (flags & FIN) this.closed = true;
    const len = payload.length;
    if (!len) return;
    if (this.next === null) {
      this.next = seq >>> 0;
    }
    const d = seqDiff(seq, this.next);
    if (d < 0) {
      if (d + len <= 0) { this.stats.dup++; return; }
      this.stats.dup++;
      this.lastInOrder = ts;
      this._deliver(payload.subarray(-d), ts);
      this._drain(ts);
      return;
    }
    if (d === 0) {
      this.lastInOrder = ts;
      this._deliver(payload, ts);
      this._drain(ts);
      return;
    }
    this.stats.ooo++;
    const held = this.pending.get(seq >>> 0);
    if (!held || len > held.payload.length) {
      this.pending.set(seq >>> 0, { payload, ts });
      this.pendingBytes += len - (held?.payload.length || 0);
    }
    if (!this.holeSince) this.holeSince = ts;
    if (this.pending.size > MAX_PENDING || this.pendingBytes > MAX_PENDING_BYTES) this._skipHole(ts);
    else this.flush(ts);
  }

  _deliver(buf, ts) {
    this.next = (this.next + buf.length) >>> 0;
    this.stats.bytes += buf.length;
    this.onData(buf, ts);
  }

  _drain(ts) {
    while (this.pending.size) {
      let progressed = false;
      for (const [seq, seg] of this.pending) {
        const d = seqDiff(seq, this.next);
        if (d > 0) continue;
        this.pending.delete(seq);
        this.pendingBytes -= seg.payload.length;
        if (d + seg.payload.length > 0) this._deliver(seg.payload.subarray(-d), seg.ts);
        progressed = true;
      }
      if (!progressed) break;
    }
    if (!this.pending.size) this.holeSince = 0;
    else if (!this.holeSince) {
      let oldest = ts;
      for (const seg of this.pending.values()) if (seg.ts < oldest) oldest = seg.ts;
      this.holeSince = oldest;
    }
  }

  _skipHole(ts) {
    let best = null;
    for (const seq of this.pending.keys()) {
      if (best === null || seqDiff(seq, best) < 0) best = seq;
    }
    if (best === null) { this.holeSince = 0; return; }
    this.stats.gaps++;
    this.next = best;
    this.holeSince = 0;
    this.onGap();
    this._drain(ts);
  }

  flushAll() {
    for (let i = 0; i <= MAX_PENDING && this.pending.size; i++) this._skipHole(this.holeSince || 0);
  }

  flush(now) {
    for (let i = 0; i < 64 && this.holeSince && now - this.holeSince > HOLE_TIMEOUT_MS; i++) {
      if (this.lastInOrder > this.holeSince && this.pending.size <= STRAY_MAX) { this._dropStrays(); break; }
      this._skipHole(now);
    }
  }

  _dropStrays() {
    this.stats.strays += this.pending.size;
    this.pending.clear();
    this.pendingBytes = 0;
    this.holeSince = 0;
  }
}

module.exports = { TcpStream, seqDiff, FIN, RST };
