'use strict';

const https = require('node:https');
const tls = require('node:tls');
const zlib = require('node:zlib');

const NC_HOSTS = new Set(['aion2.plaync.com', 'api-search.plaync.com', 'tw.ncsoft.com']);

let trusted;
function trustedCAs() {
  if (trusted !== undefined) return trusted;
  try {
    const list = [...new Set([...tls.getCACertificates('bundled'), ...tls.getCACertificates('system')])];
    trusted = list.length ? list : null;
  } catch { trusted = null; }
  return trusted;
}
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const NODE_WAIT_MS = 4000;

function makeNcFetch({ request = https.request, hosts = NC_HOSTS, fallback = null, nodeWait = NODE_WAIT_MS } = {}) {
  const viaNode = (url, opts = {}) => fetch(url, opts).catch((e) => {
    if (!fallback || opts.signal?.aborted || e?.name === 'AbortError' || /^not one of NC|web address|too many times|bad address/.test(String(e?.message))) throw e;
    const headers = { ...(opts.headers || {}) };
    delete headers.Referer; delete headers.Origin; delete headers.referer; delete headers.origin;
    return fallback(url, { headers, signal: opts.signal, redirect: 'error' }).catch(() => { throw e; });
  });
  const fetch = (url, { headers = {}, signal } = {}, hops = 0) => new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { reject(new Error('not a web address')); return; }
    if (u.protocol !== 'https:' || !hosts.has(u.hostname)) { reject(new Error(`not one of NC’s sites (${u.hostname})`)); return; }
    if (signal?.aborted) { reject(signal.reason instanceof Error ? signal.reason : abortError()); return; }
    let req;
    try {
      const ca = request === https.request ? trustedCAs() : null;
      req = request(u, { method: 'GET', headers, minVersion: 'TLSv1.2', signal, ...(ca ? { ca } : {}) }, (res) => {
        const status = res.statusCode || 0;
        const location = res.headers?.location;
        if (status >= 300 && status < 400 && location) {
          res.resume();
          if (hops >= MAX_REDIRECTS) { reject(new Error('NC’s site sent the request on too many times')); return; }
          let next;
          try { next = new URL(location, u).href; } catch { reject(new Error('NC’s site sent the request on to a bad address')); return; }
          resolve(fetch(next, { headers, signal }, hops + 1));
          return;
        }
        const enc = String(res.headers?.['content-encoding'] || '').toLowerCase();
        const unzip = enc === 'gzip' ? zlib.createGunzip() : enc === 'deflate' ? zlib.createInflate() : enc === 'br' ? zlib.createBrotliDecompress() : null;
        const stream = unzip ? res.pipe(unzip) : res;
        const body = new Promise((ok, bad) => {
          const chunks = [];
          let size = 0;
          stream.on('data', (c) => {
            size += c.length;
            if (size > MAX_BYTES) { bad(new Error('NC’s answer was too big')); try { req.destroy(); } catch {  } return; }
            chunks.push(c);
          });
          stream.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
          stream.on('error', (e) => { bad(e); try { req.destroy(); } catch {  } });
          res.on('aborted', () => bad(new Error('NC’s answer was cut off')));
          res.on('error', bad);
        });
        body.catch(() => {});
        const get = (name) => {
          const v = res.headers?.[String(name).toLowerCase()];
          return v == null ? null : Array.isArray(v) ? v.join(', ') : String(v);
        };
        resolve({ ok: status >= 200 && status < 300, status, headers: { get }, text: () => body });
      });
    } catch (e) { reject(e); return; }
    req.on('error', (e) => reject(e?.name === 'AbortError' && signal?.reason instanceof Error ? signal.reason : e));
    if (nodeWait > 0 && typeof req.setTimeout === 'function') req.setTimeout(nodeWait, () => { try { req.destroy(Object.assign(new Error(`no answer from NC’s site in ${Math.round(nodeWait / 1000)} s`), { code: 'ETIMEDOUT' })); } catch {  } });
    req.end();
  });
  return viaNode;
}

function abortError() {
  const e = new Error('The operation was aborted');
  e.name = 'AbortError';
  return e;
}

module.exports = { makeNcFetch };
