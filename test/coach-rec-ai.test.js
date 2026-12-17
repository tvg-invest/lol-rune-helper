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
  assert.strictEqual(c[0].text, '3 enemies are dead - take Baron now', JSON.stringify(c));
  // Ace: alle 5 døde.
  c = calls(L({ gameTime: 1300, opp: dead, enemies: { 2: dead, 3: dead, 4: dead, 5: dead } }));
  assert(/^Ace - take Baron/.test(c[0].text), c[0].text);
  // To fjender døde, intet objective oppe (10:00, drage 5:00 taget 6:00 -> ny 11:00; grubs væk efter 9:30): pres et tårn.
  c = calls(L({ gameTime: 600, events: [{ EventName: 'DragonKill', EventTime: 360 }], enemies: { 2: dead, 3: dead } }));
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
  // Drage om ~50 sek. og holdet 2.000 g foran: saml jer ved dragen. Bagud: giv den.
  const ahead = { 2: { itemGold: 5000 } };
  c = calls(L({ gameTime: 250, events: [], allies: ahead }));
  assert(c.some((x) => x.text === 'Dragon in 1 minute - you\'re ahead: push your wave now, and be at Dragon just before it spawns'), JSON.stringify(c));
  c = calls(L({ gameTime: 250, events: [], enemies: { 2: { itemGold: 5000 } } }));
  assert(c.some((x) => /you're behind: give it/.test(x.text)), JSON.stringify(c));
  // Bagud i lanen: farm under tårnet.
  c = calls(L({ gameTime: 500, events: [{ EventName: 'DragonKill', EventTime: 360 }], me: { level: 6, itemGold: 1500 }, opp: { level: 8, itemGold: 3500 } }));
  assert(c.some((x) => x.text === "You're behind Zed - farm under tower and don't fight without your jungler"), JSON.stringify(c));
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
  run('app.coach.lastSay = 0;'); // forbi pausen mellem beskeder
  run('runLiveCoach')(L({ gameTime: 1302, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.strictEqual(said.length, 1, 'samme råd siges ikke igen med det samme');
  run('app.coach.lastSay = 0;');
  run('runLiveCoach')(L({ gameTime: 1304, hp: 0.1, enemies: { 2: dead, 3: dead, 4: dead } }));
  assert.deepStrictEqual(said.slice(1), ['Low HP - back off now'], 'et nyt råd siges');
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
  // Er du selv jungler: tag den anden side.
  c = calls(withEv({ gameTime: 400, me: { position: 'JUNGLE', hasSmite: true }, enemies: { 2: jg }, allies: { 3: { position: 'TOP' } } }, [kill(380, 'CHAOS2', 'ORDER3')]));
  assert(c.some((x) => x.text === 'Their jungler is top - take bot side and Dragon'), JSON.stringify(c));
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
  // Efter laning: I vinder 5 mod 5.
  c = calls(withEv({ gameTime: 1300, objectives: [], allies: { 2: { itemGold: 7000 }, 3: { itemGold: 6000 } } }, []));
  assert(c.some((x) => /^You win a 5v5 right now/.test(x.text)), JSON.stringify(c));
  // Lige død til et gank fra deres jungler.
  c = calls(withEv({ gameTime: 405, enemies: { 2: jg } }, [kill(400, 'CHAOS1', 'Mig', ['CHAOS2'])]));
  assert(c.some((x) => x.text === 'Died to a gank - next time: ward the river and only push when you know where their jungler is'), JSON.stringify(c));
  // Shutdown: en fjende med 3 kills i træk.
  c = calls(withEv({ gameTime: 1300, objectives: [] }, [kill(1000, 'CHAOS4', 'ORDER2'), kill(1100, 'CHAOS4', 'ORDER3'), kill(1200, 'CHAOS4', 'ORDER5')]));
  assert(c.some((x) => /^CHAOS-champ4 has 3 kills in a row/.test(x.text)), JSON.stringify(c));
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
  // Ubrugt guld efter laning.
  { const l = withEv({ gameTime: 1300, objectives: [] }, []); l.gold = 1800; c = calls(l); assert(c.some((x) => x.key === 'unspent' && /1,800 g/.test(x.text)), JSON.stringify(c)); }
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
    c = calls(l); assert(c.some((x) => /^You have 1,500 g - recall and buy before you keep clearing/.test(x.text)), JSON.stringify(c)); }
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
  reply = { stop_reason: 'end_turn', usage: { input_tokens: 3000, output_tokens: 500, cache_read_input_tokens: 1000 },
    content: [{ type: 'text', text: JSON.stringify({ skip: false, say: 'Skub bølgen og gå hjem nu - drage om 90 sek.', why: 'Du har 1.300 g.', urgent: false }) }] };
  sent = null;
  const live1 = withEv({ gameTime: 700, enemies: { 2: jg } }, [kill(650, 'CHAOS2', 'ORDER3')]);
  run('runLiveCoach')(live1);
  await new Promise((r) => setTimeout(r, 20));
  assert(sent, 'AI live-coachen kaldte Claude');
  assert.strictEqual(sent.model, 'claude-opus-5-5');
  assert.strictEqual(sent.fallbacks, 'default');
  assert.strictEqual(sent.output_config.effort, 'low');
  assert.strictEqual(sent.output_config.format.type, 'json_schema');
  assert.strictEqual(sent.cache_control, undefined, 'ingen automatisk cache på de skiftende kampdata');
  assert.deepStrictEqual(sent.system[sent.system.length - 1].cache_control, { type: 'ephemeral' }, 'cache-punkt sidst i system-prompten');
  assert(sent.system.every((b, i) => i === sent.system.length - 1 || !b.cache_control));
  const st = sent.messages[0].content;
  assert(!/ORDER3#1|CHAOS2#1|Mig#1/.test(st), 'ingen spillernavne til Claude');
  assert(/"enemyJunglerLastSeen":\{"champion":"Lee Sin"/.test(st), st.slice(0, 400));
  assert.strictEqual(plain(run('app.coach.ai')).say, 'Skub bølgen og gå hjem nu - drage om 90 sek.');
  assert.strictEqual(run('app.coach.calls').find((x) => x.key === 'ai').text, 'Skub bølgen og gå hjem nu - drage om 90 sek.');
  assert.strictEqual(Math.round(run('app.coach.aiUsd') * 1e5) / 1e5, 0.0222, '3k x $4 + 1k cache x $0,20 + 500 x $20 pr. million');
  // Ikke igen med det samme (højst ét kald pr. 20 sek.).
  sent = null;
  run('runLiveCoach')(live1);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(sent, null);
  // Et minut senere, men intet er sket: intet kald.
  run('app.coach.aiAt = Date.now() - 61000;');
  run('runLiveCoach')(live1);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(sent, null, 'springer over når intet er ændret');
  // Efter 3 min spørges der alligevel.
  run('app.coach.aiAt = Date.now() - 181000;');
  run('runLiveCoach')(live1);
  await new Promise((r) => setTimeout(r, 20));
  assert(sent, 'spørger efter 3 min uden ændringer');
  // Mere guld: nyt kald efter 90 sek..
  sent = null;
  const live2 = { ...live1, gold: (live1.gold || 0) + 800 };
  run('app.coach.aiAt = Date.now() - 91000;');
  run('runLiveCoach')(live2);
  await new Promise((r) => setTimeout(r, 20));
  assert(sent, 'nyt kald når der er sket noget');
  // Haiku: ingen fallback-parametre, egen pris.
  sent = null;
  run("app.cfg.aiLiveModel = 'claude-haiku-5-5'; app.coach.aiAt = 0; app.coach.aiFp = null;");
  const usd0 = run('app.coach.aiUsd');
  run('runLiveCoach')(live2);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(sent.model, 'claude-haiku-5-5');
  assert.strictEqual(sent.fallbacks, undefined);
  assert.strictEqual(sent.betas, undefined);
  assert.strictEqual(Math.round((run('app.coach.aiUsd') - usd0) * 1e7) / 1e7, 0.00056, '3k x $0,10 + 1k cache x $0,01 + 500 x $0,50');
  run("app.cfg.aiLiveModel = 'ukendt'; ");
  assert.strictEqual(run('aiLiveModel()'), 'claude-opus-5-5', 'ukendt model -> Opus');
  run("app.cfg.aiLiveModel = 'claude-opus-5-5';");
  assert.strictEqual(run('app.coach.aiTok.out'), 2000, '4 kald x 500');
  // Beløbsgrænsen: ingen flere kald.
  sent = null;
  run('app.coach.aiAt = 0; app.cfg.aiLiveMaxUsd = 0.02;');
  run('runLiveCoach')(live1);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(sent, null, 'stopper ved beløbsgrænsen');
  assert.strictEqual(run('app.coach.aiCapped'), true);
  // Slået fra: ingen kald.
  run('app.cfg.aiLiveCoach = false; app.cfg.aiLiveMaxUsd = 1; app.coach.aiAt = 0;');
  run('runLiveCoach')(live1);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(sent, null);
  run('app.cfg.liveCoach = false; app.coach = null;');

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
