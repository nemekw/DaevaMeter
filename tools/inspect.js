'use strict';

const fs = require('fs');
const path = require('path');
const { readRecording } = require('../src/core/capture-client');
const { GameData } = require('../src/core/gamedata');
const { World } = require('../src/core/world');
const { CombatEngine } = require('../src/core/combat');
const { Pipeline } = require('../src/core/pipeline');
const { Parser } = require('../src/core/parser');
const { hex } = require('../src/core/bytes');

const args = process.argv.slice(2);
const file = args[0];
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const hexOp = opt('--hex', null);
const maxEvents = Number(opt('--events', 40));

const gd = new GameData(path.join(__dirname, '..', 'data'));
const world = new World(gd);
const engine = new CombatEngine(world, gd);
const logs = [];
const pipeline = new Pipeline({ gd, world, engine, log: (l, m) => logs.push(`${l}: ${m}`) });

const samples = new Map();
const evCounts = new Map();
const firstEvents = [];
const origPacket = Parser.prototype.packet;
Parser.prototype.packet = function (p) {
  const v = p[0] & 0x80 ? (p[1] & 0x80 ? 3 : 2) : 1;
  const key = (p[v] ?? 0).toString(16).padStart(2, '0') + ' ' + (p[v + 1] ?? 0).toString(16).padStart(2, '0');
  const arr = samples.get(key) || [];
  if (arr.length < 6) { arr.push(hex(p, 0, Math.min(p.length, 96)) + (p.length > 96 ? ` … (${p.length}B)` : '')); samples.set(key, arr); }
  return origPacket.call(this, p);
};
const origDispatch = pipeline._dispatch.bind(pipeline);
pipeline._dispatch = (ev) => {
  evCounts.set(ev.t, (evCounts.get(ev.t) || 0) + 1);
  if (firstEvents.length < maxEvents && ev.t !== 'ping') firstEvents.push(ev);
  origDispatch(ev);
};

const flows = new Map();
let n = 0; let t0 = 0; let tLast = 0;
for (const seg of readRecording(fs.readFileSync(file))) {
  if (!t0) t0 = seg.ts;
  const k = `${seg.srcIp}:${seg.sport}>${seg.dstIp}:${seg.dport}`;
  const f = flows.get(k) || { segs: 0, bytes: 0 };
  f.segs++; f.bytes += seg.payload.length; flows.set(k, f);
  pipeline.segment(seg);
  if (seg.ts - tLast > 250) { pipeline.tick(seg.ts); tLast = seg.ts; }
  n++;
}
for (let i = 0; i < 200; i++) pipeline.tick(tLast + i * 250);

const rel = (ts) => ((ts - t0) / 1000).toFixed(2) + 's';
console.log(`segments: ${n}, span ${rel(tLast)}`);
if (args.includes('--flows')) {
  console.log('\nflows:');
  for (const [k, f] of [...flows].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 20)) console.log(`  ${k}  ${f.segs} segs  ${f.bytes} B`);
}
console.log('\nlog:\n  ' + logs.join('\n  '));
const d = pipeline.diagnostics();
console.log('\nstatus:', JSON.stringify(d.status));
console.log('opcodes:', JSON.stringify(d.opcodes));
console.log('rejects:', JSON.stringify(d.rejects));
console.log('unlisted DoT skills:', JSON.stringify(d.unlistedDots));
console.log('events:', JSON.stringify(Object.fromEntries(evCounts)));
console.log('self:', JSON.stringify(world.self), 'party:', JSON.stringify(world.party.members.map((m) => m.name)));
console.log('players:', [...world.players.values()].map((p) => `${p.id}:${p.name || '?'}(${p.cls})`).join(' '));
console.log('\nfirst events:');
for (const ev of firstEvents) {
  const e = { ...ev, ts: rel(ev.ts) };
  if (ev.skill) e.skillName = gd.skillName(ev.skill);
  console.log(' ', JSON.stringify(e));
}
if (hexOp) {
  console.log(`\nsamples for ${hexOp}:`);
  for (const s of samples.get(hexOp) || []) console.log('  ' + s);
} else {
  console.log('\nopcode samples (first of each):');
  for (const [k, arr] of [...samples].slice(0, 40)) console.log(`  ${k}: ${arr[0]}`);
}
console.log('\nfights:');
for (const e of engine.history.slice().reverse()) {
  const snap = engine.snapshot({ encId: e.id, scope: 'all' });
  console.log(`  ${e.name} ${rel(e.start)} ${((e.end - e.start) / 1000).toFixed(1)}s party ${Math.round(snap.enc.dps)} dps (${e.reason})`);
  for (const r of snap.rows) console.log(`     ${r.isSelf ? '*' : ' '} ${r.name.padEnd(16)} ${String(Math.round(r.dps)).padStart(8)} dps ${String(r.dmg).padStart(10)} dmg  crit ${(r.crit * 100).toFixed(0)}%  heal ${r.heal}  taken ${r.taken}`);
}
