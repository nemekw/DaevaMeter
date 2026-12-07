'use strict';
(() => {
  const api = window.meter;
  const wrap = document.getElementById('wrap');
  const forced = Number(new URLSearchParams(location.search).get('scale'));
  let layer = null;
  let connected = false;

  function place() {
    const l = layer;
    const show = !!(connected && l && l.visible && S);
    wrap.hidden = !show;
    if (!show) { if (popKind) closePop(); return; }
    const k = forced >= 0.25 && forced <= 4 ? forced : l.scale > 0 && l.scale <= 4 ? l.scale : 1;
    wrap.style.width = `${l.width}px`;
    wrap.style.height = `${l.height}px`;
    wrap.style.transform = `scale(${k})`;
    const want = l.pop || null;
    if (want !== popKind) { if (want) openPop(want); else closePop(); }
  }

  api.on('layer', (l) => { layer = l; place(); });
  api.on('connection', (up) => { connected = up; place(); });
  setInterval(place, 250);
})();
