'use strict';

const COMBAT_MS = 15000;

class InCombat {
  constructor(world, ms = COMBAT_MS) {
    this.world = world;
    this.ms = ms;
    this.at = -Infinity;
    this.epoch = world?.zoneEpoch || 0;
    this.tpAt = -Infinity;
    this.atSinceTp = -Infinity;
  }

  onEvent(ev) {
    const ep = this.world?.zoneEpoch || 0;
    if (ev?.t === 'newconn') { this.epoch = ep; this.at = -Infinity; this.atSinceTp = -Infinity; this.tpAt = -Infinity; }
    else if (ep !== this.epoch) {
      this.epoch = ep;
      const since = this.world?.zoneSince;
      const fresh = Number.isFinite(since) && this.tpAt >= since;
      this.at = fresh ? this.atSinceTp : Number.isFinite(since) && this.at >= since ? this.at : -Infinity;
      this.tpAt = -Infinity;
      this.atSinceTp = -Infinity;
    }
    if (ev?.t === 'zone' && Number.isFinite(ev.ts)) { this.tpAt = ev.ts; this.atSinceTp = -Infinity; }
    const me = this.world?.self?.id;
    if (!me || !ev || !Number.isFinite(ev.ts)) return false;
    let fighting = false;
    if (ev.t === 'dmg' || ev.t === 'dot') {
      const by = this.world.resolve ? this.world.resolve(ev.actor) : ev.actor;
      fighting = (by === me && ev.target !== me) || (ev.target === me && by !== me);
    } else if (ev.t === 'heal') {
      fighting = (this.world.resolve ? this.world.resolve(ev.actor) : ev.actor) === me;
    } else if (ev.t === 'windup') {
      fighting = !!ev.target && ev.actor !== me && ev.actor !== ev.target && (ev.target === me || (!this.world.isNamedPlayer?.(ev.actor) && !!this.world.groupIds?.()?.has(ev.target)));
    }
    if (fighting && ev.ts > this.at) this.at = ev.ts;
    if (fighting && ev.ts > this.atSinceTp) this.atSinceTp = ev.ts;
    return fighting;
  }

  active(now) {
    return Number.isFinite(now) && now - this.at < this.ms && now - this.at > -this.ms;
  }

  reset() {
    this.at = -Infinity;
    this.atSinceTp = -Infinity;
    this.tpAt = -Infinity;
    this.epoch = this.world?.zoneEpoch || 0;
  }
}

module.exports = { InCombat };
