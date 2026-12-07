'use strict';

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
}

const AGREE_MS = 2;

const GAME_CLOCK_BASE_MS = 16777216000;

class CaptureClock {
  constructor({ windowMs = 15000, minSamples = 20 } = {}) {
    this.windowMs = windowMs;
    this.minSamples = minSamples;
    this.reset();
  }
  reset() {
    this.buckets = [];
    this.latest = null;
    this.lastCounter = null;
  }
  observe(captureTs, counterMs) {
    if (!Number.isFinite(captureTs) || !Number.isFinite(counterMs) || counterMs <= 0) return;
    if (this.lastCounter != null && counterMs < this.lastCounter) this.reset();
    this.lastCounter = counterMs;
    const d = captureTs - counterMs;
    this.latest = d;
    const sec = Math.floor(counterMs / 1000);
    const last = this.buckets.at(-1);
    if (last && last.sec === sec) {
      if (d > last.max) last.max = d;
      last.n++;
    } else {
      this.buckets.push({ sec, max: d, n: 1 });
    }
    const oldest = sec - Math.ceil(this.windowMs / 1000);
    while (this.buckets.length && this.buckets[0].sec < oldest) this.buckets.shift();
  }
  offset() {
    let max = -Infinity;
    let n = 0;
    for (const b of this.buckets) { n += b.n; if (b.max > max) max = b.max; }
    return n >= this.minSamples && max - this.latest <= AGREE_MS ? max : null;
  }
}

function fromGameClock(ts, echo, clockOffset) {
  if (!Number.isFinite(clockOffset) || !Number.isFinite(ts) || !Number.isSafeInteger(echo) || echo <= GAME_CLOCK_BASE_MS) return null;
  const ms = ts - (echo - GAME_CLOCK_BASE_MS + clockOffset);
  return ms >= 0 && ms <= 2000 ? ms : null;
}

class HeartbeatPing {
  constructor() { this.reset(); }
  reset() {
    this.pending = null;
    this.offsets = [];
    this.recent = [];
    this.samples = [];
    this.source = null;
    this.sequences = new Set();
    this.lastEcho = null;
    this.lastArrival = null;
    this.sends = 0;
    this.echoes = 0;
    this.lastClock = null;
    this.lastDirect = null;
  }
  sent(ts, seq) {
    if (!Number.isFinite(ts) || !Number.isInteger(seq) || this.sequences.has(seq)) return;
    this.sends++;
    this.sequences.add(seq);
    if (this.sequences.size > 64) this.sequences.delete(this.sequences.values().next().value);
    this.pending = ts;
  }
  echoed(ts, echo, clockOffset = null) {
    if (!Number.isFinite(ts) || !Number.isSafeInteger(echo) || echo <= 0) return null;
    if (echo === this.lastEcho) return null;
    if ((this.lastEcho != null && echo < this.lastEcho) || (this.lastArrival != null && ts < this.lastArrival)) {
      this.reset();
      return null;
    }
    this.lastEcho = echo;
    this.lastArrival = ts;
    this.echoes++;
    const clock = fromGameClock(ts, echo, clockOffset);
    this.lastClock = clock;
    this.lastDirect = null;
    let direct = null;
    if (this.pending != null) {
      const age = ts - this.pending;
      if (age >= 0 && age < 2000) direct = this.pending - echo;
      this.pending = null;
    }
    if (direct != null) {
      this.offsets.push(direct);
      if (this.offsets.length > 10) this.offsets.shift();
      this.recent.push(direct);
      if (this.recent.length > 3) this.recent.shift();
      if (this.recent.length === 3 && this.offsets.length > 3 &&
          Math.max(...this.recent) - Math.min(...this.recent) <= AGREE_MS &&
          Math.abs(direct - median(this.offsets)) > AGREE_MS) {
        this.offsets = [...this.recent];
        this.samples = [];
      }
    }
    const offset = this.offsets.length >= 2 ? median(this.offsets) : null;
    if (offset == null || this.offsets.filter(v => Math.abs(v - offset) <= AGREE_MS).length < 2) {
      return clock == null ? null : this._sample(clock, 'clock');
    }
    if (direct != null && Math.abs(direct - offset) > AGREE_MS) return null;
    const ms = ts - (echo + offset);
    this.lastDirect = ms;
    if (ms < 0 || ms > 2000) return null;
    return this._sample(ms, 'sent');
  }
  _sample(ms, source) {
    if (source !== this.source) { this.samples = []; this.source = source; }
    this.samples.push(ms);
    if (this.samples.length > 3) this.samples.shift();
    return median(this.samples);
  }
}

module.exports = { HeartbeatPing, CaptureClock };
