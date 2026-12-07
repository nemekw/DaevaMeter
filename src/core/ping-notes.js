'use strict';

const RATINGS = { 0: 'no rating', 1: 'good', 2: 'fair', 3: 'poor' };
function rating(level) {
  if (!Number.isInteger(level)) return 'none';
  return `${RATINGS[level] || 'level'} (${level})`;
}

class PingNotes {
  constructor(note, { settle = 60000, every = 15 * 60000 } = {}) {
    this.note = note;
    this.settle = settle;
    this.every = every;
    this.set = '';
    this.members = [];
    this.since = 0;
    this.told = 0;
    this.base = new Map();
    this.selfKey = null;
    this.parser = null;
    this.rejectsTold = new Set();
    this.samplesTold = new Set();
    this.unmatchedTold = new Set();
  }

  tick(world, parser, now = Date.now()) {
    const ms = world.party?.members || [];
    const sig = ms.map(key).sort().join(',');
    if (sig !== this.set) {
      if (this.members.length > 1 && this.told && now - this.told >= this.settle) this._summary(world, now, false);
      this.set = sig;
      this.since = now;
      this.told = 0;
      this.base = new Map(ms.map((m) => [key(m), world.statusSeen?.get(key(m))?.n || 0]));
    }
    this.members = ms.slice();
    const self = world.selfMember?.();
    if (self) this.selfKey = key(self);
    if (ms.length > 1 && now - (this.told || this.since) >= (this.told ? this.every : this.settle)) this._summary(world, now);

    if (parser !== this.parser) { this.parser = parser; this.rejectsTold.clear(); this.samplesTold.clear(); }
    if (parser) {
      for (const [why, n] of parser.rejects || []) {
        if (!why.startsWith('member status ') || this.rejectsTold.has(why)) continue;
        this.rejectsTold.add(why);
        this.note(`party ping: a member status report was turned away (${why.slice('member status '.length)}; ${n} so far)`);
      }
      for (const [len, bytes] of parser.statusSamples || []) {
        if (this.samplesTold.has(len)) continue;
        this.samplesTold.add(len);
        this.note(`party ping: the turned-away report (packet of ${len} bytes): ${bytes}`);
      }
      for (const [len, bytes] of parser.partySamples || []) {
        if (this.samplesTold.has(`list ${len}`)) continue;
        this.samplesTold.add(`list ${len}`);
        this.note(`party: a party list the meter couldn't read (packet of ${len} bytes; ${parser.rejects?.get('party list unreadable') || 1} so far): ${bytes}`);
      }
    }
    for (const [k, o] of world.statusUnmatched || []) {
      if (this.unmatchedTold.has(k)) continue;
      this.unmatchedTold.add(k);
      this.note(`party ping: reports about ${k} match no party member (rated ${rating(o.level)}, level ${o.lvl}); the party: ${ms.map((m) => `${nameOf(world, m)} ${key(m)}`).join(', ') || 'none'}`);
    }
  }

  _summary(world, now, current = true) {
    const parts = this.members.map((m) => {
      const k = key(m);
      const who = `${nameOf(world, m)} ${k}`;
      const roster = `roster ${m.rosterPing === undefined ? 'none' : rating(m.rosterPing)}`;
      if (k === this.selfKey) return `${who} (you): ${roster}`;
      const seen = world.statusSeen?.get(k);
      const n = (seen?.n || 0) - (this.base.get(k) || 0);
      const id = current ? world.charToEntity?.get(k) || (m.name && world.nameIndex?.get(m.name)) || world.globalToSession?.get(m.charId) || 0 : 0;
      const row = !current ? '' : !id ? '; no player of theirs seen yet' : world.memberFor?.(id) === m ? '' : `; player ${id} isn't matched to them`;
      return `${who}: ${n > 0 ? `${n} report${n === 1 ? '' : 's'}, last ${rating(seen.level)}` : 'no reports'}; ${roster}${row}`;
    });
    this.note(`party ping (${Math.round((now - this.since) / 1000)} s with these members): ${parts.join(' · ')}`);
    this.told = now;
  }
}

function key(m) {
  return `${m.charId}/${m.serverId}`;
}

function nameOf(world, m) {
  if (m.name) return m.name;
  const id = world.charToEntity?.get(key(m));
  return (id && world.players?.get(id)?.name) || 'unnamed';
}

module.exports = { PingNotes };
