'use strict';
// Guide-builds (Nidalee): valg ud fra modstandernes klasser, købsråd i guidens rækkefølge, og at du kan skifte selv.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const file = path.join(__dirname, '..', 'lol-helper.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lrh-guide-'));
process.env.LOL_HELPER_CONFIG = path.join(tmp, 'config.json');
process.env.LOL_HELPER_HISTORY = path.join(tmp, 'h.json');
process.env.LOL_HELPER_CACHE = path.join(tmp, 'cache');
const src = fs.readFileSync(file, 'utf8');
const ctx = vm.createContext({ require: createRequire(file), process, console: { log() {}, error() {}, warn() {} }, Buffer, URL, fetch, AbortSignal, setTimeout, clearTimeout, setInterval, clearInterval, __dirname: path.dirname(file), __filename: file });
vm.runInContext(src.slice(0, src.lastIndexOf('\nmain().catch(')), ctx);
const run = (c) => vm.runInContext(c, ctx);
(async () => {
  await run('loadStaticData()');
  run('app.cfg = { ...DEFAULT_CONFIG };');
  const id = (n) => { const k = run('Object.keys(dd.champions)').find((x) => run('dd').champions[x].id === n); assert(k, n); return k; };
  const nida = id('Nidalee');
  const team = (...n) => n.map(id);
  const guideFor = run('guideFor');
  const me = (itemIds = [], x = {}) => ({ itemIds, kills: 0, deaths: 0, assists: 0, dmg: { ad: 0.1, ap: 0.9 }, slotsUsed: itemIds.length, ...x });
  const reset = () => run('app.guideAuto = null; app.guideChoice = null;');
  for (const b of Object.values(run('GUIDE_BUILDS')).flat()) {
    assert.strictEqual(b.items.length, 6); assert.strictEqual(new Set(b.items).size, 6);
    for (const i of b.items) { const it = run('dd').items[i]; assert(it && it.purchasable && it.maps[11] !== false && run('isCompleted')(it), `${b.name}: ${i}`); }
  }
  // Tobias' kamp 30/12: Teemo, Xin Zhao, Diana, Fiora, Rumble
  const dive = team('Teemo', 'XinZhao', 'Diana', 'Fiora', 'Rumble');
  const g = guideFor(nida, dive);
  assert.strictEqual(g.key, 'regular'); assert.deepStrictEqual([...g.items], ['6655', '6653', '3020', '3157', '3137', '3089'], "Zhonya's før Cryptbloom");
  assert.strictEqual(guideFor(nida, team('Ornn', 'Sejuani', 'Ahri', 'Jinx', 'Lulu')).key, 'tanky');
  const soft = team('Teemo', 'Zed', 'Ahri', 'Jinx', 'Lulu');
  assert.strictEqual(guideFor(nida, soft).key, 'poke');
  assert.strictEqual(guideFor(nida, soft, me([], { kills: 4 })).key, 'snowball'); reset();
  assert.strictEqual(guideFor(nida, team('Ornn')).key, 'regular', 'for få kendte');
  assert.strictEqual(guideFor(nida, dive, null, 12), null, 'ikke i ARAM'); assert.strictEqual(guideFor(id('Ahri'), dive), null);
  // Intet skift væk fra det du har bygget
  assert.strictEqual(guideFor(nida, soft, me(['6655'])).key, 'poke'); assert.strictEqual(guideFor(nida, soft, me(['6655'], { kills: 9 })).key, 'poke'); reset();
  assert.strictEqual(guideFor(nida, dive, me(['3100'])).key, 'chill', 'Lich Bane købt: buildet det passer i'); reset();
  // Købsråd
  const none = { fed: [], healers: [], armorStackers: [], mrStackers: [], adShare: 0.5, apShare: 0.5 };
  const build = { core_items: [{ ids: ['3100', '3020', '3089'], play: 1000, win: 500, pick_rate: 0.9 }], last_items: [{ ids: ['3135'], pick_rate: 0.3 }], boots: [{ ids: ['3020'], pick_rate: 0.9 }] };
  const adv = (items, gold = 0, enemy = none) => run('liveAdvice')(build, me(items), enemy, gold, 11, { guide: guideFor(nida, dive, me(items)) });
  assert.deepStrictEqual([...adv([])].map((a) => a.id), ['6655', '6653', '3020']); assert.strictEqual(adv([])[0].reasons[0], 'Next in your Regular build'); assert.strictEqual(adv([])[0].quiet, false);
  assert.strictEqual(adv(['6655'])[0].id, '6653'); assert.strictEqual(adv(['6655', '6653', '3020'])[0].id, '3157');
  assert(!adv([]).some((a) => a.id === '3100'), "OP.GG's Lich Bane blander sig ikke");
  assert.strictEqual(run('liveAdvice')(build, me([]), none, 0, 11, {})[0].id, '3100', 'uden guide som før');
  // Eget valg + butikken
  run(`app.guideChoice = { champ: '${nida}', key: 'sustain' };`);
  assert.deepStrictEqual([guideFor(nida, dive).key, guideFor(nida, dive).auto], ['sustain', 'regular']); reset();
  ctx.b = { ...build, starter_items: [], runes: [], rune_pages: [], summoner_spells: [], skills: [], skill_masteries: [] }; ctx.e = dive; ctx.n = Number(nida);
  const types = [...run("recommend(b, app.cfg, e, null, 11, n).blocks.map((x) => x.type)")];
  assert.strictEqual(types.filter((t) => t.startsWith('Guide:')).length, 6); assert(/Regular build \(use this\)/.test(types.find((t) => t.startsWith('Guide:'))));
  assert(!run("recommend(b, app.cfg, e, null, 12, n).blocks").some((x) => x.type.startsWith('Guide:')));
  // Quinn: kun jungle
  const quinn = id('Quinn');
  for (const b of run('GUIDE_BUILDS').Quinn) { const p = b.items.flatMap((i) => run('dd').items[i].passives); assert.strictEqual(new Set(p).size, p.length, `${b.name}: samme passiv to gange`); }
  const jg = (items = [], x = {}) => me(items, { position: 'JUNGLE', dmg: { ad: 1, ap: 0 }, ...x });
  const mixed = team('Teemo', 'XinZhao', 'Ahri', 'Jinx', 'Ornn');
  assert.strictEqual(guideFor(quinn, mixed, jg()).key, 'edge'); reset();
  assert.strictEqual(guideFor(quinn, dive, jg()).key, 'safe'); reset();
  assert.strictEqual(guideFor(quinn, team('Ornn', 'Sejuani', 'Ahri', 'Jinx', 'Lulu'), jg()).key, 'pen'); reset();
  assert.strictEqual(guideFor(quinn, soft, jg([], { kills: 4 })).key, 'snowball'); reset();
  assert.strictEqual(guideFor(quinn, dive, me([], { position: 'TOP' })), null, 'ikke i top');
  assert.strictEqual(guideFor(quinn, dive, me([], { position: '', hasSmite: true })).key, 'safe'); reset();
  run("app.build = { position: 'TOP' }"); assert.strictEqual(guideFor(quinn, dive), null);
  run("app.build = { position: 'JUNGLE' }"); assert.strictEqual(guideFor(quinn, dive).key, 'safe');
  ctx.q = Number(quinn); const qt = run('recommend(b, app.cfg, e, null, 11, q).blocks').filter((x) => x.type.startsWith('Guide:'));
  assert.strictEqual(qt.length, 8); assert(/Safe build \(use this\)/.test(qt[0].type)); run('app.build = null');
  assert.strictEqual(run('liveAdvice')(build, jg(['6698', '3009']), none, 0, 11, { guide: guideFor(quinn, mixed, jg(['6698', '3009'])) })[0].id, '3814'); reset();
  // Evelynn
  const eve = id('Evelynn'); const calm = team('Teemo', 'XinZhao', 'Ahri', 'Jinx', 'Lulu');
  const ek = (enemies, items, x) => guideFor(eve, enemies, jg(items, x)).key;
  assert.strictEqual(ek(calm, []), 'standard'); assert.strictEqual(ek(calm, ['3100'], { kills: 4 }), 'ahead', 'skift efter Lich Bane');
  assert.strictEqual(ek(calm, ['3100'], { kills: 4, deaths: 3 }), 'ahead', 'holdes'); assert.strictEqual(ek(calm, ['3100'], { kills: 4, deaths: 5 }), 'standard');
  assert.strictEqual(ek(calm, ['3100', '3041'], { deaths: 5 }), 'ahead', "Mejai's købt"); reset();
  assert.strictEqual(ek(team('Ornn', 'Sejuani', 'Ahri', 'Jinx', 'Lulu'), []), 'mr'); reset();
  assert.strictEqual(ek(team('Ornn', 'Thresh', 'Lulu', 'Jinx', 'Ahri'), []), 'cc'); reset();
  assert.strictEqual(guideFor(eve, calm, me([], { position: 'MIDDLE' })), null);
  const ea = (items) => { const a = [...run('liveAdvice')(build, jg(items), none, 0, 11, { guide: guideFor(eve, calm, jg(items)) })].map((x) => x.id); reset(); return a; };
  assert.strictEqual(ea([])[0], '1082', 'Dark Seal først'); assert.strictEqual(ea(['1082'])[0], '3100'); assert(!ea(['1082']).includes('1082')); assert(!ea(['3100']).includes('1082')); assert.strictEqual(ea(['1082', '3100', '3020'])[0], '3089');
  ctx.gs = [[2, 1], [3, 1], [5, 1], [8, 0], [9, 1], [11, 0], [6, 0]].map(([deaths, w]) => ({ championId: Number(eve), gameMode: 'CLASSIC', deaths, result: w ? 'Sejr' : 'Nederlag' }));
  run('history.games = gs'); assert(/won 3 of 3 with 5 deaths or fewer, and 1 of 3 with 7/.test(run('guideOwnTip')(eve))); run('history.games = []'); assert.strictEqual(run('guideOwnTip')(eve), null);
  console.log('guide: alle tests bestået');
})().catch((e) => { console.error('FEJL:', e); process.exitCode = 1; }).finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
