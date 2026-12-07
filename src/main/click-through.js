'use strict';
function rectangles(value) {
  if (!Array.isArray(value) || value.length > 12) return [];
  return value.filter(r => r && [r.x,r.y,r.width,r.height].every(Number.isFinite) && r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0 && r.width <= 10000 && r.height <= 10000).map(r => ({ x:r.x, y:r.y, width:r.width, height:r.height }));
}
function shouldIgnore({ enabled, popupOpen, pressed, point, bounds, regions }) {
  if (popupOpen) return false;
  const x = point.x - bounds.x, y = point.y - bounds.y;
  if (!enabled) return !pressed && !(x >= 0 && y >= 0 && x < bounds.width && y < bounds.height);
  const interactive = regions?.length ? regions : [{ x: bounds.width - 100, y: 0, width: 100, height: 44 }];
  return !interactive.some(r => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
}
module.exports = { rectangles, shouldIgnore };
