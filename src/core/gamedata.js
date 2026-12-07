'use strict';

const fs = require('fs');
const path = require('path');

const CLASSES = {
  11: { key: 'gladiator', name: 'Gladiator', color: '#e0894a' },
  12: { key: 'templar', name: 'Templar', color: '#6f9bea' },
  13: { key: 'assassin', name: 'Assassin', color: '#b77be8' },
  14: { key: 'ranger', name: 'Ranger', color: '#7cc56f' },
  15: { key: 'sorcerer', name: 'Sorcerer', color: '#e86a6a' },
  16: { key: 'spiritmaster', name: 'Spiritmaster', color: '#4fc6c0' },
  17: { key: 'cleric', name: 'Cleric', color: '#f1e3a4' },
  18: { key: 'chanter', name: 'Chanter', color: '#e7b93e' },
  19: { key: 'brawler', name: 'Brawler', color: '#ef7fb4' },
};

const ICON_CLASS = { 11: 'GL', 12: 'TE', 13: 'AS', 14: 'RA', 15: 'SO', 16: 'EL', 17: 'CL', 18: 'CH', 19: 'GT' };
const MECHANIC_ICONS = {
  1801190: 'ICON_Common_Abnormal_HpBarrier',
};
const SET_EFFECTS = {
  4000301: { icon: 'ICON_Abnormal_DotMp', desc: 'Restores 1,500 MP when MP is 20% or less [Cooldown: 30s]' },
  4001211: { icon: 'ICON_Common_Abnormal_HpBarrier', desc: 'Grants a 10,000 Protective Shield' },
  4001411: { icon: 'ICON_Common_Abnormal_DefenseUp', desc: '+50% PvP Damage Tolerance' },
};
const SHORT_ICONS = {
  1: 'ICON_CO_SKILL_004', 1001: 'ICON_CO_SKILL_004',
  2: 'ICON_CO_SKILL_011', 1002: 'ICON_CO_SKILL_011',
  1003: 'ICON_CO_SKILL_009',
  1004: 'ICON_CO_SKILL_010',
  1005: 'ICON_CO_SKILL_012',
  1006: 'ICON_CO_SKILL_013',
  1101: 'ICON_CO_SKILL_001',
  1102: 'ICON_CO_SKILL_006',
  1103: 'ICON_CO_SKILL_008',
  1104: 'ICON_CO_SKILL_007',
};

const COUNTED_AS = [[17040000, 57, 17050000]];

const NPC_TYPES = new Set(['aoe', 'circle', 'cone', 'line', 'donut', 'cross']);
const NPC_HOWS = new Set(['aoe', 'circle', 'cone', 'line', 'donut', 'cross', 'charge', 'leap', ...['circle', 'line', 'cone', 'donut', 'cross'].flatMap((s) => [`${s}-each`, `${s}-scatter`, `${s}-under`])]);
const NPC_AREAS = new Set(['c', 'a', 'r', 'ra', 't', 'x']);
const npcAreaOk = (a) => Array.isArray(a) && a.length === 7 && NPC_AREAS.has(a[0]) && a.slice(1).every((v) => Number.isFinite(v) && Math.abs(v) <= 100000) && a[1] > 0;

function elementalistExtra(code) {
  return (code >= 100510 && code <= 103500) || (code >= 109300 && code <= 109362);
}

class GameData {
  constructor(dir) {
    this.dir = dir;
    const load = (f, def) => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return def; }
    };
    this.skills = new Map(Object.entries(load('skills.json', {})).map(([k, v]) => [Number(k), v]));
    this.npcs = new Map(Object.entries(load('npcs.json', {})).map(([k, v]) => [Number(k), v]));
    this.dungeons = new Map(Object.entries(load('dungeons.json', {})).map(([k, v]) => [Number(k), v]));
    this.maps = new Map(Object.entries(load('maps.json', {})).map(([k, v]) => [Number(k), v]));
    this.dotSkills = new Set(load('dot_skill_ids.json', []));
    this.nonHpHeals = new Set((load('non_hp_heals.json', {}).skills || []).filter(Number.isInteger));
    this.healSkills = new Set(load('healing_skill_ids.json', []));
    this.staggerSeed = load('stagger.json', {});
    this.iconMap = load('skill_icons.json', {});
    const stigmas = load('stigmas.json', {});
    this.stigmas = new Set(Object.values(stigmas?.classes || {}).flat().filter(Number.isInteger));
    this.descriptions = new Map(Object.entries(load('skill_descriptions.json', {})).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [Number(k), v.trim()]));
    this.summonBases = new Set((load('summon_skills.json', {}).skills || []).filter(Number.isInteger));
    const classes = load('classes.json', {});
    this.toggles = new Set(Object.values(classes?.classes || {}).flatMap((c) => (Array.isArray(c?.toggles) ? c.toggles : [])).filter(Number.isInteger));
    const fired = load('self_fired.json', {});
    this.selfFiredSet = new Set((Array.isArray(fired?.skills) ? fired.skills : []).filter(Number.isInteger));
    const npc = load('npc_skills.json', {});
    this.npcNames = new Map(Object.entries(npc?.names || {}).filter(([, v]) => typeof v === 'string').map(([k, v]) => [Number(k), v.trim()]));
    this.npcSystem = new Set((Array.isArray(npc?.system) ? npc.system : []).filter(Number.isInteger));
    this.npcAuto = new Set((Array.isArray(npc?.auto) ? npc.auto : []).filter(Number.isInteger));
    this.npcTypes = new Map(Object.entries(npc?.type || {}).filter(([, v]) => NPC_TYPES.has(v)).map(([k, v]) => [Number(k), v]));
    const ev = load('effect_values.json', { effects: {} });
    this.effectValues = ev.effects || {};
    this.effectTriggers = ev.triggers || {};
    this.triggerFx = new Set(Object.values(this.effectTriggers).flat());
    this.npcHows = new Map(Object.entries(npc?.kinds || {}).filter(([, v]) => NPC_HOWS.has(v)).map(([k, v]) => [Number(k), v]));
    this.npcAreaMap = new Map(Object.entries(npc?.areas || {}).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [Number(k), v.filter(npcAreaOk)]).filter(([, v]) => v.length));
    this.npcPulseMap = new Map();
    for (const [n, ids] of Object.entries(npc?.pulses || {})) {
      const k = Number(n);
      if (!Number.isInteger(k) || k < 1 || k > 20 || !Array.isArray(ids)) continue;
      for (const id of ids) if (Number.isInteger(id)) this.npcPulseMap.set(id, k);
    }
    this.npcThrowSet = new Set((Array.isArray(npc?.throws) ? npc.throws : []).filter(Number.isInteger));
    this.npcTravelSet = new Set((Array.isArray(npc?.travels) ? npc.travels : []).filter(Number.isInteger));
    this.npcTrapSet = new Set((Array.isArray(npc?.traps) ? npc.traps : []).filter(Number.isInteger));
    this.npcLeadMap = new Map(Object.entries(npc?.leads || {}).filter(([k, v]) => Array.isArray(v) && v.length && v.every((x) => Number.isFinite(x) && x >= 0 && x <= 60000) && v.length === (npc?.areas?.[k] || []).length).map(([k, v]) => [Number(k), v.map(Math.round)]));
    this.npcTurnSet = new Set((Array.isArray(npc?.turns) ? npc.turns : []).filter(Number.isInteger));
    this.npcPlacedMap = new Map(Object.entries(npc?.placed || {}).filter(([k, v]) => Array.isArray(v) && v.length && v.every((i) => Number.isInteger(i) && i >= 0 && i < (npc?.areas?.[k] || []).length)).map(([k, v]) => [Number(k), v]));
    const times = load('area-times.json', {});
    this.areaSeedMap = new Map(Object.entries(times?.skills || {}).filter(([, v]) => v && Array.isArray(v.at) && Array.isArray(v.atN) && v.at.length === v.atN.length && v.at.length <= 32 && v.at.every((x) => x === null || (Number.isFinite(x) && Math.abs(x) <= 60000)) && v.atN.every((x) => Number.isFinite(x) && x >= 0)).map(([k, v]) => [Number(k), { at: v.at, atN: v.atN }]));
    this.npcEveryMap = new Map(Object.entries(npc?.every || {}).filter(([, v]) => Array.isArray(v) && v.length === 2 && Number.isFinite(v[0]) && v[0] > 0 && v[0] <= 100000 && Number.isInteger(v[1]) && v[1] > 1).map(([k, v]) => [Number(k), [Math.round(v[0]), v[1]]]));
    this._norm = new Map();
  }

  npcAfter(code) {
    return this.npcSystem.has(code);
  }

  npcBasic(code) {
    return this.npcNames.has(code) ? this.npcAuto.has(code) : null;
  }

  npcType(code) {
    return this.npcTypes.get(code) || null;
  }

  effectYields(effect) {
    return this.effectValues[effect]?.yield || [];
  }

  effectFirst(effect) {
    return this.effectValues[effect]?.first || [];
  }

  effectValue(effect, lvl, kind) {
    const s = this.effectValues[effect]?.[kind];
    if (!s || !s.length) return 0;
    if (s.length === 1) return s[0];
    return lvl >= 1 && lvl <= s.length ? s[lvl - 1] : 0;
  }

  triggerEffects(skill) { const t = this.effectTriggers[skill]; return t && t.length ? t : null; }

  isTriggerEffect(effect) { return this.triggerFx?.has(effect) || false; }

  effectLoses(effect) { return this.effectValues[effect]?.lose || []; }

  effectGroup(effect) { return this.effectValues[effect]?.g || effect; }

  npcHow(code) {
    return this.npcHows?.get(code) || null;
  }

  npcAreas(code) {
    return this.npcAreaMap.get(code) || null;
  }

  npcTravel(code) { return this.npcTravelSet?.has(Math.trunc(Number(code))) || false; }

  npcHitCap(code, throws = true) {
    if (!Number.isInteger(code)) return null;
    const base = code - (code % 10);
    let most = 0;
    for (let k = base; k < base + 10; k++) {
      if (this.npcThrowSet.has(k)) { if (throws || k === code) return null; continue; }
      if (this.npcSystem.has(k)) continue;
      most = Math.max(most, this.npcPulseMap.get(k) || 0);
    }
    return most || null;
  }

  npcThrow(code) {
    return this.npcThrowSet.has(code);
  }

  npcTrap(code) {
    return this.npcTrapSet.has(code);
  }

  npcLeads(code) {
    const l = this.npcLeadMap.get(code);
    const a = this.npcAreas(code);
    return l && a && l.length === a.length ? l : null;
  }

  npcTurns(code) {
    return this.npcTurnSet.has(code);
  }

  npcPlaced(code) {
    return this.npcPlacedMap.get(code) || null;
  }

  areaSeed(code) {
    return this.areaSeedMap.get(code) || null;
  }

  npcEvery(code) {
    return this.npcEveryMap.get(code) || null;
  }

  toggleTick(code) {
    return Number.isInteger(code) && code % 10 !== 0 && this.toggles.has(code - (code % 10000));
  }

  selfFired(code) {
    return this.selfFiredSet.has(code);
  }

  countedAs(code) {
    for (const [base, end, as] of COUNTED_AS) if (code - (code % 10000) === base && code % 100 === end) return as;
    return 0;
  }

  effectOf(code) {
    if (!(code >= 11_000_000 && code <= 19_999_999) || this.countedAs(code)) return 0;
    const base = code - (code % 10000);
    const own = this.skills.get(code), baseName = this.skills.get(base);
    return base !== code && own && baseName && own !== baseName ? base : 0;
  }

  normalize(code) {
    let n = this._norm.get(code);
    if (n !== undefined) return n;
    n = code;
    const as = this.countedAs(code);
    if (as) n = this.normalize(as);
    else if (!(code >= 30_000_000 && code <= 30_999_999)) {
      const base = code - (code % 10000);
      const baseName = this.skills.get(base);
      if (baseName) {
        const own = this.skills.get(code);
        if (!own || own === baseName) n = base;
      }
    }
    this._norm.set(code, n);
    return n;
  }

  monsterSkillName(code) {
    const game = this.npcNames.get(code);
    if (game) return game;
    const own = this.skills.get(code);
    if (game === '') return own && own !== 'Attack' ? own : null;
    if (own) return own;
    const as = this.countedAs(code);
    if (as && as !== code) return this.monsterSkillName(as);
    const v = code - (code % 10);
    if (v !== code && v >= 1_000_000 && this.skills.has(v)) return this.skills.get(v);
    const f = code - (code % 100);
    const nm = f !== code && f >= 1_000_000 ? this.skills.get(f) : null;
    return nm && nm !== 'Attack' ? nm : null;
  }

  bossPic(code) {
    if (!this.bossPics) {
      this.bossPics = new Map();
      this.bossPicsByName = new Map();
      try {
        const d = JSON.parse(fs.readFileSync(path.join(this.dir, 'drops.json'), 'utf8'));
        for (const b of Array.isArray(d?.bosses) ? d.bosses : []) {
          if (!(typeof b?.pic === 'string' && /^[a-z0-9_]{1,80}$/i.test(b.pic))) continue;
          for (const id of Array.isArray(b.ids) ? b.ids : []) if (Number.isInteger(id)) this.bossPics.set(id, b.pic);
          if (typeof b.name === 'string' && b.name) this.bossPicsByName.set(b.name, b.pic);
        }
      } catch {  }
    }
    return this.bossPics.get(Number(code)) || this.bossPicsByName.get(this.npc(Number(code))?.n) || null;
  }
  hitName(code) {
    return this.npcNames?.get(code) || this.skillName(code);
  }

  skillName(code) {
    const own = this.skills.get(code);
    if (own) return own;
    const as = this.countedAs(code);
    if (as) return this.skillName(as);
    for (const v of [code - (code % 10), code - (code % 100)]) {
      if (v !== code && v >= 1_000_000 && this.skills.has(v)) return this.skills.get(v);
    }
    const n = this.skills.get(this.normalize(code));
    if (n) return n;
    if (code >= 3_000_000 && code <= 3_099_999) return this.skills.get(code * 10 + 1) || null;
    return null;
  }

  skillDescription(code) {
    if (SET_EFFECTS[code]) return SET_EFFECTS[code].desc;
    if (!this.descriptions.size) return '';
    const own = this.skillName(code);
    for (const c of [code, this.normalize(code), code - (code % 10), code - (code % 100)]) {
      const d = this.descriptions.get(c);
      if (d && (c === code || !own || this.skillName(c) === own)) return d;
    }
    return '';
  }

  isPassive(code) {
    return code >= 11_000_000 && code <= 19_999_999 && Math.floor(code / 10000) % 100 >= 70 && !this.isStigma(code);
  }

  isSetEffect(code) {
    return !!SET_EFFECTS[code];
  }

  isNonHpHeal(code) {
    return this.nonHpHeals.has(code);
  }

  isTheostone(code) {
    return code >= 30_000_000 && code <= 30_999_999;
  }

  isItem(code) {
    return code >= 2_000_000 && code <= 2_999_999;
  }

  isStigma(code) {
    return this.stigmas.has(Math.floor(Number(code) / 10000) * 10000);
  }

  specs(code) {
    if ((code >= 30_000_000 && code <= 30_999_999) || this.countedAs(code)) return [];
    if (this.isStigma(code)) {
      const rest = code % 10000;
      const n = rest < 100 ? Math.floor(rest / 10) : 0;
      return n >= 1 && n <= 5 ? Array.from({ length: n }, (_, i) => i + 1) : [];
    }
    let s = Math.floor((code % 10000) / 10);
    const out = [];
    while (s > 0) {
      const d = s % 10;
      if (d < 1 || d > 5) return [];
      out.push(d);
      s = Math.floor(s / 10);
    }
    return out.sort();
  }

  classOf(code) {
    if (elementalistExtra(code)) return 16;
    if (code >= 10_000_000 && code <= 19_999_999) {
      const prefix = Math.floor(code / 1_000_000);
      const sub = Math.floor(code / 10000) % 100;
      if (sub === 0) {
        if (prefix === 16) {
          const cmd = Math.floor(code / 100) % 100;
          if (cmd >= 11 && cmd <= 13) return 16;
        }
        return 0;
      }
      if (prefix === 16) {
        const pc = (sub >= 1 && sub <= 8) || sub === 14 || sub === 15 || sub === 17 || sub === 19 ||
          (sub >= 21 && sub <= 26) || (sub >= 30 && sub <= 32) || (sub >= 34 && sub <= 37) || (sub >= 70 && sub <= 76) || sub === 80;
        return pc ? 16 : 0;
      }
      return CLASSES[prefix] ? prefix : 0;
    }
    return 0;
  }

  isPlayerSkill(code) {
    return (code >= 11_000_000 && code <= 19_999_999) ||
      (code >= 3_000_000 && code <= 3_999_999) || (code >= 30_000_000 && code <= 39_999_999) ||
      (code >= 100_000 && code <= 199_999);
  }

  skillIcon(raw) {
    if (!raw) return null;
    const n = Math.trunc(raw);
    const as = this.countedAs(n);
    if (as) return this.skillIcon(as);
    if (this.isItem(n)) return 'item';
    if (SHORT_ICONS[n]) return SHORT_ICONS[n];
    if (MECHANIC_ICONS[n]) return MECHANIC_ICONS[n];
    if (SET_EFFECTS[n]) return SET_EFFECTS[n].icon;
    if (n < 100_000 || (n >= 1_000_000 && n <= 9_999_999 && !(n >= 3_000_000 && n <= 3_999_999))) return null;
    let c = String(n);
    c = c.length >= 8 ? c.slice(0, 8) : c.padEnd(8, '0');
    if (c.startsWith('30')) {
      const n = Number(c.slice(5, 7)) - 6;
      return n >= 1 && n <= 18 ? `Icon_Item_Usable_Godstone_WP_r_${String(n).padStart(3, '0')}` : null;
    }
    const p2 = c.slice(0, 2);
    if (p2 >= '11' && p2 <= '19' && c.slice(2, 6) === '0000' && c.slice(6) !== '00') return 'basic';
    if (c.startsWith('1000') || c.startsWith('1699')) return 'basic';
    const mapped = this.iconMap[c] || this.iconMap[c.slice(0, 4)];
    if (mapped) return mapped.split('/').pop();
    const cc = ICON_CLASS[p2];
    if (!cc) return null;
    const sub = Number(c.slice(2, 4));
    return sub >= 70 ? `ICON_${cc}_SKILL_Passive_${String(sub - 70).padStart(3, '0')}` : `ICON_${cc}_SKILL_${String(sub).padStart(3, '0')}`;
  }

  isNpcSkill(code) {
    return code >= 1_000_000 && code <= 9_999_999 && !(code >= 3_000_000 && code <= 3_999_999);
  }

  isWorldEffect(code) {
    return code >= 1_000_000 && code <= 1_999_999;
  }

  isSummonSkill(code) {
    if (!(code >= 11_000_000 && code <= 19_999_999)) return false;
    const base = code - (code % 10000);
    if (!this._summon) this._summon = new Map();
    let v = this._summon.get(base);
    if (v === undefined) {
      const name = this.skills.get(base) || '';
      v = /^Summon: /.test(name) || this.summonBases.has(base);
      this._summon.set(base, v);
    }
    return v;
  }

  isHealSkill(code) {
    return this.healSkills.has(code) || this.healSkills.has(this.normalize(code));
  }

  npc(code) {
    return this.npcs.get(code) || null;
  }

  dungeon(id) {
    return this.dungeons.get(id) || null;
  }

  mapName(id) {
    if (!id) return null;
    const n = this.maps.get(id) || this.dungeons.get(id);
    if (n) return n;
    if (id >= 100000 && id < 200000) return this.maps.get(Math.floor(id / 100)) || null;
    return null;
  }
}

module.exports = { GameData, CLASSES };
