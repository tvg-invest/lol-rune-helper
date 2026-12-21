'use strict';
// Enhedstest af live-coachen, optagelse af hele kampen (OBS) og AI-coachen (falsk Claude-klient - intet net, ingen udgifter).
// Kør: node test/coach-rec-ai.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { createRequire } = require('module');

const file = path.join(__dirname, '..', 'lol-helper.js');
const src = fs.readFileSync(file, 'utf8');
const cut = src.lastIndexOf('\nmain().catch(');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lrh-coach-'));
process.env.LOL_HELPER_HISTORY = path.join(tmp, 'history.json');
process.env.LOL_HELPER_CONFIG = path.join(tmp, 'config.json');
delete process.env.ANTHROPIC_API_KEY;
const ctx = vm.createContext({ require: createRequire(file), process, console, Buffer, URL, fetch, AbortSignal,
  setTimeout, clearTimeout, setInterval, clearInterval, __dirname: path.dirname(file), __filename: file });
vm.runInContext(src.slice(0, cut), ctx, { filename: file });
const run = (code) => vm.runInContext(code, ctx);
const plain = (x) => JSON.parse(JSON.stringify(x));
run(`app.cfg = { ...DEFAULT_CONFIG }; dd.items = {};
  dd.champions = { 7: { key: '7', id: 'Leblanc', name: 'LeBlanc', tags: ['Assassin'] }, 238: { key: '238', id: 'Zed', name: 'Zed', tags: ['Assassin'] },
    64: { key: '64', id: 'LeeSin', name: 'Lee Sin', tags: ['Fighter'] } };
  broadcast = () => {};`);

(async () => {
  // ---------- 1) Live-coachens regler ----------
  const S0 = { ORDER: { dragons: 0 }, CHAOS: { dragons: 0 } };
  const timers = (events, t) => run('objectiveTimers')(events, t, S0);
  const p = (team, n, o = {}) => ({ key: `${team}${n}#1`, name: `${team}${n}`, champ: { key: String(100 + n), name: `${team}-champ${n}` }, team,
    position: '', level: 9, kills: 1, deaths: 1, assists: 1, itemGold: 3000, itemIds: [], isDead: false, respawn: 0, ...o });
  const L = (o = {}) => {
    const r = L0(o);
    if (o.events) r.events = o.events;
    return r;
  };
  const L0 = (o = {}) => {
    const me = p('ORDER', 1, { name: 'Mig', key: 'Mig#1', champ: { key: '7', name: 'LeBlanc' }, position: 'MIDDLE', ...(o.me || {}) });
    const opp = p('CHAOS', 1, { champ: { key: '238', name: 'Zed' }, position: 'MIDDLE', ...(o.opp || {}) });
    const allies = [me, ...[2, 3, 4, 5].map((n) => p('ORDER', n, (o.allies || {})[n] || {}))];
    const enemies = [opp, ...[2, 3, 4, 5].map((n) => p('CHAOS', n, (o.enemies || {})[n] || {}))];
    const gameTime = o.gameTime ?? 1300;
    return { me, allies, enemies, gold: 500, hp: o.hp ?? 0.9, gameTime, objectives: o.objectives ?? timers(o.events || [], gameTime),
      matchup: { player: opp }, enemy: { fed: o.fed || [] }, advice: [] };
  };
  const calls = (l) => plain(run('liveCoachCalls')(l));
  const dead = { isDead: true, respawn: 30 };

  // Baron oppe (20:00+) og 3 fjender døde: tag Baron nu - vigtigst.
  let c = calls(L({ gameTime: 1300, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.strictEqual(c[0].text, '3 enemies are dead - take Baron now', JSON.stringify(c));
  // Ace: alle 5 døde.
  c = calls(L({ gameTime: 1300, opp: dead, enemies: { 2: dead, 3: dead, 4: dead, 5: dead } }));
  assert(/^Ace - take Baron/.test(c[0].text), c[0].text);
  // To fjender døde, intet objective oppe (10:00, drage 5:00 taget 6:00 -> ny 11:00; alle 3 grubs taget): pres et tårn.
  const grubs3 = [1, 2, 3].map((i) => ({ EventName: 'HordeKill', EventTime: 500 + i, KillerName: 'ORDER2' }));
  c = calls(L({ gameTime: 600, events: [{ EventName: 'DragonKill', EventTime: 360 }, ...grubs3], enemies: { 2: dead, 3: dead } }));
  assert(c.some((x) => x.text === '2 enemies are dead - push a tower now'), JSON.stringify(c));
  // Kun 5 sek. til respawn tæller ikke som død.
  c = calls(L({ gameTime: 600, events: [{ EventName: 'DragonKill', EventTime: 360 }], enemies: { 2: { isDead: true, respawn: 5 }, 3: dead } }));
  assert(!c.some((x) => x.key === 'numbers'), JSON.stringify(c));
  // Jeres hold mangler 2: træk dig tilbage.
  c = calls(L({ gameTime: 1300, allies: { 2: dead, 3: dead } }));
  assert.strictEqual(c[0].text, 'You are 2 down - back off and take no fights');
  // Lavt liv slår alt.
  c = calls(L({ gameTime: 1300, hp: 0.2, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.strictEqual(c[0].text, 'Low HP - back off now');
  // Død selv: intet "gå tilbage" eller "træk dig tilbage".
  c = calls(L({ gameTime: 1300, hp: 0, me: dead, allies: { 2: dead, 3: dead } }));
  assert(!c.some((x) => ['lowhp', 'down'].includes(x.key)), JSON.stringify(c));
  // Lane-modstanderen er død i laning: skub bølgen.
  c = calls(L({ gameTime: 400, events: [], opp: { isDead: true, respawn: 20 } }));
  assert(c.some((x) => x.text === 'Zed is dead - push the wave and hit the tower'), JSON.stringify(c));
  // Ikke efter laning (14 min).
  c = calls(L({ gameTime: 900, opp: { isDead: true, respawn: 20 } }));
  assert(!c.some((x) => x.key === 'oppdead'));
  // Drage om ~50 sek.: én objective-linje (kun vinduet - stemmen kommer fra announceObjectives). Foran/bagud KUN fra
  // kill-feedet/tårne/drager - holdets item-guld (modstandernes er gammelt i fog) ændrer intet.
  const kl = (n, killer, victim, t0 = 100) => Array.from({ length: n }, (_, i) => ({ EventID: 900 + i, EventName: 'ChampionKill', EventTime: t0 + i, KillerName: killer, VictimName: victim, Assisters: [] }));
  c = calls(L({ gameTime: 250, events: [], allies: { 2: { itemGold: 9000 } } }));
  let objCall = c.find((x) => x.key === 'obj');
  assert(objCall && objCall.text === 'Dragon in 60 - push your wave, then go' && objCall.quiet, JSON.stringify(c));
  c = calls(L({ gameTime: 250, events: kl(6, 'ORDER2', 'CHAOS3') }));
  objCall = c.find((x) => x.key === 'obj');
  assert(/^Dragon in 1 minute - your team is ahead \(kills 6-0/.test(objCall.text), JSON.stringify(objCall));
  c = calls(L({ gameTime: 250, events: kl(6, 'CHAOS2', 'ORDER3') }));
  assert(c.some((x) => /your team is behind/.test(x.text)), JSON.stringify(c));
  // Bagud i lanen (kill-feedet): farm under tårnet - kun i vinduet.
  c = calls(L({ gameTime: 500, events: [{ EventName: 'DragonKill', EventTime: 360 }, ...kl(3, 'CHAOS1', 'Mig')], me: { level: 6, itemGold: 1500 }, opp: { level: 8, itemGold: 3500 } }));
  assert(c.some((x) => x.key === 'behind' && x.quiet && /^You're behind Zed \(kills 0\/3 vs 3\/0\)/.test(x.text)), JSON.stringify(c));
  c = calls(L({ gameTime: 500, events: [{ EventName: 'DragonKill', EventTime: 360 }], me: { level: 6, itemGold: 1500 }, opp: { level: 8, itemGold: 3500 } }));
  assert(!c.some((x) => x.key === 'behind'), 'item-guld/level alene = ingen "bagud"');
  // Fed modstander.
  c = calls(L({ gameTime: 1300, objectives: [], fed: [p('CHAOS', 3, { champ: { key: '64', name: 'Lee Sin' } })] }));
  assert(c.some((x) => x.text === 'Lee Sin is fed - only fight Lee Sin together with your team'));
  // Før 1:30: intet.
  assert.deepStrictEqual(calls(L({ gameTime: 60, enemies: { 2: dead, 3: dead } })), []);

  // runLiveCoach: slået fra = intet; slået til = siger det vigtigste én gang, ikke igen inden for COACH_REPEAT.
  const said = [];
  run('speak = (kind, text) => { __said.push(text); return true; }');
  ctx.__said = said;
  run('app.cfg.liveCoach = false; app.cfg.voice = true;');
  run('runLiveCoach')(L({ gameTime: 1300, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.strictEqual(said.length, 0);
  assert.strictEqual(run('app.coach'), null);
  run('app.cfg.liveCoach = true;');
  run('runLiveCoach')(L({ gameTime: 1300, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.deepStrictEqual(said, ['3 enemies are dead - take Baron now']);
  run('runLiveCoach')(L({ gameTime: 1302, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.strictEqual(said.length, 1, 'samme råd siges ikke igen med det samme');
  // Lavt liv efter burst (90 % -> 10 % på 2 sek.) siges højt.
  run('runLiveCoach')(L({ gameTime: 1304, hp: 0.1, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.deepStrictEqual(said.slice(1), ['Low HP - back off now'], 'et nyt råd siges');
  // Lavt liv uden burst (langsomt faldende under en clear): kun vinduet.
  run('app.coach = null;');
  for (const [t, hp] of [[1400, 0.5], [1405, 0.35], [1410, 0.2]]) run('runLiveCoach')(L({ gameTime: t, hp, objectives: [] }));
  assert.strictEqual(said.length, 2, `ingen "Low HP" uden burst: ${said.join(' | ')}`);
  assert(run('app.coach.calls').some((x) => x.key === 'lowhp' && x.quiet), 'men den står i vinduet');
  // Champion-råd gentages pr. råd, ikke pr. slags: nid11 må siges efter nidlich.
  run(`dd.items['3100'] = { name: 'Lich Bane', gold: 2900, tags: [], into: [], from: ['x'] }; dd.items['3020'] = { name: "Sorcerer's Shoes", gold: 1100, tags: ['Boots'], into: [], from: ['1001'] };`);
  run('app.coach = null;');
  const nidMe = { champ: { key: '76', id: 'Nidalee', name: 'Nidalee' }, position: 'JUNGLE', hasSmite: true };
  run('runLiveCoach')(L({ gameTime: 1000, objectives: [], me: { ...nidMe, level: 9, itemIds: ['3100', '3020'] } }));
  run('app.coach.said.set("lowhp", 0);');
  run('runLiveCoach')(L({ gameTime: 1040, objectives: [], me: { ...nidMe, level: 11, itemIds: [] } }));
  assert.deepStrictEqual(said.slice(2), ['Lich Bane spike - play aggressive now', 'Level 11 - cougar spike, look for fights'], said.join(' | '));
  said.length = 2;
  // Stemmen slået fra: rådene vises stadig i vinduet, men siges ikke.
  run('app.cfg.voice = false; app.coach.lastSay = 0; app.coach.said.clear();');
  run('runLiveCoach')(L({ gameTime: 1306, allies: { 2: dead, 3: dead } }));
  assert.strictEqual(said.length, 2);
  assert(run('app.coach.calls').length >= 1);
  run('app.cfg.voice = true;');

  // ---------- 2) Optagelse af hele kampen ----------
  const obsCalls = [];
  let recording = false;
  ctx.__obs = async (type) => {
    obsCalls.push(type);
    if (type === 'GetRecordStatus') return { outputActive: recording };
    if (type === 'StartRecord') { recording = true; return {}; }
    if (type === 'StopRecord') { recording = false; return { outputPath: path.join(tmp, '2026-12-12 20-01-02.mp4') }; }
    return {};
  };
  run('obsRequest = (t, d) => __obs(t, d); obs.ready = true; app.cfg.recordGames = true;');
  run(`app.live = { gameTime: 95.5 }; app.liveAt = Date.now(); app.game = { championKey: '7' };`);
  assert.strictEqual(await run('obsStartRecording()'), true);
  const g = plain(run('app.game'));
  assert(Math.abs(g.rec.t0 - 95.5) < 1, `t0 = kamptid ved start (${g.rec.t0})`);
  assert.strictEqual(plain(run('history.pendingRecording')).champ, '7', 'husket til en genstart midt i kampen');
  assert.strictEqual(await run('obsStartRecording()'), true, 'to gange = samme optagelse');
  assert.strictEqual(obsCalls.filter((x) => x === 'StartRecord').length, 1);
  // OBS optog allerede (brugerens egen optagelse): rør den ikke, og stop den ikke.
  run(`app.game = { championKey: '7' };`);
  const r2 = await run('obsStartRecording()');
  assert(/does not start or stop your own recording/.test(r2), r2);
  assert.strictEqual(run('obsRecordingNow()'), false);
  // Stop: filen kommer fra OBS' svar.
  const out = await run('obsStopRecording()');
  assert.strictEqual(out, path.join(tmp, '2026-12-12 20-01-02.mp4'));
  assert.strictEqual(run('history.pendingRecording'), null);
  // Genstart midt i kampen: trackGame genbruger den huskede optagelse (samme champion, under 2 timer).
  run(`history.pendingRecording = { startedAt: Date.now() - 60000, t0: 30, champ: '7' }; app.game = null;`);
  ctx.__L = { gameTime: 400, me: { key: 'Mig#1', name: 'Mig', champ: { key: '7' }, team: 'ORDER', itemIds: [] }, enemies: [], allies: [], advice: [] };
  run('app.cfg.matchReview = false; trackGame({ events: { Events: [] }, gameData: {} }, __L);');
  assert.strictEqual(plain(run('app.game.rec')).t0, 30);
  // Kun filer fra history.json må afspilles.
  const recFile = path.join(tmp, 'Optagelse.mp4');
  fs.writeFileSync(recFile, 'x');
  assert.strictEqual(run('allowedClip')(recFile), null);
  run(`history.games.unshift({ date: new Date().toISOString(), champion: 'LeBlanc', championId: 7, gameMode: 'CLASSIC', recording: { file: ${JSON.stringify(recFile)}, t0: 12, startedAt: 1 } });`);
  assert.strictEqual(run('allowedClip')(recFile), path.resolve(recFile));
  assert.strictEqual(run('allowedClip')(path.join(tmp, 'andet.mp4')), null);
  run('app.cfg.matchReview = true;');
  const rv = plain(run('reviewView()'))[0];
  assert.deepStrictEqual(rv.recording, { file: recFile, name: 'Optagelse.mp4', t0: 12, exists: true });

  // ---------- 3) AI-coach ----------
  const gameKey = 'id:987';
  run(`history.games.unshift({ date: '2026-12-12T19:00:00.000Z', gameId: 987, champion: 'LeBlanc', championId: 7, position: 'MID', gameMode: 'CLASSIC',
    result: 'Nederlag', duration: 1800, kills: 2, deaths: 7, assists: 3, csPerMin: 6.1, items: [], buys: [], lessons: ['7 dødsfald - dit snit er 4'],
    account: 'HemmeligSpiller#EUW',
    review: { v: REVIEW_VERSION, dur: 1800, side: 'BLUE', opp: '238', jg: '64', stats: { kills: 2, deaths: 7, assists: 3, teamKills: 20, vision: 14 },
      at: { 10: { cs: 70, oppCs: 80, gold: -400, xp: -200 } }, gold: [[10, -400]], team: [[10, -1000]], csm: [0, 8, 16],
      path: [[3000, 3000], [7000, 7000]], deaths: [{ t: 412, killer: '64', by: 'jungle', n: 2, zone: 'Mid', own: false, lvl: 5, dead: 14 }],
      objectives: [{ t: 600, k: 'DRAGON', mine: false, dead: true }], ganks: [], roams: [] } });`);
  ctx.__g = run(`history.games.find((x) => x.gameId === 987)`);
  // Uden nøgle: ingen kald.
  let res = await run('runAiCoach(__g)');
  assert.strictEqual(res.ok, false);
  assert(/API key/.test(res.error));
  // Med nøgle + falsk klient.
  class APIError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
  class AuthenticationError extends APIError {}
  const Fake = { APIError, AuthenticationError, BadRequestError: class extends APIError {}, RateLimitError: class extends APIError {},
    PermissionDeniedError: class extends APIError {}, APIConnectionError: class extends APIError {} };
  let sent = null;
  let reply = null;
  ctx.__ai = () => ({ Anthropic: Fake, client: { beta: { messages: { create: async (params) => { sent = plain(params); if (reply instanceof Error) throw reply; return reply; } } } } });
  run('makeAiClient = () => __ai(); app.cfg.anthropicApiKey = "sk-ant-test";');
  reply = { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 10000, output_tokens: 5000 },
    content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ summary: 'Du døde til ganks i mid.', focus: ['Ward raptors'],
      moments: [{ t: 600, kind: 'objective', title: 'Drage uden dig', happened: 'De tog dragen.', instead: 'Vær ved pitten.' },
        { t: 412, kind: 'death', title: 'Gank i mid', happened: 'Lee Sin og Zed.', instead: 'Ward ved 6:00.' },
        { t: 99999, kind: 'death', title: 'Uden for kampen', happened: 'x', instead: 'y' }] }) }] };
  res = await run('runAiCoach(__g)');
  assert.strictEqual(res.ok, true, JSON.stringify(res));
  // Det sendte: rigtig model, fallbacks, json_schema-format, adaptive thinking - og ingen spillernavne.
  assert.strictEqual(sent.model, 'claude-opus-5-5');
  assert.deepStrictEqual(sent.betas, ['server-side-fallback-2026-07-01']);
  assert.strictEqual(sent.fallbacks, 'default');
  assert.deepStrictEqual(sent.thinking, { type: 'adaptive' });
  assert.strictEqual(sent.output_config.format.type, 'json_schema');
  assert(!('temperature' in sent) && !('budget_tokens' in sent.thinking));
  const payload = sent.messages[0].content;
  assert(!/HemmeligSpiller/.test(payload), 'spillernavne sendes ikke');
  assert(/"killedBy":"Lee Sin"/.test(payload) && /"laneOpponent":"Zed"/.test(payload), payload.slice(0, 300));
  const ai = plain(run('__g.ai'));
  assert.deepStrictEqual(ai.moments.map((m) => m.t), [412, 600], 'sorteret, og tider uden for kampen fjernes');
  assert.strictEqual(ai.usd, 0.14, '10k ind x $4 + 5k ud x $20 pr. million');
  assert.strictEqual(ai.summary, 'Du døde til ganks i mid.');
  assert(JSON.parse(fs.readFileSync(process.env.LOL_HELPER_HISTORY, 'utf8')).games.find((x) => x.gameId === 987).ai, 'gemt i history.json');
  // Fejl: afvist nøgle, afvisning (refusal), ulæseligt svar.
  reply = new AuthenticationError(401, 'invalid x-api-key');
  res = await run('runAiCoach(__g)');
  assert.strictEqual(res.error, 'The API key was rejected - check it under AI coach.');
  assert.strictEqual(plain(run(`aiJobs.get('${gameKey}')`)).error, res.error);
  reply = { stop_reason: 'refusal', content: [] };
  res = await run('runAiCoach(__g)');
  assert.strictEqual(res.error, 'Claude refused to analyze the game.');
  reply = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ikke json' }] };
  res = await run('runAiCoach(__g)');
  assert(/could not read/.test(res.error));
  assert.strictEqual(plain(run('__g.ai')).summary, 'Du døde til ganks i mid.', 'en fejl sletter ikke den gamle analyse');
  // ---------- 4) Challenger-reglerne ----------
  const jg = { position: 'JUNGLE', hasSmite: true, champ: { key: '64', name: 'Lee Sin' } };
  const kill = (t, killer, victim, assisters = []) => ({ EventID: t, EventName: 'ChampionKill', EventTime: t, KillerName: killer, VictimName: victim, Assisters: assisters });
  const withEv = (o, events) => { const l = L(o); l.events = events; return l; };
  // Deres jungler set i top for 20 sek. siden (dræbte jeres top): mid er sikker.
  c = calls(withEv({ gameTime: 400, enemies: { 2: jg }, allies: { 3: { position: 'TOP' } } }, [kill(380, 'CHAOS2', 'ORDER3')]));
  assert(c.some((x) => x.text === "Their jungler was top 20 sec ago - you're safe: push your wave"), JSON.stringify(c));
  // Er du selv jungler: tag den anden side (siges højt kun med et objective derovre).
  c = calls(withEv({ gameTime: 400, me: { position: 'JUNGLE', hasSmite: true }, enemies: { 2: jg }, allies: { 3: { position: 'TOP' } } }, [kill(380, 'CHAOS2', 'ORDER3')]));
  assert(c.some((x) => x.text === 'Their jungler showed top - play bot side and take Dragon' && x.say === 'Their jungler showed top - take Dragon'), JSON.stringify(c));
  // Mid giver intet side-råd (før blev mid til "top side").
  c = calls(withEv({ gameTime: 400, me: { position: 'JUNGLE', hasSmite: true }, enemies: { 2: jg }, allies: { 3: { position: 'MIDDLE' } } }, [kill(380, 'CHAOS2', 'ORDER3')]));
  assert(!c.some((x) => x.key === 'jgsafe'), JSON.stringify(c));
  // Deres jungler død efter 14:00 (jungler): stadig et råd.
  c = calls(withEv({ gameTime: 1000, objectives: [], me: { position: 'JUNGLE', hasSmite: true }, enemies: { 2: { ...jg, isDead: true, respawn: 30 } } }, []));
  assert(c.some((x) => x.key === 'jgdead' && x.text === 'Their jungler is dead - invade their jungle'), JSON.stringify(c));
  // Deres jungler er død.
  c = calls(withEv({ gameTime: 400, enemies: { 2: { ...jg, isDead: true, respawn: 25 } } }, []));
  assert(c.some((x) => x.text === 'Their jungler is dead - push hard in your lane now'), JSON.stringify(c));
  // Ikke set efter første clear (3:20) - og ikke set i lang tid (5:00).
  c = calls(withEv({ gameTime: 200, enemies: { 2: jg } }, []));
  assert(c.some((x) => x.key === 'jgfirst'), JSON.stringify(c));
  c = calls(withEv({ gameTime: 300, enemies: { 2: jg } }, []));
  assert(c.some((x) => x.text === "Their jungler not seen for 3:30 - play safe, and don't push without a ward"), JSON.stringify(c));
  // Level 6 før modstanderen.
  c = calls(withEv({ gameTime: 600, me: { level: 6 }, opp: { level: 5 } }, []));
  assert(c.some((x) => x.text === "You have ult, Zed doesn't - look for an all-in now"), JSON.stringify(c));
  c = calls(withEv({ gameTime: 600, me: { level: 5 }, opp: { level: 6 } }, []));
  assert(c.some((x) => x.text === "Zed has ult before you - play safe until you're 6"), JSON.stringify(c));
  // De tog Baron for lidt siden.
  c = calls(withEv({ gameTime: 1500 }, [{ EventID: 1, EventName: 'BaronKill', EventTime: 1450, KillerName: 'CHAOS3' }]));
  assert(c.some((x) => /^They have Baron - defend/.test(x.text)), JSON.stringify(c));
  // Deres inhibitor (T2 = CHAOS) er nede.
  c = calls(withEv({ gameTime: 1500 }, [{ EventID: 1, EventName: 'InhibKilled', EventTime: 1480, InhibKilled: 'Barracks_T2_R1', KillerName: 'Mig' }]));
  assert(c.some((x) => /^Their inhibitor is down/.test(x.text)), JSON.stringify(c));
  // Sjæl-point: I har 3 drager og den næste er snart oppe.
  { const l = withEv({ gameTime: 1300 }, []); l.score = { ORDER: { dragons: 3 }, CHAOS: { dragons: 1 } }; l.objectives = [{ key: 'dragon', name: 'Dragon', up: false, in: 50, at: 1350 }];
    c = calls(l); assert(c.some((x) => /^You are at soul point/.test(x.text)), JSON.stringify(c)); }
  // Efter laning: holdet langt foran - KUN kills/tårne/drager, og kun i vinduet. Item-guld alene giver intet.
  c = calls(withEv({ gameTime: 1300, objectives: [], allies: { 2: { itemGold: 9000 }, 3: { itemGold: 9000 } } }, []));
  assert(!c.some((x) => x.key === 'fight'), JSON.stringify(c));
  c = calls(withEv({ gameTime: 1300, objectives: [] }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => kill(1000 + i, 'ORDER2', `CHAOS${2 + (i % 4)}`))));
  assert(c.some((x) => x.key === 'fight' && x.quiet && /^Your team is well ahead \(kills 10-0/.test(x.text)), JSON.stringify(c));
  // Lige død til et gank fra deres jungler.
  c = calls(withEv({ gameTime: 405, enemies: { 2: jg } }, [kill(400, 'CHAOS1', 'Mig', ['CHAOS2'])]));
  assert(c.some((x) => x.text === 'Died to a gank - next time: ward the river and only push when you know where their jungler is'), JSON.stringify(c));
  // Jungler: ingen "push"-lektion - jungle-udgaven.
  c = calls(withEv({ gameTime: 405, me: { position: 'JUNGLE', hasSmite: true }, enemies: { 2: jg } }, [kill(400, 'CHAOS2', 'Mig')]));
  assert(c.some((x) => x.text === 'Died to their jungler - track him before invading'), JSON.stringify(c));
  assert(!c.some((x) => /Died to a gank/.test(x.text)), JSON.stringify(c));
  // Shutdown: en fjende med 3 kills i træk.
  c = calls(withEv({ gameTime: 1300, objectives: [] }, [kill(1000, 'CHAOS4', 'ORDER2'), kill(1100, 'CHAOS4', 'ORDER3'), kill(1200, 'CHAOS4', 'ORDER5')]));
  const sh3 = c.find((x) => /^CHAOS-champ4 has 3 kills in a row/.test(x.text));
  assert(sh3, JSON.stringify(c));
  // Samme stime med 4 kills = samme id (siges kun én gang pr. stime).
  c = calls(withEv({ gameTime: 1300, objectives: [] }, [kill(1000, 'CHAOS4', 'ORDER2'), kill(1100, 'CHAOS4', 'ORDER3'), kill(1200, 'CHAOS4', 'ORDER5'), kill(1250, 'CHAOS4', 'ORDER4')]));
  assert.strictEqual(c.find((x) => x.key === 'shutdown').id, sh3.id);
  // Lavt mana.
  { const l = withEv({ gameTime: 600 }, []); l.mana = 0.1; c = calls(l); assert(c.some((x) => x.key === 'mana'), JSON.stringify(c)); }

  // ---------- 6) Skill Capped-reglerne ----------
  // Gratis Baron: 2 fjender døde i kun 12 sek. og deres jungler i live -> ikke Baron (dragen hvis oppe, ellers tårn).
  { const l = withEv({ gameTime: 1300, enemies: { 2: jg, 3: { isDead: true, respawn: 12 }, 4: { isDead: true, respawn: 12 } } }, []);
    l.objectives = [{ key: 'baron', name: 'Baron', up: true, in: 0, at: 1200 }];
    c = calls(l); assert(c.some((x) => x.text === '2 enemies are dead - push a tower now'), JSON.stringify(c)); assert(!c.some((x) => /Baron nu/.test(x.text)));
    // Deres jungler død i 30 sek. -> gratis Baron.
    const l2 = withEv({ gameTime: 1300, enemies: { 2: { ...jg, isDead: true, respawn: 30 }, 3: { isDead: true, respawn: 12 } } }, []);
    l2.objectives = l.objectives; c = calls(l2); assert(c.some((x) => x.text === '2 enemies are dead - take Baron now'), JSON.stringify(c)); }
  // Efter et solo-kill i laning (level 5): gå hjem.
  c = calls(withEv({ gameTime: 400, me: { level: 5 }, opp: { level: 5, isDead: true, respawn: 14 } }, [kill(395, 'Mig', 'CHAOS1')]));
  assert(c.some((x) => /^You killed Zed - push the wave and recall now/.test(x.text)), JSON.stringify(c));
  // 8-sekunders-reglen: modstanderen død, 900 g -> gratis recall.
  { const l = withEv({ gameTime: 500, me: { level: 8 }, opp: { isDead: true, respawn: 20 } }, []); l.gold = 900;
    c = calls(l); assert(c.some((x) => /^Zed is gone for 20 sec - push the wave and recall now/.test(x.text)), JSON.stringify(c)); }
  // Ubrugt guld: den ene recall-linje (kun vinduet her; stemmen siger den fra announce).
  { const l = withEv({ gameTime: 1300, objectives: [] }, []); l.gold = 1800; c = calls(l); assert(c.some((x) => x.key === 'recall' && x.quiet && /1,800 g/.test(x.text)), JSON.stringify(c));
    assert(!c.some((x) => ['unspent', 'jgplan'].includes(x.key) && /recall/i.test(x.text)), 'ingen andre recall-linjer'); }
  // Kæmp ikke lige efter jeres drage.
  c = calls(withEv({ gameTime: 1300, objectives: [] }, [{ EventID: 1, EventName: 'DragonKill', EventTime: 1290, KillerName: 'ORDER2', DragonType: 'Fire' }]));
  assert(c.some((x) => x.text === "You took it - don't fight now: push the waves or recall"), JSON.stringify(c));
  // Første gank-vindue 2:30-3:30 (ikke 4:00).
  c = calls(withEv({ gameTime: 230, enemies: { 2: jg } }, []));
  assert(!c.some((x) => x.key === 'jgfirst'), JSON.stringify(c));
  // LeBlanc: Dark Seal og W-tip level 7-10.
  { const l = withEv({ gameTime: 500, me: { level: 8, champ: { key: '7', id: 'Leblanc', name: 'LeBlanc' } } }, []); l.gold = 400;
    c = calls(l); assert(c.some((x) => x.key === 'seal'), JSON.stringify(c)); assert(c.some((x) => /^LeBlanc level 7-10/.test(x.text)), JSON.stringify(c)); }

  // ---------- 7) Nidalee + jungle (Skill Capped) ----------
  run(`dd.items['3100'] = { name: 'Lich Bane', gold: 2900, tags: [], into: [], from: ['x'] }; dd.items['3020'] = { name: "Sorcerer's Shoes", gold: 1100, tags: ['Boots'], into: [], from: ['1001'] };`);
  const nid = { champ: { key: '76', id: 'Nidalee', name: 'Nidalee' }, position: 'JUNGLE', hasSmite: true };
  c = calls(withEv({ gameTime: 1000, objectives: [], me: { ...nid, level: 10 } }, []));
  assert(c.some((x) => /^Nidalee level 10: don't take fights now/.test(x.text)), JSON.stringify(c));
  c = calls(withEv({ gameTime: 1000, objectives: [], me: { ...nid, level: 11 } }, []));
  assert(c.some((x) => /^Nidalee level 11/.test(x.text)));
  c = calls(withEv({ gameTime: 1000, objectives: [], me: { ...nid, level: 9, itemIds: ['3100', '3020'] } }, []));
  assert(c.some((x) => /^Lich Bane and boots/.test(x.text)), JSON.stringify(c));
  // Jungle: scuttle 2:55, recall med guld, drage frem for grubs.
  c = calls(withEv({ gameTime: 165, objectives: [], me: { ...nid, level: 3 } }, []));
  assert(c.some((x) => /^Scuttle spawns at 2:55/.test(x.text)), JSON.stringify(c));
  { const l = withEv({ gameTime: 500, objectives: [], me: { ...nid, level: 6 } }, []); l.gold = 1500;
    c = calls(l); assert(c.filter((x) => /recall/i.test(x.text)).map((x) => x.key).join() === 'recall', JSON.stringify(c)); }
  { const l = withEv({ gameTime: 700, me: { ...nid, level: 7 } }, []);
    l.objectives = [{ key: 'dragon', name: 'Dragon', up: true, in: 0, at: 660 }, { key: 'grubs', name: 'Void Grubs', up: true, in: 0, at: 480 }];
    c = calls(l); assert(c.some((x) => /^Dragon and Void Grubs at the same time: take Dragon/.test(x.text)), JSON.stringify(c)); }
  // AI live-staten får Nidalee-noterne.
  run('app.coach = null;');
  { const l = withEv({ gameTime: 700, objectives: [], me: { ...nid, level: 7 } }, []);
    assert(/Nidalee jungle \(Skill Capped\)/.test(run('aiLiveStatic')(l)), 'champion-noterne står i den faste (cachede) del');
    assert(!/Nidalee jungle \(Skill Capped\)/.test(JSON.stringify(run('aiLiveState')(l))), 'og ikke i hvert kald'); }
  // Dine målte svagheder og jungle-planen står med i den faste del.
  { const l = withEv({ gameTime: 700, objectives: [], me: { ...nid, level: 7 } }, []);
    run(`globalThis.__cf = coachFor; coachFor = (pos, id) => ({ advice: pos === 'JUNGLE' && id === 76 ? [{ title: 'Færre dødsfald før 15 min', evidence: '3,1 pr. kamp i nederlag mod 1,2 i sejre.' }] : [] });
      globalThis.__jp = jgPlan; jgPlan = () => ({ lines: ['Spil for top (Garen mod Darius).'] }); app.cfg.coach = true;`);
    const st = run('aiLiveStatic')(l);
    assert(/Færre dødsfald før 15 min - 3,1 pr. kamp/.test(st), st);
    assert(/Spil for top/.test(st), st);
    assert.strictEqual(st, run('aiLiveStatic')(l), 'samme tekst hver gang (ellers rammer cachen ikke)');
    run('coachFor = globalThis.__cf; jgPlan = globalThis.__jp;'); }
  // En frisk AI-tip om dragen skjuler de faste råd om dragen (de sagde det modsatte).
  { const l = withEv({ gameTime: 700, me: { ...nid, level: 7 } }, []);
    l.objectives = [{ key: 'dragon', name: 'Dragon', up: true, in: 0, at: 660 }, { key: 'grubs', name: 'Void Grubs', up: true, in: 0, at: 480 }];
    run('app.coach = { ai: { say: "Giv dragen og farm topsiden", t: 690 } };');
    c = calls(l);
    assert(c.some((x) => x.key === 'ai'), JSON.stringify(c));
    assert(!c.some((x) => x.key !== 'ai' && /drage/i.test(x.text)), JSON.stringify(c));
    run('app.coach = { ai: { say: "Giv dragen og farm topsiden", t: 600 } };');
    c = calls(l);
    assert(c.some((x) => /^Dragon and Void Grubs at the same time/.test(x.text)), 'gammel AI-tip skjuler intet'); }

  // ---------- 5) AI live-coach (falsk klient) ----------
  run('app.cfg.liveCoach = true; app.cfg.aiLiveCoach = true; app.cfg.aiLiveMaxUsd = 1; app.coach = null; app.live = null;');
  const aiReply = (o = {}) => ({ stop_reason: 'end_turn', usage: { input_tokens: 3000, output_tokens: 500, cache_read_input_tokens: 1000 },
    content: [{ type: 'text', text: JSON.stringify({ skip: false, say: 'Invade their jungle - Lee Sin is top.', why: 'Lee Sin shown top.', urgent: false,
      importance: 5, trigger: 'jungler_seen', ...o }) }] });
  reply = aiReply();
  sent = null;
  const tick = () => new Promise((r) => setTimeout(r, 20));
  // Kun hændelser: dit eget kill er en hændelse.
  const live1 = withEv({ gameTime: 700, enemies: { 2: jg } }, [kill(650, 'CHAOS2', 'ORDER3'), kill(690, 'Mig', 'CHAOS3')]);
  run('runLiveCoach')(live1);
  await tick();
  assert(sent, 'AI live-coachen kaldte Claude');
  assert.strictEqual(sent.model, 'claude-opus-5-5');
  assert.strictEqual(sent.fallbacks, 'default');
  assert.strictEqual(sent.output_config.effort, 'low');
  assert.strictEqual(sent.output_config.format.type, 'json_schema');
  assert(sent.output_config.format.schema.required.includes('importance') && sent.output_config.format.schema.required.includes('trigger'), 'importance + trigger i skemaet');
  assert.strictEqual(sent.cache_control, undefined, 'ingen automatisk cache på de skiftende kampdata');
  assert.deepStrictEqual(sent.system[sent.system.length - 1].cache_control, { type: 'ephemeral' }, 'cache-punkt sidst i system-prompten');
  assert(sent.system.every((b, i) => i === sent.system.length - 1 || !b.cache_control));
  const sys = sent.system[0].text;
  assert(!/what to buy or where to go|1,100\+|Control Ward\.'?$|full HP and a Control Ward/m.test(sys), 'gamle prompt-regler fjernet');
  assert(/Default is skip=true/.test(sys) && /\(stale Ns\)/.test(sys), 'skip-som-standard + stale-regel');
  const st = sent.messages[0].content;
  assert(!/ORDER3#1|CHAOS2#1|Mig#1/.test(st), 'ingen spillernavne til Claude');
  assert(/"enemyJunglerLastSeen":\{"champion":"Lee Sin"/.test(st), st.slice(0, 400));
  assert(/"turrets":\{"yours":\{"top":"outer, inner, inhib"/.test(st), 'stående tårne pr. lane');
  assert(/"role":"you are MID"/.test(st), 'spillerens rolle');
  assert(!/"lanes"|"teamGold"/.test(st), 'ingen lanes/teamGold bygget på modstandernes item-guld');
  assert.strictEqual(plain(run('app.coach.ai')).say, 'Invade their jungle - Lee Sin is top.');
  assert.strictEqual(run('app.coach.calls').find((x) => x.key === 'ai').text, 'Invade their jungle - Lee Sin is top.');
  assert.strictEqual(Math.round(run('app.coach.aiUsd') * 1e5) / 1e5, 0.0222, '3k x $4 + 1k cache x $0,20 + 500 x $20 pr. million');
  // Ikke igen med det samme (højst ét kald pr. 30 sek.).
  sent = null;
  run('runLiveCoach')(live1);
  await tick();
  assert.strictEqual(sent, null);
  // Ingen faste kald: 3 min. senere, men intet er sket -> intet kald.
  run('app.coach.aiAt = Date.now() - 181000;');
  run('runLiveCoach')(live1);
  await tick();
  assert.strictEqual(sent, null, 'ingen timer-/idle-kald');
  // Et objective ca. 60 sek. før spawn: ét kald (og kun ét pr. spawn).
  const objAt = (t) => { const l = withEv({ gameTime: t, enemies: { 2: jg } }, live1.events); l.objectives = [{ key: 'baron', name: 'Baron', up: false, in: 1200 - t, at: 1200 }]; return l; };
  run('app.coach.aiAt = 0;');
  run('runLiveCoach')(objAt(1145));
  await tick();
  assert(sent, 'kald ca. 60 sek. før et objective');
  sent = null;
  run('app.coach.aiAt = 0;');
  run('runLiveCoach')(objAt(1150));
  await tick();
  assert.strictEqual(sent, null, 'kun ét objective-kald pr. spawn');
  // Død med 25 sek. til respawn: ingen kald - heller ikke ved en ny hændelse. 8 sek.: kald.
  const deadL = (t, respawn) => withEv({ gameTime: t, me: { isDead: true, respawn }, enemies: { 2: jg } }, [...live1.events, kill(t - 2, 'CHAOS1', 'Mig')]);
  run('app.coach.aiAt = 0;');
  run('runLiveCoach')(deadL(800, 25));
  await tick();
  assert.strictEqual(sent, null, 'ingen kald mens du er død');
  run('runLiveCoach')(deadL(817, 8));
  await tick();
  assert(sent, 'kald når du er i live inden for 10 sek.');
  // Haiku: ingen fallback-parametre, egen pris.
  sent = null;
  run("app.cfg.aiLiveModel = 'claude-haiku-5-5'; app.coach.aiAt = 0;");
  const usd0 = run('app.coach.aiUsd');
  run('runLiveCoach')(withEv({ gameTime: 900, enemies: { 2: jg } }, [...live1.events, kill(895, 'Mig', 'CHAOS4')]));
  await tick();
  assert.strictEqual(sent.model, 'claude-haiku-5-5');
  assert.strictEqual(sent.fallbacks, undefined);
  assert.strictEqual(sent.betas, undefined);
  assert.strictEqual(Math.round((run('app.coach.aiUsd') - usd0) * 1e7) / 1e7, 0.00056, '3k x $0,10 + 1k cache x $0,01 + 500 x $0,50');
  run("app.cfg.aiLiveModel = 'ukendt'; ");
  assert.strictEqual(run('aiLiveModel()'), 'claude-opus-5-5', 'ukendt model -> Opus');
  run("app.cfg.aiLiveModel = 'claude-opus-5-5';");
  assert.strictEqual(run('app.coach.aiTok.out'), 2000, '4 kald x 500');
  // Importance-porten, budget (1 ikke-hastende pr. 2 min.), for gamle svar og svar efter et kill med dig.
  const aiCase = async (t, o, events = [], later = null) => {
    run('app.coach.aiAt = 0;');
    reply = aiReply(o);
    const l = withEv({ gameTime: t, enemies: { 2: jg } }, [...live1.events, kill(t - 1, 'Mig', 'CHAOS5'), ...events]);
    ctx.__later = later ? withEv({ gameTime: later.t, enemies: { 2: jg } }, [...l.events, ...(later.events || [])]) : null;
    run('app.live = __later;');
    const n = run('(app.coach.aiTips || []).length');
    run('runLiveCoach')(l);
    await tick();
    run('app.live = null;');
    return plain(run('app.coach.aiTips'))[n];
  };
  run('app.coach.aiShownAt = 950;'); // sidste viste AI-råd 15:50
  let tip = await aiCase(1000, { importance: 3, say: 'Take the enemy blue buff now.' });
  assert.strictEqual(tip.dropped, 'importance', 'importance 3 vises ikke');
  tip = await aiCase(1010, { importance: 5, trigger: 'none', say: 'Take the enemy blue buff now.' });
  assert.strictEqual(tip.dropped, 'importance', 'trigger none vises ikke');
  tip = await aiCase(1020, { say: 'Invade their red side now.' });
  assert.strictEqual(tip.dropped, 'budget', 'højst ét ikke-hastende AI-råd pr. 2 min. (sidste vist 15:50)');
  tip = await aiCase(1030, { say: 'Back off now - they are grouped.', urgent: true }, [], { t: 1040 });
  assert.strictEqual(tip.dropped, 'late', 'svar mere end 8 sek. gammelt droppes');
  tip = await aiCase(1050, { say: 'Back off now - they are grouped.', urgent: true }, [], { t: 1053, events: [kill(1052, 'CHAOS1', 'Mig')] });
  assert.strictEqual(tip.dropped, 'outdated', 'et kill med dig efter spørgsmålet -> droppes');
  tip = await aiCase(1060, { say: 'Buy a Control Ward and ward Baron.', urgent: true });
  assert.strictEqual(tip.dropped, 'banned');
  tip = await aiCase(1070, { say: 'Back off now - they are grouped.', urgent: true });
  assert(!tip.dropped && plain(run('app.coach.ai')).say === 'Back off now - they are grouped.', JSON.stringify(tip));
  // Alt (også droppede svar) står i kampens coach-log.
  const logFile = run('app.gameLog.file');
  const logged = JSON.parse(fs.readFileSync(logFile, 'utf8'));
  assert(/coach-live-.*\.json$/.test(logFile) && logged.tips.some((x) => x.dropped === 'importance') && Array.isArray(logged.shown) && logged.shown.length, JSON.stringify(Object.keys(logged)));
  // Beløbsgrænsen: ingen flere kald.
  sent = null;
  run('app.coach.aiAt = 0; app.cfg.aiLiveMaxUsd = 0.02;');
  run('runLiveCoach')(withEv({ gameTime: 1200, enemies: { 2: jg } }, [...live1.events, kill(1199, 'Mig', 'CHAOS2')]));
  await tick();
  assert.strictEqual(sent, null, 'stopper ved beløbsgrænsen');
  assert.strictEqual(run('app.coach.aiCapped'), true);
  // Slået fra: ingen kald.
  run('app.cfg.aiLiveCoach = false; app.cfg.aiLiveMaxUsd = 1; app.coach.aiAt = 0;');
  run('runLiveCoach')(withEv({ gameTime: 1300, enemies: { 2: jg } }, [...live1.events, kill(1299, 'Mig', 'CHAOS2')]));
  await tick();
  assert.strictEqual(sent, null);
  run('app.cfg.liveCoach = false; app.coach = null;');

  // ---------- 8) Stemme-porten, recall-linjen, grubs, stale data, navne ----------
  // Porten: højst 2 pr. 60 sek., mindst 20 sek. imellem, højst 5 pr. 5 min.; afbryd-slags må bryde 20 sek. (min. 8).
  run('speech.said = []; lastSpoken.clear();');
  const gate = (kind, sec) => run('speechGate')(kind, 1e9 + sec * 1000);
  assert.strictEqual(gate('recall', 0), true);
  assert.strictEqual(gate('objective', 10), false, 'mindst 20 sek. imellem');
  assert.strictEqual(gate('objective', 21), true);
  assert.strictEqual(gate('fed', 42), false, 'højst 2 pr. 60 sek.');
  assert.strictEqual(gate('coach-ace', 25), false, 'afbryd: stadig mindst 8 sek.');
  assert.strictEqual(gate('coach-ace', 30), true, 'afbryd bryder 20 sek.-reglen');
  assert.strictEqual(gate('fed', 70), false, '... og tæller med i budgettet');
  assert.strictEqual(gate('fed', 91), true);
  assert.strictEqual(gate('coach-death', 151), true);
  assert.strictEqual(gate('coach-soul', 220), false, 'højst 5 pr. 5 min.');
  assert.strictEqual(gate('coach-soul', 301), true, 'det første er nu over 5 min. gammelt');
  run('speech.said = []; lastSpoken.clear();');
  assert.strictEqual(run('speakable')('Dragon and Void Grubs at the same time: take Dragon - grubs are a luxury (Skill Capped S16)'), false, 'over 10 ord / kilde');
  assert.strictEqual(run('speakable')('Grubs and Dragon together - pick Dragon'), true);
  // Én recall-linje: højst hver 3. min., aldrig død, aldrig 60 sek. før et objective.
  const said3 = [];
  ctx.__said3 = said3;
  run('speak = (kind, text) => { __said3.push(kind + ": " + text); return true; }; app.cfg.voice = true; app.cfg.liveCoach = true; app.voice = null; app.recallAt = null; app.objSpoken = null;');
  run(`dd.items['3152'] = { name: 'Hextech Rocketbelt', gold: 2600, tags: [], into: [], from: ['x'] };`);
  const ann = (t, o = {}) => { const l = L({ gameTime: t, objectives: o.objectives ?? [], me: o.me }); l.gold = o.gold ?? 3000; l.advice = [{ id: '3152', canAfford: true, cost: 2600 }]; run('announce')(l); };
  ann(600);
  ann(602);
  ann(660);
  ann(700, { me: { isDead: true, respawn: 20 } });
  ann(785);
  ann(790, { objectives: [{ key: 'dragon', name: 'Dragon', up: false, in: 50, at: 840 }] });
  assert.deepStrictEqual(said3.filter((x) => x.startsWith('recall')), ['recall: Recall - you can buy Hextech Rocketbelt', 'recall: Recall - you can buy Hextech Rocketbelt'], said3.join(' | '));
  run('app.voice = null; app.recallAt = null;');
  said3.length = 0;
  ann(1000); ann(1002, { objectives: [{ key: 'dragon', name: 'Dragon', up: false, in: 50, at: 1052 }] });
  assert(!said3.some((x) => x.startsWith('recall')), 'ikke 60 sek. før et objective');
  // Jungler: ingen "foran deres jungler" ud fra hans (gamle) item-guld - hverken i råd eller i ændringsloggen.
  { const jgMe = { position: 'JUNGLE', hasSmite: true, itemGold: 6000, level: 9 };
    const l = withEv({ gameTime: 600, objectives: [], me: jgMe, opp: { position: 'JUNGLE', hasSmite: true, itemGold: 500, level: 3 } }, []);
    c = calls(l);
    assert(!c.some((x) => /ahead/i.test(x.text)), JSON.stringify(c));
    run(`app.plan = { oppKey: '238', opponent: 'Zed', log: [], events: new Set(), duels: [], balance: null, seen: null }; app.cfg.enemyAlerts = true;`);
    for (let i = 0; i < 4; i++) run('trackOpponent')(l, []);
    assert(!plain(run('app.plan.log')).some((x) => /Advantage|ahead/.test(x.text)), JSON.stringify(plain(run('app.plan.log'))));
    run('app.plan = null;'); }
  // Grubs i AI-staten: live "up (n/3 taken)", replay "kan være taget".
  run('app.coach = null;');
  { const ev = [{ EventID: 1, EventName: 'HordeKill', EventTime: 530, KillerName: 'ORDER2' }];
    const l = withEv({ gameTime: 540 }, ev); l.objectives = run('objectiveTimers')(ev, 540, S0); l.score = S0;
    let o = plain(run('aiLiveState')(l)).objectives;
    assert(o.includes('Void Grubs up (1/3 taken)'), JSON.stringify(o));
    assert(/your team is taking Void Grubs/.test(plain(run('aiLiveState')(l)).objectiveInProgress), 'grubs i gang');
    l.replay = true; o = plain(run('aiLiveState')(l)).objectives;
    assert(o.includes('Void Grubs spawned (kills not reported - may be taken)'), JSON.stringify(o)); }
  // Gamle fjende-data markeres "stale" (ingen ændring i 30+ sek.), og items udelades.
  { run('app.coach = { enemySeen: new Map() };');
    const l = withEv({ gameTime: 500 }, []);
    run('trackEnemySeen')(run('app.coach'), l);
    const l2 = withEv({ gameTime: 560 }, []);
    run('trackEnemySeen')(run('app.coach'), l2);
    const en = plain(run('aiLiveState')(l2)).enemyTeam;
    assert(en.every((x) => /\(stale 60s\)/.test(x)), JSON.stringify(en));
    run('app.coach = null;'); }
  // Kill-feed-navne: Riot ID, spilnavn og summonerName matcher alle - holdkammerater står ikke som "other".
  { const pl = { key: 'Spiller#EUW', name: 'Spiller', aliases: ['Spiller#EUW', 'Spiller', 'Gammelt Navn', 'Nidalee'] };
    assert(run('isPlayer')(pl, 'spiller') && run('isPlayer')(pl, 'Gammelt Navn') && run('isPlayer')(pl, 'Spiller#EUW') && run('isPlayer')(pl, 'Nidalee'));
    assert(!run('isPlayer')(pl, 'Andet')); }

  // Vinduet får aldrig nøglen.
  run('app.live = null; app.game = null;');
  const vm1 = JSON.stringify(run('viewModel()'));
  assert(!vm1.includes('sk-ant-test'), 'API-nøglen må ikke stå i vinduets data');
  assert.strictEqual(JSON.parse(vm1).ai.key, true);

  // Bygningsnavne: Riots eksempel-format og det rigtige format (målt i replay).
  assert.deepStrictEqual(plain(run('parseBuilding')('Turret_TOrder_L0_P3_3795288474_0_1073742053')), { kind: 'turret', owner: 'ORDER', lane: 'bot', outer: true, tier: 'outer' });
  assert.deepStrictEqual(plain(run('parseBuilding')('Turret_TChaos_L2_P3_1_0_2')).lane, 'top');
  assert.strictEqual(plain(run('parseBuilding')('Turret_T2_C_02_A')).tier, 'inner');
  assert.strictEqual(run('aiBuilding')('Turret_TOrder_L1_P3_9_0_9', 'ORDER'), 'your outer mid turret');
  assert.strictEqual(run('aiBuilding')('Barracks_TChaos_L1_9', 'ORDER'), 'enemy inhibitor');
  console.log('coach-rec-ai: alle tests bestået');
})().catch((e) => { console.error('FEJL:', e); process.exit(1); });
