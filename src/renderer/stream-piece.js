'use strict';
(() => {
  const PIECES = {
    tracker: { page: 'tracker.html', chans: ['settings', 'tracker-dirty', 'tracker-view'], ask: { 'tracker-data': 'tracker-data' } },
    characters: { page: 'characters.html', chans: ['settings', 'characters', 'chars-room'], ask: { 'characters-get': 'characters' } },
    abyss: { page: 'abyss.html', chans: ['settings', 'abyss'], ask: { 'abyss-get': 'abyss' } },
  };
  const name = location.pathname.split('/').filter(Boolean)[1] || '';
  const P = Object.hasOwn(PIECES, name) ? PIECES[name] : null;
  if (!P) return;
  const forced = Number(new URLSearchParams(location.search).get('scale'));
  const state = {};
  let connected = false;
  const listening = new Set();
  const asked = [];

  const el = document.createElement('iframe');
  el.src = `../src/renderer/${P.page}#embed`;
  el.setAttribute('tabindex', '-1');
  el.setAttribute('aria-hidden', 'true');
  el.hidden = true;
  document.body.appendChild(el);
  const post = (m) => { try { el.contentWindow?.postMessage(m, '*'); } catch {  } };

  function place() {
    const l = state.pieces?.[name];
    const show = !!(connected && l && l.visible && state.settings);
    el.hidden = !show;
    if (!show) return;
    const k = forced >= 0.25 && forced <= 4 ? forced : l.scale > 0 && l.scale <= 4 ? l.scale : 1;
    el.style.width = `${l.width}px`;
    el.style.height = `${l.height}px`;
    el.style.transform = `scale(${k})`;
  }

  function answer(ch) {
    if (ch === 'get-settings') return state.settings ?? null;
    if (ch === 'get-locales') return state.locales ?? [];
    if (Object.hasOwn(P.ask, ch)) return state[P.ask[ch]] ?? null;
    return null;
  }
  window.addEventListener('message', (e) => {
    if (e.source !== el.contentWindow) return;
    const m = e.data;
    if (!m || typeof m !== 'object') return;
    if (m.dm === 'invoke') { if (connected) post({ dm: 'reply', id: m.id, ok: true, value: answer(String(m.ch)) }); else asked.push(m); }
    else if (m.dm === 'listen') {
      const ch = String(m.ch);
      if (!P.chans.includes(ch) || listening.has(ch)) return;
      listening.add(ch);
      if (ch !== 'tracker-dirty' && state[ch] !== undefined) post({ dm: 'event', ch, data: state[ch] });
    }
  });

  const es = new EventSource('../events');
  es.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (!m || typeof m.ch !== 'string') return;
    if (m.ch === 'hello') {
      Object.assign(state, m.data || {});
      connected = true;
      for (const q of asked.splice(0)) post({ dm: 'reply', id: q.id, ok: true, value: answer(String(q.ch)) });
      for (const ch of P.chans) if (ch !== 'tracker-dirty' && listening.has(ch) && state[ch] !== undefined) post({ dm: 'event', ch, data: state[ch] });
      if (listening.has('tracker-dirty')) post({ dm: 'event', ch: 'tracker-dirty' });
      place();
      return;
    }
    state[m.ch] = m.data;
    if (m.ch === 'tracker-data' && name === 'tracker') { if (listening.has('tracker-dirty')) post({ dm: 'event', ch: 'tracker-dirty' }); return; }
    if (m.ch === 'pieces') { place(); return; }
    if (P.chans.includes(m.ch) && listening.has(m.ch)) post({ dm: 'event', ch: m.ch, data: m.data });
    if (m.ch === 'settings') place();
  };
  es.onerror = () => { connected = false; place(); };
})();
