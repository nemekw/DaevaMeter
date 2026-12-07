'use strict';

const MAX_TRACKED = 4000;

class AccuracyCheck {
  constructor(world) {
    this.world = world;
    this.mobs = new Map();
    this.reset();
  }

  reset() {
    this.mobs.clear();
    this.matched = 0;
    this.matchedHp = 0;
    this.unmatched = 0;
    this.unmatchedHp = 0;
    this.hits = 0;
    this.silent = 0;
  }

  onEvent(ev) {
    switch (ev.t) {
      case 'spawn': {
        const w = this.world;
        if (!ev.code || w.summonSpawns.has(ev.id) || w.gd?.npc?.(ev.code)?.d) break;
        if (this.mobs.size >= MAX_TRACKED) this.mobs.delete(this.mobs.keys().next().value);
        this.mobs.set(ev.id, { hp: ev.curHp || ev.maxHp || -1, pend: 0 });
        break;
      }
      case 'dmg':
      case 'dot': {
        const m = this.mobs.get(ev.target);
        if (m && ev.dmg > 0) { m.pend++; this.hits++; }
        break;
      }
      case 'hp': {
        const m = this.mobs.get(ev.id);
        if (!m) break;
        if (m.hp >= 0) {
          const drop = m.hp - ev.hp;
          if (drop > 0) {
            if (m.pend > 0) { this.matched++; this.matchedHp += drop; }
            else if (ev.hp > 0) { this.unmatched++; this.unmatchedHp += drop; }
          } else if (drop === 0 && m.pend > 0) {
            this.silent += m.pend;
          }
        }
        m.hp = ev.hp;
        m.pend = 0;
        break;
      }
      case 'death':
        this.mobs.delete(ev.id);
        break;
      case 'newconn':
        this.mobs.clear();
        break;
      default:
        break;
    }
  }

  summary() {
    const hp = this.matchedHp + this.unmatchedHp;
    return {
      hpUpdates: this.matched + this.unmatched,
      hpMatchedPct: hp ? (100 * this.matchedHp) / hp : null,
      unmatched: this.unmatched,
      hits: this.hits,
      silentHits: this.silent,
    };
  }
}

module.exports = { AccuracyCheck };
