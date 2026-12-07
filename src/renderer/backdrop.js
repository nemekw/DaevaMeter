'use strict';
window.addEventListener('mousedown', () => window.meter.invoke('dismiss-pop'), true);
window.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('wheel', () => window.meter.invoke('dismiss-pop'), { passive: true });
