'use strict';
(() => {
  let current = { strings: {} };
  function t(key, values = {}) {
    const source = Object.hasOwn(current.strings, key) && typeof current.strings[key] === 'string' ? current.strings[key] : key;
    return source.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match);
  }
  function apply(root = document) {
    root.querySelectorAll('[data-i18n]').forEach(n => { n.textContent = t(n.dataset.i18n); });
    root.querySelectorAll('[data-i18n-title]').forEach(n => { n.title = t(n.dataset.i18nTitle); });
    root.querySelectorAll('[data-i18n-placeholder]').forEach(n => { n.placeholder = t(n.dataset.i18nPlaceholder); });
    root.querySelectorAll('[data-i18n-label]').forEach(n => { n.setAttribute('aria-label', t(n.dataset.i18nLabel)); });
  }
  function select() {
    document.documentElement.lang = 'en'; apply();
  }
  const ready = window.meter.invoke('get-locales').then(list => { current = (Array.isArray(list) && list.find(c => c && c.locale === 'en' && c.strings)) || current; }).catch(() => {});
  window.DMI18n = { t, apply, select, ready };
})();
