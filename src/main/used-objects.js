'use strict';

const fs = require('fs');
const path = require('path');
const { nodeAliases } = require('../shared/nodes');

const MAX_ITEMS = 5000;
const MAX_MAPS = 6;

const isCode = (c) => Number.isInteger(c) && c >= 1_000_000 && c <= 9_999_999;
const isTime = (t) => Number.isFinite(t) && t > 0 && t < 8.64e15;
const cleanMapName = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 80);
const word = (v) => (typeof v === 'string' ? v.trim().slice(0, 40) : '');
const iconName = (v) => (typeof v === 'string' && /^[A-Za-z0-9_]{3,80}$/.test(v) ? v : '');

class UsedObjects {
  constructor({ file = null, known = null } = {}) {
    this.file = file;
    this.known = new Map();
    this.cubes = new Set();
    this.nodes = new Map();
    this.alias = nodeAliases(known);
    for (const [code, o] of Object.entries(known?.objects || known || {})) {
      if (!/^\d+$/.test(code) || !o) continue;
      const c = Number(code);
      if (typeof o.name === 'string' && o.name) this.known.set(c, o.name);
      if (o.kind === 'cube') this.cubes.add(c);
      else if (o.kind === 'node' && isCode(c) && typeof o.name === 'string' && o.name && !this.alias.has(c)) this.nodes.set(c, { name: o.name, type: word(o.type), faction: word(o.faction), where: word(o.where), icon: iconName(o.icon) });
    }
    this.items = new Map();
    this.timer = null;
    this.dirty = false;
    this.load();
  }

  load() {
    if (!this.file) return;
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); } catch { return; }
    let d;
    try { d = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch { d = undefined; }
    if (!d || typeof d !== 'object' || !Array.isArray(d.items) || (Number(d.version) || 1) > 1) {
      try { fs.copyFileSync(this.file, this.file + '.bak'); } catch {  }
      if (!d || !Array.isArray(d?.items)) return;
    }
    let dropped = false;
    const read = new Set();
    for (const x of d.items) {
      const it = this._clean(x);
      const asKept = it?.code;
      if (it && this.alias.has(it.code)) { it.code = this.alias.get(it.code); this.dirty = true; }
      if (!it || !this.nodes.has(it.code)) { if (x && typeof x === 'object') dropped = true; continue; }
      if (x && typeof x.name === 'string' && x.name) dropped = true;
      if (read.has(asKept)) continue;
      read.add(asKept);
      const was = this.items.get(it.code);
      if (!was) this.items.set(it.code, it);
      else {
        const newer = it.last > was.last ? it : was, older = newer === it ? was : it;
        was.uses = Math.min(was.uses + it.uses, 1e9);
        was.kind = newer.kind;
        was.maps = [...newer.maps, ...older.maps].filter((m, i, all) => all.findIndex((y) => y.id === m.id) === i).slice(0, MAX_MAPS);
        was.first = Math.min(was.first, it.first);
        was.last = Math.max(was.last, it.last);
      }
    }
    if (dropped) {
      const old = this.file.replace(/\.json$/i, '') + '.before-1.7.26.json';
      try { if (!fs.existsSync(old)) fs.copyFileSync(this.file, old); } catch {  }
      this.dirty = true;
    }
    this._trim();
  }

  _clean(x) {
    if (!x || typeof x !== 'object' || !isCode(x.code)) return null;
    const last = isTime(x.last) ? Math.round(x.last) : null;
    const first = isTime(x.first) ? Math.round(x.first) : last;
    if (last == null) return null;
    const maps = [];
    for (const m of Array.isArray(x.maps) ? x.maps : []) {
      if (!m || typeof m !== 'object' || !Number.isInteger(m.id) || m.id < 0 || m.id > 1e9 || maps.some((y) => y.id === m.id)) continue;
      maps.push({ id: m.id, name: cleanMapName(m.name) });
      if (maps.length >= MAX_MAPS) break;
    }
    return {
      code: x.code,
      kind: Number.isInteger(x.kind) && x.kind >= 0 && x.kind <= 255 ? x.kind : 0,
      uses: Number.isInteger(x.uses) && x.uses > 0 ? Math.min(x.uses, 1e9) : 1,
      first: Math.min(first, last),
      last,
      maps,
    };
  }

  _trim() {
    if (this.items.size <= MAX_ITEMS) return;
    const old = [...this.items.values()].sort((a, b) => a.last - b.last).slice(0, this.items.size - MAX_ITEMS);
    for (const it of old) this.items.delete(it.code);
  }

  add(u) {
    if (u && this.alias.has(u.code)) u = { ...u, code: this.alias.get(u.code) };
    if (!u || !isCode(u.code) || !this.nodes.has(u.code)) return null;
    const at = isTime(u.at) ? Math.round(u.at) : Date.now();
    let it = this.items.get(u.code);
    if (!it) {
      it = { code: u.code, kind: 0, uses: 0, first: at, last: at, maps: [] };
      this.items.set(u.code, it);
    }
    if (Number.isInteger(u.kind) && u.kind >= 0 && u.kind <= 255) it.kind = u.kind;
    it.uses = Math.min(it.uses + 1, 1e9);
    it.first = Math.min(it.first, at);
    it.last = Math.max(it.last, at);
    if (Number.isInteger(u.map) && u.map > 0 && u.map <= 1e9) {
      it.maps = [{ id: u.map, name: cleanMapName(u.mapName) }, ...it.maps.filter((m) => m.id !== u.map)].slice(0, MAX_MAPS);
    }
    this._trim();
    this.saveSoon();
    return { item: this.view(u.code), isNew: false };
  }

  nameOf(code) {
    return this.known.get(code) || null;
  }

  view(code) {
    const n = this.nodes.get(code);
    if (!n) return null;
    const it = this.items.get(code);
    return {
      code, kind: it?.kind || 0, name: n.name, known: n.name, custom: false, cube: false, type: n.type, faction: n.faction, where: n.where, icon: n.icon || '',
      uses: it?.uses || 0, first: it?.first || 0, last: it?.last || 0, maps: (it?.maps || []).map((m) => ({ ...m })),
    };
  }

  list() {
    return [...this.nodes.keys()].map((code) => this.view(code)).sort((a, b) => a.name.localeCompare(b.name) || a.code - b.code);
  }

  saveSoon() {
    this.dirty = true;
    if (!this.file) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 2000);
    this.timer.unref?.();
  }

  save() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.file || !this.dirty) return;
    this.dirty = false;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, items: [...this.items.values()] }));
      fs.renameSync(tmp, this.file);
    } catch { this.dirty = true;  }
  }
}

module.exports = { UsedObjects };
