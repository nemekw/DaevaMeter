'use strict';
(() => {
  const api = window.meter;
  const root = document.documentElement;
  const t = (k) => (window.DM ? window.DM.t(k) : k);
  function show(st) {
    if (!st || typeof st !== 'object') return;
    const max = st.max === true;
    root.dataset.max = max ? '1' : '0';
    const b = document.getElementById('winMax');
    if (!b) return;
    const label = max ? 'Restore' : 'Maximize';
    b.dataset.i18nTitle = label;
    b.dataset.i18nLabel = label;
    b.title = t(label);
    b.setAttribute('aria-label', t(label));
  }
  for (const b of document.querySelectorAll('[data-win]')) b.onclick = () => { api.invoke('win-ctl', b.dataset.win).then(show).catch(() => {}); };
  api.on('win-state', show);
  api.invoke('win-ctl', 'state').then(show).catch(() => {});
})();
