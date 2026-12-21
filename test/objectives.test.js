'use strict';
// Enhedstest af objective-vagten, "omsæt føringen" og wincon i kampgennemgangen.
// Kør: node test/objectives.test.js  (intet internet)
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { createRequire } = require('module');

const file = path.join(__dirname, '..', 'lol-helper.js');
const src = fs.readFileSync(file, 'utf8');
const cut = src.lastIndexOf('\nmain().catch(');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lrh-obj-'));
process.env.LOL_HELPER_HISTORY = path.join(tmp, 'history.json');
process.env.LOL_HELPER_CONFIG = path.join(tmp, 'config.json');
const ctx = vm.createContext({ require: createRequire(file), process, console, Buffer, URL, fetch, AbortSignal,
  setTimeout, clearTimeout, setInterval, clearInterval, __dirname: path.dirname(file), __filename: file });
vm.runInContext(src.slice(0, cut), ctx, { filename: file });
const run = (code) => vm.runInContext(code, ctx);
const plain = (x) => JSON.parse(JSON.stringify(x));
run(`app.cfg = { ...DEFAULT_CONFIG }; dd.items = {};
  dd.champions = { 7: { key: '7', id: 'Leblanc', name: 'LeBlanc', tags: ['Assassin'] }, 238: { key: '238', id: 'Zed', name: 'Zed', tags: ['Assassin'] },
    10: { key: '10', id: 'Kayle', name: 'Kayle', tags: ['Marksman'] }, 222: { key: '222', id: 'Jinx', name: 'Jinx', tags: ['Marksman'] } };`);
const timers = (events, t, score) => plain(run('objectiveTimers')(events, t, score));
const S0 = { ORDER: { dragons: 0 }, CHAOS: { dragons: 0 } };

// 1) Timere fra kampstart: drage 5:00, voidgrubs 8:00, Herald 15:00, Baron 20:00
let o = timers([], 60, S0);
assert.deepStrictEqual(o.map((x) => [x.key, x.at]), [['dragon', 300], ['grubs', 480], ['herald', 900], ['baron', 1200]]);
assert.strictEqual(o[0].in, 240);
// Voidgrubs: live kommer HordeKill - de står på listen til 3 er taget eller 14:45 (GRUBS_GONE), med antal taget.
assert(timers([], 500, S0).find((x) => x.key === 'grubs').up);
o = timers([{ EventName: 'DragonKill', EventTime: 370 }], 580, S0);
assert.deepStrictEqual(o.map((x) => [x.key, x.at]), [['grubs', 480], ['dragon', 670], ['herald', 900], ['baron', 1200]], 'grubs stadig oppe 9:40 i en live-kamp');
const hk = (n) => Array.from({ length: n }, (_, i) => ({ EventName: 'HordeKill', EventTime: 500 + i * 5, KillerName: 'Mig' }));
assert.strictEqual(timers(hk(1), 600, S0).find((x) => x.key === 'grubs').taken, 1, '1/3 taget');
assert(!timers(hk(3), 600, S0).some((x) => x.key === 'grubs'), '3 taget -> væk');
assert(!timers([], 890, S0).some((x) => x.key === 'grubs'), 'væk efter 14:45');
// Replay (ingen monster-hændelser): kun 90 sek. efter spawn.
assert(!plain(run('objectiveTimers')([], 580, S0, true)).some((x) => x.key === 'grubs'), 'replay: væk efter 9:30');
ctx.__o = timers(hk(1), 600, S0).find((x) => x.key === 'grubs');
assert.strictEqual(run('grubsText(__o, false)'), 'Void Grubs up (1/3 taken)');
assert.strictEqual(run('grubsText(__o, true)'), 'Void Grubs spawned (kills not reported - may be taken)');
// Herald oppe 15:00-19:45 hvis ikke dræbt; dræbt -> væk
o = timers([], 1000, S0);
assert(o.find((x) => x.key === 'herald').up);
assert(!timers([{ EventName: 'HeraldKill', EventTime: 950 }], 1000, S0).some((x) => x.key === 'herald'));
assert(!timers([], 1190, S0).some((x) => x.key === 'herald'), 'Herald forsvinder 19:45');
// Baron dræbt 24:00 -> ny 30:00; drage-sjæl (4 drager) -> ingen drage-timer (Elder beregnes ikke)
o = timers([{ EventName: 'BaronKill', EventTime: 1440 }], 1500, { ORDER: { dragons: 4 }, CHAOS: { dragons: 1 } });
assert.deepStrictEqual(o.map((x) => [x.key, x.at]), [['baron', 1800]]);

// 2) Visning + råd
const me = (o2 = {}) => ({ key: 'Mig#EUN', name: 'Mig', champ: run('dd.champions[7]'), team: 'ORDER', position: 'MIDDLE', level: 8, kills: 3, deaths: 0, assists: 1, itemGold: 4000, itemIds: [], isDead: false, respawn: 0, ...o2 });
const opp = (o2 = {}) => ({ key: 'Zed#1', name: 'Zed', champ: run('dd.champions[238]'), team: 'CHAOS', position: 'MIDDLE', level: 6, kills: 0, deaths: 3, assists: 0, itemGold: 2000, itemIds: [], ...o2 });
ctx.__L = { gameTime: 230, me: me(), matchup: { player: opp() }, objectives: timers([], 230, S0) };
let v = plain(run('objectiveView(__L)'));
assert.strictEqual(v.list[0].name, 'Dragon');
assert.strictEqual(v.list[0].text, 'in 1:10');
assert(v.list[0].soon);
assert(v.lines.some((l) => /^Dragon in 1:10: push your wave, and be at the pit early/.test(l)), v.lines.join(' | '));
assert(!v.lines.some((l) => /ahead/.test(l)), 'objective-visningen har ingen føringstekst');
ctx.__L = { gameTime: 230, gold: 1200, me: me({ position: 'JUNGLE' }), matchup: { player: opp() }, objectives: timers([], 230, S0) };
assert(plain(run('objectiveView(__L)')).lines.some((l) => /^Dragon in 1:10: finish your camps, recall and buy/.test(l)), 'jungle-ordlyd');
// "Omsæt føringen" (leadAdvice): KUN kill-feedet. 3 solo-kills på Zed = foran; Zeds item-guld/level betyder intet.
const kills = (n, killer = 'Mig', victim = 'Zed') => Array.from({ length: n }, (_, i) => ({ EventName: 'ChampionKill', EventTime: 200 + i * 60, KillerName: killer, VictimName: victim, Assisters: [] }));
ctx.__L = { gameTime: 575, events: kills(3), me: me(), matchup: { player: opp() }, objectives: timers([{ EventName: 'DragonKill', EventTime: 450 }, ...hk(3)], 575, S0) };
let la = plain(run('leadAdvice(__L, __L.objectives)'));
assert(/^You're ahead of Zed \(kills 3\/0 vs 0\/3\)\. Pressure the turret/.test(la.text), la.text);
// Foran på item-guld og level, men ingen kills: intet føringsråd.
ctx.__L = { gameTime: 575, events: [], me: me({ itemGold: 9000, level: 12 }), matchup: { player: opp({ itemGold: 500, level: 3 }) }, objectives: timers([], 575, S0) };
assert.strictEqual(run('leadAdvice(__L, __L.objectives)'), null, 'item-guld/level giver aldrig "foran"');
// Foran og dragen om 1:30: gå til dragen
ctx.__L = { gameTime: 580, events: kills(3), me: me(), matchup: { player: opp() }, objectives: timers([{ EventName: 'DragonKill', EventTime: 370 }, ...hk(3)], 580, S0) };
la = plain(run('leadAdvice(__L, __L.objectives)'));
assert(/Dragon in 1:30: push your wave and go to Dragon/.test(la.text), la.text);
// Jungler: aldrig "foran deres jungler" - kun holdets kills/tårne/drager. Enorm item-guld-føring mod deres jungler (i fog) = intet.
const jgMe = me({ position: 'JUNGLE', itemGold: 6000 });
const jgOpp = opp({ position: 'JUNGLE', itemGold: 500, champ: run('dd.champions[10]'), key: 'Kayle#1', name: 'Kayle' });
ctx.__L = { gameTime: 575, events: [], me: jgMe, allies: [jgMe], enemies: [jgOpp], score: S0, matchup: { player: jgOpp }, objectives: timers([], 575, S0) };
assert.strictEqual(run('leadAdvice(__L, __L.objectives)'), null, 'jungler: item-guld mod deres jungler giver intet');
ctx.__L = { ...ctx.__L, events: [...kills(4, 'Mig', 'Kayle'), ...kills(2, 'Mig', 'Zed')], enemies: [jgOpp, opp()] };
la = plain(run('leadAdvice(__L, __L.objectives)'));
assert(/^Your team is ahead \(kills 6-0/.test(la.text) && !/ahead of Kayle/.test(la.text), la.text);
// Bagud: ingen føringsråd
ctx.__L = { gameTime: 480, events: kills(3, 'Zed', 'Mig'), me: me({ itemGold: 1500, kills: 0, deaths: 3, level: 6 }), matchup: { player: opp({ itemGold: 4000, kills: 3, deaths: 0, level: 8 }) }, objectives: timers([], 480, S0) };
assert.strictEqual(run('leadAdvice(__L, __L.objectives)'), null);
// Død når dragen spawner
ctx.__L = { gameTime: 270, me: me({ isDead: true, respawn: 45 }), matchup: null, objectives: timers([], 270, S0) };
assert(plain(run('objectiveView(__L)')).lines.some((l) => /You'll be dead when Dragon spawns \(45 sec\)/.test(l)));
// Slået fra
run('app.cfg = { ...DEFAULT_CONFIG, objectiveCoach: false }');
assert.strictEqual(run('objectiveView(__L)'), null);
run('app.cfg = { ...DEFAULT_CONFIG }');

// 3) Stemmen: ÉN linje ca. 1 min før (ikke 1,5 min), én gang hvis du er død; ikke igen ved næste tjek
const said = [];
ctx.__say = (kind, text) => { said.push(text); return true; };
for (const t of [208, 212, 242, 244]) {
  ctx.__L = { gameTime: t, me: me(), objectives: timers([], t, S0) };
  run('announceObjectives(__L, __say)');
}
assert.deepStrictEqual(said, ['Dragon in 60 - push your wave, then go']);
for (const t of [270, 272]) {
  ctx.__L = { gameTime: t, me: me({ isDead: true, respawn: 40 }), objectives: timers([], t, S0) };
  run('announceObjectives(__L, __say)');
}
assert.deepStrictEqual(said.slice(1), ['The Dragon spawns before you respawn - ping off']);
// Jungler: "finish camps", og "recall and buy" kun med mindst 1.000 g
run('app.objSpoken = null');
said.length = 0;
ctx.__L = { gameTime: 242, gold: 400, me: me({ position: 'JUNGLE' }), objectives: timers([], 242, S0) };
run('announceObjectives(__L, __say)');
run('app.objSpoken = null');
ctx.__L = { gameTime: 242, gold: 1100, me: me({ position: 'JUNGLE' }), objectives: timers([], 242, S0) };
run('announceObjectives(__L, __say)');
assert.deepStrictEqual(said, ['Dragon in 60 - finish camps, then go', 'Dragon in 60 - recall and buy, then go']);
// Afvist af stemmens 8-sek.-grænse -> prøves igen
const said2 = [];
let allow = false;
ctx.__say2 = (kind, text) => { if (allow) said2.push(text); return allow; };
run('app.objSpoken = null');
ctx.__L = { gameTime: 1145, me: me(), objectives: timers([], 1145, S0) };
run('announceObjectives(__L, __say2)');
allow = true;
ctx.__L = { gameTime: 1147, me: me(), objectives: timers([], 1147, S0) };
run('announceObjectives(__L, __say2)');
assert.deepStrictEqual(said2, ['Baron in 60 - push your wave, then go']);

// 4) Wincon i kampgennemgangen: kills på jer + højeste status, læring og tal på tværs af kampe
ctx.__W = { ally: { wincon: { id: '222', name: 'Jinx' } }, enemy: { wincon: { id: '10', name: 'Kayle' } } };
run('app.wincons = __W');
const P = (key, name, team, k, d, gold, lvl = 9) => ({ key: `${name}#1`, name, champ: run(`dd.champions[${key}]`), team, kills: k, deaths: d, assists: 0, itemGold: gold, level: lvl });
const L = { gameTime: 900, me: P(7, 'Mig', 'ORDER', 1, 2, 3000), allies: [], enemies: [P(10, 'Kayle', 'CHAOS', 5, 0, 6000, 11), P(238, 'Zed', 'CHAOS', 1, 1, 3000)] };
L.allies = [L.me, P(222, 'Jinx', 'ORDER', 0, 3, 2000)];
ctx.__L = L;
ctx.__g = {};
run(`trackWincon(__g, __L, { EventName: 'ChampionKill', EventTime: 400, KillerName: 'Kayle#1', VictimName: 'Mig#1' });
  trackWincon(__g, __L, { EventName: 'ChampionKill', EventTime: 500, KillerName: 'Kayle#1', VictimName: 'Jinx#1' });
  trackWincon(__g, __L, { EventName: 'ChampionKill', EventTime: 510, KillerName: 'Zed#1', VictimName: 'Jinx#1' });
  trackWincon(__g, __L, { EventName: 'ChampionKill', EventTime: 600, KillerName: 'Kayle#1', VictimName: 'Mig#1' });
  trackWincon(__g, __L, null);`);
const g = plain(run('__g'));
assert.deepStrictEqual(g.wincon.enemy.kills.map((k) => k.victim), ['dig', 'Jinx', 'dig']);
assert.strictEqual(g.wincon.enemy.peak, 'fed');
assert.strictEqual(g.wincon.ally.peak, 'behind');
assert.strictEqual(run('winconLesson(__g.wincon)'), 'Their wincon Kayle: 5/0/0 at the end, peak FED - 3 kills on your team (you 2, Jinx 1)');
// Status de første 5 min: kun kills tæller (level 2 mod 1 er ikke "foran")
assert.strictEqual(plain(run(`winconStatus({ kills: 0, deaths: 0, assists: 0, itemGold: 500, level: 3 }, [{ kills: 0, deaths: 0, assists: 0, itemGold: 450, level: 1 }], 120)`)).state, 'even');
// På tværs af kampe (fra 6 kampe med data)
const games = (n, peak, result) => Array.from({ length: n }, () => ({ result, wincon: { enemy: { peak, kills: [{ victim: 'dig' }, { victim: 'Jinx' }] } } }));
ctx.__games = [...games(3, 'fed', 'Nederlag'), ...games(1, 'ahead', 'Sejr'), ...games(2, 'behind', 'Sejr')];
let st = plain(run('winconStats(__games)'));
assert.deepStrictEqual(st.lines, ['When their wincon got ahead or fed: 1 wins of 4 games.', 'When their wincon was kept down: 2 wins of 2 games.', "Of their wincon's 12 kills on your team, 6 were on you."]);
ctx.__games = games(5, 'fed', 'Sejr');
st = plain(run('winconStats(__games)'));
assert.deepStrictEqual(st.lines, []);
assert.strictEqual(st.games, 5);
console.log('objectives: alle tests bestået');
