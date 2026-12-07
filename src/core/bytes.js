'use strict';

function readVarint(buf, off) {
  let value = 0;
  let mul = 1;
  for (let i = 0; i < 5; i++) {
    const p = off + i;
    if (p >= buf.length) return null;
    const b = buf[p];
    value += (b & 0x7f) * mul;
    if ((b & 0x80) === 0) return { value, len: i + 1 };
    mul *= 128;
  }
  return null;
}

function u16(buf, off) {
  if (off + 2 > buf.length) return -1;
  return buf[off] | (buf[off + 1] << 8);
}

function u24(buf, off) {
  if (off + 3 > buf.length) return -1;
  return buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16);
}

function u32(buf, off) {
  if (off + 4 > buf.length) return -1;
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16)) + buf[off + 3] * 0x1000000;
}

const F32 = new DataView(new ArrayBuffer(4));
function f32(buf, off) {
  if (off + 4 > buf.length) return NaN;
  for (let i = 0; i < 4; i++) F32.setUint8(i, buf[off + i]);
  return F32.getFloat32(0, true);
}

const NATIVE_MIN = 32;
const nativePatterns = new WeakMap();

function indexOf(buf, pattern, from = 0, to = buf.length) {
  const n = pattern.length;
  const end = Math.min(to, buf.length);
  if (from < 0) from = 0;
  if (n > 0 && end - from >= NATIVE_MIN && ArrayBuffer.isView(buf)) {
    let p = nativePatterns.get(pattern);
    if (!p) { p = Buffer.from(pattern); nativePatterns.set(pattern, p); }
    const i = Buffer.from(buf.buffer, buf.byteOffset + from, end - from).indexOf(p);
    return i < 0 ? -1 : i + from;
  }
  const last = end - n;
  outer: for (let i = from; i <= last; i++) {
    for (let j = 0; j < n; j++) if (buf[i + j] !== pattern[j]) continue outer;
    return i;
  }
  return -1;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

function decodeUtf8(buf, start, end) {
  if (start < 0 || end > buf.length || end < start) return null;
  try {
    return utf8.decode(buf.subarray(start, end));
  } catch {
    return null;
  }
}

const CJK_RE = /[ᄀ-ᇿ぀-ヿ㐀-䶿一-鿿가-힯]/u;
const NAME_CHAR_RE = /[\p{L}\p{M}\p{N}]/u;

function sanitizeName(raw, exact = true) {
  if (raw == null) return null;
  let s = raw.split('\0')[0].trim();
  if (!s) return null;
  let out = '';
  for (const ch of s) {
    if (!NAME_CHAR_RE.test(ch)) {
      if (exact || !out) return null;
      break;
    }
    out += ch;
  }
  if (!out) return null;
  if (/^\d+$/.test(out)) return null;
  const cjk = CJK_RE.test(out);
  if ([...out].length < 2 && !cjk) return null;
  if (out.length > 24) return null;
  return out;
}

function hex(buf, start = 0, end = buf.length) {
  let s = '';
  for (let i = start; i < end && i < buf.length; i++) s += (buf[i] < 16 ? '0' : '') + buf[i].toString(16) + ' ';
  return s.trim().toUpperCase();
}

module.exports = { readVarint, u16, u24, u32, f32, indexOf, decodeUtf8, sanitizeName, hex };
