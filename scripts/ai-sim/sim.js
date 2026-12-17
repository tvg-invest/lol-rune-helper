// Afspiller en rigtig kamp (klientens match + timeline) gennem live-coachen og AI live-coachen, 10 sek. ad gangen.
// Brug: node sim.js <gameId> [--dry] [--model claude-opus-5-5] [--out fil.json] [--every 10]
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const { createRequire } = require('module');
const W = path.join(__dirname, '..', '..');
const D = process.env.SIM_DIR || path.join(__dirname, 'data');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const gameId = args[0], DRY = args.includes('--dry'), MODEL = opt('--model', 'claude-opus-5-5'), STEP = Number(opt('--every', 10));
const SRC = opt('--src', W + '/lol-helper.js');
const rd = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const game = rd(`${D}/game-${gameId}.json`), tl = rd(`${D}/timeline-${gameId}.json`), hist = rd(`${D}/history.json`);
const hg = hist.games.find((g) => String(g.gameId) === String(gameId));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lrh-sim-'));
fs.copyFileSync(`${D}/history.json`, path.join(tmp, 'history.json'));
process.env.LOL_HELPER_HISTORY = path.join(tmp, 'history.json');
process.env.LOL_HELPER_CONFIG = path.join(tmp, 'config.json');
const src = fs.readFileSync(SRC, 'utf8');
const ctx = vm.createContext({ require: createRequire(W + '/lol-helper.js'), process, console: { log() {}, error() {}, warn() {} }, Buffer, URL, fetch, AbortSignal,
  setTimeout, clearTimeout, setInterval, clearInterval, __dirname: W, __filename: W + '/lol-helper.js' });
vm.runInContext(src.slice(0, src.lastIndexOf('\nmain().catch(')), ctx, { filename: 'lol-helper.js' });
const run = (c) => vm.runInContext(c, ctx);

(async () => {
  await run('loadStaticData()');
  const key = DRY ? 'sk-dry' : fs.readFileSync(process.env.SIM_KEY_FILE || path.join(__dirname, '.key'), 'utf8').trim();
  run(`app.cfg = { ...DEFAULT_CONFIG, liveCoach: true, aiLiveCoach: true, aiLiveMaxUsd: ${Number(opt("--max", 1.2))}, voice: false, coach: true, aiLiveModel: ${JSON.stringify(MODEL)} }; broadcast = () => {}; speak = () => false;`);
  ctx.__key = key;
  run('app.cfg.anthropicApiKey = __key;');
  ctx.__log = [];
  ctx.__dry = DRY;
  run(`{ const orig = makeAiClient; makeAiClient = () => {
    if (__dry) return { Anthropic: {}, client: { beta: { messages: { create: async (p) => { __log.push({ p, m: null }); return { model: p.model, stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: '{"skip":true,"say":"","why":"","urgent":false}' }] }; } } } } };
    const r = orig(); const real = r.client.beta.messages;
    return { Anthropic: r.Anthropic, client: { beta: { messages: { create: async (p) => { const t0 = Date.now(); const m = await real.create(p); __log.push({ p, m, ms: Date.now() - t0 }); return m; } } } } };
  }; }`);

  // --- Kampen -> Live Client Data (allgamedata) på tid t ---
  const champs = run('dd.champions');
  const ids = Object.fromEntries(game.participantIdentities.map((x) => [x.participantId, x.player]));
  const acct = (hg?.account || '').split('#')[0].toLowerCase();
  const meP = game.participants.find((p) => (ids[p.participantId].gameName || '').toLowerCase() === acct) || game.participants.find((p) => p.championId === hg?.championId);
  const sideOf = (teamId) => (teamId === 100 ? 'ORDER' : 'CHAOS');
  const riot = (pid) => `P${pid}#SIM`;
  // Roller: Smite = jungle; ellers hvor de stod minut 3-8 (top / mid / bot), og i bot har ADC flest minions.
  const pos = {};
  const where = (pid) => {
    const votes = { TOP: 0, MIDDLE: 0, BOTTOM: 0 };
    for (const f of tl.frames.slice(3, 9)) { const p = f.participantFrames[pid]?.position; if (!p) continue;
      const d = p.x - p.y; if (Math.abs(d) < 3500 && p.x > 3000 && p.x < 12000) votes.MIDDLE++; else if (d < 0) votes.TOP++; else votes.BOTTOM++; }
    return Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0];
  };
  for (const team of [100, 200]) {
    const ps = game.participants.filter((p) => p.teamId === team);
    for (const p of ps) if (p.spell1Id === 11 || p.spell2Id === 11) pos[p.participantId] = 'JUNGLE';
    for (const p of ps) if (!pos[p.participantId]) pos[p.participantId] = where(p.participantId);
    const bots = ps.filter((p) => pos[p.participantId] === 'BOTTOM').sort((a, b) => (tl.frames[8]?.participantFrames[b.participantId]?.minionsKilled || 0) - (tl.frames[8]?.participantFrames[a.participantId]?.minionsKilled || 0));
    bots.slice(1).forEach((p) => { pos[p.participantId] = 'UTILITY'; });
  }
  if (hg?.position) pos[meP.participantId] = hg.position;
  const evs = tl.frames.flatMap((f) => f.events).sort((a, b) => a.timestamp - b.timestamp);
  const LANE = { TOP_LANE: 'L', MID_LANE: 'C', BOT_LANE: 'R' };
  const TOWER = { OUTER_TURRET: '03', INNER_TURRET: '02', BASE_TURRET: '01', NEXUS_TURRET: '04' };
  const DRAGON = { AIR_DRAGON: 'Air', FIRE_DRAGON: 'Fire', EARTH_DRAGON: 'Earth', WATER_DRAGON: 'Water', CHEMTECH_DRAGON: 'Chemtech', HEXTECH_DRAGON: 'Hextech', ELDER_DRAGON: 'Elder' };
  const liveEvents = [{ EventID: 0, EventName: 'GameStart', EventTime: 0 }, { EventID: 1, EventName: 'MinionsSpawning', EventTime: 65 }];
  for (const e of evs) {
    const t = e.timestamp / 1000; const base = { EventID: liveEvents.length, EventTime: t };
    if (e.type === 'CHAMPION_KILL') liveEvents.push({ ...base, EventName: 'ChampionKill', KillerName: e.killerId ? riot(e.killerId) : 'Turret_T0_X', VictimName: riot(e.victimId), Assisters: (e.assistingParticipantIds || []).map(riot) });
    else if (e.type === 'ELITE_MONSTER_KILL') {
      const n = { DRAGON: 'DragonKill', BARON_NASHOR: 'BaronKill', RIFTHERALD: 'HeraldKill', HORDE: 'HordeKill', ATAKHAN: 'AtakhanKill' }[e.monsterType];
      if (n) liveEvents.push({ ...base, EventName: n, KillerName: e.killerId ? riot(e.killerId) : '', Assisters: (e.assistingParticipantIds || []).map(riot), ...(n === 'DragonKill' ? { DragonType: DRAGON[e.monsterSubType] || 'Fire', Stolen: 'False' } : {}) });
    } else if (e.type === 'BUILDING_KILL') {
      const owner = e.teamId === 100 ? 1 : 2;
      if (e.buildingType === 'TOWER_BUILDING') liveEvents.push({ ...base, EventName: 'TurretKilled', TurretKilled: `Turret_T${owner}_${LANE[e.laneType] || 'C'}_${TOWER[e.towerType] || '03'}_A`, KillerName: e.killerId ? riot(e.killerId) : 'Minion', Assisters: (e.assistingParticipantIds || []).map(riot) });
      else liveEvents.push({ ...base, EventName: 'InhibKilled', InhibKilled: `Barracks_T${owner}_${LANE[e.laneType] || 'C'}1`, KillerName: e.killerId ? riot(e.killerId) : 'Minion', Assisters: (e.assistingParticipantIds || []).map(riot) });
    }
  }
  // Dødstid (omtrent): grundtid efter level, +lidt efter 15 min.
  const BRW = [10, 10, 12, 12, 14, 16, 20, 25, 28, 32.5, 35, 37.5, 40, 42.5, 45, 47.5, 50, 52.5];
  const frameAt = (t) => tl.frames[Math.min(tl.frames.length - 1, Math.max(0, Math.floor(t / 60)))];
  const items = run('dd.items');
  // Items midt i kampen findes ikke i timelinen: slut-items fyldes på i rækkefølge, til de koster det spilleren havde brugt.
  const itemsAt = (p, spent) => { const out = []; let sum = 0;
    for (let i = 0; i <= 5; i++) { const id = p.stats[`item${i}`]; if (!id) continue; const g = items[id]?.gold || 0; if (sum + g <= spent) { out.push({ itemID: id, count: 1 }); sum += g; } }
    const trinket = p.stats.item6; if (trinket) out.push({ itemID: trinket, count: 1 }); return out; };
  const SPELL = { 4: 'Flash', 11: 'Smite', 14: 'Ignite', 12: 'Teleport', 7: 'Heal', 6: 'Ghost', 3: 'Exhaust', 21: 'Barrier', 1: 'Cleanse' };
  const dataAt = (t) => {
    const f = frameAt(t);
    const done = liveEvents.filter((e) => e.EventTime <= t);
    const allPlayers = game.participants.map((p) => {
      const pid = p.participantId, pf = f.participantFrames[pid] || {};
      const k = done.filter((e) => e.EventName === 'ChampionKill' && e.KillerName === riot(pid)).length;
      const d = done.filter((e) => e.EventName === 'ChampionKill' && e.VictimName === riot(pid));
      const a = done.filter((e) => e.EventName === 'ChampionKill' && (e.Assisters || []).includes(riot(pid))).length;
      const lastDeath = d[d.length - 1];
      const lvl = pf.level || 1;
      const timer = lastDeath ? BRW[lvl - 1] * (1 + Math.max(0, Math.min(0.5, (lastDeath.EventTime - 900) / 1800 * 0.5))) : 0;
      const respawn = lastDeath ? Math.max(0, lastDeath.EventTime + timer - t) : 0;
      const c = champs[String(p.championId)];
      return { riotId: riot(pid), riotIdGameName: `P${pid}`, riotIdTagLine: 'SIM', summonerName: riot(pid), championName: c?.name || '?', rawChampionName: `game_character_displayname_${c?.id || ''}`,
        team: sideOf(p.teamId), position: pos[pid], level: lvl, isBot: false, isDead: respawn > 0, respawnTimer: respawn,
        scores: { kills: k, deaths: d.length, assists: a, creepScore: (pf.minionsKilled || 0) + (pf.jungleMinionsKilled || 0), wardScore: 0 },
        items: itemsAt(p, Math.max(0, (pf.totalGold || 0) - (pf.currentGold || 0))),
        summonerSpells: { summonerSpellOne: { displayName: SPELL[p.spell1Id] || '', rawDisplayName: SPELL[p.spell1Id] || '' }, summonerSpellTwo: { displayName: SPELL[p.spell2Id] || '', rawDisplayName: SPELL[p.spell2Id] || '' } } };
    });
    const mf = f.participantFrames[meP.participantId] || {};
    return { activePlayer: { riotId: riot(meP.participantId), summonerName: riot(meP.participantId), currentGold: mf.currentGold || 0, level: mf.level || 1 },
      allPlayers, events: { Events: done }, gameData: { gameTime: t, gameMode: 'CLASSIC', mapNumber: 11 } };
  };

  // --- Afspil ---
  const out = { gameId, model: MODEL, dry: DRY, me: champs[String(meP.championId)]?.name, position: pos[meP.participantId], result: hg?.result, duration: game.gameDuration, steps: [] };
  let simNow = 1e12; ctx.__now = () => simNow; run('Date.now = () => __now();');
  run('app.coach = null; app.live = null;');
  for (let t = 60; t <= game.gameDuration; t += STEP) {
    simNow += STEP * 1000;
    const L = run('analyzeLive')(dataAt(t), null);
    if (!L) throw new Error('analyzeLive gav intet (fandt ikke mig)');
    run('(L) => { app.live = L; }')(L);
    const before = ctx.__log.length;
    run('runLiveCoach')(L);
    while (run('app.coach && app.coach.aiBusy')) await new Promise((r) => setTimeout(r, 50));
    const calls = run('app.coach ? app.coach.calls.map((x) => ({ key: x.key, text: x.text })) : []');
    const asked = ctx.__log.length > before ? ctx.__log[ctx.__log.length - 1] : null;
    let ans = null;
    if (asked?.m) { try { ans = JSON.parse(asked.m.content.filter((b) => b.type === 'text').map((b) => b.text).join('')); } catch { ans = { error: asked.m.stop_reason }; } }
    out.steps.push({ t, rules: calls.filter((x) => x.key !== 'ai').slice(0, 3).map((x) => x.text), asked: Boolean(asked), ans, usage: asked?.m?.usage || null, ms: asked?.ms || null,
      state: asked ? JSON.parse(asked.p.messages[0].content) : null });
  }
  out.calls = ctx.__log.length;
  out.usd = run('app.coach ? app.coach.aiUsd : 0');
  out.tok = run('app.coach ? app.coach.aiTok : null');
  out.system = ctx.__log[0]?.p.system.map((b) => b.text);
  const file = opt('--out', `${D}/sim-${gameId}-${MODEL}${DRY ? '-dry' : ''}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`${out.me} ${out.position} ${out.result} ${Math.round(out.duration / 60)} min: ${out.calls} kald, $${out.usd.toFixed(3)} -> ${file}`);
})().catch((e) => { console.error('FEJL', e); process.exit(1); });
