'use strict';
// Siden "Accounts": læsning af OP.GG-links/Riot ID, sortering efter rank, og at login-navnet aldrig forlader computeren.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const file = path.join(__dirname, '..', 'lol-helper.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lrh-acc-'));
process.env.LOL_HELPER_CONFIG = path.join(tmp, 'config.json');
process.env.LOL_HELPER_HISTORY = path.join(tmp, 'h.json');
process.env.LOL_HELPER_CACHE = path.join(tmp, 'cache');
const src = fs.readFileSync(file, 'utf8');
const ctx = vm.createContext({ require: createRequire(file), process, console: { log() {}, error() {}, warn() {} }, Buffer, URL, fetch, AbortSignal, setTimeout, clearTimeout, setInterval, clearInterval, __dirname: path.dirname(file), __filename: file });
vm.runInContext(src.slice(0, src.lastIndexOf('\nmain().catch(')), ctx);
const run = (c) => vm.runInContext(c, ctx);
const plain = (x) => JSON.parse(JSON.stringify(x));
(async () => {
  const parse = run('parseAccount');
  assert.deepStrictEqual(plain(parse('https://www.op.gg/summoners/euw/Some%20Name-TAG1')), { gameName: 'Some Name', tagLine: 'TAG1', region: 'EUW' });
  assert.deepStrictEqual(plain(parse('https://op.gg/da/lol/summoners/eune/A-B-123?x=1')), { gameName: 'A-B', tagLine: '123', region: 'EUNE' });
  assert.deepStrictEqual(plain(parse('Hej Æø#EUW', 'EUW')), { gameName: 'Hej Æø', tagLine: 'EUW', region: 'EUW' });
  for (const bad of ['', 'nonsense', '#EUW', 'https://op.gg/lol/summoners/euw/NoTag']) assert.throws(() => parse(bad, 'EUW'), bad);
  assert.throws(() => parse('A#B', 'XX'), /region/);
  ctx.sent = [];
  run(`dd.champions = { 1: { name: 'Annie', icon: '' }, 2: { name: 'Olaf', icon: '' } };
    app.cfg = { ...DEFAULT_CONFIG, accounts: [] };
    saveAccounts([{ gameName: 'Low', tagLine: '1', region: 'EUW', login: 'hemmelig', note: 'skin' }, { gameName: 'High', tagLine: '2', region: 'EUW' }, { gameName: 'Gone', tagLine: '3', region: 'EUW' }]);
    mcpCall = async (n, a) => { sent.push(a); if (a.game_name === 'Gone') throw new Error('x');
      const t = a.game_name === 'High' ? { tier: 'GOLD', division: 4, lp: 0 } : { tier: 'SILVER', division: 1, lp: 99 };
      return { data: { summoner: { level: 30, updated_at: '2026-12-27T00:00:00Z', league_stats: [{ game_type: 'SOLORANKED', tier_info: t, win: 6, lose: 4 }],
        previous_seasons: [{ season_id: 1, tier_info: { tier: 'BRONZE', division: 2 } }, { season_id: 9, tier_info: { tier: 'GOLD', division: 1 } }],
        ranked_most_champions: { my_champion_stats: [{ id: 1, play: 2, win: 1 }, { id: 2, play: 8, win: 5 }] } } } }; };`);
  const v = plain(await run('accountsView(true)')).accounts;
  assert.deepStrictEqual(v.map((x) => x.name), ['High#2', 'Low#1', 'Gone#3'], 'højeste rank først, fejl sidst');
  assert.strictEqual(v[1].solo.rank, 'Silver I');
  assert.strictEqual(v[1].solo.wr, 0.6);
  assert.strictEqual(v[1].login, 'hemmelig');
  assert.deepStrictEqual(v[1].previous, ['Gold I', 'Bronze II'], 'nyeste sæson først');
  assert.strictEqual(v[1].champs[0].games, 8);
  assert(v[2].error && !v[2].solo, 'en konto der ikke findes, får ingen gættede tal');
  assert(!JSON.stringify(await run('accountsView(false)')).includes('hemmelig'), 'login vises ikke på telefonen');
  assert(!/hemmelig|skin/.test(JSON.stringify(ctx.sent)), 'login og note sendes aldrig til OP.GG');
  assert.strictEqual(JSON.parse(fs.readFileSync(process.env.LOL_HELPER_CONFIG, 'utf8')).accounts.length, 3);
  // Logget ind: klientens rank går forud for OP.GG's.
  run(`app.me = { key: 'k', gameName: 'low', tagLine: '1', region: 'EUW' }; app.profile = { key: 'k', solo: { tier: 'PLATINUM', division: 'II', lp: 5, wins: 1, losses: 0 }, flex: null };`);
  const w = plain(await run('accountsView(true)')).accounts[0];
  assert(w.current && w.solo.rank === 'Platinum II' && w.solo.source === 'the client');
  console.log('accounts: alle tests bestået');
})().catch((e) => { console.error('FEJL:', e); process.exitCode = 1; }).finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
