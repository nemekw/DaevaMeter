'use strict';

const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const { GameData } = require('../core/gamedata');
const { World } = require('../core/world');
const { CombatEngine } = require('../core/combat');
const { Pipeline } = require('../core/pipeline');
const { NPCAP } = require('../shared/npcap');
const { CaptureClient, readRecording, openRecording } = require('../core/capture-client');
const { execFile } = require('child_process');
const { pidFromNetstat } = require('../core/netstat');
const { PingNotes } = require('../core/ping-notes');
const { ReplayRecorder, exportRecord } = require('../core/replay');
const { buildReplay, lessons, mergeLessons } = require('../core/replay-view');
const { historyPlan, pruneFights, saveFight } = require('../core/fight-files');
const { CastWatch } = require('../core/castwatch');
const { Alerts } = require('../core/alerts');
const { PartyDist, ABYSS_MAPS } = require('../core/partydist');
const { InCombat } = require('../core/incombat');
const { FloorMap } = require('../core/floor');
const { BossWatch } = require('../core/bosswatch');
const { PetWatch, trackedFor } = require('../core/petwatch');
const { PetShop } = require('../core/petshop');
const { CharWatch } = require('../core/charwatch');
const { AbyssWatch } = require('../core/abysswatch');
const { PetSpots, inView } = require('../core/petspots');
const { zonesOfCodes, guessZone } = require('../core/zoneguess');
const { FEATURES } = require('../shared/features');
const RingMath = FEATURES.tracking ? require('../renderer/ring-math') : null;

const { dataDir, exePath, userDir, settings: initialSettings, saveReplays = false } = workerData;
const historyDir = path.join(userDir, 'fights');
const recordDir = path.join(userDir, 'recordings');
const logFile = path.join(userDir, 'meter.log');
try {
  const size = fs.statSync(logFile).size;
  if (size > 2 << 20) {
    const keep = Buffer.alloc(512 << 10);
    const fd = fs.openSync(logFile, 'r');
    try { fs.readSync(fd, keep, 0, keep.length, size - keep.length); } finally { fs.closeSync(fd); }
    fs.writeFileSync(logFile, keep.subarray(keep.indexOf(10) + 1));
  }
} catch {  }

const gd = new GameData(dataDir);
const world = new World(gd);
const engine = new CombatEngine(world, gd);
const logs = [];

function log(level, msg) {
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${msg}`;
  logs.push(line);
  if (logs.length > 300) logs.shift();
  try { fs.appendFileSync(logFile, line + '\n'); } catch {  }
  parentPort.postMessage({ type: 'log', level, msg });
}

const identityFile = path.join(userDir, 'identity.json');
const replayRec = new ReplayRecorder(world, engine);
const castSkillsFile = path.join(userDir, 'cast-skills.json');
const castAllFile = path.join(userDir, 'cast-skills-all.json');
let castSaved = null;
try { castSaved = JSON.parse(fs.readFileSync(castSkillsFile, 'utf8')); } catch {  }
let castAll = null;
try { castAll = JSON.parse(fs.readFileSync(castAllFile, 'utf8')); } catch {  }
const castWatch = new CastWatch(world, engine, gd, CastWatch.merge(castAll, castSaved));
castAll = null;
castWatch.seq = Date.now();
const alerts = new Alerts(world, engine);
const partyDist = new PartyDist(world);
const distWanted = () => settings.alerts?.on === true && settings.alerts?.dist !== false;
alerts.seq = Date.now();
alerts.log = (m) => { if (!replaying) log('info', m); };
let alertsDirty = false;
let alertsFighting = false;
const inCombat = new InCombat(world);
let castsFighting = false;
let cubeKinds = null;
if (FEATURES.tracking) try { cubeKinds = JSON.parse(fs.readFileSync(path.join(dataDir, 'objects.json'), 'utf8')); } catch {  }
const cubeWatch = FEATURES.tracking ? new (require('../core/cubewatch').CubeWatch)(world, cubeKinds) : null;
let worldBossCodes = [];
const worldBossLands = {};
const worldBossNumbered = {};
try {
  const evData = JSON.parse(fs.readFileSync(path.join(dataDir, 'events.json'), 'utf8'));
  worldBossCodes = (evData.worldBosses?.list || []).map((b) => b.code);
  for (const [land, l] of Object.entries(evData.lands || {})) {
    if (!Number.isInteger(l?.map)) continue;
    const here = (evData.worldBosses?.list || []).filter((b) => b.land === land);
    worldBossLands[l.map] = here.filter((b) => !Number.isInteger(b.mapNo)).map((b) => b.code);
    for (const b of here) if (Number.isInteger(b.mapNo)) (worldBossNumbered[l.map] ||= {})[b.mapNo] = { code: b.code, spot: b.spot };
  }
} catch {  }
const bossWatch = new BossWatch(world, worldBossCodes, worldBossLands, worldBossNumbered);
const petsFile = path.join(userDir, 'pets.json');
let petData = null;
try { petData = JSON.parse(fs.readFileSync(path.join(dataDir, 'pets.json'), 'utf8')); } catch {  }
let petsSaved = null;
try { petsSaved = JSON.parse(fs.readFileSync(petsFile, 'utf8')); } catch {  }
const petWatch = new PetWatch(world, petData, petsSaved);
let petShopData = null;
try { petShopData = JSON.parse(fs.readFileSync(path.join(dataDir, 'pet-shop.json'), 'utf8')); } catch {  }
let classKnowledge = null;
try { classKnowledge = JSON.parse(fs.readFileSync(path.join(dataDir, 'classes.json'), 'utf8')); } catch {  }
const petShop = new PetShop(petShopData, classKnowledge, PetShop.firedFrom(gd));
const charsFile = path.join(userDir, 'characters.json');
let charsSaved = null;
try { charsSaved = JSON.parse(fs.readFileSync(charsFile, 'utf8')); } catch {  }
const charWatch = new CharWatch(charsSaved);
const abyssFile = path.join(userDir, 'abyss.json');
let abyssSaved = null;
try { abyssSaved = JSON.parse(fs.readFileSync(abyssFile, 'utf8')); } catch {  }
const abyssWatch = new AbyssWatch(abyssSaved);
petWatch.accountOf = (key) => charWatch.accountOf(key);
petWatch.currentOf = () => charWatch.current;
petWatch.syncAccounts();
let petSpotData = null;
try { petSpotData = JSON.parse(fs.readFileSync(path.join(dataDir, 'pet-spots.json'), 'utf8')); } catch {  }
const petSpots = new PetSpots(petData, petSpotData);
const mapCodes = new Map();
let zoneIndex = new Map();
try { const md = JSON.parse(fs.readFileSync(path.join(dataDir, 'map.json'), 'utf8')); zoneIndex = zonesOfCodes(md, petSpotData); for (const kind of ['field', 'heroic', 'elite']) for (const z of Object.values(md.kinds?.[kind] || {})) for (let i = 6; i < (z.e || []).length; i += 7) if (Number.isInteger(z.e[i]) && z.e[i] > 0) mapCodes.set(z.e[i], kind); } catch {  }
const pipeline = new Pipeline({
  gd, world, engine, replay: replayRec, log, onLock: (c) => { restoreIdentity(c); findGamePid(c); publish(true); },
  tap: (ev) => {
    if (!replaying) {
      try {
        petWatch.onEvent(ev);
        if (petWatch.dirty && (ev.t === 'petSouls' || ev.t === 'petGot' || ev.t === 'pets' || ev.t === 'self' || ev.t === 'newconn' || ev.t === 'roster' || (ev.t === 'link' && ev.login))) checkPets();
      } catch (e) { petTrouble(e); }
      try {
        petShop.onEvent(ev, world.self.id);
        if (petShop.dirty) checkPetShop();
      } catch (e) { petTrouble(e); }
    }
    if (!replaying && ev.t === 'sysAlert') {
      parentPort.postMessage({ type: 'sysAlert', data: { kind: ev.kind, stage: ev.stage || 0, q: ev.q || 0, name: ev.name || '', cls: ev.cls || 0, level: ev.level || 0, gs: ev.gs || 0, cp: ev.cp || 0, server: ev.server || 0, own: world.serverOf(world.self.id) || 0, place: ev.map ? gd.mapName?.(ev.map) || '' : '' } });
    }
    if (!replaying) {
      if (ev.t === 'roster') charSelect = true;
      else if (charSelect && ((ev.t === 'link' && ev.login) || (ev.t === 'self' && ev.embedded === false) || ev.t === 'newconn')) charSelect = false;
    }
    if (!replaying) {
      try {
        charWatch.onEvent(ev);
        if (charWatch.dirty && CHAR_EVENTS.has(ev.t)) checkChars();
      } catch (e) { charTrouble(e); }
      if (ev.t === 'roster') { try { petWatch.syncAccounts(); } catch (e) { petTrouble(e); } }
      if (ev.t === 'map' && ev.id && !ev.weak) abyssGoneConn = null;
      if (ABYSS_EVENTS.has(ev.t)) {
        try { abyssWatch.onEvent(ev, abyssSelf()); if (abyssWatch.dirty) checkAbyss(); } catch (e) { log('warn', `abyss: ${e?.stack || e}`); }
      }
    }
    inCombat.onEvent(ev);
    castWatch.onEvent(ev);
    if (alerts.onEvent(ev)) alertsDirty = true;
    if ((ev.t === 'partyHp' || (ev.t === 'hp' && ev.id === world.self.id)) && alerts.update(Number(ev.ts) || 0)) alertsDirty = true;
    if (castWatch.dirty || alertsDirty) postCasts();
    if (!replaying) {
      const used = FEATURES.tracking ? cubeWatch.onEvent(ev) : null;
      const odd = FEATURES.tracking ? cubeWatch.oddThing(ev) : 0;
      if (odd) log('INFO', `objects: an unknown thing numbered beside the hidden cubes: ${odd} (kind ${ev.kind}) at ${Math.round(ev.x / 100)}, ${Math.round(ev.y / 100)} m on ${gd.mapName(world.mapId) || world.mapId || 'an unknown map'}`);
      if (used) for (const u of used) parentPort.postMessage({ type: 'objectUsed', data: { code: u.code, kind: u.kind, at: Date.now(), map: u.map, mapName: gd.mapName(u.map) || '' } });
      if (ev.t === 'roster' || ev.t === 'newconn' || (ev.t === 'link' && ev.login)) sendServerHeld(true);
      const sv = serverNow();
      if (sv && bossServer && sv !== bossServer) bossWatch.reset();
      if (sv) bossServer = sv;
      const seen = bossWatch.onEvent(ev);
      if (seen) for (const b of seen) postOnServer('worldBoss', { code: b.code, state: b.state, at: Date.now() });
      const times = ev.t === 'mapBosses' ? bossWatch.onMap(ev) : null;
      if (times) postOnServer('worldBossTimes', { list: times, at: Date.now() });
      if (ev.t === 'mapBosses' && Array.isArray(ev.list)) postOnServer('mapSchedule', { map: ev.map, list: ev.list.slice(0, 64).map((b) => ({ at: Number(b?.at) || 0, id: Number(b?.id) || 0, up: !!b?.up })) });
      if (ev.t === 'siegeTimes' && Array.isArray(ev.list)) postOnServer('siegeTimes', { list: ev.list.slice(0, 8).map((s) => ({ id: Number(s?.id) || 0, next: Number(s?.next) || 0, last: Number(s?.last) || 0 })) });
      if (bossWatch.offSpot && !bossWatch.offSpotSaid) { bossWatch.offSpotSaid = true; const o = bossWatch.offSpot; log('warn', `the game's map: its boss ${o.id} is up at ${o.x}, ${o.y}, not at ${o.code}'s spot: its time not taken`); }
    }
  },
});
const SERVER_HELD_MS = 3 * 60000;
const serverHeld = [];
let bossServer = 0;
function serverNow() {
  if (world.selfAway) return 0;
  const s = world.selfServer || world.selfMember()?.serverId || world.restoredServer() || 0;
  return s >= 1000 && s <= 2999 ? s : 0;
}
function postOnServer(type, data) {
  const server = serverNow();
  const seen = Date.now();
  if (server) { sendServerHeld(); parentPort.postMessage({ type, data: { ...data, seen, server } }); return; }
  serverHeld.push({ type, data: { ...data, seen }, at: Date.now() });
  if (serverHeld.length > 40) parentPort.postMessage({ type: serverHeld[0].type, data: serverHeld.shift().data });
}
function sendServerHeld(all = false) {
  if (!serverHeld.length) return;
  const server = all ? 0 : serverNow();
  while (serverHeld.length && (server || all || Date.now() - serverHeld[0].at > SERVER_HELD_MS)) {
    const h = serverHeld.shift();
    parentPort.postMessage({ type: h.type, data: server ? { ...h.data, server } : h.data });
  }
}

let castsAt = 0;
let castsTimer = null;
function postCasts() {
  if (castsTimer) return;
  const wait = Math.max(0, 40 - (Date.now() - castsAt));
  const send = () => {
    castsTimer = null;
    castsAt = Date.now();
    castWatch.dirty = false;
    alertsDirty = false;
    const now = replaying ? pipeline.now : capture.now();
    const ping = !replaying && world.pingAt > 0 && now - world.pingAt < 30000 ? Math.round(world.pingMedian || world.ping || 0) : 0;
    const list = castWatch.list(now);
    castsFighting = castsWanted(now);
    alertsFighting = settings.alerts?.combatOnly === false || inCombat.active(now);
    const al = settings.alerts?.on !== true ? [] : alerts.list(now).filter((r) => r.kind !== 'lowhp' || alertsFighting);
    parentPort.postMessage({ type: 'casts', data: { list: castsFighting ? list : [], ping, alerts: al, dist: distWanted() ? partyDist.list() : [] } });
  };
  if (!wait) send();
  else { castsTimer = setTimeout(send, wait); castsTimer.unref?.(); }
}
function castsWanted(now) {
  return settings.castBar?.combatOnly === false || inCombat.active(now);
}
function saveCastSkills() {
  if (!castWatch.unsaved) return;
  castWatch.unsaved = false;
  try {
    const full = castWatch.export();
    fs.writeFileSync(castSkillsFile + '.tmp', JSON.stringify(CastWatch.recent(full)));
    fs.renameSync(castSkillsFile + '.tmp', castSkillsFile);
    fs.writeFileSync(castAllFile + '.tmp', JSON.stringify(full));
    fs.renameSync(castAllFile + '.tmp', castAllFile);
  } catch { castWatch.unsaved = true;  }
}
setInterval(saveCastSkills, 60000).unref?.();
const trackingAway = () => FEATURES.tracking && engine.inDungeon();
const petsInDungeons = () => settings.pets?.inDungeons === true && settings.pets?.minimap !== false && Array.isArray(settings.pets?.track) && settings.pets.track.length > 0;
let lastCube = '';
function checkCube(now) {
  const away = !FEATURES.tracking || trackingAway();
  const small = away || settings.cubeNotice === false ? null : cubeWatch.state(now, false);
  const big = away || settings.cubeBigNotice === false ? null : cubeWatch.state(now, true);
  const key = JSON.stringify([small, big]);
  if (key === lastCube) return;
  lastCube = key;
  parentPort.postMessage({ type: 'cube', data: small, big });
}
let lastTracked = '';
function checkTracked(now) {
  const codes = FEATURES.tracking && Array.isArray(settings.track) && !trackingAway() ? settings.track : [];
  if (!codes.length && lastTracked === '[]') return;
  const list = codes.length ? cubeWatch.tracked(now, codes, true) : [];
  const key = JSON.stringify(list);
  if (key === lastTracked) return;
  lastTracked = key;
  parentPort.postMessage({ type: 'tracked', data: list });
}

let lastRadar = '';
let radarPaused = false;
let ringPosition = null;
function dungeonPosition(r, now) {
  const p = ringPosition;
  if (!p || replaying || !r.map || p.map !== r.map || p.visit !== r.visit || settings.ring?.follow === false) return null;
  const age = Date.now() - p.at;
  if (age < -100 || age > 500 || (r.tp && now - age <= r.tp)) return null;
  const at = now - Math.max(0, age);
  if (r.fix && !(r.tp > r.fix.at + 50) && p.rejected !== r.fix.at &&
      !RingMath.dungeonAgrees(Math.hypot(p.x - r.fix.x, p.y - r.fix.y) / 100, at - r.fix.at)) return null;
  return { x: p.x, y: p.y, at };
}
function checkRadar(now) {
  const on = FEATURES.tracking && settings.ring?.on === true;
  if (!on) {
    if (lastRadar !== 'null') { lastRadar = 'null'; parentPort.postMessage({ type: 'radar', data: null }); }
    return;
  }
  const away = trackingAway();
  if (away && !petsInDungeons()) {
    if (lastRadar !== 'away') { lastRadar = 'away'; parentPort.postMessage({ type: 'radar', data: { away: true } }); }
    return;
  }
  if (radarPaused) return;
  const r = away ? cubeWatch.radar(now, [], false) : cubeWatch.radar(now, Array.isArray(settings.track) ? settings.track : [], { small: settings.cubeNotice !== false, big: settings.cubeBigNotice !== false });
  const pt = settings.pets || {};
  if (away) {
    r.dungeon = true;
    if (replaying) r.replay = true;
    r.visit = `${world.mapVisit}:${world.zoneEpoch}`;
  }
  const live = away ? dungeonPosition(r, now) : null;
  if (live && !r.me) r.origin = { x: live.x, y: live.y };
  const at = live || r.me;
  const pets = pt.minimap !== false && at ? petSpots.near(world, at, Array.isArray(pt.track) ? pt.track : [], { now, cleared: !!away, position: live }) : [];
  if (pets.length) r.pets = pets.map((p) => ({ pet: p.pet, x: Math.round(p.x), y: Math.round(p.y), ...(p.live ? { live: true, id: p.id } : {}) }));
  if (r.fix) r.fix.wall = replaying || !Number.isFinite(r.fix.at) ? null : Math.round(Date.now() - (now - r.fix.at));
  if (r.tp != null) r.tp = replaying || !Number.isFinite(r.tp) ? null : Math.round(Date.now() - (now - r.tp));
  const key = JSON.stringify(r);
  if (key === lastRadar) return;
  lastRadar = key;
  parentPort.postMessage({ type: 'radar', data: r });
}

let petsSaveTimer = null;
let petTroubleSaid = false;
function petTrouble(e) {
  if (petTroubleSaid) return;
  petTroubleSaid = true;
  log('warn', `pet tracker: ${e?.stack || e}`);
}
let petsNow = null;
function hidePets() {
  const all = Array.isArray(settings.pets?.track) ? settings.pets.track : [];
  const shown = new Set(trackedFor(all, petsNow, settings.pets?.untrackMaxed === true));
  petSpots.hide(new Set(all.filter((id) => !shown.has(id))));
  syncFollow();
}
function checkPets() {
  petWatch.tick(!replaying);
  if (petWatch.dirty) {
    petWatch.dirty = false;
    petsNow = petWatch.state();
    parentPort.postMessage({ type: 'pets', data: petsNow });
    hidePets();
  }
  if (petWatch.unsaved && !petsSaveTimer) {
    petsSaveTimer = setTimeout(savePets, 5000);
    petsSaveTimer.unref?.();
  }
}
function checkPetShop(now) {
  if (Number.isFinite(now)) petShop.tick(now);
  if (!petShop.dirty) return;
  petShop.dirty = false;
  parentPort.postMessage({ type: 'petshop', data: petShop.state() });
}
const CHAR_EVENTS = new Set(['roster', 'link', 'self', 'wallet', 'tickets']);
let charsSaveTimer = null;
let charTroubleSaid = false;
let charsSentAt = 0;
let charsTimer = null;
function charTrouble(e) {
  if (charTroubleSaid) return;
  charTroubleSaid = true;
  log('warn', `characters: ${e?.stack || e}`);
}
function guessChar() {
  if (replaying) return;
  const id = world.self.id;
  const p = id ? world.players.get(id) : null;
  const name = p?.name && (world.knownSelf() || world.characters.some((c) => c.name === p.name)) ? p.name : null;
  if (!name || world.selfAway || gameSaid === 'closed') { charWatch.guess(null); return; }
  charWatch.guess({ name, server: world.serverOf(id) || Number(settings.lastServer) || 0, cls: world.playerClass(id) || 0, gs: world.selfStats.cp || 0, cp: world.selfStats.ep || 0 });
}
function checkChars() {
  if (!replaying) charWatch.tick();
  if (charWatch.dirty) {
    const wait = 500 - (Date.now() - charsSentAt);
    if (wait > 0) {
      if (!charsTimer) { charsTimer = setTimeout(() => { charsTimer = null; try { checkChars(); } catch (e) { charTrouble(e); } }, wait); charsTimer.unref?.(); }
    } else {
      charWatch.dirty = false;
      charsSentAt = Date.now();
      parentPort.postMessage({ type: 'characters', data: charWatch.state() });
    }
  }
  if (charWatch.unsaved && !charsSaveTimer) {
    charsSaveTimer = setTimeout(saveChars, 5000);
    charsSaveTimer.unref?.();
  }
}
function saveChars() {
  clearTimeout(charsSaveTimer);
  charsSaveTimer = null;
  if (!charWatch.unsaved) return;
  charWatch.unsaved = false;
  try {
    fs.writeFileSync(charsFile + '.tmp', JSON.stringify(charWatch.export()));
    fs.renameSync(charsFile + '.tmp', charsFile);
  } catch { charWatch.unsaved = true; }
}
const ABYSS_EVENTS = new Set(['abyssRank', 'rankPoints', 'kill', 'newconn', 'map']);
const abyssSelf = () => {
  if (world.serverClock) abyssWatch.setSkew(world.serverClock.ms - world.serverClock.at);
  const named = !world.selfUnnamed && !world.selfAway;
  return { id: world.self.id || 0, name: named ? world.selfName || world.players.get(world.self.id)?.name || null : null, server: world.selfServer || world.serverOf(world.self.id) || 0 };
};
let abyssGoneConn = null;
function abyssPlaceOld(now) {
  if (abyssGoneConn === null) return false;
  if (world.connSeq === abyssGoneConn && pipeline.locked && !connectionLost(now)) abyssGoneConn = null;
  return abyssGoneConn !== null;
}
let abyssSentAt = -Infinity, abyssTimer = null, abyssSaveTimer = null, abyssKey = '';
function abyssState() {
  const off = Date.now() - capture.now();
  abyssWatch.setPcOff(off);
  return abyssWatch.state(abyssSelf(), ABYSS_MAPS.has(world.mapId) && !world.selfAway && gameSaid !== 'closed' && !abyssPlaceOld(capture.now()), off);
}
const mono = () => performance.now();
function checkAbyss() {
  if (replaying) return;
  for (const l of abyssWatch.logs.splice(0)) log('info', l);
  const st = abyssState();
  const key = JSON.stringify(st);
  if (key !== abyssKey) {
    const wait = 500 - (mono() - abyssSentAt);
    if (wait > 0) {
      if (!abyssTimer) { abyssTimer = setTimeout(() => { abyssTimer = null; try { checkAbyss(); } catch (e) { log('warn', `abyss: ${e?.stack || e}`); } }, wait); abyssTimer.unref?.(); }
    } else {
      abyssKey = key;
      abyssSentAt = mono();
      parentPort.postMessage({ type: 'abyss', data: st });
    }
  }
  abyssWatch.dirty = false;
  if (abyssWatch.unsaved && !abyssSaveTimer) { abyssSaveTimer = setTimeout(saveAbyss, 5000); abyssSaveTimer.unref?.(); }
}
function saveAbyss() {
  clearTimeout(abyssSaveTimer);
  abyssSaveTimer = null;
  if (!abyssWatch.unsaved) return;
  abyssWatch.unsaved = false;
  try {
    fs.writeFileSync(abyssFile + '.tmp', JSON.stringify(abyssWatch.export()));
    fs.renameSync(abyssFile + '.tmp', abyssFile);
  } catch { abyssWatch.unsaved = true; }
}
function savePets() {
  clearTimeout(petsSaveTimer);
  petsSaveTimer = null;
  if (!petWatch.unsaved) return;
  petWatch.unsaved = false;
  try {
    fs.writeFileSync(petsFile + '.tmp', JSON.stringify(petWatch.export()));
    fs.renameSync(petsFile + '.tmp', petsFile);
  } catch { petWatch.unsaved = true; }
}

const replaySkillsFile = path.join(userDir, 'replay-skills.json');
let replaySkills = new Map();
try {
  const d = JSON.parse(fs.readFileSync(replaySkillsFile, 'utf8'));
  for (const [k, v] of Object.entries(d.skills || {})) {
    const size = v && ['aim', 'self', 'area', 'move'].includes(v.anchor) && Number.isFinite(v.r) && v.r > 0 && v.r <= 5000 && Number.isFinite(v.n) && v.n > 0 ? { anchor: v.anchor, r: Math.round(v.r), n: Math.min(50, Math.round(v.n)) } : null;
    const okAt = v && Array.isArray(v.at) && Array.isArray(v.atN) && v.at.length === v.atN.length && v.at.length <= 32 && v.at.every((x) => x === null || (Number.isFinite(x) && Math.abs(x) <= 60000)) && v.atN.every((n) => Number.isFinite(n) && n >= 0);
    const times = okAt ? { at: v.at.map((x) => (x === null ? null : Math.round(x))), atN: v.atN.map((n) => Math.min(50, Math.round(n))) } : null;
    if (size || times) replaySkills.set(Number(k), { ...(size || {}), ...(times || {}) });
  }
} catch {  }
let replaySkillsTimer = null;
function saveReplaySkills() {
  clearTimeout(replaySkillsTimer);
  replaySkillsTimer = null;
  try {
    fs.writeFileSync(replaySkillsFile + '.tmp', JSON.stringify({ version: 1, skills: Object.fromEntries(replaySkills) }));
    fs.renameSync(replaySkillsFile + '.tmp', replaySkillsFile);
  } catch {
    replaySkillsTimer = setTimeout(saveReplaySkills, 30000);
    replaySkillsTimer.unref?.();
  }
}
const floorsFile = path.join(userDir, 'replay-floors.json');
let floorSaved = null;
try { floorSaved = JSON.parse(fs.readFileSync(floorsFile, 'utf8')); } catch {  }
const floors = new FloorMap(floorSaved);
let floorsTimer = null;
function saveFloors() {
  clearTimeout(floorsTimer);
  floorsTimer = null;
  if (!floors.changed) return;
  floors.changed = false;
  try {
    fs.writeFileSync(floorsFile + '.tmp', JSON.stringify(floors.export()));
    fs.renameSync(floorsFile + '.tmp', floorsFile);
  } catch { floors.changed = true;  }
}
function learnFromReplay(enc) {
  const R = enc.replay;
  if (!enc.floorDone && enc.mapId) {
    enc.floorDone = true;
    floors.add(enc.mapId, R);
    clearTimeout(floorsTimer);
    floorsTimer = setTimeout(saveFloors, 5000);
    floorsTimer.unref?.();
  }
  const fresh = lessons(R, R.learned || 0, gd);
  R.learned = R.hits.length;
  if (!fresh.size) return;
  replaySkills = mergeLessons(replaySkills, fresh);
  clearTimeout(replaySkillsTimer);
  replaySkillsTimer = setTimeout(saveReplaySkills, 5000);
  replaySkillsTimer.unref?.();
}
const pingNotes = new PingNotes((line) => log('info', line));

let gamePid = 0;
function findGamePid(c, attempt = 0) {
  if (process.platform !== 'win32' || !c.clientPort || replaying || pipeline.locked !== c) return;
  execFile('netstat', ['-ano'], { windowsHide: true, timeout: 10000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => {
    if (replaying || pipeline.locked !== c) return;
    const pid = err ? 0 : pidFromNetstat(String(out), c);
    if (pid) {
      if (pid === gamePid) { takeGamePid(pid); return; }
      execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 10000 }, (e2, o2) => {
        if (replaying || pipeline.locked !== c) return;
        const name = e2 ? '' : (/^"([^"]+)"/.exec(String(o2 || '').trim()) || [])[1] || '';
        if (name && !/^aion/i.test(name)) { if (name !== gamePidOther) log('info', `game connection held by ${name} (pid ${pid}), not the game itself: not taken for its process`); gamePidOther = name; return; }
        takeGamePid(pid);
      });
    } else if (attempt < 3 && pipeline.locked === c) {
      setTimeout(() => findGamePid(c, attempt + 1), 5000);
    }
  });
}
let gamePidOther = '';
function takeGamePid(pid) {
  if (pid !== gamePid) log('info', `game process: pid ${pid}`);
  gamePid = pid;
  parentPort.postMessage({ type: 'gamePid', pid });
}

let characters = [];
const CHARS_V = 3;
function panelNumbers(c, panel) {
  if (!c || typeof c !== 'object') return c;
  const same = panel.filter((x) => x && x.name === c.name && (!c.cls || !x.cls || x.cls === c.cls));
  const p = same.length === 1 ? same[0] : null;
  return { ...c, cp: p?.gs || 0, ep: p?.cp || 0 };
}
function oldNumbers(c, v, panel) {
  const x = v === 2 ? c : panelNumbers(c, panel);
  return x && typeof x === 'object' ? { ...x, ep: 0 } : x;
}
try {
  const d = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
  const list = Array.isArray(d.characters) ? d.characters : [];
  let panel = [];
  if (d.charsV !== CHARS_V && d.charsV !== 2) try { panel = charWatch.state().chars || []; } catch {  }
  world.setCharacters(d.charsV === CHARS_V ? list : list.map((c) => oldNumbers(c, d.charsV, panel)));
} catch {  }
characters = world.characters.map((c) => ({ ...c }));
let knownMembers = [];
try { world.setKnownMembers(JSON.parse(fs.readFileSync(identityFile, 'utf8')).members); } catch {  }
knownMembers = world.exportKnownMembers();
function restoreIdentity(c) {
  if (replaying) return;
  try {
    const d = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
    if (d.conn !== c.desc || Date.now() - d.savedAt > 6 * 3600 * 1000) return;
    world.importIdentity(d.identity);
    log('info', `restored ${d.identity.players.length} known players from the last session on this connection`);
  } catch {  }
}
function saveIdentity() {
  const c = pipeline.locked;
  if (!c || replaying || !world.players.size) return;
  const me = world.knownSelf();
  const now = Date.now();
  const seen = me && selfSeen && selfSeen.name === me.name ? selfSeen : null;
  const same = !!seen && seen.cp === me.cp && seen.ep === me.ep;
  selfSeen = me ? (same ? seen : { name: me.name, cp: me.cp, ep: me.ep, at: now }) : null;
  const sv = me ? (world.self.id ? world.serverOf(world.self.id) : world.selfServer) || 0 : 0;
  const named = me ? characters.filter((x) => x && x.name === me.name) : [];
  if (me && !(!sv && named.filter((x) => x.server).length > 1)) {
    const old = (sv ? named.find((x) => x.server === sv) || named.find((x) => !x.server) : named[0]) || {};
    const server = sv || old.server || 0;
    const mine = (x) => !!x && x.name === me.name && (!server || !x.server || x.server === server);
    const long = !!seen && now - seen.at >= 5000;
    const cp = long && seen.cp === me.cp ? me.cp : 0;
    const ep = long && seen.ep === me.ep ? me.ep : 0;
    characters = [{ name: me.name, ...(server ? { server } : {}), cls: me.cls || old.cls || 0, cp: cp || old.cp || 0, ep: ep || old.ep || 0 },
      ...characters.filter((x) => x && !mine(x))].slice(0, 8);
    world.setCharacters(characters);
  }
  knownMembers = world.exportKnownMembers();
  let key = '';
  try {
    const { savedAt, party, ...id } = world.exportIdentity();
    const members = (party?.members || []).map((m) => [m.name, m.charId, m.serverId, m.slot, m.cls, m.level]);
    key = JSON.stringify([c.desc, id, party?.size, party?.provisional, party?.stale, party?.complete, members, characters, knownMembers]);
  } catch {  }
  if (key && key === identitySaved.key && Date.now() - identitySaved.at < 300000) return;
  try {
    fs.writeFileSync(identityFile + '.tmp', JSON.stringify({ conn: c.desc, savedAt: Date.now(), identity: world.exportIdentity(), characters, charsV: CHARS_V, members: knownMembers }));
    fs.renameSync(identityFile + '.tmp', identityFile);
    identitySaved = { key, at: Date.now() };
  } catch {  }
}
let identitySaved = { key: '', at: 0 };
let selfSeen = null;
setInterval(saveIdentity, 10000);

let settings = { ...initialSettings };
let capStatus = { mode: null, npcap: null, admin: null, devices: [], error: null };
let gameWindow = { running: null, title: '' };
let lastFocus = null;
let replaying = false;
let powerSeenLive = null;
let closing = false;

let fpsNow = null;
let fpsWatchOn = false;
let fpsGameRunning = false;
function syncFps() {
  const fpsOn = settings.showFps === true && settings.showFooter !== false && settings.showMeter !== false && fpsGameRunning;
  if (fpsOn !== fpsWatchOn) { fpsWatchOn = fpsOn; capture.watchFps(fpsOn); if (!fpsOn) fpsNow = null; }
}
const capture = new CaptureClient({
  exe: exePath,
  onSegment: (seg, raw) => {
    if (replaying || closing) return;
    pipeline.segment(seg);
    if (capture.recorder) {
      const lk = pipeline.locked;
      const reverse = lk && `${seg.dev}|${seg.dstIp}:${seg.dport}>${seg.srcIp}:${seg.sport}` === lk.key;
      if (reverse || pipeline.cands.has(Pipeline.key(seg))) capture.record(raw);
    }
  },
  onStatus: (st) => {
    capStatus = 'mode' in st ? { ...capStatus, error: null, ...st } : { ...capStatus, ...st };
    if (st.error) log('error', st.error);
    else log('info', `capture started (${st.mode}${st.admin ? ', admin' : ''}); adapters open: ${(st.devices || []).filter((d) => d.open).map((d) => d.desc || d.name).join(', ') || 'none'}`);
    publish(true);
  },
  onLog: (lvl, msg) => log(lvl, msg),
  onPort: (port) => { pipeline.excludePorts = new Set([port]); },
  onWindow: (w) => {
    gameWindow = w;
    parentPort.postMessage({ type: 'gameWindow', data: w });
    const m = /^AION2\s*[|:\-–]?\s*(.+)$/i.exec(w.title || '');
    if (m && m[1].trim()) world.setTitleName(m[1].trim());
    publish(true);
  },
  onFocus: (f) => { lastFocus = f; parentPort.postMessage({ type: 'focus', data: f }); },
  onClick: (c) => parentPort.postMessage({ type: 'click', data: c }),
  onCursor: (c) => parentPort.postMessage({ type: 'cursor', data: c }),
  onFps: (f) => {
    const was = fpsNow ? `${fpsNow.fps}|${fpsNow.err}` : '';
    fpsNow = { fps: Number.isFinite(f?.fps) ? Math.max(0, Math.min(1000, Math.round(f.fps))) : 0, running: f?.running === true, err: typeof f?.err === 'string' ? f.err.slice(0, 40) : '', at: Date.now() };
    if (`${fpsNow.fps}|${fpsNow.err}` !== was) publish();
  },
});
pipeline.clockOffset = () => (replaying ? null : capture.clock.offset());

let plan = historyPlan(settings);
let pruneTimer = null;
function syncFollow() {
  const pt = settings.pets || {};
  const set = new Set();
  if (FEATURES.tracking && settings.ring?.on === true && pt.minimap !== false) for (const c of petSpots.codes(Array.isArray(pt.track) ? pt.track : [])) set.add(c);
  if (settings.map?.on === true) { for (const c of petSpots.petOf.keys()) set.add(c); for (const c of mapCodes.keys()) set.add(c); }
  world.followCodes = set.size ? set : null;
}
function applySettings(s) {
  settings = { ...settings, ...s };
  syncFps();
  const show = ['me', 'meAoe'].includes(settings.castBar?.show) ? settings.castBar.show : 'all';
  if (show !== castWatch.show) { castWatch.show = show; castWatch.dirty = true; postCasts(); }
  const lands = settings.castBar?.lands === true;
  if (lands !== castWatch.lands) { castWatch.lands = lands; castWatch.dirty = true; postCasts(); }
  const most = [1, 2, 3].includes(settings.castBar?.most) ? settings.castBar.most : 3;
  if (most !== castWatch.most) { castWatch.most = most; castWatch.dirty = true; postCasts(); }
  hidePets();
  alerts.setOptions({ lowHp: settings.alerts?.lowHp, lowHpBelow: settings.alerts?.lowHpBelow, mech: settings.alerts?.mech });
  alertsDirty = true;
  const before = plan;
  plan = historyPlan(settings);
  engine.setOptions({
    idleMs: (settings.idleSeconds ?? 6) * 1000,
    bossIdleMs: (settings.bossIdleSeconds ?? 30) * 1000,
    splitBoss: settings.splitBoss !== false,
    historySize: plan.historySize,
    listSize: plan.listSize,
  });
  if (before.mode !== plan.mode || before.keep !== plan.keep || before.keepMB !== plan.keepMB || before.save !== plan.save) {
    clearTimeout(pruneTimer);
    pruneTimer = setTimeout(() => prune('your new fight history setting'), 10000);
    pruneTimer.unref?.();
  }
}
applySettings(settings);

let pruning = null;
let pruneAgain = null;
let pruneHeldTo = Number(workerData.pruneHeldTo) || 0;
function prune(why) {
  if (!plan.save) return;
  const held = pruneHeldTo - Date.now();
  if (held > 0) {
    clearTimeout(pruneTimer);
    pruneTimer = setTimeout(() => prune(why), held + 50);
    pruneTimer.unref?.();
    return;
  }
  if (pruning) { pruneAgain = why; return; }
  const selected = plan;
  pruning = pruneFights(historyDir, selected, () => plan.save && plan.mode === selected.mode && plan.keep === selected.keep && plan.keepMB === selected.keepMB)
    .then((r) => { if (r.deleted.length) log('info', `fight history: deleted ${r.deleted.length} older saved fight${r.deleted.length > 1 ? 's' : ''} (${why}); ${r.count} kept, ${(r.bytes / 1048576).toFixed(1)} MB`); })
    .catch((e) => log('warn', `fight history: ${e.message}`))
    .finally(() => { pruning = null; if (pruneAgain) { const w = pruneAgain; pruneAgain = null; prune(w); } });
}
setTimeout(() => prune('the fight history setting'), 15000).unref?.();

engine.onResumed = (enc) => parentPort.postMessage({ type: 'resumed', encId: enc.id });
engine.onEnded = (enc) => {
  if (enc.replay && !replaying) { try { learnFromReplay(enc); } catch (e) { log('warn', `replay: ${e.message}`); } }
  saveEncounterFile(enc);
};

function saveEncounterFile(enc) {
  if (!plan.save || (replaying && !saveReplays)) return;
  try {
    fs.mkdirSync(historyDir, { recursive: true });
    const snap = engine.snapshot({ encId: enc.id, scope: 'all' });
    const details = {};
    for (const r of snap.rows) details[r.key] = engine.details(enc.id, r.key);
    const party = enc.savedParty || (enc.savedParty = [...(world.groupIds() || [])]);
    const doc = { version: 1, savedAt: Date.now(), party, snapshot: snap, details };
    if (enc.replay) doc.replay = exportRecord(enc.replay);
    const safe = (enc.name || 'fight').replace(/[^\p{L}\p{N} +_-]/gu, '').slice(0, 40).trim() || 'fight';
    const stamp = new Date(enc.start).toISOString().replace(/[:.]/g, '-').slice(0, 19);
    let file = `${stamp} ${safe}.json`;
    for (let i = 2; file !== enc.savedFile && fs.existsSync(path.join(historyDir, file)); i++) file = `${stamp}-${i} ${safe}.json`;
    saveFight(path.join(historyDir, file), doc);
    if (enc.savedFile && enc.savedFile !== file) {
      fs.rmSync(path.join(historyDir, enc.savedFile), { force: true });
      const was = enc.savedFile.replace(/\.json$/, ''), now = file.replace(/\.json$/, '');
      for (const [id, n] of Object.entries(enc.keptKills || {})) {
        const to = now + n.slice(was.length);
        try { fs.renameSync(path.join(historyDir, n), path.join(historyDir, to)); enc.keptKills[id] = to; } catch {  }
      }
    }
    enc.savedFile = file;
    prune('the limit was reached');
  } catch (e) {
    log('warn', `could not save fight: ${e.message}`);
  }
}

let zoneCheckedAt = 0;
function checkZone(now) {
  if (world.mapId || replaying || !pipeline.locked || now - zoneCheckedAt < 1000) return;
  zoneCheckedAt = now;
  const gen = world.placeGen;
  const z = guessZone([...world.mobs.values()].filter((m) => m.gen === gen), zoneIndex, now);
  if (!z) return;
  log('info', `zone: ${z}, worked out from the monsters around you (the game hadn't said it yet)`);
  world.apply({ t: 'map', ts: now, id: z, weak: true, inferred: true });
}
const zonesSaid = new Set();
function noteZone() {
  const m = world.mapId;
  if (!m || replaying || zonesSaid.has(m) || !engine._instanced(m) || gd.mapName(m)) return;
  zonesSaid.add(m);
  log('info', `zone: ${m}, a dungeon the meter has no name for`);
}

const GAME_QUIET_MS = 15000;
let gameSaid = null;
let charSelect = false;
function gameState(now) {
  const win = capture.connected ? gameWindow.running : null;
  if (win === true) return 'running';
  if (!replaying && (gamePid > 0 || !connectionLost(now))) return 'running';
  return win === false ? 'closed' : 'unknown';
}
function connectionLost(now) {
  const L = pipeline.locked;
  return !L || L.closed || now - (L.lastFrame || L.lastSeen || 0) >= GAME_QUIET_MS;
}
function gameGone() {
  if (gamePid) { gamePid = 0; parentPort.postMessage({ type: 'gamePid', pid: 0 }); }
  world.objects?.clear();
  world.lastGone = null;
  world.selfPos = null;
  world.selfPrev = null;
  cubeWatch?.reset();
  bossWatch.reset();
  charSelect = false;
  charWatch.away();
  checkChars();
  abyssWatch.away();
  abyssGoneConn = world.connSeq;
}
function checkGame(now) {
  const st = gameState(now);
  if (st === gameSaid) return st;
  const was = gameSaid;
  gameSaid = st;
  if (was !== null || st !== 'unknown') log('info', `game: ${st === 'running' ? 'running' : st === 'closed' ? 'closed (no game window, no game traffic)' : 'not known'}`);
  if (st === 'closed' && !replaying) gameGone();
  fpsGameRunning = st === 'running';
  syncFps();
  return st;
}
setInterval(() => {
  if (!gamePid || replaying || process.platform !== 'win32') return;
  try { process.kill(gamePid, 0); } catch (e) {
    if (e && e.code === 'ESRCH') { log('info', `game process ${gamePid} gone`); gamePid = 0; parentPort.postMessage({ type: 'gamePid', pid: 0 }); }
  }
}, 3000).unref?.();

let lastKey = '';
let lastHistory = '';
let lastSelfUses = 0;
let viewEncId = null;
const CAP_STATS = ['candidates', 'segments', 'events', 'frames', 'resyncs', 'tcp', 'lastEventAt', 'accuracy'];
let statsKey = '';
let statsAt = 0;
let lastStats = null;
function publishStats(force = false) {
  if (!lastStats || (!force && Date.now() - statsAt < 1000)) return;
  const key = JSON.stringify(lastStats);
  if (key === statsKey) return;
  statsKey = key;
  statsAt = Date.now();
  parentPort.postMessage({ type: 'capStats', data: lastStats });
}
function publish(force = false) {
  const now = replaying ? pipeline.now : capture.now();
  if (engine.selfUses !== lastSelfUses) {
    const more = engine.selfUses > lastSelfUses;
    lastSelfUses = engine.selfUses;
    if (more && !replaying) parentPort.postMessage({ type: 'selfUse' });
  }
  if (viewEncId && !engine.getEncounter(viewEncId)) viewEncId = null;
  const snap = engine.snapshot({ encId: viewEncId, scope: settings.scope || 'party', now, bossOnly: !!settings.bossOnlyDungeon, holdBoss: !!settings.bossOnlyDungeon && settings.autoReset !== true, others: true });
  snap.status.ping = !replaying && pipeline.locked && world.pingAt > 0 && now >= world.pingAt && now - world.pingAt < 15000 ? world.ping : null;
  snap.status.fps = fpsWatchOn && !replaying && fpsNow && fpsNow.running && fpsNow.fps > 0 && Date.now() - fpsNow.at < 3500 ? fpsNow.fps : null;
  snap.status.fpsErr = fpsWatchOn && !replaying && fpsNow?.err ? fpsNow.err : '';
  const st = pipeline.status();
  lastStats = {};
  for (const k of CAP_STATS) { lastStats[k] = st[k]; delete st[k]; }
  snap.capture = {
    ...st,
    stale: !!lastStats.lastEventAt && Date.now() - lastStats.lastEventAt > 120000,
    mode: capStatus.mode,
    npcap: capStatus.npcap,
    npcapVersion: capStatus.npcapVersion || null,
    npcapTested: NPCAP.version,
    admin: capStatus.admin,
    error: capStatus.error,
    helper: capture.connected,
    failed: !!capStatus.error && !(capStatus.devices || []).some((d) => d.open),
    game: gameWindow.running,
    gameState: checkGame(now),
    lost: !replaying && !!pipeline.locked && connectionLost(now),
    recording: !!capture.recorder,
    replaying,
  };
  snap.viewing = viewEncId;
  if (snap.status) snap.status.charSelect = !replaying && charSelect;
  snap.fighting = !replaying && !!engine.current?.active;
  const { history, ...rest } = snap;
  const hist = JSON.stringify(history);
  const key = JSON.stringify(rest);
  const histSame = hist === lastHistory;
  if (!force && key === lastKey && histSame) { publishStats(); return; }
  lastKey = key;
  lastHistory = hist;
  parentPort.postMessage({ type: 'snapshot', data: histSame ? rest : snap });
  publishStats(force);
}

const AUTO_RESET_MS = 10000;
let endedSeen = null;
let endedSeenAt = 0;
function autoResetTick() {
  const enc = engine.current;
  if (settings.autoReset !== true || replaying || viewEncId || !enc || enc.active) { endedSeen = null; return; }
  if (endedSeen !== enc) { endedSeen = enc; endedSeenAt = Date.now(); return; }
  if (Date.now() - endedSeenAt < AUTO_RESET_MS) return;
  endedSeen = null;
  engine.clearShown();
  publish(true);
}

const updatesPerSecond = () => Math.max(1, Math.min(20, Math.round(Number(settings.updatesPerSecond) || 4)));
let loop = null;
let loopMs = 0;
let loopTicks = 0;
function startLoop() {
  const every = 1000 / updatesPerSecond();
  const ticks = Math.ceil(every / 250 - 1e-9);
  const ms = Math.round(every / ticks);
  if (ms === loopMs && ticks === loopTicks) return;
  loopMs = ms;
  loopTicks = ticks;
  clearInterval(loop);
  let n = 0;
  loop = setInterval(() => {
    if (closing) return;
    if (!replaying) pipeline.tick(capture.now());
    const now = replaying ? pipeline.now : capture.now();
    castWatch.tick(now);
    autoResetTick();
    if (alerts.update(now)) alertsDirty = true;
    if (partyDist.update(now, distWanted())) alertsDirty = true;
    if (castWatch.dirty || castsWanted(now) !== castsFighting) postCasts();
    if (alertsDirty) postCasts();
    else if (settings.alerts?.on === true && (settings.alerts?.combatOnly === false || inCombat.active(now)) !== alertsFighting) postCasts();
    checkCube(now);
    checkTracked(now);
    checkRadar(now);
    try { checkPets(); } catch (e) { petTrouble(e); }
    if (!replaying) { try { checkPetShop(now); } catch (e) { petTrouble(e); } }
    try { guessChar(); checkChars(); } catch (e) { charTrouble(e); }
    if (!replaying) { try { abyssSelf(); abyssWatch.tick(capture.now()); checkAbyss(); } catch (e) { log('warn', `abyss: ${e?.stack || e}`); } }
    if (!replaying) sendServerHeld();
    if (gamePid && !pipeline.locked) gameGone();
    checkGame(now);
    checkZone(now);
    noteZone();
    if (++n >= loopTicks) { n = 0; publish(); }
  }, ms);
}
startLoop();

parentPort.on('message', async (m) => {
  try {
    switch (m.type) {
      case 'shutdown':
        closing = true;
        clearInterval(loop);
        saveIdentity();
        if (engine.current?.active) engine.reset();
        if (replaySkillsTimer) saveReplaySkills();
        try { castWatch.flush(replaying ? pipeline.now : capture.now()); castWatch.unsaved = true; } catch {  }
        saveCastSkills();
        saveFloors();
        savePets();
        saveChars();
        saveAbyss();
        const captureStop = capture.stop();
        await captureStop;
        process.exit(0);
        break;
      case 'mapWhere': {
        const now = replaying ? pipeline.now : capture.now();
        const me = cubeWatch?.where(now) || null;
        const sp = world.selfPos;
        const meOut = me ? { x: Math.round(me.x), y: Math.round(me.y), age: Math.round(me.age), carried: !!me.carried, ...(sp && Number.isFinite(sp.at) ? { at: sp.at } : {}) } : null;
        if (m.live === false) {
          parentPort.postMessage({ type: 'reply', id: m.id, data: { map: world.mapId || 0, me: meOut } });
          break;
        }
        const live = [];
        const seen = [];
        for (const mob of world.mobs.values()) {
          if (live.length >= 300) break;
          if (!mob.code || (!petSpots.petOf.has(mob.code) && !mapCodes.has(mob.code))) continue;
          if (!inView(mob, now, 300000)) {
            if (mob.goneHow === 'leave' && !mob.goneNear && mob.goneAt >= (mob.spawnAt || 0) && now - mob.goneAt < 300000 && !mob.dead && mob.hp > 0
              && !(mob.spawnHp === false && !((mob.hpAt || 0) >= (mob.spawnAt || 0))) && Number.isFinite(mob.x) && Number.isFinite(mob.y) && seen.length < 300) seen.push(mob);
            continue;
          }
          if (live.some((l) => l.id === mob.id)) continue;
          live.push({ id: mob.id, code: mob.code, x: Math.round(mob.x), y: Math.round(mob.y) });
        }
        for (const mob of seen) {
          if (live.length >= 300) break;
          if (live.some((l) => l.id === mob.id || (l.code === mob.code && Math.hypot(l.x - mob.x, l.y - mob.y) < 300))) continue;
          live.push({ id: mob.id, code: mob.code, x: Math.round(mob.x), y: Math.round(mob.y), seen: true });
        }
        const show = Array.isArray(settings.map?.show) ? settings.map.show : [];
        const track = Array.isArray(settings.track) ? settings.track : [];
        const things = FEATURES.tracking && cubeWatch && !trackingAway() ? [
          ...(show.includes('cube') ? cubeWatch.radar(now, [], true, 200).things : []),
          ...(track.length && show.some((k) => k === 'trknodes' || String(k).startsWith('g-')) ? cubeWatch.radar(now, track, false, 200).things : []),
        ].map((o) => ({ code: o.code, cube: !!o.cube, ...(o.cube && o.big ? { big: true } : {}), x: Math.round(o.x), y: Math.round(o.y) })) : [];
        parentPort.postMessage({ type: 'reply', id: m.id, data: { map: world.mapId || 0, me: meOut, live: live.map(({ id, code, x, y, seen: s }) => ({ id, code, x, y, ...(s ? { seen: true } : {}) })), things } });
        break;
      }
      case 'radarPause':
        if (m.on) ringPosition = null;
        if (radarPaused !== !!m.on) { radarPaused = !!m.on; if (!radarPaused) lastRadar = ''; }
        break;
      case 'ringPosition':
        ringPosition = !replaying && !radarPaused && m.position && !m.position.hidden ? m.position : null;
        break;
      case 'selfLive':
        if (!replaying) partyDist.selfLive(Number(m.x), Number(m.y), Number(m.age), capture.now());
        break;
      case 'charRemove':
        if (charWatch.remove(m.key)) checkChars();
        break;
      case 'details':
        parentPort.postMessage({ type: 'reply', id: m.id, data: engine.details(m.encId || engine.current?.id, m.key, { bossOnly: !!settings.bossOnlyDungeon, phase: m.phase }) });
        break;
      case 'hitLog':
        parentPort.postMessage({ type: 'reply', id: m.id, data: engine.hitLog(m.encId || engine.current?.id, m.key, m.from || 0, { bossOnly: !!settings.bossOnlyDungeon, phase: m.phase }) });
        break;
      case 'rotation':
        parentPort.postMessage({ type: 'reply', id: m.id, data: engine.rotation(m.encId || engine.current?.id, m.key, { bossOnly: !!settings.bossOnlyDungeon, phase: m.phase }) });
        break;
      case 'profileWho':
        parentPort.postMessage({ type: 'reply', id: m.id, data: engine.profileTarget(m.encId || engine.current?.id, m.key) });
        break;
      case 'combatReplay':
        parentPort.postMessage({ type: 'reply', id: m.id, data: buildReplay(engine, engine.getEncounter(m.encId || engine.current?.id), gd, replaySkills, floors) });
        break;
      case 'watchClicks':
        capture.watchClicks(!!m.on);
        break;
      case 'watchCursor':
        capture.watchCursor(!!m.on);
        break;
      case 'note':
        log(m.level === 'warn' ? 'warn' : 'info', String(m.msg || '').slice(0, 300));
        break;
      case 'view':
        viewEncId = m.encId || null;
        publish(true);
        break;
      case 'reset':
        engine.reset();
        viewEncId = null;
        publish(true);
        break;
      case 'clearHistory':
        engine.clearHistory();
        viewEncId = null;
        publish(true);
        break;
      case 'castShared':
        castWatch.setShared(m.skills);
        break;
      case 'settings':
        if (Number.isFinite(m.holdPrune)) pruneHeldTo = m.holdPrune > 0 ? Date.now() + m.holdPrune : 0;
        applySettings(m.settings);
        startLoop();
        lastCube = '';
        lastTracked = '';
        lastRadar = '';
        publish(true);
        break;
      case 'restartCapture':
        capStatus = { mode: null, npcap: null, admin: null, devices: [], error: null };
        await capture.start({ mode: m.mode || settings.captureMode || 'auto', elevate: !!m.elevate, fallback: true });
        break;
      case 'record':
        if (m.on) {
          const f = newRecordingFile();
          capture.startRecording(f);
          log('info', `recording raw capture to ${f}`);
        } else {
          capture.stopRecording();
          log('info', 'recording stopped');
        }
        publish(true);
        break;
      case 'replay':
        await replay(m.file, m.speed || 0);
        break;
      case 'diag':
        parentPort.postMessage({
          type: 'reply', id: m.id,
          data: { ...pipeline.diagnostics(), capture: capStatus, window: gameWindow, focus: lastFocus ? { game: lastFocus.game, pid: lastFocus.pid, cls: lastFocus.cls, exe: lastFocus.exe } : null, gamePid, self: world.self, party: world.party, statusUnmatched: Object.fromEntries(world.statusUnmatched), statusSeen: Object.fromEntries(world.statusSeen), players: [...world.players.values()].map((p) => ({ id: p.id, name: p.name, cls: p.cls, rank: p.rank })).slice(0, 60), stagger: { ...engine.staggerStats, skills: engine.staggerLearned.size }, logs: logs.slice(-120) },
        });
        break;
      case 'export': {
        const snap = engine.snapshot({ encId: m.encId || viewEncId, scope: settings.scope || 'party', bossOnly: !!settings.bossOnlyDungeon });
        parentPort.postMessage({ type: 'reply', id: m.id, data: snap });
        break;
      }
      default:
        break;
    }
  } catch (e) {
    log('error', `${m.type}: ${e.stack || e.message}`);
    if (m.id) parentPort.postMessage({ type: 'reply', id: m.id, error: e.message });
  }
});

async function replay(file, speed) {
  let buf;
  try {
    buf = openRecording(fs.readFileSync(file));
    let n = 0;
    for (const s of readRecording(buf)) if (s) n++;
    if (!n) throw new Error('nothing recorded in it');
  } catch (e) {
    log('warn', `replay: ${file}: ${e.message}`);
    parentPort.postMessage({ type: 'replayBad', file: path.basename(file) });
    return;
  }
  if (!replaying) knownMembers = world.exportKnownMembers();
  if (!replaying) powerSeenLive = engine.powerSeen;
  if (!replaying && engine.current?.active) engine.reset();
  replaying = true;
  ringPosition = null;
  engine.powerSeen = new Map();
  try {
    pipeline.reset();
    engine.reset();
    engine.clearHistory();
    viewEncId = null;
    world.reset();
    replayRec.reset();
    castWatch.reset();
    inCombat.reset();
    alerts.reset();
    partyDist.reset();
    cubeWatch?.reset();
    bossWatch.reset();
    petWatch.away();
    petShop.away();
    checkPetShop();
    charWatch.away();
    log('info', `replaying ${file}`);
    let lastTick = 0;
    let first = null;
    const t0 = Date.now();
    for (const s of readRecording(buf)) {
      if (first === null) first = s.ts;
      if (speed > 0) {
        const wait = (s.ts - first) / speed - (Date.now() - t0);
        if (wait > 5) await new Promise((r) => setTimeout(r, wait));
      }
      pipeline.segment(s);
      if (s.ts - lastTick >= 250) { pipeline.tick(s.ts); lastTick = s.ts; }
    }
    for (let i = 0; i < 400; i++) pipeline.tick(lastTick + i * 250);
    log('info', `replay done: ${engine.history.length} fights`);
  } finally {
    if (engine.current?.active) engine.reset();
    engine.forgetHeld();
    pipeline.reset();
    world.reset();
    replayRec.reset();
    castWatch.reset();
    inCombat.reset();
    alerts.reset();
    partyDist.reset();
    cubeWatch?.reset();
    bossWatch.reset();
    petWatch.away();
    petShop.away();
    checkPetShop();
    charWatch.away();
    world.setCharacters(characters);
    world.setKnownMembers(knownMembers);
    engine.powerSeen = powerSeenLive || new Map();
    replaying = false;
    publish(true);
  }
}

function newRecordingFile() {
  fs.mkdirSync(recordDir, { recursive: true });
  const base = path.join(recordDir, `capture-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);
  for (let i = 1; ; i++) {
    const f = i === 1 ? `${base}.dmcap` : `${base}-${i}.dmcap`;
    if (!fs.existsSync(f)) return f;
  }
}

let flagRecording = false;
let diagTick = 0;
setInterval(() => {
  try {
    const flag = fs.existsSync(path.join(userDir, 'record.flag'));
    if (flag && !capture.recorder && !flagRecording) {
      const f = newRecordingFile();
      capture.startRecording(f);
      flagRecording = true;
      log('info', `auto-recording to ${f}`);
    } else if (!flag && flagRecording) {
      if (capture.recorder) capture.stopRecording();
      flagRecording = false;
      log('info', 'auto-recording stopped');
    }
  } catch (e) { log('warn', e.message); }
  try { if (!replaying) pingNotes.tick(world, pipeline.locked?.parser || null); } catch {  }
  if (++diagTick % 6 !== 1) return;
  try {
    const snap = engine.snapshot({ scope: 'all', now: capture.now() });
    const d = {
      at: new Date().toISOString(), ...pipeline.diagnostics(), capture: capStatus, window: gameWindow,
      focus: lastFocus ? { game: lastFocus.game, pid: lastFocus.pid, cls: lastFocus.cls, exe: lastFocus.exe } : null, gamePid, self: world.self,
      party: world.party, statusUnmatched: Object.fromEntries(world.statusUnmatched), statusSeen: Object.fromEntries(world.statusSeen), players: [...world.players.values()].slice(0, 80).map((p) => ({ id: p.id, name: p.name, cls: p.cls, rank: p.rank })),
      mobs: [...world.mobs.values()].slice(-40), fights: engine.historyList().slice(0, 20),
      current: snap.enc ? { enc: snap.enc, rows: snap.rows } : null, recording: !!capture.recorder, logs: logs.slice(-60),
    };
    const { at, status, ...rest } = d;
    const key = JSON.stringify([rest, status && { ...status, segments: undefined }]);
    if (key === diagSaid) return;
    fs.writeFileSync(path.join(userDir, 'diag.json'), JSON.stringify(d, null, 1));
    diagSaid = key;
  } catch {  }
}, 5000);
let diagSaid = '';

capture.start({ mode: settings.captureMode || 'auto', elevate: !!settings.captureAdmin, fallback: true }).catch((e) => log('error', e.message));
log('info', 'engine started');
