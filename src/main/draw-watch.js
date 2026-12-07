'use strict';

const LATE_MS = 3000;
const TIMES = 3;
const WITHIN_MS = 5 * 60 * 1000;
const FIGHTING_MS = 5000;
const TICK_MS = 100;

function notCounted(r, c) {
  const wait = Number(r?.wait), ticks = Number(r?.ticks), gap = Number(r?.gap);
  if (!Number.isFinite(wait) || !Number.isFinite(ticks) || !Number.isFinite(gap)) return 'bad report';
  if (wait < LATE_MS || wait > 10 * 60 * 1000) return 'not late';
  if (c.withoutGpu) return 'already drawing without the graphics card';
  if (!(c.shownFor >= wait + 500)) return 'the meter was not on screen the whole time';
  if (!c.gameInFront) return 'the game was not in front';
  if (r.why !== 'menu' && !(c.fightingAgo <= FIGHTING_MS)) return 'not fighting';
  if (ticks < Math.floor((wait / TICK_MS) * 0.5) || gap > 600) return 'the page itself was held up';
  return null;
}

class DrawWatch {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.late = [];
    this.state = 'watching';
  }

  report(r, c) {
    if (this.state !== 'watching') return { counted: false, why: 'already told', count: this.late.length, tell: false };
    const why = notCounted(r, c);
    if (why) return { counted: false, why, count: this.late.length, tell: false };
    const now = this.now();
    this.late = this.late.filter((x) => now - x.at < WITHIN_MS);
    this.late.push({ at: now, wait: Number(r.wait) });
    const tell = this.late.length >= TIMES;
    if (tell) this.state = 'telling';
    return { counted: true, why: null, count: this.late.length, tell };
  }

  worst() { return this.late.reduce((m, x) => Math.max(m, x.wait), 0); }

  telling() { return this.state === 'telling'; }

  answered() { this.state = 'done'; }
}

function frontAllAlong(front, waitMs, now) {
  if (!front || !(front.since > 0) || front.since > now - waitMs + 500) return false;
  return front.on || (front.until > 0 && now - front.until <= 3000);
}

module.exports = { DrawWatch, frontAllAlong };
