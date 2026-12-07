'use strict';
(() => {
  const handlers = new Map();
  const state = { settings: null, snapshot: null, locales: [], layer: null, version: '' };
  let connected = null;
  let ready = null;
  const first = new Promise((resolve) => { ready = resolve; });
  const emit = (ch, data) => { for (const fn of handlers.get(ch) || []) { try { fn(data); } catch (e) { console.error(e); } } };

  const supportsMix = !!(window.CSS && CSS.supports && CSS.supports('color', 'color-mix(in srgb, red 50%, blue)'));
  if (!supportsMix || new URLSearchParams(location.search).get('nomix') === '1') document.documentElement.dataset.nomix = '1';

  const es = new EventSource('events');
  es.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (!m || typeof m.ch !== 'string') return;
    if (m.ch === 'hello') {
      Object.assign(state, m.data || {});
      ready();
      for (const ch of ['settings', 'snapshot']) if (state[ch]) emit(ch, state[ch]);
      connected = true;
      emit('connection', true);
      emit('layer', state.layer);
      return;
    }
    state[m.ch] = m.data;
    emit(m.ch, m.data);
  };
  es.onerror = () => { connected = false; emit('connection', false); };

  window.meter = {
    on(ch, fn) {
      if (!handlers.has(ch)) handlers.set(ch, []);
      handlers.get(ch).push(fn);
      if (ch === 'connection' && connected !== null) queueMicrotask(() => fn(connected));
      if (ch === 'layer' && state.layer) queueMicrotask(() => fn(state.layer));
      return () => { const l = handlers.get(ch) || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
    },
    async invoke(name) {
      await first;
      if (name === 'get-settings') return state.settings;
      if (name === 'get-snapshot') return state.snapshot;
      if (name === 'get-locales') return state.locales;
      if (name === 'app-version') return state.version;
      throw new Error('blocked');
    },
  };
})();
