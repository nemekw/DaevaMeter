'use strict';

const { readVarint, decodeUtf8 } = require('./bytes');

class Reader {
  constructor(buf, pos = 0) {
    this.buf = buf;
    this.pos = pos;
    this.bitByte = 0;
    this.bitsLeft = 0;
  }
  get remaining() { return this.buf.length - this.pos; }
  need(n) { if (this.pos + n > this.buf.length) throw new RangeError('truncated'); }
  u8() { this.need(1); return this.buf[this.pos++]; }
  peek(o = 0) { return this.pos + o < this.buf.length ? this.buf[this.pos + o] : -1; }
  u16() { this.need(2); const b = this.buf, p = this.pos; this.pos += 2; return b[p] | (b[p + 1] << 8); }
  u32() {
    this.need(4);
    const b = this.buf, p = this.pos;
    this.pos += 4;
    return (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16)) + b[p + 3] * 0x1000000;
  }
  u64() { const lo = this.u32(); const hi = this.u32(); return { lo, hi, value: lo + hi * 0x100000000 }; }
  varint() {
    const v = readVarint(this.buf, this.pos);
    if (!v) throw new RangeError('bad varint');
    this.pos += v.len;
    return v.value;
  }
  skip(n) { this.need(n); this.pos += n; }
  bytes(n) { this.need(n); const s = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return s; }
  str8() {
    const n = this.u8();
    this.need(n);
    const s = decodeUtf8(this.buf, this.pos, this.pos + n);
    this.pos += n;
    if (s == null) throw new RangeError('bad utf8');
    return s;
  }
  bit() {
    if (this.bitsLeft === 0) { this.bitByte = this.u8(); this.bitsLeft = 8; }
    const b = this.bitByte & 1;
    this.bitByte >>= 1;
    this.bitsLeft--;
    return b === 1;
  }
}

module.exports = { Reader };
