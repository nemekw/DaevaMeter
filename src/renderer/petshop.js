'use strict';
const { esc, applyTheme } = DM;
const t = DM.t;
const api = window.meter;
const box = document.getElementById('labels');
let S = null;
let V = null;

function look() {
  if (S) applyTheme(S, { noScale: true });
}

function words(l) {
  const kinds = DM.PETS?.KINDS || [];
  const gen = kinds.includes(l.genus) ? `<span class="gen">${esc(l.genus)}</span><span class="sep">·</span>` : '';
  if (l.kind === 'max') return gen + esc(t('Max'));
  if (l.kind === 'none') return gen + esc(t('No souls yet'));
  const lv = l.kind === 'locked' ? t('Locked') : t('Lv {n}', { n: Number(l.level) });
  return `${gen}<span>${esc(lv)}</span><span class="sep">·</span><span>${Number(l.souls)}<small>/${Number(l.need)}</small></span>`;
}

function render() {
  const w = window.innerWidth, h = window.innerHeight;
  const list = V && Array.isArray(V.labels) ? V.labels : [];
  let html = '';
  for (const l of list) {
    const p = DMPetShop.place(Number(l.slot), w, h, V.fit);
    if (!p || !['max', 'mid', 'locked', 'none'].includes(l.kind)) continue;
    const pct = Math.max(0, Math.min(100, Number(l.pct) || 0));
    html += `<div class="lab ${l.kind}" data-slot="${Number(l.slot)}" style="left:${p.x.toFixed(1)}px;top:${p.y.toFixed(1)}px;font-size:${p.fs.toFixed(2)}px;--p:${pct.toFixed(1)}%">${words(l)}<span class="bar"><i></i></span></div>`;
  }
  if (box.dmHtml !== html) { box.dmHtml = html; box.innerHTML = html; }
}

window.addEventListener('resize', () => render());

async function init() {
  await window.DMI18n?.ready;
  S = await api.invoke('get-settings').catch(() => null);
  look();
  window.DMI18n?.apply();
  api.on('settings', (s) => { S = s; look(); box.dmHtml = null; render(); });
  api.on('petshop', (v) => { V = v; render(); });
  await api.invoke('petshop-ready').catch(() => null);
  render();
}
init();
