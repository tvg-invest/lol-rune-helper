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
  for (const b of run('GUIDE_BUILDS').Nidalee) {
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
  console.log('guide: alle tests bestået');
})().catch((e) => { console.error('FEJL:', e); process.exitCode = 1; }).finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
