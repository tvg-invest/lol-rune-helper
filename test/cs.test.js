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
  ctx.games.forEach((g) => { g.review.csm = Array.from({ length: 31 }, (_, m) => (m <= 10 ? m * 8 : m <= 20 ? 80 : 80 + (m - 20) * 8)); g.review.stats.cs = 160; g.review.deaths = [{ t: 601, dead: 598 }]; });
  const lk = plain(run('csView()')).roles[0];
  assert.deepStrictEqual(lk.leaks.list[0], { key: 'dead', label: 'Dead or just respawned', cs: 80, share: 1 });
  assert.strictEqual(lk.leaks.alivePace, 8);
  assert(/^Stay alive/.test(lk.focus[0].title) && /about 80 CS per game.*farm 8\.0/.test(lk.focus[0].why));
  assert.deepStrictEqual(lk.gaps.list, [{ from: 10, to: 20, cs: 0, why: 'dead or just respawned' }]);

  // Målet stiger i halve trin, når 3 af de seneste 5 kampe klarer det
  const goal = (paces, cfg = 0) => { ctx.games = paces.map((p, i) => game(i, {}, { stats: { cs: p * 30 } })); ctx.c = cfg; run('history.games = games; app.cfg.csGoal = c;'); return plain(run("csGoal('JUNGLE')")); };
  assert.strictEqual(goal([6.2, 7.9, 9.4, 7.3, 6.0]).value, 7.5);
  assert.strictEqual(goal([5.5, 4.6, 5.8, 5.3, 4.3]).value, 5.5);
  assert.strictEqual(goal([10, 10, 10, 10, 10]).value, 10, 'loft');
  assert.strictEqual(goal([6, 6]).value, 6.5, 'for få kampe: typisk Gold');
  assert.strictEqual(goal([6, 6, 6, 6, 6], 8).value, 8, 'eget valg');

  // Farm-påmindelsen: kun når under 10 CS på 2 min er sikkert, og aldrig efter død, ved kamp eller lige før et objective
  const farm = run('trackFarm');
  const F = (gameTime, cs, x = {}) => ({ gameTime, events: x.events || [], objectives: x.objectives || [], me: { key: 'Me#1', name: 'Me', cs, isDead: Boolean(x.dead) } });
  const slow = (...ls) => { const g = {}; ls.forEach((l) => farm(g, l)); return g.farm.slow; };
  assert.strictEqual(slow(F(400, 30), F(410, 40), F(531, 40)), true);
  assert.strictEqual(slow(F(400, 30), F(410, 40), F(520, 40)), false, 'under 2 min');
  assert.strictEqual(slow(F(400, 30), F(600, 30)), false, 'startet midt i kampen: ukendt');
  assert.strictEqual(slow(F(400, 30), F(410, 40), F(480, 40, { dead: true }), F(500, 40), F(560, 40)), false, 'lige respawnet');
  assert.strictEqual(slow(F(400, 30), F(410, 40), F(531, 40, { events: [{ EventName: 'ChampionKill', EventTime: 520, KillerName: 'Me#1', VictimName: 'X' }] })), false, 'i kamp');
  assert.strictEqual(slow(F(400, 30), F(410, 40), F(531, 40, { objectives: [{ up: false, in: 20 }] })), false, 'objective om lidt');
  assert(run("speakable('Farm is slow - catch the nearest safe wave') && speakable('Farm is slow - check your camps')"));
  const J = (gameTime, cs) => { const l = F(gameTime, cs); l.me.position = 'JUNGLE'; return l; };
  const cleared = [J(300, 20), J(340, 30), J(380, 40), J(420, 50)];
  assert.strictEqual(slow(...cleared, J(560, 50)), false, 'lige ryddet: camps er nede');
  assert.strictEqual(slow(...cleared, J(601, 50)), true);
  { const g = {}; [F(10, 0), F(300, 30), F(310, 30, { dead: true }), F(340, 30, { dead: true }), F(350, 30), F(640, 60)].forEach((l) => farm(g, l)); assert.strictEqual(g.farm.alivePace, 6, 'tempo uden de 40 sek. som død'); }
  { const g = {}; [F(400, 30), F(500, 40)].forEach((l) => farm(g, l)); assert.strictEqual(g.farm.alivePace, null, 'startet midt i kampen'); }

  // Live-målet
  ctx.games = Array.from({ length: 4 }, (_, i) => game(i)); run('history.games = games; app.cfg.csGoal = 0;');
  run("app.game = { clear: { t: 190, clean: true } };");
  const live = (t, mode = 'CLASSIC', cs = 60) => { ctx.L = { gameTime: t, gameMode: mode, me: { cs, position: 'JUNGLE', champ: { key: '76' } } }; return plain(run('csLive(L)')); };
  assert.deepStrictEqual(live(600), { goal: { cs: 65, pace: 6.5, state: 'even', behind: 0, alivePace: null }, clear: null });
  assert.deepStrictEqual([live(600, 'CLASSIC', 50).goal.state, live(600, 'CLASSIC', 50).goal.behind, live(600, 'CLASSIC', 70).goal.state], ['even', 6, 'ahead'], 'under 8 CS er støj');
  assert.deepStrictEqual([live(600, 'CLASSIC', 40).goal.state, live(600, 'CLASSIC', 40).goal.behind], ['behind', 16]);
  run("app.game = { clear: { t: 190, clean: true }, farm: { alivePace: 6, deadSec: 60 } };");
  assert.strictEqual(live(660, 'CLASSIC', 60).goal.alivePace, 6); assert.strictEqual(live(1260, 'CLASSIC', 51).goal.alivePace, 3, 'fryser ikke uden ny CS');
  // Kurven: 6/min til 25 min og 2/min til 30 = 5,33 i snit; ved 20 min skal man derfor have 120 for at ende på 5,33
  ctx.games = Array.from({ length: 6 }, (_, i) => game(i)); run('history.games = games;');
  const due = run('csDue'); assert.strictEqual(Math.round(due('JUNGLE', 160 / 30, 1200)), 120); assert.strictEqual(Math.round(due('JUNGLE', 160 / 30, 1800)), 160);
  assert.strictEqual(Math.round(due('JUNGLE', 5, 3000)), 250, 'langt efter kurven: linjen'); assert.strictEqual(due('MID', 6, 600), 60, 'ingen kampe: linjen');
  for (let x = 60; x < 3600; x += 7) assert(due('JUNGLE', 7, x) <= due('JUNGLE', 7, x + 7) + 1e-9, 'målet falder aldrig');
  assert.deepStrictEqual(live(200), { goal: null, clear: { t: 190, clean: true, best: 180 } });
  assert.strictEqual(live(600, 'ARAM').goal, null);
  run('history.games = [];'); assert.deepStrictEqual(plain(run('csView()')).roles, []);
  console.log('cs: alle tests bestået');
} catch (e) { console.error('FEJL:', e); process.exitCode = 1; } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
