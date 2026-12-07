'use strict';
(() => {
  const { esc, t, PICK } = DM;
  const CUR = window.DMCurrencies;
  const api = window.meter;
  const $ = (id) => document.getElementById(id);
  let h = null;
  let chars = null;
  let off = null;

  const STYLE = `
    .chr-list .pet-ic { object-fit: contain; padding: 3px; }
    .chr-list .chr-v { color: var(--sub); font-variant-numeric: tabular-nums; font-size: 12.5px; text-align: right; white-space: nowrap; }
    .chr-list .pet-row.me { grid-template-columns: auto minmax(0, 1fr) auto auto; }
    .chr-list .pet-row.me.now { box-shadow: inset 2px 0 0 var(--self); }
    .chr-list .ib.arm { width: auto; padding: 0 8px; color: var(--bad); border: 1px solid color-mix(in srgb, var(--bad) 55%, transparent); font-size: 12px; }
    .chr-list .ib { border: 1px solid transparent; background: transparent; padding: 0; cursor: pointer; font: inherit; }`;

  const shown = () => CUR.picked(h?.get('chars.show'));
  const fmt = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString('en-US') : '–');
  const iconOf = (key) => `<img class="pet-ic" src="${CUR.icon(key)}" alt="" draggable="false">`;
  const when = (ms) => (ms > 0 ? new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const syncAllNone = (toAdd, toTake) => { for (const b of document.querySelectorAll('[data-chrall]')) b.disabled = b.dataset.on === '1' ? !toAdd : !toTake; };
  async function save(next) { await h.set('chars.show', next); drawCur(); }

  function drawCur() {
    const box = $('chrCur');
    if (!box) return;
    const on = shown();
    const me = chars?.chars?.find((c) => c.current) || chars?.chars?.[0] || null;
    box.innerHTML = CUR.LIST.map((k) => {
      const ticked = on.includes(k.key);
      const x = me ? CUR.valueOf(me, k.key) : null;
      return `<div class="pet-row${ticked ? ' on' : ''}" role="listitem"><label class="trk-check"><input type="checkbox" data-chr="${esc(k.key)}" ${ticked ? 'checked' : ''} aria-label="${esc(t(k.name))}"></label>${iconOf(k.key)}<div class="trk-main"><span class="trk-name">${esc(t(k.name))}</span></div><span class="chr-v">${x ? `${fmt(x.v)}${x.max ? ` / ${fmt(x.max)}` : ''}${x.bonus > 0 ? ` +${fmt(x.bonus)}` : ''}` : ''}</span></div>`;
    }).join('');
    const count = $('chrCount');
    if (count) count.textContent = t('{n} shown', { n: on.length });
    syncAllNone(on.length < CUR.LIST.length, on.length > 0);
    box.querySelectorAll('[data-chr]').forEach((el) => {
      el.onchange = () => {
        const now = shown().filter((k) => k !== el.dataset.chr);
        if (el.checked) now.push(el.dataset.chr);
        save(now);
      };
    });
  }

  function drawChars() {
    const box = $('chrList');
    if (!box) return;
    const list = chars?.chars || [];
    if (!list.length) { box.innerHTML = `<div class="trk-empty">${esc(t('Join a character with DaevaMeter running to see it here'))}</div>`; return; }
    box.innerHTML = list.map((c) => {
      const where = [c.serverName || String(c.server), c.legion, c.level ? t('Lv {n}', { n: c.level }) : ''].filter(Boolean).join(' · ');
      const icon = DM.CLASS_ICONS?.[c.cls];
      const seen = c.current ? t('Playing now') : c.seenAt ? t('Last played {t}', { t: when(c.seenAt) }) : t('Not joined with DaevaMeter yet');
      return `<div class="pet-row me${c.current ? ' now' : ''}" role="listitem">${icon ? `<img class="pet-ic" src="${icon}" alt="${esc(t(DM.classInfo(c.cls).name))}">` : '<span class="pet-ic"></span>'}<div class="trk-main"><span class="trk-name">${esc(c.name)}</span><small class="trk-meta">${esc(where)}</small></div><span class="chr-v">${esc(seen)}</span>`
        + (c.current ? '<span></span>' : `<button type="button" class="ib" data-chrrm="${esc(c.key)}" title="${esc(t('Remove until you play it again'))}" aria-label="${esc(t('Remove {name}', { name: c.name }))}">${X}</button>`) + '</div>';
    }).join('');
    box.querySelectorAll('[data-chrrm]').forEach((b) => {
      b.onclick = () => {
        if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = t('Remove'); return; }
        api.invoke('characters-remove', b.dataset.chrrm).catch(() => {});
      };
      b.onmouseleave = () => { if (b.classList.contains('arm')) { b.classList.remove('arm'); b.innerHTML = X; } };
    });
  }

  async function mount(helpers) {
    h = helpers;
    if (!document.getElementById('chrStyle')) { const s = document.createElement('style'); s.id = 'chrStyle'; s.textContent = STYLE; document.head.appendChild(s); }
    if (!off) off = api.on('characters', (d) => { if (d && Array.isArray(d.chars)) { chars = d; drawChars(); drawCur(); } });
    document.querySelectorAll('[data-chrall]').forEach((b) => {
      b.onclick = () => {
        const cur = shown(), keys = CUR.LIST.map((k) => k.key);
        save(b.dataset.on === '1' ? PICK.all(cur, keys).next : PICK.none(cur, keys));
      };
    });
    drawCur();
    drawChars();
    const d = await api.invoke('characters-get').catch(() => null);
    if (d && Array.isArray(d.chars)) { chars = d; drawChars(); drawCur(); }
  }
  function changed() { drawCur(); }

  window.DMCharsTab = { mount, changed };
})();
