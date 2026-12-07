'use strict';
(() => {
  if (window.meter || window.parent === window) return;
  const parent = window.parent;
  const listeners = new Map();
  const waiting = new Map();
  let next = 0;
  window.addEventListener('message', (e) => {
    if (e.source !== parent || !e.data || typeof e.data !== 'object') return;
    const m = e.data;
    if (m.dm === 'reply') {
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      if (m.ok) w.resolve(m.value);
      else w.reject(new Error(m.error || 'Not available here.'));
    } else if (m.dm === 'event' && typeof m.ch === 'string') {
      for (const fn of [...(listeners.get(m.ch) || [])]) {
        try { fn(m.data); } catch (err) { console.error(err); }
      }
    }
  });
  window.DMEmbed = true;
  document.documentElement.dataset.embed = '1';
  window.meter = Object.freeze({
    on(ch, fn) {
      let set = listeners.get(ch);
      if (!set) listeners.set(ch, (set = new Set()));
      set.add(fn);
      parent.postMessage({ dm: 'listen', ch }, '*');
      return () => set.delete(fn);
    },
    invoke(ch, arg) {
      const id = ++next;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        parent.postMessage({ dm: 'invoke', id, ch, arg }, '*');
      });
    },
  });
})();
