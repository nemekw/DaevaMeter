'use strict';
(() => {
  const api = window.meter;
  const video = document.getElementById('game');
  const wrap = document.getElementById('wrap');
  const msg = document.getElementById('msg');
  let layout = null;
  let retry = null;

  function say(text) { msg.textContent = text; msg.hidden = !text; }

  async function start() {
    clearTimeout(retry);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 } }, audio: false });
      video.srcObject = stream;
      say('');
      const track = stream.getVideoTracks()[0];
      track.addEventListener('ended', () => { video.srcObject = null; say('The Aion 2 window closed. Waiting for the game…'); retry = setTimeout(start, 3000); });
    } catch {
      say('Waiting for Aion 2… Once the game runs, this window shows it with the meter on top. In Discord, share the window “DaevaMeter Stream”.');
      retry = setTimeout(start, 3000);
    }
  }

  function contentRect() {
    const vw = video.videoWidth || layout?.game?.width;
    const vh = video.videoHeight || layout?.game?.height;
    if (!vw || !vh) return null;
    const s = Math.min(innerWidth / vw, innerHeight / vh);
    const w = vw * s;
    const h = vh * s;
    return { x: (innerWidth - w) / 2, y: (innerHeight - h) / 2, w, h };
  }

  function place() {
    const r = contentRect();
    if (!layout || !r) { wrap.hidden = true; placeLayers(null); return; }
    const g = layout.game;
    const o = layout.overlay;
    const k = r.w / g.width;
    const at = (b) => ({ x: r.x + (b.x - g.x) * k, y: r.y + (b.y - g.y) * k });
    wrap.hidden = !layout.visible;
    if (layout.visible) {
      const p = at(o);
      wrap.style.width = `${o.width}px`;
      wrap.style.height = `${o.height}px`;
      wrap.style.transform = `translate(${p.x}px, ${p.y}px) scale(${k})`;
    }
    const want = layout.visible ? layout.pop || null : null;
    if (want !== popKind) { if (want) openPop(want); else closePop(); }
    placeLayers({ at, k });
  }

  const probe = document.createElement('canvas');
  probe.width = 16; probe.height = 9;
  let darkChecks = 0;
  setInterval(() => {
    if (!video.videoWidth || video.readyState < 2) { darkChecks = 0; return; }
    let max = 0;
    try {
      const g = probe.getContext('2d', { willReadFrequently: true });
      g.drawImage(video, 0, 0, 16, 9);
      const px = g.getImageData(0, 0, 16, 9).data;
      for (let i = 0; i < px.length; i += 4) max = Math.max(max, px[i], px[i + 1], px[i + 2]);
    } catch { return; }
    darkChecks = max < 10 ? darkChecks + 1 : 0;
    if (darkChecks >= 8) say('The game picture is black: Windows isn’t letting DaevaMeter capture the game (it usually runs as administrator). Run DaevaMeter as administrator too — or, for OBS, use the Stream Overlay (just the meter, ⋯ menu → Copy Stream Overlay link) on top of your game capture.');
    else if (darkChecks === 0 && msg.textContent.startsWith('The game picture is black')) say('');
  }, 2000);

  const LAYERS = {
    pets: { page: 'pets.html?view=list', chans: ['settings', 'pets'], z: 5 },
    petTarget: { page: 'pets.html?view=target', chans: ['settings', 'pets'], z: 5 },
    tracker: { page: 'tracker.html', chans: ['settings', 'tracker-dirty', 'tracker-view'], z: 6 },
    cast: { page: 'castbar.html', chans: ['settings', 'casts', 'castbar-mode'], z: 7 },
    alerts: { page: 'alerts.html', chans: ['settings', 'alerts'], z: 7 },
    cast2: { page: 'castbar.html?slot=1', chans: ['settings', 'casts', 'castbar-mode'], z: 7, part: 1 },
    cast3: { page: 'castbar.html?slot=2', chans: ['settings', 'casts', 'castbar-mode'], z: 7, part: 2 },
    toast: { page: 'toast.html', chans: ['settings', 'toast', 'toast-mode'], z: 8 },
    track: { page: 'toast.html?kind=track', chans: ['settings', 'track-toast', 'track-mode'], z: 9 },
    sys: { page: 'toast.html?kind=sys', chans: ['settings', 'sys-toast', 'sys-mode'], z: 9 },
    chars: { page: 'characters.html', chans: ['settings', 'characters', 'chars-room'], z: 5 },
    abyss: { page: 'abyss.html', chans: ['settings', 'abyss'], z: 5 },
    shop: { page: 'petshop.html', chans: ['settings', 'petshop'], z: 5 },
  };
  const ASK = new Set(['get-settings', 'get-locales', 'tracker-data', 'characters-get', 'abyss-get']);
  const frames = {};
  const kept = new Map();
  const toasts = { toast: new Map(), 'track-toast': new Map(), 'sys-toast': new Map() };
  const keptAt = new Map();
  function aged(ch, data) {
    const dt = Math.max(0, Date.now() - (keptAt.get(ch) || Date.now()));
    if (ch === 'alerts' && Array.isArray(data?.alerts)) return { ...data, alerts: data.alerts.map((a) => ({ ...a, age: (Number(a.age) || 0) + dt })) };
    if (ch !== 'casts' || !Array.isArray(data?.list)) return data;
    const age = (l) => (Array.isArray(l) ? l : []).map((c) => ({ ...c, age: (Number(c.age) || 0) + dt, endAge: c.endAge == null ? c.endAge : c.endAge + dt, ...(c.outAge == null ? {} : { outAge: c.outAge + dt }) }));
    return { ...data, list: age(data.list), parts: Array.isArray(data.parts) ? data.parts.map(age) : data.parts };
  }
  function forFrame(name, ch, data) {
    if (ch !== 'casts' || !Array.isArray(data?.parts)) return data;
    return { ...data, list: data.parts[LAYERS[name].part || 0] || [], parts: undefined };
  }

  function frameOf(name) {
    let f = frames[name];
    if (f) return f;
    const el = document.createElement('iframe');
    el.className = 'layer';
    el.src = `${LAYERS[name].page}#embed`;
    el.setAttribute('tabindex', '-1');
    el.setAttribute('aria-hidden', 'true');
    el.style.zIndex = String(LAYERS[name].z);
    el.hidden = true;
    document.body.appendChild(el);
    f = frames[name] = { el, listening: new Set() };
    return f;
  }
  const post = (f, m) => { try { f.el.contentWindow?.postMessage(m, '*'); } catch {  } };
  function toFrame(f, ch, data) {
    if (f.listening.has(ch)) post(f, { dm: 'event', ch, data });
  }
  window.addEventListener('message', (e) => {
    const f = Object.values(frames).find((x) => x.el.contentWindow === e.source);
    const m = e.data;
    if (!f || !m || typeof m !== 'object') return;
    if (m.dm === 'invoke') {
      const ch = String(m.ch);
      if (ch === 'pets-size' && (f === frames.pets || f === frames.petTarget)) {
        const h = Math.max(0, Math.min(1400, Math.round(Number(m.arg) || 0)));
        if (h !== f.fit) {
          f.fit = h;
          place();
          api.invoke('stream-pets-size', f === frames.pets ? 'list' : 'target', h).catch(() => {});
        }
        post(f, { dm: 'reply', id: m.id, ok: true, value: true });
        return;
      }
      if (!ASK.has(ch)) { post(f, { dm: 'reply', id: m.id, ok: true, value: null }); return; }
      api.invoke(ch, m.arg).then((value) => post(f, { dm: 'reply', id: m.id, ok: true, value }), (err) => post(f, { dm: 'reply', id: m.id, ok: false, error: String(err?.message || err) }));
    } else if (m.dm === 'listen') {
      const ch = String(m.ch);
      const name = Object.keys(frames).find((k) => frames[k] === f);
      if (!LAYERS[name].chans.includes(ch) || f.listening.has(ch)) return;
      f.listening.add(ch);
      if (toasts[ch]) {
        const now = Date.now();
        for (const [id, x] of toasts[ch]) {
          if (!x.msg.sticky && now - x.at > Math.max(2000, Math.min(60000, Number(x.msg.ttl) || 9000))) { toasts[ch].delete(id); continue; }
          post(f, { dm: 'event', ch, data: { ...x.msg, sound: false } });
        }
      } else if (kept.has(ch)) post(f, { dm: 'event', ch, data: forFrame(name, ch, aged(ch, kept.get(ch))) });
    }
  });
  for (const ch of ['settings', 'tracker-dirty', 'tracker-view', 'casts', 'castbar-mode', 'alerts', 'toast', 'toast-mode', 'track-toast', 'track-mode', 'sys-toast', 'sys-mode', 'pets', 'characters', 'chars-room', 'abyss', 'petshop']) {
    api.on(ch, (data) => {
      const up = toasts[ch];
      if (up) {
        if (data && typeof data === 'object' && data.id) {
          if (data.op === 'remove') up.delete(data.id);
          else up.set(data.id, { msg: { ...(up.get(data.id)?.msg || {}), ...data, op: undefined }, at: Date.now() });
          if (up.size > 20) up.delete(up.keys().next().value);
        }
      } else if (ch !== 'tracker-dirty') { kept.set(ch, data); keptAt.set(ch, Date.now()); }
      for (const [name, f] of Object.entries(frames)) if (LAYERS[name].chans.includes(ch)) toFrame(f, ch, forFrame(name, ch, data));
    });
  }

  const PICTURES = { map: 4, markers: 4 };
  const pictures = {};
  function pictureOf(name) {
    if (pictures[name]) return pictures[name];
    const el = document.createElement('canvas');
    el.className = 'layer';
    el.style.zIndex = String(PICTURES[name]);
    el.hidden = true;
    document.body.appendChild(el);
    return (pictures[name] = { el, ctx: el.getContext('2d') });
  }
  api.on('stream-picture', (m) => {
    if (!m || !Object.hasOwn(PICTURES, m.name) || !(m.w > 0) || !(m.h > 0) || !m.px || m.px.length !== m.w * m.h * 4) return;
    const p = pictureOf(m.name);
    if (p.el.width !== m.w) p.el.width = m.w;
    if (p.el.height !== m.h) p.el.height = m.h;
    const img = p.ctx.createImageData(m.w, m.h);
    const o = img.data;
    const s = m.px;
    for (let i = 0; i < s.length; i += 4) {
      const a = s[i + 3];
      if (a === 0) continue;
      o[i + 3] = a;
      if (a === 255) { o[i] = s[i + 2]; o[i + 1] = s[i + 1]; o[i + 2] = s[i]; continue; }
      const k = 255 / a;
      o[i] = s[i + 2] * k; o[i + 1] = s[i + 1] * k; o[i + 2] = s[i] * k;
    }
    p.ctx.putImageData(img, 0, 0);
    place();
  });

  function placeLayers(map) {
    const ls = map && layout ? layout.layers || {} : {};
    for (const name of Object.keys(PICTURES)) {
      const b = ls[name];
      if (!b) { if (pictures[name]) pictures[name].el.hidden = true; continue; }
      const c = pictures[name];
      if (!c) continue;
      const p = map.at(b);
      Object.assign(c.el.style, { width: `${b.width}px`, height: `${b.height}px`, transform: `translate(${p.x}px, ${p.y}px) scale(${map.k})` });
      c.el.hidden = false;
    }
    for (const name of Object.keys(LAYERS)) {
      const b = ls[name];
      if (!b) { if (frames[name]) frames[name].el.hidden = true; continue; }
      const f = frameOf(name);
      const p = map.at(b);
      const height = f.fit > 0 ? f.fit : b.height;
      Object.assign(f.el.style, { width: `${b.width}px`, height: `${height}px`, transform: `translate(${p.x}px, ${p.y}px) scale(${map.k})` });
      f.el.hidden = false;
    }
  }

  api.on('stream-layout', (l) => { layout = l; place(); });
  video.addEventListener('resize', place);
  video.addEventListener('loadedmetadata', place);
  window.addEventListener('resize', place);
  start();
})();
