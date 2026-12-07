'use strict';

const TICK_MS = [800, 1200];
const SHOP_MS = 180000;
const ASK_MS = 2000;
const PET_ITEMS = [534760000, 534770000];

function togglesOf(k) {
  const s = new Set();
  const cls = k && typeof k === 'object' && k.classes && typeof k.classes === 'object' ? k.classes : {};
  for (const c of Object.values(cls)) for (const id of Array.isArray(c?.toggles) ? c.toggles : []) if (Number.isInteger(id) && id > 0) s.add(id);
  return s;
}

function itemsOf(d) {
  const m = new Map();
  const items = d && typeof d === 'object' && d.items && typeof d.items === 'object' ? d.items : {};
  for (const [k, v] of Object.entries(items)) {
    const item = Number(k);
    if (Number.isInteger(item) && item >= PET_ITEMS[0] && item < PET_ITEMS[1] && Number.isInteger(v) && v >= 1 && v <= 20000) m.set(item, v);
  }
  return m;
}

function cardsOf(goods, items) {
  return [...goods].sort((a, b) => a.id - b.id).map((g, i) => {
    const pet = items.get(g.item);
    return { slot: i + 1, item: g.item, pet: pet || (g.item >= PET_ITEMS[0] && g.item < PET_ITEMS[1] ? 0 : null), id: g.id, bought: !!g.bought };
  });
}

class PetShop {
  constructor(items, classes = null, fired = null) {
    this.items = itemsOf(items);
    this.toggles = togglesOf(classes);
    this.fired = new Set([...(fired || [])].filter(Number.isInteger));
    this.mine = new Map();
    this.seq = 0;
    this.next = 0;
    this.boughtNow = new Map();
    this.open = false;
    this.at = 0;
    this.cat = 0;
    this.cards = [];
    this.why = '';
    this.whyId = null;
    this.dirty = false;
    this.ask = null;
    this.list = null;
  }

  onEvent(ev, selfId) {
    switch (ev.t) {
      case 'shopAsk':
        if (!ev.ok) break;
        this.ask = { cat: ev.cat, ts: ev.ts };
        if (this.list && this.list.ev.cat === ev.cat && Math.abs(ev.ts - this.list.ev.ts) <= ASK_MS) this.take(this.list.ev);
        break;
      case 'shop':
        if (this.ask && this.ask.cat === ev.cat && Math.abs(ev.ts - this.ask.ts) <= ASK_MS) this.take(ev);
        else if (this.open && ev.cat === this.cat) this.take(ev, true);
        else this.list = { ev };
        break;
      case 'shopBought': this.bought(ev); break;
      case 'cast': if (selfId && ev.actor === selfId && !this.ticking(ev) && !this.notYou(ev) && !PetShop.notPlayed(ev.skill)) this.close('skill', ev.skill); break;
      case 'zone': this.close('teleport'); break;
      case 'map': if (!ev.weak) this.close('map'); break;
      case 'newconn':
        this.boughtNow.clear();
        this.close('connection');
        break;
      case 'roster': this.boughtNow.clear(); this.close('character'); break;
      case 'link': if (ev.login) { this.boughtNow.clear(); this.close('character'); } break;
      case 'death': if (selfId && ev.id === selfId) this.close('death'); break;
      default: break;
    }
  }

  ticking(ev) {
    const k = ev.skill;
    if (!Number.isInteger(k)) return false;
    const prev = this.mine.get(k);
    const run = prev && ev.ts - prev.at >= TICK_MS[0] && ev.ts - prev.at <= TICK_MS[1] ? prev.run + 1 : 0;
    if (this.mine.size > 400) this.mine.clear();
    this.mine.set(k, { at: ev.ts, run });
    if (k % 10 === 0) return false;
    if (this.toggles.has(Math.floor(k / 10000) * 10000)) return true;
    return run >= 2 && k >= 11_000_000 && k <= 19_999_999 && k % 1_000_000 >= 1000;
  }

  notYou(ev) {
    const k = ev.skill;
    return Number.isInteger(k) && ((k % 10 !== 0 && this.fired.has(k)) || (k >= 1_000_000 && k <= 1_999_999));
  }

  static notPlayed(k) {
    if (!Number.isInteger(k)) return false;
    if (k >= 30_000_000 && k <= 39_999_999) return true;
    if (k >= 11_000_000 && k <= 19_999_999) {
      const n = k % 1_000_000;
      if (n < 100) return true;
      if (k >= 18_000_101 && k <= 18_000_104) return true;
      if (n >= 1000 && k % 10 !== 0) return true;
    }
    return false;
  }

  static firedFrom(gd) {
    return [...(gd?.selfFiredSet || [])].filter((k) => Number.isInteger(k) && k % 10 !== 0 && k % 1_000_000 >= 1000);
  }

  bought(ev) {
    if (!this.open || ev.cat !== this.cat) return;
    const c = this.cards.find((x) => x.id === ev.id);
    if (!c) return;
    c.bought = true;
    this.boughtNow.set(`${ev.cat}:${ev.id}`, this.next);
    this.dirty = true;
  }

  take(ev, same = false) {
    this.ask = null;
    this.list = null;
    if (!same) { this.seq++; this.at = ev.ts; }
    this.open = true;
    this.cat = ev.cat;
    this.next = ev.next;
    this.cards = cardsOf(Array.isArray(ev.goods) ? ev.goods : [], this.items);
    for (const [k, next] of this.boughtNow) if (next !== ev.next) this.boughtNow.delete(k);
    for (const c of this.cards) if (this.boughtNow.has(`${ev.cat}:${c.id}`)) c.bought = true;
    this.why = '';
    this.dirty = true;
  }

  close(why, id = null) {
    this.ask = null;
    this.list = null;
    if (!this.open) return;
    this.open = false;
    this.why = why;
    this.whyId = Number.isInteger(id) ? id : null;
    this.dirty = true;
  }

  tick(now) {
    if (this.open && now - this.at > SHOP_MS) this.close('time');
  }

  away() { this.ask = null; this.list = null; this.mine.clear(); this.boughtNow.clear(); this.close('away'); }

  state() {
    const s = { seq: this.seq, open: this.open, cat: this.cat, cards: this.open ? this.cards.map((c) => ({ ...c })) : [], why: this.why };
    if (!this.open && this.why === 'skill' && Number.isInteger(this.whyId)) s.whyId = this.whyId;
    return s;
  }
}

const POINTER_MS = 300;
const BACK_MS = 1500;

class ShopEnd {
  constructor() { this.start(0); }

  start(now) {
    this.openAt = now;
    this.seen = false;
    this.hidAt = 0;
  }

  pause() { this.hidAt = 0; }

  cursor(c, now) {
    if (c && c.shown) { this.seen = true; this.hidAt = 0; return ''; }
    if (!this.seen) return '';
    if (!this.hidAt) this.hidAt = now;
    return this.check(now);
  }

  check(now) { return this.hidAt && now - this.hidAt >= POINTER_MS ? 'pointer' : ''; }

  due(now) { return this.hidAt ? Math.max(1, this.hidAt + POINTER_MS - now) : 0; }

  landBack(froms, now) {
    if (!Array.isArray(froms) || now - this.openAt < BACK_MS) return '';
    return froms.some((f) => Number.isFinite(f) && f < this.openAt) ? 'minimap' : '';
  }

  static away(o = {}) {
    return o.closed ? 'game closed' : o.hud ? 'Edit HUD layout' : !o.inFront ? 'game not in front' : o.minimized ? 'game minimized' : '';
  }
}

module.exports = { PetShop, ShopEnd };
