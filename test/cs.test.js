'use strict';
// Siden "CS": første clear måles kun når den er kendt, live-CS (rundet til tiere) rettes, og fokus bygger på målte tal.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const file = path.join(__dirname, '..', 'lol-helper.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lrh-cs-'));
process.env.LOL_HELPER_CONFIG = path.join(tmp, 'config.json');
process.env.LOL_HELPER_HISTORY = path.join(tmp, 'h.json');
process.env.LOL_HELPER_CACHE = path.join(tmp, 'cache');
const src = fs.readFileSync(file, 'utf8');
const ctx = vm.createContext({ require: createRequire(file), process, console: { log() {}, error() {}, warn() {} }, Buffer, URL, fetch, AbortSignal, setTimeout, clearTimeout, setInterval, clearInterval, __dirname: path.dirname(file), __filename: file });
vm.runInContext(src.slice(0, src.lastIndexOf('\nmain().catch(')), ctx);
const run = (c) => vm.runInContext(c, ctx);
const plain = (x) => JSON.parse(JSON.stringify(x));
try {
  // Clear-måling
  const track = run('trackClear');
  const L = (gameTime, level, x = {}) => ({ gameTime, me: { position: 'JUNGLE', level, kills: 0, deaths: 0, assists: 0, ...x } });
  const play = (...ls) => { const g = {}; ls.forEach((l) => track(g, l)); return plain(g.clear); };
  assert.deepStrictEqual(play(L(5, 1), L(120, 3), L(184.4, 4), L(300, 5)), { from: 5, t: 184, clean: true });
  assert.strictEqual(play(L(5, 1), L(200, 4, { kills: 1 })).clean, false, 'kamp før level 4');
  assert.strictEqual(play(L(150, 3), L(190, 4)).t, null, 'startet midt i kampen: ukendt');
  assert.strictEqual(play(L(5, 1, { position: 'MIDDLE' }), L(200, 4, { position: 'MIDDLE' })).t, null, 'kun jungle');
  assert.strictEqual(play(L(5, 1), L(260, 5)).clean, false, 'level 4 blev ikke set');

  // Kampe: 6 CS/min til 25 min, så 2/min til 30 min = 160 CS
  const csm = Array.from({ length: 31 }, (_, m) => (m <= 25 ? m * 6 : 150 + (m - 25) * 2));
  const game = (i, x = {}, r = {}) => ({ date: '2026-12-2' + (i % 8) + 'T12:00:00Z', championId: 76, champion: 'Nidalee', gameMode: 'CLASSIC', position: 'JUNGLE', result: i % 2 ? 'Sejr' : 'Nederlag',
    duration: 1800, cs: 150, csPerMin: 5, clear: { t: 180 + i, clean: true }, ...x, review: { v: 6, queue: 420, dur: 1800, csm, stats: { cs: 160 }, deaths: [{ t: 900, dead: 30 }], at: { 10: { cs: 60, oppCs: 55 } }, ...r } });
  ctx.games = [...Array.from({ length: 12 }, (_, i) => game(i)), game(12, { position: 'MID' }), game(13, {}, { queue: 400 }), game(14, {}, { dur: 600 })];
  run("history.games = games; history.games.forEach(syncCs); dd.champions = { 76: { name: 'Nidalee', icon: '' } }; app.rank = { tier: 'SILVER' };");
  assert.strictEqual(ctx.games[0].cs, 160); assert.strictEqual(ctx.games[0].csPerMin, 5.3, 'det rigtige CS-tal, ikke det rundede');
  const v = plain(run('csView()'));
  assert.deepStrictEqual(v.roles.map((r) => [r.pos, r.games]), [['JUNGLE', 12]], 'kun ranked over 15 min, og roller med nok kampe');
  const r = v.roles[0];
  assert.deepStrictEqual(r.target, { value: 6.5, tier: 'Gold' });
  assert.deepStrictEqual(r.phases.map((p) => Math.round(p.pace * 10) / 10), [6, 6, 6, 6, 2]);
  assert.strictEqual(r.vs10, 5); assert.strictEqual(r.vs15, null);
  assert.deepStrictEqual(r.focus.map((f) => f.title), ['Keep farming after 25 min'], 'intet råd om død-tid uden forskel i tallene');
  assert.strictEqual(v.clears[0].best, 180); assert.strictEqual(v.clears[0].last, 180);
  assert.strictEqual(run('cleanClear')(game(1, {}, { csm: [0, 0, 8, 16, 20] })), null, 'under 24 CS ved 4:00 er ikke et fuldt clear');

  // Død-tid: 6 kampe med lidt og 6 med meget
  ctx.games = Array.from({ length: 12 }, (_, i) => game(i, {}, i % 2 ? { deaths: [{ dead: 20 }], stats: { cs: 190 } } : { deaths: [{ dead: 300 }], stats: { cs: 150 } }));
  run('history.games = games;');
  assert(plain(run('csView()')).roles[0].focus.some((f) => f.title === 'Spend less time dead' && /6\.3 CS\/min, above it 5\.0/.test(f.why)));

  // Live-målet
  run("app.game = { clear: { t: 190, clean: true } };");
  const live = (t, mode = 'CLASSIC') => { ctx.L = { gameTime: t, gameMode: mode, me: { position: 'JUNGLE', champ: { key: '76' } } }; return plain(run('csLive(L)')); };
  assert.deepStrictEqual(live(600), { goal: { cs: 65, pace: 6.5, tier: 'Gold' }, clear: null });
  assert.deepStrictEqual(live(200), { goal: null, clear: { t: 190, clean: true, best: 180 } });
  assert.strictEqual(live(600, 'ARAM').goal, null);
  run('history.games = [];'); assert.deepStrictEqual(plain(run('csView()')).roles, []);
  console.log('cs: alle tests bestået');
} catch (e) { console.error('FEJL:', e); process.exitCode = 1; } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
