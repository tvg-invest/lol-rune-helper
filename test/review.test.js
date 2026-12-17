'use strict';
// Enhedstest af kampgennemgangen (buildReview) mod klientens RIGTIGE format (test/fixtures/lcu-match.js).
// Kør: node test/review.test.js  (intet internet)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { createRequire } = require('module');
const { lcuGame, lcuTimeline, fill, SHAPE } = require('./fixtures/lcu-match');
const kill = (t, killerId, victimId, x, y, assistingParticipantIds = []) => ({ type: 'CHAMPION_KILL', timestamp: t, killerId, victimId, assistingParticipantIds, position: { x, y } });

const file = path.join(__dirname, '..', 'lol-helper.js');
const src = fs.readFileSync(file, 'utf8');
const cut = src.lastIndexOf('\nmain().catch(');
process.env.LOL_HELPER_HISTORY = path.join(require('os').tmpdir(), 'lol-review-test-none.json');
const ctx = vm.createContext({ require: createRequire(file), process, console, Buffer, URL, fetch, AbortSignal,
  setTimeout, clearTimeout, setInterval, clearInterval, __dirname: path.dirname(file), __filename: file });
vm.runInContext(src.slice(0, cut), ctx, { filename: file });
const H0 = vm.runInContext('({ buildReview, REVIEW_VERSION, laneAt, scReview })', ctx);
// Objekter fra vm-konteksten har andre prototyper - JSON gør dem sammenlignelige (og svarer til det der gemmes).
const H = { ...H0, buildReview: (...a) => JSON.parse(JSON.stringify(H0.buildReview(...a))), scReview: (g) => JSON.parse(JSON.stringify(H0.scReview(g))) };

// 1) Fixturen afviser felter der ikke findes i klientens rigtige format (fx Riot API v5's teamPosition/puuid på deltageren).
assert.throws(() => fill(SHAPE.game.participants[0], { teamPosition: 'MIDDLE' }, 'p'), /teamPosition findes ikke/);
assert.throws(() => fill(SHAPE.game.participants[0], { puuid: 'x' }, 'p'), /puuid findes ikke/);
assert.throws(() => fill(SHAPE.timeline.frames[1].events[0], { itemId: 1, beforeId: 2 }, 'e'), /beforeId findes ikke/, 'ITEM_UNDO-felter findes ikke i klientens timeline');

// 2) Formen har de felter parseren bygger på.
const pfShape = Object.values(SHAPE.timeline.frames[0].participantFrames)[0];
for (const k of ['totalGold', 'minionsKilled', 'jungleMinionsKilled', 'xp', 'position']) assert(k in pfShape, `participantFrames.${k}`);
assert.deepStrictEqual(Object.keys(SHAPE.timeline.frames[0].participantFrames), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'], 'participantFrames er et objekt med nøglerne 1-10');
for (const k of ['lane', 'role']) assert(k in SHAPE.game.participants[0].timeline, `participants[].timeline.${k}`);
assert('win' in SHAPE.game.participants[0].stats);

// 3) Bot-lanen: to fjender i bot - modstanderen er den med samme rolle (carry/support efter CS ved 10 min),
// selv om klienten kalder begge BOTTOM/DUO. Mid-spilleren står i LCU'en som TOP/SOLO.
const players = [
  [1, 222, 100, 'BOTTOM', 'DUO'], [2, 89, 100, 'BOTTOM', 'DUO'], [3, 103, 100, 'TOP', 'SOLO'], [4, 86, 100, 'TOP', 'SOLO'], [5, 254, 100, 'JUNGLE', 'NONE'],
  [6, 202, 200, 'BOTTOM', 'DUO'], [7, 16, 200, 'BOTTOM', 'DUO'], [8, 238, 200, 'MIDDLE', 'SOLO'], [9, 122, 200, 'TOP', 'SOLO'], [10, 104, 200, 'JUNGLE', 'NONE'],
].map(([id, champ, team, lane, role]) => ({ id, champ, team, lane, role, spells: [4, id === 5 || id === 10 ? 11 : 14], puuid: `p${id}`, win: id === 1 }));
const BOT = { x: 10000, y: 1300 }; const MID = { x: 7400, y: 7400 }; const TOP = { x: 1300, y: 10000 };
const posOf = (id) => ([1, 2, 6, 7].includes(id) ? BOT : [3, 8].includes(id) ? MID : [4, 9].includes(id) ? TOP : { x: 5000, y: 9500 });
const csOf = (id) => ({ 1: 8, 2: 1, 6: 7, 7: 1 }[id] ?? 6);
const game = lcuGame({ gameId: 9, players });
const tl = lcuTimeline({ minutes: 20, ids: players.map((p) => p.id),
  events: [{ type: 'CHAMPION_KILL', timestamp: 125000, killerId: 0, victimId: 1, assistingParticipantIds: [], position: { x: 12000, y: 1300 } },
    { type: 'BUILDING_KILL', timestamp: 600000, killerId: 1, teamId: 200, position: { x: 10500, y: 1000 }, buildingType: 'TOWER_BUILDING', laneType: 'BOT_LANE' }],
  frame: (m, id) => ({ totalGold: 500 + m * (id <= 5 ? 400 : 350), minionsKilled: m * csOf(id), position: posOf(id) }) });

const adc = H.buildReview(game, tl, { championId: 222, position: 'ADC', puuid: 'p1' });
assert.strictEqual(adc.v, H.REVIEW_VERSION);
assert.strictEqual(adc.opp, '202', 'ADC mod fjendens carry');
assert.strictEqual(adc.oppBy, 'position');
assert.strictEqual(adc.win, true);
assert.deepStrictEqual(adc.deaths, [{ t: 125, x: 12000, y: 1300, killer: null, by: 'other', n: 0, zone: 'Bot', own: true, lvl: 1, dead: 10, al: 1 }], 'tårn-død (killerId 0) på din halvdel - supporten stod tæt på');
// Skill Capped-tjekket: tårn-død, ingen ubrugt guld-data i den falske timeline (currentGold mangler).
{ const sc = H.scReview({ review: adc, position: 'ADC', csPerMin: 8 });
  assert.deepStrictEqual(sc.deaths.map((d) => d.type), ['tower']);
  assert.strictEqual(sc.focus.key, 'tower', JSON.stringify(sc));
  assert(sc.checks.some((c) => /Deaths in laning \(before 14:00\): 1/.test(c.text) && c.ok)); }
{ // Håndlavet gennemgang: gank i 2:30-3:30, undertal, item-ulempe, død igen lige efter respawn; 2 gratis recalls, kun én brugt.
  const r = { v: H.REVIEW_VERSION, lane: 'Mid', opp: '238', dur: 1500, stats: { cs: 200 }, objectives: [], roams: [],
    deaths: [{ t: 180, by: 'jungle', n: 1, al: 0, own: true, dead: 12 }, { t: 600, by: 'other', n: 3, al: 0, own: true, dead: 20 },
      { t: 900, by: 'lane', n: 1, al: 1, kg: -1500, own: true, dead: 25 }, { t: 950, by: 'lane', n: 1, al: 1, kg: 0, own: true, dead: 25 }],
    oppDeaths: [{ t: 300, dead: 14 }, { t: 700, dead: 20 }], unspent: [16, 17, 18] };
  const sc = H.scReview({ review: r, position: 'MIDDLE', csPerMin: 8, shops: [{ t: 310, gold: 1100 }] });
  assert.deepStrictEqual(sc.deaths.map((d) => d.type), ['gankwindow', 'outnumbered', 'items', 'tilt'], JSON.stringify(sc.deaths));
  assert(sc.checks.some((c) => /^Free recalls while (Zed|your opponent) was dead: 1 of 2 used$/.test(c.text) && !c.ok), JSON.stringify(sc.checks));
  assert(sc.checks.some((c) => /^Minutes with 1,500\+ g unspent: 3 \(16:00, 17:00, 18:00\)/.test(c.text) && !c.ok));
  assert(['gank', 'outnumbered', 'unspent'].includes(sc.focus.key), sc.focus.key);
  // Uden køb-ture (gamle kampe) springes recall-tjekket over.
  assert(!H.scReview({ review: r, position: 'MIDDLE' }).checks.some((c) => /Free recalls/.test(c.text))); }
{ // Jungle/Nidalee: langsom clear (16 CS ved 3:00), et gank hvor du døde bagefter, to dødsfald i level 10.
  vm.runInContext("dd.champions['76'] = { id: 'Nidalee', name: 'Nidalee' };", ctx);
  const r = { v: H.REVIEW_VERSION, lane: 'Jungle', dur: 1500, stats: {}, objectives: [], roams: [], csm: [0, 0, 8, 16],
    ganks: [{ t: 400, lane: 'Top', kill: true, died: true }, { t: 500, lane: 'Mid', kill: false, died: false }],
    deaths: [{ t: 1000, by: 'other', n: 1, al: 1, own: true, dead: 30, lvl: 10 }, { t: 1100, by: 'other', n: 1, al: 1, own: true, dead: 30, lvl: 10 }] };
  const sc = H.scReview({ review: r, championId: 76, position: 'JUNGLE' });
  assert(sc.checks.some((c) => /^CS at 3:00: 16 - first clear is slow/.test(c.text)), JSON.stringify(sc.checks));
  assert(sc.checks.some((c) => c.text.startsWith('Ganks before 10 min: 2, you died yourself afterwards in 1')));
  assert(sc.checks.some((c) => c.text === "Deaths at level 10 (Nidalee's weak spot): 2" && !c.ok));
  assert.strictEqual(sc.focus.key, 'nid10', JSON.stringify(sc.focus)); }
assert.deepStrictEqual(adc.at['10'], { cs: 80, oppCs: 70, gold: 500, xp: 0 });
assert.deepStrictEqual(adc.team.find((x) => x[0] === 20), [20, 5 * 20 * 50], 'holdets guldforskel');
assert.strictEqual(adc.path.length, 14);
assert.strictEqual(adc.jg, '104', 'fjendens jungler med Smite');

const sup = H.buildReview(game, tl, { championId: 89, position: 'SUPPORT', puuid: 'p2' });
assert.strictEqual(sup.opp, '16', 'support mod fjendens support');
const mid = H.buildReview(game, tl, { championId: 103, position: 'MID', puuid: 'p3' });
assert.strictEqual(mid.opp, '238', 'mid fundet ud fra positionerne, selv om klienten skriver TOP/SOLO');
const jg = H.buildReview(game, tl, { championId: 254, position: 'JUNGLE', puuid: 'p5' });
assert.strictEqual(jg.opp, '104');
assert.strictEqual(jg.path.length, 8, 'junglere: minut 1-8');
// v6: duellen mod fjendens jungler (level, CS og guld ved 6/10/15 min).
assert(jg.duel && jg.duel['10'] && typeof jg.duel['10'].lvl === 'number' && typeof jg.duel['10'].cs === 'number', JSON.stringify(jg.duel));
assert.strictEqual(mid.duel, null, 'kun junglere har duellen');
// v6: jungle-tjekkene i gennemgangen og "Ét fokus".
{ const r = { v: H.REVIEW_VERSION, lane: 'Jungle', jg: '104', dur: 1500, stats: { cs: 120 }, roams: [], csm: [0, 0, 8, 24],
    duel: { 10: { lvl: -1, cs: -20, gold: -600 } },
    ganks: [{ t: 400, lane: 'Top', kill: true, died: false, lg: -1500 }, { t: 500, lane: 'Bot', kill: true, died: false, lg: 300 }],
    objectives: [{ t: 300, k: 'DRAGON', mine: false, dead: false, near: false, free: true },
      { t: 480, k: 'HORDE', mine: false, dead: false, near: false, free: true }, { t: 500, k: 'HORDE', mine: false, dead: false, near: false, free: true },
      { t: 900, k: 'DRAGON', mine: false, dead: false, near: false, free: false }],
    deaths: [] };
  const sc = H.scReview({ review: r, championId: 104, position: 'JUNGLE' });
  const has = (re, ok) => assert(sc.checks.some((c) => re.test(c.text) && c.ok === ok), re + ' ' + JSON.stringify(sc.checks));
  has(/^CS per minute: 4\.8 \(typical .* jungler: /, false);
  has(/at 10 min: level -1, CS -20, gold -600$/, false);
  has(/^Ganks in lanes 1,000\+ g behind: 1 of 2 \(6:40 Top\)/, false);
  has(/^Epic monsters the enemy got for free before 20 min: 2 \(dragon 5:00, Void Grubs 8:00\)/, false);
  assert(!sc.checks.some((c) => /target 7-9/.test(c.text)), 'ingen lane-CS-mål for junglere');
  assert.strictEqual(sc.focus.key, 'freeObj', JSON.stringify(sc.focus)); }
// Jungle-planen fra champion select og tjekket bagefter.
{ const J = vm.runInContext('({ jgPlan, scReview })', ctx);
  const m = (id, name, position, counters = [], timing = 'even') => ({ id, name, icon: null, position, timing, counters });
  const c = (id, win) => ({ champion_id: Number(id), play: 1000, win: Math.round(win * 1000) });
  const W = { myId: '76',
    ally: { members: [m('76', 'Nidalee', 'JUNGLE', [c('64', 0.53)]), m('777', 'Yone', 'TOP', [c('875', 0.46)]), m('147', 'Seraphine', 'MID', [c('245', 0.50)]),
      m('81', 'Ezreal', 'ADC', [c('110', 0.53)]), m('267', 'Nami', 'SUPPORT', [c('99', 0.52)])] },
    enemy: { members: [m('64', 'Lee Sin', 'JUNGLE', [], 'early'), m('875', 'Sett', 'TOP'), m('245', 'Ekko', 'MID'), m('110', 'Varus', 'ADC'), m('99', 'Lux', 'SUPPORT')] } };
  const p = JSON.parse(JSON.stringify(J.jgPlan(W)));
  assert.deepStrictEqual([p.play, p.avoid], [['Bot'], ['Top']], JSON.stringify(p.lanes));
  assert(/^Play for bot \(Ezreal vs Varus 53%, Nami vs Lux 52%\)/.test(p.lines[0]), p.lines[0]);
  assert(p.lines.some((l) => /^Top usually loses the matchup \(Yone vs Sett 46%\)/.test(l)));
  assert(p.lines.some((l) => /^You usually beat Lee Sin \(53% in 1,000 games\)/.test(l)));
  assert(p.lines.some((l) => /^Lee Sin is strongest early/.test(l)));
  assert.strictEqual(J.jgPlan({ ...W, myId: '81' }), null, 'kun når du spiller jungle');
  // Få kampe i matchuppet: ingen dom.
  const few = JSON.parse(JSON.stringify(J.jgPlan({ ...W, ally: { members: W.ally.members.map((x) => ({ ...x, counters: x.counters.map((k) => ({ ...k, play: 20, win: 15 })) })) } })));
  assert.deepStrictEqual([few.play, few.avoid], [[], []]);
  const r = { v: H.REVIEW_VERSION, lane: 'Jungle', dur: 1500, stats: {}, roams: [], objectives: [], deaths: [],
    ganks: [{ t: 400, lane: 'Top', kill: true, died: false }, { t: 500, lane: 'Bot', kill: true, died: false }] };
  const sc = JSON.parse(JSON.stringify(J.scReview({ review: r, position: 'JUNGLE', jgPlan: { play: ['Bot'], avoid: ['Top'] } })));
  assert(sc.checks.some((x) => x.text === 'Jungle plan: play for bot, avoid top. Your ganks before 10 min: 1 top, 0 mid, 1 bot' && !x.ok), JSON.stringify(sc.checks)); }

// 4) Ingen positioner (fx en meget kort kamp): klientens lane/role som sidste udvej - kun ved ét entydigt bud.
const flat = lcuTimeline({ minutes: 3, ids: players.map((p) => p.id), frame: () => ({ totalGold: 500 }) });
const midNoPos = H.buildReview(game, flat, { championId: 103, position: 'MID', puuid: 'p3' });
assert.strictEqual(midNoPos.opp, null, 'ingen gæt: klienten siger TOP for en mid-spiller');
const topNoPos = H.buildReview(game, flat, { championId: 86, position: 'TOP', puuid: 'p4' });
assert.strictEqual(topNoPos.oppBy, 'client');

// 5) Live-registreret modstander vinder over positionerne.
const live = H.buildReview(game, tl, { championId: 103, position: 'MID', puuid: 'p3', oppChampionId: 122 });
assert.deepStrictEqual([live.opp, live.oppBy], ['122', 'live']);

// 6) v3 (klatre-tjek): dødstid efter wikiens formel, objectives med hold og "mens du var død", stats og CS pr. minut.
const K = vm.runInContext('({ respawnSeconds, gameLeaks, metricSplit, CLIMB_METRICS, streakStats, tiltGuard, tiltThreshold, climbView, climbFocus, history, app, deathPhases, leadLine, COACH_ADVICE, coachSplit, coachFor, coachGame, epicTakes })', ctx);
assert.strictEqual(K.respawnSeconds(1, 60), 10);
assert.strictEqual(K.respawnSeconds(18, 14 * 60), 52.5, 'ingen TIF før 15 min');
assert(Math.abs(K.respawnSeconds(10, 20 * 60) - 32.5 * (1 + 10 * 0.425 / 100)) < 1e-9, 'TIF 15-30 min: ceil(2 x (min - 15)) x 0,425 %');
assert(Math.abs(K.respawnSeconds(18, 60 * 60) - 52.5 * 1.5) < 1e-9, 'loft på 50 %');
{
  const ps = players.map((p) => ({ ...p }));
  const g3 = lcuGame({ gameId: 10, duration: 1500, players: ps });
  g3.participants[2].stats = { ...g3.participants[2].stats, visionScore: 20, wardsPlaced: 9, wardsKilled: 2, visionWardsBoughtInGame: 1, kills: 3, deaths: 2, assists: 4, totalMinionsKilled: 150, neutralMinionsKilled: 10 };
  g3.participants[0].stats = { ...g3.participants[0].stats, kills: 5 };
  const tl3 = lcuTimeline({ minutes: 25, ids: ps.map((p) => p.id),
    events: [
      kill(600000, 8, 3, 7400, 7400, [10]), // mid (id 3) dør ved 10:00 mod 2 fjender
      { type: 'ELITE_MONSTER_KILL', timestamp: 610000, killerId: 10, monsterType: 'DRAGON', monsterSubType: 'FIRE_DRAGON', position: { x: 9800, y: 4400 } }, // fjenden tager drage mens du er død
      { type: 'ELITE_MONSTER_KILL', timestamp: 900000, killerId: 5, monsterType: 'HORDE', position: { x: 4800, y: 10200 } }, // dit hold
      { type: 'BUILDING_KILL', timestamp: 1200000, killerId: 0, teamId: 100, buildingType: 'TOWER_BUILDING', towerType: 'OUTER_TURRET', laneType: 'MID_LANE', position: { x: 5800, y: 6400 } }, // fjenden tager dit tårn (minions)
    ].map((e) => ({ assistingParticipantIds: [], ...e })),
    frame: (m, id) => ({ totalGold: 500 + m * 400, minionsKilled: m * 6, level: Math.min(18, 1 + Math.floor(m / 2)), position: posOf(id) }) });
  const r3 = H.buildReview(g3, tl3, { championId: 103, position: 'MID', puuid: 'p3' });
  assert.strictEqual(r3.v, H.REVIEW_VERSION);
  assert.strictEqual(r3.dur, 1500);
  assert.deepStrictEqual(r3.deaths.map((d) => [d.t, d.n, d.lvl, d.dead]), [[600, 2, 6, 16]], 'level 6 ved 10:00 -> 16 sek. dødstid');
  // v4: store monstre har near (du, i live, inden for 3.000 enheder i minut-billedet før/efter) og al/en (hvor mange fra hvert hold stod tæt på).
  // Bot-lanen (10.000, 1.300) er 3.106 enheder fra dragen (9.800, 4.400) - for langt væk. Begge junglere står ved voidgrubs.
  assert.deepStrictEqual(r3.objectives, [{ t: 610, k: 'DRAGON', mine: false, dead: true, near: false, al: 0, en: 0 }, { t: 900, k: 'HORDE', mine: true, dead: false, near: false, al: 1, en: 1 }, { t: 1200, k: 'TOWER', mine: false, dead: false }]);
  assert.deepStrictEqual([r3.stats.vision, r3.stats.controlWards, r3.stats.cs, r3.stats.teamKills], [20, 1, 160, 8]);
  assert.strictEqual(r3.csm.length, 26);
  assert.strictEqual(r3.csm[14], 84);
}

// 7) Klatre-tjekket på en syntetisk historik: median som skillelinje, sejre på hver side, op til 3 huller,
// referencetal fra kilden, tilt fra klientens kamphistorik.
K.app.cfg = { ...K.app.cfg, climbCheck: true, matchReview: true };
const mkGame = (i, o) => ({
  date: new Date(Date.parse('2026-11-01T20:00:00Z') - i * 3600e3).toISOString(), championId: 7, champion: 'LeBlanc', gameMode: 'CLASSIC', position: 'MID',
  result: o.win ? 'Sejr' : 'Nederlag', duration: 1800, kills: 5, deaths: o.deaths ?? 5, assists: 5, csPerMin: 6, buys: [],
  review: { v: 3, dur: 1800, deaths: Array.from({ length: o.multi }, (_, k) => ({ t: 900 + k * 60, n: 2 })).concat(o.early ? [{ t: 300, n: 1 }] : []),
    stats: { vision: o.vision * 30, controlWards: o.cw }, csm: Array.from({ length: 31 }, (_, m) => m * 6 + (m > 14 ? (m - 14) * (o.cs - 6) : 0)),
    objectives: Array.from({ length: o.obj }, () => ({ t: 1000, k: 'TOWER', mine: false, dead: true })),
    at: { 10: { gold: o.lead } }, team: [[10, 0], [20, o.team20]] },
});
// 12 kampe: sejrene har få dødsfald mod 2+ og ingen objectives tabt mens død; nederlagene det modsatte.
const gamesK = [];
for (let i = 0; i < 12; i++) {
  const win = i % 2 === 0;
  gamesK.push(mkGame(i, { win, multi: win ? 1 : 4, early: !win, vision: win ? 0.7 : 0.5, cw: win ? 2 : 0, cs: win ? 7 : 5, obj: win ? 0 : 3, lead: 500, team20: win ? 2000 : -2000 }));
}
K.history.games.splice(0, K.history.games.length, ...gamesK);
const multi = K.metricSplit(K.CLIMB_METRICS.find((m) => m.key === 'multi'), gamesK);
assert.deepStrictEqual([multi.med, multi.bad, multi.badWins, multi.good, multi.goodWins], [2.5, 6, 0, 6, 6], 'median 2,5 - over: 0 af 6, ellers 6 af 6');
const leaks = JSON.parse(JSON.stringify(K.gameLeaks(gamesK[1])));
assert.strictEqual(leaks.leaks.length, 3, 'højst 3 huller');
assert(leaks.leaks.every((l) => l.tip && /^Next game/.test(l.tip.text) && /^https:\/\//.test(l.tip.url)), 'hvert hul har et forsøg + kilde');
assert.deepStrictEqual(leaks.leaks.map((l) => l.key), ['early', 'multi', 'objDead'], 'lige dyre huller i fast rækkefølge');
assert.strictEqual(leaks.leaks[1].text, 'Deaths vs 2+ enemies: 4 - your median is 1.');
assert.strictEqual(leaks.leaks[1].wins, 'In your MID games: more than the median 0 of 5 won - otherwise 6 of 6.', 'kampen selv tæller ikke med i sammenligningen');
const thrownGame = { ...gamesK[0], review: { ...gamesK[0].review, team: [[10, 0], [20, -2000]] } };
const th = JSON.parse(JSON.stringify(K.gameLeaks(thrownGame))).leaks;
assert.deepStrictEqual(th.map((l) => l.key), ['thrown']);
assert.strictEqual(th[0].text, 'Ahead in lane at 10 min (+500 g), but your team was 2,000 g behind at 20 min.');
assert(leaks.refs.some((r) => /^5 deaths - MID average in wins \/ losses: Gold 5\.0 \/ 7\.8$/.test(r)), JSON.stringify(leaks.refs));
assert.strictEqual(JSON.parse(JSON.stringify(K.gameLeaks(gamesK[0]))).leaks.length, 0, 'en god kamp har ingen huller');
assert.strictEqual(K.leadLine(gamesK), 'Ahead in lane at 10 min in 12 of 12 games - won 6 of those 12. In 6 of them your team was behind at 20 min (0 won). Team behind at 20 min in total: 0 of 6 won.');
const ph = JSON.parse(JSON.stringify(K.deathPhases(gamesK)));
assert.deepStrictEqual(ph.rows.map((r) => r.deaths), [6, 30, 0], 'dødsfald pr. fase (0-14, 14-25, 25+)');
// Tilt: 12 kampe i én session (10 min pause): V T T T V T T V ... -> efter 2 tab i træk
const t0 = Date.now() - 12 * 40 * 60e3;
const seq = [1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0];
K.history.recent = seq.map((w, i) => ({ id: i, start: t0 + i * 40 * 60e3, dur: 1800, win: Boolean(w) }));
const st = JSON.parse(JSON.stringify(K.streakStats()));
assert.deepStrictEqual(st.after.map((r) => [r.games, r.wins]), [[5, 2], [3, 0], [3, 1], [1, 1]], JSON.stringify(st.after));
assert.strictEqual(st.current, 3, '3 tab i træk lige nu');
const guard = K.tiltGuard(st);
assert(/^3 losses in a row\./.test(guard.text) && /iTero/.test(guard.text) && guard.url, `tilt-vagten bruger kilden når dine egne tal er for få: ${JSON.stringify(guard)}`);
assert(!/block|\bstop\b|must not|not allowed/i.test(guard.text), 'ingen blokering');
const view = JSON.parse(JSON.stringify(K.climbView()));
assert.strictEqual(view.costs.length, 3);
assert(view.trends.length === 0, 'udvikling kræver 15 kampe');
const focus = JSON.parse(JSON.stringify(K.climbFocus('MID')));
assert(focus.focus && focus.guard, JSON.stringify(focus));

// 8) Coachen: hvert råd målt i en syntetisk v4-historik, hvor sejre og nederlag adskiller sig på netop det råd.
{
  K.app.cfg = { ...K.app.cfg, coach: true };
  // JUNGLE-kampene adskiller sig kun på ganks (alt andet som en sejr), MID-kampene på alt andet.
  const mk = (i, role, result) => {
    const win = role === "JUNGLE" ? true : result; const gankWin = result;
    const o = (t, k, mine, near) => ({ t, k, mine, dead: false, near, al: near ? 3 : 1, en: 2 });
    return {
      date: new Date(Date.parse('2026-11-01T20:00:00Z') - i * 3600e3).toISOString(), championId: role === 'MID' ? 7 : 64, champion: role === 'MID' ? 'LeBlanc' : 'Lee Sin',
      gameMode: 'CLASSIC', position: role, result: result ? 'Sejr' : 'Nederlag', duration: 1800, buys: [],
      review: { v: 4, dur: 1800, at: { 10: { gold: 300 } },
        deaths: win ? [] : [{ t: 290, dead: 30, n: 2, zone: 'Mid' }, { t: 1500, dead: 40, n: 1, zone: 'Top', alone: true, x: 1300, y: 10000 }],
        // Voidgrubs: 3 events inden for 60 sek. = ét objective.
        objectives: [o(300, 'DRAGON', win, win), o(480, 'HORDE', win, win), o(490, 'HORDE', win, win), o(500, 'HORDE', win, win),
          ...(win ? [{ t: 700, k: 'TOWER', mine: true, dead: false }] : []),
          // v6 (kun jungle): et monster fjenden fik gratis i nederlagene.
          ...(role === 'JUNGLE' ? [{ t: 1000, k: 'ATAKHAN', mine: false, dead: false, near: false, al: 1, en: 2, free: !gankWin }] : [])],
        ...(role === 'JUNGLE' ? { v: 6, duel: { 10: { lvl: 0, cs: gankWin ? 10 : -10, gold: 0 } } } : {}),
        roams: win ? [{ t: 400, lane: 'Bot', kill: true }] : [],
        ganks: gankWin ? [{ t: 200, lane: 'Top', kill: true, died: false, lg: 0 }] : [{ t: 200, lane: 'Mid', kill: false, died: true, lg: -1500 }] },
      ...(role === 'JUNGLE' ? { jgPlan: { play: ['Top'], avoid: ['Mid'] } } : {}) };
  };
  const coachGames = [];
  for (let i = 0; i < 12; i++) coachGames.push(mk(i, 'MID', i % 2 === 0));
  for (let i = 0; i < 12; i++) coachGames.push(mk(12 + i, 'JUNGLE', i % 2 === 0));
  K.history.games.splice(0, K.history.games.length, ...coachGames);
  assert.strictEqual(K.epicTakes(coachGames[0].review, ['HORDE']).length, 1, 'voidgrubs lige efter hinanden tæller som ét');
  const mids = coachGames.filter((g) => g.position === 'MID');
  const jgs = coachGames.filter((g) => g.position === 'JUNGLE');
  for (const a of K.COACH_ADVICE) {
    const s = K.coachSplit(a, a.roles.includes('MID') ? mids : jgs);
    assert(s && s.agrees && s.cost === 1, `rådet ${a.key} udløses: ${JSON.stringify(s && { agg: s.agg, cost: s.cost, agrees: s.agrees })}`);
  }
  const midC = JSON.parse(JSON.stringify(K.coachFor('MID', 7)));
  assert.strictEqual(midC.advice.length, 5, 'højst 5 råd');
  assert.strictEqual(midC.scope, 'your LeBlanc MID games');
  assert.deepStrictEqual(midC.advice.map((a) => a.key), ['dragon', 'topside', 'objDeath', 'sideAlone', 'outnumbered'], 'lige stærke råd i fast rækkefølge');
  assert.strictEqual(midC.advice[0].evidence, 'You were at 0 of 6 Dragons in your losses vs 6 of 6 in your wins.');
  assert.strictEqual(midC.advice[0].extra, 'With you at Dragon your team took it in 6 of 6 - without you in 0 of 6 (and without you your team had fewer than the enemy at Dragon in 6 of those 6).');
  assert.strictEqual(midC.advice[0].split, 'Games below your median (50%): 0 of 6 won - otherwise 6 of 6.');
  assert(midC.advice.every((a) => a.next && /^https:\/\//.test(a.url) && a.source), 'næste kamp + kilde');
  const jgC = JSON.parse(JSON.stringify(K.coachFor('JUNGLE', 64)));
  assert(jgC.advice.some((a) => a.key === 'gank') && !jgC.advice.some((a) => a.key === 'roam'), 'ganks for junglere, roams kun for lanere');
  const gank = jgC.advice.find((a) => a.key === 'gank');
  assert.strictEqual(gank.extra, 'Your kills/assists in lanes before 10 min: 6 top, 6 mid, 0 bot - in 6 of those 12 you died yourself within 30 sec.');
  const conv = K.coachSplit(K.COACH_ADVICE.find((a) => a.key === 'convert'), mids);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(conv.agg)), { lossSum: 0, winSum: 6 }, 'kun objectives mellem 10 og 20 min tæller (tårnet ved 11:40, ikke dragen ved 5:00)');
  // Efter kampen: et nederlag har 3 råd med kampens egne tal; en sejr ingen.
  const lossGame = JSON.parse(JSON.stringify(K.coachGame(mids[1])));
  assert.strictEqual(lossGame.advice.length, 3);
  assert.strictEqual(lossGame.advice[0].game, 'This game you were at 0 of 1 Dragons.');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(K.coachGame(mids[0]))).advice, []);
  // For få kampe i rollen: "spil N kampe mere".
  K.history.games.splice(0, K.history.games.length, ...mids.slice(0, 4));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(K.coachFor('MID', 7))), { role: 'MID', scope: 'your MID games', games: 4, need: 6, advice: [] });
}

// 10) game.cfg (replay-spring): kun linjen EnableReplayApi under [General] ændres - alt andet bevares.
{
  const C = vm.runInContext('({ cfgReplayValue, cfgSetReplay, wilsonLow, clipAt, majorMinor })', ctx);
  const crlf = '[General]\r\nEnableReplayApi=0\r\nWindowMode=2\r\n[HUD]\r\nEnableReplayApi=7\r\n';
  assert.deepStrictEqual({ ...C.cfgReplayValue(crlf) }, { found: true, value: '0' }, 'kun [General] tæller');
  assert.strictEqual(C.cfgSetReplay(crlf, '1'), crlf.replace('EnableReplayApi=0', 'EnableReplayApi=1'), 'CRLF og [HUD] uændret');
  assert.strictEqual(C.cfgSetReplay(C.cfgSetReplay(crlf, '1'), '0'), crlf, 'tilbage til det oprindelige');
  // Linjen findes ikke: indsættes lige efter [General] - og fjernes igen når den gamle "værdi" var ingen linje.
  const noKey = '[General]\nWindowMode=2\n[HUD]\nX=1\n';
  assert.strictEqual(C.cfgSetReplay(noKey, '1'), '[General]\nEnableReplayApi=1\nWindowMode=2\n[HUD]\nX=1\n');
  assert.strictEqual(C.cfgSetReplay(C.cfgSetReplay(noKey, '1'), null), noKey);
  assert.deepStrictEqual({ ...C.cfgReplayValue(noKey) }, { found: false, value: null });
  // Ingen [General]-sektion, og BOM i starten.
  assert.strictEqual(C.cfgSetReplay('[HUD]\r\nX=1\r\n', '1'), '[General]\r\nEnableReplayApi=1\r\n[HUD]\r\nX=1\r\n');
  const bom = '\uFEFF[General]\nEnableReplayApi=0\n';
  assert.strictEqual(C.cfgSetReplay(bom, '1'), '\uFEFF[General]\nEnableReplayApi=1\n', 'BOM bevares');
  assert.strictEqual(C.cfgReplayValue(bom).value, '0');
  // Wilson (rangering af champion-puljen): 9 af 15 over 1 af 1, og 0 af n = 0.
  assert(C.wilsonLow(9, 15) > C.wilsonLow(1, 1));
  assert.strictEqual(C.wilsonLow(0, 4), 0);
  assert.strictEqual(C.majorMinor('16.22.834.8910'), '16.22');
  // Klip -> dødsfald: inden for 5 sek. (live-tid mod timelinens tid), nærmeste vinder.
  const g = { deathLog: [{ t: 305.4, clip: 'C:/v/a.mp4' }, { t: 318, clip: 'C:/v/b.mp4' }, { t: 900, clip: null }] };
  assert.strictEqual(C.clipAt(g, 305).name, 'a.mp4');
  assert.strictEqual(C.clipAt(g, 316).name, 'b.mp4');
  assert.strictEqual(C.clipAt(g, 311), null, 'over 5 sek. fra begge');
  assert.strictEqual(C.clipAt(g, 900), null, 'dødsfald uden klip');
}

console.log('Kampgennemgang (rigtigt format): alle tests bestået');
