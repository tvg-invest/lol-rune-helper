// Sender præcis de samme kampdata som en tidligere kørsel til en anden model ved udvalgte tidspunkter.
// node replay.js <sim.json> <model> <t1,t2,...> [--max 0.3]
const fs = require('fs'), path = require('path'), os = require('os');
const { createRequire } = require('module');
const W = path.join(__dirname, '..', '..');
const req = createRequire(W + '/lol-helper.js');
const mod = req('@anthropic-ai/sdk'); const Anthropic = mod.default || mod;
const [file, model, ts] = process.argv.slice(2);
const max = Number(process.argv[process.argv.indexOf('--max') + 1]) || 0.3;
const sysFile = process.argv.includes('--system') ? process.argv[process.argv.indexOf('--system') + 1] : null;
const o = JSON.parse(fs.readFileSync(file, 'utf8'));
const src = fs.readFileSync(W + '/lol-helper.js', 'utf8');
const schema = eval('(' + /const AI_LIVE_SCHEMA = (\{[\s\S]*?\n\});/.exec(src)[1] + ')');
const P = { 'claude-opus-5-5': [4, 20, 0.05], 'claude-sonnet-5-5': [2, 10, 0.05], 'claude-haiku-5-5': [0.1, 0.5, 0.1] }[model];
const client = new Anthropic({ apiKey: fs.readFileSync(process.env.SIM_KEY_FILE || path.join(__dirname, '.key'), 'utf8').trim() });
const sysText = sysFile ? JSON.parse(fs.readFileSync(sysFile, 'utf8')) : o.system;
(async () => {
  let usd = 0; const res = [];
  for (const t of ts.split(',').map(Number)) {
    const s = o.steps.find((x) => x.t === t && x.state);
    if (!s) { console.log('intet kald ved', t); continue; }
    if (usd >= max) { console.log('beløbsgrænse nået'); break; }
    const system = sysText.map((text) => ({ type: 'text', text })); system[system.length - 1].cache_control = { type: 'ephemeral' };
    const t0 = Date.now();
    const m = await client.beta.messages.create({ model, max_tokens: 4000, ...(model.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
      thinking: { type: 'adaptive' }, output_config: { effort: 'low', format: { type: 'json_schema', schema } }, system,
      messages: [{ role: 'user', content: JSON.stringify(s.state) }] });
    const u = m.usage; const c = ((u.input_tokens || 0) * P[0] + (u.cache_creation_input_tokens || 0) * P[0] * 1.25 + (u.cache_read_input_tokens || 0) * P[0] * P[2] + (u.output_tokens || 0) * P[1]) / 1e6;
    usd += c;
    let ans; try { ans = JSON.parse(m.content.filter((b) => b.type === 'text').map((b) => b.text).join('')); } catch { ans = { error: m.stop_reason }; }
    res.push({ t, ans, usage: u, usd: c, ms: Date.now() - t0 });
  }
  const outFile = file.replace('.json', `-replay-${model}${sysFile ? '-' + path.basename(sysFile, '.json') : ''}.json`);
  fs.writeFileSync(outFile, JSON.stringify({ usd, res }, null, 1));
  console.log(`${res.length} kald, $${usd.toFixed(4)} -> ${outFile}`);
})().catch((e) => { console.error('FEJL', e.message); process.exit(1); });
