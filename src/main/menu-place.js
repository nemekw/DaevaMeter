'use strict';
const GAP = 6;
const MIN_ROOM = 80;

function planMenu({ top, meterH, workArea, below, menuH }) {
  const wa = workArea;
  const b = Math.round(below);
  const h = Math.ceil(menuH);
  const downRoom = wa.y + wa.height - top - b - GAP;
  const upRoom = top - wa.y - 2 - GAP;
  let menuTop;
  let room = h;
  if (h <= downRoom) menuTop = b;
  else if (h <= upRoom) menuTop = -(h + 2);
  else if (downRoom >= upRoom) { room = Math.max(MIN_ROOM, downRoom); menuTop = b; }
  else { room = Math.max(MIN_ROOM, upRoom); menuTop = -(room + 2); }
  const lift = Math.max(0, -menuTop);
  return { lift, top: menuTop, room, height: lift + Math.max(meterH, menuTop + room + GAP), y: top - lift };
}

module.exports = { planMenu };
