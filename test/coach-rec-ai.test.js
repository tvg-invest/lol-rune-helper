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
  assert.strictEqual(c[0].text, '3 fjender er døde - tag Baron nu', JSON.stringify(c));
  // Ace: alle 5 døde.
  c = calls(L({ gameTime: 1300, opp: dead, enemies: { 2: dead, 3: dead, 4: dead, 5: dead } }));
  assert(/^Ace - tag Baron/.test(c[0].text), c[0].text);
  // To fjender døde, intet objective oppe (9:00, drage 5:00 taget 6:00 -> ny 11:00): pres et tårn.
  c = calls(L({ gameTime: 540, events: [{ EventName: 'DragonKill', EventTime: 360 }], enemies: { 2: dead, 3: dead } }));
  assert(c.some((x) => x.text === '2 fjender er døde - pres et tårn nu'), JSON.stringify(c));
  // Kun 5 sek. til respawn tæller ikke som død.
  c = calls(L({ gameTime: 540, events: [{ EventName: 'DragonKill', EventTime: 360 }], enemies: { 2: { isDead: true, respawn: 5 }, 3: dead } }));
  assert(!c.some((x) => x.key === 'numbers'), JSON.stringify(c));
  // Jeres hold mangler 2: træk dig tilbage.
  c = calls(L({ gameTime: 1300, allies: { 2: dead, 3: dead } }));
  assert.strictEqual(c[0].text, 'I er 2 færre - træk dig tilbage og tag ingen kamp');
  // Lavt liv slår alt.
  c = calls(L({ gameTime: 1300, hp: 0.2, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.strictEqual(c[0].text, 'Lavt liv - gå tilbage nu');
  // Død selv: intet "gå tilbage" eller "træk dig tilbage".
  c = calls(L({ gameTime: 1300, hp: 0, me: dead, allies: { 2: dead, 3: dead } }));
  assert(!c.some((x) => ['lowhp', 'down'].includes(x.key)), JSON.stringify(c));
  // Lane-modstanderen er død i laning: skub bølgen.
  c = calls(L({ gameTime: 400, events: [], opp: { isDead: true, respawn: 20 } }));
  assert(c.some((x) => x.text === 'Zed er død - skub bølgen og slå på tårnet'), JSON.stringify(c));
  // Ikke efter laning (14 min).
  c = calls(L({ gameTime: 900, opp: { isDead: true, respawn: 20 } }));
  assert(!c.some((x) => x.key === 'oppdead'));
  // Drage om ~50 sek. og holdet 2.000 g foran: saml jer ved dragen. Bagud: giv den.
  const ahead = { 2: { itemGold: 5000 } };
  c = calls(L({ gameTime: 250, events: [], allies: ahead }));
  assert(c.some((x) => x.text === 'Drage om 1 minut - I er foran: skub din bølge og saml jer ved dragen'), JSON.stringify(c));
  c = calls(L({ gameTime: 250, events: [], enemies: { 2: { itemGold: 5000 } } }));
  assert(c.some((x) => /I er bagud: giv den/.test(x.text)), JSON.stringify(c));
  // Bagud i lanen: farm under tårnet.
  c = calls(L({ gameTime: 500, events: [{ EventName: 'DragonKill', EventTime: 360 }], me: { level: 6, itemGold: 1500 }, opp: { level: 8, itemGold: 3500 } }));
  assert(c.some((x) => x.text === 'Du er bagud mod Zed - farm under tårnet og kæmp ikke uden din jungler'), JSON.stringify(c));
  // Fed modstander.
  c = calls(L({ gameTime: 1300, objectives: [], fed: [p('CHAOS', 3, { champ: { key: '64', name: 'Lee Sin' } })] }));
  assert(c.some((x) => x.text === 'Lee Sin er fed - kæmp kun mod Lee Sin sammen med holdet'));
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
  assert.deepStrictEqual(said, ['3 fjender er døde - tag Baron nu']);
  run('app.coach.lastSay = 0;'); // forbi pausen mellem beskeder
  run('runLiveCoach')(L({ gameTime: 1302, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.strictEqual(said.length, 1, 'samme råd siges ikke igen med det samme');
  run('app.coach.lastSay = 0;');
  run('runLiveCoach')(L({ gameTime: 1304, hp: 0.1, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.deepStrictEqual(said.slice(1), ['Lavt liv - gå tilbage nu'], 'et nyt råd siges');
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
  assert(/starter og stopper ikke din egen optagelse/.test(r2), r2);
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
  assert(/API-nøgle/.test(res.error));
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
  assert(/"draebtAf":"Lee Sin"/.test(payload) && /"laneModstander":"Zed"/.test(payload), payload.slice(0, 300));
  const ai = plain(run('__g.ai'));
  assert.deepStrictEqual(ai.moments.map((m) => m.t), [412, 600], 'sorteret, og tider uden for kampen fjernes');
  assert.strictEqual(ai.usd, 0.14, '10k ind x $4 + 5k ud x $20 pr. million');
  assert.strictEqual(ai.summary, 'Du døde til ganks i mid.');
  assert(JSON.parse(fs.readFileSync(process.env.LOL_HELPER_HISTORY, 'utf8')).games.find((x) => x.gameId === 987).ai, 'gemt i history.json');
  // Fejl: afvist nøgle, afvisning (refusal), ulæseligt svar.
  reply = new AuthenticationError(401, 'invalid x-api-key');
  res = await run('runAiCoach(__g)');
  assert.strictEqual(res.error, 'API-nøglen blev afvist - tjek den under AI-coach.');
  assert.strictEqual(plain(run(`aiJobs.get('${gameKey}')`)).error, res.error);
  reply = { stop_reason: 'refusal', content: [] };
  res = await run('runAiCoach(__g)');
  assert.strictEqual(res.error, 'Claude afviste at analysere kampen.');
  reply = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ikke json' }] };
  res = await run('runAiCoach(__g)');
  assert(/ikke kunne læse/.test(res.error));
  assert.strictEqual(plain(run('__g.ai')).summary, 'Du døde til ganks i mid.', 'en fejl sletter ikke den gamle analyse');
  // Vinduet får aldrig nøglen.
  run('app.live = null; app.game = null;');
  const vm1 = JSON.stringify(run('viewModel()'));
  assert(!vm1.includes('sk-ant-test'), 'API-nøglen må ikke stå i vinduets data');
  assert.strictEqual(JSON.parse(vm1).ai.key, true);

  console.log('coach-rec-ai: alle tests bestået');
})().catch((e) => { console.error('FEJL:', e); process.exit(1); });
