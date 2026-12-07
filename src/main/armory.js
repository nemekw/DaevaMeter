'use strict';

const fs = require('fs');
const path = require('path');

const GLOBAL_REGION = { 1: 'nae', 2: 'naw', 3: 'eu', 4: 'la', 5: 'as' };
const SITES = {
  global: { base: 'https://aion2.plaync.com', lang: 'en-US', referer: 'https://aion2.plaync.com/en-us/characters/index' },
  kr: { base: 'https://aion2.plaync.com', lang: 'ko', referer: 'https://aion2.plaync.com/ko-kr/characters/index' },
  tw: { base: 'https://tw.ncsoft.com/aion2', lang: 'zh-TW', referer: 'https://tw.ncsoft.com/aion2/characters/index' },
};
const GLOBAL_SEARCH = 'https://api-search.plaync.com/aion2global/search/v2/character';
const FRESH_MS = 20 * 60000;
const RETRY_MS = 5 * 60000;
const NETWORK_RETRY_MS = 3 * 60000;
const PAUSE_MS = 10 * 60000;
const TIMEOUT_MS = 10000;
const IDS_MAX = 2000;
const DETAILS_MAX = 600;
const DETAIL_FRESH_MS = 20 * 60000;
const ITEMS_AT_ONCE = 4;
const PROFILES_MAX = 60;

const clean = (s, n = 80) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
const int = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : 0; };
const flag = (v) => v === true || v === 1 || v === '1' || v === 'Y' || v === 'y' || v === 'true';
const icon = (u) => { try { const x = new URL(String(u)); return x.protocol === 'https:' && x.hostname === 'assets.playnccdn.com' ? x.href : null; } catch { return null; } };

class LookupError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

class Armory {
  constructor({ fetch, userDir, version = '', now = () => Date.now(), asian = () => 'KR', timeout = TIMEOUT_MS, onDemand = false }) {
    this.fetch = fetch;
    this.onDemand = onDemand === true;
    this.profiles = new Map();
    this.profilePending = new Map();
    this.profileFailed = new Map();
    this.itemFailed = new Map();
    this.itemQueue = new Map();
    this.itemWaiting = [];
    this.itemRunning = 0;
    this.timeout = timeout;
    this.now = now;
    this.asian = asian;
    this.ua = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 DaevaMeter/${version}`;
    this.file = userDir ? path.join(userDir, 'players-cache.json') : null;
    this.ids = new Map();
    this.details = new Map();
    this.lookupController = new AbortController();
    this.pausedUntil = 0;
    this._load();
  }

  _load() {
    if (!this.file) return;
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [k, v] of Object.entries(d.ids || {}).slice(-IDS_MAX)) if (typeof k === 'string' && k.length < 80 && v && typeof v.id === 'string' && v.id.length < 200) this.ids.set(k, { id: v.id, at: int(v.at) });
    } catch {  }
  }

  _saveLater() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        const doc = { version: 1, ids: Object.fromEntries(this.ids) };
        fs.writeFileSync(this.file + '.tmp', JSON.stringify(doc));
        fs.renameSync(this.file + '.tmp', this.file);
      } catch {  }
    }, 3000);
    this.saveTimer.unref?.();
  }

  static site(serverId, asian = 'KR') {
    const id = int(serverId);
    if (id < 1000 || id > 2999) return null;
    const digit = Math.floor(id / 100) % 10;
    if (digit === 0) return { kind: asian === 'TW' ? 'tw' : 'kr', region: null, race: Math.floor(id / 1000) };
    const region = GLOBAL_REGION[digit];
    return region ? { kind: 'global', region, race: Math.floor(id / 1000) } : null;
  }

  async _fast(url, site, signal) {
    if (!this.onDemand) throw new LookupError('NC’s character pages aren’t used in this version', 'off');
    signal?.throwIfAborted();
    const paused = () => { if (this.pausedUntil > this.now()) throw new LookupError('NC’s site asked for a pause: trying again later', 'paused'); };
    paused();
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = null;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => { try { ctl?.abort(); } catch {  } reject(new LookupError(`couldn’t reach NC’s site (no answer in ${Math.round(this.timeout / 1000)} s)`, 'network')); }, this.timeout);
    });
    deadline.catch(() => {});
    let onCancel;
    const cancelled = new Promise((_, reject) => {
      onCancel = () => { ctl?.abort(); reject(signal.reason); };
      signal?.addEventListener('abort', onCancel, { once: true });
    });
    cancelled.catch(() => {});
    try {
      let res;
      try {
        res = await Promise.race([this.fetch(url, {
          headers: { Accept: 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9', 'User-Agent': this.ua, Referer: site.referer, Origin: new URL(site.referer).origin },
          signal: ctl?.signal,
        }), deadline, cancelled]);
      } catch (e) {
        signal?.throwIfAborted();
        if (e instanceof LookupError) throw e;
        throw new LookupError(`couldn’t reach NC’s site (${e.name === 'AbortError' ? 'no answer in 10 s' : e.message})`, 'network');
      }
      signal?.throwIfAborted();
      if (res.status === 429 || res.status === 403) {
        const after = int(res.headers?.get?.('retry-after')) * 1000;
        this.pausedUntil = this.now() + Math.max(PAUSE_MS, Math.min(3600000, after || 0));
        throw new LookupError(res.status === 429 ? 'NC’s site said too many requests: pausing lookups for a while' : 'NC’s site refused the request (403): pausing lookups for a while', 'refused');
      }
      if (!res.ok) throw new LookupError(`NC’s site answered ${res.status}`, 'http');
      let text;
      try {
        text = await Promise.race([res.text(), deadline, cancelled]);
      } catch (e) {
        signal?.throwIfAborted();
        if (e instanceof LookupError) throw e;
        throw new LookupError(`couldn’t reach NC’s site (${e.name === 'AbortError' ? 'no answer in 10 s' : e.message})`, 'network');
      }
      signal?.throwIfAborted();
      try { return JSON.parse(text); } catch { throw new LookupError('NC’s site sent something that isn’t data (its pages may have changed)', 'format'); }
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', onCancel); }
  }

  async _pageId(name, serverId, s, key, signal, get) {
    signal?.throwIfAborted();
    const known = this.ids.get(key);
    if (known && this.now() - known.at < 30 * 86400000) return { id: known.id, known: true };
    let url;
    if (s.kind === 'global') {
      url = `${GLOBAL_SEARCH}?keyword=${encodeURIComponent(name)}&serverId=${serverId}&region=${s.region}&localeInfo=en-US&page=1&size=20`;
    } else {
      url = `${SITES[s.kind].base}/api/search/character?keyword=${encodeURIComponent(name)}&race=${s.race}&page=1&size=40&serverId=${serverId}`;
    }
    const d = await get(url, SITES[s.kind], signal);
    signal?.throwIfAborted();
    const list = Array.isArray(d?.list) ? d.list : Array.isArray(d?.data?.list) ? d.data.list : [];
    const hit = list.find((c) => clean(c?.name).toLowerCase() === name.toLowerCase() && int(c?.serverId) === serverId)
      || list.find((c) => clean(c?.name).toLowerCase() === name.toLowerCase() && !c?.serverId);
    if (!hit || typeof hit.characterId !== 'string') throw new LookupError('not found on NC’s character pages (a new character, or not listed yet)', 'notfound');
    let id = hit.characterId;
    try { id = decodeURIComponent(id); } catch {  }
    if (id.length > 200) throw new LookupError('an odd page id from NC’s site', 'format');
    this.ids.delete(key);
    this.ids.set(key, { id, at: this.now() });
    if (this.ids.size > IDS_MAX) this.ids.delete(this.ids.keys().next().value);
    this._saveLater();
    return { id, known: false };
  }

  static item(body) {
    const it = body?.item && typeof body.item === 'object' ? body.item : body?.data && typeof body.data === 'object' ? body.data : body;
    if (!it || typeof it !== 'object' || Array.isArray(it)) return null;
    const list = (v, n) => (Array.isArray(v) ? v : []).slice(0, n);
    const val = (v) => (typeof v === 'number' ? String(v) : clean(v, 24));
    const stat = (x) => ({ name: clean(x?.name, 40), value: val(x?.value), extra: val(x?.extra), exceed: x?.exceed === true });
    const d = {
      name: clean(it.name), grade: clean(it.grade, 20), gradeName: clean(it.gradeName, 30), category: clean(it.categoryName, 40),
      level: int(it.level), enchant: int(it.enchantLevel), maxEnchant: int(it.maxEnchantLevel), maxExceed: int(it.maxExceedEnchantLevel),
      main: list(it.mainStats, 24).map(stat).filter((x) => x.name),
      sub: list(it.subStats, 24).map(stat).filter((x) => x.name),
      skills: list(it.subSkills, 10).map((x) => ({ name: clean(x?.name, 40), level: int(x?.level) })).filter((x) => x.name),
      stones: list(it.magicStoneStat, 12).map((x) => ({ name: clean(x?.name, 40), value: val(x?.value), grade: clean(x?.grade, 20) })).filter((x) => x.name),
      stoneSlots: Math.max(0, Math.min(12, int(it.magicStoneSlotCount))),
      gods: list(it.godStoneStat, 6).map((x) => ({ name: clean(x?.name, 40), desc: clean(x?.desc, 300), grade: clean(x?.grade, 20) })).filter((x) => x.name),
      godSlots: Math.max(0, Math.min(6, int(it.godStoneSlotCount))),
      icon: icon(it.icon),
    };
    return d.name || d.main.length || d.sub.length ? d : null;
  }

  _key(s, sid, nm) { return `${s.kind === 'tw' ? 'tw/' : ''}${sid}/${nm.toLowerCase()}`; }

  async profile(name, serverId, opts = {}) {
    const nm = clean(name, 40);
    const sid = int(serverId);
    if (!nm) throw new LookupError('no name known for this player', 'noname');
    const s = Armory.site(sid, this.asian?.() === 'TW' ? 'TW' : 'KR');
    if (!s) throw new LookupError('their server isn’t known', 'noserver');
    const key = this._key(s, sid, nm);
    const r = this.profiles.get(key);
    if (r && this.now() - r.at < FRESH_MS) return r.p;
    if (opts.retry) this.profileFailed.delete(key);
    const f = this.profileFailed.get(key);
    if (f && this.now() - f.at < f.ms) throw new LookupError(f.msg, f.code);
    if (this.profilePending.has(key)) return this.profilePending.get(key);
    const pending = (async () => {
      try {
        const p = await this._profileNow(nm, sid, s, key, this.lookupController.signal);
        this.profileFailed.delete(key);
        return p;
      } catch (e) {
        if (e instanceof LookupError && ['notfound', 'http', 'format', 'network'].includes(e.code)) {
          this.profileFailed.delete(key);
          this.profileFailed.set(key, { at: this.now(), ms: e.code === 'notfound' ? FRESH_MS : e.code === 'network' ? NETWORK_RETRY_MS : RETRY_MS, msg: e.message, code: e.code });
          if (this.profileFailed.size > 300) this.profileFailed.delete(this.profileFailed.keys().next().value);
        }
        throw e;
      }
    })();
    this.profilePending.set(key, pending);
    try { return await pending; }
    finally { if (this.profilePending.get(key) === pending) this.profilePending.delete(key); }
  }

  async _profileNow(nm, sid, s, key, signal) {
    const site = SITES[s.kind];
    const get = (u) => this._fast(u, site, signal);
    let { id, known } = await this._pageId(nm, sid, s, key, signal, get);
    const q = (pid) => `lang=${site.lang}&characterId=${encodeURIComponent(pid)}&serverId=${sid}${s.region ? `&region=${s.region}` : ''}`;
    const both = (pid) => Promise.all([get(`${site.base}/api/character/info?${q(pid)}`), get(`${site.base}/api/character/equipment?${q(pid)}`)]);
    let info;
    let equip;
    const named = (i) => { const n = clean(i?.profile?.characterName ?? i?.data?.profile?.characterName ?? '', 40); return !n || n.toLowerCase() === nm.toLowerCase(); };
    const empty = (i, q2) => { const x = Armory.profileShape(i, q2, nm, sid, this.now()); return !x.className && !x.level && !x.gear.length; };
    try {
      [info, equip] = await both(id);
      if (known && (!named(info) || empty(info, equip))) throw new LookupError('a page id kept from before is out of date', 'http');
    } catch (e) {
      if (e.code !== 'http' || !known) throw e;
      this.ids.delete(key);
      ({ id, known } = await this._pageId(nm, sid, s, key, signal, get));
      [info, equip] = await both(id);
    }
    signal?.throwIfAborted();
    if (!named(info)) throw new LookupError('not found on NC’s character pages (a new character, or not listed yet)', 'notfound');
    const p = Armory.profileShape(info, equip, nm, sid, this.now());
    if (!p.className && !p.level && !p.gear.length) throw new LookupError('NC’s site sent something that isn’t a character (its pages may have changed)', 'format');
    this.profiles.delete(key);
    this.profiles.set(key, { at: this.now(), p, page: id });
    if (this.profiles.size > PROFILES_MAX) this.profiles.delete(this.profiles.keys().next().value);
    return p;
  }

  static profileShape(info, equip, name, serverId, at = Date.now()) {
    const list = (v, n) => (Array.isArray(v) ? v : []).slice(0, n);
    const p = info?.profile || {};
    const statList = list(info?.stat?.statList, 40);
    const ilvl = statList.find((x) => x?.type === 'ItemLevel' || /^item\s*level$/i.test(String(x?.type || '')));
    const stats = statList.filter((x) => x !== ilvl).map((x) => ({ type: clean(x?.type, 30), name: clean(x?.name, 40), value: int(x?.value), more: list(x?.statSecondList, 6).map((y) => clean(y, 60)).filter(Boolean) })).filter((x) => x.name);
    const tb = info?.title || {};
    const titles = {
      owned: int(tb.ownedCount), total: int(tb.totalCount),
      list: list(tb.titleList, 6).map((x) => ({ name: clean(x?.name, 60), grade: clean(x?.grade, 20), category: clean(x?.equipCategory, 20), stats: list(x?.equipStatList, 8).map((y) => clean(y?.desc, 60)).filter(Boolean) })).filter((x) => x.name),
    };
    const ranking = list(info?.ranking?.rankingList, 12).map((x) => ({
      name: clean(x?.rankingContentsName || x?.contentsName || x?.rankingName || x?.name, 40),
      rank: int(x?.rank ?? x?.ranking), tier: clean(x?.gradeName || x?.tierName || x?.rankingGradeName, 30), point: int(x?.point ?? x?.score),
    })).filter((x) => x.name && x.rank > 0);
    const boards = list(info?.daevanion?.boardList, 12).map((x) => ({
      id: int(x?.id), name: clean(x?.name, 30), icon: icon(x?.icon), open: Math.max(0, int(x?.openNodeCount)), total: Math.max(0, int(x?.totalNodeCount)),
      pct: Math.max(0, Math.min(100, int(x?.openPercent))),
    })).filter((x) => x.name);
    const piece = (x) => ({ slot: int(x?.slotPos), slotName: clean(x?.slotPosName, 30), id: int(x?.id), name: clean(x?.name), grade: clean(x?.grade, 20), enchant: Math.max(0, int(x?.enchantLevel)), exceed: Math.max(0, int(x?.exceedLevel)), icon: icon(x?.icon) });
    const gear = list(equip?.equipment?.equipmentList, 40).map(piece).filter((x) => x.id || x.name);
    const skins = list(equip?.equipment?.skinList, 20).map(piece).filter((x) => x.id || x.name);
    const pw = equip?.petwing || {};
    const one = (x, lvl) => (x && typeof x === 'object' && (x.name || x.id) ? { id: int(x.id), name: clean(x.name), grade: clean(x.grade, 20), level: int(x[lvl]), icon: icon(x.icon) } : null);
    const skills = list(equip?.skill?.skillList, 80).map((x) => ({
      id: int(x?.id), name: clean(x?.name), category: clean(x?.category, 20), level: int(x?.skillLevel ?? x?.level), equipped: flag(x?.equip), acquired: x?.acquired == null ? true : flag(x?.acquired), icon: icon(x?.icon),
    })).filter((x) => x.name);
    const legion = clean(p.legionName || p.guildName || p.regionName, 40);
    return {
      at, source: 'nc', name: clean(p.characterName) || name, server: serverId, serverName: clean(p.serverName, 30),
      level: int(p.characterLevel), className: clean(p.className, 30), race: clean(p.raceName, 20),
      legion: /^(none|-)$/i.test(legion) ? '' : legion, title: clean(p.titleName, 60), titleGrade: clean(p.titleGrade, 20),
      cp: Math.max(0, int(p.combatPower)), itemLevel: Math.max(0, int(ilvl?.value)),
      stats, titles, ranking, boards, gear, skins, skills,
      pet: one(pw.pet, 'level'), wing: one(pw.wing, 'enchantLevel'), wingLook: one(pw.wingSkin, 'enchantLevel'),
    };
  }

  static itemFull(body) {
    const d = Armory.item(body);
    if (!d) return null;
    const it = body?.item && typeof body.item === 'object' ? body.item : body?.data && typeof body.data === 'object' ? body.data : body;
    const mins = new Map((Array.isArray(it.mainStats) ? it.mainStats : []).slice(0, 24).filter((x) => x?.minValue != null && clean(x?.name, 40)).map((x) => [clean(x.name, 40), typeof x.minValue === 'number' ? String(x.minValue) : clean(x.minValue, 24)]));
    for (const m of d.main) { const v = mins.get(m.name); if (v && v !== m.value) m.min = v; }
    const soul = Number(String(it.soulBindRate ?? '').replace('%', ''));
    const lines = (s) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\n{2,}/g, '\n').trim().slice(0, 300);
    const gods = (Array.isArray(it.godStoneStat) ? it.godStoneStat : []).slice(0, 6).map((x) => ({ name: clean(x?.name, 40), desc: lines(x?.desc), grade: clean(x?.grade, 20) })).filter((x) => x.name);
    return { ...d, gods, soul: Number.isFinite(soul) && soul > 0 ? Math.min(100, soul) : 0, equipLevel: int(it.equipLevel) };
  }

  static board(body, boardId = 0) {
    const d = Array.isArray(body?.nodeList) ? body : Array.isArray(body?.data?.nodeList) ? body.data : null;
    if (!d) return null;
    const KIND = { Stat: 's', SkillLevel: 'k', Start: 'o' };
    const id = int(boardId);
    const at = new Set();
    const nodes = [];
    for (const x of d.nodeList.slice(0, 1200)) {
      if (!x || typeof x !== 'object' || !KIND[x.type] || (id && x.boardId != null && int(x.boardId) !== id)) continue;
      const r = int(x.row), c = int(x.col);
      if (r < 0 || c < 0 || r > 60 || c > 60 || at.has(`${r},${c}`)) continue;
      at.add(`${r},${c}`);
      const e = (Array.isArray(x.effectList) ? x.effectList : []).slice(0, 4).map((y) => clean(y?.desc, 60)).filter(Boolean).join(', ');
      nodes.push({ r, c, k: KIND[x.type], g: clean(x.grade, 20).toLowerCase(), on: KIND[x.type] !== 'o' && flag(x.open) ? 1 : 0, n: clean(x.name, 60), e });
      if (nodes.length >= 400) break;
    }
    if (!nodes.some((x) => x.k !== 'o')) return null;
    const r0 = Math.min(...nodes.map((x) => x.r)), c0 = Math.min(...nodes.map((x) => x.c));
    for (const x of nodes) { x.r -= r0; x.c -= c0; }
    const lines = (v) => (Array.isArray(v) ? v : []).slice(0, 60).map((y) => clean(y?.desc, 60)).filter(Boolean);
    const real = nodes.filter((x) => x.k !== 'o');
    return {
      id, rows: Math.max(...nodes.map((x) => x.r)) + 1, cols: Math.max(...nodes.map((x) => x.c)) + 1, nodes,
      open: real.filter((x) => x.on).length, total: real.length, stats: lines(d.openStatEffectList), skills: lines(d.openSkillEffectList),
    };
  }

  _profileOf(name, serverId) {
    const nm = clean(name, 40);
    const sid = int(serverId);
    const s = nm && Armory.site(sid, this.asian?.() === 'TW' ? 'TW' : 'KR');
    if (!s) return null;
    const key = this._key(s, sid, nm);
    const r = this.profiles.get(key);
    return r ? { ...r, key, s, sid } : null;
  }

  profileItem(name, serverId, it, opts = {}) {
    const r = this._profileOf(name, serverId);
    if (!r) return Promise.reject(new LookupError('not looked up', 'notlooked'));
    const g = r.p.gear.find((x) => x.slot === int(it?.slot) && x.id === int(it?.id) && x.enchant === int(it?.enchant));
    if (!g || !g.slot || !g.id) return Promise.reject(new LookupError('not one of their items', 'noitem'));
    const site = SITES[r.s.kind];
    const url = `${site.base}/api/character/equipment/item?lang=${site.lang}&characterId=${encodeURIComponent(r.page)}&serverId=${r.sid}${r.s.region ? `&region=${r.s.region}` : ''}&id=${g.id}&enchantLevel=${g.enchant}&slotPos=${g.slot}`;
    return this._queued(`${r.page}|${g.slot}|${g.id}|${g.enchant}`, r.key, url, site, (body) => Armory.itemFull(body), 'NC’s site sent no details for an item', opts);
  }

  profileBoard(name, serverId, boardId, opts = {}) {
    const r = this._profileOf(name, serverId);
    if (!r) return Promise.reject(new LookupError('not looked up', 'notlooked'));
    const b = r.p.boards.find((x) => x.id > 0 && x.id === int(boardId));
    if (!b) return Promise.reject(new LookupError('not one of their boards', 'noboard'));
    const site = SITES[r.s.kind];
    const url = `${site.base}/api/character/daevanion/detail?lang=${site.lang}&characterId=${encodeURIComponent(r.page)}&serverId=${r.sid}${r.s.region ? `&region=${r.s.region}` : ''}&boardId=${b.id}`;
    return this._queued(`${r.page}|board|${b.id}`, r.key, url, site, (body) => Armory.board(body, b.id), 'NC’s site sent no Daevanion board', opts);
  }

  _queued(k, owner, url, site, shape, empty, opts = {}) {
    const now = this.now();
    const c = this.details.get(k);
    if (c && now - c.at < DETAIL_FRESH_MS) return Promise.resolve(c.d);
    const f = this.itemFailed.get(k);
    if (f && now - f.at < (f.code === 'network' ? NETWORK_RETRY_MS : RETRY_MS) && !opts.retry) return Promise.reject(new LookupError(f.msg, f.code));
    let job = this.itemQueue.get(k);
    if (!job) {
      const signal = this.lookupController.signal;
      job = { k, owner, started: false };
      job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
      job.promise.catch(() => {});
      job.run = async () => {
        try {
          const d = shape(await this._fast(url, site, signal));
          if (!d) throw new LookupError(empty, 'format');
          this.details.delete(k);
          this.details.set(k, { at: this.now(), d });
          if (this.details.size > DETAILS_MAX) this.details.delete(this.details.keys().next().value);
          this.itemFailed.delete(k);
          return d;
        } catch (e) {
          const err = e instanceof LookupError ? e : new LookupError(`lookup failed (${e.message})`, 'error');
          if (err.code !== 'cancelled') {
            this.itemFailed.delete(k);
            this.itemFailed.set(k, { at: this.now(), msg: err.message, code: err.code });
            while (this.itemFailed.size > DETAILS_MAX) this.itemFailed.delete(this.itemFailed.keys().next().value);
          }
          if (['refused', 'paused', 'network'].includes(err.code)) this._dropWaiting(() => true, err);
          throw err;
        }
      };
      this.itemQueue.set(k, job);
      this.itemWaiting.push(job);
    }
    if (opts.now && !job.started) {
      job.now = true;
      const at = this.itemWaiting.indexOf(job);
      if (at >= 0) this.itemWaiting.splice(at, 1);
      this.itemWaiting.unshift(job);
    }
    this._pumpItems();
    return job.promise;
  }

  async profileItems(name, serverId) {
    const r = this._profileOf(name, serverId);
    if (!r) return { items: {}, error: 'not looked up' };
    this._dropWaiting((j) => j.owner !== r.key, new LookupError('another player was opened', 'cancelled'));
    const gear = r.p.gear.filter((g) => g.slot > 0 && g.id > 0);
    const got = await Promise.allSettled(gear.map((g) => this.profileItem(name, serverId, g)));
    const items = {};
    let error = null;
    got.forEach((x, i) => { if (x.status === 'fulfilled') items[gear[i].slot] = x.value; else if (!error && x.reason?.code !== 'cancelled') error = x.reason?.message || 'lookup failed'; });
    return { items, error };
  }

  _startItem(job) {
    if (job.started) return;
    job.started = true;
    const i = this.itemWaiting.indexOf(job);
    if (i >= 0) this.itemWaiting.splice(i, 1);
    this.itemRunning++;
    job.run().then(job.resolve, job.reject).finally(() => {
      this.itemRunning--;
      if (this.itemQueue.get(job.k) === job) this.itemQueue.delete(job.k);
      this._pumpItems();
    });
  }

  _pumpItems() {
    while (this.itemWaiting.length && this.itemRunning < ITEMS_AT_ONCE + (this.itemWaiting[0].now ? 1 : 0)) this._startItem(this.itemWaiting[0]);
  }

  _dropWaiting(which, err) {
    for (const job of this.itemWaiting.filter(which)) {
      this.itemWaiting.splice(this.itemWaiting.indexOf(job), 1);
      if (this.itemQueue.get(job.k) === job) this.itemQueue.delete(job.k);
      job.reject(err);
    }
  }

}

module.exports = { Armory };
