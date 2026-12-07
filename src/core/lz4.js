'use strict';

function decompressBlock(src, srcStart, srcEnd, outSize) {
  if (!(outSize > 0) || outSize > 16 * 1024 * 1024) return null;
  const out = new Uint8Array(outSize);
  let s = srcStart;
  let d = 0;
  while (s < srcEnd) {
    const token = src[s++];
    let litLen = token >>> 4;
    if (litLen === 15) {
      let b;
      do {
        if (s >= srcEnd) return null;
        b = src[s++];
        litLen += b;
      } while (b === 255);
    }
    if (s + litLen > srcEnd || d + litLen > outSize) return null;
    out.set(src.subarray(s, s + litLen), d);
    s += litLen;
    d += litLen;
    if (s >= srcEnd) break;
    if (s + 2 > srcEnd) return null;
    const offset = src[s] | (src[s + 1] << 8);
    s += 2;
    if (offset === 0 || offset > d) return null;
    let matchLen = token & 0x0f;
    if (matchLen === 15) {
      let b;
      do {
        if (s >= srcEnd) return null;
        b = src[s++];
        matchLen += b;
      } while (b === 255);
    }
    matchLen += 4;
    if (d + matchLen > outSize) return null;
    let m = d - offset;
    for (let i = 0; i < matchLen; i++) out[d++] = out[m++];
  }
  return d === outSize ? out : out.subarray(0, d);
}

module.exports = { decompressBlock };
