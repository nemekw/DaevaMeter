'use strict';
(() => {
  if (document.documentElement.dataset.embed === '1') return;
  const DELAY = 450;
  const STAY = 6000;
  let tip = null;
  let target = null;
  let shown = '';
  let timer = 0;
  let away = 0;
  let at = { x: 0, y: 0 };
  const words = (el) => { const s = el?.dataset?.tip || ''; return s ? (window.DMI18n?.t(s) || s) : ''; };
  function hide() {
    clearTimeout(timer);
    clearTimeout(away);
    timer = 0;
    away = 0;
    target = null;
    shown = '';
    if (tip) tip.hidden = true;
  }
  function show(el) {
    const text = words(el);
    if (!text) { hide(); return; }
    if (!tip) { tip = document.createElement('div'); tip.className = 'dmtip'; tip.setAttribute('role', 'tooltip'); }
    if (!tip.isConnected) document.body.appendChild(tip);
    const W = window.innerWidth, H = window.innerHeight;
    tip.textContent = text;
    tip.hidden = false;
    tip.style.maxWidth = `${Math.max(100, W - 12)}px`;
    tip.style.left = '0px';
    tip.style.top = '0px';
    const r = el.getBoundingClientRect();
    const b = tip.getBoundingClientRect();
    const x = Math.max(6, Math.min(at.x - b.width / 2, W - b.width - 6));
    let y = r.bottom + 6;
    if (y + b.height > H - 4) y = r.top - b.height - 6;
    if (y < 4) y = Math.max(4, H - b.height - 4);
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
    shown = text;
    clearTimeout(away);
    away = setTimeout(hide, STAY);
  }
  document.addEventListener('mouseover', (e) => {
    const el = e.target?.closest?.('[data-tip]') || null;
    if (el === target) return;
    if (el && shown && words(el) === shown) { target = el; return; }
    hide();
    if (!el || !words(el)) return;
    target = el;
    timer = setTimeout(() => { timer = 0; if (target === el && el.isConnected) show(el); else hide(); }, DELAY);
  });
  document.addEventListener('mousemove', (e) => {
    at = { x: e.clientX, y: e.clientY };
    if (target && !target.isConnected && !e.target?.closest?.('[data-tip]')) hide();
  }, { passive: true });
  document.addEventListener('mouseleave', hide);
  document.addEventListener('mouseout', (e) => { if (!e.relatedTarget) hide(); }, { passive: true });
  for (const ev of ['pointerdown', 'wheel', 'keydown', 'contextmenu']) document.addEventListener(ev, hide, { capture: true, passive: true });
  document.addEventListener('scroll', hide, { capture: true, passive: true });
  document.addEventListener('visibilitychange', hide);
  window.addEventListener('blur', hide);
  window.addEventListener('resize', hide);
  window.DMTip = { hide };
})();
