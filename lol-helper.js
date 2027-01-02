#!/usr/bin/env node
'use strict';
// LoL Rune Helper - sætter runer, summoner spells og et item set automatisk,
// når du låser en champion i champion select. Virker på Windows og macOS.
// Under kampen læser den Riots Live Client Data API (kun det du også ser på TAB)
// og viser 2-3 begrundede købsforslag + scoreboard.
// Taler kun med League-klientens lokale API'er + OP.GG (builds) + Data Dragon (navne/ikoner).
// Viser det hele i et lokalt vindue (http://127.0.0.1:3399).

const https = require('https');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { randomUUID, randomBytes, createHash, timingSafeEqual } = require('crypto');

let sea = null;
try { sea = require('node:sea'); } catch {}
const IS_SEA = Boolean(sea?.isSea?.());
// Som færdig programfil ligger config.json ved siden af programmet.
const APP_DIR = IS_SEA ? path.dirname(process.execPath) : __dirname;

const PREFIX = 'Auto: ';
const CONFIG_PATH = process.env.LOL_HELPER_CONFIG || path.join(APP_DIR, 'config.json');
const DEFAULT_CONFIG = {
  region: 'GLOBAL',       // OP.GG-region: GLOBAL, EUW, EUNE, NA, KR ...
  buildChoice: 'smart',   // 'smart' = højeste win rate blandt populære builds, 'popular' = mest spillede
  setRunes: true,
  setSpells: true,
  flashKey: 'keep',       // 'keep' = Flash bliver på den tast, du allerede har den på. Ellers 'D' eller 'F'.
  setItemSet: true,
  adaptToEnemies: true,   // tilpas items/støvler til modstanderholdet
  liveAdvice: true,       // købsforslag + scoreboard under kampen
  voice: true,            // sig "Råd til ...", "Level op: Q", "Level 6" og færdige core-items højt (virker også i ægte fuldskærm)
  // Notifikationer om modstanderne: stemme/overlay når lane-modstanderen køber et item eller når level 6, "X er fed",
  // "har ult" og FED-mærket. OBS: Overwolfs regler for Riot-spil forbyder notifikationer om modstanderes power spikes.
  enemyAlerts: true,
  scouting: true,         // lane-modstanderen (og fjendens jungler) på OP.GG: kampe og win rate på championen denne sæson + rank
  enemyJungle: true,      // fjendens junglers mest spillede første clear (OP.GG) i champion select og de første 4 min
  matchReview: true,      // kampgennemgang efter kampen fra klientens timeline (kort, guldkurve, rute, items)
  patterns: true,         // dine mønstre på tværs af kampe (kun med mindst 10 kampe på champion + rolle)
  climbCheck: true,       // klatre-tjek: de kendte low elo-huller (dødsfald, vision, CS, objectives, tilt) målt i dine egne kampe
  coach: true,            // coach: 3-5 konkrete ændringer i din spillestil (drage, roams, ganks, sidelanes) målt i dine kampe - kun før/efter kampen
  obsClips: false,        // video af dine dødsfald via OBS' replay buffer (OBS 28+ med WebSocket slået til)
  obsPassword: '',        // OBS WebSocket-adgangskode (logges aldrig)
  obsPort: 4455,
  // Optag hele kampen med OBS: optagelsen startes når kampen starter og stoppes når den slutter. Afspilles i
  // kampgennemgangen med markører og AI-coachens råd på tidslinjen.
  recordGames: false,
  // Live-coach: direkte råd under kampen ("3 fjender er døde - tag Baron nu", "Lavt liv - gå tilbage"). OBS: Riots regler
  // for tredjepartsprogrammer forbyder programmer der "dictate player decisions" under kampen - din egen risiko.
  liveCoach: false,
  // AI live-coach (kræver liveCoach + API-nøgle): Claude ser kampens tilstand hvert minut og ved store hændelser og giver
  // ét råd som en Challenger-spiller. Koster penge pr. råd - stopper ved aiLiveMaxUsd (USD) pr. kamp.
  aiLiveCoach: false,
  aiLiveMaxUsd: 1,
  aiLiveEverySec: 90, // bruges ikke længere (1.45.0: kun hændelser, intet fast minut-kald) - beholdt så gamle config-filer er gyldige
  // Model til AI live-coachen: claude-opus-5-5 (bedst), claude-sonnet-5-5 (halv pris) eller claude-haiku-5-5 (billigst).
  aiLiveModel: 'claude-opus-5-5',
  // AI-coach (Claude) i kampgennemgangen: analyserer kampens data, når du klikker. Kræver en Anthropic API-nøgle
  // (anthropicApiKey eller miljøvariablen ANTHROPIC_API_KEY) og koster penge pr. analyse (anslået 5-20 cent - den præcise pris vises efter analysen).
  aiCoach: true,
  anthropicApiKey: '',    // logges aldrig og sendes aldrig til vinduet
  // "Se det i replayet": hop til øjeblikket i League's eget replay. Kræver EnableReplayApi=1 i League's game.cfg,
  // som programmet KUN sætter når du slår "Replay-spring" til i vinduet (med backup - samme knap slår det fra igen).
  replayJump: false,
  winEstimate: true,      // vinder-estimat når alle har låst (draft + din form), justeret med spillernes form i kampen; måles mod resultaterne
  objectiveCoach: true,   // objective-vagt: drage/voidgrubs/Herald/Baron-timere + stemme 1,5 min før, og "omsæt føringen" når du er foran
  wincons: true,          // wincons: hvem bærer hvert hold (champion select + live-status) og hvem der ikke må blive fed
  accounts: [],           // dine egne League-konti til siden "Accounts": { login, gameName, tagLine, region, note } - aldrig adgangskoder
  csGoal: 0,              // CS/min-mål: 0 = automatisk (stiger et halvt trin, når du klarer det i 3 af 5 ranked-kampe), ellers 5-10
  myRunes: {},            // dine egne rune-sider pr. champion-id (sættes i vinduet under "Mine runer") - bruges før OP.GG's
  championPool: true,     // "Din champion-pulje": win rate, form og mastery pr. champion i hver rolle + én linje i champion select
  openWindow: true,       // åbn vinduet i browseren ved start
  remoteAccess: false,    // true = vinduet kan åbnes fra telefonen via Tailscale med en hemmelig nøgle
  remoteLan: false,       // true = også via wifi/LAN (ukrypteret HTTP - nøglen kan aflyttes på delte netværk)
  remoteHosts: [],        // ekstra navne vinduet må åbnes på, fx et Tailscale MagicDNS-navn ("min-pc")
  autoUpdate: true,       // tjek for nye versioner (opdatering sker først når du klikker)
  port: 3399,
  pollMs: 1500,
};

const POSITION_MAP = { top: 'TOP', jungle: 'JUNGLE', middle: 'MID', bottom: 'ADC', utility: 'SUPPORT' };
const POSITIONS = ['TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'];
const SHARD_NAMES = { 5001: 'Health Scaling', 5005: 'Attack Speed', 5007: 'Ability Haste', 5008: 'Adaptive Force', 5010: 'Move Speed', 5011: 'Health', 5013: 'Tenacity & Slow Resist' };
// Champions med meget healing/sustain (Data Dragon-id). Bruges til at anbefale anti-heal.
const HEALERS = new Set(['Aatrox', 'Briar', 'DrMundo', 'Fiddlesticks', 'Fiora', 'Gwen', 'Illaoi', 'Irelia', 'Maokai', 'Milio', 'Nami', 'Olaf', 'Samira', 'Senna', 'Seraphine', 'Sona', 'Soraka', 'Swain', 'Sylas', 'Trundle', 'Vladimir', 'Volibear', 'Warwick', 'Yuumi', 'Zac', 'Viego', 'Belveth', 'Kayn', 'Nasus', 'Darius', 'Udyr', 'Renekton', 'Tryndamere']);
const BOOTS_ARMOR = 3047;
const BOOTS_MR = 3111;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const time = () => new Date().toTimeString().slice(0, 5);
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const logLines = [];
function log(msg) {
  const line = `[${time()}] ${msg}`;
  console.log(line);
  logLines.push(line);
  if (logLines.length > 60) logLines.shift();
  broadcast();
}

// Læs config.json som objekt. Notesblok/PowerShell kan gemme med BOM (U+FEFF), som JSON.parse ikke tåler.
// Kaster ved ugyldig JSON; ENOENT kastes videre, så kalderen kan skelne "ingen fil" fra "ødelagt fil".
function readConfigFile() {
  const obj = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('config.json must be a JSON object { ... }');
  return obj;
}

function loadConfig() {
  try {
    return { ...DEFAULT_CONFIG, ...readConfigFile() };
  } catch (e) {
    if (e.code !== 'ENOENT') log(`Could not read config.json (${e.message}) - using default settings.`);
    return { ...DEFAULT_CONFIG };
  }
}

// Gem én indstilling i config.json (resten af filen bevares).
// Kan filen ikke læses (fx en tastefejl), skrives intet - ellers ville resten af indstillingerne forsvinde.
function saveConfigValue(key, value) {
  let current = {};
  try {
    current = readConfigFile();
  } catch (e) {
    if (e.code !== 'ENOENT') {
      log(`Setting not saved: could not read config.json (${e.message}). Fix the file and it will be saved next time.`);
      return false;
    }
  }
  current[key] = value;
  try {
    fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(current, null, 2)}\n`);
    return true;
  } catch (e) {
    log(`Could not save the setting: ${e.message}`);
    return false;
  }
}

function readAsset(name) {
  return IS_SEA ? sea.getAsset(name, 'utf8') : fs.readFileSync(path.join(__dirname, name), 'utf8');
}

// ---------- Find League-klienten ----------

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 4 << 20 }, (err, out) => resolve(err ? '' : String(out)));
  });
}

function lockfileCandidates(cmdline) {
  const list = [];
  const dir = /--install-directory=(.+?)(?="|\s+"?--|$)/m.exec(cmdline);
  if (dir) list.push(path.join(dir[1].trim(), 'lockfile'));
  if (process.platform === 'win32') {
    for (const drive of ['C', 'D', 'E']) list.push(`${drive}:\\Riot Games\\League of Legends\\lockfile`);
  } else {
    list.push('/Applications/League of Legends.app/Contents/LoL/lockfile');
  }
  return list;
}

async function findClient() {
  // Test-hook: LOL_HELPER_LCU="http:PORT:PASSWORD" peger på en falsk klient.
  if (process.env.LOL_HELPER_LCU) {
    const [protocol, port, password] = process.env.LOL_HELPER_LCU.split(':');
    return { protocol, port: Number(port), password };
  }

  let cmdline;
  if (process.platform === 'win32') {
    // Lockfilen findes kun mens klienten kører og er gratis at læse - prøv den før PowerShell.
    // Den sidst fundne installationsmappe (fra PowerShell) prøves først, så en installation uden for C/D/E:\Riot Games også er gratis.
    const fromLockfile = readLockfile(lockfileCandidates(findClient.lastCmdline || ''));
    if (fromLockfile) { findClient.psWait = 0; return fromLockfile; }
    // PowerShell tager ~0,5 sek. CPU at starte. Kører League ikke, venter vi længere og længere
    // mellem forsøgene (15 -> 30 -> 60 -> 120 sek.), så programmet ikke bruger CPU hele dagen.
    const psWait = findClient.psWait || 15000;
    if (Date.now() - (findClient.lastPs || 0) < psWait) return null;
    findClient.lastPs = Date.now();
    cmdline = await run('powershell.exe', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"name='LeagueClientUx.exe'\" | Select-Object -ExpandProperty CommandLine"]);
    if (cmdline.trim()) {
      findClient.psWait = 0;
      findClient.lastCmdline = cmdline;
    } else {
      findClient.psWait = Math.min(psWait * 2, 120000);
    }
  } else {
    cmdline = (await run('ps', ['-A', '-ww', '-o', 'args'])).split('\n').filter((l) => l.includes('LeagueClientUx')).join('\n');
  }
  if (!cmdline.trim()) return null;

  const port = /--app-port=(\d+)/.exec(cmdline);
  const token = /--remoting-auth-token=([\w-]+)/.exec(cmdline);
  const installDir = /--install-directory=(.+?)(?="|\s+"?--|$)/m.exec(cmdline);
  if (port && token) return { protocol: 'https', port: Number(port[1]), password: token[1], dir: installDir ? installDir[1].trim() : null };

  return readLockfile(lockfileCandidates(cmdline));
}

// Kører processen med dette pid? (EPERM = den findes, men tilhører en anden bruger.)
function pidAlive(pid) {
  if (!(Number(pid) > 0)) return false;
  try { process.kill(Number(pid), 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// Lockfile-format: LeagueClient:<pid>:<port>:<password>:<protocol>
// En lockfil efter et nedbrud kan blive liggende: spring den over, hvis klientens pid ikke kører.
function readLockfile(files) {
  for (const file of files) {
    try {
      const [, pid, p, password, protocol] = fs.readFileSync(file, 'utf8').trim().split(':');
      if (Number(p) > 0 && password && (!(Number(pid) > 0) || pidAlive(pid))) return { protocol, port: Number(p), password, dir: path.dirname(file) };
    } catch {}
  }
  return null;
}

function lcu(client, method, urlPath, body) {
  const headers = { Authorization: 'Basic ' + Buffer.from(`riot:${client.password}`).toString('base64') };
  return localJson(client.protocol, client.port, method, urlPath, headers, body, 10000);
}

// Spillets Live Client Data API (port 2999) - kun tilgængelig mens en kamp kører.
const LIVE = (() => {
  const [protocol, port] = (process.env.LOL_HELPER_LIVE || 'https:2999').split(':');
  return { protocol, port: Number(port) };
})();
const liveGet = (urlPath) => localJson(LIVE.protocol, LIVE.port, 'GET', urlPath, {}, undefined, 3000);

function localJson(protocol, port, method, urlPath, extraHeaders, body, timeout) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = { Accept: 'application/json', ...extraHeaders };
    if (data) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(data);
    }
    const mod = protocol === 'http' ? http : https;
    // Klienten og spillet bruger selvsignerede certifikater på 127.0.0.1, derfor rejectUnauthorized: false.
    const req = mod.request({ host: '127.0.0.1', port, path: urlPath, method, headers, rejectUnauthorized: false, timeout }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => {
        if (res.statusCode >= 400) {
          return reject(Object.assign(new Error(`${method} ${urlPath} -> ${res.statusCode}: ${text.slice(0, 300)}`), { status: res.statusCode }));
        }
        try { resolve(text ? JSON.parse(text) : null); } catch { resolve(text); }
      });
    });
    req.on('timeout', () => req.destroy(new Error(`${method} ${urlPath} timeout`)));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// ---------- Statiske data (navne, ikoner) og builds ----------

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'lol-rune-helper' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
}

const dd = { version: '', champions: {}, championKeyById: {}, items: {}, runes: {}, spells: {} };

// Sidste hentede Data Dragon-data gemmes på disken, så programmet kan starte uden internet
// (fx autostart ved Windows-login før netværket er klar).
const DD_CACHE_FILE = () => path.join(CACHE_DIR, 'ddragon.json');

async function fetchStaticData() {
  try {
    const versions = await getJson('https://ddragon.leagueoflegends.com/api/versions.json');
    const base = `https://ddragon.leagueoflegends.com/cdn/${versions[0]}`;
    const [champs, items, styles, spells] = await Promise.all(
      ['champion', 'item', 'runesReforged', 'summoner'].map((f) => getJson(`${base}/data/en_US/${f}.json`)),
    );
    const raw = { versions, champs, items, styles, spells };
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(DD_CACHE_FILE(), JSON.stringify(raw));
    } catch {}
    return raw;
  } catch (e) {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(DD_CACHE_FILE(), 'utf8')); } catch {}
    if (!raw?.versions?.length || !raw.champs || !raw.items || !raw.styles || !raw.spells) throw e;
    if (!dd.version) log(`Data Dragon is not responding (${e.message}) - using saved data from patch ${raw.versions[0]}.`);
    return { ...raw, offline: true };
  }
}

async function loadStaticData() {
  const { versions, champs, items, styles, spells, offline } = await fetchStaticData();
  const [version] = versions;
  // Alt herunder er synkront: de gamle data skiftes ud på én gang (fjernede items/champions forsvinder også).
  dd.champions = {};
  dd.championKeyById = {};
  dd.items = {};
  dd.runes = {};
  dd.spells = {};
  dd.offline = Boolean(offline);
  dd.versions = versions.slice(0, 10);
  const base = `https://ddragon.leagueoflegends.com/cdn/${version}`;
  dd.version = version;
  for (const c of Object.values(champs.data)) {
    dd.champions[c.key] = { key: c.key, id: c.id, name: c.name, tags: c.tags, info: c.info, icon: `${base}/img/champion/${c.image.full}` };
    dd.championKeyById[c.id.toLowerCase()] = c.key;
  }
  for (const [id, it] of Object.entries(items.data)) {
    dd.items[id] = {
      name: it.name,
      tags: it.tags || [],
      // Riot kalder nu effekten "Wounds" (Thornmail, Chempunk, Bramble Vest siger ikke "Grievous Wounds").
      antiheal: /\bWounds\b/.test(it.description || ''),
      icon: `${base}/img/item/${id}.png`,
      gold: it.gold?.total || 0,
      sell: it.gold?.sell || 0,
      // Navngivne passiver ("Spellblade", "Lifeline", "Cleave" ...): to items med samme navn virker ikke sammen.
      passives: [...new Set([...(it.description || '').matchAll(/<passive>([^<]+)<\/passive>/g)].map((m) => m[1].trim()))],
      from: it.from || [],
      into: it.into || [],
      depth: it.depth || 1,
      stats: it.stats || {},
      purchasable: it.gold?.purchasable !== false,
      maps: it.maps || {},
    };
  }
  // Støvler = Boots-tag eller bygget af støvler (Gunmetal Greaves har ikke Boots-tagget).
  const bootsOf = (id, seen = new Set()) => {
    const it = dd.items[id];
    if (!it || seen.has(id)) return false;
    seen.add(id);
    return it.tags.includes('Boots') || it.from.some((c) => bootsOf(c, seen));
  };
  for (const id of Object.keys(dd.items)) dd.items[id].boots = bootsOf(id);
  dd.trees = styles.map((st) => ({ id: st.id, name: st.name, slots: st.slots.map((sl) => sl.runes.map((r) => r.id)) }));
  for (const style of styles) {
    dd.runes[style.id] = { name: style.name, icon: `https://ddragon.leagueoflegends.com/cdn/img/${style.icon}` };
    for (const slot of style.slots) {
      for (const r of slot.runes) dd.runes[r.id] = { name: r.name, icon: `https://ddragon.leagueoflegends.com/cdn/img/${r.icon}` };
    }
  }
  for (const [id, name] of Object.entries(SHARD_NAMES)) dd.runes[id] = { name, icon: null };
  for (const s of Object.values(spells.data)) dd.spells[s.key] = { name: s.name, icon: `${base}/img/spell/${s.image.full}` };
  return version;
}

// Start: prøv igen med stigende pause, indtil Data Dragon (eller den gemte kopi) kan læses.
async function loadStaticDataWithRetry() {
  for (let attempt = 1; ; attempt++) {
    try {
      return await loadStaticData();
    } catch (e) {
      // Kun netværksfejl prøves igen. En fejl i selve dataene/koden lukker programmet, så en ny version der
      // ikke virker bliver rullet tilbage af den gamle (og ikke hænger i "Venter på internet").
      const network = ['AbortError', 'TimeoutError'].includes(e.name) || Boolean(e.cause?.code)
        || /fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|socket|-> \d{3}/i.test(e.message);
      if (!network) throw e;
      const waitS = Math.min(5 * attempt, 60);
      if (attempt === 1) log(`  ${e.message}`);
      setStatus(`Waiting for internet (Data Dragon not responding) - retrying in ${waitS} sec.`);
      await sleep(waitS * 1000);
    }
  }
}

// Programmet kan køre i dagevis: tjek jævnligt om Data Dragon har en ny patch (og kom online efter en offline-start).
async function refreshStaticData() {
  try {
    const [latest] = await getJson('https://ddragon.leagueoflegends.com/api/versions.json');
    if (latest === dd.version && !dd.offline) return;
    const before = dd.version;
    await loadStaticData();
    if (dd.version !== before) log(`Data Dragon updated: ${before} -> ${dd.version}.`);
    broadcast();
  } catch {}
}

const runeName = (id) => dd.runes[id]?.name || String(id);
const itemName = (id) => dd.items[id]?.name || String(id);
const spellName = (id) => dd.spells[id]?.name || String(id);

// Builds caches i hukommelsen og på disken i 6 timer: champion select bliver øjeblikkelig,
// og programmet kan køre i dagevis uden at hænge fast på en gammel patch.
const buildCache = new Map();
const CACHE_TTL = 6 * 3600 * 1000;
const CACHE_DIR = process.env.LOL_HELPER_CACHE || path.join(APP_DIR, 'cache');

// Højst 4 OP.GG-kald ad gangen (draft kan ellers sende 20+ på én gang).
let activeRequests = 0;
const requestQueue = [];
async function limited(fn) {
  // Pladsen overdrages direkte til den næste i køen, så et nyt kald ikke kan snige sig forbi (max 4).
  if (activeRequests >= 4) await new Promise((resolve) => requestQueue.push(resolve));
  else activeRequests++;
  try {
    return await fn();
  } finally {
    const next = requestQueue.shift();
    if (next) next();
    else activeRequests--;
  }
}

// Ryd udløbne builds i hukommelsen og gamle filer i cache-mappen (kører hver time).
function pruneCache() {
  for (const [key, hit] of buildCache) if (Date.now() - hit.at > (hit.ttl || CACHE_TTL)) buildCache.delete(key);
  try {
    for (const f of fs.readdirSync(CACHE_DIR)) {
      if (f === 'ddragon.json') continue; // offline-kopien af Data Dragon skal overleve
      const file = path.join(CACHE_DIR, f);
      if (Date.now() - fs.statSync(file).mtimeMs > 24 * 3600 * 1000) fs.rmSync(file, { force: true });
    }
  } catch {}
}

// Fælles cache for OP.GG-data: hukommelse + fil i cache-mappen, 6 timer.
// En fejl huskes i 15 sek. (så draften ikke hamrer løs på en OP.GG der fejler), og findes en ældre fil
// (op til 24 t, se pruneCache), bruges den hellere end ingenting.
const FAIL_TTL = 15 * 1000;
// ttl: hvor længe data er friske (standard 6 t; din egen profil kun 10 min).
function cachedJson(key, loader, ttl = CACHE_TTL) {
  const hit = buildCache.get(key);
  if (hit && Date.now() - hit.at < (hit.ttl || CACHE_TTL)) return hit.promise;
  const file = path.join(CACHE_DIR, `${key}.json`);
  let fileAt = 0;
  try { fileAt = fs.statSync(file).mtimeMs; } catch {}
  const fresh = fileAt > 0 && Date.now() - fileAt < ttl;
  // Data fra disken er så gamle som filen - ellers kunne de leve 6 t mere i hukommelsen.
  const entry = { promise: null, at: fresh ? fileAt : Date.now(), ttl };
  const expireSoon = () => { entry.at = Date.now() - ttl + FAIL_TTL; };
  entry.promise = (async () => {
    if (fresh) {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { entry.at = Date.now(); }
    }
    let data;
    try {
      data = await limited(loader);
    } catch (e) {
      if (fileAt) {
        try {
          const stale = JSON.parse(fs.readFileSync(file, 'utf8'));
          expireSoon(); // prøv nettet igen om lidt
          return stale;
        } catch {}
      }
      throw e;
    }
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data));
    } catch {}
    return data;
  })().catch((err) => {
    expireSoon();
    throw err;
  });
  buildCache.set(key, entry);
  return entry.promise;
}

// I starten af en ny patch har OP.GG næsten ingen kampe (fx 280 i stedet for 80.000).
// Så bruges den forrige patch, indtil den nye har nok data.
const THIN_PATCH_GAMES = 20000;

// Forrige patch ud fra Data Dragons versionsliste: "16.21" -> "16.20".
// Kun når OP.GG's version er den nyeste i Data Dragon - halter OP.GG bagefter, er dens patch ikke ny.
function previousPatch(version) {
  const majorMinor = (v) => String(v || '').split('.').slice(0, 2).join('.');
  const current = majorMinor(version);
  const list = [...new Set((dd.versions || []).map(majorMinor).filter((v) => /^\d+\.\d+$/.test(v)))];
  return current && list[0] === current && list[1] ? list[1] : null;
}

function fetchBuild(region, mode, championId, position, target) {
  const key = `${region}_${mode}_${championId}_${position}${target ? `_vs${target}` : ''}`;
  return cachedJson(key, async () => {
    const url = `https://lol-api-champion.op.gg/api/${region}/champions/${mode}/${championId}/${position}` +
      (target ? `?target_champion=${target}` : '');
    const j = await getJson(url);
    // Ukendt format (OP.GG har ændret sig): fejl i stedet for at cache et tomt build i 6 timer.
    if (!j?.data?.summary || !Array.isArray(j.data.rune_pages || j.data.runes)) throw new Error(`OP.GG: unexpected response from ${url}`);
    const data = { ...j.data, version: j.meta?.version };
    const games = data.summary.average_stats?.play;
    const prev = typeof games === 'number' && games < THIN_PATCH_GAMES ? previousPatch(j.meta?.version) : null;
    if (prev) {
      try {
        const p = await getJson(`${url}${url.includes('?') ? '&' : '?'}version=${prev}`);
        const prevGames = p.data?.summary?.average_stats?.play;
        if (p.data?.summary && typeof prevGames === 'number' && prevGames > 0 && prevGames >= games * 3) {
          return { ...p.data, version: p.meta?.version || prev, newestVersion: j.meta?.version, thinPatch: true };
        }
      } catch {} // forrige patch utilgængelig: brug de tynde data
    }
    return data;
  });
}

// OP.GG's matchup-guide (via deres offentlige MCP-tjeneste): tip-tekst + lane-/solo-kill-fordel + spillestil.
// Udokumenteret - fejler den, laves gameplanen bare uden.
const MCP_URL = process.env.LOL_HELPER_MCP || 'https://mcp-api.op.gg/mcp';
const GUIDE_POSITION = { TOP: 'top', JUNGLE: 'jungle', MID: 'mid', ADC: 'adc', SUPPORT: 'support' };
// "Kha'Zix" -> KHAZIX, "Dr. Mundo" -> DR_MUNDO, "Nunu & Willump" -> NUNU_WILLUMP
const mcpName = (name) => name.toUpperCase().replace(/['’.]/g, '').replace(/&/g, ' ').trim().replace(/\s+/g, '_');

function fetchMatchupGuide(myKey, oppKey, position) {
  const me = dd.champions[myKey];
  const opp = dd.champions[oppKey];
  const pos = GUIDE_POSITION[position];
  if (!me || !opp || !pos) return Promise.resolve(null);
  return cachedJson(`guide_${myKey}_vs${oppKey}_${pos}`, async () => {
    const res = await fetch(MCP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'lol-rune-helper' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'lol_get_lane_matchup_guide', arguments: { position: pos, my_champion: mcpName(me.name), opponent_champion: mcpName(opp.name) } },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const j = await res.json();
    if (j.error || j.result?.isError) throw new Error(`Matchup-guide: ${JSON.stringify(j.error || j.result.content?.[0]?.text).slice(0, 200)}`);
    const d = JSON.parse(j.result.content[0].text).data || {};
    // Antal kampe bag guiden (kun hvis OP.GG sender det) - så få kampe ikke vises som en dom.
    const spells = Array.isArray(d.summoner_spells) ? d.summoner_spells : null;
    return {
      games: spells ? spells.reduce((s, x) => s + (Number(x?.play) || 0), 0) : null,
      tip: d.opponent_champion_tip || '',
      laneAdvantage: d.lane_advantage_champion || null,
      soloKill: d.lane_solo_kill_advantage_champion || null,
      playStyle: d.recommended_play_style || null,
    };
  });
}

// Rollefordeling for alle champions i ét kald (OP.GG's champion-liste): id -> { TOP: 0.86, ... }.
// Mangler en champion i listen (eller fejler den), hentes championens eget build og rollerne læses derfra.
async function roleRates(cfg, ids) {
  let all = null;
  try {
    all = await cachedJson(`${cfg.region}_roles`, async () => {
      const j = await getJson(`https://lol-api-champion.op.gg/api/${cfg.region}/champions/ranked`);
      if (!Array.isArray(j?.data)) throw new Error('OP.GG: unexpected champion list');
      return Object.fromEntries(j.data.map((c) => [c.id, Object.fromEntries((c.positions || []).map((p) => [p.name, p.stats?.role_rate || 0]))]));
    });
  } catch {}
  return Object.fromEntries(await Promise.all(ids.map(async (id) => {
    if (all?.[id]) return [id, all[id]];
    try {
      const probe = await fetchBuild(cfg.region, 'ranked', id, 'MID');
      return [id, Object.fromEntries((probe.summary?.positions || []).map((p) => [p.name, p.stats?.role_rate || 0]))];
    } catch {
      return [id, {}];
    }
  })));
}

// Lane-modstanderen (et gæt): OP.GG's rollefordeling for hele modstanderholdet - hver modstander får
// én rolle, så summen af rollernes andel er størst (en flex-pick tager ikke to roller). Kræver mindst 25%.
async function laneOpponent(cfg, position, enemyIds) {
  if (!POSITIONS.includes(position) || !enemyIds.length) return null;
  const ids = enemyIds.slice(0, 5);
  const rates = await roleRates(cfg, ids);
  let best = { score: -1, roles: [] };
  const assign = (i, roles, score) => {
    if (i === ids.length) {
      if (score > best.score) best = { score, roles: [...roles] };
      return;
    }
    for (const pos of POSITIONS) {
      if (roles.includes(pos)) continue;
      roles.push(pos);
      assign(i + 1, roles, score + (rates[ids[i]]?.[pos] || 0));
      roles.pop();
    }
  };
  assign(0, [], 0);
  const i = best.roles.indexOf(position);
  return i !== -1 && (rates[ids[i]]?.[position] || 0) >= 0.25 ? ids[i] : null;
}

// ---------- Jungle-ruter (OP.GG jungle-paths) ----------
// Mest brugte første clear pr. side. Ligger som indlejret data i OP.GG's side (ingen JSON-API) -
// kan ændre sig uden varsel, så en fejl giver bare intet rutekort.
const OPGG_WEB = process.env.LOL_HELPER_OPGG_WEB || 'https://op.gg';
const CAMP_NAMES = { BLUE: 'Blue', RED: 'Red', GROMP: 'Gromp', WOLVES: 'Wolves', RAPTORS: 'Raptors', KRUG: 'Krugs' };
const ALL_CAMPS = Object.keys(CAMP_NAMES);
// Summoner's Rift: blå side (base nederst til venstre) har Blue/Gromp/Wolves på top-siden og Red/Raptors/Krugs på bot-siden.
// Rød side (base øverst til højre) er spejlet: Red/Raptors/Krugs på top-siden, Blue/Gromp/Wolves på bot-siden.
const TOP_SIDE_CAMPS = { BLUE: new Set(['BLUE', 'GROMP', 'WOLVES']), RED: new Set(['RED', 'RAPTORS', 'KRUG']) };

function parseJungleRoutes(html) {
  const text = html.replace(/\\"/g, '"');
  const out = {};
  for (const side of ['BLUE', 'RED']) {
    const prefix = `{"team_key":"${side}","routes":[`;
    const start = text.indexOf(prefix);
    if (start === -1) continue;
    // Læs rute-objekterne ét ad gangen fra listens start, og stop når listen slutter.
    const re = /\{"route":\[([^\]]*)\],"play":(\d+),"rank":(\d+)\},?/y;
    re.lastIndex = start + prefix.length;
    const routes = [];
    let m;
    while ((m = re.exec(text))) routes.push({ route: JSON.parse(`[${m[1]}]`), play: Number(m[2]) });
    const total = routes.reduce((s, r) => s + r.play, 0) || 1;
    if (routes.length) out[side] = routes.slice(0, 3).map((r) => ({ ...r, share: r.play / total }));
    // Hvilken side af kortet første clear starter og slutter på - over ALLE ruter der er en fuld clear af egen jungle
    // (alle 6 camps én gang). Ren kort-geometri, se TOP_SIDE_CAMPS.
    const full = routes.filter((r) => r.route.length === 6 && ALL_CAMPS.every((c) => r.route.includes(c)));
    const fullGames = full.reduce((s, r) => s + r.play, 0);
    if (fullGames > 0) {
      const top = TOP_SIDE_CAMPS[side];
      out.sides = out.sides || {};
      out.sides[side] = {
        games: fullGames,
        startTop: full.filter((r) => top.has(r.route[0])).reduce((s, r) => s + r.play, 0) / fullGames,
        endTop: full.filter((r) => top.has(r.route[5])).reduce((s, r) => s + r.play, 0) / fullGames,
      };
    }
  }
  // Hvor de starter (procent pr. side): "rate":{"team_key":"BLUE","blue":52,"red":17,"raptors":29}
  const rate = {};
  for (const m of text.matchAll(/"rate":\{"team_key":"(BLUE|RED)","blue":(\d+),"red":(\d+),"raptors":(\d+)\}/g)) {
    rate[m[1]] = { blue: Number(m[2]), red: Number(m[3]), raptors: Number(m[4]) };
  }
  if (Object.keys(rate).length) out.rate = rate;
  return out.BLUE || out.RED ? out : null;
}

function fetchJungleRoutes(championKey) {
  const champ = dd.champions[championKey];
  if (!champ) return Promise.resolve(null);
  return cachedJson(`jungle2_${championKey}`, async () => { // 2: med start/slut-side (v1.18)
    const res = await fetch(`${OPGG_WEB}/lol/champions/${champ.id.toLowerCase()}/jungle-paths/jungle`, {
      headers: { 'User-Agent': 'Mozilla/5.0 lol-rune-helper' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`Jungle paths: ${res.status}`);
    // Ingen ruter på siden: fejl (caches ikke), så der prøves igen senere.
    const routes = parseJungleRoutes(await res.text());
    if (!routes) throw Object.assign(new Error(`Jungle paths: no paths found for ${champ.name}`), { empty: true });
    return routes;
  });
}

function ensureJungleRoutes(championKey, position) {
  // Ikke jungle (fx rolle skiftet i vinduet): fjern et gammelt rutekort.
  if (position !== 'JUNGLE') {
    if (app.jungleKey || app.jungle) { app.jungle = null; app.jungleKey = null; broadcast(); }
    return;
  }
  if (app.jungleKey === championKey) return;
  if (app.jungleRetry?.key === championKey && Date.now() < app.jungleRetry.at) return;
  app.jungleKey = championKey;
  app.jungle = null;
  fetchJungleRoutes(championKey)
    .then((routes) => {
      if (app.jungleKey !== championKey) return;
      app.jungle = routes;
      app.jungleRetry = null;
      broadcast();
    })
    .catch((err) => {
      log(`  ${err.message}`);
      // Prøv igen senere i samme kamp: om 1 min ved netværksfejl, 10 min hvis siden ingen ruter havde.
      if (app.jungleKey === championKey) app.jungleKey = null;
      app.jungleRetry = { key: championKey, at: Date.now() + (err.empty ? 600000 : 60000) };
    });
}

// ---------- Fjendens jungler: første clear (OP.GG jungle-paths) ----------
// Kun det OP.GG's ruter siger (start- og slutside, top 3 ruter med andel) - ingen gættede tidspunkter.
// Champion select: jungleren gættes ud fra rollefordelingen (som lane-modstanderen), siden fra myTeam[].team
// (1 = blå, 2 = rød; fjenden er den anden). I kampen: position JUNGLE eller den eneste med Smite.

// Samme opslag laves ikke igen; fejlede det, prøves igen efter 1 min (stille - ingen fejltekst).
const ejDone = (key) => app.ejKey === key && !(app.ejFailAt && Date.now() - app.ejFailAt > 60000);

function setEnemyJungle(champKey, side, guessed, key) {
  app.ejKey = key;
  app.ejFailAt = 0;
  fetchJungleRoutes(champKey)
    .then((routes) => {
      if (app.ejKey !== key) return;
      app.enemyJungle = { key: String(champKey), side, guessed, routes };
      broadcast();
    })
    .catch(() => { if (app.ejKey === key) app.ejFailAt = Date.now(); });
}

function updateEnemyJungleSelect(session, me) {
  if (!app.cfg.enemyJungle) return;
  const enemyIds = (session.theirTeam || []).map((m) => m.championId).filter((id) => id > 0).sort((a, b) => a - b);
  const enemySide = me?.team === 1 ? 'RED' : me?.team === 2 ? 'BLUE' : null;
  const key = `select|${enemyIds.join(',')}|${enemySide}`;
  if (ejDone(key)) return;
  app.ejKey = key;
  app.ejFailAt = 0;
  if (!enemyIds.length) { if (app.enemyJungle) { app.enemyJungle = null; broadcast(); } return; }
  laneOpponent(app.cfg, 'JUNGLE', enemyIds)
    .then((jg) => {
      if (app.ejKey !== key) return;
      if (!jg) { if (app.enemyJungle) { app.enemyJungle = null; broadcast(); } return; }
      setEnemyJungle(String(jg), enemySide, true, key);
    })
    .catch(() => { if (app.ejKey === key) app.ejFailAt = Date.now(); });
}

function updateEnemyJungleLive(L) {
  if (!app.cfg.enemyJungle || L.gameTime >= 240) return;
  const smiters = L.enemies.filter((p) => p.hasSmite);
  const jg = L.enemies.find((p) => p.position === 'JUNGLE') || (smiters.length === 1 ? smiters[0] : null);
  const side = L.me.team === 'ORDER' ? 'RED' : 'BLUE';
  if (!jg?.champ) return;
  const key = `live|${jg.champ.key}|${side}`;
  if (ejDone(key)) return;
  // Samme champion som i champion select: behold kortet, men nu med sikker side og jungler.
  if (app.enemyJungle?.key === String(jg.champ.key)) {
    app.ejKey = key;
    app.enemyJungle = { ...app.enemyJungle, side, guessed: false };
    return;
  }
  setEnemyJungle(String(jg.champ.key), side, false, key);
}

const pct0 = (x) => `${Math.round(x * 100)}%`;
function enemyJungleView() {
  const ej = app.enemyJungle;
  if (!ej?.routes) return null;
  const champ = champView(ej.key);
  const sideName = { BLUE: 'blue side', RED: 'red side' };
  const sides = ej.side ? [ej.side] : ['BLUE', 'RED'].filter((s) => ej.routes[s]);
  const perSide = sides.map((side) => {
    const st = ej.routes.sides?.[side];
    let text = null;
    if (st) {
      const start = st.startTop >= 0.5 ? `starts top side in ${pct0(st.startTop)}` : `starts bot side in ${pct0(1 - st.startTop)}`;
      const end = st.endTop >= 0.5 ? `first clear ends top side in ${pct0(st.endTop)}` : `first clear ends bot side in ${pct0(1 - st.endTop)}`;
      text = `${champ.name} (${sideName[side]}): ${start} of games, ${end}`;
    }
    return {
      side,
      text,
      games: st?.games ?? null,
      routes: (ej.routes[side] || []).map((r) => ({ camps: r.route.map((c) => CAMP_NAMES[c] || c), share: r.share, games: r.play })),
    };
  }).filter((x) => x.text || x.routes.length);
  return perSide.length ? { champion: champ, guessed: ej.guessed, sides: perSide } : null;
}

// ---------- Spejder: lane-modstanderen og fjendens jungler på OP.GG ----------
// OP.GG's offentlige MCP-tjeneste (lol_get_summoner_profile): ranked-kampe pr. champion denne sæson + rank.
// Svaret er OP.GG's kompakte "class"-format (ikke JSON) - parseOpggText læser det. Fejler noget, vises intet.

// "class Summoner: game_name,tagline\n\nLolGetSummonerProfile(Data(Summoner(\"x\",\"y\")))" -> { data: { summoner: { game_name, tagline } } }
function parseOpggText(text) {
  const t = String(text || '').trim();
  if (t.startsWith('{')) return JSON.parse(t);
  const classes = {};
  const lines = t.split('\n');
  let i = 0;
  for (; i < lines.length; i++) {
    const m = /^class (\w+):\s*(.*)$/.exec(lines[i]);
    if (!m) { if (lines[i].trim()) break; continue; }
    classes[m[1]] = m[2].split(',').map((s) => s.trim()).filter(Boolean);
  }
  const src = lines.slice(i).join('\n');
  let p = 0;
  const fail = () => { throw new Error('OP.GG: unexpected response format'); };
  const ws = () => { while (p < src.length && /\s/.test(src[p])) p++; };
  const list = (end) => {
    const out = [];
    ws();
    if (src[p] === end) { p++; return out; }
    for (;;) {
      out.push(value());
      ws();
      if (src[p] === ',') { p++; continue; }
      if (src[p] === end) { p++; return out; }
      fail();
    }
  };
  const value = () => {
    ws();
    const c = src[p];
    if (c === '"') {
      const s = p;
      for (p++; p < src.length && src[p] !== '"'; p++) if (src[p] === '\\') p++;
      p++;
      try { return JSON.parse(src.slice(s, p)); } catch { return src.slice(s + 1, p - 1); }
    }
    if (c === '[') { p++; return list(']'); }
    const m = /^(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|[A-Za-z_]\w*)/.exec(src.slice(p, p + 80));
    if (!m) fail();
    p += m[1].length;
    if (/^-?\d/.test(m[1])) return Number(m[1]);
    if (m[1] === 'null') return null;
    if (m[1] === 'true') return true;
    if (m[1] === 'false') return false;
    ws();
    if (src[p] !== '(') fail();
    p++;
    const args = list(')');
    const fields = classes[m[1]] || [];
    return Object.fromEntries(args.map((a, k) => [fields[k] || String(k), a]));
  };
  const root = value();
  // Yderste klasse (fx LolGetSummonerProfile) har ét felt: data.
  return root;
}

// Klientens region -> OP.GG-region. Kun regioner OP.GG har; GLOBAL kan ikke slå spillere op.
const OPGG_REGIONS = new Set(['NA', 'EUW', 'EUNE', 'KR', 'JP', 'BR', 'LAN', 'LAS', 'OCE', 'TR', 'RU', 'ME', 'SG', 'TW', 'VN', 'PH', 'TH']);
const PLATFORM_REGION = { NA1: 'NA', EUW1: 'EUW', EUN1: 'EUNE', JP1: 'JP', BR1: 'BR', LA1: 'LAN', LA2: 'LAS', OC1: 'OCE', TR1: 'TR', ME1: 'ME', SG2: 'SG', TW2: 'TW', VN2: 'VN', PH2: 'PH', TH2: 'TH' };
const toOpggRegion = (r) => {
  const v = String(r || '').toUpperCase();
  return OPGG_REGIONS.has(v) ? v : PLATFORM_REGION[v] || null;
};

// Region til opslag af spillere: klientens region (/riotclient/region-locale), ellers config.region hvis det er en rigtig region.
async function summonerRegion() {
  if (app.summonerRegion) return app.summonerRegion;
  if (app.client) {
    try {
      const r = await lcu(app.client, 'GET', '/riotclient/region-locale');
      const reg = toOpggRegion(r?.region) || toOpggRegion(r?.webRegion);
      if (reg) { app.summonerRegion = reg; return reg; }
    } catch {}
  }
  return toOpggRegion(app.cfg.region);
}

const SCOUT_FIELDS = [
  'data.summoner.ranked_most_champions.my_champion_stats[].{id,play,win}',
  'data.summoner.ranked_most_champions.{game_type,play,season_id,win}',
  'data.summoner.league_stats[].tier_info.{division,lp,tier}',
  'data.summoner.league_stats[].{game_type,lose,win}',
  'data.summoner.{updated_at}',
];

async function mcpCall(name, args, timeout = 20000) {
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'lol-rune-helper' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(timeout),
  });
  const j = await res.json();
  if (j.error || j.result?.isError) throw new Error(`OP.GG (${name}): ${String(j.error?.message || j.result?.content?.[0]?.text || 'error').slice(0, 120)}`);
  return parseOpggText(j.result?.content?.[0]?.text);
}

// prefix/ttl: din egen profil caches for sig og kun 10 min (spejderen: 6 t).
function fetchSummonerScout(region, gameName, tagLine, { prefix = 'scout', ttl } = {}) {
  // Spillernavne ikke i filnavnet: kort hash.
  const id = createHash('sha1').update(`${region}|${gameName}#${tagLine}`.toLowerCase()).digest('hex').slice(0, 16);
  return cachedJson(`${prefix}_${id}`, async () => {
    const d = await mcpCall('lol_get_summoner_profile', { game_name: gameName, tag_line: tagLine, region, desired_output_fields: SCOUT_FIELDS });
    const s = d?.data?.summoner;
    if (!s || typeof s !== 'object') throw new Error('OP.GG: no player in the response');
    const r = s.ranked_most_champions;
    return {
      updatedAt: s.updated_at || null,
      tiers: (Array.isArray(s.league_stats) ? s.league_stats : []).map((x) => ({
        type: x.game_type, tier: x.tier_info?.tier || null, division: x.tier_info?.division ?? null, lp: x.tier_info?.lp ?? null, win: x.win ?? null, lose: x.lose ?? null,
      })),
      ranked: r && typeof r === 'object' ? {
        play: Number(r.play) || 0,
        win: Number(r.win) || 0,
        champs: (Array.isArray(r.my_champion_stats) ? r.my_champion_stats : []).map((c) => ({ id: String(c.id), play: Number(c.play) || 0, win: Number(c.win) || 0 })),
      } : null,
    };
  }, ttl);
}

const TIER_NAME = (t) => String(t).charAt(0) + String(t).slice(1).toLowerCase();
function rankText(tiers) {
  const solo = (tiers || []).find((t) => t.type === 'SOLORANKED' && t.tier);
  if (!solo) return null;
  const apex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(solo.tier);
  return apex ? `${TIER_NAME(solo.tier)} ${solo.lp ?? '?'} LP` : `${TIER_NAME(solo.tier)} ${solo.division ?? ''}`.trim();
}

// Tekst kun ud fra OP.GG's tal. Listen over mest spillede er afkortet (fx 10), så "ingen kampe på X" siges kun,
// når listens kampe tilsammen er alle spillerens ranked-kampe.
function scoutLines(s, champKey) {
  const name = dd.champions[champKey]?.name || '?';
  const r = s.ranked;
  const c = r?.champs.find((x) => x.id === String(champKey));
  let text;
  let voice = null;
  if (c && c.play > 0) {
    text = `${name}: ${c.play.toLocaleString('en-US')} ranked games, ${pct0(c.win / c.play)} WR this season` + (r.play ? ` (${pct0(c.play / r.play)} of the player's ranked games)` : '');
    voice = `${name}: ${c.play} games, ${Math.round((c.win / c.play) * 100)} percent win rate`;
  } else if (r && r.play > 0) {
    const listed = r.champs.reduce((sum, x) => sum + x.play, 0);
    if (listed === r.play) {
      text = `No ranked games on ${name} this season (${r.play.toLocaleString('en-US')} ranked games on other champions)`;
      voice = `No ranked games on ${name} this season`;
    } else {
      text = `${name} is not among the player's ${r.champs.length} most played in ranked this season (${r.play.toLocaleString('en-US')} ranked games total)`;
    }
  } else {
    text = `No ranked games this season according to OP.GG`;
  }
  const rank = rankText(s.tiers);
  let age = null;
  const at = Date.parse(s.updatedAt || '');
  if (at && Date.now() - at > 48 * 3600 * 1000) age = `OP.GG updated ${new Date(at).toLocaleDateString('en-US')}`;
  return { text, voice, rank, age };
}

// Én gang pr. spiller pr. kamp: lane-modstanderen og (hvis det er en anden) fjendens jungler.
function ensureScout(L) {
  const g = app.game;
  if (!app.cfg.scouting || !g || !L) return;
  if (!g.scout) g.scout = new Map();
  const smiters = L.enemies.filter((p) => p.hasSmite);
  const jg = L.enemies.find((p) => p.position === 'JUNGLE') || (smiters.length === 1 ? smiters[0] : null);
  const targets = [];
  if (L.matchup?.player) targets.push({ p: L.matchup.player, role: 'lane' });
  if (jg && jg !== L.matchup?.player) targets.push({ p: jg, role: 'jungle' });
  for (const { p, role } of targets) {
    if (!p.champ || !p.riot?.gameName || !p.riot?.tagLine || p.isBot || g.scout.has(p.key)) continue;
    const entry = { role, champKey: String(p.champ.key), status: 'loading', result: null };
    g.scout.set(p.key, entry);
    (async () => {
      const region = await summonerRegion();
      if (!region) { entry.status = 'none'; return; }
      const s = await fetchSummonerScout(region, p.riot.gameName, p.riot.tagLine);
      entry.result = scoutLines(s, entry.champKey);
      entry.status = 'ok';
      if (app.game === g) {
        log(`Scout: ${entry.result.text}${entry.result.rank ? ` · ${entry.result.rank}` : ''}`);
        // Kun i vinduet (aldrig højt): ikke noget man kan handle på midt i en clear.
        broadcast();
      }
    })().catch(() => { entry.status = 'none'; }); // stille: intet vises
  }
}

// Alle 10 spillere i kampen (OP.GG, samme opslag og cache som spejderen og vinder-estimatet): rank, sæsonens
// ranked-win rate og kampe/win rate på championen. Kun i selve kampen, hvor navnene står på scoreboardet -
// aldrig i champion select (der er modstandernes navne skjult).
const LIVE_ORDER = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
function ensurePlayers(L) {
  const g = app.game;
  if (!app.cfg.scouting || !g || !L) return;
  if (!g.players) g.players = new Map();
  for (const p of [...L.allies, ...L.enemies]) {
    // Dig selv slås ikke op her (din egen profil har sit eget kort).
    if (p === L.me || p.isBot || !p.champ || !p.riot?.gameName || !p.riot?.tagLine || g.players.has(p.key)) continue;
    const entry = { key: p.key, side: p.team === L.me.team ? 'ally' : 'enemy', me: p === L.me, champKey: String(p.champ.key), position: p.position || null,
      riot: `${p.riot.gameName}#${p.riot.tagLine}`, status: 'loading', data: null };
    g.players.set(p.key, entry);
    (async () => {
      const region = await summonerRegion();
      if (!region) { entry.status = 'none'; return; }
      entry.region = region;
      const sc = await fetchSummonerScout(region, p.riot.gameName, p.riot.tagLine);
      const solo = (sc.tiers || []).find((t) => t.type === 'SOLORANKED');
      const r = sc.ranked;
      const c = r?.champs.find((x) => x.id === entry.champKey);
      const listed = r ? r.champs.reduce((t, x) => t + x.play, 0) : 0;
      entry.data = {
        rank: rankText(sc.tiers),
        lp: solo?.tier ? solo.lp ?? null : null,
        win: solo?.win ?? null, lose: solo?.lose ?? null,
        champPlay: c?.play || 0, champWin: c?.win || 0,
        // "0 kampe" er kun sikkert, når listen over mest spillede dækker alle spillerens ranked-kampe.
        champKnown: Boolean(c) || (r && r.play > 0 && listed === r.play),
        ranked: r?.play || 0,
        updatedAt: sc.updatedAt || null,
      };
      entry.status = 'ok';
      if (app.game === g) broadcast();
    })().catch(() => { entry.status = 'none'; if (app.game === g) broadcast(); });
  }
}
function playersView() {
  const g = app.game;
  if (!app.cfg.scouting || !g?.players) return null;
  const view = (e) => {
    const d = e.data;
    const games = d && d.win != null && d.lose != null ? d.win + d.lose : null;
    return {
      side: e.side, me: e.me, champion: champView(e.champKey), riot: e.riot, position: e.position, status: e.status,
      opgg: e.region ? opggProfileUrl(e.region, ...e.riot.split('#')) : null,
      rank: d?.rank || null, lp: d?.lp ?? null,
      soloWr: games ? d.win / games : null, soloGames: games,
      champWr: d?.champPlay ? d.champWin / d.champPlay : null, champGames: d ? (d.champPlay || (d.champKnown ? 0 : null)) : null,
      old: d?.updatedAt && Date.now() - Date.parse(d.updatedAt) > 48 * 3600 * 1000 ? new Date(d.updatedAt).toLocaleDateString('en-US') : null,
    };
  };
  const order = (a, b) => (LIVE_ORDER.indexOf(a.position) + 1 || 9) - (LIVE_ORDER.indexOf(b.position) + 1 || 9);
  const all = [...g.players.values()];
  if (!all.length) return null;
  return { ally: all.filter((e) => e.side === 'ally').sort(order).map(view), enemy: all.filter((e) => e.side === 'enemy').sort(order).map(view) };
}

function scoutView() {
  const g = app.game;
  if (!app.cfg.scouting || !g?.scout) return [];
  return [...g.scout.values()].filter((e) => e.status === 'ok' && e.result).map((e) => ({
    role: e.role,
    champion: champView(e.champKey),
    text: e.result.text,
    rank: e.result.rank,
    age: e.result.age,
  }));
}

// ---------- Din profil: link til din OP.GG + dine egne tal øverst i vinduet ----------
// Klientens egne tal først (gratis, lokalt): Riot ID, rank/LP/sejre/nederlag og kamphistorikken.
// OP.GG (samme MCP-opslag, cache og max-4-grænse som spejderen) kun til det klienten ikke har: mest spillede champions i sæsonen.
// Hvert tal har sin kilde med. Svarer OP.GG ikke, vises kun klientens tal - aldrig gættede tal.
const OPGG_LINK = 'https://op.gg';
const PROFILE_REFRESH_MS = 10 * 60 * 1000; // højst hvert 10. min (plus efter hver kamp)
const PROFILE_ID_MS = Number(process.env.LOL_HELPER_PROFILE_ID_MS) || 60 * 1000; // hvem er logget ind (vennen kan skifte konto)
const PROFILE_RECENT = 20;                 // seneste kampe til formen
const ROMAN = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV' };
const APEX = ['MASTER', 'GRANDMASTER', 'CHALLENGER'];
// OP.GG's profil-URL (verificeret 9/11-2026 mod op.gg): /lol/summoners/<region, små bogstaver>/<gameName>-<tagLine>,
// begge dele URL-kodet som OP.GG's egne links (mellemrum = %20, æøå/ś/Ν som UTF-8). Region = OP.GG's slug (eune, euw, na, kr ...).
function opggProfileUrl(region, gameName, tagLine) {
  if (!region || !gameName || !tagLine) return null;
  return `${OPGG_LINK}/lol/summoners/${String(region).toLowerCase()}/${encodeURIComponent(gameName)}-${encodeURIComponent(tagLine)}`;
}

// Hvem er logget ind: /lol-summoner/v1/current-summoner (gameName, tagLine, puuid - verificeret i rigtig klient),
// ellers /lol-chat/v1/me (gameName, gameTag, platformId). Skifter kontoen, nulstilles profilen.
async function refreshIdentity(force = false) {
  if (!app.client || (!force && app.meAt && Date.now() - app.meAt < PROFILE_ID_MS)) return app.me;
  app.meAt = Date.now();
  const s = await lcu(app.client, 'GET', '/lol-summoner/v1/current-summoner').catch(() => null);
  let gameName = typeof s?.gameName === 'string' && s.gameName ? s.gameName : null;
  let tagLine = typeof s?.tagLine === 'string' && s.tagLine ? s.tagLine : null;
  let platform = null;
  if (!gameName || !tagLine) {
    const c = await lcu(app.client, 'GET', '/lol-chat/v1/me').catch(() => null);
    if (typeof c?.gameName === 'string' && c.gameName && typeof c?.gameTag === 'string' && c.gameTag) { gameName = c.gameName; tagLine = c.gameTag; }
    platform = c?.platformId || null;
  }
  if (!gameName || !tagLine) return app.me;
  const puuid = typeof s?.puuid === 'string' && s.puuid ? s.puuid : null;
  const region = (await summonerRegion()) || toOpggRegion(platform);
  const key = puuid || `${gameName}#${tagLine}`;
  if (app.me && app.me.key !== key) {
    log(`New account logged in: ${gameName}#${tagLine} - loading your profile.`);
    app.profile = null;
    app.profileAt = 0;
  }
  const changed = !app.me || app.me.key !== key || app.me.region !== region || app.me.gameName !== gameName || app.me.tagLine !== tagLine;
  app.me = { key, puuid, gameName, tagLine, region };
  if (puuid) app.puuid = puuid;
  if (changed) broadcast();
  return app.me;
}

// Klientens rank pr. kø (/lol-ranked/v1/current-ranked-stats, queues[]: tier, division "II"/"NA", leaguePoints, wins, losses).
function clientQueue(r, type) {
  const q = r?.queueMap?.[type] || (Array.isArray(r?.queues) ? r.queues.find((x) => x?.queueType === type) : null);
  if (!q || typeof q !== 'object') return null;
  const tier = typeof q.tier === 'string' && q.tier && q.tier !== 'NONE' ? q.tier.toUpperCase() : null;
  const div = typeof q.division === 'string' && /^(I|II|III|IV)$/.test(q.division) ? q.division : null;
  const n = (v) => (typeof v === 'number' && v >= 0 ? v : null);
  return { tier, division: tier && !APEX.includes(tier) ? div : null, lp: tier ? n(q.leaguePoints) : null, wins: n(q.wins), losses: n(q.losses) };
}
// OP.GG's league_stats (game_type SOLORANKED/FLEXRANKED, division som tal) - kun hvis klienten intet har.
function opggQueue(o, type) {
  const t = (o?.tiers || []).find((x) => x.type === type);
  if (!t) return null;
  const tier = t.tier ? String(t.tier).toUpperCase() : null;
  const n = (v) => (typeof v === 'number' && v >= 0 ? v : null);
  return { tier, division: tier && !APEX.includes(tier) ? ROMAN[t.division] || null : null, lp: tier ? n(t.lp) : null, wins: n(t.win), losses: n(t.lose) };
}

async function refreshProfile(force = false) {
  if (!app.client || app.profileBusy) return;
  const me = await refreshIdentity(force);
  if (!me) return;
  if (!force && app.profile && Date.now() - (app.profileAt || 0) < PROFILE_REFRESH_MS) return;
  app.profileBusy = true;
  app.profileAt = Date.now();
  try {
    const key = me.key;
    const [ranked, mh] = await Promise.all([
      lcu(app.client, 'GET', '/lol-ranked/v1/current-ranked-stats').catch(() => null),
      lcu(app.client, 'GET', '/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=50').catch(() => null),
    ]);
    // Seneste kampe på Summoner's Rift (samme filter som klatre-tjekket), nyeste først.
    const games = (Array.isArray(mh?.games?.games) ? mh.games.games : [])
      .filter((x) => x?.mapId === 11 && ['CLASSIC', 'SWIFTPLAY'].includes(x.gameMode) && typeof x.participants?.[0]?.stats?.win === 'boolean'
        && (!x.endOfGameResult || x.endOfGameResult === 'GameComplete'))
      .sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0))
      .map((x) => ({ win: x.participants[0].stats.win, champ: x.participants[0].championId }));
    if (app.me?.key !== key) return; // kontoen skiftede undervejs
    const prev = app.profile?.key === key ? app.profile : null;
    const p = {
      key,
      at: Date.now(),
      solo: clientQueue(ranked, 'RANKED_SOLO_5x5'),
      flex: clientQueue(ranked, 'RANKED_FLEX_SR'),
      recent: games.length ? games.slice(0, PROFILE_RECENT) : null,
      recentAll: games,
      opgg: prev?.opgg || null,
      opggStatus: prev?.opgg ? 'ok' : 'loading',
    };
    app.profile = p;
    broadcast();
    if (!me.region) { p.opggStatus = 'none'; broadcast(); return; }
    try {
      p.opgg = await fetchSummonerScout(me.region, me.gameName, me.tagLine, { prefix: 'me', ttl: PROFILE_REFRESH_MS });
      p.opggStatus = 'ok';
    } catch {
      p.opgg = null; // stille: kun klientens tal
      p.opggStatus = 'none';
    }
    if (app.me?.key === key) broadcast();
  } finally { app.profileBusy = false; }
}

const fmtDate = (ms) => new Date(ms).toLocaleDateString('en-US', { day: 'numeric', month: 'numeric' });
function rankRow(label, q, source) {
  if (!q) return null;
  const games = q.wins != null && q.losses != null ? q.wins + q.losses : null;
  return {
    queue: label,
    rank: q.tier ? `${TIER_NAME(q.tier)}${q.division ? ` ${q.division}` : ''}` : null,
    lp: q.lp,
    wins: q.wins, losses: q.losses, games,
    wr: games ? q.wins / games : null,
    source,
  };
}

function profileLink() {
  const m = app.me;
  if (!m) return null;
  return { name: `${m.gameName}#${m.tagLine}`, url: opggProfileUrl(m.region, m.gameName, m.tagLine) };
}

function profileView() {
  const p = app.profile;
  const m = app.me;
  if (!p || !m || p.key !== m.key) return null;
  const o = p.opggStatus === 'ok' ? p.opgg : null;
  const opggAt = Date.parse(o?.updatedAt || '');
  const opggSrc = `OP.GG${opggAt ? `, updated ${fmtDate(opggAt)}` : ''}`;
  // Rank: klienten først; mangler køen helt i klientens svar, OP.GG's tal (med OP.GG som kilde).
  const queue = (label, cq, type) => (cq ? rankRow(label, cq, 'the client') : o ? rankRow(label, opggQueue(o, type), opggSrc) : null);
  const ranks = [queue('Solo/duo', p.solo, 'SOLORANKED'), queue('Flex', p.flex, 'FLEXRANKED')].filter(Boolean);
  // Mest spillede: OP.GG's ranked denne sæson; ellers klientens seneste kampe på Summoner's Rift.
  let champs = null;
  if (o?.ranked?.champs?.length) {
    champs = { scope: 'ranked this season', source: opggSrc,
      list: [...o.ranked.champs].filter((c) => c.play > 0).sort((a, b) => b.play - a.play).slice(0, 3)
        .map((c) => ({ champion: champView(c.id), games: c.play, wins: c.win, wr: c.win / c.play })) };
  } else if (p.recentAll?.length) {
    const by = new Map();
    for (const g of p.recentAll) { const x = by.get(g.champ) || { id: g.champ, games: 0, wins: 0 }; x.games++; if (g.win) x.wins++; by.set(g.champ, x); }
    champs = { scope: `your last ${p.recentAll.length} games on Summoner's Rift`, source: 'the client',
      list: [...by.values()].sort((a, b) => b.games - a.games).slice(0, 3)
        .map((c) => ({ champion: champView(String(c.id)), games: c.games, wins: c.wins, wr: c.wins / c.games })) };
  }
  const r = p.recent;
  return {
    ...profileLink(),
    ranks,
    champs,
    recent: r ? { games: r.length, wins: r.filter((g) => g.win).length, source: 'the client' } : null,
    opgg: p.opggStatus,
  };
}

// ---------- Dine konti (siden "Accounts") ----------
// Listen ligger kun i config.json. Kun Riot ID og region sendes til OP.GG - aldrig login-navn eller note.
const ACCOUNT_FIELDS = [
  'data.summoner.{level,updated_at}',
  'data.summoner.league_stats[].tier_info.{division,lp,tier}',
  'data.summoner.league_stats[].{game_type,lose,win}',
  'data.summoner.previous_seasons[].season_id',
  'data.summoner.previous_seasons[].tier_info.{division,lp,tier}',
  'data.summoner.ranked_most_champions.my_champion_stats[].{id,play,win}',
];
const ACCOUNT_TTL = 10 * 60 * 1000;
const ACCOUNT_MAX = 30;
const TIER_ORDER = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const accountId = (a) => `${a.region}|${a.gameName}#${a.tagLine}`.toLowerCase();

// "Navn#TAG" eller et OP.GG-link (/summoners/euw/Navn-TAG; det sidste "-" skiller tagget fra).
function parseAccount(input, region) {
  const text = String(input || '').trim();
  let name, tag, reg = toOpggRegion(region);
  const m = /op\.gg\/(?:[a-z-]+\/)*summoners\/([a-z0-9]+)\/([^/?#\s]+)/i.exec(text);
  if (m) {
    let slug; try { slug = decodeURIComponent(m[2]); } catch { slug = m[2]; }
    const i = slug.lastIndexOf('-');
    reg = toOpggRegion(m[1]);
    if (i > 0) { name = slug.slice(0, i); tag = slug.slice(i + 1); }
  } else {
    const i = text.lastIndexOf('#');
    if (i > 0) { name = text.slice(0, i); tag = text.slice(i + 1); }
  }
  name = (name || '').trim(); tag = (tag || '').trim();
  if (!name || !tag || name.length > 32 || tag.length > 10) throw new Error('Paste an OP.GG link or write the Riot ID as Name#TAG');
  if (!reg) throw new Error('Unknown region');
  return { gameName: name, tagLine: tag, region: reg };
}
const accountList = () => (Array.isArray(app.cfg.accounts) ? app.cfg.accounts : []).filter((a) => a && a.gameName && a.tagLine && a.region).slice(0, ACCOUNT_MAX);
function saveAccounts(list) {
  if (!saveConfigValue('accounts', list)) throw new Error('Could not save to config.json (see the log)');
  app.cfg = { ...app.cfg, accounts: list };
}

function fetchAccount(a) {
  const id = createHash('sha1').update(accountId(a)).digest('hex').slice(0, 16);
  return cachedJson(`account_${id}`, async () => {
    const x = (await mcpCall('lol_get_summoner_profile', { game_name: a.gameName, tag_line: a.tagLine, region: a.region, desired_output_fields: ACCOUNT_FIELDS }))?.data?.summoner;
    if (!x || typeof x !== 'object') throw new Error('OP.GG: no player in the response');
    const arr = (v) => (Array.isArray(v) ? v : []);
    return {
      level: x.level ?? null,
      updatedAt: x.updated_at || null,
      tiers: arr(x.league_stats).map((q) => ({ type: q.game_type, tier: q.tier_info?.tier || null, division: q.tier_info?.division ?? null, lp: q.tier_info?.lp ?? null, win: q.win ?? null, lose: q.lose ?? null })),
      previous: arr(x.previous_seasons).filter((p) => p.tier_info?.tier).sort((p, q) => q.season_id - p.season_id).slice(0, 3)
        .map((p) => ({ tier: p.tier_info.tier, division: p.tier_info.division ?? null, lp: p.tier_info.lp ?? null })),
      champs: arr(x.ranked_most_champions?.my_champion_stats).map((c) => ({ id: String(c.id), play: Number(c.play) || 0, win: Number(c.win) || 0 }))
        .filter((c) => c.play > 0).sort((p, q) => q.play - p.play).slice(0, 3),
    };
  }, ACCOUNT_TTL);
}

// showLogin: login-navnet vises kun på computeren selv, ikke på telefonen.
async function accountsView(showLogin) {
  const rows = await Promise.all(accountList().map(async (a) => {
    const current = Boolean(app.me && app.me.region === a.region && `${app.me.gameName}#${app.me.tagLine}`.toLowerCase() === `${a.gameName}#${a.tagLine}`.toLowerCase());
    const row = { id: accountId(a), name: `${a.gameName}#${a.tagLine}`, region: a.region, note: a.note || null, login: showLogin ? a.login || null : null, url: opggProfileUrl(a.region, a.gameName, a.tagLine), current };
    let d = null;
    try { d = await fetchAccount(a); } catch { row.error = "OP.GG didn't respond, or the account was not found"; }
    // Er kontoen logget ind, er klientens egne tal nyere end OP.GG's.
    const live = current && app.profile?.key === app.me.key ? app.profile : null;
    const solo = live?.solo || opggQueue(d, 'SOLORANKED');
    const flex = live?.flex || opggQueue(d, 'FLEXRANKED');
    row.solo = rankRow('Solo/duo', solo, live?.solo ? 'the client' : 'OP.GG');
    row.flex = rankRow('Flex', flex, live?.flex ? 'the client' : 'OP.GG');
    const div = solo?.division ? Object.keys(ROMAN).find((k) => ROMAN[k] === solo.division) : 1;
    row.sort = solo?.tier ? TIER_ORDER.indexOf(solo.tier) * 10000 + (4 - Number(div)) * 1000 + Math.min(solo.lp || 0, 9999) : -1;
    if (d) {
      row.level = d.level;
      row.updatedAt = d.updatedAt;
      row.previous = d.previous.map((p) => `${TIER_NAME(p.tier)}${APEX.includes(p.tier) ? '' : ` ${ROMAN[p.division] || ''}`}`.trim());
      row.champs = d.champs.map((c) => ({ champion: champView(c.id), games: c.play, wins: c.win, wr: c.win / c.play }));
    }
    return row;
  }));
  return { accounts: rows.sort((a, b) => b.sort - a.sort) };
}

// ---------- Gameplan mod din lane-modstander ----------
// Fast del: OP.GG's matchup-guide + tal. Live del: fakta om jer to (level, items, core) + valg fra dit build.
// Bevidst ingen "engage nu"-råd: Riot tillader ikke apps der træffer beslutninger for spilleren.

const PLAY_STYLE = { defensive: 'Defensive', aggressive: 'Aggressive', even: 'Even' };
const genitive = (name) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);
// Kun færdige items (ikke støvler) tæller som core-pladser: Dark Seal (1082) bliver til Mejai's og er ikke en plads.
const coreIdsOf = (ids) => [...new Set((ids || []).map(String).filter((id) => isCompleted(dd.items[id]) && !isBoots(dd.items[id])))];
// Samme core-valg som item settet (recommend bruger rankOptions med din buildChoice).
const coreOf = (build, cfg = app.cfg) => coreIdsOf(rankOptions(build?.core_items, cfg)[0]?.ids);

// Hvem skalerer bedst: hvor meget win rate ændrer sig fra korte (<25 min) til lange (40+ min) kampe.
// OP.GG sender rate: null uden data (fx off-role) - så siges intet.
function scalingNote(myBuild, oppBuild, oppName) {
  const curve = (b) => {
    const g = b?.game_lengths || [];
    if (g.length < 2) return null;
    const first = g[0].rate;
    const last = g[g.length - 1].rate;
    return typeof first === 'number' && typeof last === 'number' ? last - first : null;
  };
  const mine = curve(myBuild);
  const his = curve(oppBuild);
  if (mine == null || his == null) return null;
  if (mine - his > 0.02) return `You scale better than ${oppName} (your win rate rises more from games under 25 min to games over 40 min).`;
  if (his - mine > 0.02) return `${oppName} scales better than you (${genitive(oppName)} win rate rises more from games under 25 min to games over 40 min).`;
  return 'You scale about the same (win rate in games under 25 min vs over 40 min).';
}

// Win rate pr. kamplængde ("59% under 25 min, 48% 25-30 min, ...") fra OP.GG's game_lengths.
function lengthCurve(build) {
  const g = (build?.game_lengths || []).filter((x) => typeof x.rate === 'number');
  if (g.length < 2) return null;
  const label = (x, i) => (i === 0 ? `under ${g[1].game_length} min`
    : i === g.length - 1 ? `${x.game_length}+ min` : `${x.game_length}-${g[i + 1].game_length} min`);
  return { text: g.map((x, i) => `${pct(x.rate)} ${label(x, i)}`).join(', '), drop: g[g.length - 1].rate - g[0].rate };
}

// Matchup-valg (spells, skill-max, start) der afviger fra det generelle - kun med nok kampe bag.
function matchupChoices(myBuild, matchupBuild, oppName) {
  const out = [];
  const top = (list) => [...(list || [])].sort((a, b) => b.play - a.play)[0];
  const same = (a, b) => a && b && [...a].map(String).sort().join() === [...b].map(String).sort().join();
  const gSpells = top(myBuild?.summoner_spells);
  const mSpells = top(matchupBuild?.summoner_spells);
  if (mSpells?.play >= MATCHUP_MIN_GAMES && gSpells && !same(mSpells.ids, gSpells.ids)) {
    out.push(`Vs ${oppName} most take ${mSpells.ids.map(spellName).join(' + ')} (in general ${gSpells.ids.map(spellName).join(' + ')})`);
  }
  const gMax = top(myBuild?.skill_masteries);
  const mMax = top(matchupBuild?.skill_masteries);
  if (mMax?.play >= MATCHUP_MIN_GAMES && gMax && mMax.ids.join() !== gMax.ids.join()) {
    out.push(`Vs ${oppName} most max ${mMax.ids.join(' > ')} (in general ${gMax.ids.join(' > ')})`);
  } else if (gMax) out.push(`Max ${gMax.ids.join(' > ')}`);
  return out;
}

// Champion-specifikke noter pr. fase (fra docs/research-tryndamere-evelynn.md, patch 26.20).
const CHAMPION_COACH = {
  Tryndamere: {
    lane: ['Level 2-3 is your first spike: E + Q gives a strong all-in.'],
    spike: ['Level 6: R (Undying Rage) makes you unkillable for 5 seconds - that is your dive window.', 'Ravenous Hydra gives waveclear and makes you strong at split-pushing.'],
    mid: ['With Hydra you can push a side lane and pull enemies away from objectives.'],
    late: ['Infinity Edge is your crit spike.', 'Vs armor stackers: see the armor pen suggestions (e.g. Lord Dominik\'s Regards / Mortal Reminder).'],
  },
  Evelynn: {
    lane: ['You are weak before level 6: farm and avoid fights.', 'Camps spawn at 0:55 (Gromp/Krugs 1:07, Scuttle 2:55). Full clear around 3:07, and recalling for Dark Seal is standard.'],
    spike: ['Level 6: camouflage + R - gank isolated targets.', 'Control Wards, Oracle Lens and Scryer\'s Bloom reveal you (in game it is shown under "Enemies").'],
    mid: ['Lanes where your teammate is ahead (see "Gank overview") are the easiest ganks.'],
    late: [],
  },
};

// Matchup-plan i faser ud fra OP.GG-data: laning, første power spikes, midgame og lategame.
function planPhases({ myBuild, oppBuild, matchupBuild, oppName, laneAdvantage, soloKill, playStyle, scaling, myCore, oppCore, position, myId }) {
  const gold = (id) => dd.items[id]?.gold || 0;
  const g = (x) => x.toLocaleString('en-US');
  const jungle = position === 'JUNGLE';
  const lane = [];
  if (laneAdvantage === 'you') lane.push(jungle ? `You are strongest early (OP.GG) - you can pressure ${oppName} early on.` : `You have lane advantage (OP.GG): you can pressure ${oppName} and take trades in lane.`);
  else if (laneAdvantage === 'even') lane.push(jungle ? 'The early game is even (OP.GG) - first items and level 6 decide a lot.' : 'The lane is even (OP.GG) - first items and level 6 decide a lot.');
  else if (laneAdvantage) lane.push(jungle ? `${oppName} is strongest early (OP.GG) - avoid them early and play for your spikes.` : `${oppName} has lane advantage (OP.GG): play safe, farm and wait for your power spikes.`);
  if (soloKill === 'you') lane.push(`You get the most solo kills in this matchup.`);
  else if (soloKill && soloKill !== 'even') lane.push(`${oppName} gets the most solo kills - careful in 1v1s when they are ahead.`);
  if (playStyle) lane.push(`Recommended playstyle: ${playStyle.toLowerCase()}.`);
  const mStart = matchupBuild?.starter_items?.[0];
  const start = mStart?.play >= MATCHUP_MIN_GAMES ? mStart : rankOptions(myBuild?.starter_items, { buildChoice: 'popular' })[0];
  if (start) {
    const counts = new Map();
    for (const id of start.ids.map(String)) counts.set(id, (counts.get(id) || 0) + 1);
    lane.push(`Start${start === mStart ? ` vs ${oppName}` : ''}: ${[...counts].map(([id, n]) => (n > 1 ? `${n}x ` : '') + itemName(id)).join(' + ')}`);
  }
  lane.push(...matchupChoices(myBuild, matchupBuild, oppName));

  const spike = [];
  if (myCore[0]) spike.push(`Your first power spike: ${itemName(myCore[0])} (${g(gold(myCore[0]))} g)`);
  if (oppCore[0]) spike.push(`${genitive(oppName)} first item is usually ${itemName(oppCore[0])} (${g(gold(oppCore[0]))} g)`);
  if (myCore[0] && oppCore[0]) {
    const d = gold(myCore[0]) - gold(oppCore[0]);
    if (d >= 300) spike.push(`Their first item is ${g(d)} g cheaper - they often hit their spike first.`);
    else if (d <= -300) spike.push(`Your first item is ${g(-d)} g cheaper - you often hit your spike first.`);
  }
  spike.push(`Level 6 changes trades: see "Right now" for who has ult first.`);

  const mid = [];
  const boost = [...matchupItemBoost(myBuild, matchupBuild)].sort((a, b) => b[1].ratio - a[1].ratio).slice(0, 2);
  for (const [id, b] of boost) mid.push(`Vs ${oppName}, ${itemName(id)} is built more often (${pct(b.vs)} vs ${pct(b.general)} in general)`);
  if (oppCore.length > 1) mid.push(`${genitive(oppName)} typical build: ${oppCore.map(itemName).join(' > ')}`);
  if (myCore.length > 1) mid.push(`Your core build: ${myCore.map(itemName).join(' > ')}`);

  const late = [];
  if (scaling) late.push(scaling);
  const curve = lengthCurve(myBuild);
  if (curve) {
    late.push(`Your win rate by game length: ${curve.text}`);
    if (curve.drop <= -0.03) late.push('Your win rate drops in long games - use your leads for objectives and turrets early.');
    else if (curve.drop >= 0.03) late.push('Your win rate rises in long games - if you fall behind, farm and play for late game.');
  }
  const own = CHAMPION_COACH[myId];
  if (own) for (const [k, list] of [['lane', lane], ['spike', spike], ['mid', mid], ['late', late]]) list.unshift(...own[k]);
  return [
    { key: 'lane', title: jungle ? 'Start (level 1-5)' : 'Laning (level 1-5)', lines: lane },
    { key: 'spike', title: 'Level 6 and first item', lines: spike },
    { key: 'mid', title: 'Midgame (approx. 14-25 min)', lines: mid },
    { key: 'late', title: 'Lategame (25+ min)', lines: late },
  ].filter((p) => p.lines.length);
}

// Hvilken fase kampen er i: laning til første færdige item/level 6, midgame til 25 min, så lategame.
function phaseNow(L, plan) {
  if (L.gameTime >= 25 * 60) return 'late';
  if (L.gameTime >= 14 * 60) return 'mid';
  const items = L.me.itemIds.filter((id) => isCompleted(dd.items[id]) && !isBoots(dd.items[id])).length;
  return L.me.level >= 6 || items || plan?.duels?.length ? 'spike' : 'lane';
}

// Styrkeforhold mellem dig og din lane-modstander: level, ult, færdige items og item-guld (står alt på TAB).
const completedCount = (p) => p.itemIds.filter((id) => isCompleted(dd.items[id]) && !isBoots(dd.items[id])).length;
// aName: navn på den første spiller (standard "dig").
function balanceOf(me, opp, name, aName = null) {
  const g = (x) => Math.round(x).toLocaleString('en-US');
  let score = 0;
  const why = [];
  const lv = me.level - opp.level;
  if (lv) { score += lv; why.push(`${Math.abs(lv)} ${Math.abs(lv) > 1 ? 'levels' : 'level'} ${lv > 0 ? 'ahead' : 'behind'}`); }
  const ultMe = me.level >= 6;
  const ultHim = opp.level >= 6;
  if (ultMe !== ultHim) { score += ultMe ? 1.5 : -1.5; why.push(ultMe ? (aName ? `${aName} has ult` : 'you have ult') : `${name} has ult`); }
  const items = completedCount(me) - completedCount(opp);
  // Items/item-guld er "sidst set" (modstanderens tal opdateres kun mens han er synlig) - kun til vinduet.
  if (items) { score += items * 1.5; why.push(`${Math.abs(items)} ${Math.abs(items) > 1 ? 'completed items' : 'completed item'} ${items > 0 ? 'ahead' : 'behind'} (last seen)`); }
  const gold = me.itemGold - opp.itemGold;
  if (Math.abs(gold) >= 500) { score += gold / 1000; why.push(`${g(Math.abs(gold))} g item gold ${gold > 0 ? 'ahead' : 'behind'} (last seen)`); }
  const side = score >= 1.5 ? 'me' : score <= -1.5 ? 'opp' : 'even';
  return { side, label: side === 'me' ? `Advantage ${aName || 'you'}` : side === 'opp' ? `Advantage ${name}` : 'Even', why, score: Math.round(score * 10) / 10 };
}

// Pålidelige tal til råd: KUN kill-feedet (kills/deaths/assists fra hændelserne), tårne, drager og Baron. Live Client
// Data opdaterer kun en modstanders items, item-guld, CS og level mens han er synlig - i fog er de gamle (en jungler der
// clearer usynligt står stadig med sit startitem). Derfor bruges de aldrig til "foran/bagud"-råd.
function killStats(L, p) {
  const s = { kills: 0, deaths: 0, assists: 0 };
  for (const e of L.events || []) {
    if (e.EventName !== 'ChampionKill') continue;
    if (isPlayer(p, e.KillerName)) s.kills++;
    if (isPlayer(p, e.VictimName)) s.deaths++;
    if ((e.Assisters || []).some((a) => isPlayer(p, a))) s.assists++;
  }
  return s;
}
// Dig mod én modstander ud fra kill-feedet: (kills - deaths) forskel på 3+ = fordel.
function killBalance(L, me, opp, name) {
  const a = killStats(L, me);
  const b = killStats(L, opp);
  const d = (a.kills - a.deaths) - (b.kills - b.deaths);
  const side = d >= 3 ? 'me' : d <= -3 ? 'opp' : 'even';
  return { side, label: side === 'me' ? 'Advantage you' : side === 'opp' ? `Advantage ${name}` : 'Even',
    why: [`kills ${a.kills}/${a.deaths} vs ${b.kills}/${b.deaths}`], score: d };
}
// Holdet mod holdet: kills (kill-feedet) x 300 + tårne x 600 + drager x 400 + Baron x 1.500.
const TEAM_EDGE_LEAD = 1500;
function teamEdge(L) {
  const k = { ally: 0, enemy: 0 };
  for (const e of L.events || []) {
    if (e.EventName !== 'ChampionKill') continue;
    if (L.enemies.some((p) => isPlayer(p, e.VictimName))) k.ally++;
    else if (L.allies.some((p) => isPlayer(p, e.VictimName))) k.enemy++;
  }
  const mine = L.score?.[L.me.team] || {};
  const theirs = L.score?.[L.me.team === 'ORDER' ? 'CHAOS' : 'ORDER'] || {};
  const n = (x) => x || 0;
  const score = (k.ally - k.enemy) * 300 + (n(mine.turrets) - n(theirs.turrets)) * 600 + (n(mine.dragons) - n(theirs.dragons)) * 400
    + (n(mine.barons) - n(theirs.barons)) * 1500;
  const why = `kills ${k.ally}-${k.enemy}, turrets ${n(mine.turrets)}-${n(theirs.turrets)}, dragons ${n(mine.dragons)}-${n(theirs.dragons)}`;
  return { score, side: score >= TEAM_EDGE_LEAD ? 'ahead' : score <= -TEAM_EDGE_LEAD ? 'behind' : 'even', why, kills: k };
}

// Kort styrke-kontekst til en duel: "level 6 mod 7, 800 g bagud i items".
function duelContext(me, opp) {
  const d = me.itemGold - opp.itemGold;
  const items = Math.abs(d) < 300 ? 'even in items' : `${Math.round(Math.abs(d)).toLocaleString('en-US')} g ${d > 0 ? 'ahead' : 'behind'} in items`;
  return `level ${me.level} vs ${opp.level}, ${items}`;
}

async function buildPlan(myKey, oppKey, position, myBuild) {
  const oppName = dd.champions[oppKey]?.name || '?';
  const myName = dd.champions[myKey]?.name || '';
  const validPos = POSITIONS.includes(position);
  const [guide, oppBuild, matchupBuild] = await Promise.all([
    fetchMatchupGuide(myKey, oppKey, position).catch((e) => { log(`  ${e.message}`); return null; }),
    validPos ? fetchBuild(app.cfg.region, 'ranked', oppKey, position).catch(() => null) : null,
    // Dit build i kampe mod netop denne champion (bruges til item-forslag under kampen).
    validPos ? fetchBuild(app.cfg.region, 'ranked', myKey, position, oppKey).catch(() => null) : null,
  ]);
  const who = (x) => {
    if (!x) return null;
    if (x === 'EVEN') return 'even';
    if (x.toLowerCase() === oppName.toLowerCase()) return oppName;
    if (x.toLowerCase() === myName.toLowerCase()) return 'you';
    return x;
  };
  // Guidens domme (lane-fordel, solo kills, spillestil) kun med nok kampe bag - tippet vises altid.
  const fewGames = typeof guide?.games === 'number' && guide.games < MATCHUP_MIN_GAMES;
  if (fewGames) log(`  Matchup guide vs ${oppName}: only ${guide.games} games - lane advantage and playstyle not shown.`);
  const laneAdvantage = fewGames ? null : who(guide?.laneAdvantage);
  const soloKill = fewGames ? null : who(guide?.soloKill);
  const playStyle = !fewGames && guide?.playStyle ? PLAY_STYLE[guide.playStyle] || guide.playStyle : null;
  const scaling = scalingNote(myBuild, oppBuild, oppName);
  const myGuide = guideFor(myKey, app.pick?.enemyIds || []);
  const myCore = myGuide ? guideCore(myGuide) : coreOf(myBuild);
  const oppCore = coreOf(oppBuild, { buildChoice: 'popular' }); // hans mest spillede core
  return {
    key: `${myKey}_${oppKey}_${position}`,
    guideGames: guide?.games ?? null,
    myKey: String(myKey),
    oppKey: String(oppKey),
    opponent: oppName,
    position,
    stats: matchupStats(myBuild, oppKey),
    laneAdvantage,
    soloKill,
    playStyle,
    tip: guide?.tip || null,
    scaling,
    myCore,
    oppCore,
    phases: planPhases({ myBuild, oppBuild, matchupBuild, oppName, laneAdvantage, soloKill, playStyle, scaling, myCore, oppCore, position, myId: dd.champions[myKey]?.id }),
    // Items du faktisk bygger: core + sene items som mindst 2% køber (ikke fx Randuin's på en mage).
    matchupBuild,
    myPool: [
      ...(myBuild?.core_items || []).flatMap((x) => x.ids.map(String)),
      ...(myBuild?.last_items || []).filter((x) => (x.pick_rate || 0) >= 0.02).map((x) => String(x.ids[0])),
    ],
    seen: null, // modstanderens items/level ved sidste tjek
    log: [],    // ændringer under kampen
    duels: [],  // kills mellem dig og lane-modstanderen: { t, won, solo, context }
    events: new Set(), // behandlede kill-feed EventID'er
    balance: null, // { side, pending, spokenAt } - til stemmen når styrkeforholdet skifter
  };
}

// Laves én gang pr. matchup (champion select eller live) og bruges videre ind i kampen.
function ensurePlan(myKey, oppKey, position, myBuild) {
  if (!myKey || !oppKey || !myBuild) return;
  const key = `${myKey}_${oppKey}_${position}`;
  if (app.planKey === key) return;
  app.planKey = key;
  buildPlan(myKey, oppKey, position, myBuild)
    .then((plan) => {
      if (app.planKey !== key) return;
      app.plan = plan;
      log(`Gameplan ready: ${dd.champions[myKey]?.name} vs ${plan.opponent}.`);
      broadcast();
    })
    .catch((e) => log(`Gameplan failed: ${e.message}`));
}

// Modstanderens nye færdige items -> ændringslog i hovedvinduet (passiv TAB-info).
// Bevidst ingen stemme/overlay-besked om hans items: Riot/Overwolf forbyder notifikationer om modstanderens power spikes.
// Eneste højt-besked: "har ult og du har ikke" (opp-level).
function trackOpponent(L, events = []) {
  const plan = app.plan;
  const opp = L.matchup?.player;
  if (!plan || !opp || String(opp.champ?.key) !== plan.oppKey) return;
  const completed = opp.itemIds.filter((id) => isCompleted(dd.items[id]));
  const add = (kind, text, voice = true) => {
    plan.log.unshift({ t: L.gameTime, text });
    plan.log.length = Math.min(plan.log.length, 12);
    if (voice && app.cfg.enemyAlerts && app.cfg.voice) speak(kind, text);
  };
  // Dueller: kills mellem dig og lane-modstanderen i kill-feedet. Kun nye kills (startes programmet
  // midt i kampen, kendes styrkeforholdet ikke for de gamle).
  const isMe = (n) => n && (n === L.me.key || n === L.me.name);
  const isOpp = (n) => n && (n === opp.key || n === opp.name);
  for (const e of events) {
    if (e.EventName !== 'ChampionKill' || plan.events.has(e.EventID)) continue;
    plan.events.add(e.EventID);
    if (L.gameTime - (e.EventTime || 0) > 15) continue;
    const won = isMe(e.KillerName) && isOpp(e.VictimName);
    if (!won && !(isOpp(e.KillerName) && isMe(e.VictimName))) continue;
    const solo = !(e.Assisters || []).length;
    const context = duelContext(L.me, opp);
    plan.duels.push({ t: e.EventTime, won, solo, context });
    add('duel', `${won ? `You killed ${plan.opponent}` : `You died to ${plan.opponent}`}${solo ? '' : ' (with help)'} - ${context}`, false);
  }
  // Styrkeforhold (kun i ændringsloggen, aldrig højt): ud fra kill-feedet, når det har skiftet i 2 tjek i træk, højst
  // hvert 45. sekund og aldrig om "jævnt". For en jungler er "modstanderen" deres jungler, som næsten altid er i fog -
  // der siges aldrig "foran/bagud deres jungler".
  const jungle = L.me.position === 'JUNGLE' || (!L.me.position && L.me.hasSmite);
  const bal = killBalance(L, L.me, opp, plan.opponent);
  if (jungle) plan.balance = null;
  else if (!plan.balance) plan.balance = { side: bal.side, pending: null, spokenAt: -Infinity };
  else if (bal.side === plan.balance.side) plan.balance.pending = null;
  else if (plan.balance.pending !== bal.side) plan.balance.pending = bal.side;
  else {
    plan.balance.side = bal.side;
    plan.balance.pending = null;
    if (bal.side !== 'even' && L.gameTime - plan.balance.spokenAt >= 45) {
      plan.balance.spokenAt = L.gameTime;
      add('balance', `${bal.side === 'me' ? `Advantage you vs ${plan.opponent}` : bal.label}: ${bal.why.join(', ')}`, false);
    }
  }
  if (plan.seen) {
    // Hans items vises når de SES (han kommer ud af fog), ikke når han købte dem - derfor "seen", og aldrig højt.
    const before = [...plan.seen.items];
    for (const id of completed) {
      const i = before.indexOf(id);
      if (i !== -1) before.splice(i, 1);
      else add('opp-item', `${plan.opponent} has ${itemName(id)} (seen ${mmss(L.gameTime)})`, false);
    }
    // Højt kun når han har ult og du ikke har.
    if (app.cfg.enemyAlerts && plan.seen.level < 6 && opp.level >= 6 && L.me.level < 6) add('opp-level', `${plan.opponent} has ult, you don't - avoid him`);
  }
  plan.seen = { items: completed, level: opp.level };
}

// "Lige nu": kun fakta om jer to + hvilke items i DIT build der svarer på hans.
function planNow(plan, L) {
  const opp = L?.matchup?.player;
  if (!opp || String(opp.champ?.key) !== plan.oppKey) return null;
  const me = L.me;
  const n = plan.opponent;
  const num = (x) => Math.round(x).toLocaleString('en-US');
  const lines = [];
  // Levels (står på TAB); med enemyAlerts også hvem der har ult.
  let lvl = `Level: you ${me.level}, ${n} ${opp.level}`;
  if (app.cfg.enemyAlerts) {
    if (me.level >= 6 && opp.level < 6) lvl += ` - you have ult, ${n} does not yet`;
    else if (opp.level >= 6 && me.level < 6) lvl += ` - ${n} has ult, you do not yet`;
  }
  lines.push(lvl);
  const diff = me.itemGold - opp.itemGold;
  lines.push(`Items: you ${num(me.itemGold)} g, ${n} ${num(opp.itemGold)} g last seen (${diff >= 0 ? '+' : ''}${num(diff)} for you)`);
  lines.push(`KDA: you ${me.kills}/${me.deaths}/${me.assists}, ${n} ${opp.kills}/${opp.deaths}/${opp.assists}`);
  const progress = (core, items) => core.filter((id) => items.includes(id));
  const liveGuide = guideNow(plan.myKey);
  if (liveGuide) plan.myCore = guideCore(liveGuide);
  const mine = progress(plan.myCore, me.itemIds);
  const his = progress(plan.oppCore, opp.itemIds);
  if (plan.myCore.length) lines.push(`Your core build: ${mine.length}/${plan.myCore.length}${mine.length ? ` (${mine.map(itemName).join(', ')})` : ''}`);
  if (plan.oppCore.length) lines.push(`${genitive(n)} typical core: ${his.length}/${plan.oppCore.length}${his.length ? ` (${his.map(itemName).join(', ')})` : ''}`);
  // Items i dit eget build (ikke ejet) med et bestemt tag - som valg, ikke ordre.
  const passives = ownedPassivesOf(me.itemIds); // fx ingen Profane Hydra når du har Ravenous Hydra (begge "Cleave")
  const options = (pred) => [...new Set(plan.myPool)]
    .filter((id) => !me.itemIds.includes(id) && isCompleted(dd.items[id]) && !dd.items[id].passives.some((p) => passives.has(p)) && pred(dd.items[id]))
    .slice(0, 2).map(itemName);
  const withOptions = (text, opts, label) => text + (opts.length ? `. ${label}: ${opts.join(', ')}` : '');
  const iAmAD = me.dmg.ad >= 0.5;
  if (iAmAD && opp.armor >= 40) lines.push(withOptions(`${n} has ${opp.armor} armor from items`, options((it) => it.tags.includes('ArmorPenetration')), 'Armor pen in your build'));
  if (!iAmAD && opp.mr >= 40) lines.push(withOptions(`${n} has ${opp.mr} magic resist from items`, options((it) => it.tags.includes('MagicPenetration')), 'Magic pen in your build'));
  const antiheal = opp.itemIds.find((id) => dd.items[id]?.antiheal);
  if (antiheal && (HEALERS.has(me.champ?.id) || me.healing)) lines.push(`${n} has anti-heal (${itemName(antiheal)}) - your healing is reduced`);
  if (opp.itemGold >= 2500 && opp.dmg.ad >= 0.7) lines.push(withOptions(`${genitive(n)} items are mostly AD`, options((it) => it.tags.includes('Armor')), 'Armor in your build'));
  if (opp.itemGold >= 2500 && opp.dmg.ap >= 0.7) lines.push(withOptions(`${genitive(n)} items are mostly AP`, options((it) => it.tags.includes('SpellBlock')), 'Magic resist in your build'));
  return lines;
}

// Din win rate mod en bestemt champion (OP.GG's counters-liste for din champion og rolle).
function matchupStats(build, opponentId) {
  const c = build?.counters?.find((x) => x.champion_id === Number(opponentId));
  return c && c.play ? { games: c.play, winRate: c.win / c.play } : null;
}

// Spiltype -> OP.GG-data. Summoner's Rift-typer bruger ranked; ARAM og URF har egne data.
// Ukendte typer: ranked på Summoner's Rift (map 11), ellers springes de over (null).
const SR_MODES = ['CLASSIC', 'SWIFTPLAY', 'PRACTICETOOL', 'TUTORIAL'];
function buildMode(gameMode, mapId) {
  if (!gameMode || SR_MODES.includes(gameMode)) return 'ranked';
  if (gameMode === 'ARAM' || mapId === 12) return 'aram';
  if (gameMode === 'URF' || gameMode === 'ARURF') return 'urf';
  return mapId === 11 ? 'ranked' : null;
}

// Finder build for championen. Uden rolle (blind pick) bruges championens hovedrolle.
async function getBuild(cfg, championId, position, gameMode, mapId) {
  const mode = buildMode(gameMode, mapId);
  if (mode === 'aram') return { build: await fetchBuild(cfg.region, 'aram', championId, 'none'), position: 'ARAM' };
  if (mode === 'urf') return { build: await fetchBuild(cfg.region, 'urf', championId, 'none'), position: 'URF' };
  if (!mode) throw new Error(`Game mode ${gameMode} has no builds on OP.GG`);
  if (position) return { build: await fetchBuild(cfg.region, 'ranked', championId, position), position };
  const probe = await fetchBuild(cfg.region, 'ranked', championId, 'MID');
  position = probe.summary?.positions?.[0]?.name || 'MID';
  return { build: position === 'MID' ? probe : await fetchBuild(cfg.region, 'ranked', championId, position), position };
}

// Kampe/win rate for den valgte rolle. Spiller man championen off-role, findes kun tallet for alle roller.
function roleStats(b) {
  const role = b.build.summary?.positions?.find((p) => p.name === b.position)?.stats;
  if (role) return { play: role.play, winRate: role.win_rate, scope: b.position };
  const all = b.build.summary?.average_stats;
  return all ? { play: all.play, winRate: all.win_rate, scope: 'all roles' } : null;
}

// OP.GG sorterer efter popularitet. 'smart' tager den højeste win rate blandt
// muligheder med mindst 25% af den mest spillede muligheds kampe (og mindst 100 kampe).
function rankOptions(options, cfg) {
  if (!options?.length) return [];
  if (cfg.buildChoice === 'popular') return options;
  const top = Math.max(...options.map((o) => o.play));
  const min = Math.max(100, top * 0.25);
  const wr = (o) => o.win / o.play;
  const solid = options.filter((o) => o.play >= min).sort((a, b) => wr(b) - wr(a));
  return [...solid, ...options.filter((o) => o.play < min)];
}

// ---------- Modstanderholdet ----------

function analyzeEnemies(enemyIds) {
  const champs = enemyIds.map((id) => dd.champions[id]).filter(Boolean);
  const n = champs.length;
  let ad = 0;
  let ap = 0;
  for (const c of champs) {
    const total = c.info.attack + c.info.magic || 1;
    ad += c.info.attack / total;
    ap += c.info.magic / total;
  }
  const healers = champs.filter((c) => HEALERS.has(c.id));
  const ccHeavy = champs.filter((c) => c.tags.includes('Tank') || c.tags.includes('Support')).length >= 3;
  return {
    champions: champs,
    adShare: n ? ad / n : 0,
    apShare: n ? ap / n : 0,
    adHeavy: n >= 2 && ad / n >= 0.68,
    apHeavy: n >= 2 && ap / n >= 0.5,
    healers,
    ccHeavy,
  };
}

// Vælger kun items, som championen faktisk bygger (OP.GG's item-pulje), så forslagene passer til klassen.
function counterItems(build, enemy, used) {
  const pool = [];
  for (const x of [...(build.last_items || []), ...(build.core_items || [])]) {
    // Kun færdige items (OP.GG's lister har også komponenter som B. F. Sword og Executioner's Calling).
    for (const id of x.ids) if (!pool.includes(id) && !used.has(id) && isCompleted(dd.items[id]) && !isBoots(dd.items[id])) pool.push(id);
  }
  const picks = [];
  const notes = [];
  const take = (pred, count, why) => {
    const found = pool.filter((id) => !picks.includes(id) && pred(dd.items[id] || { tags: [] })).slice(0, count);
    if (found.length) {
      picks.push(...found);
      notes.push(`${why}: ${found.map(itemName).join(', ')}`);
    }
  };
  if (enemy.healers.length) take((it) => it.antiheal, 1, `Anti-heal vs ${enemy.healers.map((c) => c.name).join(', ')}`);
  if (enemy.adHeavy) take((it) => it.tags.includes('Armor'), 2, `Armor (${pct(enemy.adShare)} AD)`);
  if (enemy.apHeavy) take((it) => it.tags.includes('SpellBlock'), 2, `Magic resist (${pct(enemy.apShare)} AP)`);
  return { picks, notes };
}

function chooseBoots(build, enemy, cfg) {
  const options = rankOptions(build.boots, cfg).map((b) => b.ids[0]);
  if (!options.length) return { boots: [], note: null };
  const has = (id) => options.includes(id);
  let main = options[0];
  let note = null;
  if (enemy?.adHeavy && has(BOOTS_ARMOR)) { main = BOOTS_ARMOR; note = 'Plated Steelcaps vs AD-heavy team'; }
  else if (enemy && (enemy.apHeavy || enemy.ccHeavy) && has(BOOTS_MR)) { main = BOOTS_MR; note = `Mercury's Treads vs ${enemy.apHeavy ? 'AP' : 'heavy CC'}`; }
  return { boots: [main, ...options.filter((id) => id !== main).slice(0, 1)], note };
}

// ---------- Anbefaling ----------

function itemBlock(type, ids) {
  const counts = new Map();
  for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
  return { type, hideIfSummonerSpell: '', showIfSummonerSpell: '', items: [...counts].map(([id, count]) => ({ id: String(id), count })) };
}

// ---------- Dine egne guide-builds ----------
// Builds fra en guide Tobias spiller efter (Nidalee, sendt 30/12-2026). Alle ligger i butikken og i vinduet; programmet
// anbefaler ét ud fra modstandernes klasser, og købsrådene i kampen følger det. Klik på et andet build for at skifte.
// Valget er en regel (klasser), ikke målte win rates. auto: false = vælges kun af dig.
const ZHONYAS = '3157';
const CRYPTBLOOM = '3137';
const GUIDE_BUILDS = {
  Nidalee: [
    { key: 'regular', name: 'Regular build', when: 'Works in most games', items: ['6655', '6653', '3020', '3137', '3157', '3089'] },
    { key: 'poke', name: 'Poke build', when: 'Mostly squishy enemies', items: ['6655', '3020', '6653', '4628', '3137', '3089'] },
    { key: 'snowball', name: 'Snowball build', when: 'Squishy enemies and you are ahead', items: ['4646', '4645', '3020', '3137', '3089', '3157'] },
    { key: 'sustain', name: 'Sustain build', when: 'Long fights', items: ['6655', '6620', '3158', '6653', '4628', '3137'], auto: false },
    { key: 'tanky', name: 'Vs tanks', when: 'Two or more tanks', items: ['6653', '3158', '4628', '6655', '3135', '3089'] },
    { key: 'chill', name: 'Chill build', when: 'For fun', items: ['3100', '8010', '3020', '3089', '4628', '3157'], auto: false },
  ],
  // Quinn jungle: de tre første items er rigtige core-kombinationer fra OP.GG (patch 16.24, alle ranks, hentet 31/12-2026),
  // stat = deres win rate. Støvler og de sidste pladser er valgt blandt OP.GG's støvler/sene items. onhit er fra Quinn top.
  Quinn: [
    { key: 'edge', name: 'Standard build', when: 'Works in most games', stat: '57.7% in 1,663 games', items: ['6698', '3009', '3814', '6676', '3036', '3031'] },
    { key: 'pen', name: 'Armor pen build', when: 'Two or more tanks', stat: '51.3% in 3,558 games', items: ['6698', '3009', '6676', '3036', '3031', '3026'] },
    { key: 'snowball', name: 'Snowball build', when: 'Squishy enemies and you are ahead', stat: '55.6% in 743 games', items: ['6697', '3009', '6676', '3031', '3036', '3814'] },
    { key: 'safe', name: 'Safe build', when: 'Three or more fighters or assassins', stat: '52.9% in 754 games', items: ['6698', '3008', '3814', '3036', '6673', '3026'] },
    { key: 'hubris', name: 'Hubris pen build', when: 'Early kills, but they build armor', stat: '54.0% in 2,815 games', items: ['6697', '3009', '6676', '3036', '3031', '3026'], auto: false },
    { key: 'crit', name: 'Crit build', when: 'Late game damage', stat: '61.8% in 434 games', items: ['6676', '3006', '3036', '3031', '6673', '3026'], auto: false },
    { key: 'antiheal', name: 'Anti-heal build', when: 'Only against heavy healing', stat: '43.9% in 246 games', items: ['6698', '3009', '6676', '3033', '3031', '3814'], auto: false },
    { key: 'onhit', name: 'On-hit build', when: 'Borrowed from Quinn top', stat: '53.8% in 756 top games', items: ['6672', '3006', '3153', '3036', '3031', '3026'], auto: false },
  ],
};
// Evelynn jungle: core-kombinationer fra OP.GG (patch 16.24, Emerald+, hentet 2/1-2027), alle med Dark Seal først.
GUIDE_BUILDS.Evelynn = [
  { key: 'standard', name: 'Standard build', when: 'Works in most games', stat: '57.0% in 1,634 games', items: ['3100', '3020', '3089', '4645', '3102', '3135'] },
  { key: 'ahead', name: 'Ahead build', when: '3+ more kills than deaths', stat: '74.9% in 2,128 games', items: ['3100', '3020', '3041', '3089', '4645', '3102'] },
  { key: 'mr', name: 'Magic resist build', when: 'Two or more tanks', stat: '53.7% in 1,635 games', items: ['3100', '3020', '3089', '3135', '4645', '3102'] },
  { key: 'cc', name: 'Vs crowd control', when: 'Three or more tanks or supports', stat: '57.0% in 547 games', items: ['3100', '3020', '3089', '3102', '4645', '3135'] },
];
const GUIDE_EARLY = { Evelynn: '1082' }; // Dark Seal ved første recall
const GUIDE_SWITCH = new Set(['Evelynn']); // alle builds starter ens: der må skiftes undervejs, så længe dine items passer
const GUIDE_TIPS = {
  Evelynn: [
    'Before level 6: farm and avoid their jungler. Gank only when it is free. Full clear goal: about 3:07.',
    'From level 6: gank isolated targets from camouflage. A yellow eye over an enemy means you are seen.',
    'Combo: W, wait until the heart is full, Q, E, more Q, then R to finish. The first Q must hit your target.',
    '3-second rule: kill, or get out. Go invisible, heal and re-enter, even if your team is still fighting.',
    'Level 9: swap to Farsight and look for enemies walking alone.',
  ],
};
// Dine egne kampe på championen: få mod mange dødsfald (kun når begge grupper har mindst 3 kampe).
function guideOwnTip(champKey) {
  const gs = history.games.filter((x) => String(x.championId) === String(champKey) && (!x.gameMode || x.gameMode === 'CLASSIC') && Number.isFinite(x.deaths) && (x.result === 'Sejr' || x.result === 'Nederlag'));
  const few = gs.filter((x) => x.deaths <= 5); const many = gs.filter((x) => x.deaths >= 7);
  if (few.length < 3 || many.length < 3) return null;
  const w = (l) => `${l.filter((x) => x.result === 'Sejr').length} of ${l.length}`;
  return `Your own games: you won ${w(few)} with 5 deaths or fewer, and ${w(many)} with 7 or more.`;
}
const GUIDE_ROLE = { Quinn: 'JUNGLE', Evelynn: 'JUNGLE' }; // buildene gælder kun i den rolle
const GUIDE_SOURCE = {
  Evelynn: 'Win rates: games with Dark Seal first that finished the first three items (OP.GG, patch 16.24, Emerald+). Mejai\'s looks better than it is, because it is bought when already ahead.',
  Quinn: 'Win rates: games that finished the first three items (OP.GG, patch 16.24, all ranks).',
};
// Regler: første der passer vinder, ellers det første build i listen.
const GUIDE_RULES = {
  Nidalee: ({ tanks, squishy, lead }) => (tanks >= 2 ? ['tanky', `They have ${tanks} tanks`]
    : squishy >= 3 && lead >= 3 ? ['snowball', `You are ahead and they have ${squishy} squishy champions`]
      : squishy >= 4 ? ['poke', `They have ${squishy} squishy champions`] : null),
  Quinn: ({ tanks, squishy, divers, lead }) => (tanks >= 2 ? ['pen', `They have ${tanks} tanks`]
    : squishy >= 3 && lead >= 3 ? ['snowball', `You are ahead and they have ${squishy} squishy champions`]
      : divers >= 3 ? ['safe', `They have ${divers} fighters or assassins`] : null),
  // last: 'ahead' holdes til forspringet er væk, så anbefalingen ikke hopper frem og tilbage.
  Evelynn: ({ tanks, cc, lead, last }) => (lead >= 3 || (last === 'ahead' && lead >= 1) ? ['ahead', 'You are ahead: Mejai\'s pays off']
    : tanks >= 2 ? ['mr', `They have ${tanks} tanks`]
      : cc >= 3 ? ['cc', `They have ${cc} tanks or supports`] : null),
};
const guideRole = (me) => (me ? (me.position || (me.hasSmite ? 'JUNGLE' : null)) : app.build?.position || null);
function guideList(champKey, mapNumber = 11, me = null) {
  const id = dd.champions[champKey]?.id;
  if (mapNumber !== 11 || !GUIDE_BUILDS[id]) return null;
  return GUIDE_ROLE[id] && guideRole(me) !== GUIDE_ROLE[id] ? null : GUIDE_BUILDS[id];
}
// me = din live-spiller (items, KDA) eller null i champion select.
function guideFor(champKey, enemyIds, me = null, mapNumber = 11) {
  const list = guideList(champKey, mapNumber, me);
  if (!list) return null;
  const klass = (enemyIds || []).map((id) => dd.champions[id]?.tags?.[0]).filter(Boolean);
  const n = (...t) => klass.filter((x) => t.includes(x)).length;
  const tanks = n('Tank'); const squishy = n('Marksman', 'Mage', 'Assassin', 'Support'); const divers = n('Fighter', 'Assassin');
  const lead = me ? me.kills - me.deaths : 0;
  const last = app.guideAuto?.champ === String(champKey) ? app.guideAuto : null;
  const champId = dd.champions[champKey].id;
  let key = list[0].key; let why = 'No clear reason for anything else against this team';
  if (klass.length < 3) why = 'Default until more of the enemy team is known';
  else [key, why] = GUIDE_RULES[champId]({ tanks, squishy, divers, lead, cc: n('Tank', 'Support'), last: last?.key }) || [key, why];
  // Har du færdige items, skiftes der kun til et build de passer i - ellers holdes det du er i gang med.
  const done = me ? me.itemIds.filter((id) => isCompleted(dd.items[id]) && !isBoots(dd.items[id])) : [];
  const fit = (b) => done.filter((id) => b.items.includes(id)).length;
  if (done.length) {
    const best = Math.max(...list.map(fit));
    const ok = (k) => k && fit(list.find((b) => b.key === k)) === best;
    if (last && last.key !== key && ok(last.key) && !(GUIDE_SWITCH.has(champId) && ok(key))) ({ key, why } = last);
    else if (!ok(key)) { key = list.find((b) => fit(b) === best).key; why = 'Fits the items you already have'; }
  }
  if (me) app.guideAuto = { champ: String(champKey), key, why };
  const manual = app.guideChoice?.champ === String(champKey) ? list.find((b) => b.key === app.guideChoice.key) : null;
  const active = manual || list.find((b) => b.key === key);
  // Mange der hopper på dig: Zhonya's før Cryptbloom.
  let items = active.items; let note = null;
  const z = items.indexOf(ZHONYAS); const c = items.indexOf(CRYPTBLOOM);
  if (divers >= 3 && c >= 0 && z > c) {
    items = [...items.filter((x) => x !== ZHONYAS)]; items.splice(c, 0, ZHONYAS);
    note = `Zhonya's before Cryptbloom: they have ${divers} fighters or assassins`;
  }
  return { list, early: GUIDE_EARLY[champId] || null, key: active.key, name: active.name, items, auto: key, why: manual ? 'Picked by you' : why, manual: Boolean(manual), note };
}
const guideCore = (guide) => guide.items.filter((id) => !isBoots(dd.items[id])).slice(0, 3);
const guideNow = (champKey) => (app.live?.guide && String(app.live.me.champ?.key) === String(champKey) ? app.live.guide : guideFor(champKey, app.pick?.enemyIds || []));
function guideView() {
  const key = app.live ? app.live.me.champ?.key : app.pick?.championId;
  const guide = app.live ? app.live.guide : app.pick && app.pick.gameMode !== 'ARAM' ? guideFor(key, app.pick.enemyIds) : null;
  if (!guide) return null;
  const owned = new Set(app.live ? app.live.me.itemIds : []);
  const item = (id) => ({ id, name: itemName(id), icon: dd.items[id]?.icon, owned: owned.has(id) });
  return { champion: dd.champions[key]?.name, key: guide.key, why: guide.why, note: guide.note, manual: guide.manual, source: GUIDE_SOURCE[dd.champions[key]?.id] || null,
    early: guide.early ? item(guide.early) : null, tips: [...(GUIDE_TIPS[dd.champions[key]?.id] || []), GUIDE_TIPS[dd.champions[key]?.id] ? guideOwnTip(key) : null].filter(Boolean),
    builds: [...guide.list].sort((a, b) => (b.key === guide.key) - (a.key === guide.key)).map((b) => ({ key: b.key, name: b.name, when: b.when, stat: b.stat || null, active: b.key === guide.key, recommended: b.key === guide.auto, items: (b.key === guide.key ? guide.items : b.items).map(item) })) };
}

// Matchup-data bruges kun når der er nok kampe bag (ellers er tallene støj).
const MATCHUP_MIN_GAMES = 150;

function recommend(build, cfg, enemyIds, matchup, mapNumber = 11, championId = null) {
  const enemy = cfg.adaptToEnemies && enemyIds.length ? analyzeEnemies(enemyIds) : null;
  const blocks = [];
  const notes = [];
  const used = new Set();
  const addUsed = (ids) => ids.forEach((id) => used.add(id));

  const skillOrder = build.skills?.[0]?.order || [];
  const skills = { start: skillOrder.slice(0, 3), max: build.skill_masteries?.[0]?.ids || [] };

  const vsName = matchup && (dd.champions[matchup.id]?.name || 'your opponent');
  if (matchup?.stats) notes.push(`Vs ${vsName}: ${pct(matchup.stats.winRate)} WR in ${matchup.stats.games.toLocaleString('en-US')} games${matchup.stats.games < MATCHUP_MIN_GAMES ? ' (few games - uncertain)' : ''}`);
  const mStart = matchup?.build?.starter_items?.[0];
  const useMStart = mStart && mStart.play >= MATCHUP_MIN_GAMES;
  const start = useMStart ? mStart : rankOptions(build.starter_items, { buildChoice: 'popular' })[0];
  if (useMStart) notes.push(`Starting items picked for the matchup vs ${vsName}`);
  if (start) blocks.push(itemBlock(`Start${useMStart ? ` vs ${vsName}` : ''}${skills.max.length ? ` - max ${skills.max.join(' > ')}` : ''}`, start.ids));

  // Guide-builds: det anbefalede først, så resten. OP.GG's build står bagefter.
  const guide = championId ? guideFor(championId, enemyIds, null, mapNumber) : null;
  if (guide) {
    if (guide.early) blocks.push(itemBlock(`Guide: first back`, [guide.early]));
    blocks.push(itemBlock(`Guide: ${guide.name} (use this)`, guide.items));
    for (const b of guide.list) if (b.key !== guide.key) blocks.push(itemBlock(`Guide: ${b.name}`, b.items));
    notes.push(`Guide build: ${guide.name} - ${guide.why}${guide.note ? `. ${guide.note}` : ''}`);
  }

  const cores = rankOptions(build.core_items, cfg);
  const core = cores[0];
  if (core) {
    blocks.push(itemBlock(`Core build (${pct(core.win / core.play)} WR)`, core.ids));
    addUsed(core.ids);
  }
  // Core i kampe mod din lane-modstander (samme valg-regel), når der er nok kampe og den er en anden.
  const mCore = rankOptions(matchup?.build?.core_items, cfg).find((c) => c.play >= MATCHUP_MIN_GAMES);
  if (mCore && (!core || mCore.ids.join() !== core.ids.join())) {
    blocks.push(itemBlock(`Core vs ${vsName} (${pct(mCore.win / mCore.play)} WR in ${mCore.play.toLocaleString('en-US')} games)`, mCore.ids));
    addUsed(mCore.ids);
  }

  const { boots, note: bootsNote } = chooseBoots(build, enemy, cfg);
  if (bootsNote) notes.push(bootsNote);
  addUsed(boots);

  if (enemy) {
    const counter = counterItems(build, enemy, used);
    if (counter.picks.length) {
      blocks.push(itemBlock('Vs the enemy team', counter.picks));
      addUsed(counter.picks);
      notes.push(...counter.notes);
    }
  }
  if (boots.length) blocks.push(itemBlock('Boots', boots));

  const alt = [];
  for (const c of cores.slice(1, 4)) for (const id of c.ids) if (!used.has(id) && !alt.includes(id)) alt.push(id);
  if (alt.length) blocks.push(itemBlock('Alternative core', alt));
  addUsed(alt);
  const late = (build.last_items || []).map((x) => x.ids[0]).filter((id) => !used.has(id) && isCompleted(dd.items[id])).slice(0, 8);
  if (late.length) blocks.push(itemBlock('Situational items', late));
  // Control Ward kan ikke købes i ARAM (map 12).
  blocks.push(itemBlock('Consumables', [2003, 2055].filter((id) => dd.items[id]?.maps[mapNumber] !== false)));

  const pagesOf = runePagesOf;
  let runeOptions = rankOptions(pagesOf(build), cfg).slice(0, 3);
  // Bedste rune-side i matchuppet først (fx "Mod Zed"), hvis der er nok kampe.
  const mRune = rankOptions(pagesOf(matchup?.build), cfg).find((r) => r.play >= MATCHUP_MIN_GAMES);
  if (mRune) {
    runeOptions = [{ ...mRune, matchup: vsName }, ...runeOptions.filter((r) => perkKey(r) !== perkKey(mRune))].slice(0, 3);
  }
  // Din egen side (Mine runer) står altid først og sættes automatisk - OP.GG's sider ligger som faner ved siden af.
  const mine = myRunePage(championId);
  if (mine) runeOptions = [mine, ...runeOptions.filter((r) => perkKey(r) !== perkKey(mine))].slice(0, 4);
  const spells = rankOptions(build.summoner_spells, { buildChoice: 'popular' })[0]?.ids || null;

  return { blocks, notes, skills, runeOptions, spells, enemy, matchup: matchup && { id: matchup.id, name: vsName, stats: matchup.stats, manual: matchup.manual } };
}

// ---------- Mine runer: din egen rune-side pr. champion (config.myRunes) ----------
// Samme form som OP.GG's rune-sider, så din side kan stå som første valg ved siden af dem.
// Shards pr. række (offense, flex, defense) - de findes ikke i Data Dragon.
const SHARD_ROWS = [[5008, 5005, 5007], [5008, 5010, 5001], [5011, 5013, 5001]];

function runePagesOf(b) {
  const pages = (b?.rune_pages || []).flatMap((p) => p.builds || []);
  return pages.length ? pages : b?.runes || [];
}

// Tjekker at siden kan sættes på den nuværende patch (Data Dragon): keystone + 3 runer i hovedgrenen,
// 2 runer fra forskellige rækker i den anden gren og én shard i hver række. Fejl har en dansk forklaring.
function validRunePage(p) {
  const n = Number;
  const tree = (id) => (dd.trees || []).find((t) => t.id === n(id));
  const primary = tree(p?.primary_page_id);
  const secondary = tree(p?.secondary_page_id);
  if (!primary || !secondary) throw new Error('unknown rune tree');
  if (primary === secondary) throw new Error('the two trees must be different');
  const pr = (p.primary_rune_ids || []).map(n);
  if (pr.length !== 4 || pr.some((id, i) => !primary.slots[i]?.includes(id))) throw new Error(`pick one rune in each row of ${primary.name}`);
  const row = (id) => secondary.slots.findIndex((s, i) => i > 0 && s.includes(id));
  const sr = (p.secondary_rune_ids || []).map(n).sort((a, b) => row(a) - row(b));
  if (sr.length !== 2 || sr.some((id) => row(id) < 1) || row(sr[0]) === row(sr[1])) throw new Error(`pick 2 runes from different rows of ${secondary.name}`);
  const sh = (p.stat_mod_ids || []).map(n);
  if (sh.length !== 3 || sh.some((id, i) => !SHARD_ROWS[i].includes(id))) throw new Error('pick one shard in each row');
  return { primary_page_id: primary.id, primary_rune_ids: pr, secondary_page_id: secondary.id, secondary_rune_ids: sr, stat_mod_ids: sh };
}

// Klientens rune-side (/lol-perks/v1/currentpage) -> samme form.
function pageFromClient(page) {
  const ids = (page?.selectedPerkIds || []).map(Number);
  return { primary_page_id: page?.primaryStyleId, primary_rune_ids: ids.slice(0, 4), secondary_page_id: page?.subStyleId, secondary_rune_ids: ids.slice(4, 6), stat_mod_ids: ids.slice(6, 9) };
}

const myRunesWarned = new Set();
function myRunePage(championId) {
  const saved = championId ? app.cfg.myRunes?.[String(championId)] : null;
  if (!saved) return null;
  try {
    return { ...validRunePage(saved), mine: true, play: 0, win: 0 };
  } catch (e) {
    if (!myRunesWarned.has(String(championId))) {
      myRunesWarned.add(String(championId));
      log(`Your rune page for ${dd.champions[championId]?.name || championId} doesn't fit this patch (${e.message}) - using OP.GG's. Fix it under "My runes".`);
    }
    return null;
  }
}

function saveMyRunes(championId, page) {
  const all = { ...(app.cfg.myRunes || {}) };
  if (page) all[String(championId)] = page;
  else delete all[String(championId)];
  if (!saveConfigValue('myRunes', all)) throw new Error('Could not save to config.json (see the log)');
  app.cfg = { ...app.cfg, myRunes: all };
  myRunesWarned.delete(String(championId));
  log(page ? `Your rune page for ${dd.champions[championId]?.name || championId} is saved - it will be set automatically from now on.`
    : `Your rune page for ${dd.champions[championId]?.name || championId} is deleted - using OP.GG's again.`);
}

// Gemt/slettet side til den champion du står med i champion select: sæt den med det samme.
async function reapplyMyRunes(championId) {
  if (app.live || !app.pick || app.pick.championId !== championId || !app.build || !app.rec) return false;
  app.rec = recommend(app.build.build, app.cfg, app.pick.enemyIds, app.lastMatchup || null, app.pick.gameMode === 'ARAM' ? 12 : 11, championId);
  if (!app.cfg.setRunes || !app.client || !app.rec.runeOptions.length) return false;
  await applyRuneChoice(0);
  return true;
}

// Startpunkt i rune-editoren: din gemte side, ellers den side der vises nu, ellers OP.GG's bedste.
async function runeStartPage(championId) {
  const saved = app.cfg.myRunes?.[String(championId)];
  if (saved) { try { return { page: validRunePage(saved), source: 'mine' }; } catch {} }
  if (app.pick?.championId === championId && app.rec?.runeOptions?.length) {
    const r = app.rec.runeOptions[app.runeIndex] || app.rec.runeOptions[0];
    try { return { page: validRunePage(r), source: 'opgg' }; } catch {}
  }
  const { build } = await getBuild(app.cfg, championId, null, 'CLASSIC');
  for (const r of rankOptions(runePagesOf(build), app.cfg)) {
    try { return { page: validRunePage(r), source: 'opgg' }; } catch {}
  }
  return { page: null, source: null };
}

function runeTreesView() {
  const rune = (id) => ({ id, name: runeName(id), icon: dd.runes[id]?.icon || null });
  return {
    trees: (dd.trees || []).map((t) => ({ ...rune(t.id), slots: t.slots.map((s) => s.map(rune)) })),
    shards: SHARD_ROWS.map((r) => r.map(rune)),
    champions: Object.values(dd.champions).map((c) => ({ id: Number(c.key), name: c.name, icon: c.icon })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function myRunesView() {
  const rune = (id) => ({ name: runeName(id), icon: dd.runes[id]?.icon || null });
  return Object.entries(app.cfg.myRunes || {}).map(([id, p]) => ({
    championId: Number(id),
    champion: champView(id),
    keystone: rune(p.primary_rune_ids?.[0]),
    secondary: rune(p.secondary_page_id),
    runes: [...(p.primary_rune_ids || []).slice(1), ...(p.secondary_rune_ids || [])].map((r) => runeName(r)),
  })).sort((a, b) => a.champion.name.localeCompare(b.champion.name));
}

// ---------- Wincons: hvem bærer hvert hold ----------
// Regel (vises i vinduet): carry-vægt efter championens klasse (Data Dragon) + hvor meget dens win rate stiger
// fra korte til lange kampe (OP.GG game_lengths i rollen). Højeste score = holdets wincon.
// Champions hvis win rate falder tydeligt i lange kampe, står som "farligst tidligt".
const CARRY_WEIGHT = { Marksman: 3, Mage: 2.5, Assassin: 2.5, Fighter: 2, Tank: 1, Support: 0.5 };
const CLASS_DA = { Marksman: 'marksman', Mage: 'mage', Assassin: 'assassin', Fighter: 'fighter', Tank: 'tank', Support: 'support' };
const WINCON_CURVE = 0.03; // 3 procentpoint fra <25 min til 40+ min = tydeligt tidlig/sen champion
const TEAM_CURVE_DIFF = 0.01; // holdenes gennemsnit skal være mindst 1 procentpoint fra hinanden
const pp = (x) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(1)} percentage points`;

// Win rate i 40+ min-kampe minus win rate i kampe under 25 min (null uden data).
function curveOf(build) {
  const g = (build?.game_lengths || []).filter((x) => typeof x.rate === 'number');
  return g.length >= 2 ? g[g.length - 1].rate - g[0].rate : null;
}

// Holdets roller: de kendte (champion select/live) + OP.GG's rollefordeling for resten (som laneOpponent).
async function teamRoles(cfg, members) {
  const roles = new Map();
  for (const m of members) if (POSITIONS.includes(m.position) && ![...roles.values()].includes(m.position)) roles.set(m.id, m.position);
  const free = members.filter((m) => !roles.has(m.id)).map((m) => m.id);
  if (!free.length) return roles;
  const open = POSITIONS.filter((p) => ![...roles.values()].includes(p));
  const rates = await roleRates(cfg, free);
  let best = { score: -1, roles: [] };
  const assign = (i, used, score) => {
    if (i === free.length) { if (score > best.score) best = { score, roles: [...used] }; return; }
    for (const pos of open) {
      if (used.includes(pos)) continue;
      used.push(pos);
      assign(i + 1, used, score + (rates[free[i]]?.[pos] || 0));
      used.pop();
    }
  };
  assign(0, [], 0);
  free.forEach((id, i) => { if (best.roles[i]) roles.set(id, best.roles[i]); });
  return roles;
}

async function winconEntry(cfg, id, position) {
  const champ = dd.champions[id];
  const build = POSITIONS.includes(position) ? await fetchBuild(cfg.region, 'ranked', id, position).catch(() => null) : null;
  const cls = champ?.tags?.[0] || null;
  let weight = CARRY_WEIGHT[cls] ?? 1;
  if (position === 'SUPPORT') weight *= 0.4; // få guld: sjældent den der bærer
  const curve = curveOf(build);
  const stats = build ? roleStats({ build, position }) : null;
  const timing = curve == null ? null : curve >= WINCON_CURVE ? 'late' : curve <= -WINCON_CURVE ? 'early' : 'even';
  return {
    id: String(id), name: champ?.name || String(id), icon: champ?.icon || null, position: position || null,
    cls, curve, timing, winRate: stats?.winRate ?? null, games: stats?.play ?? null,
    counters: (build?.counters || []).map((c) => ({ champion_id: c.champion_id, play: c.play, win: c.win })),
    score: weight + Math.max(curve || 0, 0) * 10,
    weight,
  };
}

function winconReasons(e) {
  const out = [];
  if (e.cls) out.push(`${CLASS_DA[e.cls] || e.cls}${e.position ? ` (${e.position})` : ''}`);
  if (e.curve != null) out.push(`win rate ${pp(e.curve)} from games under 25 min to 40+ min (OP.GG)`);
  return out;
}

async function analyzeWincons(cfg, allies, enemies, myId) {
  const side = async (members) => {
    const roles = await teamRoles(cfg, members);
    const list = await Promise.all(members.map((m) => winconEntry(cfg, m.id, roles.get(m.id) || null)));
    const sorted = [...list].sort((a, b) => b.score - a.score || (b.winRate || 0) - (a.winRate || 0));
    const wincon = sorted[0] || null;
    // Farligst tidligt: en carry hvis win rate falder tydeligt i lange kampe (snowballer) - hvis ikke allerede wincon.
    const early = list.filter((e) => e !== wincon && e.timing === 'early' && e.weight >= 2).sort((a, b) => a.curve - b.curve)[0] || null;
    const curves = list.map((e) => e.curve).filter((c) => c != null);
    return { wincon, early, members: list, avgCurve: curves.length ? curves.reduce((s, c) => s + c, 0) / curves.length : null, count: members.length };
  };
  const [ally, enemy] = await Promise.all([side(allies), side(enemies)]);
  const myPos = myId ? ally.members.find((m) => m.id === String(myId))?.position : null;
  const estimate = cfg.winEstimate ? draftEstimate(ally.members, enemy.members, myId, myPos) : null;
  return { ally, enemy, myId: myId ? String(myId) : null, estimate };
}

// Holdene fra champion select eller live -> analysen (i baggrunden; OP.GG-svarene caches i 6 timer).
function updateWincons(allies, enemies, myId) {
  if ((!app.cfg.wincons && !app.cfg.winEstimate) || !allies.length || !enemies.length) return;
  const key = [allies, enemies].map((t) => t.map((m) => `${m.id}:${m.position || ''}`).sort().join(',')).join('|');
  if (key === app.winconKey) return;
  app.winconKey = key;
  analyzeWincons(app.cfg, allies, enemies, myId)
    .then((w) => {
      if (app.winconKey !== key) return;
      // Samme wincons som før (fx kun rollerne blev kendt i kampen): ingen ny log-linje.
      const names = `${w.ally.wincon?.name}|${w.enemy.wincon?.name}`;
      if (names !== app.wincons?.names) log(`Wincons: yours ${w.ally.wincon?.name || '?'}, theirs ${w.enemy.wincon?.name || '?'}.`);
      app.wincons = { ...w, names };
      broadcast();
    })
    .catch((e) => log(`Wincon analysis failed: ${e.message}`));
}

function winconsFromSession(session) {
  const pos = (m) => POSITION_MAP[m.assignedPosition] || null;
  const allies = (session.myTeam || []).filter((m) => m.championId > 0).map((m) => ({ id: m.championId, position: pos(m) }));
  const enemies = (session.theirTeam || []).filter((m) => m.championId > 0).map((m) => ({ id: m.championId, position: null }));
  const me = session.myTeam?.find((m) => m.cellId === session.localPlayerCellId);
  updateWincons(allies, enemies, me?.championId > 0 ? me.championId : null);
}

function winconsFromLive(L) {
  const m = (p) => ({ id: Number(p.champ?.key), position: LIVE_POSITION[p.position] || null });
  const allies = L.allies.filter((p) => p.champ).map(m);
  const enemies = L.enemies.filter((p) => p.champ).map(m);
  updateWincons(allies, enemies, L.me.champ?.key);
}

// Status i kampen: wincon-championens styrke (items, kills, level - samme mål som "fed") mod holdets gennemsnit.
const WINCON_AHEAD = 1.2;
const WINCON_BEHIND = 0.85;
// De første 5 min er item-guld og level for små til at sige noget (kun kills tæller som fed).
const WINCON_STATUS_FROM = 300;
function winconStatus(p, team, gameTime = Infinity) {
  const avg = team.reduce((s, x) => s + Math.max(threatOf(x), 1), 0) / (team.length || 1);
  const ratio = Math.max(threatOf(p), 1) / avg;
  const fed = (p.kills - p.deaths >= 3 && p.kills >= 4) || (ratio >= 1.4 && p.kills >= 3);
  const early = gameTime < WINCON_STATUS_FROM;
  const state = fed ? 'fed' : early ? 'even' : ratio >= WINCON_AHEAD ? 'ahead' : ratio <= WINCON_BEHIND ? 'behind' : 'even';
  return { state, ratio: Math.round(ratio * 100) / 100, kda: `${p.kills}/${p.deaths}/${p.assists}` };
}

const WINCON_STATE = { fed: 'FED', ahead: 'Ahead', even: 'Even', behind: 'Behind' };

function winconLive(L, W) {
  if (!L || !W) return null;
  const find = (list, id) => list.find((p) => String(p.champ?.key) === String(id));
  const out = {};
  for (const [k, list] of [['ally', L.allies], ['enemy', L.enemies]]) {
    const p = W[k].wincon && find(list, W[k].wincon.id);
    out[k] = p ? winconStatus(p, list, L.gameTime) : null;
    // En anden end wincon'en er blevet den stærkeste og fed: den bærer holdet nu.
    const carry = list.filter((x) => x !== p).map((x) => ({ x, s: winconStatus(x, list, L.gameTime) })).filter((o) => o.s.state === 'fed')
      .sort((a, b) => b.s.ratio - a.s.ratio)[0];
    out[`${k}New`] = carry ? { id: String(carry.x.champ?.key), name: carry.x.champ?.name || carry.x.name, icon: carry.x.champ?.icon, ...carry.s } : null;
  }
  return out;
}

// Konkrete råd ud fra analysen (+ status i kampen). Kun regler, ingen gæt om spillerne.
function winconAdvice(W, live) {
  const lines = [];
  const ew = W.enemy.wincon;
  const aw = W.ally.wincon;
  if (ew) {
    const st = live?.enemy?.state;
    if (st === 'fed') lines.push(`${ew.name} is fed: don't fight without backup, and focus ${ew.name} in teamfights.`);
    else if (st === 'ahead') lines.push(`${ew.name} is getting ahead: give no more kills - play safe on that side of the map.`);
    else lines.push(`Don't let ${ew.name} get fed: no 1v1s you're not sure to win, and ward where ${ew.name} goes.`);
    if (ew.timing === 'late') lines.push(`${ew.name} scales with time: take Drakes, Grubs and turrets early, and end before 30-35 min if you can.`);
    if (ew.timing === 'early') lines.push(`${ew.name} is strongest early: survive the first 15 min and the threat drops.`);
  }
  if (W.enemy.early) lines.push(`${W.enemy.early.name} is most dangerous early (snowballer) - give no early kills.`);
  if (live?.enemyNew) lines.push(`${live.enemyNew.name} (${live.enemyNew.kda}) is carrying them now - treat ${live.enemyNew.name} as their wincon.`);
  if (aw) {
    if (aw.id === W.myId) lines.push("You are your team's wincon: your deaths cost the most - farm safely and join the big fights.");
    else if (live?.ally?.state === 'behind') lines.push(`Your wincon ${aw.name} is behind: help ${aw.name} with farm and vision, or find someone else who can carry.`);
    else lines.push(`Play around ${aw.name}: be ready when ${aw.name} fights, and give ${aw.name} room to farm.`);
  }
  if (live?.allyNew && live.allyNew.id !== W.myId) lines.push(`${live.allyNew.name} (${live.allyNew.kda}) is your strongest right now - play around ${live.allyNew.name}.`);
  const a = W.ally.avgCurve;
  const e = W.enemy.avgCurve;
  if (a != null && e != null) {
    if (a - e >= TEAM_CURVE_DIFF) lines.push(`Your team scales better (average ${pp(a)} vs ${pp(e)}): play safe early - the game gets easier the longer it goes.`);
    else if (e - a >= TEAM_CURVE_DIFF) lines.push(`Their team scales better (average ${pp(e)} vs ${pp(a)}): push early - objectives and turrets before 25 min.`);
  }
  return lines;
}

// ---------- Jungle-plan (champion select og de første 10 min) ----------
// Kun når du spiller jungle. Lanerne ud fra OP.GG's matchup-tal (din laners win rate mod sin modstander, mindst
// MATCHUP_MIN_GAMES kampe), din duel mod deres jungler og deres junglers timing (win rate under 25 min mod 40+ min).
// Rådene fra coach-researchen (docs/research-coach.md): spil for lanes der kan vinde, gank ikke lanes der taber,
// invadér når du er stærkest, start i modsatte side af deres jungler. Grænserne 51,5 % / 48,5 % som i vinduet.
const JG_LANES = [['TOP', 'Top'], ['MID', 'Mid'], ['ADC', 'Bot'], ['SUPPORT', 'Bot']];
const JG_WIN = 0.515;
const JG_LOSE = 0.485;
function jgPlan(W) {
  if (!W?.ally?.members || !W?.enemy?.members) return null;
  const me = W.ally.members.find((m) => m.id === W.myId);
  if (!me || me.position !== 'JUNGLE') return null;
  const vs = (a, b) => {
    const c = a?.counters?.find((x) => String(x.champion_id) === String(b?.id));
    return c && c.play >= MATCHUP_MIN_GAMES ? { wr: c.win / c.play, games: c.play } : null;
  };
  const at = (side, p) => W[side].members.find((m) => m.position === p) || null;
  const byLane = new Map();
  for (const [p, lane] of JG_LANES) {
    const a = at('ally', p); const b = at('enemy', p);
    if (!a || !b) continue;
    const m = vs(a, b);
    if (!byLane.has(lane)) byLane.set(lane, { lane, pairs: [] });
    byLane.get(lane).pairs.push({ ally: a.name, allyIcon: a.icon, enemy: b.name, enemyIcon: b.icon, wr: m?.wr ?? null, games: m?.games ?? null });
  }
  const lanes = [...byLane.values()].map((l) => {
    const ws = l.pairs.filter((x) => x.wr != null).map((x) => x.wr);
    const wr = ws.length ? ws.reduce((t, x) => t + x, 0) / ws.length : null;
    return { ...l, wr, verdict: wr == null ? null : wr >= JG_WIN ? 'win' : wr <= JG_LOSE ? 'lose' : 'even' };
  });
  const ej = at('enemy', 'JUNGLE');
  const duel = ej ? vs(me, ej) : null;
  const play = lanes.filter((l) => l.verdict === 'win').sort((a, b) => b.wr - a.wr);
  const avoid = lanes.filter((l) => l.verdict === 'lose').sort((a, b) => a.wr - b.wr);
  const pairs = (l) => l.pairs.map((x) => `${x.ally} vs ${x.enemy}${x.wr != null ? ` ${pct0(x.wr)}` : ''}`).join(', ');
  const lines = [];
  if (play.length) lines.push(`Play for ${play.map((l) => l.lane.toLowerCase()).join(' and ')} (${play.map(pairs).join('; ')}): those lanes usually win the matchup - put your first ganks and cover there.`);
  else if (lanes.some((l) => l.wr != null)) lines.push('No lane clearly wins its matchup: finish your clear, and play for the lane that looks best after the first minutes.');
  for (const l of avoid) lines.push(`${l.lane} usually loses the matchup (${pairs(l)}): don't spend your early ganks here - if the lane is behind, clear that side instead.`);
  if (ej && duel) {
    if (duel.wr >= JG_WIN) lines.push(`You usually beat ${ej.name} (${pct0(duel.wr)} in ${gnum(duel.games)} games): invade their side when they show on the other.`);
    else if (duel.wr <= JG_LOSE) lines.push(`${ej.name} usually beats you (${pct0(duel.wr)} for you in ${gnum(duel.games)} games): avoid 1v1s and Scuttle fights without your laner, and start on the opposite side.`);
  }
  if (ej?.timing === 'early') lines.push(`${ej.name} is strongest early (win rate drops in long games): watch for invades the first 10 min - take camps on the other side rather than fight for them.`);
  else if (ej?.timing === 'late') lines.push(`${ej.name} scales with time: pressure them early - take their camps and Scuttle when they show on the other side.`);
  if (!lines.length) return null;
  return {
    lanes: lanes.map((l) => ({ lane: l.lane, verdict: l.verdict, wr: l.wr, pairs: l.pairs })),
    enemyJg: ej ? { name: ej.name, icon: ej.icon, timing: ej.timing } : null,
    duel, play: play.map((l) => l.lane), avoid: avoid.map((l) => l.lane), lines,
    sources: [
      { name: "Matchup stats: OP.GG (your laner's win rate vs their opponent)", url: 'https://op.gg/lol' },
      { name: SRC.jgMyths.name, url: SRC.jgMyths.url },
      { name: SRC.exyuGank.name, url: SRC.exyuGank.url },
    ],
  };
}

function winconsView() {
  const W = app.wincons;
  if (!W || !app.cfg.wincons) return null;
  const live = app.live ? winconLive(app.live, W) : null;
  const entry = (e, st) => e && {
    id: e.id, name: e.name, icon: e.icon, position: e.position, timing: e.timing,
    reasons: winconReasons(e), me: e.id === W.myId,
    state: st ? { ...st, label: WINCON_STATE[st.state] } : null,
  };
  return {
    ally: { wincon: entry(W.ally.wincon, live?.ally), early: entry(W.ally.early), count: W.ally.count },
    enemy: { wincon: entry(W.enemy.wincon, live?.enemy), early: entry(W.enemy.early), count: W.enemy.count },
    advice: winconAdvice(W, live),
    live: Boolean(live),
  };
}

// ---------- Objective-vagt og "omsæt føringen" (under kampen) ----------
// Timere fra League Wiki, patch 26.1 (docs/research-coach.md): drage 5:00 og 5 min efter den forrige er dræbt,
// voidgrubs 8:00 (forsvinder 14:45), Rift Herald 15:00 (forsvinder 19:45), Baron 20:00 og 6 min efter den forrige.
// Forberedelse 60-90 sek. før (dodge.gg/metabot). Elder (efter en drage-sjæl) beregnes ikke.
const OBJ_TIMES = { DRAGON_FIRST: 300, DRAGON_RESPAWN: 300, GRUBS: 480, GRUBS_GONE: 885, HERALD: 900, HERALD_GONE: 1185, BARON_FIRST: 1200, BARON_RESPAWN: 360 };
const OBJ_PREP_SEC = 90;   // "køb og vær klar" - halvandet minut før
const OBJ_DEAD_SEC = 40;   // "du er død når den spawner" - tjekkes de sidste 40 sek.
const LEAD_FROM = 6 * 60;  // "omsæt føringen" fra 6 min ...
const LEAD_TO = 25 * 60;   // ... til 25 min (derefter er det teamfights)

// events = live-API'ets kill-feed, score = drager pr. hold (analyzeLive), replay = et replay (ingen monster-hændelser).
function objectiveTimers(events, gameTime, score, replay = false) {
  const ev = events || [];
  const last = (name) => ev.filter((e) => e.EventName === name).reduce((a, e) => (!a || e.EventTime > a.EventTime ? e : a), null);
  const out = [];
  const soul = score && (score.ORDER?.dragons >= 4 || score.CHAOS?.dragons >= 4);
  if (!soul) {
    const ld = last('DragonKill');
    out.push({ key: 'dragon', name: 'Dragon', side: 'bot', at: ld ? ld.EventTime + OBJ_TIMES.DRAGON_RESPAWN : OBJ_TIMES.DRAGON_FIRST, gone: Infinity });
  }
  // Void Grubs: i rigtige kampe kommer HordeKill-hændelserne (set i 3 kampe 12/2026), så de står på listen til 3 er
  // taget eller de forsvinder (14:45). Kun i replays (ingen monster-hændelser) står de i 90 sek. efter spawn.
  const grubKills = ev.filter((e) => e.EventName === 'HordeKill').length;
  if (grubKills < 3) out.push({ key: 'grubs', name: 'Void Grubs', side: 'top', at: OBJ_TIMES.GRUBS, gone: replay ? OBJ_TIMES.GRUBS + 90 : OBJ_TIMES.GRUBS_GONE, taken: grubKills });
  if (!last('HeraldKill')) out.push({ key: 'herald', name: 'Rift Herald', side: 'top', at: OBJ_TIMES.HERALD, gone: OBJ_TIMES.HERALD_GONE });
  const lb = last('BaronKill');
  out.push({ key: 'baron', name: 'Baron', side: 'top', at: lb ? lb.EventTime + OBJ_TIMES.BARON_RESPAWN : OBJ_TIMES.BARON_FIRST, gone: Infinity });
  return out
    .map((o) => ({ ...o, in: Math.round(o.at - gameTime), up: gameTime >= o.at }))
    .filter((o) => !o.up || gameTime < o.gone)
    .sort((a, b) => a.at - b.at);
}

// Det næste objective (kommer inden for sec sekunder eller er oppe nu).
const nextObjective = (objs, sec) => objs.find((o) => o.up || o.in <= sec) || null;

// Konkret næste skridt når du er foran. KUN pålidelige tal: kill-feedet mod din lane-modstander (laner), eller holdets
// kills/tårne/drager (jungler). Aldrig modstanderens items/CS/level, og aldrig "foran deres jungler".
function leadAdvice(L, objs) {
  if (L.gameTime < LEAD_FROM || L.gameTime > LEAD_TO) return null;
  const jungle = L.me.position === 'JUNGLE' || (!L.me.position && L.me.hasSmite);
  const next = nextObjective(objs, 120);
  if (jungle) {
    const edge = teamEdge(L);
    if (edge.side !== 'ahead') return null;
    const text = next ? `${next.up ? `${next.name} is up` : `${next.name} in ${mmss(next.in)}`}: ${next.up ? 'take it while you are ahead' : 'clear your camps toward it and be there when it spawns'}.`
      : 'Take enemy camps or gank the lane that is ahead - a lead must turn into objectives.';
    return { text: `Your team is ahead (${edge.why}). ${text}`, short: next ? `Your team is ahead - go to ${next.name}` : 'Your team is ahead - take camps or gank' };
  }
  const opp = L.matchup?.player;
  if (!opp) return null;
  const name = opp.champ?.name || opp.name;
  const bal = killBalance(L, L.me, opp, name);
  if (bal.side !== 'me') return null;
  let text;
  if (next) text = `${next.up ? `${next.name} is up` : `${next.name} in ${mmss(next.in)}`}: push your wave and go to ${next.name}.`;
  else text = 'Pressure the turret, or push and help another lane - a lead must turn into turrets and Drakes.';
  return { text: `You're ahead of ${name} (${bal.why.join(', ')}). ${text}`, short: next ? `You're ahead - go to ${next.name}` : "You're ahead - pressure the turret or help another lane" };
}

function objectiveView(L) {
  if (!app.cfg.objectiveCoach || !L?.objectives) return null;
  const list = L.objectives.slice(0, 3).map((o) => ({ key: o.key, name: o.name, side: o.side, in: o.in, up: o.up,
    text: o.up ? (o.key === 'grubs' ? grubsText(o, L.replay).replace(/^Void Grubs /, '') : 'up now') : `in ${mmss(o.in)}`, soon: !o.up && o.in <= OBJ_PREP_SEC }));
  const lines = [];
  const next = nextObjective(L.objectives, OBJ_PREP_SEC);
  const jungle = L.me.position === 'JUNGLE' || (!L.me.position && L.me.hasSmite);
  if (next) {
    const respawn = L.me.isDead ? L.me.respawn : 0;
    if (respawn && !next.up && respawn > next.in) lines.push(`You'll be dead when ${next.name} spawns (${Math.round(respawn)} sec) - ping your team away from the fight.`);
    else if (!next.up) lines.push(`${next.name} in ${mmss(next.in)}: ${jungle ? 'finish your camps' : 'push your wave'}${(L.gold || 0) >= 1000 ? ', recall and buy' : ''}, and be at the pit early. Don't die right before.`);
  }
  return { list, lines };
}

// Void Grubs til tekst: live kommer HordeKill-hændelserne, så "oppe (n/3 taget)". Kun i replays (ingen hændelser for
// monstre) ved vi ikke om de er taget.
function grubsText(o, replay) {
  if (replay) return 'Void Grubs spawned (kills not reported - may be taken)';
  return `Void Grubs up (${o.taken || 0}/3 taken)`;
}

// Den ene objective-linje pr. spawn (ca. 60 sek. før): afløser "om halvandet minut", coachens "obj", "go to X" og
// Control Ward-rådet. "Recall and buy" kun med mindst 1.000 g; jungleren: "finish camps".
const OBJ_LINE_SEC = 60;
function objectiveLine(L, o) {
  const jungle = L.me.position === 'JUNGLE' || (!L.me.position && L.me.hasSmite);
  const gold = (L.gold || 0) >= 1000;
  if (jungle) return `${o.name} in 60 - ${gold ? 'recall and buy' : 'finish camps'}, then go`;
  return `${o.name} in 60 - ${gold ? 'push, recall and buy' : 'push your wave'}, then go`;
}

// Stemmen (egen side + neutrale timere): én linje ca. 1 minut før et objective, og hvis du er død når det spawner.
// Kører med objective-vagten eller live-coachen (coachens egen "obj" er kun i vinduet, så det aldrig siges to gange).
function announceObjectives(L, say) {
  if (!(app.cfg.objectiveCoach || app.cfg.liveCoach) || !L.objectives) return;
  const done = app.objSpoken || (app.objSpoken = new Set());
  const jungle = L.me.position === 'JUNGLE' || (!L.me.position && L.me.hasSmite);
  for (const o of L.objectives) {
    if (o.up) continue;
    const id = `${o.key}@${o.at}`;
    const the = o.name.toLowerCase() === 'dragon' ? 'The Dragon' : o.name;
    // Jungler: grubs og drage på samme tid -> kun dragen (coachens "pick Dragon").
    const clash = jungle && o.key === 'grubs' && L.objectives.some((d) => d.key === 'dragon' && Math.abs(d.at - o.at) <= 60);
    if (!L.me.isDead && !clash && o.in <= OBJ_LINE_SEC && o.in > OBJ_LINE_SEC - 20 && !done.has(`${id}:prep`)) {
      if (say('objective', objectiveLine(L, o))) done.add(`${id}:prep`);
    }
    if (L.me.isDead && o.in <= OBJ_DEAD_SEC && o.in > 0 && L.me.respawn > o.in && !done.has(`${id}:dead`)) {
      if (say('objective-dead', `${the} spawns before you respawn - ping off`)) done.add(`${id}:dead`);
    }
  }
}

// ---------- Wincon i kampgennemgangen ----------
// Under kampen: deres wincons kills (hvem der døde) og den højeste status den nåede. Gemmes i history.json.
const WINCON_RANK = { behind: 0, even: 1, ahead: 2, fed: 3 };
function trackWincon(g, L, e) {
  const W = app.wincons;
  if (!W?.enemy?.wincon) return;
  const ew = L.enemies.find((p) => String(p.champ?.key) === W.enemy.wincon.id);
  const aw = W.ally.wincon && L.allies.find((p) => String(p.champ?.key) === W.ally.wincon.id);
  if (!g.wincon) g.wincon = { enemy: { id: W.enemy.wincon.id, name: W.enemy.wincon.name, peak: null, kills: [] }, ally: aw ? { id: W.ally.wincon.id, name: W.ally.wincon.name, me: aw === L.me, peak: null } : null };
  const w = g.wincon;
  if (e && ew && e.KillerName && (e.KillerName === ew.key || e.KillerName === ew.name)) {
    const victim = L.allies.find((p) => p.key === e.VictimName || p.name === e.VictimName);
    if (victim) w.enemy.kills.push({ t: e.EventTime, victim: victim === L.me ? 'dig' : victim.champ?.name || victim.name });
  }
  if (!e) {
    const peak = (side, p, team) => {
      if (!p || !w[side]) return;
      const st = winconStatus(p, team, L.gameTime);
      if (!w[side].peak || WINCON_RANK[st.state] > WINCON_RANK[w[side].peak]) w[side].peak = st.state;
      w[side].end = { state: st.state, kda: st.kda };
    };
    peak('enemy', ew, L.enemies);
    peak('ally', aw, L.allies);
  }
}

function winconLesson(w) {
  if (!w?.enemy) return null;
  const e = w.enemy;
  const by = new Map();
  for (const k of e.kills) by.set(k.victim, (by.get(k.victim) || 0) + 1);
  const who = [...by].sort((a, b) => b[1] - a[1]).map(([v, n]) => `${v === 'dig' ? 'you' : v} ${n}`).join(', ');
  return `Their wincon ${e.name}: ${e.end ? `${e.end.kda} at the end` : ''}${e.peak ? `, peak ${WINCON_STATE[e.peak]}` : ''}` +
    (e.kills.length ? ` - ${e.kills.length} kills on your team (${who})` : ' - no kills on your team');
}

// På tværs af kampe: vinder du oftere, når deres wincon blev holdt nede? Kun tal, fra 6 kampe med data.
const WINCON_MIN_GAMES = 6;
function winconStats(games) {
  const list = games.filter((g) => g.wincon?.enemy?.peak && g.result);
  if (list.length < WINCON_MIN_GAMES) return { games: list.length, minGames: WINCON_MIN_GAMES, lines: [] };
  const fed = list.filter((g) => ['fed', 'ahead'].includes(g.wincon.enemy.peak));
  const held = list.filter((g) => !['fed', 'ahead'].includes(g.wincon.enemy.peak));
  const wins = (xs) => xs.filter((g) => g.result === 'Sejr').length;
  const lines = [];
  if (fed.length) lines.push(`When their wincon got ahead or fed: ${wins(fed)} wins of ${fed.length} games.`);
  if (held.length) lines.push(`When their wincon was kept down: ${wins(held)} wins of ${held.length} games.`);
  const mine = list.flatMap((g) => g.wincon.enemy.kills).filter((k) => k.victim === 'dig').length;
  const all = list.flatMap((g) => g.wincon.enemy.kills).length;
  if (all) lines.push(`Of their wincon's ${all} kills on your team, ${mine} were on you.`);
  return { games: list.length, minGames: WINCON_MIN_GAMES, lines };
}

// ---------- Vinder-estimat: hvem vinder ud fra draften (og spillerne når kampen er indlæst) ----------
// Model (additiv på log-odds, som Bradley-Terry): hver champions win rate i rollen (OP.GG) for jer minus for dem,
// + lane-matchups ud over championernes egen styrke (OP.GG counters), + din egen form på championen (dine kampe)
// + i kampen: hver spillers win rate på championen denne sæson (OP.GG-spejder). Hvert led krympes mod 0 efter
// antal kampe bag (få kampe = lille vægt). Tallet gemmes pr. kamp og sammenlignes med resultatet (kalibrering).
const EST = { CHAMP_K: 2000, MATCHUP_K: 500, PLAYER_K: 20, OWN_MIN: 5, CALIB_SHOW: 10, CALIB_TRUST: 30 };
const logit = (p) => Math.log(p / (1 - p));
const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const clampP = (p) => Math.min(0.95, Math.max(0.05, p));
const shrinkBy = (x, n, k) => x * (n / (n + k));
const ppOf = (v) => (sigmoid(v) - 0.5); // et leds effekt alene, i procentpoint fra 50 %

// members: winconEntry'er med winRate/games/counters/position. myId: din champion. Kræver 5 mod 5.
function draftEstimate(ally, enemy, myId, myPosition, games = srGames()) {
  if (ally.length !== 5 || enemy.length !== 5) return null;
  const parts = [];
  for (const [side, list, sign] of [['ally', ally, 1], ['enemy', enemy, -1]]) {
    for (const m of list) {
      if (m.winRate == null || !m.games) continue;
      const v = sign * shrinkBy(logit(clampP(m.winRate)), m.games, EST.CHAMP_K);
      parts.push({ kind: 'champ', side, label: `${side === 'ally' ? 'Your' : 'Their'} ${m.name}${m.position ? ` (${m.position})` : ''}`, v, detail: `${pct(m.winRate)} WR in ${m.games.toLocaleString('en-US')} games` });
    }
  }
  for (const pos of POSITIONS) {
    const a = ally.find((m) => m.position === pos);
    const e = enemy.find((m) => m.position === pos);
    if (!a || !e || a.winRate == null || e.winRate == null) continue;
    const c = (a.counters || []).find((x) => String(x.champion_id) === String(e.id));
    if (!c?.play) continue;
    const m = c.win / c.play;
    const resid = logit(clampP(m)) - (logit(clampP(a.winRate)) - logit(clampP(e.winRate)));
    parts.push({ kind: 'lane', side: 'lane', label: `${pos}: your ${a.name} vs their ${e.name}`, v: shrinkBy(resid, c.play, EST.MATCHUP_K), detail: `${pct(m)} WR in ${c.play.toLocaleString('en-US')} games` });
  }
  const mine = myId && ally.find((m) => m.id === String(myId));
  if (mine?.winRate != null) {
    const own = games.filter((g) => String(g.championId) === String(myId) && g.result && (!myPosition || !g.position || g.position === myPosition));
    if (own.length >= EST.OWN_MIN) {
      const w = own.filter((g) => g.result === 'Sejr').length;
      const v = shrinkBy(logit(clampP(w / own.length)) - logit(clampP(mine.winRate)), own.length, EST.PLAYER_K);
      parts.push({ kind: 'me', side: 'ally', label: `You on ${mine.name}`, v, detail: `${w} wins of ${own.length} games (your games)` });
    }
  }
  const total = parts.reduce((s, x) => s + x.v, 0);
  return { p: sigmoid(total), total, parts };
}

// I kampen: spillernes egen win rate på championen (OP.GG ranked denne sæson), én gang pr. spiller pr. kamp.
function ensurePlayerEstimate(L) {
  const g = app.game;
  const W = app.wincons;
  if (!app.cfg.winEstimate || !g || !L || !W?.estimate) return;
  if (!g.estPlayers) g.estPlayers = new Map();
  const champWr = new Map([...W.ally.members, ...W.enemy.members].map((m) => [m.id, m.winRate]));
  for (const p of [...L.allies, ...L.enemies]) {
    if (p === L.me || p.isBot || !p.champ || !p.riot?.gameName || !p.riot?.tagLine || g.estPlayers.has(p.key)) continue;
    const entry = { side: p.team === L.me.team ? 'ally' : 'enemy', champ: String(p.champ.key), name: p.champ.name, status: 'loading', part: null };
    g.estPlayers.set(p.key, entry);
    (async () => {
      const region = await summonerRegion();
      if (!region) { entry.status = 'none'; return; }
      const s = await fetchSummonerScout(region, p.riot.gameName, p.riot.tagLine);
      const c = s.ranked?.champs.find((x) => x.id === entry.champ);
      const base = champWr.get(entry.champ);
      entry.status = 'ok';
      if (c?.play && base != null) {
        const v = (entry.side === 'ally' ? 1 : -1) * shrinkBy(logit(clampP(c.win / c.play)) - logit(clampP(base)), c.play, EST.PLAYER_K);
        entry.part = { kind: 'player', side: entry.side, label: `${entry.side === 'ally' ? 'Your' : 'Their'} ${entry.name} player`, v, detail: `${c.win} wins of ${c.play} ranked games on ${entry.name} this season (OP.GG)` };
      }
      if (app.game === g) broadcast();
    })().catch(() => { entry.status = 'none'; });
  }
}

function currentEstimate() {
  const W = app.wincons;
  if (!app.cfg.winEstimate || !W?.estimate) return null;
  const d = W.estimate;
  const players = app.live && app.game?.estPlayers ? [...app.game.estPlayers.values()] : [];
  const pparts = players.map((e) => e.part).filter(Boolean);
  const live = players.length ? sigmoid(d.total + pparts.reduce((s, x) => s + x.v, 0)) : null;
  return { draft: d.p, live, parts: [...d.parts, ...pparts], players: { done: players.filter((e) => e.status !== 'loading').length, total: players.length } };
}

// Hvor godt har estimatet ramt i dine kampe? Brier-score mod at sige 50 % hver gang (0,25).
function estimateCalibration(games = srGames()) {
  const list = games.filter((g) => g.result && typeof (g.winEstimate?.live ?? g.winEstimate?.draft) === 'number');
  const n = list.length;
  const out = { games: n, show: EST.CALIB_SHOW, trust: EST.CALIB_TRUST, lines: [], verdict: null };
  if (n < EST.CALIB_SHOW) return out;
  const p = (g) => g.winEstimate.live ?? g.winEstimate.draft;
  const won = (g) => (g.result === 'Sejr' ? 1 : 0);
  const brier = list.reduce((s, g) => s + (p(g) - won(g)) ** 2, 0) / n;
  const bucket = (label, f) => {
    const b = list.filter(f);
    if (b.length) out.lines.push(`${label}: ${b.filter((g) => won(g)).length} wins of ${b.length} (average estimate ${pct(b.reduce((s, g) => s + p(g), 0) / b.length)})`);
  };
  bucket('Favorite (over 52%)', (g) => p(g) > 0.52);
  bucket('Even (48-52%)', (g) => p(g) >= 0.48 && p(g) <= 0.52);
  bucket('Underdog (under 48%)', (g) => p(g) < 0.48);
  out.brier = Math.round(brier * 1000) / 1000;
  out.lines.push(`Brier score ${String(out.brier)} (lower is better; saying 50% every time gives 0.25).`);
  if (n >= EST.CALIB_TRUST) out.verdict = brier < 0.25 ? 'The estimate has beaten 50/50 in your games.' : 'The estimate has NOT beaten saying 50/50 in your games - do not use it.';
  else out.verdict = `Too few games for a verdict yet (${n} of ${EST.CALIB_TRUST}).`;
  return out;
}

function estimateView() {
  const e = currentEstimate();
  if (!e) return null;
  const parts = [...e.parts].sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 8)
    .map((x) => ({ kind: x.kind, side: x.side, label: x.label, detail: x.detail, pp: Math.round(ppOf(x.v) * 1000) / 10 }));
  return { draft: e.draft, live: e.live, players: e.players, parts, calibration: safeView(() => estimateCalibration()) };
}

// ---------- Anvend på klienten ----------

async function applyRunes(client, rune, title) {
  const page = {
    name: (PREFIX + title).slice(0, 25),
    primaryStyleId: rune.primary_page_id,
    subStyleId: rune.secondary_page_id,
    selectedPerkIds: [...rune.primary_rune_ids, ...rune.secondary_rune_ids, ...rune.stat_mod_ids],
    current: true,
  };
  const pages = await lcu(client, 'GET', '/lol-perks/v1/pages');
  const editable = pages.filter((p) => p.isDeletable);
  // Genbrug vores egen side hvis den findes, så vi aldrig fylder dine sider op.
  const ours = editable.find((p) => p.name?.startsWith(PREFIX));
  if (ours) await lcu(client, 'DELETE', `/lol-perks/v1/pages/${ours.id}`);
  try {
    await lcu(client, 'POST', '/lol-perks/v1/pages', page);
  } catch (e) {
    // Har vi lige slettet vores egen side, er der en ledig plads - så skyldes fejlen noget andet
    // (fx runer der ikke passer til en ny patch). Rør aldrig dine egne sider i det tilfælde.
    if (ours) throw e;
    // Slet kun en af dine sider, når der er bevis for at siderne er fulde: klientens optælling
    // eller en fejltekst om max antal sider. Ellers skyldes fejlen noget andet.
    const inventory = await lcu(client, 'GET', '/lol-perks/v1/inventory').catch(() => null);
    const full = typeof inventory?.ownedPageCount === 'number'
      ? editable.length >= inventory.ownedPageCount
      : /max|maximum|limit|full|too many/i.test(e.message);
    if (!full) throw e;
    // Erstat helst en side du ikke bruger lige nu.
    const victim = editable.filter((p) => !p.current).pop() || editable.find((p) => p.current);
    if (!victim) throw e;
    log(`  All rune pages are full - replacing the page "${victim.name}" (only happens the first time).`);
    await lcu(client, 'DELETE', `/lol-perks/v1/pages/${victim.id}`);
    try {
      await lcu(client, 'POST', '/lol-perks/v1/pages', page);
    } catch (e2) {
      // Auto-siden blev afvist alligevel: læg din side tilbage, så intet går tabt.
      const { name, primaryStyleId, subStyleId, selectedPerkIds } = victim;
      const restored = await lcu(client, 'POST', '/lol-perks/v1/pages', { name, primaryStyleId, subStyleId, selectedPerkIds, current: Boolean(victim.current) })
        .then(() => true, () => false);
      throw new Error(`The auto page could not be created (${e2.message}). Your page "${victim.name}" ${restored ? 'was restored' : 'could not be restored'}.`);
    }
  }
}

async function applySpells(client, cfg, me, spellIds) {
  let [a, b] = spellIds;
  const flashFirst = cfg.flashKey === 'D' || (cfg.flashKey === 'keep' && me.spell1Id === 4);
  const flashSecond = cfg.flashKey === 'F' || (cfg.flashKey === 'keep' && me.spell2Id === 4);
  if ((b === 4 && flashFirst) || (a === 4 && flashSecond)) [a, b] = [b, a];
  await lcu(client, 'PATCH', '/lol-champ-select/v1/session/my-selection', { spell1Id: a, spell2Id: b });
  return [a, b];
}

async function applyItemSet(client, championId, title, blocks) {
  const summoner = await lcu(client, 'GET', '/lol-summoner/v1/current-summoner');
  const url = `/lol-item-sets/v1/item-sets/${summoner.summonerId}/sets`;
  const current = (await lcu(client, 'GET', url)) || {};
  // Behold dine egne sets; erstat kun vores tidligere auto-set for samme champion.
  const itemSets = (current.itemSets || []).filter((s) => !(s.title?.startsWith(PREFIX) && s.associatedChampions?.includes(championId)));
  itemSets.unshift({
    uid: randomUUID(),
    title: PREFIX + title,
    type: 'custom',
    map: 'any',
    mode: 'any',
    startedFrom: 'blank',
    sortrank: 0,
    associatedChampions: [championId],
    associatedMaps: [],
    preferredItemSlots: [],
    blocks,
  });
  await lcu(client, 'PUT', url, { accountId: current.accountId ?? summoner.accountId, itemSets, timestamp: Date.now() });
}

// ---------- Draft: bans og counterpicks (før du låser) ----------
// Kun aggregerede OP.GG-tal + din egen champion-pulje - data fra før kampen, som Riot tillader.

const DRAFT_MIN_GAMES = 200;

// Dine champions til rollen: højeste mastery + champions fra din historik, filtreret på rollen.
async function myChampionPool(cfg, position) {
  const ids = [];
  try {
    const mastery = await lcu(app.client, 'GET', '/lol-champion-mastery/v1/local-player/champion-mastery');
    for (const m of (Array.isArray(mastery) ? mastery : []).sort((a, b) => b.championPoints - a.championPoints).slice(0, 15)) ids.push(m.championId);
  } catch {}
  // + dine 8 mest spillede fra historikken (ikke alle - det ville give et udbrud af OP.GG-kald).
  const played = new Map();
  for (const g of srGames()) if (g.championId) played.set(g.championId, (played.get(g.championId) || 0) + 1);
  for (const [id] of [...played].sort((a, b) => b[1] - a[1]).slice(0, 8)) if (!ids.includes(id)) ids.push(id);
  const rates = await roleRates(cfg, ids);
  return ids.filter((id) => (rates[id]?.[position] || 0) >= 0.2).slice(0, 6);
}

// Bans mod én bestemt champion (den du hover/har valgt): dem den har lavest win rate imod.
function bansAgainst(champId, build, unavailable, name) {
  return (build?.counters || [])
    .filter((c) => c.play >= DRAFT_MIN_GAMES && c.champion_id !== champId && !unavailable.includes(c.champion_id))
    .map((c) => ({ id: c.champion_id, wr: c.win / c.play, games: c.play }))
    .filter((x) => x.wr < 0.5)
    .sort((a, b) => a.wr - b.wr)
    .slice(0, 3)
    .map((x) => ({ id: x.id, reason: `${name(champId)} only wins ${pct(x.wr)} vs ${name(x.id)} (${x.games.toLocaleString('en-US')} games)` }));
}

async function analyzeDraft(cfg, position, enemyIds, unavailable, myChamp) {
  const pool = await myChampionPool(cfg, position);
  const builds = (await Promise.all(pool.map((id) => fetchBuild(cfg.region, 'ranked', id, position).then((b) => ({ id, b }), () => null)))).filter(Boolean);
  const name = (id) => dd.champions[id]?.name || String(id);

  // Har du valgt (hover/lås) en champion, bannes der mod den. Ellers mod hele din pulje.
  let bansFor = null;
  let champBans = [];
  if (myChamp > 0) {
    const own = builds.find((x) => x.id === myChamp)?.b
      || await fetchBuild(cfg.region, 'ranked', myChamp, position).catch((e) => { log(`  Ban suggestions for ${name(myChamp)}: ${e.message}`); return null; });
    champBans = bansAgainst(myChamp, own, unavailable, name);
    if (champBans.length) bansFor = myChamp;
  }

  // Bans: de champions dine champions klarer sig dårligst imod (vægtet efter hvor mange af dem de rammer).
  const threat = new Map();
  for (const { id, b } of builds) {
    for (const c of b.counters || []) {
      if (c.play < DRAFT_MIN_GAMES || unavailable.includes(c.champion_id)) continue;
      const t = threat.get(c.champion_id) || { loss: 0, hits: [] };
      t.loss += 0.5 - c.win / c.play;
      t.hits.push({ id, wr: c.win / c.play });
      threat.set(c.champion_id, t);
    }
  }
  const bans = bansFor ? champBans : [...threat]
    .map(([id, t]) => ({ id, score: t.loss / Math.max(builds.length, 1), wr: t.hits.reduce((s, h) => s + h.wr, 0) / t.hits.length, hits: t.hits }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((x) => ({ id: x.id, reason: `Your ${x.hits.length > 1 ? `${x.hits.length} champions` : name(x.hits[0].id)} win${x.hits.length > 1 ? '' : 's'} ${pct(x.wr)} vs ${name(x.id)}` }));

  // Counterpicks når lane-modstanderen er kendt: din pulje sorteret efter win rate mod den + generelle counters.
  const opponent = await laneOpponent(cfg, position, enemyIds);
  let poolVs = [];
  let counters = [];
  if (opponent) {
    poolVs = builds.map(({ id, b }) => ({ id, stats: matchupStats(b, opponent) }))
      .filter((x) => x.stats && x.stats.games >= 100)
      .sort((a, b) => b.stats.winRate - a.stats.winRate)
      .map((x) => ({ id: x.id, winRate: x.stats.winRate, games: x.stats.games }));
    try {
      const opp = await fetchBuild(cfg.region, 'ranked', opponent, position);
      counters = (opp.counters || [])
        // Højere krav end for din pulje: ellers dukker sjældne off-role picks op på få kampe.
        .filter((c) => c.play >= 500 && !unavailable.includes(c.champion_id))
        .map((c) => ({ id: c.champion_id, winRate: 1 - c.win / c.play, games: c.play }))
        .sort((a, b) => b.winRate - a.winRate)
        .slice(0, 3);
    } catch {}
  }
  return { position, pool, bans, bansFor, opponent, poolVs, counters };
}

// Kører i baggrunden, så champion select-løkken ikke venter på OP.GG.
function updateDraft(session, me) {
  const position = app.roleOverride || POSITION_MAP[me.assignedPosition];
  if (!POSITIONS.includes(position)) { app.draft = null; app.draftStatus = 'unsupported'; return; }
  const actions = (session.actions || []).flat();
  const unavailable = [
    ...actions.filter((a) => a.type === 'ban' && a.completed && a.championId).map((a) => a.championId),
    ...[...(session.myTeam || []), ...(session.theirTeam || [])].map((m) => m.championId).filter((id) => id > 0),
    // Holdkammeraters erklærede picks (ikke din egen hover) skal heller ikke foreslås som ban.
    ...(session.myTeam || []).filter((m) => m.cellId !== session.localPlayerCellId).map((m) => m.championPickIntent).filter((id) => id > 0),
  ];
  const enemyIds = (session.theirTeam || []).map((m) => m.championId).filter((id) => id > 0);
  const myBanTurn = actions.some((a) => a.actorCellId === session.localPlayerCellId && a.type === 'ban' && a.isInProgress);
  // Din valgte champion: erklæret pick (hover før bans) eller den du hover/har låst.
  const myChamp = me.championPickIntent > 0 ? me.championPickIntent : me.championId > 0 ? me.championId : 0;
  const key = `${position}|${myChamp}|${enemyIds.sort().join(',')}|${[...new Set(unavailable)].sort().join(',')}`;
  const banChanged = app.draftBanTurn !== myBanTurn;
  app.draftBanTurn = myBanTurn;
  if (app.draft) app.draft.myBanTurn = myBanTurn;
  if (key === app.draftKey) {
    if (banChanged && app.draft) broadcast(); // din tur til at banne: vis det med det samme
    return;
  }
  app.draftKey = key;
  app.draftStatus = 'loading';
  analyzeDraft(app.cfg, position, enemyIds, unavailable, myChamp)
    .then((d) => {
      if (app.draftKey !== key) return;
      app.draft = { ...d, myBanTurn: app.draftBanTurn };
      app.draftStatus = null;
      broadcast();
    })
    .catch((e) => {
      log(`Draft help failed: ${e.message}`);
      if (app.draftKey === key) { app.draftStatus = 'error'; broadcast(); }
    });
}

// ---------- Kampoversigt og historik ----------

const HISTORY_FILE = process.env.LOL_HELPER_HISTORY || path.join(APP_DIR, 'history.json');
// Statistik og champion-pulje bygger kun på Summoner's Rift-kampe (ældre poster uden spiltype tæller med).
const srGames = () => history.games.filter((g) => !g.gameMode || ['CLASSIC', 'SWIFTPLAY'].includes(g.gameMode));
const history = (() => {
  try {
    const { games, recent, pendingClips, clipDir, pendingRecording } = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8').replace(/^﻿/, ''));
    // Spring ødelagte/håndredigerede poster over i stedet for at fejle senere.
    return {
      games: Array.isArray(games) ? games.filter((g) => g && typeof g === 'object' && g.champion) : [],
      // Klientens kamphistorik (alle dine Summoner's Rift-kampe, også uden programmet): id, start, længde, sejr.
      recent: Array.isArray(recent) ? recent.filter((x) => x && typeof x.start === 'number' && typeof x.win === 'boolean') : [],
      // OBS-klip fra en kamp der kører (gemt med det samme, så en genstart midt i kampen ikke mister dem).
      pendingClips: Array.isArray(pendingClips) ? pendingClips.filter((p) => p && typeof p.file === 'string' && typeof p.t === 'number' && typeof p.at === 'number') : [],
      // OBS' optagemappe (GetRecordDirectory), husket til at finde klip efter en genstart.
      clipDir: typeof clipDir === 'string' && clipDir ? clipDir : null,
      // OBS-optagelse programmet har startet i en kamp der kører (så en genstart midt i kampen stadig stopper den).
      pendingRecording: pendingRecording && typeof pendingRecording.startedAt === 'number' ? pendingRecording : null,
    };
  } catch {
    return { games: [], recent: [], pendingClips: [], clipDir: null, pendingRecording: null };
  }
})();

// Live-API'et runder CS ned til hele tiere - gennemgangens tal er de rigtige.
function syncCs(g) {
  const cs = g.review?.stats?.cs; const dur = g.review?.dur || g.duration;
  if (!(cs > 0) || !(dur > 0)) return;
  g.cs = cs;
  g.csPerMin = Math.round((cs / (dur / 60)) * 10) / 10;
}
history.games.forEach(syncCs);

// Første clear: seks camps giver level 4. Tiden er når du når level 4, og "clean" er uden kill/assist/død før.
// Kun hvis programmet så kampen fra starten - ellers er tidspunktet ukendt.
const CLEAR_SEEN_BY = 90;
function trackClear(g, L) {
  if (!g.clear) g.clear = { from: L.gameTime, t: null, clean: null };
  const c = g.clear;
  if (c.t || c.from > CLEAR_SEEN_BY || !(L.me.position === 'JUNGLE' || (!L.me.position && L.me.hasSmite)) || L.me.level < 4) return;
  c.t = Math.round(L.gameTime);
  c.clean = L.me.level === 4 && !(L.me.kills || L.me.deaths || L.me.assists);
}

// Farm-tempo under kampen. CS kommer i hele tiere, så tempoet kendes kun når tallet stiger: under 10 CS på 2 min
// er sikkert, hvis tallet ikke er steget i 2 min. Tiden tæller forfra, når du er tilbage efter en død.
const FARM_SLOW_SEC = 120;
const FARM_WALK_SEC = 20; // fra basen til den første camp/wave
// Jungle: har du lige ryddet (20+ CS på de 2 min før stilstanden), er dine camps nede - små camps er 2:15 om at komme
// igen (docs/skill-capped-research.md). Så ventes der 3 min. Camps kan ikke ses i live-API'et.
const FARM_CLEARED_SEC = 180;
function trackFarm(g, L) {
  const t = L.gameTime;
  const f = g.farm || (g.farm = { cs: L.me.cs, since: null, slow: false, jumps: [], from: t, last: t, deadSec: 0, alivePace: null, wait: FARM_SLOW_SEC });
  if (L.me.isDead) f.deadSec += Math.max(0, t - f.last);
  f.last = t;
  if (L.me.cs > f.cs) {
    f.cs = L.me.cs; f.since = t;
    f.jumps = [...f.jumps.filter((x) => t - x <= 120), t];
    f.wait = L.me.position === 'JUNGLE' && f.jumps.length >= 3 ? FARM_CLEARED_SEC : FARM_SLOW_SEC;
    // Lige når tallet stiger, er det præcist nok til et tempo. Kræver at hele kampen er set (ellers er død-tiden ukendt).
    if (f.from <= CLEAR_SEEN_BY && t >= 300) f.alivePace = f.cs / ((t - f.deadSec) / 60);
  }
  if (L.me.isDead) f.dead = true;
  else if (f.dead) { f.dead = false; if (f.since != null) f.since = t + FARM_WALK_SEC; }
  const fought = (L.events || []).some((e) => e.EventName === 'ChampionKill' && t - e.EventTime < 45 && t >= e.EventTime
    && [e.KillerName, e.VictimName, ...(e.Assisters || [])].some((n) => isPlayer(L.me, n)));
  const objective = (L.objectives || []).some((o) => !o.up && o.in <= 30);
  f.slow = !L.me.isDead && t >= 300 && f.since != null && t - f.since >= f.wait && !fought && !objective;
}

// Følger dine køb under kampen: hvilke færdige items, hvornår, og om de var blandt forslagene.
function trackGame(data, L) {
  const t = L.gameTime;
  if (!app.game || app.game.championKey !== L.me.champ?.key) {
    app.game = { championKey: L.me.champ?.key, seen: new Map(), adapted: new Set(), buys: [], lastItems: [...L.me.itemIds], result: null, deaths: [], events: new Set(),
      shops: [], lastItemGold: L.me.itemGold };
    // Programmet blev genstartet midt i en kamp, det selv optog: fortsæt med samme optagelse (stoppes ved kampens slut).
    const pr = history.pendingRecording;
    if (pr && pr.champ === L.me.champ?.key && Date.now() - pr.startedAt < RECORDING_MAX_MS) app.game.rec = { startedAt: pr.startedAt, t0: pr.t0 };
  }
  const g = app.game;
  trackClear(g, L);
  trackFarm(g, L);
  // Dine dødsfald fra kill-feedet: hvem, med hvor mange hjælpere, og styrkeforholdet mod drabsmanden.
  for (const e of data.events?.Events || []) {
    if (e.EventName !== 'ChampionKill' || g.events.has(e.EventID)) continue;
    g.events.add(e.EventID);
    if (L.gameTime - (e.EventTime || 0) > 15) continue; // gamle kills (programmet startet midt i kampen)
    try { trackWincon(g, L, e); } catch {}
    if (e.VictimName !== L.me.key && e.VictimName !== L.me.name) continue;
    const killer = L.enemies.find((p) => e.KillerName && (p.key === e.KillerName || p.name === e.KillerName));
    const what = killer ? killer.champ?.name || killer.name : /turret/i.test(e.KillerName || '') ? 'turret' : /minion/i.test(e.KillerName || '') ? 'minions' : 'other';
    const death = { t: e.EventTime, at: Date.now(), killer: what, helpers: (e.Assisters || []).length, context: killer ? duelContext(L.me, killer) : null };
    g.deaths.push(death);
    obsClipDeath(g, death); // gør intet med obsClips slået fra
  }
  for (const a of L.advice) {
    if (!g.seen.has(a.id)) g.seen.set(a.id, t);
    if (a.adapted) g.adapted.add(a.id);
  }
  const before = [...g.lastItems];
  for (const id of L.me.itemIds) {
    const i = before.indexOf(id);
    if (i !== -1) { before.splice(i, 1); continue; }
    if (isCompleted(dd.items[id])) g.buys.push({ id, t, suggested: g.seen.has(id), adapted: g.adapted.has(id) });
  }
  g.lastItems = [...L.me.itemIds];
  // Køb-ture (Skill Capped-tjekket af recalls): item-guldet stiger med 250+ g; køb inden for 25 sek. er samme tur.
  // Startkøbet (før 1:00) tæller ikke.
  if (!Array.isArray(g.shops)) { g.shops = []; g.lastItemGold = L.me.itemGold; }
  const spent = L.me.itemGold - (g.lastItemGold ?? L.me.itemGold);
  if (spent >= 250 && t >= 60) {
    const last = g.shops[g.shops.length - 1];
    if (last && t - last.t <= 25) last.gold += spent;
    else g.shops.push({ t: Math.round(t), gold: spent });
  }
  g.lastItemGold = L.me.itemGold;
  // Til kampgennemgangen: kampens id (fra klienten) og hvem der var lane-modstander/fjendens jungler.
  if (g.gameId === undefined && app.client && app.cfg.matchReview) {
    g.gameId = null;
    lcu(app.client, 'GET', '/lol-gameflow/v1/session')
      .then((flow) => { const id = Number(flow?.gameData?.gameId); if (id > 0) g.gameId = id; })
      .catch(() => {});
  }
  if (L.matchup?.player?.champ) g.oppKey = String(L.matchup.player.champ.key);
  const smiters = L.enemies.filter((p) => p.hasSmite);
  const ejg = L.enemies.find((p) => p.position === 'JUNGLE') || (smiters.length === 1 ? smiters[0] : null);
  if (ejg?.champ) g.jgKey = String(ejg.champ.key);
  g.team = L.me.team === 'CHAOS' ? 'RED' : 'BLUE';
  g.gameMode = data.gameData?.gameMode || g.gameMode || null;
  g.mapNumber = data.gameData?.mapNumber || g.mapNumber || null;
  // GameEnd-eventet har (efter Riots eksempler) et Result-felt; findes det ikke, er resultatet ukendt.
  const end = (data.events?.Events || []).find((e) => e.EventName === 'GameEnd');
  if (end?.Result) g.result = /win/i.test(end.Result) ? 'Sejr' : 'Nederlag';
  try { trackWincon(g, L, null); } catch {}
  try { if (!g.jgPlan && L.gameTime < 300) { const p = jgPlan(app.wincons); if (p) g.jgPlan = { play: p.play, avoid: p.avoid }; } } catch {}
  try { const est = currentEstimate(); if (est) g.winEstimate = { draft: Math.round(est.draft * 1000) / 1000, live: est.live == null ? null : Math.round(est.live * 1000) / 1000 }; } catch {}
  g.last = L;
}

// Glem sidste champion select, så vinduet viser oversigten/historikken.
function clearPick() {
  app.pick = null;
  app.build = null;
  app.rec = null;
  app.plan = null;
  app.planKey = null;
  app.jungle = null;
  app.jungleKey = null;
  app.enemyJungle = null;
  app.ejKey = null;
  app.wincons = null;
  app.winconKey = null;
  app.lastMatchup = null;
}

const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
// Første færdige item der ikke er støvler (tid i sek.), fra en kamps køb.
const firstItemTime = (game) => (game.buys || []).find((b) => !isBoots(dd.items[b.id]))?.t ?? null;

// "Læring" efter kampen: sammenligning med dine egne seneste kampe på samme champion + mønstre i dødsfald/dueller.
function lessonsFor(s, prev) {
  const out = [];
  const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const dec = (x) => String(Math.round(x * 10) / 10);
  if (prev.length >= 3) {
    const cs = avg(prev.map((x) => x.csPerMin || 0));
    out.push(`CS/min ${dec(s.csPerMin)} - your average on ${s.champion} is ${dec(cs)} (${prev.length} games)${s.csPerMin >= cs + 0.5 ? ', better than usual' : s.csPerMin <= cs - 0.5 ? ', below usual' : ''}`);
    const d = avg(prev.map((x) => x.deaths || 0));
    out.push(`${s.deaths} deaths - your average is ${dec(d)}${s.deaths >= d + 2 ? ', more than usual' : s.deaths <= d - 2 ? ', fewer than usual' : ''}`);
    const times = prev.map(firstItemTime).filter((t) => t != null);
    const mine = firstItemTime(s);
    if (mine != null && times.length >= 3) {
      const a = avg(times);
      out.push(`First completed item ${mmss(mine)} - your average is ${mmss(a)}${mine <= a - 60 ? ', faster than usual' : mine >= a + 60 ? ', slower than usual' : ''}`);
    }
  } else out.push(`Comparison with your own games comes after 3 games on ${s.champion} (${prev.length} so far).`);
  const early = (s.deathLog || []).filter((d) => d.t < 14 * 60);
  if (early.length >= 2) {
    const by = new Map();
    for (const d of early) by.set(d.killer, (by.get(d.killer) || 0) + 1);
    out.push(`${early.length} deaths before 14 min (${[...by].map(([k, n]) => (n > 1 ? `${n}x ` : '') + k).join(', ')})`);
  }
  const ganged = (s.deathLog || []).filter((d) => d.helpers >= 2).length;
  if (ganged >= 2) out.push(`${ganged} of your deaths were vs 3 or more`);
  const lost = (s.duels || []).filter((d) => !d.won);
  if (lost.length && lost.length > (s.duels || []).length - lost.length) {
    const behind = lost.filter((d) => /bagud|behind/.test(d.context)).length;
    out.push(`You lost ${lost.length} of ${s.duels.length} duels vs ${s.matchup?.champion}` +
      (behind ? ` - ${behind} of them while behind in items` : ''));
  }
  return out;
}

function saveHistory() {
  try { fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 1)); } catch (e) { log(`Could not save history: ${e.message}`); }
}

function finishGame() {
  const g = app.game;
  const plan = app.plan;
  app.game = null;
  app.guideChoice = null;
  app.guideAuto = null;
  clearPick();
  // Stop optagelsen FØR forbindelsen til OBS lukkes (obsCloseSoon venter 20 sek.).
  const rec = g?.rec && !g.rec.external ? g.rec : null;
  const recording = rec ? obsStopRecording() : null;
  obsCloseSoon();
  if (!g?.last || g.last.gameTime < 300) return; // remakes og afbrudte kampe tæller ikke
  if (['PRACTICETOOL', 'TUTORIAL'].includes(g.gameMode)) return log('Practice game - not saved to history.');
  const L = g.last;
  const minutes = L.gameTime / 60;
  const summary = {
    date: new Date().toISOString(),
    championId: Number(L.me.champ?.key) || null,
    champion: L.me.champ?.name || '?',
    gameMode: g.gameMode || null,
    mapNumber: g.mapNumber || null,
    account: L.me.key || null,
    position: LIVE_POSITION[L.me.position] || L.me.position || '',
    result: g.result,
    duration: Math.round(L.gameTime),
    kills: L.me.kills, deaths: L.me.deaths, assists: L.me.assists,
    cs: L.me.cs,
    csPerMin: Math.round((L.me.cs / minutes) * 10) / 10,
    items: L.me.itemIds.filter((id) => isCompleted(dd.items[id])),
    buys: g.buys,
    shops: g.shops || [],
    clear: g.clear?.t ? { t: g.clear.t, clean: g.clear.clean } : null,
    followed: g.buys.length ? g.buys.filter((b) => b.suggested).length / g.buys.length : null,
    adaptedBought: g.buys.filter((b) => b.adapted).map((b) => itemName(b.id)),
    goldDiff: L.allies.reduce((s, p) => s + p.itemGold, 0) - L.enemies.reduce((s, p) => s + p.itemGold, 0),
    matchup: L.matchup ? { champion: L.matchup.player.champ?.name, winRate: L.matchup.stats?.winRate ?? null } : null,
  };
  // Dueller mod lane-modstanderen (kun hvis gameplanen var mod ham) + styrkeforholdet ved slut.
  const opp = L.matchup?.player;
  if (plan && opp && String(opp.champ?.key) === plan.oppKey) {
    summary.duels = plan.duels.map((d) => ({ t: d.t, won: d.won, solo: d.solo, context: d.context }));
    summary.balanceEnd = balanceOf(L.me, opp, plan.opponent).label;
  }
  summary.deathLog = g.deaths; // samme objekter: et OBS-klip der bliver færdigt efter kampen, havner også her
  // Klippene står nu i kampen selv - de midlertidige poster (gemt under kampen) er ikke længere nødvendige.
  history.pendingClips = history.pendingClips.filter((p) => !g.deaths.some((d) => d.clip === p.file));
  summary.lessons = lessonsFor(summary, srGames().filter((x) => x.championId === summary.championId).slice(0, 10));
  if (g.winEstimate) summary.winEstimate = g.winEstimate;
  if (g.wincon) {
    summary.wincon = g.wincon;
    const wl = winconLesson(g.wincon);
    if (wl) summary.lessons.push(wl);
  }
  // Til kampgennemgangen (kun id'er - selve timelinen gemmes ikke).
  if (g.gameId) summary.gameId = g.gameId;
  summary.team = g.team || null;
  if (g.oppKey) summary.oppChampionId = Number(g.oppKey);
  if (g.jgKey) summary.enemyJunglerId = Number(g.jgKey);
  g.summary = summary;
  // Optagelsen: filen kendes først, når OBS har stoppet den. t0 = kamptid ved videoens start (videoens sekund s = kamptid t0 + s).
  if (recording) recording.then((file) => {
    if (!file) return;
    summary.recording = { file, t0: rec.t0, startedAt: rec.startedAt };
    saveHistory();
    broadcast();
  });
  history.games.unshift(summary);
  history.games.length = Math.min(history.games.length, 100);
  saveHistory();
  if (app.cfg.matchReview) fetchReview(summary, REVIEW_ATTEMPTS).catch(() => {});
  app.recentAt = Date.now() - RECENT_REFRESH_MS + 60000; // klientens kamphistorik igen om 1 min (kampen skal nå at komme med)
  log(`Game summary: ${summary.champion} ${summary.kills}/${summary.deaths}/${summary.assists}, ${String(summary.csPerMin)} CS/min` +
    (summary.followed != null ? `, ${pct(summary.followed)} of your buys were among the suggestions` : '') +
    (summary.duels?.length ? `, duels vs ${summary.matchup.champion}: ${summary.duels.filter((d) => d.won).length}-${summary.duels.filter((d) => !d.won).length}` : ''));
}

// ---------- Kampgennemgang (timeline fra League-klienten) ----------
// /lol-match-history/v1/games/{id} (deltagere: participantId, teamId, championId, spells) og
// /lol-match-history/v1/game-timelines/{id} (frames pr. minut med participantFrames + events).
// Der gemmes kun et kort uddrag i history.json - aldrig selve timelinen.

const REVIEW_ATTEMPTS = 10;
const REVIEW_RETRY_MS = Number(process.env.LOL_HELPER_REVIEW_RETRY_MS) || 30000; // kampen dukker op i historikken lidt efter slut
const MAP_SIZE = 14870; // Summoner's Rift-koordinater 0-14870 på begge akser (0,0 = blå base nederst til venstre)
// Lanes (omtrentlig) ud fra tårnenes placering: top langs venstre og øverste kant, bot langs nederste og højre kant,
// mid på diagonalen. Inden for 1.300 enheder af linjen = i lanen.
const LANE_LINES = {
  Top: [[1300, 3000], [1300, 13600], [12000, 13600]],
  Mid: [[3200, 3200], [11700, 11700]],
  Bot: [[3000, 1300], [13600, 1300], [13600, 12000]],
};
function laneAt(x, y) {
  const segDist = ([ax, ay], [bx, by]) => {
    const dx = bx - ax; const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
  };
  let best = null;
  for (const [lane, pts] of Object.entries(LANE_LINES)) {
    for (let i = 1; i < pts.length; i++) {
      const d = segDist(pts[i - 1], pts[i]);
      if (d <= 1300 && (!best || d < best.d)) best = { lane, d };
    }
  }
  return best?.lane || null;
}
// Top-siden = over mid-diagonalen (y > x), bot-siden = under.
const mapSide = (x, y) => (y > x ? 'top' : 'bot');

function participantFrame(frame, id) {
  const pf = frame?.participantFrames;
  if (!pf) return null;
  if (Array.isArray(pf)) return pf.find((x) => x?.participantId === id) || null;
  return pf[id] || pf[String(id)] || null;
}

// Kampgennemgangens format. v1 (v1.18.0) fandt ingen lane-modstander i kampe uden live-data og
// forventede ITEM_PURCHASED-events, som klientens timeline ikke har - de hentes igen (se reviewOlderGames).
// v3 (v1.20.0) har også vision, Control Wards, CS pr. minut, objectives og dødstid (klatre-tjekket).
// v2-gennemgange vises stadig (REVIEW_MIN) og opgraderes af sig selv, hvis klienten stadig har kampen.
// v4 (v1.21.0) har også coachens tal: hvem der stod ved de store monstre, roams, ganks med dødsfald bagefter
// og dødsfald alene i en sidelane efter 20 min.
// v5 (v1.22.0) har også kampens patch (gameVersion) og platform (til "Se det i replayet": replays kan kun ses
// på samme patch, og filen hedder <platform>-<gameId>.rofl).
// v6 (v1.30.0) har også jungle-tjekkene: duellen mod fjendens jungler ved 6/10/15 min (level, CS, guld),
// lanens guldforskel da du gankede den, og store monstre fjenden fik uden at jeres hold fik noget imens.
const REVIEW_VERSION = 6;
// En lane er "bagud" ved 1.000+ g (ca. 3 kills á 300 g) - Dignitas' eksempel er en top på 0-3.
const JG_BEHIND_GOLD = -1000;
// Et stort monster er "byttet", hvis jeres hold tog et andet monster/tårn eller fik et kill inden for 90 sek.
const JG_TRADE_SEC = 90;
const REVIEW_MIN = 2;
// "Tæt på" et sted (coachen): 3.000 enheder. Valgt ud fra kortet, ikke ud fra præstation: i Tobias' 51 kampe
// døde dragen i median ved (9.837, 4.397) og Baron ved (5.007, 10.471); fra dragen er der ca. 3.100 enheder til
// bot-lanens midterlinje og ca. 3.850 til mid, fra Baron ca. 3.700 til top og 3.850 til mid (LANE_LINES).
// Inden for 3.000 = tættere på pitten end på nogen lane - dvs. i floden/junglen ved pitten, ikke i en lane.
const COACH_NEAR = 3000;
// Efter 20 min (Baron Nashor spawner ved 20:00 - League Wiki) tæller dødsfald alene i en sidelane.
const COACH_LATE_SEC = 20 * 60;
// Et gank "lykkes", når du får kill/assist og ikke selv dør inden for 30 sek. (en definition af "samme kamp").
const GANK_FIGHT_SEC = 30;
const EPIC_MONSTERS = ['DRAGON', 'HORDE', 'RIFTHERALD', 'BARON_NASHOR', 'ATAKHAN'];
// Dødstid (sek.) efter League Wikis formel (wiki.leagueoflegends.com/en-us/Death): BRW pr. level
// + BRW x TIF, hvor TIF vokser efter 15 min og har loft på 50 %.
const BRW = [10, 10, 12, 12, 14, 16, 20, 25, 28, 32.5, 35, 37.5, 40, 42.5, 45, 47.5, 50, 52.5];
function respawnSeconds(level, tSec) {
  const brw = BRW[Math.max(1, Math.min(18, level || 1)) - 1];
  const m = tSec / 60;
  let tif = 0;
  if (m >= 45) tif = 21.75 + Math.ceil(2 * (m - 45)) * 1.45;
  else if (m >= 30) tif = 12.75 + Math.ceil(2 * (m - 30)) * 0.30;
  else if (m > 15) tif = Math.ceil(2 * (m - 15)) * 0.425;
  return brw * (1 + Math.min(50, tif) / 100);
}
// Objectives i klientens timeline: ELITE_MONSTER_KILL (monsterType) og BUILDING_KILL (teamId = bygningens ejer).
const OBJECTIVE_NAMES = { DRAGON: 'dragon', HORDE: 'Void Grubs', RIFTHERALD: 'Rift Herald', BARON_NASHOR: 'Baron', ATAKHAN: 'Atakhan', TOWER: 'turret', INHIBITOR: 'inhibitor' };
const LANE_POSITION = { TOP: 'Top', MID: 'Mid', ADC: 'Bot', SUPPORT: 'Bot', JUNGLE: 'Jungle' };
// Guld med tusindtalspunktum (1.250), uden at afhænge af Node's sprogdata.
const gnum = (x) => { const r = Math.round(x); return (r < 0 ? '-' : '') + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };

// Hvem spillede hvor. Klientens egen timeline.lane/role er upålidelig (i Tobias' 51 kampe stod mid-spillere
// som NONE/SUPPORT, TOP/SOLO og BOTTOM/DUO, og en top-Darius som JUNGLE), så rollen findes ud fra
// positionerne: den lane man oftest står i minut 2-10 (laneAt). Smite = jungle.
// Det ramte den lane-modstander som live-API'et selv fandt i 19 af 19 kampe.
function assignLanes(parts, frames) {
  const minuteOf = (f, i) => (typeof f.timestamp === 'number' ? Math.round(f.timestamp / 60000) : i);
  const early = frames.filter((f, i) => minuteOf(f, i) >= 2 && minuteOf(f, i) <= 10);
  for (const p of parts) {
    if (p.spells.includes(11)) { p.lane = 'Jungle'; continue; }
    const n = { Top: 0, Mid: 0, Bot: 0 };
    for (const f of early) {
      const pos = participantFrame(f, p.id)?.position;
      const l = pos && typeof pos.x === 'number' ? laneAt(pos.x, pos.y) : null;
      if (l) n[l]++;
    }
    const [best, cnt] = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
    p.lane = cnt > 0 ? best : null;
  }
  // Bot-lanen: carry/support efter CS ved 10 min (flest minions = carry) - kun til at vælge den rigtige modstander.
  const f10 = early[early.length - 1];
  for (const team of new Set(parts.map((p) => p.team))) {
    const bot = parts.filter((p) => p.team === team && p.lane === 'Bot');
    if (bot.length !== 2) continue;
    const cs = (p) => participantFrame(f10, p.id)?.minionsKilled || 0;
    const [a, b] = bot;
    if (cs(a) === cs(b)) continue;
    (cs(a) > cs(b) ? a : b).botRole = 'carry';
    (cs(a) > cs(b) ? b : a).botRole = 'support';
  }
}

// Lane-modstanderen: 1) den live-API'et fandt under kampen, 2) samme lane ud fra positionerne,
// 3) klientens timeline.lane/role. Metoden gemmes (oppBy), så gennemgangen kan vise hvor sikker den er.
function findOpponent(me, enemies, s) {
  const live = s.oppChampionId ? enemies.find((p) => p.champ === String(s.oppChampionId)) : null;
  if (live) return { opp: live, by: 'live' };
  const lane = me.lane || LANE_POSITION[s.position];
  if (lane) {
    let same = enemies.filter((p) => p.lane === lane);
    if (same.length > 1 && me.botRole) same = same.filter((p) => p.botRole === me.botRole);
    if (same.length === 1) return { opp: same[0], by: 'position' };
  }
  // Klientens lane bruges kun når den passer med den rolle du selv spillede (den tager ofte fejl).
  const LCU_LANE = { TOP: 'Top', MIDDLE: 'Mid', BOTTOM: 'Bot', JUNGLE: 'Jungle' };
  const lcuSame = LCU_LANE[me.lcuLane] && LCU_LANE[me.lcuLane] === LANE_POSITION[s.position]
    ? enemies.filter((p) => p.lcuLane === me.lcuLane && (me.lcuLane !== 'BOTTOM' || p.lcuRole === me.lcuRole)) : [];
  if (lcuSame.length === 1) return { opp: lcuSame[0], by: 'client' };
  return { opp: null, by: null };
}

function buildReview(game, timeline, s) {
  const ids = new Map((game?.participantIdentities || []).map((pi) => [pi.participantId, pi.player || {}]));
  const parts = (game?.participants || []).map((p) => ({
    id: p.participantId, team: p.teamId, champ: String(p.championId), spells: [p.spell1Id, p.spell2Id], puuid: ids.get(p.participantId)?.puuid,
    lcuLane: p.timeline?.lane || null, lcuRole: p.timeline?.role || null, win: p.stats?.win,
  }));
  const me = (s.puuid && parts.find((p) => p.puuid && p.puuid === s.puuid)) || parts.find((p) => p.champ === String(s.championId));
  if (!me) return null;
  const frames = Array.isArray(timeline?.frames) ? timeline.frames : [];
  if (!frames.length) return null;
  assignLanes(parts, frames);
  const enemies = parts.filter((p) => p.team !== me.team);
  const { opp, by: oppBy } = findOpponent(me, enemies, s);
  const smiters = enemies.filter((p) => p.spells.includes(11));
  const jg = (s.enemyJunglerId && enemies.find((p) => p.champ === String(s.enemyJunglerId))) || (smiters.length === 1 ? smiters[0] : null);
  const champOf = (id) => parts.find((p) => p.id === id)?.champ || null;
  const minute = (f, i) => (typeof f.timestamp === 'number' ? Math.round(f.timestamp / 60000) : i);
  const pf = (f, id) => participantFrame(f, id);
  const pos = (f, id) => { const p = pf(f, id)?.position; return p && typeof p.x === 'number' ? [Math.round(p.x), Math.round(p.y)] : null; };
  const cs = (f, id) => { const p = pf(f, id); return p ? (p.minionsKilled || 0) + (p.jungleMinionsKilled || 0) : null; };
  // Guldforskel mod lane-modstanderen og mellem holdene pr. minut (totalGold i timelinen).
  const gold = opp ? frames.map((f, i) => {
    const a = pf(f, me.id)?.totalGold; const b = pf(f, opp.id)?.totalGold;
    return typeof a === 'number' && typeof b === 'number' ? [minute(f, i), a - b] : null;
  }).filter(Boolean) : [];
  const team = frames.map((f, i) => {
    let d = 0;
    for (const p of parts) { const g = pf(f, p.id)?.totalGold; if (typeof g !== 'number') return null; d += p.team === me.team ? g : -g; }
    return [minute(f, i), d];
  }).filter(Boolean);
  // Øjebliksbilleder ved 10 og 15 min: guld, CS og XP mod lane-modstanderen.
  const at = {};
  for (const m of [10, 15]) {
    const f = frames.find((x, i) => minute(x, i) === m);
    if (!f || !pf(f, me.id)) continue;
    const mine = pf(f, me.id); const theirs = opp ? pf(f, opp.id) : null;
    at[m] = {
      cs: cs(f, me.id),
      oppCs: theirs ? cs(f, opp.id) : null,
      gold: theirs && typeof mine.totalGold === 'number' ? mine.totalGold - theirs.totalGold : null,
      xp: theirs && typeof mine.xp === 'number' ? mine.xp - theirs.xp : null,
    };
  }
  const jungle = s.position === 'JUNGLE' || me.lane === 'Jungle';
  const events = frames.flatMap((f) => (Array.isArray(f.events) ? f.events : []));
  const sec = (e) => Math.round((e.timestamp || 0) / 1000);
  const kills = events.filter((e) => e.type === 'CHAMPION_KILL');
  // Din halvdel af kortet: blå = nederst til venstre (x + y < kortets størrelse).
  const ownHalf = (x, y) => (me.team === 200 ? x + y > MAP_SIZE : x + y < MAP_SIZE);
  const deaths = kills.filter((e) => e.victimId === me.id).map((e) => {
    const x = e.position?.x ?? null; const y = e.position?.y ?? null;
    return {
      t: sec(e), x, y, killer: champOf(e.killerId),
      // Fjendens jungler først: for en jungler er lane-modstanderen den samme.
      by: jg && e.killerId === jg.id ? 'jungle' : opp && e.killerId === opp.id ? 'lane' : 'other',
      // Antal fjender om drabet: drabsmanden + dem med assist (0 = tårn/minions).
      n: (e.killerId > 0 ? 1 : 0) + (Array.isArray(e.assistingParticipantIds) ? e.assistingParticipantIds.length : 0),
      zone: x == null ? null : laneAt(x, y) || 'Jungle',
      own: x == null ? null : ownHalf(x, y),
    };
  });
  const ganks = jungle ? kills.filter((e) => sec(e) < 600 && e.position && (e.killerId === me.id || (e.assistingParticipantIds || []).includes(me.id)))
    .map((e) => ({ t: sec(e), x: e.position.x, y: e.position.y, lane: laneAt(e.position.x, e.position.y), kill: e.killerId === me.id, victim: champOf(e.victimId) }))
    .filter((x) => x.lane) : [];
  // Din position minut for minut: junglere 1-8 (første clear), lanere 1-14 (laning-fasen i programmets faser, PHASES).
  const pathTo = jungle ? 8 : 14;
  const span = frames.filter((f, i) => minute(f, i) >= 1 && minute(f, i) <= pathTo);
  // Dødstid: level fra minuttet før dødsfaldet (participantFrames.level) + wikiens formel.
  const levelAt = (t) => { const f = [...frames].reverse().find((x, i) => minute(x, frames.length - 1 - i) * 60 <= t); return pf(f, me.id)?.level || 1; };
  for (const d of deaths) { d.lvl = levelAt(d.t); d.dead = Math.round(respawnSeconds(d.lvl, d.t)); }
  const deadAt = (t) => deaths.some((d) => t >= d.t && t <= d.t + d.dead);
  const teamOf = (id) => parts.find((p) => p.id === id)?.team;
  // Coach (v4): hvem der stod tæt på et sted omkring et tidspunkt. Timelinen har kun én position pr. minut, så
  // "tæt på" = inden for COACH_NEAR enheder i minut-billedet lige før ELLER lige efter tidspunktet (højst ca.
  // 30 sek. fra det ene af dem). Omtrentligt - derfor kun brugt til tællinger over mange kampe.
  const ms = (f, i) => (typeof f.timestamp === 'number' ? f.timestamp : i * 60000);
  const around = (t) => {
    const k = frames.findIndex((f, i) => ms(f, i) > t * 1000);
    return k === -1 ? [frames[frames.length - 1]] : k === 0 ? [frames[0]] : [frames[k - 1], frames[k]];
  };
  const nearAt = (id, x, y, t) => around(t).some((f) => { const p = pos(f, id); return p && Math.hypot(p[0] - x, p[1] - y) <= COACH_NEAR; });
  const objectives = events.filter((e) => e.type === 'ELITE_MONSTER_KILL' || e.type === 'BUILDING_KILL').map((e) => {
    const t = sec(e);
    const k = e.type === 'ELITE_MONSTER_KILL' ? e.monsterType : e.buildingType === 'INHIBITOR_BUILDING' ? 'INHIBITOR' : 'TOWER';
    // Monstre: holdet til den der fik det sidste slag. Bygninger: teamId er ejeren, så det andet hold tog den.
    const takenBy = e.type === 'ELITE_MONSTER_KILL' ? teamOf(e.killerId) : (e.teamId === 100 ? 200 : e.teamId === 200 ? 100 : null);
    if (!k || !takenBy) return null;
    const o = { t, k, mine: takenBy === me.team, dead: deadAt(t) };
    // Store monstre: var du (i live) tæt på, og hvor mange fra hvert hold stod tæt på (dig medregnet).
    if (EPIC_MONSTERS.includes(k) && e.position && typeof e.position.x === 'number') {
      const { x, y } = e.position;
      o.near = !o.dead && nearAt(me.id, x, y, t);
      o.al = parts.filter((p) => p.team === me.team && nearAt(p.id, x, y, t)).length;
      o.en = parts.filter((p) => p.team !== me.team && nearAt(p.id, x, y, t)).length;
    }
    return o;
  }).filter(Boolean);
  // Skill Capped-tjekket: holdkammerater tæt på dødsfaldet og din guldforskel mod drabsmanden (minuttet før).
  for (const d of deaths) {
    if (d.x == null) continue;
    d.al = parts.filter((p) => p.team === me.team && p.id !== me.id && nearAt(p.id, d.x, d.y, d.t)).length;
  }
  const killEv = new Map(kills.filter((e) => e.victimId === me.id).map((e) => [sec(e), e]));
  for (const d of deaths) {
    const e = killEv.get(d.t);
    const f = [...frames].reverse().find((x, i) => minute(x, frames.length - 1 - i) * 60 <= d.t);
    const a = pf(f, me.id)?.totalGold; const b = e && e.killerId > 0 ? pf(f, e.killerId)?.totalGold : null;
    if (typeof a === 'number' && typeof b === 'number') d.kg = a - b;
  }
  // Minutter hvor du gik rundt med 1.500+ g ubrugt (currentGold) og var i live.
  const hasCurrent = frames.some((f) => typeof pf(f, me.id)?.currentGold === 'number');
  const unspent = !hasCurrent ? null : frames.map((f, i) => [minute(f, i), pf(f, me.id)?.currentGold]).filter(([m, g]) => m >= 2 && typeof g === 'number' && g >= 1500 && !deadAt(m * 60)).map(([m]) => m);
  // Lane-modstanderens dødsfald i laning (8-sekunders-reglen: en gratis recall for dig).
  const oppDeaths = opp ? kills.filter((e) => e.victimId === opp.id && sec(e) < 840).map((e) => {
    const f = [...frames].reverse().find((x, i) => minute(x, frames.length - 1 - i) * 60 <= sec(e));
    return { t: sec(e), dead: Math.round(respawnSeconds(pf(f, opp.id)?.level || 1, sec(e))), byMe: e.killerId === me.id };
  }) : [];
  // Dødsfald i en sidelane (top/bot) efter Baron er kommet (20 min) uden en holdkammerat tæt på.
  for (const d of deaths) {
    if (d.t >= COACH_LATE_SEC && (d.zone === 'Top' || d.zone === 'Bot') && d.x != null) {
      d.alone = !parts.some((p) => p.team === me.team && p.id !== me.id && nearAt(p.id, d.x, d.y, d.t));
    }
  }
  // Roams (ikke-junglere): kills/assists før 14 min i en anden lane end din egen (positionen på drabet).
  const roams = !jungle && me.lane ? kills.filter((e) => sec(e) < 840 && e.position && (e.killerId === me.id || (e.assistingParticipantIds || []).includes(me.id)))
    .map((e) => ({ t: sec(e), lane: laneAt(e.position.x, e.position.y), kill: e.killerId === me.id }))
    .filter((x) => x.lane && x.lane !== me.lane) : [];
  // Ganks: døde du selv inden for 30 sek. efter?
  for (const gk of ganks) gk.died = deaths.some((d) => d.t >= gk.t && d.t <= gk.t + GANK_FIGHT_SEC);
  const st = game.participants.find((p) => p.participantId === me.id)?.stats || {};
  const num = (x) => (typeof x === 'number' ? x : null);
  const teamKills = (game.participants || []).filter((p) => p.teamId === me.team).reduce((a, p) => a + (p.stats?.kills || 0), 0);
  // CS (minions + jungle) ved hvert minut - index = minut.
  const csm = [];
  frames.forEach((f, i) => { const c = cs(f, me.id); if (c != null) csm[minute(f, i)] = c; });
  // Jungle (v6). Billedet fra minuttet før et tidspunkt.
  const frameAt = (t) => [...frames].reverse().find((x, i) => minute(x, frames.length - 1 - i) * 60 <= t);
  // Lanens guldforskel lige før gank'et: dine laner(e) mod deres i samme lane (bot = 2 mod 2).
  for (const gk of ganks) {
    const f = frameAt(gk.t);
    const inLane = parts.filter((p) => p.lane === gk.lane && p.id !== me.id);
    const ours = inLane.filter((p) => p.team === me.team); const theirs = inLane.filter((p) => p.team !== me.team);
    const sum = (ps) => ps.reduce((a, p) => { const v = pf(f, p.id)?.totalGold; return a == null || typeof v !== 'number' ? null : a + v; }, 0);
    const a = sum(ours); const b = sum(theirs);
    if (ours.length && ours.length === theirs.length && a != null && b != null) gk.lg = a - b;
  }
  // Duellen mod fjendens jungler: level-, CS- og guldforskel ved 6, 10 og 15 min.
  const duel = {};
  if (jungle && jg) {
    for (const m of [6, 10, 15]) {
      const f = frames.find((x, i) => minute(x, i) === m); const a = pf(f, me.id); const b = pf(f, jg.id);
      if (!a || !b || typeof a.level !== 'number' || typeof b.level !== 'number') continue;
      duel[m] = { lvl: a.level - b.level, cs: cs(f, me.id) - cs(f, jg.id),
        gold: typeof a.totalGold === 'number' && typeof b.totalGold === 'number' ? a.totalGold - b.totalGold : null };
    }
  }
  // Store monstre fjenden tog før 20 min: fik jeres hold noget andet imens (monster, tårn eller kill)?
  const gained = (t) => objectives.some((o) => o.mine && Math.abs(o.t - t) <= JG_TRADE_SEC)
    || kills.some((e) => e.killerId > 0 && teamOf(e.killerId) === me.team && Math.abs(sec(e) - t) <= JG_TRADE_SEC);
  if (jungle) for (const o of objectives) if (!o.mine && EPIC_MONSTERS.includes(o.k) && o.t < COACH_LATE_SEC) o.free = !gained(o.t);
  return {
    v: REVIEW_VERSION,
    dur: num(game.gameDuration),
    start: num(game.gameCreation),
    queue: num(game.queueId),
    gv: typeof game.gameVersion === 'string' && game.gameVersion ? game.gameVersion : null,
    pf: typeof game.platformId === 'string' && game.platformId ? game.platformId : null,
    stats: {
      vision: num(st.visionScore), wardsPlaced: num(st.wardsPlaced), wardsKilled: num(st.wardsKilled), controlWards: num(st.visionWardsBoughtInGame),
      kills: num(st.kills), deaths: num(st.deaths), assists: num(st.assists), teamKills,
      damage: num(st.totalDamageDealtToChampions), turretDamage: num(st.damageDealtToTurrets), objectiveDamage: num(st.damageDealtToObjectives),
      cs: typeof st.totalMinionsKilled === 'number' ? st.totalMinionsKilled + (st.neutralMinionsKilled || 0) : null,
    },
    csm: Array.from(csm, (x) => (x == null ? null : x)),
    objectives,
    side: me.team === 200 ? 'RED' : 'BLUE',
    win: typeof me.win === 'boolean' ? me.win : null,
    lane: me.lane,
    opp: opp?.champ || null,
    oppBy,
    jg: jg?.champ || null,
    deaths,
    gold,
    team,
    at,
    path: span.map((f) => pos(f, me.id)).filter(Boolean),
    pathTo,
    jgPath: jungle && jg ? frames.filter((f, i) => minute(f, i) >= 1 && minute(f, i) <= 8).map((f) => pos(f, jg.id)).filter(Boolean) : [],
    ganks,
    roams,
    unspent,
    oppDeaths,
    duel: jungle && jg ? duel : null,
  };
}

// ---------- Skill Capped-tjek af en kamp (docs/skill-capped-research.md) ----------
// Hvert dødsfald får én type (den første der passer), og kampen får en tjekliste og ÉT fokus til næste kamp.
const SC_DEATH = {
  gankwindow: 'Ganked in the first gank window (2:30-3:30)',
  gank: 'Ganked by their jungler in laning',
  outnumbered: 'Fought outnumbered',
  items: 'Fought with less gold than your killer',
  tower: 'Killed by turret or minions',
  deep: 'Died on their half in laning',
  alone: 'Alone in a side lane after 20 min',
  tilt: 'Died again shortly after getting back',
  other: 'Fight',
};
const SC_FOCUS = {
  gank: 'Play safe 2:30-3:30 and whenever their jungler is unseen: ward the river and stand on the side of the lane away from them.',
  outnumbered: 'Count the enemies on the map before you go in - only fight when you have more, or when they are missing someone.',
  items: 'Wait for your item before you trade: a finished item beats components. Recall and buy before the fight.',
  deep: 'Do not push past the middle of the lane when their jungler is unseen.',
  tilt: 'After a death: play the next minute safe - farm, and do not chase your loss.',
  alone: 'After 20 min: only farm a side lane when you know where most of them are.',
  tower: 'Do not dive under the turret unless minions take the aggro - do not die for a turret.',
  recall: 'When your lane opponent dies: push the wave and recall right away (free recall).',
  unspent: 'Recall when you have 1,300+ g - do not fight with unspent gold.',
  cs: 'CS: aim for 7-9 per minute - take the wave before you roam or go to an objective.',
  deaths: 'Die less: before every fight, ask "do I know where their jungler is, and do we have more?"',
  jgcs: 'Clear faster: practice your first clear in Practice Tool without a leash, and leave no camps up - take them before you gank.',
  duel: 'You were behind their jungler: finish your camps before you gank, and only invade when you are ahead in level.',
  behindGank: 'Do not gank lanes that are 3+ kills behind - clear that side and gank a lane that is even or ahead.',
  plan: 'Follow the jungle plan from champion select: put your first ganks in the lanes that win their matchup - not the ones that lose.',
  freeObj: 'When the enemy takes Dragon or the pit and you cannot get there: take something on the other side right away (monster, turret or camps).',
  nid10: 'Nidalee: do not take fights at level 10 - wait for 11, when your cougar abilities get stronger.',
};
function scDeathType(d, prev, r) {
  const laning = d.t < 840;
  if (d.by === 'jungle' && d.t >= 150 && d.t <= 210) return 'gankwindow';
  if (d.by === 'jungle' && laning && r.lane !== 'Jungle') return 'gank';
  if (typeof d.al === 'number' && d.n >= d.al + 2) return 'outnumbered';
  if (typeof d.kg === 'number' && d.kg <= -1000) return 'items';
  if (d.n === 0) return 'tower';
  if (d.own === false && laning && r.lane !== 'Jungle') return 'deep';
  if (d.alone) return 'alone';
  if (prev && d.t - (prev.t + (prev.dead || 0)) <= 60) return 'tilt';
  return 'other';
}
function scReview(g) {
  const r = g.review?.v >= REVIEW_MIN ? g.review : null;
  if (!r) return null;
  const deaths = (r.deaths || []).map((d, i, all) => ({ t: d.t, type: scDeathType(d, all[i - 1], r) }));
  const count = {};
  for (const d of deaths) count[d.type === 'gankwindow' ? 'gank' : d.type] = (count[d.type === 'gankwindow' ? 'gank' : d.type] || 0) + 1;
  const checks = [];
  const early = deaths.filter((d) => d.t < 840).length;
  checks.push({ ok: early <= 2, text: `Deaths in laning (before 14:00): ${early}` + (early > 2 ? ' - dying is mistake #1 (you earn nothing while dead)' : '') });
  // Gratis recalls: kom du hjem mens din lane-modstander var død? (kræver køb-turene fra kampen)
  const shops = Array.isArray(g.shops) ? g.shops : null;
  let missedRecall = 0;
  let score10 = 0;
  let jgCsLow = false; let duelBad = false; let nBehind = 0; let nFree = 0; let nPlanBad = 0;
  if (shops && Array.isArray(r.oppDeaths) && r.oppDeaths.length && r.lane !== 'Jungle') {
    const used = r.oppDeaths.filter((o) => shops.some((s) => s.t >= o.t && s.t <= o.t + o.dead + 25)).length;
    missedRecall = r.oppDeaths.length - used;
    checks.push({ ok: missedRecall === 0, text: `Free recalls while ${dd.champions[r.opp]?.name || 'your opponent'} was dead: ${used} of ${r.oppDeaths.length} used` });
  }
  const unspent = Array.isArray(r.unspent) ? r.unspent : null;
  if (unspent) checks.push({ ok: unspent.length <= 1, text: unspent.length ? `Minutes with 1,500+ g unspent: ${unspent.length} (${unspent.slice(0, 6).map((m) => `${m}:00`).join(', ')})` : 'No minutes with 1,500+ g unspent' });
  const dur = durOf(g) || r.dur || 0;
  const csMin = typeof g.csPerMin === 'number' ? g.csPerMin : r.stats?.cs > 0 && dur ? r.stats.cs / (dur / 60) : null;
  const csLow = csMin != null && r.lane !== 'Jungle' && g.position !== 'JUNGLE' && g.position !== 'UTILITY' && csMin < 7;
  if (csMin != null && r.lane !== 'Jungle' && g.position !== 'JUNGLE' && g.position !== 'UTILITY') checks.push({ ok: !csLow, text: `CS per minute: ${(Math.round(csMin * 10) / 10).toString()} (target 7-9)` });
  const lostWhileDead = (r.objectives || []).filter((o) => !o.mine && o.dead && ['DRAGON', 'BARON_NASHOR'].includes(o.k)).length;
  if ((r.objectives || []).length) checks.push({ ok: lostWhileDead === 0, text: `Dragons/Baron they took while you were dead: ${lostWhileDead}` });
  // Jungle (Skill Capped S16): hurtig første clear (ca. 24 CS ved 3:00 = 6 camps), ganks der lykkes (80 %-reglen).
  if (r.lane === 'Jungle' || g.position === 'JUNGLE') {
    const cs3 = Array.isArray(r.csm) ? r.csm[3] : null;
    if (typeof cs3 === 'number') checks.push({ ok: cs3 >= 20, text: `CS at 3:00: ${cs3}` + (cs3 < 20 ? ' - first clear is slow (Skill Capped: a fast clear matters most)' : '') });
    if (g.clear?.t) checks.push({ ok: g.clear.t <= CLEAR_GOAL, text: `Level 4 at ${mmss(g.clear.t)}` + (g.clear.clean ? ' (first clear)' : ' (with a fight before)') });
    const gk = r.ganks || [];
    if (gk.length) {
      const bad = gk.filter((x) => x.died).length;
      checks.push({ ok: bad === 0, text: `Ganks before 10 min: ${gk.length}, you died yourself afterwards in ${bad}` + (bad ? ' - only gank when it is almost safe (the 80% rule), otherwise farm' : '') });
    }
    // Coach-research (Dignitas/eXyu): langsom clear og camps der står, ganks i tabende lanes, ingen bytte-handler.
    const refI = Math.max(...refTiers());
    if (csMin != null) {
      const target = REF.cs.JUNGLE[refI];
      jgCsLow = csMin < target;
      checks.push({ ok: !jgCsLow, text: `CS per minute: ${decs(csMin)} (typical ${tierName(refI)} jungler: ${decs(target)})` + (jgCsLow ? ' - camps sit up too long; take them as you pass' : '') });
    }
    const d10 = duelAt(r, 10);
    if (d10) {
      duelBad = d10.lvl < 0 || d10.cs <= -15;
      checks.push({ ok: !duelBad, text: `Vs ${dd.champions[r.jg]?.name || 'their jungler'} at 10 min: level ${d10.lvl > 0 ? '+' : ''}${d10.lvl}, CS ${d10.cs > 0 ? '+' : ''}${d10.cs}` + (d10.gold != null ? `, gold ${d10.gold > 0 ? '+' : ''}${gnum(d10.gold)}` : '') });
    }
    const bg = behindGanks(r);
    if (bg && gk.length) {
      nBehind = bg.length;
      checks.push({ ok: !bg.length, text: `Ganks in lanes 1,000+ g behind: ${bg.length} of ${gk.length}` + (bg.length ? ` (${bg.map((x) => `${mmss(x.t)} ${x.lane}`).join(', ')}) - better to gank lanes that are even` : '') });
    }
    const plan = g.jgPlan;
    if (plan && (plan.play?.length || plan.avoid?.length) && gk.length) {
      const inL = (ls) => gk.filter((x) => (ls || []).includes(x.lane)).length;
      nPlanBad = inL(plan.avoid);
      const n = (l) => gk.filter((x) => x.lane === l).length;
      checks.push({ ok: nPlanBad === 0, text: `Jungle plan: play for ${plan.play?.length ? plan.play.join(' and ').toLowerCase() : '-'}${plan.avoid?.length ? `, avoid ${plan.avoid.join(' and ').toLowerCase()}` : ''}. Your ganks before 10 min: ${n('Top')} top, ${n('Mid')} mid, ${n('Bot')} bot` });
    }
    const fe = freeEpics(r);
    if (fe) {
      nFree = fe.length;
      checks.push({ ok: !fe.length, text: `Epic monsters the enemy got for free before 20 min: ${fe.length}` + (fe.length ? ` (${fe.map((o) => `${OBJECTIVE_NAMES[o.k] || o.k} ${mmss(o.t)}`).join(', ')}) - trade with something on the other side` : '') });
    }
    if (dd.champions[g.championId]?.id === 'Nidalee') {
      const lvl10 = (r.deaths || []).filter((d) => d.lvl === 10).length;
      checks.push({ ok: lvl10 === 0, text: `Deaths at level 10 (Nidalee's weak spot): ${lvl10}` });
      if (lvl10) score10 = lvl10;
    }
  }
  const roams = r.roams || [];
  if (roams.length) checks.push({ ok: true, text: `Roams with kill/assist: ${roams.length} (${roams.map((x) => `${mmss(x.t)} ${x.lane}`).join(', ')}) - did you push the wave first?` });
  // ÉT fokus: det største problem (vægtet), som Skill Capped anbefaler.
  const score = [
    ['gank', (count.gank || 0) * 3], ['outnumbered', (count.outnumbered || 0) * 3], ['items', (count.items || 0) * 2.5],
    ['deep', (count.deep || 0) * 2.5], ['tilt', (count.tilt || 0) * 2.5], ['alone', (count.alone || 0) * 2], ['tower', (count.tower || 0) * 2],
    ['recall', missedRecall * 2], ['unspent', unspent && unspent.length >= 3 ? unspent.length : 0], ['cs', csLow ? 3 : 0],
    ['deaths', early > 3 ? early : 0], ['nid10', score10 * 2.5],
    ['jgcs', jgCsLow ? 3 : 0], ['duel', duelBad ? 3 : 0], ['behindGank', nBehind * 2], ['freeObj', nFree * 2.5], ['plan', nPlanBad * 1.5],
  ].sort((a, b) => b[1] - a[1]);
  const focusKey = score[0][1] > 0 ? score[0][0] : null;
  return {
    deaths: deaths.map((d) => ({ t: d.t, type: d.type, text: SC_DEATH[d.type] })),
    checks,
    focus: focusKey ? { key: focusKey, text: SC_FOCUS[focusKey] } : null,
  };
}

// Gem formen (felter og typer, ingen navne) af klientens kamp + timeline én gang, så antagelserne kan tjekkes.
function logMatchShapes(game, timeline) {
  const file = path.join(path.dirname(SHAPES_FILE), 'match-shapes.json');
  if (app.matchShapesLogged || (process.env.LOL_HELPER_LCU && !process.env.LOL_HELPER_SHAPES) || fs.existsSync(file)) return;
  app.matchShapesLogged = true;
  const frames = timeline?.frames || [];
  const sample = { game, timeline: { ...timeline, frames: frames.slice(0, 3) } };
  try { fs.writeFileSync(file, JSON.stringify({ date: new Date().toISOString(), version: VERSION, ...shapeOf(sample) }, null, 1)); } catch {}
}

// Henter kampen fra klienten (prøver igen et stykke tid - kampen kommer først i historikken lidt efter slut).
async function fetchReview(summary, attempts) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    if (i) await sleep(REVIEW_RETRY_MS);
    if (!app.client) continue;
    try {
      if (!summary.gameId) {
        const eog = await lcu(app.client, 'GET', '/lol-end-of-game/v1/eog-stats-block').catch(() => null);
        if (Number(eog?.gameId) > 0 && (!eog.gameLength || Math.abs(eog.gameLength - summary.duration) < 120)) summary.gameId = Number(eog.gameId);
        if (!summary.gameId) continue;
      }
      if (!summary.puuid && !app.puuid) {
        const me = await lcu(app.client, 'GET', '/lol-summoner/v1/current-summoner').catch(() => null);
        if (me?.puuid) app.puuid = me.puuid;
      }
      const [game, timeline] = await Promise.all([
        lcu(app.client, 'GET', `/lol-match-history/v1/games/${summary.gameId}`),
        lcu(app.client, 'GET', `/lol-match-history/v1/game-timelines/${summary.gameId}`),
      ]);
      logMatchShapes(game, timeline);
      const review = buildReview(game, timeline, { ...summary, puuid: app.puuid });
      if (!review) { lastErr = new Error('the game could not be read'); continue; }
      summary.review = review;
      syncCs(summary);
      // Resultatet mangler, når kampen sluttede uden GameEnd-event i live-API'et: klienten ved det.
      if (!summary.result && review.win != null) summary.result = review.win ? 'Sejr' : 'Nederlag';
      saveHistory();
      // Nu kendes alle kampens dødsfald (og kampens starttid): OBS-klip der ikke nåede at blive koblet, kobles her.
      try { recoverClips(); } catch (e) { log(`Clips: could not scan the recording folder (${e.message}).`); }
      log(`Game review ready: ${summary.champion} (${review.deaths.length} deaths, ` +
        `${review.opp ? `vs ${dd.champions[review.opp]?.name || review.opp}` : 'no lane opponent found'}, ${review.team.length} minutes of gold).`);
      broadcast();
      return true;
    } catch (e) {
      lastErr = e;
    }
  }
  log(`Game review: the game could not be fetched from the client${lastErr ? ` (${String(lastErr.message).slice(0, 120)})` : ''}.`);
  return false;
}

const BUSY_PHASES = ['ChampSelect', 'InProgress', 'GameStart', 'Reconnect'];
const reviewOutdated = (g) => g.review && !(g.review.v >= REVIEW_VERSION);
// Ældre kampe (uden gennemgang, eller med en gennemgang i et ældre format): find kampens id i klientens
// kamphistorik (samme champion, sluttede inden for 10 min af det gemte tidspunkt) og hent gennemgangen,
// hvis klienten stadig har den. Stopper hvis champion select eller en kamp går i gang undervejs.
async function reviewOlderGames(opts = {}) {
  if (!app.client) return { ok: false, error: 'The League client is not running' };
  const busy = async () => BUSY_PHASES.includes(await lcu(app.client, 'GET', '/lol-gameflow/v1/gameflow-phase').catch(() => null));
  if (await busy()) return { ok: false, error: 'Not during champion select or a game' };
  const missing = srGames().slice(0, 50).filter((g) => (opts.outdatedOnly ? reviewOutdated(g) : !g.review || reviewOutdated(g)));
  if (!missing.length) return { ok: true, found: 0, tried: 0 };
  let list = [];
  if (missing.some((g) => !g.gameId)) {
    try {
      const j = await lcu(app.client, 'GET', '/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=50');
      list = j?.games?.games || [];
    } catch {}
  }
  let found = 0;
  for (const g of missing) {
    if (!g.gameId) {
      const end = Date.parse(g.date);
      const m = list.find((x) => x.participants?.[0]?.championId === g.championId && typeof x.gameCreation === 'number'
        && Math.abs(x.gameCreation + (x.gameDuration || 0) * 1000 - end) < 10 * 60 * 1000);
      if (!m) continue;
      g.gameId = m.gameId;
    }
    if (await busy()) break;
    if (await fetchReview(g, 1)) found++;
  }
  saveHistory();
  return { ok: true, found, tried: missing.length };
}

// Gennemgange fra v1.18.0 (uden lane-modstander/guld) hentes igen af sig selv én gang, når klienten er ledig.
function upgradeOldReviews(phase) {
  if (app.reviewUpgrade || !app.cfg.matchReview || BUSY_PHASES.includes(phase) || !srGames().some(reviewOutdated)) return;
  app.reviewUpgrade = 'running';
  reviewOlderGames({ outdatedOnly: true })
    .then((r) => { if (r.ok && r.tried) log(`Game review: ${r.found} of ${r.tried} older reviews updated to the new format.`); broadcast(); })
    .catch(() => {})
    .finally(() => { app.reviewUpgrade = 'done'; });
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
// Gennemgange i det nuværende format (v1 mangler modstander og guld).
const reviewed = (gs) => gs.filter((g) => g.review?.v >= REVIEW_MIN);
const firstBuys = (g) => (g.buys || []).slice(0, 4).map((b) => ({ id: b.id, t: Math.round(b.t) }));

function reviewView() {
  if (!app.cfg.matchReview) return null;
  const all = srGames();
  const games = all.slice(0, 15).filter((g) => g.review || g.recording || gameClips(g).length);
  return games.slice(0, 10).map((g) => {
    const r = g.review?.v >= REVIEW_MIN ? g.review : null;
    const item = (id) => ({ id, name: itemName(id), icon: dd.items[id]?.icon });
    // Din median for CS ved 10 min med samme champion og rolle (andre kampe med gennemgang).
    const same = reviewed(all).filter((x) => x !== g && x.championId === g.championId && x.position === g.position && typeof x.review.at?.[10]?.cs === 'number');
    const firstItem = firstItemTime(g);
    return {
      date: g.date,
      champion: g.champion,
      icon: dd.champions[g.championId]?.icon,
      result: g.result,
      position: g.position,
      jungle: g.position === 'JUNGLE',
      outdated: Boolean(g.review && !r),
      review: r ? {
        side: r.side,
        opp: r.opp ? champView(r.opp) : null,
        oppBy: r.oppBy,
        jg: r.jg ? champView(r.jg) : null,
        deaths: r.deaths.map((d) => ({ ...d, killer: d.killer ? dd.champions[d.killer]?.name || d.killer : null,
          beforeItem: firstItem != null ? d.t < firstItem : null, clip: clipAt(g, d.t) })),
        gold: r.gold,
        team: r.team,
        at: r.at,
        cs10Median: same.length >= 3 ? median(same.map((x) => x.review.at[10].cs)) : null,
        cs10Games: same.length,
        path: r.path,
        pathTo: r.pathTo,
        jgPath: r.jgPath,
        ganks: r.ganks.map((x) => ({ ...x, victim: x.victim ? dd.champions[x.victim]?.name || x.victim : null })),
        // Klientens timeline har ingen køb - de første færdige items kommer fra live-API'et under kampen.
        items: firstBuys(g).map((x) => ({ ...item(x.id), t: x.t })),
        climb: app.cfg.climbCheck ? safeView(() => gameLeaks(g)) : null,
        coach: app.cfg.coach ? safeView(() => coachGame(g)) : null,
        sc: safeView(() => scReview(g)),
        // Markører på optagelsens tidslinje.
        objectives: (r.objectives || []).map((o) => ({ t: o.t, k: o.k, mine: o.mine })),
      } : null,
      // Optagelse af hele kampen (OBS). t0 = kamptid ved videoens start.
      recording: typeof g.recording?.file === 'string' ? { file: g.recording.file, name: path.basename(g.recording.file),
        t0: Number(g.recording.t0) || 0, exists: fs.existsSync(g.recording.file) } : null,
      ai: g.ai || null,
      aiKey: aiKeyOf(g),
      aiJob: aiJobs.get(aiKeyOf(g)) || null,
      // Klip der ikke hører til et dødsfald i gennemgangen (eller kampe uden gennemgang) - de andre står ved dødsfaldet.
      // Klip uden kendt dødsfald (t = null, est = anslået kamptid) står her som "Andre klip fra kampen".
      clips: gameClips(g).filter((c) => !(r && c.t != null && r.deaths.some((x) => Math.abs(x.t - c.t) <= CLIP_MATCH_SEC)))
        .map((c) => ({ t: c.t, est: c.est ?? null, killer: c.killer, file: c.file, name: path.basename(c.file) })),
      gameId: g.gameId || null,
      replay: replayFor(g),
    };
  });
}

// ---------- Dine mønstre (på tværs af kampe) ----------
// Kun sammenhænge med tal ("7 af 9"), aldrig årsager. Kræver mindst 10 kampe i gruppen (champion + rolle,
// eller alle dine kampe i en rolle), og hver linje kræver selv mindst 10 kampe med de data den bygger på.
// Skillelinjer kommer fra dine egne data (median) - ingen faste tærskler.

const PATTERN_MIN_GAMES = 10;
const PHASES = [[0, 14, 'early (0-14 min)'], [14, 25, 'mid (14-25 min)'], [25, Infinity, 'late (25+ min)']];
function patternLines(games, oppLabel = 'your lane opponent') {
  const known = games.filter((g) => g.result === 'Sejr' || g.result === 'Nederlag');
  const wins = (gs) => gs.filter((g) => g.result === 'Sejr').length;
  const split = (label, a, b, la, lb) => (a.length && b.length
    ? `${label}: ${la} ${wins(a)} of ${a.length} won - ${lb} ${wins(b)} of ${b.length}` : null);
  const enough = (xs) => xs.length >= PATTERN_MIN_GAMES;
  const lines = [];
  // 1) Første færdige item før/efter din median.
  const withItem = known.map((g) => ({ g, t: firstItemTime(g) })).filter((x) => x.t != null);
  if (enough(withItem)) {
    const med = median(withItem.map((x) => x.t));
    const counts = new Map();
    for (const { g } of withItem) { const id = (g.buys || []).find((b) => !isBoots(dd.items[b.id]))?.id; if (id) counts.set(id, (counts.get(id) || 0) + 1); }
    const [topId, topN] = [...counts].sort((a, b) => b[1] - a[1])[0] || [];
    const line = split(`First completed item (your median ${mmss(med)})`, withItem.filter((x) => x.t < med).map((x) => x.g), withItem.filter((x) => x.t >= med).map((x) => x.g), 'before:', 'later:');
    if (line) lines.push({ key: 'item', text: line + (topId ? ` (most often ${itemName(topId)}, ${topN} of ${withItem.length} games)` : '') });
  }
  // 2) Dødsfald før 14 min (kill-feedet).
  const withDeaths = known.filter((g) => Array.isArray(g.deathLog));
  if (enough(withDeaths)) {
    const early = (g) => g.deathLog.some((d) => d.t < 840);
    const line = split('Deaths before 14 min', withDeaths.filter((g) => !early(g)), withDeaths.filter(early), 'none:', 'at least one:');
    if (line) lines.push({ key: 'deaths', text: line });
  }
  const rv = reviewed(games);
  const rvKnown = rv.filter((g) => known.includes(g));
  if (enough(rv)) {
    // 3) Hvor, til hvem og mod hvor mange (kampgennemgangen).
    const all = rv.flatMap((g) => g.review.deaths.map((d) => ({ ...d, g })));
    const early = all.filter((d) => d.t < 840);
    const n = rv.length;
    if (early.length) {
      const by = (k) => early.filter((d) => d.by === k).length;
      lines.push({ key: 'killer', text: `Deaths before 14 min (${early.length} in ${n} games): ` +
        (oppLabel === 'your lane opponent' ? `${by('lane')} to your lane opponent, ` : '') + `${by('jungle')} to the enemy jungler, ${by('other')} to others` });
      const placed = early.filter((d) => d.zone);
      if (placed.length) {
        const own = placed.filter((d) => d.own).length;
        const inJungle = placed.filter((d) => d.zone === 'Jungle').length;
        lines.push({ key: 'where', text: `Where: ${placed.length - inJungle} of ${placed.length} in a lane, ${inJungle} in jungle/river - ${placed.length - own} on the enemy half of the map` });
      }
    }
    if (all.length) {
      const c = (f) => all.filter(f).length;
      const towers = c((d) => d.n === 0);
      lines.push({ key: 'collapse', text: `All ${all.length} deaths (${n} games): ${c((d) => d.n === 1)} vs one, ${c((d) => d.n === 2)} vs two, ${c((d) => d.n >= 3)} vs three or more` +
        (towers ? `, ${towers} to turret/minions` : '') });
      // Før/efter første færdige item - som dødsfald pr. 10 min, da tiden før første item er kortere.
      const timed = rv.filter((g) => firstItemTime(g) != null);
      if (enough(timed)) {
        let a = 0; let b = 0; let ta = 0; let tb = 0;
        for (const g of timed) {
          const fi = firstItemTime(g);
          for (const d of g.review.deaths) (d.t < fi ? a++ : b++);
          ta += Math.min(fi, g.duration); tb += Math.max(0, g.duration - fi);
        }
        const rate = (k, t) => String(Math.round((k / (t / 600)) * 10) / 10);
        if (ta && tb) lines.push({ key: 'firstitem', text: `Before your first completed item: ${a} deaths (${rate(a, ta)} per 10 min) - after: ${b} (${rate(b, tb)} per 10 min), ${timed.length} games` });
      }
    }
  }
  // 4) Guld og CS mod lane-modstanderen ved 10 og 15 min.
  for (const m of [10, 15]) {
    const at = rvKnown.map((g) => ({ g, d: g.review.at?.[m]?.gold })).filter((x) => typeof x.d === 'number' && x.d !== 0);
    if (!enough(at)) continue;
    const line = split(`Gold vs ${oppLabel} at ${m} min`, at.filter((x) => x.d > 0).map((x) => x.g), at.filter((x) => x.d < 0).map((x) => x.g), 'ahead:', 'behind:');
    if (line) lines.push({ key: `gold${m}`, text: `${line} (median ${median(at.map((x) => x.d)) >= 0 ? '+' : ''}${gnum(median(at.map((x) => x.d)))} g)` });
  }
  const cs10 = rvKnown.map((g) => ({ g, cs: g.review.at?.[10]?.cs })).filter((x) => typeof x.cs === 'number');
  if (enough(cs10)) {
    const med = median(cs10.map((x) => x.cs));
    const line = split(`CS at 10 min (your median ${Math.round(med)})`, cs10.filter((x) => x.cs > med).map((x) => x.g), cs10.filter((x) => x.cs <= med).map((x) => x.g), 'above:', 'median or below:');
    if (line) lines.push({ key: 'cs10', text: line });
  }
  // 5) Faser: holdets guldforskel ved 10/20 min og hvor nederlagene tabte mest guld.
  const teamAt = (g, m) => g.review.team?.find((x) => x[0] === m)?.[1];
  for (const m of [10, 20]) {
    const at = rvKnown.map((g) => ({ g, d: teamAt(g, m) })).filter((x) => typeof x.d === 'number' && x.d !== 0);
    if (!enough(at)) continue;
    const line = split(`Team gold at ${m} min`, at.filter((x) => x.d > 0).map((x) => x.g), at.filter((x) => x.d < 0).map((x) => x.g), 'ahead:', 'behind:');
    if (line) lines.push({ key: `team${m}`, text: line });
  }
  const losses = rvKnown.filter((g) => g.result === 'Nederlag' && (g.review.team || []).length >= 5);
  if (losses.length && enough(rvKnown)) {
    // Fasen hvor holdets guldforskel faldt mest pr. minut.
    const worst = new Map();
    for (const g of losses) {
      const t = g.review.team;
      let best = null;
      for (const [from, to, label] of PHASES) {
        const a = [...t].reverse().find((x) => x[0] <= from) || t[0];
        const b = [...t].reverse().find((x) => x[0] <= to) || t[t.length - 1];
        if (b[0] - a[0] < 3) continue;
        const rate = (b[1] - a[1]) / (b[0] - a[0]);
        if (!best || rate < best.rate) best = { rate, label };
      }
      if (best && best.rate < 0) worst.set(best.label, (worst.get(best.label) || 0) + 1);
    }
    if (worst.size) lines.push({ key: 'phase', text: `In ${losses.length} losses your team's gold dropped most (per minute): ${PHASES.map(([, , l]) => `${l} ${worst.get(l) || 0}`).join(', ')}` });
    // Tabte føringer: nederlag hvor holdet var mere foran end din median for største føring (alle kampe i gruppen).
    const peak = (g) => Math.max(0, ...g.review.team.map((x) => x[1]));
    const medPeak = median(rvKnown.map(peak));
    const thrown = losses.filter((g) => peak(g) > medPeak && medPeak > 0);
    if (medPeak > 0) lines.push({ key: 'throw', text: `Thrown leads: ${thrown.length} of ${losses.length} losses where your team was more than ${gnum(medPeak)} g ahead (your median biggest lead)` });
  }
  // 6) Jungle: første gank = første kill/assist i en lane før 10 min (mislykkede ganks kan ikke ses i timelinen).
  const jg = rvKnown.filter((g) => g.position === 'JUNGLE');
  if (enough(jg)) {
    const withGank = jg.map((g) => ({ g, t: g.review.ganks?.[0]?.t })).filter((x) => typeof x.t === 'number');
    const none = jg.length - withGank.length;
    const med = median(withGank.map((x) => x.t));
    const line = withGank.length ? split(`First kill/assist in a lane (your median ${mmss(med)})`, withGank.filter((x) => x.t < med).map((x) => x.g), withGank.filter((x) => x.t >= med).map((x) => x.g), 'before:', 'later:') : null;
    if (line || none) lines.push({ key: 'gank', text: (line || 'First kill/assist in a lane') + (none ? ` - none before 10 min: ${wins(jg.filter((g) => !g.review.ganks?.length))} of ${none} won` : '') });
  }
  // 7) Dueller mod lane-modstanderen.
  const withDuels = known.filter((g) => (g.duels || []).length);
  if (enough(withDuels)) {
    const net = (g) => g.duels.filter((d) => d.won).length - g.duels.filter((d) => !d.won).length;
    const line = split(`Duels vs ${oppLabel}`, withDuels.filter((g) => net(g) > 0), withDuels.filter((g) => net(g) < 0), 'won most:', 'lost most:');
    if (line) lines.push({ key: 'duels', text: line });
  }
  return lines;
}

function patternsFor(championId, position) {
  const games = srGames().filter((g) => (championId == null || g.championId === Number(championId)) && (!position || g.position === position));
  if (games.length < PATTERN_MIN_GAMES) return { games: games.length, lines: [] };
  return { games: games.length, reviewed: reviewed(games).length, lines: patternLines(games, position === 'JUNGLE' ? 'the enemy jungler' : 'your lane opponent') };
}

// Kortet "Dine mønstre": dine mest spillede champion + rolle-kombinationer, og dine roller samlet
// (når rollen har flere champions, fx jungle med Lee Sin og Evelynn). Grupper under 10 kampe vises med antal.
function patternsView() {
  if (!app.cfg.patterns) return null;
  const combos = new Map();
  const roles = new Map();
  for (const g of srGames()) {
    if (!g.championId || !g.position) continue;
    const k = `${g.championId}|${g.position}`;
    combos.set(k, (combos.get(k) || 0) + 1);
    if (!roles.has(g.position)) roles.set(g.position, new Set());
    roles.get(g.position).add(g.championId);
  }
  const sorted = [...combos].sort((a, b) => b[1] - a[1]);
  const out = [];
  const pending = [];
  for (const [k, n] of sorted) {
    const [id, pos] = k.split('|');
    if (n < PATTERN_MIN_GAMES) { pending.push({ champion: champView(id), position: pos, games: n }); continue; }
    const p = patternsFor(id, pos);
    if (p.lines.length && out.length < 3) out.push({ champion: champView(id), position: pos, games: p.games, reviewed: p.reviewed, lines: p.lines.map((l) => l.text) });
  }
  // Rollen samlet kun når ingen champion i rollen selv har nok kampe (ellers gentager den champion-gruppen).
  for (const [pos, champs] of roles) {
    if (champs.size < 2 || [...champs].some((id) => (combos.get(`${id}|${pos}`) || 0) >= PATTERN_MIN_GAMES)) continue;
    const p = patternsFor(null, pos);
    if (p.lines.length) out.push({ champion: null, position: pos, games: p.games, reviewed: p.reviewed, lines: p.lines.map((l) => l.text) });
  }
  const best = sorted[0];
  return {
    groups: out,
    pending: pending.slice(0, 6),
    minGames: PATTERN_MIN_GAMES,
    waiting: !out.length && best ? { champion: champView(best[0].split('|')[0]), position: best[0].split('|')[1], games: best[1] } : null,
  };
}

// ---------- Klatre-tjek: de kendte low elo-huller, målt i dine egne kampe ----------
// Hvert punkt bygger på docs/research-low-elo.md (kilder pr. punkt). Skillelinjen er altid din egen median -
// ingen faste tærskler. "Koster" = forskellen i dine sejre mellem kampe på den gode og den dårlige side af
// medianen: en sammenhæng i dine kampe med antal, ikke en årsag. Kun Summoner's Rift-kampe med kendt resultat.

const RESEARCH_URL = 'https://github.com/tvg-invest/lol-rune-helper/blob/worktree-build-helper/docs/research-low-elo.md';
const decs = (x, n = 1) => String(Math.round(x * 10 ** n) / 10 ** n);
const fix = (x, n = 1) => x.toFixed(n); // altid n decimaler (kildens tal: 5,0)
const knownResult = (g) => g.result === 'Sejr' || g.result === 'Nederlag';
const winsOf = (gs) => gs.filter((g) => g.result === 'Sejr').length;
const reviewDeaths = (g) => (g.review?.v >= REVIEW_MIN && Array.isArray(g.review.deaths) ? g.review.deaths : null);
const durOf = (g) => g.review?.dur || g.duration || null;
const teamGoldAt = (g, m) => g.review?.team?.find((x) => x[0] === m)?.[1];
// CS/min fra 14 min til 25 min (eller kampens sidste hele minut) - kræver mindst 5 minutter efter 14.
function csMidOf(g) {
  const c = g.review?.csm;
  if (!Array.isArray(c) || typeof c[14] !== 'number') return null;
  let end = Math.min(25, c.length - 1);
  while (end > 14 && typeof c[end] !== 'number') end--;
  return end - 14 >= 5 ? (c[end] - c[14]) / (end - 14) : null;
}
const OBJ_PLURAL = { DRAGON: 'Dragons', HORDE: 'Void Grubs', RIFTHERALD: 'Rift Herald', BARON_NASHOR: 'Baron', ATAKHAN: 'Atakhan', TOWER: 'turrets', INHIBITOR: 'inhibitors' };
const objList = (objs) => {
  const by = new Map();
  for (const o of objs) by.set(o.k, (by.get(o.k) || 0) + 1);
  return [...by].map(([k, n]) => `${n} ${n > 1 ? OBJ_PLURAL[k] || k : OBJECTIVE_NAMES[k] || k}`).join(', ');
};

// De målbare huller. low: true = lavere er bedre. tip = hvad du kan prøve næste kamp (fra kilderne).
const CLIMB_METRICS = [
  { key: 'early', label: 'Deaths before 14 min', low: true, fmt: (v) => decs(v),
    get: (g) => { const d = reviewDeaths(g) || g.deathLog; return Array.isArray(d) ? d.filter((x) => x.t < 840).length : null; } },
  { key: 'multi', label: 'Deaths vs 2+ enemies', low: true, fmt: (v) => decs(v),
    get: (g) => reviewDeaths(g)?.filter((d) => d.n >= 2).length ?? null },
  { key: 'objDead', label: 'Enemy objectives while you were dead', low: true, fmt: (v) => decs(v),
    get: (g) => (Array.isArray(g.review?.objectives) ? g.review.objectives.filter((o) => !o.mine && o.dead).length : null) },
  { key: 'csMid', label: 'CS/min mid game (14-25 min)', low: false, fmt: (v) => decs(v), get: csMidOf },
  { key: 'vision', label: 'Vision score per min', low: false, fmt: (v) => fix(v, 2),
    get: (g) => { const v = g.review?.stats?.vision; const d = durOf(g); return typeof v === 'number' && d ? v / (d / 60) : null; } },
  { key: 'controlWards', label: 'Control Wards bought', low: false, fmt: (v) => decs(v), get: (g) => g.review?.stats?.controlWards ?? null },
  { key: 'thrown', label: 'Ahead in lane at 10 min, but team behind at 20 min', low: true, bool: true,
    get: (g) => { const a = g.review?.at?.[10]?.gold; const t = teamGoldAt(g, 20); return typeof a === 'number' && a > 0 && typeof t === 'number' ? (t < 0 ? 1 : 0) : null; } },
];
// Ét konkret forsøg til næste kamp pr. hul + kilden (docs/research-low-elo.md). Kun efter kampen / før kampen.
const CLIMB_TIPS = {
  early: { text: 'Next game: aim for 0-1 deaths before 14 min. Only take trades when you know where the enemy jungler is (seen on the map or a river ward).',
    source: 'amitilted.com (65,569 player-games, NA, Oct 2026): lost games have 2-3 more deaths than won games in all ranks and roles', url: 'https://amitilted.com/stats/deaths' },
  multi: { text: 'Next game: when 2 or more enemies are missing from the map, back off toward your turret before you keep farming or go in.',
    source: 'amitilted.com: deaths and gold per minute separate wins from losses the most (e.g. Gold MID 5.0 deaths in wins vs 7.8 in losses)', url: 'https://amitilted.com/stats/deaths' },
  objDead: { text: 'Next game: be alive and close in the minute before a Dragon, Void Grubs or Baron - do not push a wave deep on the enemy half right before.',
    source: 'UCLA analysis of 9,879 Diamond games: teams with a Dragon at 10 min won 64.1% vs 41.9% without', url: 'https://astro-wen.github.io/UCLA_C111_LoL/report.html' },
  csMid: { text: 'Next game: after laning, take the side wave closest to you between objectives instead of walking around with your team aimlessly.',
    source: 'amitilted.com: CS/min is higher in won than in lost games in every role except support (e.g. Gold MID 6.8 vs 6.4)', url: 'https://amitilted.com/stats/cs-per-minute' },
  vision: { text: 'Next game: use your trinket every time it is up, and place it on the path the enemy jungler comes from.',
    source: 'amitilted.com: vision score is higher in won games in every role, but the gap is small (e.g. Gold MID 0.74 vs 0.65 per min)', url: 'https://amitilted.com/stats/vision-score' },
  controlWards: { text: 'Next game: buy a Control Ward every time you are in base and have a free slot.',
    source: 'amitilted.com: Gold junglers buy 1.1 and Gold supports 3.1 per game; top/mid/ADC only 0.2-0.6 in all ranks', url: 'https://amitilted.com/stats/control-wards' },
  thrown: { text: 'Next game: when you are ahead after laning, use the lead with your team on a turret or a Dragon instead of chasing kills alone.',
    source: 'Dignitas "Sins of Silver": "Kills alone don\'t close games"; UCLA (9,879 games): gold difference at 10 min correlates most strongly with winning (r = 0.51)', url: 'https://dignitas.gg/articles/sins-of-silver-mistakes-low-elo-players-insist-on-making' },
};

// Referencetal pr. rank og rolle fra amitilted.com (NA ranked solo, patch 25.24-26.20, opdateret okt. 2026;
// 376-484 kampe pr. rolle i Iron-Gold). Typisk spiller (deaths: snit i sejre / nederlag).
const REF_TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM'];
const REF = {
  cs: { TOP: [5.7, 5.8, 6.4, 6.7, 6.9], JUNGLE: [5.7, 5.9, 6.3, 6.5, 6.7], MID: [5.4, 5.7, 6.2, 6.6, 7.0], ADC: [5.5, 5.8, 6.3, 7.0, 7.3] },
  vision: { TOP: [0.64, 0.69, 0.71, 0.75, 0.76], JUNGLE: [0.70, 0.78, 0.80, 0.85, 0.82], MID: [0.53, 0.63, 0.64, 0.68, 0.68], ADC: [0.61, 0.64, 0.64, 0.59, 0.61], SUPPORT: [1.55, 1.79, 1.95, 2.23, 2.40] },
  controlWards: { TOP: [0.2, 0.3, 0.3, 0.4, 0.4], JUNGLE: [0.5, 0.7, 0.8, 1.1, 1.1], MID: [0.2, 0.6, 0.6, 0.6, 0.6], ADC: [0.3, 0.3, 0.4, 0.5, 0.5], SUPPORT: [1.3, 1.8, 2.1, 3.1, 3.6] },
  deaths: {
    TOP: [[5.1, 7.5], [5.3, 7.8], [5.6, 7.4], [5.3, 7.6], [5.1, 7.4]], JUNGLE: [[5.1, 8.1], [5.3, 8.1], [4.9, 7.5], [4.7, 7.8], [4.4, 7.4]],
    MID: [[5.2, 7.4], [5.3, 8.0], [5.2, 7.8], [5.0, 7.8], [5.0, 7.3]], ADC: [[6.0, 8.4], [5.9, 8.7], [5.4, 7.7], [5.5, 8.0], [5.4, 7.8]],
    SUPPORT: [[5.4, 7.3], [5.6, 7.9], [5.2, 8.3], [5.2, 8.2], [5.2, 7.6]],
  },
};
const REF_URL = 'https://amitilted.com/stats';
// Hvilke ranks der sammenlignes med: din egen (fra klienten) og Gold - eller rangen over, hvis du er Gold/Platinum.
function refTiers() {
  const i = REF_TIERS.indexOf(app.rank?.tier);
  if (i === -1) return [3];
  return i < 3 ? [i, 3] : i < 4 ? [i, i + 1] : [i];
}
const tierName = (i) => TIER_NAME(REF_TIERS[i]);
// Kampens tal mod kilden (kun roller/tal kilden har).
function gameRefs(g) {
  const pos = g.position; const dur = durOf(g); const st = g.review?.stats || {};
  const tiers = refTiers(); const out = [];
  const list = (tab, f) => tiers.map((i) => `${tierName(i)} ${f(tab[i])}`).join(', ');
  if (REF.deaths[pos] && typeof g.deaths === 'number') out.push(`${g.deaths} ${g.deaths === 1 ? 'death' : 'deaths'} - ${pos} average in wins / losses: ${list(REF.deaths[pos], ([w, l]) => `${fix(w)} / ${fix(l)}`)}`);
  if (REF.cs[pos] && typeof g.csPerMin === 'number') out.push(`${fix(g.csPerMin)} CS/min - typical ${pos}: ${list(REF.cs[pos], (x) => fix(x))}`);
  if (REF.vision[pos] && typeof st.vision === 'number' && dur) out.push(`${fix(st.vision / (dur / 60), 2)} vision score/min - typical ${pos}: ${list(REF.vision[pos], (x) => fix(x, 2))}`);
  if (REF.controlWards[pos] && typeof st.controlWards === 'number') out.push(`${st.controlWards} Control Wards - typical ${pos}: ${list(REF.controlWards[pos], (x) => fix(x))}`);
  return out;
}

// ---------- CS (siden "CS") ----------
// Kun ranked solo/duo og flex, kampe over 15 min, seneste 20 pr. rolle. Alt er målt i gennemgangen (CS pr. minut).
const CS_QUEUES = [420, 440];
const CS_GAMES = 20;
const CS_MIN_GAMES = 5;
const CLEAR_GOAL = 180; // median i Master+ er 2:57, Gold 3:06 (fogbreak.eu, patch 26.21-26.23)
const CS_PHASES = [[0, 5], [5, 10], [10, 15], [15, 25], [25, null]];
const csPace = (g) => g.review.stats.cs / (g.review.dur / 60);
const deadShare = (g) => (g.review.deaths || []).reduce((a, d) => a + (d.dead || 0), 0) / g.review.dur;
function phasePace(g, from, to) {
  const c = g.review.csm; const end = to ?? g.review.dur / 60;
  if (to == null && end - from < 3) return null; // for kort et stykke til et tempo
  const a = from === 0 ? 0 : c[from]; const b = to == null ? g.review.stats.cs : c[to];
  return typeof a === 'number' && typeof b === 'number' ? (b - a) / (end - from) : null;
}
const rankedCsGames = () => srGames().filter((g) => CS_QUEUES.includes(g.review?.queue) && g.review.dur > 900 && g.review.stats?.cs >= 0 && Array.isArray(g.review.csm));
// Målet: typisk CS/min i Gold - eller rangen over, hvis du er Gold/Platinum.
function csTarget(position) {
  const i = Math.max(...refTiers());
  return REF.cs[position] ? { value: REF.cs[position][i], tier: tierName(i) } : null;
}
// Dit mål lige nu: det laveste halve trin du endnu ikke klarer i mindst 3 af de seneste 5 ranked-kampe i rollen.
const CS_STEPS = [5.5, 10];
function csGoal(position) {
  const typical = csTarget(position);
  if (!typical) return null;
  const own = Number(app.cfg.csGoal);
  if (own >= 5 && own <= 10) return { value: own, auto: false, typical, hits: null };
  const last = rankedCsGames().filter((g) => g.position === position).slice(0, 5).map(csPace);
  if (last.length < 5) return { value: Math.round(typical.value * 2) / 2, auto: true, typical, hits: null };
  let v = CS_STEPS[0];
  while (v < CS_STEPS[1] && last.filter((x) => x >= v).length >= 3) v += 0.5;
  return { value: v, auto: true, typical, hits: last.filter((x) => x >= v).length };
}

// Hvor mange CS du skal have ved et tidspunkt for at ende på målet. CS kommer ikke jævnt (camps er nede, farmen falder
// sent), så formen er medianen af dine egne bedste ranked-kampe i rollen (bedste tredjedel, mindst 5): andel af
// slut-tempoet pr. minut. Uden kampe nok: en lige linje.
const CS_CURVE_MIN = 5;
let csCurveCache = null;
function csCurve(position) {
  const key = `${position}|${history.games.length}|${history.games[0]?.date}|${Boolean(history.games[0]?.review)}`;
  if (csCurveCache?.key === key) return csCurveCache.curve;
  const games = rankedCsGames().filter((g) => g.position === position && csPace(g) > 0).sort((a, b) => csPace(b) - csPace(a));
  const best = games.slice(0, Math.max(CS_CURVE_MIN, Math.ceil(games.length / 3)));
  let curve = null;
  if (best.length >= CS_CURVE_MIN) {
    curve = [];
    for (let m = 1; m <= 60; m++) {
      const v = nums(best.map((g) => (typeof g.review.csm[m] === 'number' && m * 60 <= g.review.dur ? g.review.csm[m] / csPace(g) : null)));
      if (v.length < CS_CURVE_MIN) break;
      curve[m] = Math.max(curve[m - 1] || 0, median(v)); // "minutter værd" ved slut-tempoet
    }
  }
  csCurveCache = { key, curve };
  return curve;
}
function csDue(position, pace, sec) {
  const c = csCurve(position); const m = sec / 60;
  if (!c || c.length < 6) return pace * m;
  const end = c.length - 1;
  // Efter kurvens slut fortsætter målet med samme forspring, der glider tilbage til linjen over 10 min.
  if (m >= end) return pace * Math.max(c[end], m + (c[end] - end) * Math.max(0, 1 - (m - end) / 10));
  const i = Math.floor(m); const a = c[i] || 0; const b = c[i + 1];
  return pace * (a + (b - a) * (m - i));
}

// Hvor dine CS bliver af: hvert minut holdt op mod 8 CS, og hvad der skete i minuttet. Uden de første minutter,
// hvor der næsten ikke er noget at tage.
const CS_FULL = 8;
const CS_LEAKS = { dead: 'Dead or just respawned', shop: 'Recall and shopping', objective: 'Dragon, Baron and grubs', fight: 'Ganks, roams and duels', other: 'No clear reason' };
function csMinutes(g) {
  const r = g.review; const out = [];
  for (let m = g.position === 'JUNGLE' ? 3 : 2; m < r.csm.length - 1; m++) {
    const a = r.csm[m]; const b = r.csm[m + 1];
    if (typeof a !== 'number' || typeof b !== 'number') continue;
    const s = m * 60; const e = s + 60;
    const near = (list, pad) => (list || []).some((x) => x.t >= s - pad && x.t <= e + pad);
    const why = (r.deaths || []).some((d) => d.t < e && d.t + (d.dead || 0) > s) ? 'dead'
      : near(g.shops, 20) ? 'shop'
        : near((r.objectives || []).filter((o) => (o.mine || o.near) && !['TOWER', 'INHIBITOR'].includes(o.k)), 20) ? 'objective'
          : near([...(r.ganks || []), ...(r.roams || []), ...(g.duels || [])], 10) ? 'fight' : 'other';
    out.push({ m, cs: b - a, why });
  }
  return out;
}
function csLeaks(games) {
  const lost = {}; let alive = 0; let aliveN = 0;
  for (const g of games) {
    for (const x of csMinutes(g)) {
      lost[x.why] = (lost[x.why] || 0) + Math.max(0, CS_FULL - x.cs);
      if (x.why !== 'dead') { alive += x.cs; aliveN++; }
    }
  }
  const total = Object.values(lost).reduce((a, b) => a + b, 0);
  return { full: CS_FULL, alivePace: aliveN ? alive / aliveN : null,
    list: Object.entries(CS_LEAKS).map(([k, label]) => ({ key: k, label, cs: (lost[k] || 0) / games.length, share: total ? (lost[k] || 0) / total : 0 })).sort((a, b) => b.cs - a.cs) };
}
// De længste stræk i én kamp med højst 2 CS i minuttet (mindst 2 min i træk).
function csGaps(g) {
  const out = []; let cur = null;
  for (const x of [...csMinutes(g), null]) {
    if (x && x.cs <= 2) { if (cur) { cur.to = x.m + 1; cur.cs += x.cs; cur.why.push(x.why); } else cur = { from: x.m, to: x.m + 1, cs: x.cs, why: [x.why] }; continue; }
    if (cur && cur.to - cur.from >= 2) out.push(cur);
    cur = null;
  }
  return out.sort((a, b) => (b.to - b.from) - (a.to - a.from)).slice(0, 3)
    .map((x) => ({ from: x.from, to: x.to, cs: x.cs, why: [...new Set(x.why)].map((k) => CS_LEAKS[k].toLowerCase()).join(', ') }));
}

const nums = (xs) => xs.filter((x) => typeof x === 'number' && Number.isFinite(x));
const medOf = (xs, min = 1) => { const v = nums(xs); return v.length >= min ? median(v) : null; };
// En ren første clear: level 4 uden kamp før, og mindst 24 CS (seks camps) ved 4:00, når gennemgangen findes.
const cleanClear = (g) => (g.clear?.clean && !(typeof g.review?.csm?.[4] === 'number' && g.review.csm[4] < 24) ? g.clear.t : null);

function csFocus(pos, games, phases, leaks) {
  const out = []; const jungle = pos === 'JUNGLE';
  const avgMin = medOf(games.map((g) => g.review.dur / 60));
  const mid = phases[3]?.pace; const late = phases[4];
  if (mid != null && late?.pace != null && late.pace < mid * 0.75 && avgMin > 25) {
    out.push({ cost: (mid - late.pace) * (avgMin - 25) / avgMin, title: 'Keep farming after 25 min',
      why: `You go from ${fix(mid)} CS/min (15-25 min) to ${fix(late.pace)} after 25 min.`,
      todo: jungle ? 'Next game: after every fight or recall, clear the camps on your way before you group.' : 'Next game: after every fight or recall, catch the nearest safe side wave before you group.' });
  }
  const dead = leaks.list.find((x) => x.key === 'dead');
  if (dead.share >= 0.35 && leaks.alivePace != null) {
    out.push({ cost: dead.cs / avgMin, title: 'Stay alive - that is your biggest CS loss',
      why: `Minutes with a death cost you about ${Math.round(dead.cs)} CS per game. In all other minutes you farm ${fix(leaks.alivePace)} CS/min.`,
      todo: jungle ? 'Next game: if you cannot see their jungler and the gank is not safe, take the next camp instead.' : 'Next game: when their jungler is missing, stay on your half of the lane and take the CS that comes to you.' });
  }
  const cs4 = jungle ? medOf(games.map((g) => g.review.csm[4]), CS_MIN_GAMES) : null;
  if (cs4 != null && cs4 < 24) {
    out.push({ cost: 0.3, title: 'Finish the first clear', why: `You have ${decs(cs4)} CS at 4:00. A full clear is 24.`, todo: 'Next game: take all six camps before you gank.' });
  }
  return out.sort((a, b) => b.cost - a.cost).slice(0, 2).map(({ cost, ...x }) => x);
}

function csView() {
  const all = rankedCsGames();
  const roles = Object.keys(REF.cs).map((pos) => {
    const every = all.filter((g) => g.position === pos); const games = every.slice(0, CS_GAMES);
    if (games.length < CS_MIN_GAMES) return null;
    const phases = CS_PHASES.map(([a, b]) => {
      const v = nums(games.map((g) => phasePace(g, a, b)));
      return { label: b == null ? `${a}+ min` : `${a}-${b} min`, pace: v.length >= CS_MIN_GAMES ? median(v) : null, games: v.length };
    });
    const vs = (m) => medOf(games.map((g) => { const x = g.review.at?.[m]; return x && typeof x.cs === 'number' && typeof x.oppCs === 'number' ? x.cs - x.oppCs : null; }), CS_MIN_GAMES);
    const leaks = csLeaks(games);
    const won = games.filter((g) => g.result === 'Sejr').map(csPace); const lost = games.filter((g) => g.result === 'Nederlag').map(csPace);
    return {
      pos, games: games.length, pace: median(games.map(csPace)), target: csTarget(pos), goal: csGoal(pos), leaks,
      gaps: { champion: champView(games[0].championId), pace: csPace(games[0]), list: csGaps(games[0]) },
      last: games.length >= 10 ? median(games.slice(0, 5).map(csPace)) : null, before: games.length >= 10 ? median(games.slice(5).map(csPace)) : null,
      won: medOf(won, 3), lost: medOf(lost, 3), vs10: vs(10), vs15: vs(15), phases, focus: csFocus(pos, games, phases, leaks),
    };
  }).filter(Boolean).sort((a, b) => b.games - a.games);
  // Første clear pr. champion (alle Summoner's Rift-kampe, nyeste først).
  const by = new Map();
  for (const g of srGames().filter((x) => x.position === 'JUNGLE')) {
    if (!by.has(g.championId)) by.set(g.championId, { champion: champView(g.championId), games: 0, times: [], cs3: [] });
    const c = by.get(g.championId); c.games++;
    const t = cleanClear(g); if (t) c.times.push(t);
    if (typeof g.review?.csm?.[3] === 'number') c.cs3.push(g.review.csm[3]);
  }
  const clears = [...by.values()].filter((c) => c.games >= 3 || c.times.length).sort((a, b) => b.games - a.games).slice(0, 6)
    .map((c) => ({ champion: c.champion, games: c.games, measured: c.times.length, best: c.times.length ? Math.min(...c.times) : null, median: medOf(c.times), last: c.times[0] ?? null, cs3: medOf(c.cs3) }));
  const goals = Object.fromEntries(Object.keys(REF.cs).map((p) => [p, csGoal(p)]));
  const recent = all.filter((g) => REF.cs[g.position]).slice(0, 12).map((g) => {
    const t = goals[g.position]; const x = g.review.at?.[10];
    return { date: g.date, champion: champView(g.championId), pos: g.position, result: g.result, pace: csPace(g), ok: csPace(g) >= t.value, cs: g.review.stats.cs,
      cs10: x?.cs ?? null, vs10: x && typeof x.cs === 'number' && typeof x.oppCs === 'number' ? x.cs - x.oppCs : null,
      late: phasePace(g, 25, null), dead: deadShare(g), clear: g.clear?.t || null, clearClean: Boolean(cleanClear(g)) };
  });
  return { roles, clears, recent, clearGoal: CLEAR_GOAL, setting: Number(app.cfg.csGoal) || 0 };
}

// Under kampen: hvor mange CS målet svarer til lige nu, og din første clear mod din bedste. Kun tal, ingen stemme.
const CS_BEHIND = 8; // to camps - mindre er støj
function csLive(L) {
  const practice = L.gameMode === 'PRACTICETOOL';
  const pos = LIVE_POSITION[L.me.position] || (practice ? (L.me.hasSmite ? 'JUNGLE' : 'MID') : null);
  const goal = csGoal(pos);
  // Live-tallet er rundet ned til hele tiere: "bagud" siges kun, når det passer selv med de skjulte 9.
  const due = goal ? Math.round(csDue(pos, goal.value, L.gameTime)) : 0;
  const behind = due - (L.me.cs + 9);
  // Tempoet er målt da tallet sidst steg. Er der gået længe siden, kan det højst være (CS + 9) pr. levende minut.
  const farm = app.game?.farm;
  const alive = farm?.alivePace == null ? null : Math.min(farm.alivePace, (L.me.cs + 9) / ((L.gameTime - farm.deadSec) / 60));
  const map = app.game?.clear; const id = Number(L.me.champ?.key);
  const times = nums(srGames().filter((g) => g.championId === id).map(cleanClear));
  return {
    goal: goal && (L.gameMode === 'CLASSIC' || practice) && L.gameTime >= 300 ? { cs: due, pace: goal.value, state: behind >= CS_BEHIND ? 'behind' : L.me.cs >= due ? 'ahead' : 'even', behind: Math.max(0, behind), alivePace: alive } : null,
    clear: map?.t && L.gameTime < 300 ? { t: map.t, clean: map.clean, best: times.length ? Math.min(...times) : null } : null,
  };
}

// Champion-erfaring (iTero, 1M+ solo queue-kampe omkring Gold, patch 13.7): win rate krydser 50 % ved ca.
// 12.000 mastery-point = ca. 20 kampe på championen.
const MASTERY_CROSS = 12000;
const MASTERY_URL = 'https://itero.gg/articles/mastery-a-statistical-summary';
async function fetchPickMastery(championId) {
  if (!app.cfg.climbCheck || !app.client) return;
  app.pickMastery = { championId, points: null };
  try {
    const list = await lcu(app.client, 'GET', '/lol-champion-mastery/v1/local-player/champion-mastery');
    const m = (Array.isArray(list) ? list : []).find((x) => x.championId === championId);
    if (app.pickMastery?.championId === championId) app.pickMastery.points = typeof m?.championPoints === 'number' ? m.championPoints : 0;
    broadcast();
  } catch {}
}

// Din median for et hul og dine sejre på hver side af den. Kræver 10 kampe med tallet og 3 på hver side
// for at sige noget om sejre.
function metricSplit(m, games, exclude = null) {
  const xs = games.filter((g) => g !== exclude && knownResult(g)).map((g) => ({ g, v: m.get(g) })).filter((x) => typeof x.v === 'number' && Number.isFinite(x.v));
  if (xs.length < PATTERN_MIN_GAMES) return null;
  const med = m.bool ? 0 : median(xs.map((x) => x.v));
  const worse = (v) => (m.bool ? v === 1 : m.low ? v > med : v < med);
  const bad = xs.filter((x) => worse(x.v)).map((x) => x.g);
  const good = xs.filter((x) => !worse(x.v)).map((x) => x.g);
  const out = { m, med, n: xs.length, worse, bad: bad.length, badWins: winsOf(bad), good: good.length, goodWins: winsOf(good), cost: null, values: xs };
  if (bad.length >= 3 && good.length >= 3) out.cost = out.goodWins / out.good - out.badWins / out.bad;
  return out;
}
const splitText = (s) => (s.m.bool
  ? `${s.m.label}: ${s.badWins} of ${s.bad} won - ahead at 10 min without it: ${s.goodWins} of ${s.good}`
  : `${s.m.label} (your median ${s.m.fmt(s.med)}): ${s.m.low ? 'more' : 'fewer'} than the median ${s.badWins} of ${s.bad} won - otherwise ${s.goodWins} of ${s.good}`);

// Gruppen tallene sammenlignes med: dine kampe i samme rolle (vision og CS afhænger af rollen), eller alle
// dine kampe, hvis rollen har under 10.
function climbGroup(position) {
  const all = srGames().filter(knownResult);
  const same = position ? all.filter((g) => g.position === position) : [];
  return same.length >= PATTERN_MIN_GAMES ? { games: same, scope: `your ${position} games` } : { games: all, scope: 'all your games' };
}

// Op til 3 huller i én kamp: tal hvor kampen var værre end din median, sorteret efter hvad de koster dig.
function gameLeaks(g) {
  if (!g || !(g.review?.v >= REVIEW_MIN)) return null;
  const { games, scope } = climbGroup(g.position);
  const leaks = [];
  for (const m of CLIMB_METRICS) {
    const v = m.get(g);
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const s = metricSplit(m, games, g);
    if (!s || !s.worse(v)) continue;
    let text;
    if (m.key === 'thrown') {
      text = `Ahead in lane at 10 min (+${gnum(g.review.at[10].gold)} g), but your team was ${gnum(-teamGoldAt(g, 20))} g behind at 20 min.`;
    } else {
      const extra = m.key === 'objDead' ? ` (${objList(g.review.objectives.filter((o) => !o.mine && o.dead))})` : '';
      text = `${m.label}: ${m.fmt(v)}${extra} - your median is ${m.fmt(s.med)}.`;
    }
    const wins = m.bool ? `Same pattern in ${scope}: ${s.badWins} of ${s.bad} won - ahead at 10 min without it: ${s.goodWins} of ${s.good}.`
      : `In ${scope}: ${s.m.low ? 'more' : 'fewer'} than the median ${s.badWins} of ${s.bad} won - otherwise ${s.goodWins} of ${s.good}.`;
    leaks.push({ key: m.key, text, wins, cost: s.cost, tip: CLIMB_TIPS[m.key] || null });
  }
  leaks.sort((a, b) => (b.cost ?? -2) - (a.cost ?? -2));
  return { scope, leaks: leaks.slice(0, 3).map(({ cost, ...x }) => x), refs: gameRefs(g), refUrl: REF_URL };
}

// Kampe "i træk": næste kamp startede senest 45 min efter at den forrige sluttede (kø + champion select).
const SESSION_GAP_MS = 45 * 60 * 1000;
const recentSorted = () => [...history.recent].sort((a, b) => a.start - b.start);
const endOf = (x) => x.start + (x.dur || 0) * 1000;
// Sejre efter 0, 1, 2 og 3+ tab i træk, kamp nr. i sessionen og tidspunkt på dagen (klientens kamphistorik).
function streakStats(list = recentSorted()) {
  if (list.length < PATTERN_MIN_GAMES) return null;
  const after = [0, 1, 2, 3].map((k) => ({ k, games: 0, wins: 0 }));
  const nth = { early: { games: 0, wins: 0 }, late: { games: 0, wins: 0 } };
  let streak = 0; let inSession = 0;
  list.forEach((x, i) => {
    const prev = list[i - 1];
    const chained = prev && x.start - endOf(prev) <= SESSION_GAP_MS;
    if (!chained) { streak = 0; inSession = 0; }
    inSession++;
    const row = after[Math.min(3, streak)];
    row.games++; if (x.win) row.wins++;
    const n = inSession <= 2 ? nth.early : nth.late;
    n.games++; if (x.win) n.wins++;
    streak = x.win ? 0 : streak + 1;
  });
  const hours = list.map((x) => new Date(x.start).getHours());
  const medHour = Math.round(median(hours));
  const before = list.filter((x, i) => hours[i] < medHour);
  const from = list.filter((x, i) => hours[i] >= medHour);
  const last = list[list.length - 1];
  // Tab i træk lige nu (kun hvis du stadig er i samme session).
  let current = 0;
  if (Date.now() - endOf(last) <= SESSION_GAP_MS) {
    for (let i = list.length - 1; i >= 0 && !list[i].win; i--) {
      current++;
      if (i > 0 && list[i].start - endOf(list[i - 1]) > SESSION_GAP_MS) break;
    }
  }
  return {
    games: list.length, wins: list.filter((x) => x.win).length, after, nth, current,
    hour: before.length && from.length ? { medHour, before: { games: before.length, wins: before.filter((x) => x.win).length }, from: { games: from.length, wins: from.filter((x) => x.win).length } } : null,
  };
}
// Tilt-vagten: hvor mange tab i træk før din egen win rate falder (din data: mindst 5 kampe efter k tab i træk
// og lavere win rate end ellers). Har du for få kampe, bruges kildens tal (TILT_FALLBACK).
const TILT_FALLBACK = 2;
const TILT_SOURCE = 'In iTero\'s analysis of 100,000 games, win rate was 48.8% after 2 losses in a row, and Gold players who queued again right away had the lowest win rate.';
const TILT_URL = 'https://www.itero.gg/articles/lol-tilt';
function tiltThreshold(s) {
  if (!s) return { k: TILT_FALLBACK, own: false };
  const base = s.wins / s.games;
  for (const k of [2, 3]) {
    const row = s.after[k];
    if (row.games >= 5 && row.wins / row.games < base) return { k, own: true, row };
  }
  return { k: TILT_FALLBACK, own: false };
}
function tiltGuard(s = streakStats()) {
  if (!s || !s.current) return null;
  const t = tiltThreshold(s);
  if (s.current < t.k) return null;
  const row = s.after[Math.min(3, s.current)];
  const own = row.games >= 5 ? ` In your own games you won ${row.wins} of ${row.games} right after ${Math.min(3, s.current)}${s.current >= 3 ? '+' : ''} losses in a row (all your games: ${s.wins} of ${s.games}).` : '';
  const src = t.own ? '' : ` ${TILT_SOURCE}`;
  return { text: `${s.current} losses in a row.${own}${src} A short break before your next queue is a good idea - it is entirely your call.`, url: t.own ? null : TILT_URL };
}

// Henter klientens kamphistorik (kun GET, kun når klienten er ledig) til tilt- og tidspunkt-tallene.
const RECENT_REFRESH_MS = 10 * 60 * 1000;
async function refreshRecentGames(force = false) {
  if (!app.client || !(app.cfg.climbCheck || app.cfg.championPool) || app.recentBusy || (!force && Date.now() - (app.recentAt || 0) < RECENT_REFRESH_MS)) return;
  app.recentBusy = true;
  app.recentAt = Date.now();
  try {
    const j = await lcu(app.client, 'GET', '/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=50');
    const byId = new Map(history.recent.map((x) => [x.id, x]));
    let added = 0;
    for (const x of j?.games?.games || []) {
      const win = x.participants?.[0]?.stats?.win;
      if (typeof win !== 'boolean' || typeof x.gameCreation !== 'number' || x.mapId !== 11 || !['CLASSIC', 'SWIFTPLAY'].includes(x.gameMode)) continue;
      if (x.endOfGameResult && x.endOfGameResult !== 'GameComplete') continue;
      if (!byId.has(x.gameId)) added++;
      byId.set(x.gameId, { id: x.gameId, start: x.gameCreation, dur: x.gameDuration || 0, win, queue: x.queueId ?? null, champ: x.participants[0].championId ?? null,
        gv: typeof x.gameVersion === 'string' ? x.gameVersion : null });
    }
    // Mastery pr. champion (champion-puljen) - samme GET som champion select bruger.
    if (app.cfg.championPool) {
      const list = await lcu(app.client, 'GET', '/lol-champion-mastery/v1/local-player/champion-mastery').catch(() => null);
      if (Array.isArray(list)) {
        app.mastery = new Map(list.filter((m) => m && typeof m.championId === 'number').map((m) => [m.championId,
          { points: typeof m.championPoints === 'number' ? m.championPoints : null, level: typeof m.championLevel === 'number' ? m.championLevel : null }]));
      }
    }
    if (added || history.recent.some((x) => x.gv === undefined)) {
      history.recent = [...byId.values()].sort((a, b) => b.start - a.start).slice(0, 200);
      saveHistory();
    }
    // Din rank i solo/duo (til referencetallene). Formen er ikke set i en rigtig klient endnu - læses forsigtigt.
    const ranked = await lcu(app.client, 'GET', '/lol-ranked/v1/current-ranked-stats').catch(() => null);
    const solo = ranked?.queueMap?.RANKED_SOLO_5x5 || (Array.isArray(ranked?.queues) ? ranked.queues.find((q) => q?.queueType === 'RANKED_SOLO_5x5') : null);
    const tier = typeof solo?.tier === 'string' ? solo.tier.toUpperCase() : '';
    app.rank = tier && tier !== 'NONE' ? { tier, division: solo.division || null } : null;
    broadcast();
  } catch {} finally { app.recentBusy = false; }
}

// Dødsfald pr. 10 min i hver fase (tid i fasen tæller med, så korte kampe ikke trækker ned).
function deathPhases(games) {
  const rv = games.filter((g) => reviewDeaths(g) && durOf(g));
  if (rv.length < PATTERN_MIN_GAMES) return null;
  const rows = PHASES.map(([from, to, label]) => ({ label, deaths: 0, time: 0, from, to }));
  for (const g of rv) {
    const dur = durOf(g);
    for (const r of rows) r.time += Math.max(0, Math.min(dur, r.to * 60) - r.from * 60);
    for (const d of reviewDeaths(g)) rows.find((r) => d.t >= r.from * 60 && d.t < r.to * 60).deaths++;
  }
  return { games: rv.length, rows: rows.filter((r) => r.time > 0).map((r) => ({ label: r.label, deaths: r.deaths, per10: r.deaths / (r.time / 600) })) };
}

// Føringen i lanen omsat (eller ej): foran ved 10 min -> sejre, og hvor ofte holdet alligevel var bagud ved 20.
function leadLine(games) {
  const at = games.filter((g) => g.review?.v >= REVIEW_MIN && typeof g.review.at?.[10]?.gold === 'number' && g.review.at[10].gold !== 0);
  if (at.length < PATTERN_MIN_GAMES) return null;
  const ahead = at.filter((g) => g.review.at[10].gold > 0);
  const lost = ahead.filter((g) => typeof teamGoldAt(g, 20) === 'number' && teamGoldAt(g, 20) < 0);
  const behind20 = games.filter((g) => typeof teamGoldAt(g, 20) === 'number' && teamGoldAt(g, 20) < 0);
  return `Ahead in lane at 10 min in ${ahead.length} of ${at.length} games - won ${winsOf(ahead)} of those ${ahead.length}.` +
    (lost.length ? ` In ${lost.length} of them your team was behind at 20 min (${winsOf(lost)} won).` : '') +
    (behind20.length ? ` Team behind at 20 min in total: ${winsOf(behind20)} of ${behind20.length} won.` : '');
}

// Champion-pulje i dine seneste 20 kampe.
function poolView(games) {
  const last = games.slice(0, 20);
  if (last.length < PATTERN_MIN_GAMES) return null;
  const by = new Map();
  for (const g of last) {
    const k = `${g.championId}|${g.position}`;
    const x = by.get(k) || { key: k, champion: champView(g.championId), position: g.position, games: 0, wins: 0 };
    x.games++; if (g.result === 'Sejr') x.wins++;
    by.set(k, x);
  }
  const list = [...by.values()].sort((a, b) => b.games - a.games);
  const top2 = new Set(list.slice(0, 2).map((x) => x.key));
  const inTop = last.filter((g) => top2.has(`${g.championId}|${g.position}`));
  const rest = last.filter((g) => !inTop.includes(g));
  return {
    games: last.length,
    champions: new Set(last.map((g) => g.championId)).size,
    roles: new Set(last.map((g) => g.position)).size,
    list: list.slice(0, 6).map(({ key, ...x }) => x),
    topVsRest: rest.length >= 3 ? `Your 2 most played: ${winsOf(inTop)} of ${inTop.length} won - all others: ${winsOf(rest)} of ${rest.length}` : null,
  };
}

// Udvikling: din median i de sidste 10 kampe mod de 10 før (kræver 15 kampe med tallet).
function trendRows(games) {
  const rows = [];
  for (const m of CLIMB_METRICS) {
    if (m.bool) continue;
    const vs = games.map((g) => m.get(g)).filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (vs.length < 15) continue;
    const last = median(vs.slice(0, 10)); const before = median(vs.slice(10, 20));
    rows.push({ label: m.label, last: m.fmt(last), before: m.fmt(before), better: last === before ? null : m.low ? last < before : last > before, n: Math.min(20, vs.length) });
  }
  return rows;
}

// Hovedrollen: den rolle du har spillet mest i dine seneste 20 kampe.
function mainRole() {
  const n = new Map();
  for (const g of srGames().slice(0, 20)) if (g.position) n.set(g.position, (n.get(g.position) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

function climbView() {
  if (!app.cfg.climbCheck) return null;
  const role = mainRole();
  const { games, scope } = climbGroup(role);
  const splits = CLIMB_METRICS.map((m) => metricSplit(m, games)).filter((s) => s && s.cost != null && s.cost > 0).sort((a, b) => b.cost - a.cost);
  const allDeaths = games.flatMap((g) => reviewDeaths(g) || []);
  const st = streakStats();
  const latest = srGames().find((g) => g.review?.v >= REVIEW_MIN);
  const last = latest ? gameLeaks(latest) : null;
  const tilt = tiltThreshold(st);
  return {
    scope,
    games: games.length,
    minGames: PATTERN_MIN_GAMES,
    last: last && latest ? { date: latest.date, champion: latest.champion, result: latest.result, ...last } : null,
    reviewShown: Boolean(app.cfg.matchReview),
    costs: splits.slice(0, 3).map((s) => ({ text: splitText(s), tip: CLIMB_TIPS[s.m.key] || null })),
    lead: leadLine(games),
    phases: deathPhases(games),
    multi: allDeaths.length >= 20 ? `${allDeaths.filter((d) => d.n >= 2).length} of ${allDeaths.length} deaths were vs 2 or more enemies` : null,
    trends: trendRows(games),
    pool: poolView(srGames()),
    tilt: st ? { games: st.games, wins: st.wins, after: st.after, nth: st.nth, hour: st.hour, k: tilt.k, own: tilt.own, gapMin: SESSION_GAP_MS / 60000 } : null,
    guard: tiltGuard(st),
    sources: RESEARCH_URL,
  };
}

// Én linje i champion select: dit største hul i den rolle du skal spille (det der koster flest sejre, helst et
// du stadig har i dine sidste 5 kampe) + tilt-vagten.
function climbFocus(position) {
  if (!app.cfg.climbCheck) return null;
  const { games, scope } = climbGroup(position);
  const splits = CLIMB_METRICS.map((m) => metricSplit(m, games)).filter((s) => s && s.cost != null && s.cost > 0).sort((a, b) => b.cost - a.cost);
  const recentWorse = (s) => {
    const vs = s.values.slice(0, 5).map((x) => x.v);
    return vs.length >= 3 && s.worse(s.m.bool ? (vs.filter((v) => v === 1).length > vs.length / 2 ? 1 : 0) : median(vs));
  };
  const s = splits.find(recentWorse) || splits[0];
  const focus = s ? { text: `${splitText(s)} (${scope})`, label: s.m.label, tip: CLIMB_TIPS[s.m.key] || null, recent: recentWorse(s) } : null;
  const guard = tiltGuard();
  return focus || guard ? { focus, guard } : null;
}

// ---------- Coach: de 3-5 vigtigste ændringer i din spillestil ----------
// Konkrete råd som en coach ville sige dem ("Vær ved dragen"), hvert med: et tal fra dine egne kampe (med antal),
// en kilde til selve rådet (docs/research-coach.md) og én ting du kan gøre i næste kamp. Rådene sorteres efter
// hvor meget de hænger sammen med dine nederlag: forskellen i sejre mellem kampe på hver side af din egen median
// (som klatre-tjekket). Sammenhænge, ikke bevis for årsag. Ingen faste tærskler; "tæt på" er en kortafstand
// (COACH_NEAR). Kun før og efter kampen - under kampen viser programmet stadig kun fakta og valg.

const COACH_URL = 'https://github.com/tvg-invest/lol-rune-helper/blob/worktree-build-helper/docs/research-coach.md';
const COACH_MIN_GAMES = PATTERN_MIN_GAMES;
// Voidgrubs dør som flere events lige efter hinanden: samme slags monster inden for 60 sek. = ét objective.
const COACH_MERGE_SEC = 60;
const coachReady = (g) => g.review?.v >= 4 && knownResult(g);
function epicTakes(r, kinds) {
  const out = [];
  const list = (r?.objectives || []).filter((o) => kinds.includes(o.k) && typeof o.near === 'boolean').sort((a, b) => a.t - b.t);
  for (const o of list) {
    const last = out[out.length - 1];
    if (last && last.k === o.k && o.t - last.t <= COACH_MERGE_SEC) { last.near = last.near || o.near; last.dead = last.dead && o.dead; continue; }
    out.push({ ...o });
  }
  return out;
}
const TOPSIDE = ['HORDE', 'RIFTHERALD', 'BARON_NASHOR'];
// Jungle-tjekkene (v6). Gratis monstre til fjenden (voidgrubs tæller som én pr. pit-besøg).
function freeEpics(r) {
  if (!(r?.v >= 6) || !Array.isArray(r.objectives)) return null;
  const out = [];
  for (const o of r.objectives.filter((x) => x.free === true).sort((a, b) => a.t - b.t)) {
    const last = out[out.length - 1];
    if (last && last.k === o.k && o.t - last.t <= COACH_MERGE_SEC) continue;
    out.push(o);
  }
  return out;
}
// Ganks i lanes der var bagud (JG_BEHIND_GOLD) - null når guldet ikke kendes.
function behindGanks(r) {
  if (!(r?.v >= 6) || !Array.isArray(r.ganks)) return null;
  return r.ganks.filter((x) => typeof x.lg === 'number' && x.lg <= JG_BEHIND_GOLD);
}
const duelAt = (r, m) => (r?.v >= 6 && r.duel && r.duel[m]) || null;
// Dødsfald hvor fjenden tog et stort monster, mens du stadig var død (dødstid efter League Wikis formel).
const objDeaths = (r) => (r.deaths || []).filter((d) => typeof d.dead === 'number'
  && epicTakes(r, EPIC_MONSTERS).some((o) => !o.mine && o.t >= d.t && o.t <= d.t + d.dead));
const ALL_ROLES = POSITIONS;

// Kilder til rådene (hentet og læst 9/11-2026 - se docs/research-coach.md).
const SRC = {
  midGuide: { name: 'dodge.gg mid lane guide 2026: "Before Dragon, Baron, or Grubs, shove the mid wave" and "Always push the wave before leaving lane"', url: 'https://www.dodge.gg/en-US/lol/news/mid-lane-guide-2026' },
  midRoam: { name: 'Dignitas, mid-roaming-guide: "It is best to roam when you have lane priority over your opponent"', url: 'https://dignitas.gg/articles/leave-lane-win-game-a-mid-laners-guide-to-roaming-league-of-legends' },
  jgGuide: { name: 'dodge.gg jungle guide 2026: "Your laner has CC to chain with yours - a gank without follow-up CC usually fails"', url: 'https://www.dodge.gg/en-US/lol/news/jungle-guide-2026' },
  timing: { name: 'Dignitas, objective timing: "All these details should be accounted for within about a minute before the objective spawns"', url: 'https://dignitas.gg/articles/blogs/League-of-Legends/14839/a-guide-on-timing-and-tracking-objectives-in-league-of-legends' },
  setup: { name: 'metabot.gg objective guide: "Set up 60-90 seconds early" and be "shoved in before Rift Herald or a Dragon spawns"', url: 'https://metabot.gg/en/league/guides/objectives-dragon-baron-herald-grubs' },
  recall: { name: 'Dignitas, recall guide: recalling 30 sec before Dragon spawns leaves your team a player short', url: 'https://dignitas.gg/articles/summoner-phone-home-a-guide-to-recalls' },
  macro: { name: 'Dignitas, mid/late game guide: "prioritize being with your team" and "Taking the risk of overstaying is how most people give up their leads"', url: 'https://dignitas.gg/articles/macro-game-level-up-a-mid-to-late-game-league-of-legends-guide' },
  split: { name: 'Dignitas, split pushing 101: "If you aren\'t warding or watching your minimap and are just mindlessly pushing, you\'re literally asking to lose the game"', url: 'https://dignitas.gg/articles/blogs/League-of-Legends/14349/split-pushing-101-an-in-depth-league-of-legends-guide' },
  topTp: { name: 'Dignitas, Teleport in top: Teleport for bot ganks and for Dragon or Herald fights', url: 'https://dignitas.gg/articles/blogs/League-of-Legends/9558/the-uses-of-top-lane-teleport' },
  sins: { name: 'Dignitas "Sins of Silver": "Kills alone don\'t close games"; turret plates are permanent and give 120 g (patch 26.1)', url: 'https://dignitas.gg/articles/sins-of-silver-mistakes-low-elo-players-insist-on-making' },
  exyuClear: { name: 'Dignitas with DIG jungler eXyu (May 2024): a slow clear is "The number one thing I see from lower ELO Junglers"', url: 'https://dignitas.gg/articles/identifying-and-fixing-jungler-mistakes-with-dig-exyu' },
  exyuGank: { name: 'Dignitas with DIG jungler eXyu (May 2024): "Your primary job as a Jungler is Map Control, not Ganking" - a losing lane is "nine times out of ten" not worth a gank', url: 'https://dignitas.gg/articles/identifying-and-fixing-jungler-mistakes-with-dig-exyu' },
  jgMyths: { name: 'Dignitas, 5 jungle myths (Dec 2025): trade objectives across the map - laners "will rarely rotate without help"', url: 'https://dignitas.gg/articles/the-5-most-common-jungle-myths-and-why-they-re-wrong' },
  deaths: { name: 'amitilted.com (65,569 player-games, NA, Oct 2026): lost games have 2-3 more deaths than won games in all ranks and roles', url: 'https://amitilted.com/stats/deaths' },
};

// Holdets side af sagen: tog dit hold monsteret med og uden dig, og var I flere/færre end fjenden ved pitten.
function pitTeam(games, kinds, where) {
  const takes = games.flatMap((g) => epicTakes(g.review, kinds));
  const w = takes.filter((o) => o.near); const wo = takes.filter((o) => !o.near);
  if (w.length < 3 || wo.length < 3) return null;
  const fewer = wo.filter((o) => typeof o.al === 'number' && typeof o.en === 'number' && o.al < o.en).length;
  return `With you at ${where} your team took it in ${w.filter((o) => o.mine).length} of ${w.length} - without you in ${wo.filter((o) => o.mine).length} of ${wo.length}` +
    ` (and without you your team had fewer than the enemy at ${where} in ${fewer} of those ${wo.length}).`;
}
// Hvor dine ganks gik hen, og hvor ofte du selv døde lige efter.
function gankLanes(games) {
  const gs = games.flatMap((g) => g.review.ganks || []);
  if (!gs.length) return null;
  const n = (l) => gs.filter((x) => x.lane === l).length;
  return `Your kills/assists in lanes before 10 min: ${n('Top')} top, ${n('Mid')} mid, ${n('Bot')} bot - in ${gs.filter((x) => x.died).length} of those ${gs.length} you died yourself within ${GANK_FIGHT_SEC} sec.`;
}

// De målbare råd. kind 'share' = "X af Y" (højere er bedre), 'count' = antal pr. kamp (low: true = færre er bedre).
// do[rolle] = én konkret ting til næste kamp (fra kilden). roles = hvilke roller rådet gælder for.
const COACH_ADVICE = [
  { key: 'dragon', kind: 'share', title: 'Be at Dragon', unit: 'Dragons', roles: ALL_ROLES,
    get: (g) => { const xs = epicTakes(g.review, ['DRAGON']); return xs.length ? { hit: xs.filter((o) => o.near).length, of: xs.length } : null; },
    extra: (games) => pitTeam(games, ['DRAGON'], 'Dragon'),
    do: {
      MID: 'Shove the mid wave under their turret about a minute before Dragon spawns, then move to the river at Dragon - before their mid does.',
      JUNGLE: 'Path your clear so you are at Dragon when it spawns (first at 5:00, then every 5 min), and only start it once bot or mid has pushed.',
      TOP: 'Have Teleport up when Dragon spawns, and use it for the Dragon fight instead of pushing on in top.',
      ADC: 'Shove the bot wave about a minute before Dragon, recall in good time, and walk to the pit with your support.',
      SUPPORT: 'Ward the river at Dragon about a minute before it spawns, and bring your ADC there after a push.',
    },
    src: { MID: 'midGuide', JUNGLE: 'timing', TOP: 'topTp', ADC: 'recall', SUPPORT: 'setup' } },
  { key: 'topside', kind: 'share', title: 'Be at Void Grubs, Herald and Baron', unit: 'Void Grubs/Herald/Baron', roles: ALL_ROLES,
    get: (g) => { const xs = epicTakes(g.review, TOPSIDE); return xs.length ? { hit: xs.filter((o) => o.near).length, of: xs.length } : null; },
    extra: (games) => pitTeam(games, TOPSIDE, 'the pit'),
    do: {
      MID: 'Push mid before Void Grubs (8:00), Herald (15:00) and Baron (20:00), and move to the top side of the river so your team has more than them.',
      JUNGLE: 'Plan your path toward top side for Void Grubs at 8:00 and Herald at 15:00, once top or mid has pushed.',
      TOP: 'Push the top wave before Void Grubs and Herald so you can walk straight to the pit (it is on your side of the map).',
      ADC: 'After 20 min: follow your team to Baron - push the bot wave first, then go through the jungle via mid.',
      SUPPORT: 'Ward the top side of the river about a minute before Void Grubs, Herald and Baron, and go there with your team.',
    },
    src: { MID: 'midGuide', JUNGLE: 'jgGuide', TOP: 'setup', ADC: 'macro', SUPPORT: 'setup' } },
  { key: 'objDeath', kind: 'count', low: true, title: 'Do not die right before an objective', unit: 'deaths that gave the enemy an epic monster', roles: ALL_ROLES,
    get: (g) => (Array.isArray(g.review?.objectives) ? objDeaths(g.review).length : null),
    do: { ALL: 'When Dragon or Baron spawns within a minute: take no risks alone - recall in good time and come back with full HP, instead of farming deep on their half.' },
    src: { ALL: 'timing' } },
  { key: 'sideAlone', kind: 'count', low: true, title: 'Do not stay alone in a side lane late', unit: 'deaths alone in a side lane after 20 min', roles: ALL_ROLES,
    get: (g) => ((g.review?.dur || 0) >= COACH_LATE_SEC && (g.review.deaths || []).every((d) => d.t < COACH_LATE_SEC || !(d.zone === 'Top' || d.zone === 'Bot') || typeof d.alone === 'boolean')
      ? g.review.deaths.filter((d) => d.alone).length : null),
    do: { ALL: 'After 20 min: when Baron or Dragon is up, or you cannot see at least 3 enemies on the map, group with your team in mid instead of pushing a side lane alone.',
      TOP: 'After 20 min: only split when you can see the enemies on the map and have wards ahead of you - otherwise group before Baron or Dragon spawns.' },
    src: { ALL: 'macro', TOP: 'split' } },
  { key: 'outnumbered', kind: 'count', low: true, title: 'Avoid getting caught 1v2', unit: 'deaths vs 2+ enemies', roles: ALL_ROLES,
    get: (g) => (Array.isArray(g.review?.deaths) ? g.review.deaths.filter((d) => d.n >= 2).length : null),
    do: { ALL: 'When 2 or more enemies are missing from the map, back off toward your turret or team before you keep farming or walk into a bush.' },
    src: { ALL: 'deaths' } },
  { key: 'roam', kind: 'count', low: false, title: 'Roam more', unit: 'kills/assists in other lanes before 14 min', roles: ['MID', 'TOP', 'SUPPORT'],
    get: (g) => (Array.isArray(g.review?.roams) ? g.review.roams.length : null),
    do: {
      MID: 'Shove the wave under their turret (the cannon wave is a good time), then go bot or top - bot if Dragon spawns soon.',
      TOP: 'Use Teleport for a bot gank or Dragon fight when it is up and your wave is pushed.',
      SUPPORT: 'After a push in bot: go with your jungler or to mid when your ADC is safe or recalling.',
    },
    src: { MID: 'midGuide', TOP: 'topTp', SUPPORT: 'midRoam' } },
  { key: 'gank', kind: 'count', low: false, title: 'Gank lanes that can follow up', unit: 'successful ganks before 10 min', roles: ['JUNGLE'],
    extra: gankLanes,
    get: (g) => (Array.isArray(g.review?.ganks) && g.review.ganks.every((x) => typeof x.died === 'boolean') ? g.review.ganks.filter((x) => !x.died).length : null),
    do: { JUNGLE: 'Gank the lane where your laner has CC and the wave is pushing toward your turret - and move on to another lane if your laner is low or the enemy has a big wave.' },
    src: { JUNGLE: 'jgGuide' } },
  { key: 'jgDuel', kind: 'count', low: false, title: 'Win the duel vs their jungler', unit: 'CS ahead of their jungler at 10 min', roles: ['JUNGLE'],
    get: (g) => duelAt(g.review, 10)?.cs ?? null,
    do: { JUNGLE: 'Practice your first clear in Practice Tool without a leash until it finishes around 3:30, and leave no camps up as you pass them - take them before you gank.' },
    src: { JUNGLE: 'exyuClear' } },
  { key: 'behindGank', kind: 'count', low: true, title: 'Do not gank lanes that are behind', unit: 'ganks in lanes 1,000+ g behind', roles: ['JUNGLE'],
    get: (g) => behindGanks(g.review)?.length ?? null,
    do: { JUNGLE: 'Check the scoreboard before a gank: if the lane is 3+ kills behind, clear that side of the jungle instead and gank a lane that is even or ahead.' },
    src: { JUNGLE: 'exyuGank' } },
  { key: 'freeObj', kind: 'count', low: true, title: 'Trade when the enemy takes an objective', unit: 'epic monsters the enemy got for free before 20 min', roles: ['JUNGLE'],
    get: (g) => freeEpics(g.review)?.length ?? null,
    do: { JUNGLE: 'When their jungler shows at Dragon or the pit and your team cannot get there: take the opposite monster, a turret or their camps on the other side right away.' },
    src: { JUNGLE: 'jgMyths' } },
  { key: 'planGank', kind: 'share', title: 'Gank the lanes that win', unit: 'ganks in lanes that won their matchup', roles: ['JUNGLE'],
    get: (g) => { const p = g.jgPlan?.play; const gk = g.review?.ganks; return p?.length && Array.isArray(gk) && gk.length ? { hit: gk.filter((x) => p.includes(x.lane)).length, of: gk.length } : null; },
    do: { JUNGLE: 'Read the jungle plan in champion select, and put your first ganks in the lanes it says win their matchup.' },
    src: { JUNGLE: 'jgMyths' } },
  { key: 'convert', kind: 'count', low: false, title: 'Convert your lead', unit: 'turrets and epic monsters for your team 10-20 min (when you were ahead at 10)', roles: ALL_ROLES,
    get: (g) => {
      const r = g.review; const a = r?.at?.[10]?.gold;
      if (typeof a !== 'number' || a <= 0 || (r.dur || 0) < COACH_LATE_SEC || !Array.isArray(r.objectives)) return null;
      const towers = r.objectives.filter((o) => o.k === 'TOWER' && o.mine && o.t >= 600 && o.t < COACH_LATE_SEC).length;
      return towers + epicTakes(r, EPIC_MONSTERS).filter((o) => o.mine && o.t >= 600 && o.t < COACH_LATE_SEC).length;
    },
    do: { ALL: 'When you are ahead after laning, hit the turret in your lane (plates are permanent and give 120 g) and group for the next Dragon instead of chasing kills alone.' },
    src: { ALL: 'sins' } },
];
const adviceDo = (a, role) => a.do[role] || a.do.ALL || Object.values(a.do)[0];
const adviceSrc = (a, role) => SRC[a.src[role] || a.src.ALL || Object.values(a.src)[0]];
// Tal pr. kamp til median-splittet: andel for "X af Y", ellers antal.
const coachValue = (a, g) => { const v = a.get(g); return v == null ? null : a.kind === 'share' ? v.hit / v.of : v; };

// Gruppen et råd måles i: champion + rolle med mindst 10 færdige kampe, ellers hele rollen.
function coachGroup(position, championId) {
  const role = srGames().filter((g) => g.position === position && coachReady(g));
  const champ = championId ? role.filter((g) => g.championId === Number(championId)) : [];
  if (champ.length >= COACH_MIN_GAMES) return { games: champ, scope: `your ${champ[0].champion} ${position} games` };
  return { games: role, scope: `your ${position} games` };
}

// Ét råd målt i gruppen: median-split (sejre på hver side) + samlede tal i sejre og nederlag.
function coachSplit(a, games, exclude = null) {
  const xs = games.filter((g) => g !== exclude).map((g) => ({ g, raw: a.get(g), v: coachValue(a, g) })).filter((x) => typeof x.v === 'number' && Number.isFinite(x.v));
  if (xs.length < COACH_MIN_GAMES) return null;
  const med = median(xs.map((x) => x.v));
  const worse = (v) => (a.kind === 'share' || !a.low ? v < med : v > med);
  const bad = xs.filter((x) => worse(x.v)).map((x) => x.g);
  const good = xs.filter((x) => !worse(x.v)).map((x) => x.g);
  const won = xs.filter((x) => x.g.result === 'Sejr'); const lost = xs.filter((x) => x.g.result === 'Nederlag');
  const sum = (ys, f) => ys.reduce((s, x) => s + f(x), 0);
  const agg = a.kind === 'share'
    ? { lossHit: sum(lost, (x) => x.raw.hit), lossOf: sum(lost, (x) => x.raw.of), winHit: sum(won, (x) => x.raw.hit), winOf: sum(won, (x) => x.raw.of) }
    : { lossSum: sum(lost, (x) => x.raw), winSum: sum(won, (x) => x.raw) };
  // Peger dine sejre og nederlag samme vej som rådet? (andel/antal pr. kamp i nederlag er værst)
  const lossRate = a.kind === 'share' ? agg.lossHit / (agg.lossOf || 1) : agg.lossSum / (lost.length || 1);
  const winRate = a.kind === 'share' ? agg.winHit / (agg.winOf || 1) : agg.winSum / (won.length || 1);
  const agrees = lost.length >= 3 && won.length >= 3 && (a.kind === 'share' || !a.low ? lossRate < winRate : lossRate > winRate);
  const cost = bad.length >= 3 && good.length >= 3 ? winsOf(good) / good.length - winsOf(bad) / bad.length : null;
  return { a, med, n: xs.length, worse, bad: bad.length, badWins: winsOf(bad), good: good.length, goodWins: winsOf(good), wins: won.length, losses: lost.length, agg, agrees, cost, values: xs };
}
const cpct = (x) => `${Math.round(x * 100)}%`;
// "Du var ved 4 af 17 drager i dine nederlag mod 11 af 15 i sejrene" / "6 i 9 nederlag mod 1 i 8 sejre".
function coachEvidence(s) {
  const { a, agg } = s;
  if (a.kind === 'share') return `You were at ${agg.lossHit} of ${agg.lossOf} ${a.unit} in your losses vs ${agg.winHit} of ${agg.winOf} in your wins.`;
  const per = (n, k) => decs(n / k);
  return `${a.unit[0].toUpperCase()}${a.unit.slice(1)}: ${agg.lossSum} in ${s.losses} losses (${per(agg.lossSum, s.losses)} per game) vs ${agg.winSum} in ${s.wins} wins (${per(agg.winSum, s.wins)} per game).`;
}
function coachSplitText(s) {
  const { a } = s;
  const med = a.kind === 'share' ? cpct(s.med) : decs(s.med);
  const side = a.kind === 'share' || !a.low ? 'below' : 'above';
  return `Games ${side} your median (${med}): ${s.badWins} of ${s.bad} won - otherwise ${s.goodWins} of ${s.good}.`;
}
function adviceItem(s, role, scope) {
  const src = adviceSrc(s.a, role);
  return { key: s.a.key, title: s.a.title, evidence: coachEvidence(s), extra: s.a.extra ? s.a.extra(s.values.map((x) => x.g)) : null, split: coachSplitText(s), scope, games: s.n,
    next: adviceDo(s.a, role), source: src?.name || null, url: src?.url || null };
}

// Rådene for en rolle (og champion), sorteret efter hvor meget de hænger sammen med dine nederlag.
function coachFor(position, championId = null) {
  const { games, scope } = coachGroup(position, championId);
  if (games.length < COACH_MIN_GAMES) return { role: position, scope, games: games.length, need: COACH_MIN_GAMES - games.length, advice: [] };
  const advice = COACH_ADVICE.filter((a) => a.roles.includes(position)).map((a) => coachSplit(a, games))
    .filter((s) => s && s.agrees && s.cost != null && s.cost > 0).sort((x, y) => y.cost - x.cost);
  return { role: position, scope, games: games.length, need: 0,
    advice: advice.slice(0, 5).map((s) => ({ ...adviceItem(s, position, scope), media: adviceMedia(s.a, s.values.map((x) => x.g)) })) };
}

// Kampens tal for ét råd ("I denne kamp: 0 af 3 drager").
function coachGameText(a, g) {
  const v = a.get(g);
  if (a.kind === 'share') return `This game you were at ${v.hit} of ${v.of} ${a.unit}.`;
  if (a.key === 'jgDuel') return `This game you were ${gnum(v)} CS ${v < 0 ? 'behind' : 'ahead of'} their jungler at 10 min.`;
  if (a.key === 'convert') return `This game you were ahead at 10 min (+${gnum(g.review.at[10].gold)} g), and your team took ${v} turrets/epic monsters between 10 and 20 min.`;
  return `This game: ${v} ${a.unit}.`;
}
// Efter kampen: op til 3 råd hvor kampen lå på den dårlige side af din median.
function coachGame(g) {
  if (!coachReady(g)) return null;
  const { games, scope } = coachGroup(g.position, g.championId);
  const others = games.filter((x) => x !== g);
  if (others.length < COACH_MIN_GAMES) return { need: COACH_MIN_GAMES - others.length, role: g.position, advice: [] };
  const out = [];
  for (const a of COACH_ADVICE.filter((x) => x.roles.includes(g.position))) {
    const v = coachValue(a, g);
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const s = coachSplit(a, others);
    if (!s || !s.agrees || !(s.cost > 0) || !s.worse(v)) continue;
    out.push({ ...adviceItem(s, g.position, scope), game: coachGameText(a, g), cost: s.cost, moments: adviceMoments(a, g).map((m) => momentView(m, g)) });
  }
  out.sort((x, y) => y.cost - x.cost);
  return { role: g.position, need: 0, advice: out.slice(0, 3).map(({ cost, ...x }) => x) };
}

// Det der ikke kan måles fra klientens timeline (én position pr. minut, kun kills/bygninger/monstre).
const COACH_UNMEASURED = [
  'Teleport usage (the timeline does not show summoner spells)',
  'facechecking bushes and vision before you go in (no ward events in the timeline)',
  'tracking the enemy jungler and lane priority (only one position per minute)',
  'whether you show on the map for no reason as jungler (only one position per minute, no ward events)',
  'recall timing (only roughly: you may be in base on a once-per-minute snapshot)',
];

// Kortet "Din coach": din mest spillede rolle (seneste 20 kampe) og de andre roller med antal.
function topChampion(position) {
  const n = new Map();
  for (const g of srGames().filter((x) => x.position === position && coachReady(x))) n.set(g.championId, (n.get(g.championId) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}
function coachView() {
  if (!app.cfg.coach) return null;
  const main = mainRole();
  if (!main) return null;
  const roles = [...new Set(srGames().slice(0, 20).map((g) => g.position).filter(Boolean))];
  return {
    main: coachFor(main, topChampion(main)),
    others: roles.filter((r) => r !== main).map((r) => { const c = coachFor(r); return { role: r, games: c.games, need: c.need, top: c.advice[0] || null }; }),
    minGames: COACH_MIN_GAMES,
    near: COACH_NEAR,
    unmeasured: COACH_UNMEASURED,
    sources: COACH_URL,
  };
}
// Champion select: én linje for rollen/championen du har låst.
function coachPick(position, championId) {
  if (!app.cfg.coach || !position) return null;
  const c = coachFor(position, championId);
  if (!c.advice.length) return c.need ? { need: c.need, role: position } : null;
  const a = c.advice[0];
  return { title: a.title, evidence: a.evidence, next: a.next, url: a.url, scope: c.scope };
}

// ---------- OBS: video af dine dødsfald (kun med obsClips: true) ----------
// OBS WebSocket v5 (indbygget i OBS 28+). Node's indbyggede WebSocket-klient (Node 22) - ingen ekstra pakker.
// Med obsClips slået fra kaldes intet her: ingen forbindelse, ingen beskeder.

const OBS_CLIP_DELAY = 3000; // vent 3 sek. efter dødsfaldet, så selve dødsfaldet er med i klippet
const obs = { ws: null, ready: false, prepared: false, status: null, nextTry: 0, pending: new Map(), seq: 0, lastPath: null, closeTimer: null };
const obsUrl = () => process.env.LOL_HELPER_OBS || `ws://127.0.0.1:${Number(app.cfg.obsPort) || 4455}`;
// OBS bruges til klip af dødsfald (replay buffer) og/eller optagelse af hele kampen.
const obsWanted = () => Boolean(app.cfg.obsClips || app.cfg.recordGames);
const RECORDING_MAX_MS = 2 * 3600 * 1000; // en husket optagelse ældre end 2 timer hører ikke til kampen der kører

function setObsStatus(text) {
  if (obs.status === text) return;
  obs.status = text;
  log(text);
}

function obsConnect() {
  if (!obsWanted() || obs.ws || Date.now() < obs.nextTry) return;
  clearTimeout(obs.closeTimer);
  obs.nextTry = Date.now() + 60000; // højst ét forsøg i minuttet, og kun én statuslinje
  if (typeof WebSocket !== 'function') { setObsStatus('OBS clips: this version of the app is missing WebSocket.'); return; }
  let ws;
  try { ws = new WebSocket(obsUrl()); } catch { setObsStatus(`OBS is not responding (${obsUrl()}).`); return; }
  obs.ws = ws;
  obs.ready = false;
  ws.onerror = () => {};
  ws.onclose = (e) => {
    const was = obs.ready;
    obs.ws = null;
    obs.ready = false;
    obs.prepared = false;
    for (const p of obs.pending.values()) p.reject(new Error('the OBS connection closed'));
    obs.pending.clear();
    if (!obsWanted()) return;
    if (e?.code === 4009) setObsStatus('OBS rejected the password - check "obsPassword" in config.json.');
    else if (!was) setObsStatus(`OBS is not responding (${obsUrl()}) - start OBS and enable the WebSocket server. Retrying shortly.`);
    else setObsStatus('The connection to OBS was lost - retrying shortly.');
  };
  ws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(String(ev.data)); } catch { return; }
    if (m.op === 0) { // Hello
      const auth = m.d?.authentication;
      const identify = { rpcVersion: 1, eventSubscriptions: 0 };
      if (auth) {
        const pw = String(app.cfg.obsPassword || '');
        if (!pw) { setObsStatus('OBS requires a password - put it in config.json as "obsPassword".'); ws.close(); return; }
        const b64 = (s) => createHash('sha256').update(s).digest('base64');
        identify.authentication = b64(b64(pw + auth.salt) + auth.challenge);
      }
      ws.send(JSON.stringify({ op: 1, d: identify }));
    } else if (m.op === 2) { // Identified
      obs.ready = true;
      // Replay bufferen startes kun til en kamp - ikke når forbindelsen kun skal bruges til at finde optagemappen.
      if (app.live) obsPrepare().catch(() => {});
    } else if (m.op === 7) { // RequestResponse
      const p = obs.pending.get(m.d?.requestId);
      if (!p) return;
      obs.pending.delete(m.d.requestId);
      clearTimeout(p.timer);
      if (m.d.requestStatus?.result) p.resolve(m.d.responseData || {});
      else p.reject(Object.assign(new Error(m.d.requestStatus?.comment || `code ${m.d.requestStatus?.code}`), { code: m.d.requestStatus?.code }));
    }
  };
}

function obsRequest(requestType, requestData) {
  return new Promise((resolve, reject) => {
    if (!obs.ws || !obs.ready) return reject(new Error('OBS is not connected'));
    const requestId = `lrh-${++obs.seq}`;
    const timer = setTimeout(() => { obs.pending.delete(requestId); reject(new Error('OBS did not respond')); }, 10000);
    obs.pending.set(requestId, { resolve, reject, timer });
    obs.ws.send(JSON.stringify({ op: 6, d: { requestType, requestId, ...(requestData ? { requestData } : {}) } }));
  });
}

// Start replay bufferen hvis den ikke kører, og husk det sidst gemte klip (så et nyt kan kendes).
async function obsPrepare() {
  obs.prepared = true;
  const doing = [];
  let failed = null;
  if (app.cfg.obsClips) {
    try {
      const st = await obsRequest('GetReplayBufferStatus');
      if (!st.outputActive) {
        await obsRequest('StartReplayBuffer');
        log('OBS: replay buffer started.');
      }
      try { obs.lastPath = (await obsRequest('GetLastReplayBufferReplay')).savedReplayPath || null; } catch {}
      doing.push('your deaths are saved as clips');
    } catch (e) {
      failed = `OBS: the replay buffer could not be started (${e.message}) - enable it in OBS: Settings -> Output -> Replay Buffer.`;
    }
  }
  if (app.cfg.recordGames) {
    const r = await obsStartRecording();
    if (r === true) doing.push('the game is being recorded');
    else if (r) failed = failed ? `${failed} ${r}` : r;
  }
  await obsRememberDir().catch(() => {});
  setObsStatus(failed || `OBS connected - ${doing.join(' and ')}.`);
}

// ---------- Optag hele kampen (kun med recordGames: true) ----------
// StartRecord når kampen kører, StopRecord når den er slut (finishGame). Startede du selv optagelsen i OBS, røres den ikke.
// t0 = kamptid i det øjeblik optagelsen startede, så videoens sekund s svarer til kamptid t0 + s (+/- ca. 1 sek.).
// Returnerer true (optager), eller en tekst om hvorfor ikke.
async function obsStartRecording() {
  const g = app.game;
  if (!g || !app.live) return 'OBS: no game to record.';
  if (g.rec) return g.rec.external ? 'OBS was already recording when the game started - the app does not start or stop your own recording.' : true;
  try {
    const st = await obsRequest('GetRecordStatus');
    if (st.outputActive) {
      g.rec = { external: true };
      return 'OBS was already recording when the game started - the app does not start or stop your own recording.';
    }
    await obsRequest('StartRecord');
    const L = app.live;
    const t0 = L ? L.gameTime + Math.max(0, Date.now() - (app.liveAt || Date.now())) / 1000 : 0;
    g.rec = { startedAt: Date.now(), t0: Math.round(t0 * 10) / 10 };
    history.pendingRecording = { ...g.rec, champ: g.championKey };
    saveHistory();
    log(`OBS: recording the game (from ${mmss(t0)}).`);
    return true;
  } catch (e) {
    return `OBS: the recording could not be started (${e.message}).`;
  }
}

// Optager programmet kampen lige nu? (Så forbindelsen til OBS ikke lukkes før optagelsen er stoppet.)
const obsRecordingNow = () => Boolean(app.game?.rec && !app.game.rec.external);

// Returnerer stien til den færdige fil (eller null).
async function obsStopRecording() {
  history.pendingRecording = null;
  saveHistory();
  try {
    const r = await obsRequest('StopRecord');
    const file = typeof r.outputPath === 'string' && r.outputPath ? r.outputPath : null;
    log(file ? `OBS: recording saved (${path.basename(file)}).` : 'OBS: recording stopped.');
    return file;
  } catch (e) {
    log(`OBS: the recording could not be stopped (${e.message}) - stop it yourself in OBS.`);
    return null;
  }
}

function obsClipDeath(g, death) {
  if (!app.cfg.obsClips) return;
  setTimeout(async () => {
    if (!obs.ready) {
      log(`OBS: the death at ${mmss(death.t)} could not be clipped - OBS is not connected.`);
      return;
    }
    try {
      await obsRequest('SaveReplayBuffer');
      // Filen skrives lidt efter: vent på at "sidste klip" skifter (op til 20 sek. - også efter kampen er gemt).
      for (let i = 0; i < 20; i++) {
        await sleep(1000);
        const r = await obsRequest('GetLastReplayBufferReplay').catch(() => null);
        const p = r?.savedReplayPath;
        if (p && p !== obs.lastPath) {
          obs.lastPath = p;
          death.clip = p;
          // Nåede "Find klip" at finde filen først, står den nu kun ved dødsfaldet (programmets egen tid er mest præcis).
          for (const x of history.games) if (Array.isArray(x.clipLog)) x.clipLog = x.clipLog.filter((c) => c.file !== p);
          log(`OBS: clip of the death at ${mmss(death.t)} saved (${path.basename(p)}).`);
          // Gem med det samme: er kampen allerede gemt, står klippet i den (samme objekt). Ellers i pendingClips,
          // så en genstart midt i kampen ikke mister det (kobles til kampen, når den er gemt - se recoverClips).
          if (app.game === g) history.pendingClips.push({ file: p, t: death.t, at: death.at || Date.now(), gameId: g.gameId || null, killer: death.killer || null });
          saveHistory();
          broadcast();
          return;
        }
      }
      log(`OBS: the clip of the death at ${mmss(death.t)} was not finished in time - "Find clips for my games" links it afterwards.`);
    } catch (e) {
      log(`OBS: the clip could not be saved (${e.message}).`);
    }
  }, OBS_CLIP_DELAY);
}

function obsClose() {
  clearTimeout(obs.closeTimer);
  obs.nextTry = 0;
  if (obs.ws) { try { obs.ws.close(); } catch {} }
  obs.ws = null;
  obs.ready = false;
  obs.prepared = false;
}
// Efter kampen: luk forbindelsen, når de sidste klip er gemt.
function obsCloseSoon() {
  if (!obs.ws) return;
  clearTimeout(obs.closeTimer);
  obs.closeTimer = setTimeout(() => { if (!app.live) { obsClose(); obs.status = null; } }, 20000);
  obs.closeTimer.unref?.();
}

// Kun klip der hører til en af dine kampe i history.json (gemt af programmet eller fundet i OBS' optagemappe og koblet
// til kampen) og kun fra deres egen mappe.
function allowedClip(p) {
  if (typeof p !== 'string' || !p) return null;
  // Klip + optagelser af hele kampe (recording.file - kun dem programmet selv har startet i OBS).
  const clips = history.games.flatMap((g) => [...gameClips(g).map((c) => c.file), ...(typeof g.recording?.file === 'string' ? [g.recording.file] : [])]);
  const dirs = new Set(clips.map((c) => path.resolve(path.dirname(c))));
  const want = path.resolve(p);
  if (!clips.some((c) => path.resolve(c) === want) || !dirs.has(path.dirname(want))) return null;
  if (!/\.(mp4|mkv|mov|flv|webm|ts|m3u8)$/i.test(want)) return null;
  return want;
}

// ---------- Klip der ikke blev koblet til en kamp ----------
// OBS' replay buffer gemmer fx "Replay 2026-11-09 14-28-57.mp4" (standardnavnet, lokal tid) i optagemappen. Klip der
// ikke står ved en kamp (fx efter en genstart midt i kampen) findes ud fra filens ændringstid (mtime): den skal ligge
// mellem kampens start (klientens gameCreation) og slut. Parring med dødsfaldene:
// - samme antal klip og dødsfald uden klip: 1:1 i tidsorden.
// - ellers med forskydningen mellem kamptid og væg-tid (indlæsning + OBS' gemme-forsinkelse), målt på programmets egne
//   klip i kampen eller fundet i data (mindst 2 klip skal pege på samme forskydning) - og kun inden for 4 sek.
// - kan forskydningen ikke afgøres, gættes der ikke: klippene vises som "Andre klip fra kampen".
// I Tobias' rigtige kampe (9/11-2026) var forskydningen 37 og 104 sek. fra gameCreation, med højst 1,5 sek. spredning
// inden for samme kamp.
const CLIP_FILE_RE = /^Replay[ _-].*\.(mp4|mkv|mov|flv|webm|ts)$/i;
const CLIP_PAIR_TOL_SEC = 4;
const CLIP_LOAD_MAX_SEC = 400; // gameCreation -> kamptid 0:00 (indlæsning) + gemme-forsinkelse
const CLIP_END_MARGIN_MS = 90 * 1000;
const PENDING_CLIP_MAX_MS = 3 * 24 * 3600 * 1000;
const normPath = (p) => { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
const defaultClipDir = () => process.env.LOL_HELPER_CLIP_DIR || path.join(os.homedir(), process.platform === 'darwin' ? 'Movies' : 'Videos');

// Alle klip i en kamp: gemt under kampen (deathLog[].clip) og fundet bagefter (clipLog). t = kamptid, null = intet dødsfald.
function gameClips(g) {
  const out = [];
  for (const d of Array.isArray(g.deathLog) ? g.deathLog : []) {
    if (d && typeof d.clip === 'string' && d.clip) out.push({ t: typeof d.t === 'number' ? d.t : null, file: d.clip, killer: d.killer || null });
  }
  for (const c of Array.isArray(g.clipLog) ? g.clipLog : []) {
    // Samme fil to steder (fundet i mappen, lige før programmets eget klip blev færdigt): programmets eget vinder.
    if (c && typeof c.file === 'string' && c.file && !out.some((x) => x.file === c.file)) out.push({ t: typeof c.t === 'number' ? c.t : null, est: typeof c.est === 'number' ? c.est : null, file: c.file, killer: c.killer || null, how: c.how || null });
  }
  return out;
}

// Kampens tidsrum i væg-tid (ms). start = klientens gameCreation (fra gennemgangen), ellers slut minus længde minus 5 min.
function gameWindow(g) {
  const end = Date.parse(g.date);
  if (!Number.isFinite(end)) return null;
  const dur = (Number(g.review?.dur) || Number(g.duration) || 0) * 1000;
  const exact = Number(g.review?.start) > 0;
  const start = exact ? Number(g.review.start) : end - dur - 5 * 60000;
  return { start, end: Math.max(end, start + dur) + CLIP_END_MARGIN_MS, exact };
}

// Par klip (filer med væg-tid i ms) med dødsfald (kamptid i sek.). Ren funktion - se reglerne ovenfor.
// anchors: kendte klip i kampen ({ t, at }). start: gameCreation (ms) hvis kendt, til at afvise umulige forskydninger.
function pairClips(deaths, files, { anchors = [], start = null } = {}) {
  const ds = deaths.filter((t) => typeof t === 'number').sort((a, b) => a - b);
  const fsorted = files.filter((f) => f && Number.isFinite(f.at)).sort((a, b) => a.at - b.at);
  const out = { how: 'none', offset: null, pairs: [], other: [] };
  if (!fsorted.length) return out;
  if (ds.length && fsorted.length === ds.length) {
    out.how = 'order';
    out.pairs = fsorted.map((f, i) => ({ file: f.file, at: f.at, t: ds[i] }));
    return out;
  }
  const match = (o) => {
    const used = new Set();
    const pairs = [];
    for (const f of fsorted) {
      let best = -1;
      for (let j = 0; j < ds.length; j++) {
        if (used.has(j)) continue;
        const r = Math.abs(f.at / 1000 - o - ds[j]);
        if (r <= CLIP_PAIR_TOL_SEC && (best < 0 || r < Math.abs(f.at / 1000 - o - ds[best]))) best = j;
      }
      if (best >= 0) { used.add(best); pairs.push({ file: f.file, at: f.at, t: ds[best] }); }
    }
    return pairs;
  };
  const plausible = (o) => start == null || (o - start / 1000 >= 0 && o - start / 1000 <= CLIP_LOAD_MAX_SEC);
  let off = null;
  const anc = anchors.map((a) => a.at / 1000 - a.t).filter(Number.isFinite);
  if (anc.length) {
    off = median(anc);
    out.how = 'anchor';
  } else if (ds.length) {
    let best = null;
    let tie = false;
    for (const f of fsorted) {
      for (const d of ds) {
        const o = f.at / 1000 - d;
        if (!plausible(o)) continue;
        const n = match(o).length;
        if (!best || n > best.n) { best = { o, n }; tie = false; } else if (n === best.n && Math.abs(o - best.o) > 2 * CLIP_PAIR_TOL_SEC) tie = true;
      }
    }
    if (best && best.n >= 2 && !tie) {
      // Midt i de parrede klips forskydning (ikke kun det ene par, kandidaten kom fra).
      off = median(match(best.o).map((p) => p.at / 1000 - p.t));
      out.how = 'offset';
    }
  }
  if (off != null) {
    out.offset = off;
    out.pairs = match(off);
  }
  const paired = new Set(out.pairs.map((p) => p.file));
  out.other = fsorted.filter((f) => !paired.has(f.file)).map((f) => ({ file: f.file, at: f.at, est: off != null ? Math.max(0, Math.round(f.at / 1000 - off)) : null }));
  return out;
}

function clipDirs(extra = []) {
  const dirs = new Map();
  const add = (d) => { if (typeof d === 'string' && d) dirs.set(normPath(d), path.resolve(d)); };
  for (const d of extra) add(d);
  add(history.clipDir);
  for (const g of history.games) for (const c of gameClips(g)) add(path.dirname(c.file));
  for (const p of history.pendingClips) add(path.dirname(p.file));
  add(defaultClipDir());
  return [...dirs.values()];
}

function listClipFiles(dirs) {
  const out = [];
  for (const dir of dirs) {
    let names;
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (!CLIP_FILE_RE.test(name)) continue;
      const file = path.join(dir, name);
      try {
        const st = fs.statSync(file);
        if (st.isFile() && st.size > 0) out.push({ file, at: st.mtimeMs });
      } catch {}
    }
  }
  return out;
}

const CLIP_HOW = {
  live: 'saved during the game',
  order: 'same number of clips and deaths - paired in time order',
  anchor: 'based on the app\'s own clips in the same game',
  offset: 'based on the time offset between the clips and the deaths',
  none: 'could not tell which deaths - shown as other clips',
};

// Kobl klip uden kamp til dine kampe og gem det i history.json med det samme. Synkron (ingen netværk).
function recoverClips(extraDirs = []) {
  const res = { found: 0, pending: 0, games: [], dirs: [] };
  const known = new Set(history.games.flatMap((g) => gameClips(g).map((c) => normPath(c.file))));
  // Også filnavnet alene: samme klip kan stå med en anden sti (fx OBS' "C:/..." mod en omdirigeret Videoer-mappe).
  // OBS' navne har tidspunktet til sekundet, så to forskellige klip har ikke samme navn.
  const knownNames = new Set(history.games.flatMap((g) => gameClips(g).map((c) => path.basename(c.file.replace(/\\/g, '/')).toLowerCase())));
  let changed = false;
  const windows = history.games.map((g) => ({ g, w: gameWindow(g) })).filter((x) => x.w);
  // Den seneste kamp, der var startet, da filen blev skrevet (kampe overlapper ikke).
  const gameAt = (at) => windows.filter((x) => at >= x.w.start && at <= x.w.end).sort((a, b) => b.w.start - a.w.start)[0]?.g || null;
  const killerName = (k) => (k == null ? null : dd.champions?.[k]?.name || String(k));
  const add = (g, entry) => {
    if (!Array.isArray(g.clipLog)) g.clipLog = [];
    g.clipLog.push(entry);
    known.add(normPath(entry.file));
    knownNames.add(path.basename(entry.file.replace(/\\/g, '/')).toLowerCase());
    changed = true;
  };

  // 1) Klip gemt under en kamp, der ikke nåede at blive gemt med kampen (genstart midt i kampen): kamptiden er kendt.
  const keep = [];
  for (const p of history.pendingClips) {
    if (known.has(normPath(p.file))) { changed = true; continue; }
    const g = (p.gameId && history.games.find((x) => x.gameId === p.gameId)) || gameAt(p.at);
    if (g) {
      add(g, { t: p.t, file: p.file, how: 'live', killer: p.killer || null });
      res.pending++;
      res.found++;
      res.games.push({ date: g.date, champion: g.champion, gameId: g.gameId || null, files: 1, paired: 1, other: 0, how: 'live' });
    } else if (Date.now() - p.at < PENDING_CLIP_MAX_MS) keep.push(p);
    else changed = true;
  }
  history.pendingClips = keep;

  // 2) Replay-filer i optagemappen, som ingen kamp har endnu.
  res.dirs = clipDirs(extraDirs);
  const byGame = new Map();
  for (const f of listClipFiles(res.dirs)) {
    if (known.has(normPath(f.file)) || knownNames.has(path.basename(f.file).toLowerCase())) continue;
    const g = gameAt(f.at);
    if (!g) continue;
    if (!byGame.has(g)) byGame.set(g, []);
    byGame.get(g).push(f);
  }
  for (const [g, files] of byGame) {
    const w = gameWindow(g);
    const all = (Array.isArray(g.review?.deaths) ? g.review.deaths : Array.isArray(g.deathLog) ? g.deathLog : []).filter((d) => d && typeof d.t === 'number');
    const open = all.filter((d) => !clipAt(g, d.t));
    const anchors = gameClips(g).filter((c) => c.t != null).map((c) => {
      try { return { t: c.t, at: fs.statSync(c.file).mtimeMs }; } catch { return null; }
    }).filter(Boolean);
    const r = pairClips(open.map((d) => d.t), files, { anchors, start: w.exact ? w.start : null });
    for (const p of r.pairs) add(g, { t: p.t, file: p.file, how: r.how, killer: killerName(open.find((d) => d.t === p.t)?.killer) });
    for (const o of r.other) add(g, { t: null, est: o.est, file: o.file, how: 'other' });
    res.found += files.length;
    res.games.push({ date: g.date, champion: g.champion, gameId: g.gameId || null, deaths: all.length, files: files.length, paired: r.pairs.length, other: r.other.length, how: r.how });
  }
  if (changed) saveHistory();
  for (const x of res.games) {
    log(`Clips found for ${x.champion} (${new Date(x.date).toLocaleString('en-US')}): ${x.paired} of ${x.files} linked to a death` +
      ` (${CLIP_HOW[x.how] || x.how})${x.other ? `, ${x.other} shown as other clips from the game` : ''}.`);
  }
  return res;
}

// OBS' optagemappe (hvor replay bufferen gemmer), husket i history.json.
async function obsRememberDir() {
  if (!obs.ready) return null;
  const d = (await obsRequest('GetRecordDirectory')).recordDirectory;
  if (typeof d !== 'string' || !d) return null;
  if (history.clipDir !== d) { history.clipDir = d; saveHistory(); }
  return d;
}

// "Find klip til mine kampe": spørg OBS om optagemappen (forbinder kort, hvis OBS-klip er slået til), og kobl klippene.
async function findClipsForGames() {
  let dir = null;
  if (app.cfg.obsClips && typeof WebSocket === 'function') {
    const opened = !obs.ws;
    if (opened) { obs.nextTry = 0; obsConnect(); }
    for (let i = 0; i < 30 && obs.ws && !obs.ready; i++) await sleep(200);
    try { dir = await obsRememberDir(); } catch {} finally { if (opened && !app.live) obsCloseSoon(); }
  }
  const r = recoverClips(dir ? [dir] : []);
  return { ok: true, obsDir: dir, ...r };
}

const CLIP_TYPES = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.flv': 'video/x-flv', '.ts': 'video/mp2t' };
function serveClip(req, res, file) {
  let size;
  try { size = fs.statSync(file).size; } catch { res.writeHead(404); return res.end(); }
  const type = CLIP_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && size) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' });
  fs.createReadStream(file).pipe(res);
}

function openFile(file) {
  if (process.platform === 'win32') execFile('explorer.exe', [file], { windowsHide: true }, () => {});
  else if (process.platform === 'darwin') execFile('open', [file], () => {});
  else execFile('xdg-open', [file], () => {});
}

// ---------- "Se det i replayet": start kampens replay i League-klienten og hop til øjeblikket ----------
// Kun efter kampen og kun med Riots egen replay-funktion. Kilder (tjekket 9/11-2026):
// - Klientens egne endpoints (LCU /help?format=Full fra en rigtig klient, patch 16.22): GET /lol-replays/v1/configuration
//   (isReplaysEnabled, isPlayingGame, isPlayingReplay, isPatching, gameVersion), GET /lol-replays/v1/rofls/path,
//   GET /lol-replays/v1/metadata/{gameId} -> {state, gameId, downloadProgress} (state: checking, found, watch, download,
//   downloading, retryDownload, incompatible, missingOrExpired, lost, error, maxLimitReached, unsupported),
//   POST /lol-replays/v1/rofls/{gameId}/download og .../watch med body LolReplaysReplayContextData {componentType}.
// - componentType "replay-button_match-history" (klientens egen kamphistorik-knap; brugt af LeagueAkari, hasagi-core m.fl.).
// - Målt på en rigtig klient (github.com/wnzzer/rank-analysis, 27/7-2026): metadata giver 404 før der er bedt om
//   download, og downloadProgress er ikke altid en procent - derfor vises den kun når den ligger i 0-100.
// - Riots Replay API (https://developer.riotgames.com/docs/lol#game-client-api_replay-api): slået fra som standard,
//   kræver "[General] EnableReplayApi=1" i game.cfg. GET /replay/game, GET/POST /replay/playback - felterne
//   time/paused/speed/length/seeking er dem Riots League Director bruger (github.com/RiotGames/leaguedirector, api.py).
// game.cfg ændres KUN når du selv slår "Replay-spring" til i vinduet (backup + den gamle værdi lægges tilbage, når
// du slår det fra). Uden det starter knappen bare replayet, og du spoler selv.
// Kameraet på din champion (v1.22.2) - kilder (tjekket 9/11-2026):
// - Spillets egen swagger (/swagger/v3/openapi.json, dumpet af github.com/Huy22032002/Proview-HUD-App og
//   github.com/AlsoSylv/Irelia schemas/replay.json): GET/POST /replay/render ("All values are optional", svarer med
//   Render). selectionName: "Sets the selection to the given name, case insensitive". cameraAttached: "True if the
//   camera is attached to an object in the game". cameraMode: HudCameraMode = top | fps | tps | focus | path.
// - Hvilket navn: champion-navnet virker i flere værktøjer (iamacoffeepot/scry highlight.sh, ssalbdivad/eepalytics
//   via /replay/objects characterName, fletch-spec/lol-path-mapper "Ahri"); motoren kender champion-id'et
//   (MissFortune, ikke "Miss Fortune") - skilledDev96/League-team-comp. Ved valg med tasterne læser wooto/lol-replay-
//   recorder Riot ID'et (Navn#TAG) tilbage i selectionName. Derfor prøves champion-id, Riot ID og navn, og svaret
//   godtages kun når GET /replay/render melder cameraAttached: true og et af DINE navne.
// - Timing: et spring rydder valget (skilledDev96, QShin21/lolob "apply selection after the game has actually
//   finished seeking"), og lige efter indlæsning svarer spillet med selectionName "" (scry) - så det sættes EFTER
//   springet og prøves igen. cameraMode "top" (lolob; det normale ovenfra-kamera). Aldrig "fps": det fik klienten
//   til at gå ned hos skilledDev96.
// - Dig i replayet: puuid -> participantIdentities (gameName/tagLine) i kampens data, og replayets egen
//   /liveclientdata/allgamedata (læses under replays af wooto/lol-replay-recorder) giver din champion.

const REPLAY_COMPONENT = 'replay-button_match-history';
const REPLAY_LEAD_SEC = 10;            // hop til 10 sek. før øjeblikket
const REPLAY_POLL_MS = Number(process.env.LOL_HELPER_REPLAY_POLL_MS) || 1000;
const REPLAY_DOWNLOAD_TRIES = 120;     // ca. 2 min på at hente replayet
const REPLAY_LOAD_TRIES = 180;         // ca. 3 min på at replayet indlæses i spillet
const REPLAY_API = (() => {
  const [protocol, port] = (process.env.LOL_HELPER_REPLAY || process.env.LOL_HELPER_LIVE || 'https:2999').split(':');
  return { protocol, port: Number(port) };
})();
const replayApi = (method, p, body) => localJson(REPLAY_API.protocol, REPLAY_API.port, method, p, {}, body, 3000);
const REPLAY_BUSY = {
  ChampSelect: 'Not during champion select.', InProgress: 'Not while you are in a game.', GameStart: 'Not while a game is starting.',
  Reconnect: 'Not while you are in a game.', Matchmaking: 'Not while you are in queue.', ReadyCheck: 'Not while you are in queue.',
};
const REPLAY_FAIL = {
  incompatible: 'The replay is from another patch and cannot be played in this client.',
  missingOrExpired: 'Riot no longer has the replay (expired).',
  lost: 'The replay was lost on Riot\'s side.',
  unsupported: 'Replays are not supported for this game.',
  maxLimitReached: 'The client has too many replays - delete some in the replay folder.',
  error: 'The client could not download the replay.',
};
const majorMinor = (v) => { const m = /^(\d+)\.(\d+)/.exec(String(v || '')); return m ? `${m[1]}.${m[2]}` : null; };

// League's game.cfg ligger i Config-mappen ved siden af klientens lockfile (Windows: C:\Riot Games\League of Legends\Config).
function gameCfgPath() {
  if (process.env.LOL_HELPER_GAME_CFG) return process.env.LOL_HELPER_GAME_CFG;
  const dirs = [app.client?.dir, ...lockfileCandidates(findClient.lastCmdline || '').map((f) => path.dirname(f))].filter(Boolean);
  for (const d of dirs) {
    const f = path.join(d, 'Config', 'game.cfg');
    if (fs.existsSync(f)) return f;
  }
  return null;
}
const CFG_SECTION = /^\s*\[([^\]]*)\]\s*$/;
const CFG_KEY = /^\s*EnableReplayApi\s*=\s*(.*?)\s*$/i;
// Værdien af EnableReplayApi under [General] (found: false hvis linjen ikke findes).
function cfgReplayValue(text) {
  let section = null;
  for (const line of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const s = CFG_SECTION.exec(line);
    if (s) { section = s[1].trim().toLowerCase(); continue; }
    const k = section === 'general' ? CFG_KEY.exec(line) : null;
    if (k) return { found: true, value: k[1] };
  }
  return { found: false, value: null };
}
// Sæt (eller fjern, value = null) EnableReplayApi under [General]. Resten af filen røres ikke (linjeskift og BOM bevares).
function cfgSetReplay(text, value) {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = text.slice(bom.length);
  const eol = /\r\n/.test(body) ? '\r\n' : '\n';
  const lines = body.split(/\r?\n/);
  let section = null; let header = -1; let at = -1;
  lines.forEach((line, i) => {
    const s = CFG_SECTION.exec(line);
    if (s) { section = s[1].trim().toLowerCase(); if (section === 'general' && header === -1) header = i; return; }
    if (section === 'general' && at === -1 && CFG_KEY.test(line)) at = i;
  });
  if (value == null) {
    if (at !== -1) lines.splice(at, 1);
    return bom + lines.join(eol);
  }
  const line = `EnableReplayApi=${value}`;
  if (at !== -1) lines[at] = line;
  else if (header !== -1) lines.splice(header + 1, 0, line);
  else return `${bom}[General]${eol}${line}${eol}${body}`;
  return bom + lines.join(eol);
}
// Læser (aldrig skriver) game.cfg: er Replay API'et slået til? Gemmes i 5 sek.
function replayCfgState(force = false) {
  if (!force && app.replayCfg && Date.now() - app.replayCfg.at < 5000) return app.replayCfg;
  const file = gameCfgPath();
  let st = { at: Date.now(), file, on: false, value: null, error: null };
  if (file) {
    try { const v = cfgReplayValue(fs.readFileSync(file, 'utf8')); st = { ...st, on: v.value === '1', value: v.found ? v.value : null }; } catch (e) { st.error = e.message; }
  }
  app.replayCfg = st;
  return st;
}

// Kører spillet (eller et replay)? Port 2999 hører til spilprocessen - ethvert HTTP-svar betyder at den kører.
async function gameProcessRunning() {
  for (const get of [() => liveGet('/liveclientdata/gamestats'), () => replayApi('GET', '/replay/game')]) {
    try { await get(); return true; } catch (e) { if (e.status) return true; }
  }
  return false;
}

// Slå replay-spring til/fra (kun på din opfordring fra vinduet). Til: backup af game.cfg + EnableReplayApi=1.
// Fra: den værdi der stod før (eller linjen fjernes, hvis den ikke fandtes).
async function setReplayJump(on) {
  const phase = app.client ? await lcu(app.client, 'GET', '/lol-gameflow/v1/gameflow-phase').catch(() => null) : null;
  if (['ChampSelect', 'InProgress', 'GameStart', 'Reconnect'].includes(phase)) return { ok: false, error: 'Not during champion select or a game - try again afterwards.' };
  if (await gameProcessRunning()) return { ok: false, error: 'Close the game or replay first (the game writes game.cfg itself when it closes).' };
  const file = gameCfgPath();
  if (!file) return { ok: false, error: "League's game.cfg was not found. Start the League client so the app can find the install folder." };
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return { ok: false, error: `game.cfg could not be read (${e.message}).` }; }
  const cur = cfgReplayValue(text);
  try {
    if (on) {
      const backup = `${file}.lrh-backup`;
      fs.copyFileSync(file, backup);
      // Den oprindelige værdi huskes kun første gang (ikke når du allerede har slået det til).
      const before = app.cfg.replayJump && app.cfg.replayApiBefore !== undefined ? app.cfg.replayApiBefore : (cur.found ? cur.value : null);
      if (cur.value !== '1') fs.writeFileSync(file, cfgSetReplay(text, '1'));
      app.cfg.replayJump = true;
      app.cfg.replayApiBefore = before;
      saveConfigValue('replayApiBefore', before);
      saveConfigValue('replayJump', true);
      log(`Replay jump enabled: EnableReplayApi=1 under [General] in ${file} (backup: ${path.basename(backup)}).`);
      replayCfgState(true);
      return { ok: true, file, backup };
    }
    const before = app.cfg.replayApiBefore === undefined ? '0' : app.cfg.replayApiBefore;
    const next = cfgSetReplay(text, before);
    if (app.cfg.replayJump && next !== text) fs.writeFileSync(file, next);
    app.cfg.replayJump = false;
    delete app.cfg.replayApiBefore;
    saveConfigValue('replayJump', false);
    saveConfigValue('replayApiBefore', undefined);
    log(`Replay jump disabled: EnableReplayApi set back to ${before == null ? '(no line)' : before} in ${file}.`);
    replayCfgState(true);
    return { ok: true, file };
  } catch (e) {
    return { ok: false, error: `game.cfg could not be changed (${e.message}).` };
  }
}

// Klientens replay-indstillinger (kun GET, når klienten er ledig). Gemmes i 15 sek.
async function refreshReplayEnv(force = false) {
  if (!app.client) { app.replayEnv = null; return null; }
  if (!force && app.replayEnv && Date.now() - app.replayEnv.at < 15000) return app.replayEnv;
  const conf = await lcu(app.client, 'GET', '/lol-replays/v1/configuration').catch(() => null);
  const dir = conf ? await lcu(app.client, 'GET', '/lol-replays/v1/rofls/path').catch(() => null) : null;
  app.replayEnv = { at: Date.now(), conf: conf && typeof conf === 'object' ? conf : null, dir: typeof dir === 'string' ? dir : null };
  if (app.replayEnv.conf) app.replayWatching = Boolean(conf.isPlayingReplay);
  return app.replayEnv;
}

// Hvorfor knappen er slået fra lige nu (null = den virker).
function replayBlock() {
  if (!app.client) return 'The League client is not running.';
  if (REPLAY_BUSY[app.phase]) return REPLAY_BUSY[app.phase];
  const c = app.replayEnv?.conf;
  if (c?.isPatching) return 'The client is updating.';
  if (c && c.isReplaysEnabled === false) return 'Replays are disabled in the League client.';
  if (c?.isPlayingGame) return 'The game is already running.';
  if (app.replayJob && !app.replayJob.done && !app.replayJob.error) return 'A replay is starting.';
  return null;
}

// Kampens patch: fra gennemgangen (v5) eller klientens kamphistorik.
const gameVersionOf = (g) => g.review?.gv || history.recent.find((x) => x.id === g.gameId)?.gv || null;
// Kan netop denne kamp ses som replay? (Replays kan kun afspilles på samme patch som kampen.)
function replayFor(g) {
  if (!g?.gameId) return { ok: false, reason: 'The game ID is unknown, so the replay cannot be found.' };
  const gv = majorMinor(gameVersionOf(g));
  const cv = majorMinor(app.replayEnv?.conf?.gameVersion);
  if (gv && cv && gv !== cv) return { ok: false, gameId: g.gameId, reason: `The game is from patch ${gv} - the client is on ${cv}. Replays can only be watched on the same patch.` };
  const pf = g.review?.pf; const dir = app.replayEnv?.dir;
  let local = false;
  try { local = Boolean(pf && dir && fs.existsSync(path.join(dir, `${pf}-${g.gameId}.rofl`))); } catch {}
  return { ok: true, gameId: g.gameId, patch: gv, local };
}

function replayView() {
  const st = replayCfgState();
  const job = app.replayJob;
  return {
    block: replayBlock(),
    jump: st.on,
    optIn: Boolean(app.cfg.replayJump),
    cfgFound: Boolean(st.file),
    cfgError: st.error,
    clientPatch: majorMinor(app.replayEnv?.conf?.gameVersion),
    lead: REPLAY_LEAD_SEC,
    job: job ? { gameId: job.gameId, t: job.t, target: job.target, step: job.step, error: job.error, done: job.done, camera: job.camera || null } : null,
  };
}

// Start replayet af en af dine egne kampe og hop til t - REPLAY_LEAD_SEC (kun med replay-spring slået til).
async function startReplay(gameId, t) {
  const g = srGames().find((x) => x.gameId === gameId);
  if (!g) return { ok: false, error: 'The game is not in your history.' };
  if (!app.client) return { ok: false, error: 'The League client is not running.' };
  app.phase = await lcu(app.client, 'GET', '/lol-gameflow/v1/gameflow-phase').catch(() => app.phase);
  await refreshReplayEnv(true);
  const block = replayBlock();
  if (block) return { ok: false, error: block };
  const conf = app.replayEnv?.conf;
  if (!conf) return { ok: false, error: 'The client is not responding to replay requests.' };
  const r = replayFor(g);
  if (!r.ok) return { ok: false, error: r.reason };
  const jump = replayCfgState(true).on;
  const sameReplay = conf.isPlayingReplay && app.replayCurrent === gameId;
  if (conf.isPlayingReplay && !(jump && sameReplay)) return { ok: false, error: 'A replay is already running - close it first.' };
  const job = { gameId, t, target: Math.max(0, Math.round(t) - REPLAY_LEAD_SEC), step: 'Preparing the replay...', error: null, done: false };
  app.replayJob = job;
  runReplayJob(job, sameReplay, jump).catch((e) => { job.error = `The replay could not be started (${String(e.message).slice(0, 160)}).`; log(`Replay: ${job.error}`); broadcast(); });
  broadcast();
  return { ok: true };
}

const REPLAY_CAMERA_FAIL = 'Could not lock the camera - click your champion in the replay.';
const REPLAY_CAMERA_ROUNDS = 6;
const camKey = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s'._-]/g, '');
// Hvem er du i kampen? Kampens data (puuid -> Riot ID + champion), derefter replayets egen spillerliste.
async function replayIdentity(job) {
  const g = srGames().find((x) => x.gameId === job.gameId) || {};
  let championId = g.championId || null; let riot = null;
  if (app.client) {
    if (!app.puuid) {
      const me = await lcu(app.client, 'GET', '/lol-summoner/v1/current-summoner').catch(() => null);
      if (me?.puuid) app.puuid = me.puuid;
    }
    const game = await lcu(app.client, 'GET', `/lol-match-history/v1/games/${job.gameId}`).catch(() => null);
    const mine = app.puuid ? (game?.participantIdentities || []).find((pi) => pi.player?.puuid === app.puuid) : null;
    if (mine) {
      const p = mine.player;
      riot = { gameName: p.gameName || null, tagLine: p.tagLine || null, summonerName: p.summonerName || null };
      const part = (game.participants || []).find((x) => x.participantId === mine.participantId);
      if (part?.championId) championId = part.championId;
    }
  }
  const players = (await replayApi('GET', '/liveclientdata/allgamedata').catch(() => null))?.allPlayers;
  const list = Array.isArray(players) ? players : [];
  const riotId = riot?.gameName && riot?.tagLine ? `${riot.gameName}#${riot.tagLine}` : null;
  const champOf = (p) => String(p.rawChampionName || '').replace(/^game_character_displayname_/, '') || null;
  const ddc = dd.champions[String(championId)];
  // Din spiller i replayet: Riot ID, ellers navnet, ellers den eneste med din champion.
  let me = riotId && list.find((p) => camKey(p.riotId || p.summonerName) === camKey(riotId));
  if (!me && riot?.gameName) { const same = list.filter((p) => camKey(p.riotIdGameName || String(p.riotId || '').split('#')[0]) === camKey(riot.gameName)); if (same.length === 1) [me] = same; }
  if (!me && ddc) { const same = list.filter((p) => camKey(champOf(p)) === camKey(ddc.id) || camKey(p.championName) === camKey(ddc.name)); if (same.length === 1) [me] = same; }
  const champs = [me && champOf(me), me?.championName, ddc?.id, ddc?.name].filter(Boolean);
  // Samme champion to gange (blind pick): så kan champion-navnet ikke skelne - kun dine navne bruges.
  const dup = champs.length && list.filter((p) => champs.some((c) => camKey(c) === camKey(champOf(p)) || camKey(c) === camKey(p.championName))).length > 1;
  const names = [me?.riotId || riotId, me?.riotIdGameName || riot?.gameName, me?.summonerName, riot?.summonerName].filter(Boolean);
  const candidates = [...new Set([...(dup ? [] : champs.slice(0, 1)), ...names.slice(0, 2)].filter(Boolean))];
  const expected = new Set([...names, ...(dup ? [] : champs)].map(camKey).filter(Boolean));
  return { candidates, expected, label: me?.championName || ddc?.name || (riot?.gameName ?? 'your champion') };
}
// Lås kameraet på din champion EFTER springet (et spring rydder valget) og bekræft det ved at læse /replay/render.
async function lockReplayCamera(job) {
  const who = await replayIdentity(job);
  if (!who.candidates.length) return { ok: false, why: 'your champion was not found in the game data' };
  const pause = Math.max(50, Math.round(REPLAY_POLL_MS / 2));
  const lockedNow = async () => {
    const r = await replayApi('GET', '/replay/render').catch(() => null);
    return r && r.cameraAttached === true && who.expected.has(camKey(r.selectionName)) ? r : null;
  };
  let last = null;
  for (let round = 0; round < REPLAY_CAMERA_ROUNDS; round++) {
    for (const name of who.candidates) {
      last = await replayApi('POST', '/replay/render', { selectionName: name, cameraAttached: true, cameraMode: 'top' }).catch((e) => ({ error: e.message }));
      await sleep(pause);
      const r = await lockedNow();
      if (!r) continue;
      // Hold øje et øjeblik: et spring der stadig falder på plads kan rydde valget igen.
      await sleep(pause);
      if (await lockedNow()) return { ok: true, name: r.selectionName, label: who.label };
    }
    await sleep(pause);
  }
  const got = last && !last.error ? `selectionName "${last.selectionName ?? ''}", cameraAttached ${last.cameraAttached}` : (last?.error || 'no response');
  return { ok: false, why: `tried ${who.candidates.join(', ')} - the game answered ${got}` };
}

async function runReplayJob(job, alreadyPlaying, jump) {
  const set = (step) => { job.step = step; broadcast(); };
  const fail = (msg) => { job.error = msg; log(`Replay: ${msg}`); broadcast(); };
  const busyNow = async () => REPLAY_BUSY[await lcu(app.client, 'GET', '/lol-gameflow/v1/gameflow-phase').catch(() => null)] || null;
  if (!alreadyPlaying) {
    // 1) Hent replayet (download), til klienten melder "watch".
    let posts = 0; let ready = false;
    for (let i = 0; i < REPLAY_DOWNLOAD_TRIES && !ready; i++) {
      if (i) await sleep(REPLAY_POLL_MS);
      if (!app.client) return fail('The League client closed.');
      if (i % 5 === 0) { const b = await busyNow(); if (b) return fail(`Stopped: ${b}`); }
      let meta;
      try { meta = await lcu(app.client, 'GET', `/lol-replays/v1/metadata/${job.gameId}`); } catch (e) { meta = e.status === 404 ? null : undefined; }
      const state = meta?.state;
      if (state === 'watch') { ready = true; break; }
      if (REPLAY_FAIL[state]) return fail(REPLAY_FAIL[state]);
      if (meta === null || state === 'download' || state === 'retryDownload') {
        if (posts < 3) {
          posts++;
          set('Downloading the replay from Riot...');
          await lcu(app.client, 'POST', `/lol-replays/v1/rofls/${job.gameId}/download`, { componentType: REPLAY_COMPONENT });
        }
        continue;
      }
      if (state === 'downloading') {
        const p = meta.downloadProgress;
        set(`Downloading the replay...${typeof p === 'number' && p >= 0 && p <= 100 ? ` ${p}%` : ''}`);
      } else if (meta) set('The client is checking the replay...');
    }
    if (!ready) return fail('The client did not get the replay ready within 2 minutes. The game may be too old, or Riot does not have the replay.');
    const b = await busyNow();
    if (b) return fail(`Stopped: ${b}`);
    // 2) Start replayet i spillet.
    set('Starting the replay in League...');
    await lcu(app.client, 'POST', `/lol-replays/v1/rofls/${job.gameId}/watch`, { componentType: REPLAY_COMPONENT });
    app.replayWatching = true;
    app.replayCurrent = job.gameId;
    log(`Replay: game ${job.gameId} started${jump ? ` - jumping to ${mmss(job.target)}` : ''}.`);
  }
  if (!jump) {
    job.done = true;
    return set(`The replay is starting. Skip to ${mmss(job.target)} yourself (${REPLAY_LEAD_SEC} sec before ${mmss(job.t)}) - or turn on "Replay jump" and the app jumps for you.`);
  }
  // 3) Vent på Replay API'et (spillet indlæser replayet), og sæt tiden.
  set('Waiting for the replay to load...');
  let pb = null;
  for (let i = 0; i < REPLAY_LOAD_TRIES && !pb; i++) {
    if (i) await sleep(REPLAY_POLL_MS);
    if (!(await replayApi('GET', '/replay/game').catch(() => null))) continue;
    const x = await replayApi('GET', '/replay/playback').catch(() => null);
    if (x && typeof x.length === 'number' && x.length > 0) pb = x;
  }
  if (!pb) return fail(`The replay started, but the Replay API did not respond within 3 minutes. Is "EnableReplayApi=1" still in game.cfg? Skip to ${mmss(job.target)} yourself.`);
  const target = Math.min(job.target, Math.floor(pb.length));
  for (let k = 0; k < 3; k++) {
    await replayApi('POST', '/replay/playback', { time: target, paused: false }).catch(() => null);
    for (let i = 0; i < 5; i++) {
      await sleep(REPLAY_POLL_MS);
      const now = await replayApi('GET', '/replay/playback').catch(() => null);
      if (now && !now.seeking && typeof now.time === 'number' && now.time >= target - 5 && now.time <= target + 30) {
        log(`Replay: at ${mmss(target)}.`);
        const at = `The replay is at ${mmss(target)} - ${REPLAY_LEAD_SEC} sec before ${mmss(job.t)}.`;
        set(`${at} Locking the camera on your champion...`);
        const lock = await lockReplayCamera(job).catch((e) => ({ ok: false, why: e.message }));
        job.camera = lock.ok ? 'locked' : 'failed';
        job.done = true;
        log(lock.ok ? `Replay: the camera follows ${lock.name}.` : `Replay: the camera could not be locked (${lock.why}).`);
        return set(lock.ok ? `${at} The camera follows ${lock.label}.` : `${at} ${REPLAY_CAMERA_FAIL}`);
      }
    }
  }
  return fail(`The replay is running, but the game did not confirm the jump to ${mmss(target)}. Skip to ${mmss(target)} yourself.`);
}

// Kører et replay lige nu? (Så live-løkken ikke tager replayet for en kamp.) Kun når der ikke allerede er en kamp.
async function replayRunning() {
  if (app.live) return false;
  if (app.replayWatching) return true;
  if (!app.client) return false;
  if (Date.now() - (app.replayCheckAt || 0) < 10000) return Boolean(app.replayCheckHit);
  app.replayCheckAt = Date.now();
  const c = await lcu(app.client, 'GET', '/lol-replays/v1/configuration').catch(() => null);
  app.replayCheckHit = Boolean(c?.isPlayingReplay);
  return app.replayCheckHit;
}

// ---------- Klip og replay ved coachens råd ----------
// OBS-klip gemmes med kamptiden fra live-API'et (deathLog), dødsfald i gennemgangen med timelinens tid. I Tobias'
// rigtige kampe lå de to højst 1 sek. fra hinanden. To af dine dødsfald ligger altid mindst 10 sek. fra hinanden
// (laveste dødstid, League Wiki: https://wiki.leagueoflegends.com/en-us/Death), så 5 sek. kan ikke ramme et andet dødsfald.
const CLIP_MATCH_SEC = 5;
function clipAt(g, t) {
  const d = gameClips(g).filter((x) => x.t != null && Math.abs(x.t - t) <= CLIP_MATCH_SEC)
    .sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  return d ? { file: d.file, name: path.basename(d.file) } : null;
}
const capFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
// Øjeblikkene i en kamp, som et råd handler om (med tid): dødsfaldene for dødsråd, de store monstre du ikke var ved osv.
function adviceMoments(a, g) {
  const r = g.review;
  if (!r || !(r.v >= 4)) return [];
  const killer = (d) => (d.killer ? dd.champions[d.killer]?.name || d.killer : null);
  const death = (d, what) => ({ t: d.t, what, killer: killer(d), clip: clipAt(g, d.t) });
  const deaths = Array.isArray(r.deaths) ? r.deaths : [];
  switch (a.key) {
    case 'objDeath': {
      const takes = epicTakes(r, EPIC_MONSTERS);
      return objDeaths(r).map((d) => {
        const o = takes.find((x) => !x.mine && x.t >= d.t && x.t <= d.t + d.dead);
        return death(d, `Died ${mmss(d.t)}${o ? ` - enemy took ${OBJECTIVE_NAMES[o.k] || o.k} ${mmss(o.t)} while you were dead` : ''}`);
      });
    }
    case 'outnumbered': return deaths.filter((d) => d.n >= 2).map((d) => death(d, `Died ${mmss(d.t)} vs ${d.n}`));
    case 'sideAlone': return deaths.filter((d) => d.alone).map((d) => death(d, `Died ${mmss(d.t)} alone in ${d.zone === 'Top' ? 'top' : 'bot'} lane`));
    case 'dragon':
    case 'topside':
      return epicTakes(r, a.key === 'dragon' ? ['DRAGON'] : TOPSIDE).filter((o) => !o.near)
        .map((o) => ({ t: o.t, what: `${capFirst(OBJECTIVE_NAMES[o.k] || o.k)} ${mmss(o.t)} without you - ${o.mine ? 'your team' : 'the enemy'} took it`, killer: null, clip: null }));
    case 'behindGank':
      return (behindGanks(r) || []).map((x) => ({ t: x.t, what: `Gank ${x.lane} ${mmss(x.t)} - lane was ${gnum(-x.lg)} g behind`, killer: null, clip: null }));
    case 'freeObj':
      return (freeEpics(r) || []).map((o) => ({ t: o.t, what: `Enemy took ${OBJECTIVE_NAMES[o.k] || o.k} ${mmss(o.t)} - your team got nothing meanwhile`, killer: null, clip: null }));
    case 'planGank':
      return (r.ganks || []).filter((x) => g.jgPlan?.play && !g.jgPlan.play.includes(x.lane)).map((x) => ({ t: x.t, what: `Gank ${x.lane} ${mmss(x.t)} - the plan said ${g.jgPlan.play.join(' and ').toLowerCase()}`, killer: null, clip: null }));
    case 'gank':
      return (r.ganks || []).filter((x) => x.died).map((x) => {
        const d = deaths.find((y) => y.t >= x.t && y.t <= x.t + GANK_FIGHT_SEC);
        return { t: x.t, what: `Gank ${x.lane} ${mmss(x.t)} - you died ${d ? mmss(d.t) : 'right after'}`, killer: d ? killer(d) : null, clip: d ? clipAt(g, d.t) : null };
      });
    default: return [];
  }
}
const momentView = (m, g) => ({ ...m, gameId: g.gameId || null, date: g.date, champion: g.champion });
// Kortet: klip af rådets øjeblikke på tværs af kampene (nyeste først), og ellers replay-knapper fra den nyeste kamp der kan ses.
function adviceMedia(a, games) {
  const clips = []; let replay = null;
  for (const g of games) {
    const ms = adviceMoments(a, g);
    for (const m of ms) if (m.clip && clips.length < 10) clips.push(momentView(m, g));
    const open = ms.filter((m) => !m.clip);
    if (!replay && open.length && g.gameId) {
      const rp = replayFor(g);
      if (rp.ok) replay = { ...rp, date: g.date, champion: g.champion, result: g.result || null, moments: open.slice(0, 3).map((m) => momentView(m, g)) };
    }
  }
  return { clips, replay };
}

// ---------- Din champion-pulje ----------
// Pr. rolle: win rate, kampe og form pr. champion (history.json - rollen kommer fra live-API'et), de champions du
// vinder mest med, hvor mange forskellige champions du har spillet i rollen, og mastery fra klienten. Klientens
// kamphistorik (history.recent) har ingen pålidelig rolle (se README), så den vises samlet for alle roller.
// Kilde (docs/research-low-elo.md, punkt 4, dobbelttjekket): iTero - win rate krydser 50 % ved ca. 12.000 mastery
// = ca. 20 kampe på en champion, og ligger omkring 44 % under 10.000. (Do et al. står også i researchen, men er ikke
// dobbelttjekket - derfor vises ingen tal derfra.)
const POOL_FEW = 20;     // under iTeros ca. 20 kampe står "få kampe"
const POOL_SPREAD = 20;  // spredning: forskellige champions i dine sidste 20 kampe i rollen
const POOL_FORM = 5;     // form: dine sidste 5 kampe på championen
const POOL_SOURCES = [
  { name: 'iTero (1M+ solo queue games around Gold, patch 13.7): win rate crosses 50% at about 12,000 mastery points = about 20 games on a champion; below 10,000 it sits around 44%', url: MASTERY_URL },
];
// Rangering: nederste grænse af et 95 %-interval for din win rate (Wilson) - så 1 af 1 ikke slår 9 af 15.
function wilsonLow(w, n, z = 1.96) {
  if (!n) return 0;
  const p = w / n;
  return (p + z * z / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / (1 + z * z / n);
}
function poolRoles() {
  const roles = new Map();
  for (const g of srGames()) {
    if (!knownResult(g) || !POSITIONS.includes(g.position) || !g.championId) continue;
    if (!roles.has(g.position)) roles.set(g.position, []);
    roles.get(g.position).push(g);
  }
  return [...roles].map(([role, gs]) => {
    const by = new Map();
    for (const g of gs) {
      const x = by.get(g.championId) || { id: g.championId, games: 0, wins: 0, form: [] };
      x.games++;
      if (g.result === 'Sejr') x.wins++;
      if (x.form.length < POOL_FORM) x.form.push(g.result === 'Sejr');
      by.set(g.championId, x);
    }
    const list = [...by.values()].map((x) => ({ ...x, low: wilsonLow(x.wins, x.games) })).sort((a, b) => b.low - a.low || b.games - a.games);
    const last = gs.slice(0, POOL_SPREAD);
    const n = new Map();
    for (const g of last) n.set(g.championId, (n.get(g.championId) || 0) + 1);
    const top2 = new Set([...n].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([id]) => id));
    const inTop = last.filter((g) => top2.has(g.championId)); const rest = last.filter((g) => !top2.has(g.championId));
    return { role, games: gs.length, list, last: last.length, distinct: n.size, inTop: { games: inTop.length, wins: winsOf(inTop) }, rest: { games: rest.length, wins: winsOf(rest) } };
  }).sort((a, b) => b.games - a.games);
}
const masteryOf = (id) => app.mastery?.get(Number(id)) || null;
function championPoolView() {
  if (!app.cfg.championPool) return null;
  const roles = poolRoles();
  const recent = history.recent.filter((x) => x.champ);
  const byChamp = new Map();
  for (const x of recent) { const c = byChamp.get(x.champ) || { id: x.champ, games: 0, wins: 0 }; c.games++; if (x.win) c.wins++; byChamp.set(x.champ, c); }
  if (!roles.length && !recent.length) return null;
  return {
    few: POOL_FEW,
    roles: roles.map((r) => ({
      role: r.role, games: r.games, last: r.last, distinct: r.distinct,
      topVsRest: r.rest.games >= 3 && r.inTop.games >= 3
        ? `Your 2 most played ${r.role} champions: ${r.inTop.wins} of ${r.inTop.games} wins - all others: ${r.rest.wins} of ${r.rest.games}` : null,
      best: r.list.filter((x) => x.wins > 0).slice(0, 3).map((x) => x.id),
      champions: r.list.map((x) => ({ ...champView(x.id), games: x.games, wins: x.wins, form: x.form, few: x.games < POOL_FEW, mastery: masteryOf(x.id) })),
    })),
    client: recent.length ? { games: recent.length, distinct: byChamp.size,
      champions: [...byChamp.values()].sort((a, b) => b.games - a.games).slice(0, 8).map((c) => ({ ...champView(c.id), games: c.games, wins: c.wins })) } : null,
    masteryKnown: Boolean(app.mastery),
    sources: POOL_SOURCES,
    research: RESEARCH_URL,
  };
}
// Champion select: én linje for den champion du hover/har låst i din rolle.
function poolPick(championId, position) {
  if (!app.cfg.championPool || !(championId > 0)) return null;
  const name = dd.champions[championId]?.name || `Champion ${championId}`;
  const m = masteryOf(championId);
  const mastery = m?.points != null ? `${gnum(m.points)} mastery points` : null;
  const roles = poolRoles();
  const elsewhere = srGames().filter((g) => g.championId === championId && knownResult(g) && g.position !== position).length;
  const clientGames = history.recent.filter((x) => x.champ === championId).length;
  const r = position ? roles.find((x) => x.role === position) : null;
  const me = r?.list.find((x) => x.id === championId);
  if (!position) return null;
  if (!me) {
    return { championId, isNew: true, text: `New champion for you: 0 games as ${position}`,
      extra: [mastery, elsewhere ? `${elsewhere} games in other roles` : null, clientGames ? `${clientGames} in the client's match history (all roles)` : null].filter(Boolean).join(' · ') || null };
  }
  const best = r.list.filter((x) => x.wins > 0)[0];
  const isBest = best && best.id === championId;
  const text = isBest ? `${name}: your best ${position} champion (${me.wins} of ${me.games})`
    : `${name}: ${me.wins} of ${me.games} in ${position} - #${r.list.indexOf(me) + 1} of your ${r.list.length} ${position} champions` +
      (best ? ` (best: ${dd.champions[best.id]?.name || best.id} ${best.wins} of ${best.games})` : '');
  return { championId, isBest: Boolean(isBest), few: me.games < POOL_FEW, text,
    extra: [me.games < POOL_FEW ? `few games (under ${POOL_FEW})` : null, mastery].filter(Boolean).join(' · ') || null };
}

// ---------- Opdateringer ----------

const VERSION = '1.53.0';
const UPDATE_URL = process.env.LOL_HELPER_UPDATE_URL || 'https://api.github.com/repos/tvg-invest/lol-rune-helper/releases/latest';
const UPDATE_ASSET = { win32: 'LoL-Rune-Helper.exe', darwin: 'LoL-Rune-Helper-mac' }[process.platform];

const newer = (a, b) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

// Status for opdateringstjek (vises i vinduet): hvornår og om det lykkedes.
const updateCheck = { at: 0, ok: null, error: null };

// Tjek igen hvis sidste tjek er mere end `maxAgeMs` gammelt (fx når vinduet åbnes).
function checkUpdateIfStale(maxAgeMs) {
  if (app.cfg.autoUpdate && Date.now() - updateCheck.at > maxAgeMs) checkUpdate();
}

async function checkUpdate() {
  updateCheck.at = Date.now();
  try {
    const rel = await getJson(UPDATE_URL);
    updateCheck.ok = true;
    updateCheck.error = null;
    const latest = String(rel.tag_name || '').replace(/^v/, '');
    const asset = (rel.assets || []).find((a) => a.name === UPDATE_ASSET);
    if (latest && newer(latest, VERSION) && asset) {
      if (app.update?.version !== latest) log(`New version ${latest} is ready - click "Update now" in the window.`);
      // GitHub giver størrelse og sha256 ("digest": "sha256:...") for hvert asset - tjekkes før filen startes.
      app.update = {
        version: latest,
        url: asset.browser_download_url,
        size: Number(asset.size) || null,
        sha256: /^sha256:([a-f0-9]{64})$/i.exec(asset.digest || '')?.[1]?.toLowerCase() || null,
        notes: String(rel.body || '').slice(0, 600),
      };
    }
  } catch (e) {
    // Ingen udgivelse eller intet net: prøv igen senere (vises i vinduet, så det ikke fejler i stilhed).
    updateCheck.ok = false;
    updateCheck.error = e.message;
  }
  broadcast();
}

// Kører programmet fra en zip-fil (Stifinder/7-Zip/WinRAR pakker det ud i en midlertidig mappe)?
// Så forsvinder config, opdatering og autostart, når den midlertidige mappe ryddes.
const RUNS_FROM_ZIP = /[\\/](Temp\d+_[^\\/]+\.zip|7zO[0-9a-f]+|Rar\$[^\\/]*)([\\/]|$)/i.test(APP_DIR);
const ZIP_HINT = 'The app is running from inside the zip file. Extract the zip file first (right-click -> Extract All) and start it from there.';

let updateRunning = false;
const UPDATE_PIDFILE = path.join(APP_DIR, 'update.pid'); // den nye version skriver sit pid her (Windows: startes via cmd)

// Gem fejlen, så den kan ses i vinduet (opdateringslinjen), ikke kun i loggen.
function updateFailed(e) {
  if (app.update) app.update.error = e.message;
  updateCheck.ok = false;
  updateCheck.error = `Update failed: ${e.message}`;
  log(`Error: update failed: ${e.message}`);
}

async function applyUpdate() {
  if (!IS_SEA) throw new Error('Running from source code - pull the new code instead');
  if (RUNS_FROM_ZIP) throw new Error(ZIP_HINT);
  if (!app.update?.url) throw new Error('No update available');
  if (updateRunning) throw Object.assign(new Error('The update is already running'), { busy: true });
  updateRunning = true;
  if (app.update) app.update.error = null;
  try {
    await installUpdate();
  } finally {
    updateRunning = false;
  }
}

async function installUpdate() {
  const { version, url, size, sha256 } = app.update;
  log(`Downloading version ${version}...`);
  const res = await fetch(url, { headers: { 'User-Agent': 'lol-rune-helper' }, signal: AbortSignal.timeout(300000) });
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 10 * 1024 * 1024) throw new Error('The file is too small - aborting');
  if (size && buf.length !== size) throw new Error(`The file has the wrong size (${buf.length} instead of ${size} bytes) - aborting`);
  if (sha256) {
    const got = createHash('sha256').update(buf).digest('hex');
    if (got !== sha256) throw new Error('The file checksum (sha256) does not match the release - aborting');
  }
  if (process.platform === 'win32' && buf.subarray(0, 2).toString('latin1') !== 'MZ') throw new Error('The file is not a Windows program - aborting');
  const exe = process.execPath;
  const exeNew = `${exe}.new`;
  const exeOld = `${exe}.old`;
  // En kørende fil kan omdøbes (også på Windows) men ikke overskrives: gem den gamle som .old.
  try {
    fs.writeFileSync(exeNew, buf, { mode: 0o755 });
    fs.rmSync(exeOld, { force: true });
    fs.renameSync(exe, exeOld);
    try {
      fs.renameSync(exeNew, exe);
    } catch (e) {
      fs.renameSync(exeOld, exe); // fx antivirus der holder den nye fil - behold den gamle
      throw e;
    }
  } finally {
    fs.rmSync(exeNew, { force: true }); // ingen 87 MB-rest, hvis et trin fejlede
  }
  const rollback = () => {
    // Slet aldrig programfilen, hvis der ikke er en backup at lægge tilbage.
    if (!fs.existsSync(exeOld)) {
      log(`Could not restore the old version: ${path.basename(exeOld)} does not exist - keeping the current file`);
      return;
    }
    try { fs.rmSync(exe, { force: true }); fs.renameSync(exeOld, exe); } catch (e) { log(`Could not restore the old version: ${e.message}`); }
  };

  // Start den nye version. Den venter selv på, at porten bliver ledig.
  fs.rmSync(UPDATE_PIDFILE, { force: true });
  let child;
  if (process.platform === 'win32') {
    // Via "start", så den nye version får sit eget (minimerede) konsolvindue med loggen.
    // Et detached barn startet direkte har ingen konsol, og man kan hverken se eller lukke det.
    child = spawn('cmd.exe', ['/c', 'start', '', '/min', exe, '--updated'], { cwd: APP_DIR, detached: true, stdio: 'ignore', windowsHide: true, env: process.env });
  } else {
    let logFd = 'ignore';
    try { logFd = fs.openSync(path.join(APP_DIR, 'lol-helper.log'), 'a'); } catch {}
    child = spawn(exe, ['--updated'], { cwd: APP_DIR, detached: true, stdio: ['ignore', logFd, logFd], env: process.env });
    if (typeof logFd === 'number') fs.closeSync(logFd);
  }
  const started = await new Promise((resolve) => {
    child.once('spawn', () => resolve(true));
    child.once('error', () => resolve(false));
  });
  if (!started) {
    rollback();
    throw new Error('The new version could not start - keeping the old one');
  }
  child.unref();
  let childExited = false;
  if (process.platform !== 'win32') child.once('exit', () => { childExited = true; });

  // Frigør porten og vent på, at den nye version svarer. Kommer den ikke op, rulles tilbage.
  log(`Starting version ${version}...`);
  const port = app.server.address().port;
  for (const client of sseClients) client.end();
  await new Promise((resolve) => { app.server.close(() => resolve()); app.server.closeAllConnections(); });
  const deadline = Date.now() + (Number(process.env.LOL_HELPER_UPDATE_WAIT_MS) || 90000);
  let healthy = false;
  while (!healthy && !childExited && Date.now() < deadline) {
    await sleep(500);
    try {
      const s = await fetch(`http://127.0.0.1:${port}/state`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json());
      // Sund = den nye version svarer OG har hentet Data Dragon (vinduet starter før data er hentet).
      healthy = Boolean(s && s.ddVersion && s.pid !== process.pid);
    } catch {}
  }
  if (healthy) {
    console.log(`[${time()}] Version ${version} is running - closing the old one.`);
    setTimeout(() => process.exit(0), 100);
    return;
  }

  // Den nye version kom ikke op: stop den, læg den gamle fil tilbage og fortsæt med den gamle.
  let newPid = process.platform === 'win32' ? null : child.pid;
  try { newPid = Number(fs.readFileSync(UPDATE_PIDFILE, 'utf8')) || newPid; } catch {}
  if (newPid && pidAlive(newPid)) {
    try { process.kill(newPid); } catch {}
    for (let i = 0; i < 20 && pidAlive(newPid); i++) await sleep(250); // Windows: filen er låst, til processen er væk
  }
  fs.rmSync(UPDATE_PIDFILE, { force: true });
  rollback();
  await new Promise((resolve) => {
    app.server.once('error', (e) => { log(`Could not reopen the window: ${e.message}`); resolve(); });
    app.server.listen(port, app.remote.enabled ? '0.0.0.0' : '127.0.0.1', resolve);
  });
  claimInstanceLock(app.cfg.port, port);
  throw new Error(`version ${version} did not start correctly${childExited ? ' (closed immediately)' : ''} - keeping ${VERSION}`);
}

// ---------- Live i kampen ----------
// Bruger kun det spilleren selv kan se (TAB-scoreboard, kill-feed, eget guld) - jf. Riots regler
// giver vi 2-3 begrundede forslag i stedet for at bestemme for spilleren.

const LIVE_POSITION = { TOP: 'TOP', JUNGLE: 'JUNGLE', MIDDLE: 'MID', BOTTOM: 'ADC', UTILITY: 'SUPPORT' };
const OBJECTIVES = { DragonKill: 'dragons', BaronKill: 'barons', HeraldKill: 'heralds' };

const playerName = (p) => p.riotId || p.summonerName || '';
const shortName = (p) => p.riotIdGameName || playerName(p).split('#')[0];

function championOf(p) {
  const raw = /game_character_displayname_(.+)$/.exec(p.rawChampionName || '')?.[1];
  const key = (raw && dd.championKeyById[raw.toLowerCase()])
    || Object.values(dd.champions).find((c) => c.name === p.championName)?.key;
  return key ? dd.champions[key] : null;
}

// Støvler: Boots-tag eller bygget af støvler (fx Gunmetal Greaves uden Boots-tag) - se loadStaticData.
const isBoots = (it) => Boolean(it && (it.boots || it.tags.includes('Boots')));
const isCompleted = (it) => it && !it.tags.includes('Consumable') && !it.tags.includes('Trinket') &&
  (isBoots(it) ? it.depth >= 2 : it.into.length === 0 && it.gold >= 1500);
// Navngivne passiver på dine færdige items: et item med samme passiv (fx to Hydra-items med "Cleave") virker ikke sammen.
const ownedPassivesOf = (ownedIds) => new Set(ownedIds.filter((id) => isCompleted(dd.items[id])).flatMap((id) => dd.items[id].passives));

// Skadetype ud fra de items de faktisk har købt (fanger fx AP Shaco); ellers championens profil.
function damageProfile(champ, itemIds) {
  let ad = 0;
  let ap = 0;
  for (const id of itemIds) {
    const it = dd.items[id];
    if (!it) continue;
    const phys = it.stats.FlatPhysicalDamageMod > 0 || it.tags.includes('CriticalStrike');
    const magic = it.stats.FlatMagicDamageMod > 0;
    if (phys && magic) { ad += it.gold / 2; ap += it.gold / 2; } else if (phys) ad += it.gold; else if (magic) ap += it.gold;
  }
  if (ad + ap >= 2500) return { ad: ad / (ad + ap), ap: ap / (ad + ap) };
  const total = (champ?.info.attack || 5) + (champ?.info.magic || 5);
  return { ad: (champ?.info.attack || 5) / total, ap: (champ?.info.magic || 5) / total };
}

function livePlayer(p) {
  const champ = championOf(p);
  const itemIds = [];
  for (const i of p.items || []) for (let n = 0; n < (i.count || 1); n++) itemIds.push(String(i.itemID));
  const itemGold = itemIds.reduce((sum, id) => sum + (dd.items[id]?.gold || 0), 0);
  const s = p.scores || {};
  return {
    key: playerName(p),
    name: shortName(p),
    // Alle navneformer kill-feedet kan bruge (isPlayer): Riot ID, spilnavn, summonerName og championnavnet.
    aliases: [p.riotId, p.riotIdGameName, p.summonerName, p.riotIdGameName && p.riotIdTagLine ? `${p.riotIdGameName}#${p.riotIdTagLine}` : null,
      p.championName].filter(Boolean),
    // Riot ID til spejder-opslaget (gameName#tagLine).
    riot: { gameName: p.riotIdGameName || playerName(p).split('#')[0] || null, tagLine: p.riotIdTagLine || playerName(p).split('#')[1] || null },
    isBot: Boolean(p.isBot),
    champ,
    team: p.team,
    position: p.position || '',
    hasSmite: Object.values(p.summonerSpells || {}).some((s) => /smite/i.test(`${s?.rawDisplayName || ''} ${s?.displayName || ''}`)),
    level: p.level || 1,
    kills: s.kills || 0,
    deaths: s.deaths || 0,
    assists: s.assists || 0,
    cs: s.creepScore || 0,
    wardScore: Number(s.wardScore) || 0,
    isDead: Boolean(p.isDead),
    respawn: Number(p.respawnTimer) || 0, // sekunder til du er i live igen (live-API'et)
    itemIds,
    itemGold,
    // Optagede inventory-pladser (0-5; plads 6 er trinket). En stak potions fylder én plads.
    slotsUsed: (p.items || []).filter((i) => (typeof i.slot === 'number' ? i.slot < 6 : !dd.items[String(i.itemID)]?.tags.includes('Trinket'))).length,
    dmg: damageProfile(champ, itemIds),
    armor: itemIds.reduce((sum, id) => sum + (dd.items[id]?.stats.FlatArmorMod || 0), 0),
    mr: itemIds.reduce((sum, id) => sum + (dd.items[id]?.stats.FlatSpellBlockMod || 0), 0),
    // Kun færdige items: Doran's Blade/Bow, Vampiric Scepter og elixirer gør ikke en champion til healer.
    healing: HEALERS.has(champ?.id) || itemIds.some((id) => isCompleted(dd.items[id]) && dd.items[id].tags.some((t) => t === 'LifeSteal' || t === 'SpellVamp')),
  };
}

// Pris tilbage når de dele du allerede ejer trækkes fra (hver ejet del tælles én gang).
// Returnerer også hvilke ejede dele der indgår, så vi ved om du er i gang med itemet.
function remainingCost(id, ownedIds) {
  const owned = [...ownedIds];
  const used = [];
  let cost = dd.items[id]?.gold || 0;
  // Ejer du en del, trækkes hele dens pris fra; ellers kigges på dens egne dele.
  const take = (x) => {
    for (const c of dd.items[x]?.from || []) {
      const i = owned.indexOf(c);
      if (i !== -1) { owned.splice(i, 1); used.push(c); cost -= dd.items[c].gold; } else take(c);
    }
  };
  take(id);
  return { cost: Math.max(0, cost), used };
}

// Dele for mindst så meget guld betyder at du er i gang med itemet (en enkelt Amplifying Tome gør ikke).
const IN_PROGRESS_GOLD = 700;

// Starter-items man sælger for at få plads: Doran's Shield/Blade/Ring/Bow/Helm, Dark Seal, Cull.
const SELLABLE_STARTERS = new Set(['1054', '1055', '1056', '1082', '1083', '1086', '1120']);
const ELIXIR = { ad: '2140', ap: '2139', tank: '2138' }; // Wrath, Sorcery, Iron (500 g, fylder ingen plads)

// Hvor mange i buildet der køber hvert item (core-kombinationer lægges sammen, ellers højeste andel).
function buildPopularity(build) {
  const pop = new Map();
  for (const c of build?.core_items || []) for (const id of c.ids) pop.set(String(id), (pop.get(String(id)) || 0) + (c.pick_rate || 0));
  for (const x of build?.last_items || []) { const id = String(x.ids[0]); pop.set(id, Math.max(pop.get(id) || 0, x.pick_rate || 0)); }
  for (const x of build?.boots || []) { const id = String(x.ids[0]); pop.set(id, Math.max(pop.get(id) || 0, x.pick_rate || 0)); }
  return pop;
}

// Det der kan sælges for at få en ledig plads (billigste først): starter-items og forbrug i tasken
// (potions, Control Ward). Dark Seal tæller ikke med, når dit build går videre til Mejai's.
function sellableIds(ownedIds, pop) {
  const buildingMejais = (pop.get('3041') || 0) >= 0.05;
  return [...new Set(ownedIds)]
    .filter((id) => {
      const it = dd.items[id];
      if (!it || (id === '1082' && buildingMejais)) return false;
      return SELLABLE_STARTERS.has(id) || (it.tags.includes('Consumable') && !it.tags.includes('Trinket'));
    })
    .sort((a, b) => dd.items[a].sell - dd.items[b].sell);
}

// Fuldt build: 6 færdige items, eller 5 + en plads du ikke kan sælge dig ud af (fx jungle-pet).
const isFullBuild = (completed, slotsUsed, sellable) => completed >= 6 || (completed >= 5 && slotsUsed >= 6 && !sellable.length);

// Inventory-overblik: pladser, fuldt build og elixir der passer til dig (ved fuldt build).
function inventoryInfo(me, gold, mapNumber, gameTime = 0, build = null, enemyIds = []) {
  const completed = me.itemIds.filter((id) => isCompleted(dd.items[id]));
  const slotsUsed = me.slotsUsed ?? me.itemIds.length;
  const full = isFullBuild(completed.length, slotsUsed, sellableIds(me.itemIds, buildPopularity(build)));
  const onMap = (id) => dd.items[id] && dd.items[id].maps[mapNumber] !== false;
  // Påmindelse om støvler: ingen færdige støvler efter 10 min -> de støvler item settet valgte (samme valg som i champion select).
  const hasBoots = completed.some((id) => isBoots(dd.items[id]));
  const enemy = app.cfg.adaptToEnemies && enemyIds.length ? analyzeEnemies(enemyIds) : null;
  const chosen = build ? chooseBoots(build, enemy, app.cfg).boots[0] : null;
  const bootsId = chosen != null ? String(chosen) : null;
  const bootsTip = !full && !hasBoots && gameTime >= 600 && bootsId && onMap(bootsId)
    ? { id: bootsId, cost: remainingCost(bootsId, me.itemIds).cost, minutes: Math.floor(gameTime / 60) }
    : null;
  // Påmindelse om Control Ward (75 g): efter 5 min, når du har plads og ingen har (findes ikke i ARAM/Arena).
  const ward = dd.items['2055'];
  const wardTip = onMap('2055') && !full && gameTime >= 300 && slotsUsed < 6
    && !me.itemIds.includes('2055') && gold >= ward.gold;
  const kind = me.champ?.tags?.[0] === 'Tank' ? 'tank' : me.dmg.ad >= 0.5 ? 'ad' : 'ap';
  const elixirId = ELIXIR[kind];
  const elixirOk = full && onMap(elixirId);
  return {
    slotsUsed: Math.min(6, slotsUsed),
    completed: completed.length,
    full,
    elixir: elixirOk ? { id: elixirId, cost: dd.items[elixirId].gold, canAfford: dd.items[elixirId].gold <= gold } : null,
    wardTip: wardTip ? { id: '2055', cost: ward.gold } : null,
    bootsTip: bootsTip && { ...bootsTip, canAfford: bootsTip.cost <= gold },
  };
}

// Den mest værdifulde del du har råd til nu - prisen er hvad delen koster dig (ejede under-dele trukket fra).
function affordablePart(id, ownedIds, gold) {
  const owned = [...ownedIds];
  const parts = [];
  // Som remainingCost: en del du ejer (inkl. dens under-dele) er allerede betalt og foreslås ikke.
  const walk = (x) => {
    for (const c of dd.items[x]?.from || []) {
      const i = owned.indexOf(c);
      if (i !== -1) { owned.splice(i, 1); continue; }
      parts.push(c);
      walk(c);
    }
  };
  walk(id);
  return parts
    .filter((p) => dd.items[p])
    .map((p) => ({ id: p, cost: remainingCost(p, ownedIds).cost }))
    .filter((p) => p.cost <= gold)
    // Størst værdi først; ved samme værdi den du allerede har en under-del til (fx Aether Wisp med en Tome).
    .sort((a, b) => (dd.items[b.id].gold - dd.items[a.id].gold) || (a.cost - b.cost))[0] || null;
}

function threatOf(p) {
  return p.itemGold + p.kills * 300 + p.assists * 100 + p.level * 150 - p.deaths * 100;
}

// Næste evne efter buildets skill-rækkefølge: den første i rækkefølgen du ligger bagud på
// (så den også giver mening, hvis du har afveget fra rækkefølgen tidligere).
function nextSkill(order, levels) {
  const target = { Q: 0, W: 0, E: 0, R: 0 };
  for (const s of order) {
    if (!(s in target)) continue;
    target[s]++;
    if (target[s] > levels[s]) return s;
  }
  return null;
}

function skillHint(activePlayer, build) {
  const abilities = activePlayer?.abilities || {};
  const levels = { Q: 0, W: 0, E: 0, R: 0 };
  for (const k of Object.keys(levels)) levels[k] = abilities[k]?.abilityLevel || 0;
  const spent = levels.Q + levels.W + levels.E + levels.R;
  const unspent = Math.max(0, (activePlayer?.level || 0) - spent);
  const order = build?.skills?.[0]?.order || [];
  return {
    levels,
    unspent,
    next: unspent > 0 ? nextSkill(order, levels) : null,
    names: Object.fromEntries(Object.keys(levels).map((k) => [k, abilities[k]?.displayName || k])),
    max: build?.skill_masteries?.[0]?.ids || [],
  };
}

function analyzeLive(data, build) {
  const all = (data.allPlayers || []).map(livePlayer);
  const activeName = data.activePlayer?.riotId || data.activePlayer?.summonerName || '';
  const me = all.find((p) => p.key === activeName) || all.find((p) => activeName && activeName.split('#')[0] === p.name);
  if (!me) return null;
  const allies = all.filter((p) => p.team === me.team);
  const enemies = all.filter((p) => p.team !== me.team);
  const gold = Math.floor(data.activePlayer?.currentGold || 0);

  // Objectives fra kill-feedet
  const teamOf = new Map();
  for (const p of data.allPlayers || []) for (const n of [playerName(p), shortName(p), p.summonerName]) if (n) teamOf.set(n, p.team);
  const score = { ORDER: { dragons: 0, barons: 0, heralds: 0, turrets: 0 }, CHAOS: { dragons: 0, barons: 0, heralds: 0, turrets: 0 } };
  for (const e of data.events?.Events || []) {
    if (OBJECTIVES[e.EventName]) {
      const team = teamOf.get(e.KillerName);
      if (team && score[team]) score[team][OBJECTIVES[e.EventName]]++;
    } else if (e.EventName === 'TurretKilled') {
      // Tårnet tilhører ejeren, så det andet hold får point.
      const owner = parseBuilding(e.TurretKilled)?.owner;
      if (owner) score[owner === 'ORDER' ? 'CHAOS' : 'ORDER'].turrets++;
    }
  }

  // Modstanderne
  const threats = enemies.map((p) => ({ p, t: threatOf(p) }));
  const avgThreat = threats.reduce((s, x) => s + x.t, 0) / (threats.length || 1);
  const fed = threats
    .filter(({ p, t }) => (p.kills - p.deaths >= 3 && p.kills >= 4) || (t >= avgThreat * 1.4 && p.kills >= 3))
    .sort((a, b) => b.t - a.t).map((x) => x.p);
  const totalThreat = threats.reduce((s, x) => s + Math.max(x.t, 1), 0) || 1;
  const adShare = threats.reduce((s, x) => s + Math.max(x.t, 1) * x.p.dmg.ad, 0) / totalThreat;
  const apShare = 1 - adShare;
  const armorStackers = enemies.filter((p) => p.armor >= 40);
  const mrStackers = enemies.filter((p) => p.mr >= 40);
  const healers = enemies.filter((p) => p.healing);
  // Pen-items først når mindst 2 stacker forsvar, eller én stacker meget (én tank med ét item er normalt).
  const armorHeavy = armorStackers.length >= 2 || armorStackers.some((p) => p.armor >= 80);
  const mrHeavy = mrStackers.length >= 2 || mrStackers.some((p) => p.mr >= 80);
  const enemy = { fed, adShare, apShare, armorStackers, mrStackers, armorHeavy, mrHeavy, healers };

  // Lane-modstander: samme rolle i live-API'et; mangler rollerne, så den der blev fundet i champion select.
  const knownOpp = app.plan?.oppKey || (app.rec?.matchup?.id != null ? String(app.rec.matchup.id) : null);
  // Jungle uden roller i live-API'et: den eneste modstander med Smite.
  const smiters = enemies.filter((p) => p.hasSmite);
  const iJungle = me.position === 'JUNGLE' || (!me.position && me.hasSmite);
  const opponent = (me.position && enemies.find((p) => p.position === me.position))
    || (iJungle && smiters.length === 1 ? smiters[0] : null)
    || (knownOpp && enemies.find((p) => String(p.champ?.key) === knownOpp))
    || null;
  // Gameplanen (og dens matchup-build) gælder kun hvis den er mod den samme modstander.
  const plan = app.plan && opponent && String(opponent.champ?.key) === app.plan.oppKey ? app.plan : null;
  // Arena (map 30) har sin egen butik: ingen item-råd ud fra et Summoner's Rift-build.
  const mapNumber = data.gameData?.mapNumber || 11;
  const itemBuild = mapNumber === 30 || data.gameData?.gameMode === 'CHERRY' ? null : build;
  const guide = itemBuild ? guideFor(me.champ?.key, enemies.map((p) => p.champ?.key).filter(Boolean), me, mapNumber) : null;
  const advice = liveAdvice(itemBuild, me, enemy, gold, mapNumber, {
    guide,
    gameTime: data.gameData?.gameTime || 0,
    matchupBuild: plan?.matchupBuild || null,
    oppName: plan?.opponent || null,
  });
  const matchup = opponent && { player: opponent, stats: matchupStats(build, opponent.champ?.key) };
  const skill = skillHint(data.activePlayer, build);
  const enemyIds = enemies.map((p) => p.champ?.key).filter(Boolean);
  const inventory = inventoryInfo(me, gold, mapNumber, data.gameData?.gameTime || 0, itemBuild, enemyIds);
  inventory.starter = starterAdvice(itemBuild, plan, me, gold, data.gameData?.gameTime || 0, mapNumber);
  // Objective-timere kun på Summoner's Rift (map 11).
  const objectives = mapNumber === 11 ? objectiveTimers(data.events?.Events, data.gameData?.gameTime || 0, score) : null;
  // Dit eget liv (activePlayer.championStats) - til live-coachens "gå tilbage".
  const cs = data.activePlayer?.championStats;
  const hp = cs && cs.maxHealth > 0 && typeof cs.currentHealth === 'number' ? Math.max(0, Math.min(1, cs.currentHealth / cs.maxHealth)) : null;
  // Mana (kun champions med mana) - til "gå hjem"-rådet.
  const mana = cs && /^mana$/i.test(cs.resourceType || '') && cs.resourceMax > 0 ? Math.max(0, Math.min(1, cs.resourceValue / cs.resourceMax)) : null;
  return { guide, me, allies, enemies, gold, hp, mana, events: data.events?.Events || [], gameTime: data.gameData?.gameTime || 0, gameMode: data.gameData?.gameMode, score, enemy, advice, matchup, skill, inventory, objectives };
}

// 2-3 forslag fra championens egen item-pulje, scoret efter popularitet + modstandernes faktiske builds.
// Startitems ved kampstart (før dit første køb, de første 3 min): fra matchuppet hvis der er nok kampe,
// ellers de mest købte for din champion.
function starterAdvice(build, plan, me, gold, gameTime, mapNumber = 11) {
  const bought = me.itemIds.filter((id) => !dd.items[id]?.tags.includes('Trinket'));
  if (bought.length || gameTime > 180 || !build) return null;
  const mStart = plan?.matchupBuild?.starter_items?.[0];
  const useMatchup = mStart && mStart.play >= MATCHUP_MIN_GAMES;
  const start = useMatchup ? mStart : rankOptions(build.starter_items, { buildChoice: 'popular' })[0];
  if (!start) return null;
  const counts = new Map();
  for (const id of start.ids.map(String)) counts.set(id, (counts.get(id) || 0) + 1);
  const items = [...counts].map(([id, count]) => ({ id, count }));
  // Kan et af items ikke købes på dette map, er startbuildet ikke til denne tilstand.
  if (items.some((i) => !dd.items[i.id] || dd.items[i.id].maps[mapNumber] === false)) return null;
  const cost = items.reduce((s, i) => s + (dd.items[i.id]?.gold || 0) * i.count, 0);
  return { items, cost, canAfford: cost <= gold, vs: useMatchup ? plan.opponent : null, share: start.pick_rate || null };
}

// Næste item efter OP.GG's core-kombinationer (3-4 items): blandt kombinationer hvis første k færdige items
// er dem du har, hvad er item nr. k+1? (Antager at kombinationerne står i byggerækkefølge - det passer
// med dataene, fx starter alle Tryndamere-kombinationer med Ravenous Hydra.) Komponenter som Dark Seal
// fjernes først, så [Dark Seal, Lich Bane, Mejai's, ...] tæller som [Lich Bane, Mejai's, ...].
function nextInBuild(build, ownedNonBoots) {
  const k = ownedNonBoots.length;
  const owned = new Set(ownedNonBoots);
  const counts = new Map();
  let total = 0;
  for (const c of build.core_items || []) {
    const ids = coreIdsOf(c.ids);
    if (ids.length <= k || !ids.slice(0, k).every((id) => owned.has(id)) || owned.has(ids[k])) continue;
    counts.set(ids[k], (counts.get(ids[k]) || 0) + c.play);
    total += c.play;
  }
  return total ? { slot: k + 1, total, share: (id) => (counts.get(id) || 0) / total } : null;
}

// Items der bygges markant oftere mod din lane-modstander end generelt (fx Mortal Reminder mod Darius).
function matchupItemBoost(build, matchupBuild) {
  const rate = (b) => new Map((b?.last_items || []).map((x) => [String(x.ids[0]), x]));
  const general = rate(build);
  const vs = rate(matchupBuild);
  const boost = new Map();
  for (const [id, x] of vs) {
    const g = general.get(id);
    if (x.play < 100 || !g || !g.pick_rate) continue;
    const ratio = x.pick_rate / g.pick_rate;
    if (ratio >= 1.3) boost.set(id, { ratio, vs: x.pick_rate, general: g.pick_rate });
  }
  return boost;
}

function liveAdvice(build, me, enemy, gold, mapNumber, ctx = {}) {
  if (!build) return [];
  const pop = buildPopularity(build);

  const owned = me.itemIds;
  // Inventory: 6 pladser. Fuldt build = 6 færdige items (eller 5 + en plads der ikke kan sælges) -> kun "byt ud"-forslag.
  const completedOwned = owned.filter((id) => isCompleted(dd.items[id]));
  const hasBoots = completedOwned.some((id) => isBoots(dd.items[id]));
  // Kun færdige items: en Executioner's Calling/Oblivion Orb skal ikke skjule Mortal Reminder/Morellonomicon.
  const hasAntiheal = completedOwned.some((id) => dd.items[id].antiheal);
  const iAmAD = me.dmg.ad >= 0.5;
  const slotsUsed = me.slotsUsed ?? owned.length;
  const freeSlots = Math.max(0, 6 - slotsUsed);
  // Unikke passiver du allerede har (to Spellblade-/Lifeline-/Hydra-items virker ikke sammen).
  const ownedPassives = ownedPassivesOf(owned);
  // Det der kan sælges for at få plads (billigste/mindst værdifulde først).
  const sellable = sellableIds(owned, pop);
  const full = isFullBuild(completedOwned.length, slotsUsed, sellable);
  // Ved fuldt build: det af dine items der er mindst brugt i buildet (støvler beholdes).
  const swapOut = full
    ? completedOwned.filter((id) => !isBoots(dd.items[id])).sort((a, b) => (pop.get(a) || 0) - (pop.get(b) || 0))[0]
    : null;
  const ordinal = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
  const nonBootsDone = completedOwned.filter((id) => !isBoots(dd.items[id]));
  const next = nextInBuild(build, nonBootsDone);
  // Tidlig komponent som mange core-kombinationer starter med (fx Dark Seal på Evelynn): et valg før første færdige item.
  const early = new Map();
  // Guide-build: næste item i rækkefølgen først. Andre items kun hvis du er i gang med dem, eller de svarer på modstanderne.
  const plan = (ctx.guide?.items || []).filter((id) => dd.items[id] && !owned.includes(id) && !(hasBoots && isBoots(dd.items[id])));
  const seal = ctx.guide?.early;
  if (seal && !nonBootsDone.length && !owned.includes(seal) && !dd.items[seal].into.some((x) => owned.includes(x))) { plan.unshift(seal); early.set(seal, null); }
  for (const id of plan) if (!((pop.get(id) || 0) >= 0.02)) pop.set(id, 0.02);
  if (!nonBootsDone.length && !ctx.guide) {
    const plays = new Map();
    let all = 0;
    for (const c of build.core_items || []) {
      all += c.play || 0;
      const first = String(c.ids[0]);
      const it = dd.items[first];
      if (it && !isCompleted(it) && !isBoots(it) && it.into.length) plays.set(first, (plays.get(first) || 0) + (c.play || 0));
    }
    for (const [id, n] of plays) {
      if (n / all >= 0.2 && !dd.items[id].into.some((x) => owned.includes(x))) early.set(id, { share: n / all, total: all });
    }
  }
  const vsBoost = ctx.matchupBuild ? matchupItemBoost(build, ctx.matchupBuild) : new Map();
  const names = (list) => list.slice(0, 3).map((p) => p.champ?.name || p.name).join(', ');
  const kda = (p) => `${p.kills}/${p.deaths}/${p.assists}`;

  // Healere men intet anti-heal i championens pulje: tag det anti-heal-item der passer til din skadetype.
  const poolHasAntiheal = [...pop].some(([id, p]) => p >= 0.02 && dd.items[id]?.antiheal && isCompleted(dd.items[id]));
  if (enemy.healers.length && !hasAntiheal && !poolHasAntiheal) {
    const stat = iAmAD ? 'FlatPhysicalDamageMod' : 'FlatMagicDamageMod';
    const fallback = Object.keys(dd.items).find((id) => {
      const it = dd.items[id];
      return it.antiheal && isCompleted(it) && it.purchasable && it.maps[mapNumber] !== false && it.stats[stat] > 0;
    });
    if (fallback) pop.set(fallback, -1); // -1 = fallback, slipper for minimums-popularitet
  }

  const scored = [];
  for (const [id, popularity] of pop) {
    const it = dd.items[id];
    const first = early.get(id);
    if (!(isCompleted(it) || early.has(id)) || !it.purchasable || it.maps[mapNumber] === false || owned.includes(id)) continue;
    if (hasBoots && isBoots(it)) continue;
    if (hasAntiheal && it.antiheal) continue;
    if (it.passives.some((p) => ownedPassives.has(p))) continue; // samme unikke passiv som noget du har
    const { cost, used } = remainingCost(id, owned);
    const paid = it.gold - cost;
    const inProgress = paid >= IN_PROGRESS_GOLD;
    // Matchup: bygges markant oftere mod din lane-modstander.
    const vs = vsBoost.get(id);
    // Sjældne køb i puljen (fx Randuin's på en mage) passer sjældent til championen
    // - medmindre du er i gang med det, eller det bygges markant oftere mod din lane-modstander.
    if (popularity >= 0 && popularity < 0.02 && !inProgress && !vs) continue;
    let score = ctx.guide ? 0 : Math.max(popularity, 0) * 100; // med guide styrer guidens rækkefølge
    const reasons = [];
    // Begrundelser der bygger på modstandernes tilstand (items, KDA, healere): vises kun passivt i hovedvinduet,
    // aldrig i overlayet og udløser ingen stemme/bip (Riot: ingen notifikationer om modstanderes power spikes).
    const enemyTexts = new Set();
    const enemyReason = (text) => { enemyTexts.add(text); reasons.push(text); };
    // Stærke grunde (rigtige healere, forsvar, en modstander med høj KDA, matchup) giver en af de tilpassede pladser.
    // Andelen af AD/AP i deres trussel giver kun point.
    let strong = false;
    if (inProgress) {
      score += 40 + 60 * (paid / it.gold);
      reasons.push(`In progress: you have ${used.map(itemName).join(', ')} (${pct(paid / it.gold)} of the cost)`);
    }
    if (it.antiheal && enemy.healers.length) { score += 30 + 15 * enemy.healers.length; strong = true; enemyReason(`Anti-heal vs ${names(enemy.healers)}`); }
    if (it.tags.includes('ArmorPenetration') && iAmAD && enemy.armorHeavy) { score += 35; strong = true; enemyReason(`${names(enemy.armorStackers)} stacking armor`); }
    if (it.tags.includes('MagicPenetration') && !iAmAD && enemy.mrHeavy) { score += 35; strong = true; enemyReason(`${names(enemy.mrStackers)} stacking magic resist`); }
    const fedAD = enemy.fed.find((p) => p.dmg.ad >= 0.6);
    const fedAP = enemy.fed.find((p) => p.dmg.ap >= 0.6);
    // Med enemyAlerts: "X er fed (KDA) og laver AD-skade"; ellers kun fakta fra TAB (KDA + skadetype ud fra items).
    const fedText = (p, kind) => (app.cfg.enemyAlerts
      ? `${p.champ?.name || p.name} is fed (${kda(p)}) and deals ${kind} damage`
      : `${p.champ?.name || p.name}: ${kda(p)}, ${pct(kind === 'AD' ? p.dmg.ad : p.dmg.ap)} ${kind} damage`);
    if (it.tags.includes('Armor') && fedAD) { score += 30; strong = true; enemyReason(fedText(fedAD, 'AD')); }
    if (it.tags.includes('SpellBlock') && fedAP) { score += 30; strong = true; enemyReason(fedText(fedAP, 'AP')); }
    if (it.tags.includes('Armor') && enemy.adShare >= 0.65) { score += 15; enemyReason(`${pct(enemy.adShare)} of their threat is AD`); }
    if (it.tags.includes('SpellBlock') && enemy.apShare >= 0.55) { score += 15; enemyReason(`${pct(enemy.apShare)} of their threat is AP`); }
    if (vs) { score += Math.min(30, 15 * vs.ratio); strong = true; reasons.push(`Built more often vs ${ctx.oppName} (${pct(vs.vs)} vs ${pct(vs.general)} overall)`); }
    const adapted = strong;
    const at = plan.indexOf(id);
    if (ctx.guide && at === -1 && !inProgress && !strong) continue;
    if (at === 0) { score += 200; reasons.splice(inProgress ? 1 : 0, 0, `Next in your ${ctx.guide.name}`); }
    else if (at > 0) { score += 60 - at * 10; reasons.splice(inProgress ? 1 : 0, 0, `Later in your ${ctx.guide.name}`); }
    if (first) {
      score += 45 * first.share;
      reasons.push(`${pct(first.share)} of core builds (${first.total.toLocaleString('en-US')} games) start with ${it.name}`);
    }
    // Byggerækkefølge: typisk næste item efter dem du har.
    const share = ctx.guide ? (at === 0 ? 1 : 0) : next ? next.share(id) : 0;
    if (share > 0 && !ctx.guide) {
      score += 45 * share;
      const after = nonBootsDone.length ? ` after ${nonBootsDone.map(itemName).join(' + ')}` : '';
      // Efter "Du er i gang", hvis det står der - ellers først.
      reasons.splice(inProgress ? 1 : 0, 0, `Usually the ${ordinal(next.slot)} item${after} (${pct(share)} of ${next.total.toLocaleString('en-US')} games)`);
    }
    if (!reasons.length) reasons.push(`Core part of the build (${pct(Math.min(Math.max(popularity, 0), 1))} buy it)`);
    let budget = gold;
    let sell = null;
    let swap = null;
    if (full) {
      // Fuldt build: kun bytte når der er en konkret grund (anti-heal, armor, MR ...).
      if (!adapted || !swapOut) continue;
      swap = swapOut;
      budget += dd.items[swapOut].sell;
      reasons.unshift(`Full build: option to swap out ${itemName(swapOut)} (sells for ${dd.items[swapOut].sell} g)`);
    } else if (!used.length && freeSlots === 0) {
      // Nyt item uden ejede dele kræver en ledig plads.
      if (!sellable.length) continue;
      sell = sellable[0];
      budget += dd.items[sell].sell;
      reasons.push(`Needs a free slot, e.g. by selling ${itemName(sell)} (+${dd.items[sell].sell} g)`);
    }
    // En del fylder en plads: kun forslag om del hvis der er plads.
    const part = cost > budget && freeSlots > 0 && !full ? affordablePart(id, owned, gold) : null;
    // Til overlay/stemme: første begrundelse om dit eget build (ikke om modstanderne). Findes ingen, er forslaget
    // der kun pga. modstandernes tilstand -> "quiet": ingen stemme, bip, blink eller overlay-begrundelse.
    // Med enemyAlerts tæller modstander-begrundelserne med (overlay, stemme, bip) som før.
    const ownReasons = reasons.filter((r) => (app.cfg.enemyAlerts || !enemyTexts.has(r)) && !r.startsWith('Full build') && !r.startsWith('Needs a free slot'));
    const overlayReason = ownReasons.find((r) => !r.startsWith('In progress')) || null;
    const quiet = ownReasons.length === 0;
    scored.push({ id, score, reasons, cost, canAfford: cost <= budget, part, adapted, inProgress, used, sell, swap, nextShare: share, overlayReason, quiet });
  }
  scored.sort((a, b) => b.score - a.score);
  // Rækkefølge: det item du er i gang med (dine dele er ikke spildt), så op til 2 tilpassede forslag,
  // resten fyldes med det bedste fra buildet. Hver ejet del bruges kun til ét "i gang"-item.
  // Max ét anti-heal-item.
  const out = [];
  const maxOut = full ? 2 : 3;
  const add = (s) => {
    if (out.includes(s) || out.length === maxOut) return false;
    if (dd.items[s.id].antiheal && out.some((o) => dd.items[o.id].antiheal)) return false;
    out.push(s);
    return true;
  };
  const claimed = [];
  const rejected = new Set(); // andre items der ville bruge de samme dele
  for (const s of scored.filter((x) => x.inProgress)) {
    const left = [...claimed];
    const overlaps = s.used.some((u) => { const i = left.indexOf(u); if (i === -1) return false; left.splice(i, 1); return true; });
    if (!overlaps && add(s)) claimed.push(...s.used);
    else rejected.add(s);
  }
  const rest = scored.filter((s) => !rejected.has(s));
  // Grundplanen: det mest typiske næste item i dit build har altid en plads (medmindre du er i gang med et andet).
  const nextUp = [...rest].filter((s) => s.nextShare > 0).sort((a, b) => b.nextShare - a.nextShare)[0];
  if (nextUp && !out.some((o) => o.inProgress && o.nextShare > 0)) add(nextUp);
  rest.filter((s) => s.adapted && !s.inProgress).slice(0, 2).forEach(add);
  rest.forEach(add);
  // "I gang" først, ellers efter score.
  return out.sort((a, b) => (b.inProgress - a.inProgress) || (b.score - a.score));
}

// ---------- Stemme (virker også i ægte fuldskærm, hvor intet vindue kan ses) ----------

// Én besked ad gangen (kø), så beskederne ikke taler oven i hinanden. ALT der siges højt (announce, modstander-loggen,
// live-coachen, AI-coachen) går gennem samme port (speechGate): højst 2 beskeder pr. 60 sek., mindst 20 sek. imellem og
// højst 5 pr. 5 min. "Afbryd"-beskeder (ace, flere døde, deres jungler død, Baron/Elder, objective før du er i live,
// lavt liv efter burst) må bryde de 20 sek. og budgettet, men aldrig komme tættere end 8 sek. En besked der har ventet
// mere end 5 sek. i køen droppes (gammelt nyt midt i en kamp er bare støj). Højst 10 ord, ingen kildehenvisninger.
const lastSpoken = new Map();
const speech = { queue: [], busy: false, voiceLogged: false, macVoice: undefined, errors: new Set(), said: [] };
const SPEECH_MAX_WAIT = 5000;
// LOL_HELPER_SPEECH_SCALE: kun til test (fx 0.01 = alle tider 100x kortere), så testene ikke skal vente minutter.
const SPEECH_SCALE = Number(process.env.LOL_HELPER_SPEECH_SCALE) >= 0 && process.env.LOL_HELPER_SPEECH_SCALE ? Number(process.env.LOL_HELPER_SPEECH_SCALE) : 1;
const SPEECH_GATE = { gap: 20000, interruptGap: 8000, perMin: 2, per5: 5, sameKind: 8000 };
const SPEECH_INTERRUPT = new Set(['coach-ace', 'coach-numbers', 'coach-down', 'coach-jgdead', 'coach-baron', 'objective-dead', 'coach-lowhp']);
const SPEECH_MAX_WORDS = 10;
// Ord i en talt besked (bindestreger tæller ikke).
const spokenWords = (text) => String(text || '').split(/\s+/).filter((w) => w && w !== '-').length;
// Må en talt linje siges? Kildehenvisninger ("(Skill Capped S16)") og over 10 ord = kun i vinduet.
const speakable = (text) => Boolean(text) && spokenWords(text) <= SPEECH_MAX_WORDS && !/\(|skill capped/i.test(text);

// Porten: må denne slags besked siges nu? Tæller med i budgettet når svaret er ja. now kan gives (test).
function speechGate(kind, now = Date.now()) {
  const g = (ms) => ms * SPEECH_SCALE;
  const said = speech.said.filter((x) => now - x.at < g(300000));
  speech.said = said;
  const last = said.length ? said[said.length - 1].at : -Infinity;
  if (now - (lastSpoken.get(kind) || -Infinity) < g(SPEECH_GATE.sameKind)) return false;
  if (SPEECH_INTERRUPT.has(kind)) {
    if (now - last < g(SPEECH_GATE.interruptGap)) return false;
  } else {
    if (now - last < g(SPEECH_GATE.gap)) return false;
    if (said.filter((x) => now - x.at < g(60000)).length >= SPEECH_GATE.perMin) return false;
    if (said.length >= SPEECH_GATE.per5) return false;
  }
  said.push({ at: now, kind });
  lastSpoken.set(kind, now);
  return true;
}

// Returnerer true hvis beskeden kommer i køen (false = stemmen er slået fra, for lang, eller porten siger nej lige nu).
function speak(kind, text) {
  if (!app.cfg.voice) return false;
  if (kind !== 'test' && !speakable(text)) return false;
  if (kind !== 'test' && !speechGate(kind)) return false;
  speech.queue.push({ text, kind, at: Date.now() });
  speakNext();
  return true;
}

function speakNext() {
  if (speech.busy) return;
  speech.queue = speech.queue.filter((q) => Date.now() - q.at < SPEECH_MAX_WAIT);
  const next = speech.queue.shift();
  if (!next) return;
  speech.busy = true;
  log(`Voice: ${next.text}`);
  if (next.kind !== 'test') gameLogAdd('spoken', { kind: next.kind, text: next.text });
  sayNow(next.text, (err, stdout) => {
    speech.busy = false;
    if (err) {
      const msg = err.killed ? 'took too long' : String(err.message).split('\n')[0];
      if (!speech.errors.has(msg)) { speech.errors.add(msg); log(`Voice failed: ${msg}`); }
    }
    const m = /VOICE=(.*)\|(.*)/.exec(stdout || '');
    if (m) logVoice(m[1].trim(), m[2].trim());
    speakNext();
  });
}

// Kampens coach-log: én fil pr. kamp med alt der blev SAGT (tid, slags, tekst), alle live-coach-råd der blev VIST
// (tid, key, tekst) og AI-coachens råd. Fælles navn coach-live-<dato>.json ved siden af history.json - også når
// AI-coachen er slået fra, så hele kampen kan gennemgås bagefter. Replay-test: replayets egen fil (ai-replay-test-*).
function gameLogFile() {
  const g = app.gameLog || (app.gameLog = { spoken: [], shown: [], shownIds: new Set() });
  if (!g.file) g.file = path.join(path.dirname(HISTORY_FILE), `coach-live-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
  return g;
}
// Kamptiden til loggen (sættes af live-løkken og replay-testen).
function gameLogTime(L) { if (L) gameLogFile().t = L.gameTime; }
function gameLogAdd(list, entry) {
  const g = gameLogFile();
  g[list].push({ t: g.t != null ? Math.round(g.t) : null, ...entry });
  gameLogWrite();
}
function gameLogWrite() {
  const g = gameLogFile();
  const c = app.coach;
  const ai = c && (c.aiCalls || c.aiTips?.length) ? { calls: c.aiCalls, usd: c.aiUsd, tok: c.aiTok, tips: c.aiTips || [] } : null;
  try {
    fs.writeFileSync(g.file, JSON.stringify({ replay: Boolean(g.replay), spoken: g.spoken, shown: g.shown,
      ...(ai ? { calls: ai.calls, usd: ai.usd, tok: ai.tok, tips: ai.tips } : {}) }, null, 1));
  } catch {}
}

// Hvilken stemme der læser op - logges én gang, så man kan se hvis der ikke er en engelsk.
function logVoice(name, culture) {
  if (speech.voiceLogged) return;
  speech.voiceLogged = true;
  if (/^en/i.test(culture)) log(`Text-to-speech: using ${name} (${culture}).`);
  else log(`Text-to-speech: no English voice found - using ${name || 'the default voice'}${culture ? ` (${culture})` : ''}. Messages are in English.`);
}

// Windows' indbyggede talesyntese; teksten via miljøvariabel, så anførselstegn i navne er sikre.
// Vælger en engelsk stemme (en-US, ellers en-*) hvis der er en, ellers standardstemmen.
const WIN_SAY = [
  'Add-Type -AssemblyName System.Speech',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$vs = @($s.GetInstalledVoices() | Where-Object { $_.Enabled })',
  "$v = $vs | Where-Object { $_.VoiceInfo.Culture.Name -eq 'en-US' } | Select-Object -First 1",
  "if (-not $v) { $v = $vs | Where-Object { $_.VoiceInfo.Culture.Name -like 'en-*' } | Select-Object -First 1 }",
  'if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }',
  "Write-Output ('VOICE=' + $s.Voice.Name + '|' + $s.Voice.Culture.Name)",
  '$s.Rate = 1',
  '$s.Speak($env:LRH_SAY)',
].join('; ');

function sayNow(text, done) {
  const opts = { timeout: 20000, windowsHide: true };
  if (process.env.LOL_HELPER_SAY_CMD) return execFile(process.env.LOL_HELPER_SAY_CMD, [text], opts, done); // test-hook
  if (process.platform === 'win32') {
    return execFile('powershell.exe', ['-NoProfile', '-Command', WIN_SAY], { ...opts, env: { ...process.env, LRH_SAY: text } }, done);
  }
  if (process.platform === 'darwin') {
    // macOS: find en engelsk stemme (helst Samantha / en_US, ikke novelty-stemmer) første gang.
    if (speech.macVoice === undefined) {
      return execFile('say', ['-v', '?'], opts, (err, out) => {
        const voices = [...(err ? '' : out || '').matchAll(/^(.+?)\s+(en_[A-Z]{2})\b/gm)].map((x) => ({ name: x[1].trim(), culture: x[2] }));
        const novelty = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Pipe Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Deranged|Hysterical|Junior|Ralph|Fred|Kathy|Princess)\b/;
        const pick = voices.find((x) => /^Samantha\b/.test(x.name))
          || voices.find((x) => x.culture === 'en_US' && !novelty.test(x.name))
          || voices.find((x) => !novelty.test(x.name)) || null;
        speech.macVoice = pick ? pick.name : null;
        logVoice(speech.macVoice || '', pick ? pick.culture : '');
        sayNow(text, done);
      });
    }
    return execFile('say', [...(speech.macVoice ? ['-v', speech.macVoice] : []), text], opts, done);
  }
  done(null, '');
}

// Sig kun det der er NYT og vigtigt. Højt siges kun: "X is fed" (én gang pr. modstander), ÉN recall-linje, ÉN
// objective-linje pr. spawn (announceObjectives) og Nidalees Lich Bane-spike. Startitems, skill-points, level 6 og
// færdige core-items står kun i vinduet (spilleren ved det allerede). Intet om modstandernes items.
function announce(L) {
  const v = app.voice;
  gameLogTime(L);
  // Når stemmen er slået fra, tæller alt som sagt (så den ikke siger gamle nyheder når den slås til).
  const say = (kind, text) => !app.cfg.voice || speak(kind, text);
  // Kun KDA-delen af "fed" (pålidelig: kill-feedet). Trussel-ratioen bygger på item-guld, som er gammelt i fog.
  const fed = new Set(L.enemy.fed.filter((p) => p.kills - p.deaths >= 3 && p.kills >= 4).map((p) => p.champ?.name || p.name));
  const lich = L.me.champ?.id === 'Nidalee' && L.me.itemIds.includes(LICH_BANE);
  if (!v || !v.fed) {
    // Første gang i kampen (eller efter opdatering): intet at annoncere, bare husk tilstanden.
    app.voice = { fed, lich };
    return;
  }
  // "X is fed" (kun med enemyAlerts): én gang pr. modstander pr. kamp - delt med live-coachens "fed" (app.fedSpoken).
  const fedSpoken = app.fedSpoken || (app.fedSpoken = new Set());
  if (app.cfg.enemyAlerts) {
    const newFed = [...fed].find((n) => !v.fed.has(n) && !fedSpoken.has(n));
    if (newFed && say('fed', `${newFed} is fed - don't fight ${newFed} alone`)) fedSpoken.add(newFed);
  }
  // Én recall-linje (afløser "Recall and buy", jgrecall, recall, unspent): højst hver 3. min.
  const r = recallLine(L);
  if (r && L.gameTime - (app.recallAt ?? -Infinity) >= RECALL_EVERY && say('recall', r.say)) app.recallAt = L.gameTime;
  announceObjectives(L, say);
  // Nidalees store spike (Lich Bane): siges her kun uden live-coachen (ellers siger coachen "nidlich").
  if (lich && !v.lich && !app.cfg.liveCoach) say('core', 'Lich Bane spike - play aggressive now');
  app.voice = { fed: new Set([...v.fed, ...fed]), lich: lich || v.lich };
}

const AFFORD_MIN_GOLD = 1000;
const RECALL_EVERY = 180; // højst én recall-linje pr. 3 min. (kamptid)

// Den ene recall-linje: guld >= 1.300, eller råd til næste rigtige komponent/item (mindst 1.000 g). Aldrig mens du er
// død (du står i butikken) og aldrig inden for 60 sek. før et objective spawner (gå ikke hjem ind i et spawn).
// Uden live-coachen er det kun fakta ("You can afford X") - ingen ordre.
function recallLine(L) {
  if (L.gold == null || L.me.isDead) return null;
  const item = (L.advice || []).find((a) => a.canAfford && !a.sell && !a.swap && !a.quiet
    && (isCompleted(dd.items[a.id]) || (dd.items[a.id]?.gold || 0) >= AFFORD_MIN_GOLD));
  if (L.gold < COACH_RECALL_GOLD && !item) return null;
  if ((L.objectives || []).some((o) => !o.up && o.in > 0 && o.in <= 60)) return null;
  const g = L.gold.toLocaleString('en-US');
  if (!app.cfg.liveCoach) return item ? { say: `You can afford ${itemName(item.id)}`, text: `You can afford ${itemName(item.id)} (${g} g)`, item: item.id } : null;
  return item ? { say: `Recall - you can buy ${itemName(item.id)}`, text: `Recall - you can buy ${itemName(item.id)} (${g} g)`, item: item.id }
    : { say: `Recall - you have ${g} gold`, text: `Recall - you have ${g} g to spend`, item: null };
}

async function updateLive(data) {
  const activeName = data.activePlayer?.riotId || data.activePlayer?.summonerName || '';
  const meRaw = (data.allPlayers || []).find((p) => playerName(p) === activeName)
    || (data.allPlayers || []).find((p) => activeName && activeName.split('#')[0] === shortName(p));
  const champ = meRaw && championOf(meRaw);
  if (!champ) { app.live = null; return; }

  // Genbrug buildet fra champion select; ellers hent det (fx hvis programmet startes midt i kampen).
  // Fejlede hentningen, prøves der igen hvert halve minut.
  if (app.liveBuild?.championKey !== champ.key || (!app.liveBuild.build && Date.now() >= app.liveBuild.retryAt)) {
    let build = null;
    if (app.build && app.pick?.championId === Number(champ.key)) build = app.build.build;
    else {
      try {
        build = (await getBuild(app.cfg, Number(champ.key), LIVE_POSITION[meRaw.position] || null, data.gameData?.gameMode, data.gameData?.mapNumber)).build;
      } catch (e) {
        if (app.liveBuild?.championKey !== champ.key) log(`Could not fetch build for live suggestions (retrying): ${e.message}`);
      }
    }
    app.liveBuild = { championKey: champ.key, build, retryAt: Date.now() + 30000 };
  }
  const first = !app.live;
  app.live = analyzeLive(data, app.liveBuild.build);
  app.liveAt = Date.now(); // hvornår kamptiden i app.live blev målt (optagelsens t0)
  if (app.live) {
    trackGame(data, app.live);
    const opp = app.live.matchup?.player;
    if (opp?.champ) ensurePlan(champ.key, opp.champ.key, LIVE_POSITION[meRaw.position] || app.build?.position, app.liveBuild.build);
    ensureJungleRoutes(champ.key, LIVE_POSITION[meRaw.position] || app.build?.position);
    trackOpponent(app.live, data.events?.Events);
    announce(app.live);
    // Nye funktioner fejler stille - de må aldrig stoppe live-løkken.
    for (const fn of [ensureScout, ensurePlayers, updateEnemyJungleLive, winconsFromLive, ensurePlayerEstimate, runLiveCoach]) {
      try { fn(app.live); } catch {}
    }
    if (obsWanted()) {
      obsConnect();
      if (obs.ready && !obs.prepared) obsPrepare().catch(() => {}); // forbindelsen fandtes allerede (fx fra "Find klip")
    }
  }
  if (first && app.live) log(`Live: ${champ.name} - suggestions and scoreboard are shown in the window.`);
  broadcast();
}

async function liveLoop() {
  let gone = 0; // antal tjek i træk hvor spillet ikke findes
  for (;;) {
    let wait = 2000;
    let data = null;
    try {
      data = await liveGet('/liveclientdata/allgamedata');
      gone = 0;
      if (app.reconnecting) { app.reconnecting = false; log('Game is back - continuing the same game.'); }
    } catch (e) {
      // Kun "porten er lukket" eller 404 betyder at spillet er væk; en timeout er bare et hak.
      if (e.code === 'ECONNREFUSED' || e.status === 404) gone++;
      // Ingen kamp: tjek sjældnere, og endnu sjældnere når klienten slet ikke kører.
      wait = app.client || process.env.LOL_HELPER_LIVE ? 3000 : 6000;
    }
    const replaying = data?.allPlayers?.length && app.replayTest ? await replayRunning() : false;
    if (replaying) {
      try { runReplayTest(data); } catch (e) { log(`Replay test failed: ${e.message}`); }
    } else if (app.replayTest?.started && !app.live) {
      aiLiveSummary(app.coach);
      if (app.gameLog) gameLogWrite();
      app.gameLog = null;
      log('Replay test: the replay has ended.');
      app.coach = null;
      app.replayTest = { started: false };
      broadcast();
    }
    if (!replaying && data?.allPlayers?.length && data.activePlayer && !(await replayRunning())) {
      try {
        await updateLive(data);
      } catch (e) {
        log(`Error in live data: ${e.message}`); // fejl i vores egen behandling afslutter ikke kampen
      }
    }
    // Spillet er væk. Men står klienten stadig "i kamp" (crash/genforbindelse) og er GameEnd ikke set,
    // er kampen ikke slut: behold køb, gameplan og stemme til spillet er tilbage.
    const phase = app.live && gone >= 2 && app.client && !app.game?.result
      ? await lcu(app.client, 'GET', '/lol-gameflow/v1/gameflow-phase').catch(() => null) : null;
    if (app.live && gone >= 2 && ['InProgress', 'Reconnect', 'GameStart'].includes(phase)) {
      if (!app.reconnecting) { app.reconnecting = true; log('Game is not responding - waiting for you to reconnect.'); }
    } else if (app.live && gone >= 2) {
      app.reconnecting = false;
      app.live = null;
      app.liveBuild = null;
      app.voice = null;
      app.starterAnnounced = false;
      aiLiveSummary(app.coach);
      app.coach = null;
      app.objSpoken = null;
      app.fedSpoken = null;
      app.recallAt = null;
      if (app.gameLog) gameLogWrite();
      app.gameLog = null;
      log('The game is over.');
      finishGame();
      broadcast();
    }
    await sleep(wait);
  }
}

// ---------- Live-coach (kun med liveCoach: true) ----------
// Direkte råd under kampen - som en Challenger-spiller der sidder ved siden af dig. Kun ud fra det spillets Live Client
// Data API giver (det samme som TAB + kill-feedet): hvem der er døde og hvor længe, levels, items, guld, dit liv og mana,
// kills med assister (hvor deres jungler sidst blev set), tårne/inhibitors med lane, drager/Baron og objective-timere.
// Ingen positioner: API'et har dem ikke, så "hvor er deres jungler" er altid "sidst set ved et kill/objective".
// Slået fra som standard: Riots regler for tredjepartsprogrammer forbyder programmer der træffer beslutninger for
// spilleren under kampen ("dictate player decisions") - slås kun til på brugerens eget valg.
const COACH_LOW_HP = 0.25;          // under 25 % liv: gå tilbage
const COACH_LOW_MANA = 0.15;        // under 15 % mana: skub og gå hjem
const COACH_DOWN_SEC = 8;           // en død spiller tæller kun med, hvis der er mindst 8 sek. til respawn
const COACH_FIGHT_LEAD = 3000;      // "holdet er langt foran/bagud" (teamEdge: kills, tårne, drager, Baron - aldrig item-guld)
const COACH_BURST = 0.35;           // "lavt liv" siges kun højt efter burst: mindst 35 % af dit liv tabt ...
const COACH_BURST_SEC = 4;          // ... inden for 4 sek.
const COACH_LANE_END = 14 * 60;     // laning-fasen (som PHASES)
const COACH_JG_FRESH = 40;          // deres jungler "lige set" (sek.)
const COACH_JG_MISSING = 100;       // deres jungler "ikke set" i laning (sek.)
// Skill Capped (se docs/skill-capped-research.md):
const COACH_BARON_DOWN_SEC = 20;    // "gratis Baron": 2+ flere i live i mindst 20 sek. (eller deres jungler død)
const COACH_GANK_WINDOW = [150, 210]; // 2:30-3:30: første gank-vindue (scuttle 2:55)
const COACH_RECALL_GOLD = 1300;     // recall-tjek: guld til et rigtigt item/komponent (mage: Lost Chapter)
const COACH_DARK_SEAL = new Set(['Leblanc', 'Ahri', 'Nidalee']); // build-siderne: Dark Seal når du har 350 g tilovers
const DARK_SEAL = '1082';
const MEJAIS = '3041';
const LICH_BANE = '3100';
const hasTier2Boots = (p) => p.itemIds.some((id) => isBoots(dd.items[id]) && (dd.items[id]?.gold || 0) > 300);
const CONTROL_WARD = '2055';
const STEALTH_WARD = '3340';
const ORACLE_LENS = '3364';
// Hvor længe samme slags råd ikke siges igen (sek.). Råd med et unikt id (fx et bestemt tårn) siges kun én gang.
const COACH_REPEAT = { lowhp: 25, mana: 60, ace: 40, numbers: 30, down: 30, oppdead: 45, obj: 600, lead: 150, behind: 240, fed: 600,
  jgsafe: 40, jgmissing: 120, jgdead: 60, jgfirst: 9999, spike: 30, item: 60, respawn: 60, ward: 120, oracle: 9999, tower: 30, inhib: 60,
  baron: 120, soul: 120, fight: 180, shutdown: 120, death: 20, ai: 20, recall: 180, killrecall: 60, oppgone: 45, afterobj: 60,
  push7: 9999, plates: 120, champ: 9999, seal: 9999, jgplan: 60, jgobj: 90, farm: 240 };
// Gentagelse tælles pr. råd (id), ikke pr. slags: ét champion-råd må ikke blokere de andre resten af kampen.
const COACH_REPEAT_PER_ID = new Set(['champ']);
// Siges aldrig højt (kun i vinduet): alt der sammenligner med modstandernes items/CS (lead, item, behind, fight),
// butikstips (ward, seal, oracle), recall/objective (siges af announce - én linje), og det spilleren selv kan se.
const COACH_QUIET = new Set(['lead', 'item', 'behind', 'fight', 'ward', 'seal', 'oracle', 'recall', 'obj', 'afterobj', 'jgmissing']);
const objThe = (o) => (/^(dragon|drake)$/i.test(o.name) ? 'Dragon' : o.name);
const LANE_OF_POS = { TOP: 'top', MIDDLE: 'mid', BOTTOM: 'bot', UTILITY: 'bot' };
const LANE_NAME = { top: 'top', mid: 'mid', bot: 'bot' };
// Navne i kill-feedet kan være Riot ID (Navn#TAG), kun spilnavnet, det gamle summonerName eller (bots) championnavnet.
// Alle former sammenlignes uden store/små bogstaver - ellers stod holdkammerater som "other" i AI-coachens kill-feed.
const isPlayer = (p, name) => {
  if (!name || !p) return false;
  const n = String(name).toLowerCase();
  const forms = [p.key, p.name, String(p.key || '').split('#')[0], ...(p.aliases || [])].filter(Boolean).map((x) => String(x).toLowerCase());
  return forms.includes(n) || (n.includes('#') && forms.includes(n.split('#')[0]));
};

// Hvor deres jungler sidst blev set: det seneste kill (som drabsmand, hjælper eller offer) eller objective han tog.
// Stedet = offerets lane (et kill i top-lanen) eller objectivets side. null = ikke set (eller kun i junglen).
function enemyJunglerSeen(L) {
  const smiters = L.enemies.filter((p) => p.hasSmite);
  const jg = L.enemies.find((p) => p.position === 'JUNGLE') || (smiters.length === 1 ? smiters[0] : null);
  if (!jg) return null;
  const all = [...L.allies, ...L.enemies];
  let seen = null;
  for (const e of L.events || []) {
    let lane;
    if (e.EventName === 'ChampionKill') {
      const involved = isPlayer(jg, e.KillerName) || isPlayer(jg, e.VictimName) || (e.Assisters || []).some((a) => isPlayer(jg, a));
      if (!involved) continue;
      const victim = all.find((p) => isPlayer(p, e.VictimName));
      lane = victim && victim !== jg ? LANE_OF_POS[victim.position] || null : null;
    } else if (['DragonKill', 'BaronKill', 'HeraldKill', 'HordeKill'].includes(e.EventName) && isPlayer(jg, e.KillerName)) {
      lane = e.EventName === 'DragonKill' ? 'bot' : 'top';
    } else continue;
    if (!seen || e.EventTime >= seen.t) seen = { t: e.EventTime, lane };
  }
  return { jg, seen, ago: seen ? L.gameTime - seen.t : null };
}

// Bygningsnavne i kill-feedet. Riots eksempel: Turret_T1_L_03_A (ORDERs ydre top-tårn), Barracks_T2_R1 (CHAOS' bot-inhibitor).
// Rigtige kampe bruger et andet format (målt i et replay 17/12-2026 mod kampens timeline): Turret_TOrder_L0_P3_<tal>_0_<tal>
// = ORDERs ydre bot-tårn; L0 = bot, L1 = mid, L2 = top, P3 = ydre. Andre P-værdier og inhibitor-navne i det format er ikke set
// endnu - der gives kun ejer (og "tårn"/"inhibitor"), aldrig et gæt på lane eller række.
function parseBuilding(code) {
  const c = String(code || '');
  let m = /^(Turret|Barracks)_T([12])_([LCR])(?:_(\d\d))?/.exec(c);
  if (m) return { kind: m[1] === 'Turret' ? 'turret' : 'inhib', owner: m[2] === '1' ? 'ORDER' : 'CHAOS', lane: { L: 'top', C: 'mid', R: 'bot' }[m[3]],
    outer: m[4] === '03', tier: m[4] ? ({ '03': 'outer', '02': 'inner', '01': 'base' }[m[4]] || null) : null };
  m = /^(Turret|Barracks)_T(Order|Chaos)(?:_L(\d))?(?:_P(\d))?/i.exec(c);
  if (m) {
    const turret = /^turret$/i.test(m[1]);
    return { kind: turret ? 'turret' : 'inhib', owner: m[2].toUpperCase(), lane: turret ? ({ 0: 'bot', 1: 'mid', 2: 'top' }[m[3]] || null) : null,
      outer: turret && m[4] === '3', tier: turret && m[4] === '3' ? 'outer' : null };
  }
  return null;
}
function structureEvents(L) {
  const out = [];
  for (const e of L.events || []) {
    const b = e.EventName === 'TurretKilled' ? parseBuilding(e.TurretKilled) : e.EventName === 'InhibKilled' ? parseBuilding(e.InhibKilled) : null;
    if (b) out.push({ t: e.EventTime, kind: b.kind, owner: b.owner, lane: b.lane, outer: b.outer, id: e.TurretKilled || e.InhibKilled });
  }
  return out;
}

// Kills i træk siden sidste død (til shutdown-råd).
function killStreak(L, p) {
  let n = 0;
  for (const e of L.events || []) {
    if (e.EventName !== 'ChampionKill') continue;
    if (isPlayer(p, e.VictimName)) n = 0;
    else if (isPlayer(p, e.KillerName)) n++;
  }
  return n;
}

// Champion-specifikke live-råd (Skill Cappeds guides): championens id -> (L, ctx) => [{ id, text, prio? }].
const CHAMP_COACH = {
  // Nidalee jungle (skill-capped.com build-side + "Q in, leap out"): cougar-evnerne skalerer med R (level 6/11/16),
  // så level 10 er et svagt punkt; Lich Bane + støvler er et stort spike; hun skal vinde tidligt.
  Nidalee: (L, { t }) => {
    const me = L.me;
    const out = [];
    // Level 10 og 25+ min. kun i vinduet (for absolut / for langt til at sige højt).
    if (me.level === 10) out.push({ id: 'nid10', text: 'Nidalee level 10: don\'t take fights now - your cougar only gets stronger at 11', prio: 66, quiet: true });
    if (me.level === 11) out.push({ id: 'nid11', text: 'Nidalee level 11: cougar abilities are stronger now - look for fights and invade', prio: 60, say: 'Level 11 - cougar spike, look for fights' });
    if (me.itemIds.includes(LICH_BANE) && hasTier2Boots(me)) out.push({ id: 'nidlich', text: 'Lich Bane and boots: your big spike - play very aggressive now', prio: 62, say: 'Lich Bane spike - play aggressive now' });
    if (t >= 25 * 60) out.push({ id: 'nid25', text: 'After 25 min Nidalee falls off: play front-to-back, keep E heal on your ADC and poke with spears before fights', prio: 34, quiet: true });
    return out;
  },
};
// Champion-noter til AI-coachen (samme kilder) - kun champions Skill Capped har konkrete råd om.
const CHAMP_NOTES = {
  Nidalee: 'Nidalee jungle (Skill Capped): max Q > E > W; cougar scales with R (6/11/16) - don\'t fight at level 10, fight at 11-12. '
    + 'Clear: "Q in, leap out" (finish the camp with cougar Q and pounce to the next camp - pounce resets to 2.5 sec on camp kill). Throw the spear from max range at 0:54. '
    + 'Spears: short safe spears over max range - the point is the Hunted mark. Runes: Conqueror (brawler) + Sudden Impact (Q then pounce before a fight). '
    + 'Items: Dark Seal early, Lich Bane -> Sorcerer\'s Shoes -> Rocketbelt (Helia if behind); Lich Bane + boots = play very aggressive. '
    + 'Snowball or nothing: she must win early (invade) and falls off after about 25 min - then play front-to-back and heal the ADC with E. '
    + 'Common mistake: invading with lots of unspent gold without checking if their jungler just got an item.',
  Leblanc: 'LeBlanc (Skill Capped): Electrocute; trade when it is up (Q -> W -> auto, W back). Don\'t push with W. Level 7-10: normal W hits harder than ult W. Recall after a solo kill.',
  Ahri: 'Ahri (Skill Capped): Deathfire Touch; W at max range; save W to dodge; level 3 with 2 points in Q clears casters -> push and free recall/roam.',
};

// Råd lige nu, vigtigste først: { key, id, text, prio, say?, quiet? }. id = hvad der tæller som "samme råd".
// text = vinduet; say = den korte talte udgave (højst 10 ord, ellers bruges text hvis den er kort nok); quiet = kun vinduet.
function liveCoachCalls(L) {
  if (!L || L.gameTime < 90) return [];
  const calls = [];
  const add = (key, text, prio, id = key, o = {}) => calls.push({ key, id, text, prio, ...(o.say ? { say: o.say } : {}), ...(o.quiet || COACH_QUIET.has(key) ? { quiet: true } : {}) });
  const me = L.me;
  const t = L.gameTime;
  const down = (list) => list.filter((p) => p.isDead && p.respawn >= COACH_DOWN_SEC).length;
  const enemiesDown = down(L.enemies);
  const alliesDown = down(L.allies);
  const objs = L.objectives || [];
  const sr = Boolean(L.objectives); // objective-timere findes kun på Summoner's Rift
  const ready = objs.filter((o) => o.up || o.in <= 15);
  const target = ready.find((o) => o.key === 'baron') || ready.find((o) => o.key === 'dragon') || ready[0] || null;
  const next = objs.find((o) => o.up || o.in <= 90) || null;
  const name = (p) => p?.champ?.name || p?.name || '?';
  const jungle = me.position === 'JUNGLE' || (!me.position && me.hasSmite);
  const myLane = LANE_OF_POS[me.position] || null;
  const laning = t < COACH_LANE_END;
  const opp = L.matchup?.player;
  const alive = !me.isDead;
  const myTeam = me.team;
  const J = enemyJunglerSeen(L);
  const champId = me.champ?.id || '';

  // --- Overlev ---
  // Lavt liv: Nidalee i junglen er under 25 % midt i en clear hele tiden (og healer med E) - højt kun efter burst
  // (mindst 35 % af livet tabt på 4 sek. = en rigtig kamp), ellers kun i vinduet.
  if (alive && L.hp != null && L.hp < COACH_LOW_HP) add('lowhp', 'Low HP - back off now', 100, 'lowhp', { quiet: !L.hpBurst });
  else if (alive && L.mana != null && L.mana < COACH_LOW_MANA && !(L.gold >= COACH_RECALL_GOLD)) {
    // Med guld til et item er det recall-linjen der gælder (én recall-linje).
    if (jungle) add('mana', 'Low mana - finish camp, recall if no objective', 58, 'mana', { quiet: true });
    else add('mana', 'Low mana - push the wave and recall', 58);
  }

  // --- Antal: døde modstandere giver et vindue - døde holdkammerater betyder at du skal væk ---
  if (L.enemies.length >= 5 && enemiesDown === L.enemies.length) {
    add('ace', target ? `Ace - take ${objThe(target)}, then push mid` : 'Ace - push mid and take towers now', 95);
  } else if (enemiesDown >= 2 && enemiesDown > alliesDown) {
    // Skill Cappeds "gratis Baron": kun når deres jungler er død, eller I har 2+ flere i live i mindst 20 sek.
    // (Baron tæller som en 6. fjende). Ellers dragen/et tårn i stedet.
    const longDown = L.enemies.filter((p) => p.isDead && p.respawn >= COACH_BARON_DOWN_SEC).length
      - L.allies.filter((p) => p.isDead && p.respawn >= COACH_BARON_DOWN_SEC).length;
    const baronFree = (J?.jg.isDead && J.jg.respawn >= COACH_BARON_DOWN_SEC) || longDown >= 2;
    const pick = target?.key === 'baron' && !baronFree ? ready.find((o) => o.key !== 'baron') || null : target;
    if (pick) add('numbers', `${enemiesDown} enemies are dead - take ${objThe(pick)} now`, 90, `numbers:${pick.key}`);
    else if (sr) add('numbers', `${enemiesDown} enemies are dead - push a tower now`, 80);
  } else if (alive && alliesDown >= 2 && alliesDown > enemiesDown) {
    add('down', `You are ${alliesDown - enemiesDown} down - back off and take no fights`, 85);
  }

  // --- Store buffs og strukturer (de sidste par minutter) ---
  for (const e of L.events || []) {
    if (t - e.EventTime > 150) continue;
    const ours = L.allies.some((p) => isPlayer(p, e.KillerName));
    if (e.EventName === 'BaronKill') {
      add('baron', ours ? 'You have Baron - push two lanes at once, and stay close enough to fight'
        : 'They have Baron - defend under towers, clear waves, and take no fights out on the map', 79, `baron:${e.EventTime}`,
      { say: ours ? 'Baron is yours - push two lanes together' : 'They have Baron - defend, clear waves' });
    } else if (e.EventName === 'DragonKill' && /elder/i.test(e.DragonType || '')) {
      add('baron', ours ? 'You have Elder - force fights now while it lasts' : 'They have Elder - avoid fights until it runs out', 81, `elder:${e.EventTime}`);
    }
  }
  for (const s of structureEvents(L)) {
    if (t - s.t > 90) continue;
    const theirs = s.owner !== myTeam; // det faldne tårn/inhibitor var deres
    if (s.kind === 'inhib') {
      if (theirs) add('inhib', 'Their inhibitor is down - push the other lanes and take Baron or Dragon while super minions push', 77, `inhib:${s.id}`, { quiet: true });
      else add('inhib', 'Your inhibitor is down - clear super minions, and take no fights out on the map', 77, `inhib:${s.id}`, { say: 'Your inhibitor is down - clear super minions' });
    } else if (s.outer && myLane && s.lane === myLane && !jungle) {
      add('tower', theirs ? `Their ${s.lane} outer tower is down - rotate to ${next ? objThe(next) : 'mid'} and push the next tower with your team`
        : `Your ${s.lane} outer tower fell - move toward your team, and don't farm alone out there`, 56, `tower:${s.id}`,
      { say: theirs ? `Their ${s.lane} tower is down - rotate with your team` : `Your ${s.lane} tower fell - group with your team` });
    }
  }
  // Sjæl-point: den næste drage afgør meget.
  const dragonSoon = objs.find((o) => o.key === 'dragon' && (o.up || o.in <= 90));
  if (dragonSoon && L.score) {
    const mine = L.score[myTeam]?.dragons || 0;
    const theirs = L.score[myTeam === 'ORDER' ? 'CHAOS' : 'ORDER']?.dragons || 0;
    if (mine === 3 || theirs === 3) {
      add('soul', `${mine === 3 && theirs === 3 ? 'Both teams are' : mine === 3 ? 'You are' : 'They are'} at soul point - the next Dragon is the most important in the game: be there first`, 76, `soul:${dragonSoon.at}`,
        { say: dragonSoon.up ? 'Soul point Dragon is up - be there first' : `Soul point Dragon in ${Math.max(0, Math.round(dragonSoon.in))} - be there first` });
    }
  }

  // --- Objective om ca. 1 minut (kun vinduet - den talte linje kommer fra announceObjectives, én pr. spawn) ---
  // Foran/bagud KUN ud fra kill-feedet, tårne og drager (teamEdge) - aldrig modstandernes item-guld.
  const soon = objs.find((o) => !o.up && o.in <= 60 && o.in > 35 && ['dragon', 'baron', 'herald', 'grubs'].includes(o.key));
  if (soon && alive) {
    const edge = teamEdge(L);
    const text = edge.side === 'ahead' ? `${soon.name} in 1 minute - your team is ahead (${edge.why}): ${objectiveLine(L, soon).replace(/^.* in 60 - /, '')}, and be at ${objThe(soon)} first`
      : edge.side === 'behind' ? `${soon.name} in 1 minute - your team is behind (${edge.why}): if they are there first, take camps, waves or towers on the other side`
      : objectiveLine(L, soon);
    add('obj', text, 75, `obj:${soon.key}@${soon.at}`);
    // Vision før objectivet (kun vinduet: "køb" betyder recall for en jungler).
    if (t >= 360 && L.gold >= 75 && !me.itemIds.includes(CONTROL_WARD)) add('ward', `Buy a Control Ward for ${objThe(soon)} next time you're in base`, 48, `ward:${soon.at}`);
  }
  // Død lige nu: brug tiden.
  // Kun når objectivet er oppe eller kommer inden for ca. 45 sek. efter du er i live - ellers er det bedre at farme. Junglere
  // clearer camps på vejen (programmet kan ikke se, hvilke camps der er oppe).
  if (me.isDead && me.respawn > 0 && me.respawn <= 10 && next && (next.up || next.in - me.respawn <= 45)) {
    add('respawn', `You respawn in ${Math.ceil(me.respawn)} sec - buy and ${jungle ? `clear camps on the way to ${objThe(next)}` : `go to ${objThe(next)}`}`, 74, `respawn:${next.at}`,
      { say: jungle ? `Respawn soon - clear camps toward ${objThe(next)}` : `Respawn soon - go to ${objThe(next)}` });
  }

  // --- Holdet mod holdet (efter laning, kun vinduet): kills, tårne, drager, Baron - aldrig item-guld ---
  if (!laning && alive && enemiesDown === 0 && alliesDown === 0) {
    const edge = teamEdge(L);
    if (edge.score >= COACH_FIGHT_LEAD) add('fight', `Your team is well ahead (${edge.why}) - look for the fight at ${next ? objThe(next) : 'the next tower'}`, 62);
    else if (edge.score <= -COACH_FIGHT_LEAD) add('fight', `Your team is well behind (${edge.why}) - avoid fights, farm safely and wait for their mistake`, 61);
  }

  // --- Deres jungler ---
  // Død: gælder hele kampen (også efter 14:00).
  if (J && J.jg.isDead && J.jg.respawn >= 15) {
    const text = jungle ? `Their jungler is dead - invade${next ? ` or take ${objThe(next)}` : ' their jungle'}`
      : laning ? 'Their jungler is dead - push hard in your lane now'
        : `Their jungler is dead - ${next ? `take ${objThe(next)}` : 'push a tower'} now`;
    add('jgdead', text, 72, `jgdead:${Math.round((t + J.jg.respawn) / 5)}`);
  } else if (J && laning) {
    if (J.seen?.lane && J.ago <= COACH_JG_FRESH) {
      if (jungle) {
        // Mid giver intet "andet side"-råd. Top -> bot side (Dragon), bot -> top side (grubs/Herald).
        if (J.seen.lane !== 'mid') {
          const other = J.seen.lane === 'top' ? 'bot' : 'top';
          const obj = objs.find((o) => o.side === other && (o.up || o.in <= 90));
          add('jgsafe', `Their jungler showed ${J.seen.lane} - play ${other} side${obj ? ` and take ${objThe(obj)}` : ''}`, 60, `jgsafe:${J.seen.t}`,
            obj ? { say: `Their jungler showed ${J.seen.lane} - take ${objThe(obj)}` } : { quiet: true });
        }
      } else if (myLane && J.seen.lane !== myLane && alive) {
        add('jgsafe', `Their jungler was ${J.seen.lane} ${Math.round(J.ago)} sec ago - you're safe: push your wave`, 55, `jgsafe:${J.seen.t}`,
          { say: `Their jungler was ${J.seen.lane} - push your wave` });
      }
    } else if (!jungle && alive && t >= COACH_GANK_WINDOW[0]) {
      const since = J.seen ? J.ago : t - 90; // junglerne starter 1:30
      if (!J.seen && t >= COACH_GANK_WINDOW[0] && t <= COACH_GANK_WINDOW[1]) add('jgfirst', 'First gank window (2:30-3:30) - play safe, and ward the river', 50, 'jgfirst',
        { say: 'First gank window - play safe and ward river' });
      else if (since >= COACH_JG_MISSING) add('jgmissing', `Their jungler not seen for ${mmss(since)} - play safe, and don't push without a ward`, 35, `jgmissing:${Math.floor(since / 120)}`);
    }
  }

  // --- Laning mod din modstander ---
  if (opp && !jungle && alive && laning) {
    if (opp.isDead && opp.respawn >= 10) add('oppdead', `${name(opp)} is dead - push the wave and hit the tower`, 70, `oppdead:${Math.round((t + opp.respawn) / 5)}`);
    else if (!opp.isDead) {
      // Power spikes: level 2 og 6 (levels opdateres ved hvert synligt øjeblik i lanen).
      if (t < 150 && me.level >= 2 && opp.level < 2) add('spike', 'You hit level 2 first - go in and trade now', 68, 'lvl2-me');
      else if (t < 150 && opp.level >= 2 && me.level < 2) add('spike', `${name(opp)} hit level 2 first - back off until you're 2 too`, 66, 'lvl2-opp');
      if (me.level >= 6 && opp.level < 6) add('spike', `You have ult, ${name(opp)} doesn't - look for an all-in now`, 69, 'lvl6-me');
      else if (opp.level >= 6 && me.level < 6) add('spike', `${name(opp)} has ult before you - play safe until you're 6`, 67, 'lvl6-opp');
      // Items er "sidst set" - kun vinduet.
      const ci = completedCount(me) - completedCount(opp);
      if (ci > 0) add('item', `You have one more finished item than ${name(opp)} (last seen) - take trades now`, 52, `item-me:${completedCount(me)}`);
      else if (ci < 0) add('item', `${name(opp)} has one more finished item (last seen) - avoid long trades`, 51, `item-opp:${completedCount(opp)}`);
      const bal = killBalance(L, me, opp, name(opp));
      if (bal.side === 'opp') add('behind', `You're behind ${name(opp)} (${bal.why[0]}) - farm under tower and don't fight without your jungler`, 40);
    }
  }
  const lead = leadAdvice(L, objs);
  if (lead && alive) add('lead', lead.short, 50);

  // --- Skill Capped: recall, 8-sekunders-reglen, efter kill/objective, level 7, plates ---
  const lastKill = [...(L.events || [])].reverse().find((e) => e.EventName === 'ChampionKill' && isPlayer(me, e.KillerName));
  const oppDeadLong = opp && opp.isDead && opp.respawn >= 8;
  if (alive && !jungle && laning) {
    // Efter et solo-kill i laning (level 6 eller lavere): gå hjem i stedet for at grådig-pushe.
    if (lastKill && t - lastKill.EventTime <= 10 && me.level <= 6 && opp && isPlayer(opp, lastKill.VictimName)) {
      add('killrecall', `You killed ${name(opp)} - push the wave and recall now, so you don't give the lead away`, 71, `killrecall:${lastKill.EventTime}`,
        { say: `You killed ${name(opp)} - push and recall now` });
    } else if (oppDeadLong && L.gold >= 800) {
      // 8-sekunders-reglen (mid ca. 4 sek.): hans respawn + gåturen er din gratis recall.
      add('oppgone', `${name(opp)} is gone for ${Math.round(opp.respawn)} sec - push the wave and recall now (free recall)`, 70.5, `oppgone:${Math.round((t + opp.respawn) / 5)}`,
        { say: `${name(opp)} is dead - push and recall now` });
    }
  }
  // Den ene recall-linje (samme regel som stemmen i announce, der siger den - her kun vinduet).
  const rl = recallLine(L);
  if (rl) add('recall', rl.text, 57, `recall:${Math.floor(t / RECALL_EVERY)}`);
  // Kæmp ikke lige efter et objective - skub bølger eller gå hjem (fjenden har brugt tiden til at samle sig).
  const lastObj = [...(L.events || [])].reverse().find((e) => ['DragonKill', 'BaronKill', 'HeraldKill', 'HordeKill'].includes(e.EventName));
  if (alive && lastObj && t - lastObj.EventTime <= 20 && L.allies.some((p) => isPlayer(p, lastObj.KillerName)) && lastObj.EventName !== 'BaronKill') {
    add('afterobj', 'You took it - don\'t fight now: push the waves or recall', 63, `afterobj:${lastObj.EventTime}`);
  }
  if (alive && myLane === 'mid' && laning && me.level >= 7) add('push7', 'Level 7: stop freezing - push the wave fast, and use the time to ward or roam', 33, 'push7',
    { say: 'Level 7 - push fast, then ward or roam' });
  if (alive && !jungle && t < COACH_LANE_END && t >= 300 && oppDeadLong && opp.respawn >= 15) {
    add('plates', 'Plates fall at 14:00 - hit the tower while they\'re dead', 49, `plates:${Math.round((t + opp.respawn) / 5)}`);
  }
  // Jungle (Skill Capped S16): scuttle og drage frem for voidgrubs. Scuttle-tiderne er ikke tjekket mod den nuværende
  // patch - derfor kun i vinduet.
  if (alive && jungle && t < COACH_LANE_END) {
    if (t >= 160 && t < 175) add('jgplan', 'Scuttle spawns at 2:55 - finish your clear and be ready at the river', 52, 'scuttle1', { quiet: true });
    if (t >= 285 && t < 300) add('jgplan', 'Second scuttle spawns right after 5:00 - the most valuable camp right now', 51, 'scuttle2', { quiet: true });
    const grubs = objs.find((o) => o.key === 'grubs' && (o.up || o.in <= 30));
    const drake = objs.find((o) => o.key === 'dragon' && (o.up || o.in <= 60));
    if (grubs && drake) add('jgobj', 'Dragon and Void Grubs at the same time: take Dragon - grubs are a luxury (Skill Capped S16)', 53, `jgobj:${drake.at}`,
      { say: 'Grubs and Dragon together - pick Dragon' });
  }
  // Champion-råd fra Skill Cappeds guides.
  if (alive && COACH_DARK_SEAL.has(champId) && L.gold >= 350 && t < 900 && !me.itemIds.includes(DARK_SEAL) && !me.itemIds.includes(MEJAIS)) {
    add('seal', 'Buy Dark Seal next time you\'re in base (you have 350 g)', 32, 'seal');
  }
  if (alive && champId === 'Leblanc' && me.level >= 7 && me.level <= 10) add('champ', 'LeBlanc level 7-10: your normal W hits hardest - use ult W to close the gap', 31, 'lb7', { quiet: true });
  if (alive && champId === 'Leblanc' && me.level >= 11) add('champ', 'LeBlanc level 11: ult W is strongest again', 31, 'lb11', { quiet: true });
  if (alive && champId === 'Ahri' && me.level === 3 && t < 300) add('champ', 'Ahri level 3: two Qs clear casters - push the wave and take a free recall or roam', 31, 'ahri3', { quiet: true });
  const champTips = CHAMP_COACH[champId];
  if (alive && champTips) for (const tip of champTips(L, { t, laning, J, jungle })) add('champ', tip.text, tip.prio ?? 31, tip.id, { say: tip.say, quiet: tip.quiet });

  // --- Shutdowns ---
  // "X is fed": højt én gang pr. modstander pr. kamp - delt med announce (app.fedSpoken), ellers kun vinduet.
  const fed = L.enemy?.fed?.[0];
  if (fed && alive) add('fed', `${name(fed)} is fed - only fight ${name(fed)} together with your team`, 45, `fed:${name(fed)}`,
    { say: `${name(fed)} is fed - don't fight ${name(fed)} alone`, quiet: Boolean(app.fedSpoken?.has(name(fed))) });
  for (const p of L.enemies) {
    const n = killStreak(L, p);
    // Højt én gang pr. stime (id = antal dødsfald før stimen); tallet opdateres kun i vinduet.
    if (n >= 3 && !p.isDead) { add('shutdown', `${name(p)} has ${n} kills in a row and a big shutdown - focus ${name(p)} in the next fight`, 47, `shut:${name(p)}:${killStats(L, p).deaths}`,
      { say: `${name(p)} has a big shutdown - focus ${name(p)}` }); break; }
  }
  const mine = killStreak(L, me);
  if (mine >= 3 && alive) add('shutdown', 'You have a big shutdown on you - play safe and don\'t die for nothing', 46, `myshut:${mine}`, { quiet: true });

  // --- Lige død: hvad du skal gøre anderledes (kort, mens det er frisk) ---
  const myDeath = [...(L.events || [])].reverse().find((e) => e.EventName === 'ChampionKill' && isPlayer(me, e.VictimName));
  if (myDeath && t - myDeath.EventTime <= 8) {
    const n = (L.enemies.some((p) => isPlayer(p, myDeath.KillerName)) ? 1 : 0) + (myDeath.Assisters || []).length;
    const byJungler = J && (isPlayer(J.jg, myDeath.KillerName) || (myDeath.Assisters || []).some((a) => isPlayer(J.jg, a)));
    const early = myDeath.EventTime < COACH_LANE_END;
    // Gank-teksten handler om at pushe en lane - kun for lanere. Jungleren: "track ham før du invaderer".
    const text = byJungler && early && jungle ? 'Died to their jungler - track him before invading'
      : byJungler && early ? 'Died to a gank - next time: ward the river and only push when you know where their jungler is'
        : n >= 3 ? `Died vs ${n} - don't go in before your team is there`
          : opp && isPlayer(opp, myDeath.KillerName) && completedCount(opp) > completedCount(me) ? `Died 1v1 while ${name(opp)} had more items - wait for your item before trading`
            : null;
    const say = !text ? null : byJungler && early && !jungle ? 'Died to a gank - ward river, track their jungler'
      : /^Died 1v1/.test(text) ? 'Died 1v1 - wait for your item before trading' : null;
    if (text) add('death', text, 73, `death:${myDeath.EventTime}`, { say });
  }

  // --- Farm: under 10 CS på 2 min, mens du er i live og uden kamp eller objective lige nu ---
  const farm = app.game?.farm;
  if (farm?.slow && REF.cs[LIVE_POSITION[me.position]] && !L.replay) {
    const mins = Math.round(farm.wait / 60);
    add('farm', `Under 10 CS in ${mins} minutes - ${jungle ? 'check which camps are up' : 'catch the nearest safe wave'}`, 56, `farm:${farm.since}`,
      { say: jungle ? 'Farm is slow - check your camps' : 'Farm is slow - catch the nearest safe wave' });
  }

  // --- Vision-trinket (jungle/support efter level 9) ---
  if (alive && me.level >= 9 && (jungle || me.position === 'UTILITY') && me.itemIds.includes(STEALTH_WARD) && !me.itemIds.includes(ORACLE_LENS)) {
    add('oracle', 'Switch to Oracle Lens (red trinket) next time you\'re in base', 30, 'oracle');
  }
  // AI-coachens seneste råd (hvis den er slået til) - står med i listen, mens det er frisk.
  const ai = app.coach?.ai;
  if (ai?.say && t - ai.t <= 30 && t >= ai.t) {
    add('ai', ai.say, ai.urgent ? 88 : 64, `ai:${ai.t}`);
    // Siger AI'en noget om et objective, skjules de faste råd om samme objective (ellers kan de sige det modsatte).
    const topics = AI_OBJ_TOPICS.filter((re) => re.test(ai.say));
    if (topics.length) return calls.filter((x) => x.key === 'ai' || !topics.some((re) => re.test(x.text))).sort((a, b) => b.prio - a.prio);
  }
  return calls.sort((a, b) => b.prio - a.prio);
}

// Den talte udgave af et råd: say, ellers selve teksten hvis den er kort nok. null = kun vinduet.
function coachSpoken(x) {
  if (x.quiet) return null;
  const text = x.say || x.text;
  return speakable(text) ? text : null;
}

// Burst: hvor meget af dit liv du har tabt de sidste 4 sek. (kamptid).
function hpBurst(c, L) {
  if (L.hp == null) return false;
  const h = (c.hpHist || (c.hpHist = [])).filter((x) => L.gameTime - x.t <= COACH_BURST_SEC && x.t <= L.gameTime);
  h.push({ t: L.gameTime, hp: L.hp });
  c.hpHist = h;
  return Math.max(...h.map((x) => x.hp)) - L.hp >= COACH_BURST;
}

// Hvornår hver modstanders level/CS/items sidst ændrede sig, eller han sidst var med i et kill (= sidst set).
function trackEnemySeen(c, L) {
  const seen = c.enemySeen || (c.enemySeen = new Map());
  for (const p of L.enemies) {
    const fp = `${p.level}|${p.cs}|${p.itemIds.join('.')}`;
    const s = seen.get(p.key);
    if (!s || s.fp !== fp) seen.set(p.key, { fp, t: L.gameTime });
  }
  for (const e of L.events || []) {
    if (e.EventName !== 'ChampionKill') continue;
    for (const p of L.enemies) {
      if (isPlayer(p, e.KillerName) || isPlayer(p, e.VictimName) || (e.Assisters || []).some((a) => isPlayer(p, a))) {
        const s = seen.get(p.key);
        if (s && e.EventTime > s.t) s.t = e.EventTime;
      }
    }
  }
}

// Kaldes fra live-løkken: gem rådene til vinduet og sig det vigtigste nye højt (hvis stemmen er slået til).
// Stemmen går gennem den fælles port i speak() (budget for ALT der siges højt).
function runLiveCoach(L) {
  if (!app.cfg.liveCoach) { app.coach = null; return; }
  const c = app.coach || (app.coach = { calls: [], said: new Map(), lastSay: 0, ai: null, aiCalls: 0, aiUsd: 0, aiAt: 0, aiBusy: false, aiSeen: 0, aiError: null });
  gameLogTime(L);
  L.hpBurst = hpBurst(c, L);
  trackEnemySeen(c, L);
  c.calls = liveCoachCalls(L);
  // Alle råd der vises i vinduet (de 3 øverste) gemmes i kampens coach-log - én gang pr. råd.
  const g = gameLogFile();
  for (const x of c.calls.slice(0, 3)) {
    if (g.shownIds.has(x.id)) continue;
    g.shownIds.add(x.id);
    gameLogAdd('shown', { key: x.key, text: x.text });
  }
  runAiLive(L, c);
  if (!app.cfg.voice) return;
  const now = Date.now();
  const gap = (x) => (COACH_REPEAT[x.key] || 60) * 1000;
  const fresh = c.calls.find((x) => coachSpoken(x) && now - (c.said.get(x.id) || -Infinity) > Math.max(gap(x), 30000)
    && (COACH_REPEAT_PER_ID.has(x.key) || now - (c.said.get(x.key) || -Infinity) > gap(x)));
  if (!fresh) return;
  if (speak(`coach-${fresh.key}`, coachSpoken(fresh))) {
    c.said.set(fresh.id, now);
    c.said.set(fresh.key, now);
    c.lastSay = now;
    if (fresh.key === 'fed') (app.fedSpoken || (app.fedSpoken = new Set())).add(fresh.id.replace(/^fed:/, ''));
  }
}

// Replay-test: når du ser et af dine egne replays, får live-coachen (og AI live-coachen) replayets data, som var det en
// kamp. Tilskuer-tilstanden giver ikke dit guld, liv eller mana - kun det alle kan se (level, KDA, CS, items, kill-feed).
function runReplayTest(data) {
  const t = app.replayTest;
  const m = app.me;
  const lc = (x) => String(x || '').toLowerCase();
  const mine = m && data.allPlayers.find((p) => lc(p.riotIdGameName) === lc(m.gameName) && lc(p.riotIdTagLine) === lc(m.tagLine));
  if (!mine) {
    if (!t.warned) { t.warned = true; log('Replay test: could not find your account in the replay - it must be one of your own games.'); }
    return;
  }
  // Neeko kan stå som den champion hun er forklædt som. I replayet (allerede spillet) bruges skin-navnet til at vise
  // hvem det er - ALDRIG i en rigtig kamp, hvor det ville afsløre forklædningen.
  const players = data.allPlayers.map((p) => {
    const id = /displayname_([A-Za-z]+)/.exec(p.rawSkinName || '')?.[1];
    const key = id && dd.championKeyById[id.toLowerCase()];
    return key && dd.champions[key].name !== p.championName ? { ...p, championName: dd.champions[key].name, rawChampionName: 'game_character_displayname_' + id } : p;
  });
  const L = analyzeLive({ ...data, allPlayers: players, activePlayer: { riotId: mine.riotId, summonerName: mine.summonerName } }, null);
  if (!L) return;
  L.gold = null;
  L.replay = true;
  // Replays sender ingen hændelser for monstre: Void Grubs kun 90 sek. efter spawn ("kan være taget").
  if (L.objectives) L.objectives = objectiveTimers(L.events, L.gameTime, L.score, true);
  if (!t.started) {
    t.started = true;
    app.coach = null;
    t.file = path.join(path.dirname(HISTORY_FILE), `ai-replay-test-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
    app.gameLog = { spoken: [], shown: [], shownIds: new Set(), file: t.file, replay: true };
    log(`Replay test (saved to ${path.basename(t.file)}): following ${L.me.champ?.name || 'you'} (${L.me.position || '?'}).`);
  }
  if (t.lastTime != null && L.gameTime < t.lastTime - 5) { app.coach = null; log('Replay test: rewound - starting over.'); }
  t.lastTime = L.gameTime;
  runLiveCoach(L);
  broadcast();
}

// ---------- AI live-coach (Claude) - kun med liveCoach + aiLiveCoach og en API-nøgle ----------
// Kun ved hændelser (dit kill/dødsfald, objectives, tårne, inhibitors, ace, en kamp) og ca. 60 sek. før et objective -
// aldrig mens du er død (medmindre du er i live inden for 10 sek.) - får Claude kampens tilstand lige
// nu (kun champions - ingen spillernavne) og svarer med højst ét kort råd, eller ingenting. Koster penge pr. kald:
// stopper ved aiLiveMaxUsd pr. kamp. Svaret bliver til et råd i listen (og stemmen) som de andre.
const AI_LIVE_TRIGGERS = ['jungler_seen', 'enemies_dead', 'allies_dead', 'opponent_dead', 'danger_unseen', 'none'];
const AI_LIVE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['skip', 'say', 'why', 'urgent', 'importance', 'trigger'],
  properties: {
    skip: { type: 'boolean', description: 'true unless importance >= 4 and trigger != "none".' },
    say: { type: 'string', description: 'The tip read aloud: English, at most 10 words, starts with a verb, exactly one action.' },
    why: { type: 'string', description: 'Short reason based on the numbers, at most 10 words (shown in the window). Never mention the player\'s own deaths or KDA.' },
    urgent: { type: 'boolean', description: 'true if it must be done within 10 sec.' },
    importance: { type: 'integer', minimum: 1, maximum: 5, description: '5 = changes the game in the next 30 sec (objective/fight/gank). 3 = nice to know. 1 = generic. Be harsh.' },
    trigger: { type: 'string', enum: AI_LIVE_TRIGGERS, description: 'The opening or danger the tip is based on (see the allowed triggers). "none" if there is none.' },
  },
};
// Skill Cappeds principper (genfortalt fra deres gratis videoer - docs/skill-capped-research.md). Bruges af AI-coachen
// både efter kampen og live, så rådene følger samme skole som tjeklisten.
const SC_PRINCIPLES = [
  'Coach by Skill Capped\'s principles:',
  '- Gold and stats win games, not kills. Dying is mistake no. 1 (you earn nothing while dead). Think in expected value: a safe wave beats a risky kill.',
  '- All macro starts from a pushed wave: push before you roam, before you recall and before every objective. A lost wave is the second worst thing after dying.',
  '- Recall check: the wave is pushing toward you, you have gold for a real item/component (mage approx. 1,300 g), and you check HP and mana for both of you. A bad recall beats dying.',
  '- The 8-second rule (mid approx. 4 sec.): when your lane opponent dies or recalls, his respawn + walk back is your free recall. After a solo kill before level 6: recall.',
  '- Mid: slow push early, fast push from level 7 and use the time to ward or roam. Only roam to fights your arrival turns, and only with the wave pushed.',
  '- Enemy jungler: play safe 2:30-3:30 (first gank window); each camp is 4 CS; do not push past the middle when he is not seen.',
  '- Objectives: do not group a full minute early - push mid first. "Free Baron" only when their jungler is dead or you are 2+ up for 20+ sec. Do not fight right after an objective. A single Drake is worth little outside of soul point.',
  '- Ahead: choke the enemy instead of forcing, wait for item spikes, never fight with unspent gold. Behind: trade on the other side of the map instead of walking into a lost fight.',
  '- Teamfight: never fight outnumbered; create space over max damage; kill their frontline/peel before the carry.',
  '- End the review with ONE concrete focus ("when should I freeze?" - not "wave control").',
].join('\n');

const AI_LIVE_SYSTEM = [
  'You are a Challenger League of Legends player coaching a player live by voice while he plays. You get the current game state as JSON.',
  'Answer with at most one tip: the most important thing the player should do in the next 30-60 seconds. If nothing changes his next action, set skip=true.',
  'The tip is read aloud mid-game: English, at most 10 words, starts with a verb, exactly ONE action (e.g. "Recall now - Dragon spawns in 90 seconds."). No explanation in the tip itself.',
  'Always answer in English. Set skip=true when the tip would mean the same as one in "recentTips" or "appTips", or when nothing has changed.',
  'You are only worth hearing when you name an OPENING or a DANGER the player cannot see on his own screen. Default is skip=true. Expect to skip about 3 of every 4 calls.',
  'Speak only if at least one of these is true, name it in "trigger" and in "why":',
  ' 1. jungler_seen: the enemy jungler was just shown on one side (enemyJunglerLastSeen.secAgo <= 20) -> what to do on the other side.',
  ' 2. enemies_dead: 2+ enemies dead with 20+ sec left, or the enemy jungler dead with 30+ sec left -> one objective, turret or invade.',
  ' 3. allies_dead: 2+ allies dead, or an objective spawning within 45 sec that your team cannot contest -> give it and name the trade.',
  ' 4. opponent_dead: the player\'s lane opponent died (laners) -> plates / shove / free recall.',
  ' 5. danger_unseen: a real danger he cannot see: enemy jungler unseen 90+ sec during 2:45-4:30 while the player is low on HP or mana.',
  'Never say: what to buy, "buy a Control Ward", "clear your camps", "farm", "play safe", "avoid fights", "defend base", "group with your team", "recall" because of low HP (he can see his HP), or anything that "appTips" already says in other words.',
  'Never give a tip while the player is dead unless he respawns within 10 sec AND trigger 1-3 applies.',
  'Enemy "lvl", CS, items and item gold are only updated while that enemy is visible. Treat any enemy marked "(stale Ns)" as unknown. Only kills, deaths, assists, turrets, dragons and Baron ("score", "recentEvents") are reliable - never claim a team or player is ahead or behind from items, gold, CS or levels.',
  'Only mention a turret if it is listed in "turrets" as standing.',
  'For a jungler: never tell him to recall while an objective he is taking is still in progress (see "objectiveInProgress").',
  'For a laner ("role"): Dragon/Baron timing is only a reason when his own lane is pushed and he has 50%+ HP and mana.',
  'Never mention the player\'s own deaths or KDA (it tilts him). Save mistakes for the post-game review.',
  'Short format: "Jax lvl13 2/5/2 147cs 6683g: items" = champion, level, KDA, CS, gold spent on items (roles are under "teams" in the fixed part); "DEAD 42s" = dead for 42 sec; "(stale 95s)" = that enemy\'s level, CS and items were last seen 95 sec ago and may be outdated. In the kill feed (a) is your team, (e) the enemy team and YOU the player himself. "gold" is what he can spend now - an item costs its full price (Lich Bane approx. 2,900 g), so only tell him to buy what he can afford.',
  'The data is the game\'s Live Client Data: levels, items, KDA, CS, who is dead and for how long, the kill feed (who killed whom, with assists), objectives and turrets. There are NO positions - the enemy jungler\'s location is only known from "enemyJunglerLastSeen". Never claim to know where anyone is.',
  'Think like a Challenger player:',
  '- Waves: push the wave under their turret before you recall or roam; freeze near your turret when you are ahead and their jungler is unknown.',
  '- Back timing: recall when you have gold for a key component and the wave is pushed, ideally 60-90 sec. before an objective.',
  '- Objectives: be at Dragon/Baron/Void Grubs 30-60 sec. before they spawn with prio in mid/bot; take them when enemies are dead or seen on the other side; give them up if you are behind and they are ready, and take something else instead (cross-map).',
  '- Enemy jungler: seen on one side = the other side is safe; not seen for long in laning = play safe; dead = pressure or invade.',
  '- Power spikes: level 2, 3 and 6, completed items and ult. Fight when you have spiked and he has not; wait when it is the other way around.',
  '- After laning: sidelanes with vision and info, group for objectives, Baron after a won fight or a dead carry; with Baron/Elder: pressure two lanes, no unnecessary fights.',
  '- Numbers: never fight outnumbered; when 2+ of them are dead, it is time for an objective or a turret.',
  '- Shutdowns: focus a fed carry; do not die yourself when you are worth a lot.',
  'If there is "playerWeaknesses" (measured in his own previous games), prefer the tip that fixes exactly those when the situation fits - that is where he loses the most games. Follow "junglePlan" for the first 10 minutes.',
  'You cannot see which jungle camps are up. If the player is the jungler, only send him straight to an objective when it is up or spawns within approx. 45 sec. - otherwise: clear camps on the way there.',
  'Hard rules (from Challenger reviews of your earlier tips):',
  '- Respawn windows: an enemy death is only an opening if "deadEnemies" shows enough seconds left: invade/gank 20+ sec., Dragon/Void Grubs/Herald 30+ sec., Baron 40+ sec. Never call someone dead who is not in "deadEnemies".',
  '- You do not know where the player is. Never give a "now" order that needs crossing the map (e.g. bot side to top side) unless the window is 45+ sec.; say "head toward" instead of "go now".',
  '- Objective calls: only say "take X" when X is up or spawns within 45 sec. AND (2+ enemies dead, or their jungler dead, or their jungler was just shown on the other side). If 2+ allies are dead, or "score" shows your team clearly behind on kills and objectives: give it and name the trade (camps, a turret, Void Grubs on the other side).',
  '- Keep the plan: do not reverse an objective call from "recentTips" (take/give) unless a new event in "recentEvents" changed the situation.',
  '- Fights: if 2+ kills happened in the last 10 sec. and the player is alive, only say "back off" or a cleanup action - or skip.',
  '- Jungler basics: boots by ~10 min if he has none ("noBoots"). The app already tells him when to recall - do not.',
  '- Never pull a laner off a wave for an objective that is more than 45 sec. away. Never claim a CS gap under 20.',
  '- "threats" are fed enemies: never send the player alone into the side of the map they were last involved in.',
  'If "appTips" says something different about the same objective than you, say clearly what applies (the app\'s fixed tips about the same objective are hidden).',
  SC_PRINCIPLES,
].join('\n');

// Hændelser der skal have et nyt råd med det samme. Kills kun når de vedrører dig (du dræbte, døde eller hjalp), deres
// jungler døde, eller det er en kamp (2+ kills inden for 15 sek.) - ellers kom der et kald hver 20. sek. midt i kampen.
function aiLiveTrigger(e, L) {
  if (['DragonKill', 'BaronKill', 'HeraldKill', 'HordeKill', 'AtakhanKill', 'TurretKilled', 'InhibKilled', 'Ace'].includes(e.EventName)) return true;
  if (e.EventName !== 'ChampionKill' || !L?.me) return false;
  if (isPlayer(L.me, e.KillerName) || isPlayer(L.me, e.VictimName) || (e.Assisters || []).some((a) => isPlayer(L.me, a))) return true;
  const J = enemyJunglerSeen(L);
  if (J && isPlayer(J.jg, e.VictimName)) return true;
  return (L.events || []).filter((x) => x.EventName === 'ChampionKill' && Math.abs(x.EventTime - e.EventTime) <= 15).length >= 2;
}
const AI_OBJ_TOPICS = [/drage|dragon|drake/i, /baron/i, /grubs/i, /herald/i, /atakhan/i, /elder/i];
const AI_LIVE_MIN_GAP = 30000; // højst ét kald pr. 30 sek. (også ved mange hændelser)

// Kampens tilstand til Claude - kun champions og tal. Kompakt tekst i stedet for lange JSON-objekter: input er det
// meste af prisen pr. råd, og "jeres"/"deres" i stedet for ORDER/CHAOS og tårn-koder gør det nemmere at læse rigtigt.
function aiBuilding(code, myTeam) {
  const b = parseBuilding(code);
  if (!b) return 'a turret';
  const owner = b.owner === myTeam ? 'your' : 'enemy';
  return [owner, b.tier, b.lane ? `${b.lane} ${b.kind === 'inhib' ? 'inhibitor' : 'turret'}` : (b.kind === 'inhib' ? 'inhibitor' : 'turret')].filter(Boolean).join(' ');
}
function aiLiveState(L) {
  const champ = (p) => p.champ?.name || '?';
  const items = (p) => p.itemIds.filter((id) => isCompleted(dd.items[id]) || isBoots(dd.items[id])).map(itemName);
  const c = app.coach;
  // Modstandernes level/CS/items opdateres kun mens de er synlige: "(stale Ns)" når de ikke har ændret sig (eller været
  // med i et kill) i over 30 sek. - og så ingen item-navne (de kan være forældede).
  const staleSec = (p) => {
    if (!L.enemies.includes(p)) return 0;
    const s = c?.enemySeen?.get(p.key);
    return s ? Math.max(0, Math.round(L.gameTime - s.t)) : 0;
  };
  // Roller står i den faste (cachede) del. Item-navne kun for dig og deres hold - for jeres hold er item-guld nok.
  const player = (p, withItems = true) => {
    const stale = staleSec(p) > 30;
    return `${champ(p)} lvl${p.level} ${p.kills}/${p.deaths}/${p.assists} ${p.cs}cs ${p.itemGold}g`
      + (stale ? ` (stale ${staleSec(p)}s)` : '')
      + (withItems && !stale && items(p).length ? `: ${items(p).join(', ')}` : '') + (p.isDead ? ` - DEAD ${Math.round(p.respawn)}s` : '');
  };
  const all = [...L.allies, ...L.enemies];
  const nameOf = (n) => { const p = all.find((x) => isPlayer(x, n)); return p ? (p === L.me ? 'YOU' : `${champ(p)}(${L.allies.includes(p) ? 'a' : 'e'})`) : n && /turret/i.test(n) ? 'turret' : n && /minion/i.test(n) ? 'minions' : 'other'; };
  const MON = { DragonKill: 'Dragon', BaronKill: 'Baron', HeraldKill: 'Herald', HordeKill: 'Void Grubs', AtakhanKill: 'Atakhan' };
  const recent = (L.events || []).filter((e) => L.gameTime - e.EventTime <= 90).map((e) => {
    const t = mmss(e.EventTime);
    const help = (e.Assisters || []).length ? ` (+${e.Assisters.map(nameOf).join(',')})` : '';
    if (e.EventName === 'ChampionKill') return `${t} ${nameOf(e.KillerName)} killed ${nameOf(e.VictimName)}${help}`;
    if (MON[e.EventName]) return `${t} ${nameOf(e.KillerName)} took ${MON[e.EventName]}${e.DragonType ? ' (' + e.DragonType + ')' : ''}`;
    if (e.EventName === 'TurretKilled') return `${t} ${aiBuilding(e.TurretKilled, L.me.team)} fell`;
    if (e.EventName === 'InhibKilled') return `${t} ${aiBuilding(e.InhibKilled, L.me.team)} fell`;
    if (e.EventName === 'Ace') return `${t} ACE (${e.AcingTeam === L.me.team ? 'your team' : 'enemy team'})`;
    return null;
  }).filter(Boolean).slice(-8);
  const edge = teamEdge(L);
  const sc = (team, kills) => { const x = L.score?.[team]; return x ? `${kills} kills, ${x.dragons} dragons, ${x.barons} baron, ${x.heralds} herald, ${x.turrets} turrets` : null; };
  const enemyTeam = L.me.team === 'ORDER' ? 'CHAOS' : 'ORDER';
  const J = enemyJunglerSeen(L);
  const jungle = L.me.position === 'JUNGLE' || (!L.me.position && L.me.hasSmite);
  const me = { role: L.me.position ? `you are ${({ MIDDLE: 'MID', BOTTOM: 'BOT', UTILITY: 'SUPPORT' })[L.me.position] || L.me.position}` : (jungle ? 'you are JUNGLE' : 'unknown'),
    you: player(L.me), gold: L.gold ?? 'unknown (replay - only level, KDA, CS and items are known)' };
  if (L.gameTime >= 480 && !L.me.itemIds.some((id) => isBoots(dd.items[id]))) me.noBoots = true;
  if (L.hp != null) me.hp = Math.round(L.hp * 100) + '%';
  if (L.mana != null) me.mana = Math.round(L.mana * 100) + '%';
  // Objectives. Void Grubs: live kommer HordeKill-hændelserne -> "oppe (n/3 taget)". Kun i replays ved vi det ikke.
  const objectives = (L.objectives || []).map((o) => (o.up ? (o.key === 'grubs' ? grubsText(o, L.replay)
    : L.replay ? `${o.name} spawned (kills not reported - may already be taken)` : `${o.name} up`) : `${o.name} in ${Math.round(o.in)}s`));
  // I gang: dit hold tog en grub inden for 30 sek., og der er flere tilbage.
  const grubs = (L.objectives || []).find((o) => o.key === 'grubs' && o.up);
  const lastGrub = [...(L.events || [])].reverse().find((e) => e.EventName === 'HordeKill');
  const objectiveInProgress = !L.replay && grubs && lastGrub && L.gameTime - lastGrub.EventTime <= 30 && L.allies.some((p) => isPlayer(p, lastGrub.KillerName))
    ? `your team is taking Void Grubs (${grubs.taken || 0}/3)` : null;
  return {
    gameTime: mmss(L.gameTime),
    ...me,
    yourTeam: L.allies.filter((p) => p !== L.me).map((p) => player(p, false)),
    enemyTeam: L.enemies.map((p) => player(p)),
    // Pålideligt (kill-feedet): kills, drager, Baron, Herald, tårne.
    score: { yours: sc(L.me.team, edge.kills.ally), enemy: sc(enemyTeam, edge.kills.enemy) },
    turrets: aiTurrets(L),
    objectives,
    ...(objectiveInProgress ? { objectiveInProgress } : {}),
    deadEnemies: L.enemies.filter((p) => p.isDead).map((p) => `${champ(p)} ${Math.round(p.respawn)}s left`),
    threats: L.enemies.filter((p) => p.kills - p.deaths >= 4).map((p) => `${champ(p)} ${p.kills}/${p.deaths}`),
    enemyJunglerLastSeen: J ? { champion: champ(J.jg), deadSec: J.jg.isDead ? Math.round(J.jg.respawn) : 0, lane: J.seen?.lane || null, secAgo: J.ago == null ? null : Math.round(J.ago) } : null,
    recentEvents: recent,
    appTips: (c?.calls || []).filter((x) => x.key !== 'ai').slice(0, 2).map((x) => x.text),
    recentTips: (c?.aiHistory || []).filter((x) => L.gameTime - x.t <= 180).slice(-3).map((x) => x.say),
  };
}

// Stående tårne pr. lane for begge hold (fra TurretKilled). Tårne falder udefra og ind (ydre, indre, inhibitor), så
// antallet af faldne pr. lane giver hvilke der står. Tårne uden kendt lane (fx nexus-tårne) tælles ikke.
function aiTurrets(L) {
  const lost = { ORDER: { top: 0, mid: 0, bot: 0 }, CHAOS: { top: 0, mid: 0, bot: 0 } };
  for (const e of L.events || []) {
    if (e.EventName !== 'TurretKilled') continue;
    const b = parseBuilding(e.TurretKilled);
    if (b?.kind === 'turret' && b.lane && lost[b.owner]) lost[b.owner][b.lane]++;
  }
  const TIERS = ['outer', 'inner', 'inhib'];
  const side = (team) => Object.fromEntries(['top', 'mid', 'bot'].map((lane) => [lane, TIERS.slice(Math.min(3, lost[team][lane])).join(', ') || 'none']));
  const enemyTeam = L.me.team === 'ORDER' ? 'CHAOS' : 'ORDER';
  return { yours: side(L.me.team), enemy: side(enemyTeam) };
}

// Det der ikke ændrer sig i løbet af kampen (champion-noter og wincons). Står i en system-blok med cache, så det kun
// betales fuldt én gang pr. kamp i stedet for i hvert kald.
function aiLiveStatic(L) {
  const notes = CHAMP_NOTES[L.me.champ?.id] || null;
  const w = app.wincons ? { yours: app.wincons.ally?.wincon?.name || null, enemy: app.wincons.enemy?.wincon?.name || null } : null;
  // Jungle-planen fra champion select (hvilke lanes vinder/taber matchuppet, duellen mod deres jungler).
  let plan = null;
  try { plan = jgPlan(app.wincons)?.lines?.slice(0, 4) || null; } catch {}
  // Spillerens egne målte svagheder (fra "Din coach": de råd der hænger mest sammen med hans nederlag).
  let weak = null;
  try {
    if (app.cfg.coach && L.me.position) {
      const cf = coachFor(L.me.position, Number(L.me.champ?.key) || null);
      weak = cf.advice.slice(0, 3).map((a) => `${a.title} - ${a.evidence}`);
      if (!weak.length) weak = null;
    }
  } catch {}
  const role = (p) => `${p.champ?.name || '?'}${p.position ? ' ' + p.position : ''}`;
  const teams = { you: role(L.me), yours: L.allies.filter((p) => p !== L.me).map(role), enemy: L.enemies.map(role),
    laneOpponent: L.matchup?.player?.champ?.name || null };
  return 'Fixed for this game: ' + JSON.stringify({ teams, championNotes: notes, wincons: w, junglePlan: plan, playerWeaknesses: weak });
}

// Én linje i loggen efter kampen: hvad AI live-coachen kostede.
function aiLiveSummary(c) {
  if (!c?.aiCalls) return;
  const tk = c.aiTok || {};
  log(`AI live coach: ${c.aiCalls} calls, $${c.aiUsd.toFixed(3)} total (approx. ${((c.aiUsd / c.aiCalls) * 100).toFixed(1)} cents per call; tokens in ${tk.in || 0} + cache ${tk.cr || 0}/${tk.cw || 0}, out ${tk.out || 0}).`);
}

// Må et AI-svar vises/siges? null = ja, ellers årsagen (gemmes i kampens coach-log, så alt kan gennemgås bagefter).
// out = svaret, asked = kamptid for spørgsmålet, L = kampen nu, c = coachen.
function aiLiveVerdict(out, say, asked, L, c) {
  if (out.skip || !say) return 'skip';
  if (!(Number(out.importance) >= AI_LIVE_MIN_IMPORTANCE) || out.trigger === 'none') return 'importance';
  // Svaret er for gammelt (kamptid), eller der er sket noget afgørende siden spørgsmålet: et kill med spilleren eller et objective.
  if ((L.gameTime ?? asked) - asked > AI_LIVE_MAX_LAG) return 'late';
  const changed = (L.events || []).some((e) => e.EventTime > asked && (['DragonKill', 'BaronKill', 'HeraldKill', 'HordeKill', 'AtakhanKill'].includes(e.EventName)
    || (e.EventName === 'ChampionKill' && (isPlayer(L.me, e.KillerName) || isPlayer(L.me, e.VictimName) || (e.Assisters || []).some((a) => isPlayer(L.me, a))))));
  if (changed) return 'outdated';
  // Billig forsikring ud over prompten: køb-, "clear camps"- og "spil sikkert"-råd siges aldrig.
  if (AI_LIVE_BANNED.test(say)) return 'banned';
  // Højst ét ikke-hastende AI-råd pr. 2 min. (kamptid).
  if (!out.urgent && asked - (c.aiShownAt ?? -Infinity) < AI_LIVE_TIP_GAP) return 'budget';
  // Gentager det appens egne råd lige nu (samme objective eller samme handling)? Så siges kun appens.
  const app2 = (c.calls || []).filter((x) => x.key !== 'ai').slice(0, 3);
  const sameTopic = (a, b) => AI_OBJ_TOPICS.some((re) => re.test(a) && re.test(b)) || AI_ACTIONS.some((re) => re.test(a) && re.test(b));
  if (app2.some((x) => sameTopic(say, x.say || x.text))) return 'duplicate';
  return null;
}
const AI_LIVE_MIN_IMPORTANCE = 4;
const AI_LIVE_MAX_LAG = 8;        // sek. kamptid: ældre svar er gammelt nyt
const AI_LIVE_TIP_GAP = 120;      // sek. kamptid mellem to ikke-hastende AI-råd
const AI_LIVE_DEAD_OK = 10;       // død: kun kald når du er i live igen inden for 10 sek.
const AI_ACTIONS = [/\brecall|\bback (off|now)|\bgo back\b/i, /\btake\b/i, /\bgive\b/i, /\binvade\b/i, /\bpush\b/i];
const AI_LIVE_BANNED = /^buy\b|control ward|^(clear your camps|continue your clear|start your clear|avoid fights|defend base|group with|farm\b|play safe)|^recall now - .*hp/i;

function runAiLive(L, c) {
  if (!app.cfg.aiLiveCoach || !aiKeyAvailable() || c.aiBusy || L.gameTime < 60) return;
  const max = Number(app.cfg.aiLiveMaxUsd) || 0;
  if (c.aiUsd >= max) {
    if (!c.aiCapped) { c.aiCapped = true; log(`AI live coach: stopped for this game - the spending limit ($${max}) was reached.`); }
    return;
  }
  // Død: ingen kald før du er i live igen inden for 10 sek. (17 af 51 råd i 3 kampe kom mens spilleren var død - næsten
  // alle støj). Hændelserne gemmes til da.
  if (L.me.isDead && !(L.me.respawn <= AI_LIVE_DEAD_OK)) return;
  // Replay: kamptid i stedet for uret, så et replay i 2-4x fart giver de samme kald som kampen.
  const now = L.replay ? L.gameTime * 1000 : Date.now();
  if (now - c.aiAt < AI_LIVE_MIN_GAP) return;
  // Kun hændelser (ingen faste minut-kald, intet 1:00-kald): en ny hændelse, eller et objective ca. 60 sek. før spawn
  // (ét kald pr. spawn).
  const events = L.events || [];
  const newEvent = events.some((e) => e.EventID > c.aiSeen && aiLiveTrigger(e, L));
  const asked0 = c.aiObjAsked || (c.aiObjAsked = new Set());
  const objSoon = (L.objectives || []).find((o) => !o.up && o.in <= 60 && o.in > 40 && !asked0.has(`${o.key}@${o.at}`));
  if (!newEvent && !objSoon) return;
  if (objSoon) asked0.add(`${objSoon.key}@${objSoon.at}`);
  c.aiSeen = events.reduce((m, e) => Math.max(m, e.EventID || 0), c.aiSeen);
  c.aiAt = now;
  c.aiBusy = true;
  const asked = L.gameTime;
  const state = aiLiveState(L);
  const extra = aiLiveStatic(L);
  const model = aiLiveModel();
  // Cache-punktet sidder i slutningen af system-prompten (den er ens hele kampen). Før lå det automatisk på selve
  // kampdataene, som er nye hver gang - så hvert kald betalte 25 % ekstra for at gemme noget, der aldrig blev læst igen.
  const system = [{ type: 'text', text: AI_LIVE_SYSTEM }];
  if (extra) system.push({ type: 'text', text: extra });
  system[system.length - 1].cache_control = { type: 'ephemeral' };
  let Anthropic = null;
  (async () => {
    try {
      const ai = makeAiClient();
      Anthropic = ai.Anthropic;
      const msg = await ai.client.beta.messages.create({
        model,
        max_tokens: 4000,
        // Haiku har ingen server-side fallback; Opus og Sonnet falder tilbage, hvis et svar bliver afvist.
        ...(AI_PRICES[model]?.fallback === false ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
        thinking: { type: 'adaptive' },
        // Lav effort: svaret skal komme på få sekunder midt i kampen (og færre tænke-tokens = billigere).
        output_config: { effort: 'low', format: { type: 'json_schema', schema: AI_LIVE_SCHEMA } },
        system,
        messages: [{ role: 'user', content: JSON.stringify(state) }],
      });
      const u = msg.usage || {};
      c.aiUsd += aiCost(AI_PRICES[msg.model] ? msg.model : model, u);
      c.aiCalls++;
      const tk = c.aiTok || (c.aiTok = { in: 0, cw: 0, cr: 0, out: 0 });
      tk.in += u.input_tokens || 0; tk.cw += u.cache_creation_input_tokens || 0; tk.cr += u.cache_read_input_tokens || 0; tk.out += u.output_tokens || 0;
      if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') return;
      let out;
      try { out = JSON.parse((msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('')); } catch { return; }
      if (app.coach !== c) return; // kampen er slut
      c.aiError = null;
      const say = String(out.say || '').replace(/[–—]/g, '-').trim().slice(0, 160);
      const why = String(out.why || '').replace(/[–—]/g, '-').trim().slice(0, 300);
      const Lnow = (L.replay ? null : app.live) || L;
      const dropped = aiLiveVerdict(out, say, asked, { ...Lnow, gameTime: L.replay ? asked : Lnow.gameTime }, c);
      // Alle svar (også de droppede, med årsag) gemmes i kampens coach-log ved siden af history.json.
      (c.aiTips || (c.aiTips = [])).push({ t: asked, say, why, importance: out.importance ?? null, trigger: out.trigger ?? null, urgent: Boolean(out.urgent),
        ...(dropped ? { dropped } : {}), usage: u, state });
      gameLogWrite();
      if (dropped) return;
      c.ai = { say, why, urgent: Boolean(out.urgent), t: asked };
      c.aiShownAt = asked;
      (c.aiHistory || (c.aiHistory = [])).push({ t: asked, say });
      if (L.replay) log(`AI ${mmss(asked)}: ${say}${why ? ` (${why})` : ''}`);
      c.calls = liveCoachCalls(app.live || L);
      broadcast();
    } catch (e) {
      const A = Anthropic;
      const is = (cls) => Boolean(A && A[cls] && e instanceof A[cls]);
      c.aiError = is('AuthenticationError') ? 'the API key was rejected' : is('RateLimitError') ? 'too many requests' : is('APIConnectionError') ? 'no connection to Claude' : e.message;
      if (c.aiErrorLogged !== c.aiError) { c.aiErrorLogged = c.aiError; log(`AI live coach failed: ${c.aiError}`); }
    } finally {
      c.aiBusy = false;
    }
  })();
}

// ---------- AI-coach (Claude) ----------
// Kun når du klikker "AI-coach" i kampgennemgangen, og kun med en API-nøgle. Sender kampens tal (gennemgangen fra
// klientens timeline + dine køb) til Claude og får 5-10 øjeblikke med tidspunkt, hvad der skete og hvad du skal gøre i
// stedet. Ingen navne på andre spillere sendes - kun champions. Svaret gemmes i history.json (ai).
const AI_MODEL = 'claude-opus-5-5';
// USD pr. million tokens; read = pris for cache-læsning som andel af input (cache-skrivning koster 1,25x input).
const AI_PRICES = {
  'claude-opus-5-5': { name: 'Opus 5.5', note: 'best', input: 4, output: 20, read: 0.05 },
  'claude-sonnet-5-5': { name: 'Sonnet 5.5', note: 'half price', input: 2, output: 10, read: 0.05 },
  'claude-haiku-5-5': { name: 'Haiku 5.5', note: 'cheapest', input: 0.1, output: 0.5, read: 0.1, fallback: false },
};
const AI_PRICE = AI_PRICES[AI_MODEL]; // til "kostede ca." i kampgennemgangen
const aiCost = (model, u) => {
  const p = AI_PRICES[model] || AI_PRICE;
  return ((u.input_tokens || 0) * p.input + (u.cache_creation_input_tokens || 0) * p.input * 1.25
    + (u.cache_read_input_tokens || 0) * p.input * p.read + (u.output_tokens || 0) * p.output) / 1e6;
};
const aiLiveModel = () => (AI_PRICES[app.cfg.aiLiveModel] ? app.cfg.aiLiveModel : AI_MODEL);
const AI_MAX_MOMENTS = 12;
const AI_KINDS = ['death', 'objective', 'laning', 'rotation', 'items', 'teamfight', 'vision', 'other'];
const AI_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'focus', 'moments'],
  properties: {
    summary: { type: 'string', description: '2-4 sentences about the game as a whole, in English.' },
    focus: { type: 'array', items: { type: 'string' }, description: 'The 3 most important things to practice in the next games.' },
    moments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['t', 'kind', 'title', 'happened', 'instead'],
        properties: {
          t: { type: 'integer', description: 'Game time in seconds for the moment (from the data).' },
          kind: { type: 'string', enum: AI_KINDS },
          title: { type: 'string', description: 'Short headline, at most 8 words.' },
          happened: { type: 'string', description: 'What happened, 1-2 sentences.' },
          instead: { type: 'string', description: 'What the player should concretely do instead next time, 1-2 sentences.' },
        },
      },
    },
  },
};
const AI_SYSTEM = [
  'You are an experienced League of Legends coach. You get data from one game the player played himself, and must give a game review in English.',
  'The data comes from the League client\'s timeline (one position per minute, kills, objectives and buildings with timestamps) and from the app\'s live data (the player\'s own purchases).',
  'There is no data on wards over time, abilities, summoner spells or where the enemies stood between the minutes. Never claim anything the data does not show. When you infer something (e.g. that a death was probably a gank), say that it is likely.',
  'Pick the 5-10 moments that mattered most for the game, in chronological order. Each moment must have a time t (seconds of game time) from the data, so the player can find it in the recording.',
  '"happened" describes what happened. "instead" is a direct, concrete action for next time (e.g. "Ward the enemy raptors at 6:00 and stand on the mid side of the wave"). No generic advice like "play better".',
  'Write short and direct, in English, addressed to "you", and never use the long dash (only a plain hyphen "-").',
  '"skillCappedCheck" is the app\'s own checklist (death types, free recalls, unspent gold) - use it, and set "focus" so the first item is the game\'s single most important focus.',
  SC_PRINCIPLES,
].join('\n');

const aiJobs = new Map(); // kampens nøgle -> { step, error, at }
// Udskiftes i testene (falsk klient). SDK'en pakkes ind i programfilen af scripts/build.sh (esbuild).
let makeAiClient = () => {
  const mod = require('@anthropic-ai/sdk');
  const Anthropic = mod.default || mod;
  const key = String(app.cfg.anthropicApiKey || '').trim();
  return { Anthropic, client: key ? new Anthropic({ apiKey: key }) : new Anthropic() };
};
const aiKeyAvailable = () => Boolean(String(app.cfg.anthropicApiKey || '').trim() || process.env.ANTHROPIC_API_KEY);
const aiKeyOf = (g) => (g.gameId ? `id:${g.gameId}` : `d:${g.date}`);

// Kampens tal til Claude: kun champions, aldrig spillernavne.
function aiGameData(g) {
  const r = g.review?.v >= REVIEW_MIN ? g.review : null;
  if (!r) return null;
  const champ = (id) => (id ? dd.champions[id]?.name || String(id) : null);
  const zone = (p) => (p ? `${laneAt(p[0], p[1]) || 'Jungle'}, ${(r.side === 'RED' ? p[0] + p[1] > MAP_SIZE : p[0] + p[1] < MAP_SIZE) ? 'own' : 'enemy'} half` : null);
  const st = r.stats || {};
  return {
    champion: g.champion,
    role: g.position || null,
    result: g.result === 'Sejr' ? 'Win' : g.result === 'Nederlag' ? 'Loss' : g.result || null,
    duration: mmss(durOf(g) || 0),
    side: r.side,
    kda: `${g.kills}/${g.deaths}/${g.assists}`,
    killParticipation: st.teamKills ? Math.round(((st.kills || 0) + (st.assists || 0)) / st.teamKills * 100) / 100 : null,
    csPerMin: g.csPerMin ?? null,
    laneOpponent: champ(r.opp),
    enemyJungler: champ(r.jg),
    matchupWinRate: g.matchup?.winRate ?? null,
    vision: { score: st.vision, wardsPlaced: st.wardsPlaced, wardsKilled: st.wardsKilled, controlWards: st.controlWards },
    damage: { champions: st.damage, turrets: st.turretDamage, objectives: st.objectiveDamage },
    atMinute: r.at, // cs, oppCs, guld- og XP-forskel mod lane-modstanderen ved 10 og 15 min
    goldVsLaneOpponentPerMinute: r.gold, // [minut, din guld minus hans]
    teamGoldDiffPerMinute: r.team,    // [minut, jeres guld minus deres]
    totalCsPerMinute: r.csm,                // index = minut
    yourPositionPerMinute: (r.path || []).map((p, i) => ({ minute: i + 1, place: zone(p) })),
    deaths: (r.deaths || []).map((d) => ({
      t: d.t, time: mmss(d.t), killedBy: champ(d.killer), who: d.by, enemiesAtKill: d.n, place: d.zone,
      ownHalf: d.own, level: d.lvl, deadSec: d.dead, aloneInSidelane: d.alone ?? null,
    })),
    objectives: (r.objectives || []).map((o) => ({ t: o.t, time: mmss(o.t), type: o.k, yours: o.mine, youWereDead: o.dead,
      youWereNear: o.near ?? null, alliesNear: o.al ?? null, enemiesNear: o.en ?? null })),
    ganks: (r.ganks || []).map((x) => ({ t: x.t, time: mmss(x.t), lane: x.lane, kill: x.kill, victim: champ(x.victim), diedAfter: x.died, laneGoldDiff: x.lg ?? null })),
    duelVsEnemyJungler: r.duel || null, // {6|10|15: {lvl, cs, gold}} din minus deres
    junglePlan: g.jgPlan || null, // {play, avoid}: lanes der vinder/taber matchuppet (OP.GG) fra champion select
    freeObjectivesToEnemy: (freeEpics(r) || []).map((o) => ({ time: mmss(o.t), type: o.k })),
    roams: (r.roams || []).map((x) => ({ t: x.t, time: mmss(x.t), lane: x.lane, kill: x.kill })),
    buys: (g.buys || []).map((b) => ({ t: b.t, time: mmss(b.t), item: itemName(b.id) })),
    items: (g.items || []).map(itemName),
    wincon: g.wincon || null,
    appLessons: g.lessons || [],
    skillCappedCheck: safeView(() => scReview(g)),
    championNotes: CHAMP_NOTES[dd.champions[g.championId]?.id] || null,
    shopTrips: (g.shops || []).map((x) => ({ time: mmss(x.t), gold: x.gold })),
    minutesWithUnspentGold: r.unspent || null,
  };
}

async function runAiCoach(g) {
  const key = aiKeyOf(g);
  const data = aiGameData(g);
  if (!data) return { ok: false, error: 'The game has no review yet (timeline from the client).' };
  if (!aiKeyAvailable()) return { ok: false, error: 'Missing an Anthropic API key - add it under AI coach.' };
  if (aiJobs.get(key)?.step) return { ok: false, error: 'The AI coach is already working on this game.' };
  aiJobs.set(key, { step: 'Claude is analyzing the game...', at: Date.now() });
  broadcast();
  let Anthropic = null;
  try {
    const ai = makeAiClient();
    Anthropic = ai.Anthropic;
    const msg = await ai.client.beta.messages.create({
      model: AI_MODEL,
      max_tokens: 16000,
      // Afviser Claude Opus 5.5 forespørgslen, kører API'et den igen på en fallback-model i samme kald.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: { type: 'json_schema', schema: AI_SCHEMA } },
      system: AI_SYSTEM,
      messages: [{ role: 'user', content: `Game data (JSON):\n${JSON.stringify(data)}` }],
    });
    if (msg.stop_reason === 'refusal') throw new Error('Claude refused to analyze the game.');
    if (msg.stop_reason === 'max_tokens') throw new Error('The answer was too long and got cut off - try again.');
    const text = (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    let out;
    try { out = JSON.parse(text); } catch { throw new Error('Claude sent an answer the app could not read.'); }
    const dur = durOf(g) || Infinity;
    const str = (x, n) => String(x || '').trim().slice(0, n);
    const moments = (Array.isArray(out.moments) ? out.moments : [])
      .filter((m) => m && Number.isFinite(Number(m.t)) && Number(m.t) >= 0 && Number(m.t) <= dur + 60)
      .map((m) => ({ t: Math.round(Number(m.t)), kind: AI_KINDS.includes(m.kind) ? m.kind : 'other', title: str(m.title, 120), happened: str(m.happened, 600), instead: str(m.instead, 600) }))
      .filter((m) => m.title && m.instead)
      .sort((a, b) => a.t - b.t)
      .slice(0, AI_MAX_MOMENTS);
    if (!moments.length) throw new Error('Claude found no moments in the game.');
    const u = msg.usage || {};
    const inTok = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    const outTok = u.output_tokens || 0;
    g.ai = {
      at: Date.now(),
      model: msg.model || AI_MODEL,
      summary: str(out.summary, 1200),
      focus: (Array.isArray(out.focus) ? out.focus : []).map((x) => str(x, 300)).filter(Boolean).slice(0, 5),
      moments,
      tokens: { in: inTok, out: outTok },
      usd: Math.round(((inTok * AI_PRICE.input + outTok * AI_PRICE.output) / 1e6) * 1000) / 1000,
    };
    saveHistory();
    aiJobs.delete(key);
    log(`AI coach: ${g.champion} ${new Date(g.date).toLocaleDateString('en-US')} - ${moments.length} moments (approx. $${g.ai.usd}).`);
    broadcast();
    return { ok: true };
  } catch (e) {
    const A = Anthropic;
    const is = (cls) => Boolean(A && A[cls] && e instanceof A[cls]);
    const error = is('AuthenticationError') ? 'The API key was rejected - check it under AI coach.'
      : is('PermissionDeniedError') ? 'The API key has no access to Claude Opus 5.5.'
      : is('RateLimitError') ? 'Too many requests right now - try again in a moment.'
      : is('BadRequestError') ? `Claude rejected the request: ${e.message}`
      : is('APIConnectionError') ? 'Could not reach Claude - check your internet.'
      : is('APIError') ? `Error from Claude (${e.status}): ${e.message}`
      : e.message;
    aiJobs.set(key, { step: null, error, at: Date.now() });
    log(`AI coach failed: ${error}`);
    broadcast();
    return { ok: false, error };
  }
}

// ---------- Tilstand + vindue ----------

const app = {
  cfg: DEFAULT_CONFIG,
  client: null,
  status: 'Starting...',
  pick: null,          // { championId, assignedPosition, gameMode, me, enemyIds }
  roleOverride: null,
  opponentOverride: null, // lane-modstander valgt i vinduet
  prefetched: null,       // champion hvis build allerede hentes (hover)
  runeIndex: 0,
  appliedPerks: null,     // rune-siden vi selv har sat (så vi kan se om du har ændret den)
  build: null,         // { build, position }
  rec: null,
  applied: { pickKey: null, itemKey: null },
  voice: null,         // hvad stemmen allerede har sagt i denne kamp
  plan: null,          // gameplan mod lane-modstanderen
  planKey: null,
  jungle: null,        // mest brugte jungle-ruter for din champion (kun jungle)
  jungleKey: null,
  draft: null,         // ban/counterpick-forslag før du låser
  draftKey: null,
  draftBanTurn: false, // din tur til at banne lige nu
  pickRetry: null,     // { pickKey, n, at } når buildet ikke kunne hentes - næste forsøg
  pickStatus: null,    // status efter sidste champion select-anvendelse
  jungleRetry: null,   // { key, at } når jungle-ruterne fejlede
  reconnecting: false, // spillet er væk, men klienten er stadig i kamp (crash/genforbindelse)
  shapesLogged: false, // klientens dataformat er gemt (lcu-shapes.json)
  draftStatus: null,   // 'loading' | 'error' | 'unsupported' mens der ingen draft-data er
  game: null,          // køb og forslag i den igangværende kamp (til kampoversigten)
  update: null,        // { version, url, notes } hvis en nyere version findes
  server: null,
  live: null,          // analyse af den igangværende kamp
  liveBuild: null,     // { championKey, build }
  enemyJungle: null,   // { key, side, guessed, routes } - fjendens junglers første clear
  ejKey: null,
  ejFailAt: 0,
  summonerRegion: null, // OP.GG-region fra klienten (til spejder-opslag)
  me: null,            // { key, puuid, gameName, tagLine, region } - kontoen der er logget ind (link til din OP.GG)
  meAt: 0,
  profile: null,       // din profil øverst i vinduet (klientens tal + OP.GG)
  profileAt: 0,
  profileBusy: false,
  profileAfterGame: false, // hent profilen igen efter kampen
  profileRecheckAt: 0,  // og én gang til lidt senere (LP/kamphistorik kan halte)
  puuid: null,         // din puuid (til kampgennemgangen)
  rank: null,          // { tier, division } i solo/duo fra klienten (klatre-tjekkets referencetal)
  pickMastery: null,   // { championId, points } for den champion du har låst
  recentAt: 0,         // sidst klientens kamphistorik blev hentet (tilt-tallene)
  recentBusy: false,
  phase: null,         // klientens gameflow-fase (sidst set)
  hover: null,         // { championId, position } - champion du hover/har låst i champion select
  mastery: null,       // Map championId -> { points, level } fra klienten (champion-puljen)
  replayEnv: null,     // { at, conf, dir } - klientens replay-indstillinger
  replayCfg: null,     // læst fra game.cfg: er Replay API'et slået til
  replayJob: null,     // igangværende/seneste "Se det i replayet"
  replayWatching: false, // et replay kører (så live-løkken ikke tager det for en kamp)
  replayCurrent: null, // gameId på replayet programmet startede
  remote: { enabled: false, token: null, urls: [] },
};

// Kører LCU-ændringer én ad gangen, så vinduet og løkken ikke kolliderer.
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));

function liveView() {
  const L = app.live;
  if (!L) return null;
  const item = (id) => ({ id, name: itemName(id), icon: dd.items[id]?.icon });
  const player = (p) => ({
    name: p.name,
    champion: { name: p.champ?.name || '?', icon: p.champ?.icon },
    level: p.level, kills: p.kills, deaths: p.deaths, assists: p.assists, cs: p.cs,
    isDead: p.isDead,
    items: p.itemIds.filter((id) => !dd.items[id]?.tags.includes('Trinket')).map(item),
    itemGold: p.itemGold,
    fed: L.enemy.fed.includes(p),
    me: p === L.me,
  });
  const team = (players, side) => ({
    players: players.map(player),
    kills: players.reduce((s, p) => s + p.kills, 0),
    itemGold: players.reduce((s, p) => s + p.itemGold, 0),
    ...L.score[side],
  });
  const enemySide = L.me.team === 'ORDER' ? 'CHAOS' : 'ORDER';
  const names = (list) => list.map((p) => p.champ?.name || p.name);
  return {
    gameTime: L.gameTime,
    csLive: safeView(() => csLive(L)),
    gameMode: L.gameMode,
    gold: L.gold,
    skill: L.skill,
    inventory: L.inventory && {
      ...L.inventory,
      elixir: L.inventory.elixir && { ...L.inventory.elixir, name: itemName(L.inventory.elixir.id), icon: dd.items[L.inventory.elixir.id]?.icon },
      wardTip: L.inventory.wardTip && { ...L.inventory.wardTip, name: itemName('2055'), icon: dd.items['2055']?.icon },
      bootsTip: L.inventory.bootsTip && { ...L.inventory.bootsTip, name: itemName(L.inventory.bootsTip.id), icon: dd.items[L.inventory.bootsTip.id]?.icon },
      starter: L.inventory.starter && {
        ...L.inventory.starter,
        items: L.inventory.starter.items.map((i) => ({ ...i, name: itemName(i.id), icon: dd.items[i.id]?.icon })),
      },
    },
    matchup: L.matchup && {
      name: L.matchup.player.champ?.name || L.matchup.player.name,
      icon: L.matchup.player.champ?.icon,
      winRate: L.matchup.stats?.winRate ?? null,
      games: L.matchup.stats?.games ?? null,
    },
    me: player(L.me),
    scout: safeView(scoutView) || [],
    players: safeView(playersView),
    side: L.me.team === 'CHAOS' ? 'RED' : 'BLUE', // ORDER = blå side
    vision: visionView(L),
    objectives: safeView(() => objectiveView(L)),
    lanes: laneView(L),
    allies: team(L.allies, L.me.team),
    enemies: team(L.enemies, enemySide),
    advice: L.advice.map((a) => ({
      ...item(a.id),
      cost: a.cost,
      canAfford: a.canAfford,
      reasons: a.reasons,
      adapted: a.adapted,
      inProgress: a.inProgress,
      overlayReason: a.overlayReason,
      quiet: a.quiet,
      part: a.part && { ...item(a.part.id), cost: a.part.cost },
      sell: a.sell && { ...item(a.sell), value: dd.items[a.sell].sell },
      swap: a.swap && { ...item(a.swap), value: dd.items[a.swap].sell },
    })),
    enemy: {
      adShare: L.enemy.adShare,
      apShare: L.enemy.apShare,
      fed: names(L.enemy.fed),
      armorStackers: names(L.enemy.armorStackers),
      mrStackers: names(L.enemy.mrStackers),
      healers: names(L.enemy.healers),
    },
  };
}

// Champions med camouflage/usynlighed. For dem vises (passivt, fra TAB) hvem der bærer Oracle Lens eller Control Ward.
const STEALTH_CHAMPS = new Set(['Evelynn', 'Twitch', 'Shaco', 'Rengar', 'Khazix', 'Talon', 'Akali', 'Pyke', 'Vayne', 'MonkeyKing', 'Senna', 'Qiyana']);
function visionView(L) {
  if (!STEALTH_CHAMPS.has(L.me.champ?.id)) return null;
  const who = (id) => L.enemies.filter((p) => p.itemIds.includes(id)).map((p) => p.champ?.name || p.name);
  return { lens: who('3364'), ward: who('2055') };
}

// Styrkeforhold i hver lane (level, ult, items - som på TAB). For junglere: gank-overblik.
const LANES = [['TOP', 'Top'], ['JUNGLE', 'Jungle'], ['MIDDLE', 'Mid'], ['BOTTOM', 'Bot'], ['UTILITY', 'Support']];
function laneView(L) {
  if (!L.me.position) return null;
  const rows = [];
  for (const [pos, lane] of LANES) {
    const a = L.allies.find((p) => p.position === pos);
    const b = L.enemies.find((p) => p.position === pos);
    if (!a || !b) continue;
    const name = (p) => p.champ?.name || p.name;
    const bal = balanceOf(a, b, name(b), a === L.me ? null : name(a));
    const side = (p) => ({ name: name(p), icon: p.champ?.icon, level: p.level, dead: p.isDead, kda: `${p.kills}/${p.deaths}/${p.assists}` });
    rows.push({ lane, me: a === L.me, ally: side(a), enemy: side(b), side: bal.side, label: bal.label, why: bal.why.slice(0, 2) });
  }
  return rows.length ? { jungle: L.me.position === 'JUNGLE', rows } : null;
}

const champView = (id) => ({ id, name: dd.champions[id]?.name || String(id), icon: dd.champions[id]?.icon });

function planView() {
  const p = app.plan;
  if (!p) return null;
  const item = (id) => ({ id, name: itemName(id), icon: dd.items[id]?.icon });
  const opp = app.live?.matchup?.player;
  const live = opp && String(opp.champ?.key) === p.oppKey ? opp : null; // lane-modstanderen i kampen
  return {
    opponent: champView(p.oppKey),
    me: champView(p.myKey),
    position: p.position,
    winRate: p.stats?.winRate ?? null,
    games: p.stats?.games ?? null,
    laneAdvantage: p.laneAdvantage,
    soloKill: p.soloKill,
    playStyle: p.playStyle,
    tip: p.tip,
    scaling: p.scaling,
    myCore: p.myCore.map(item),
    oppCore: p.oppCore.map(item),
    phases: p.phases || [],
    phaseNow: live ? phaseNow(app.live, p) : null,
    // Jungler: "modstanderen" er deres jungler, som næsten altid er i fog - ingen foran/bagud-dom.
    balance: live && app.live.me.position !== 'JUNGLE' ? balanceOf(app.live.me, live, p.opponent) : null,
    duels: p.duels.map((d) => ({ t: d.t, won: d.won, solo: d.solo, context: d.context })),
    record: matchupRecord(p),
    now: live ? planNow(p, app.live) : null,
    log: p.log.map((l) => ({ t: l.t, text: l.text })),
  };
}

// Dine egne kampe (gemt af programmet) med samme champion mod samme modstander.
function matchupRecord(p) {
  const oppName = dd.champions[p.oppKey]?.name;
  const games = srGames().filter((g) => String(g.championId) === p.myKey && g.matchup?.champion === oppName);
  if (!games.length) return null;
  const wins = games.filter((g) => g.result === 'Sejr').length;
  const losses = games.filter((g) => g.result === 'Nederlag').length;
  const duels = games.flatMap((g) => g.duels || []);
  return { games: games.length, wins, losses, duelsWon: duels.filter((d) => d.won).length, duelsLost: duels.filter((d) => !d.won).length };
}

function draftView() {
  const d = app.draft;
  if (!d) return null;
  return {
    position: d.position,
    myBanTurn: Boolean(d.myBanTurn),
    pool: d.pool.map(champView),
    bans: d.bans.map((b) => ({ ...champView(b.id), reason: b.reason })),
    bansFor: d.bansFor ? champView(d.bansFor) : null,
    opponent: d.opponent ? champView(d.opponent) : null,
    poolVs: d.poolVs.map((x) => ({ ...champView(x.id), winRate: x.winRate, games: x.games })),
    counters: d.counters.map((x) => ({ ...champView(x.id), winRate: x.winRate, games: x.games })),
  };
}

function historyView() {
  const games = srGames();
  if (!games.length) return null;
  const item = (id) => ({ id, name: itemName(id), icon: dd.items[id]?.icon });
  // Pr. champion: kampe, sejre (hvor kendt), gennemsnitlig KDA og hvor ofte du fulgte forslagene.
  const per = new Map();
  for (const g of games) {
    const p = per.get(g.champion) || { champion: g.champion, icon: dd.champions[g.championId]?.icon, games: 0, wins: 0, known: 0, k: 0, d: 0, a: 0, followed: [] };
    p.games++;
    if (g.result) { p.known++; if (g.result === 'Sejr') p.wins++; }
    p.k += g.kills || 0; p.d += g.deaths || 0; p.a += g.assists || 0;
    if (g.followed != null) p.followed.push(g.followed);
    per.set(g.champion, p);
  }
  return {
    wincon: app.cfg.wincons ? winconStats(games) : null,
    estimate: app.cfg.winEstimate ? safeView(() => estimateCalibration(games)) : null,
    last: { ...games[0], icon: dd.champions[games[0].championId]?.icon, items: (games[0].items || []).map(item), buys: (games[0].buys || []).map((b) => ({ ...b, ...item(b.id) })) },
    recent: games.slice(0, 10).map((g) => ({
      date: g.date, champion: g.champion, icon: dd.champions[g.championId]?.icon, result: g.result,
      kda: `${g.kills}/${g.deaths}/${g.assists}`, csPerMin: g.csPerMin, followed: g.followed,
    })),
    champions: [...per.values()].sort((a, b) => b.games - a.games).slice(0, 8).map((p) => ({
      champion: p.champion, icon: p.icon, games: p.games,
      winRate: p.known ? p.wins / p.known : null,
      kda: p.d ? (p.k + p.a) / p.d : p.k + p.a,
      followed: p.followed.length ? p.followed.reduce((s, x) => s + x, 0) / p.followed.length : null,
    })),
  };
}

// En fejl i en af de nye visninger må ikke tage resten af vinduet med sig.
function safeView(fn) {
  try { return fn(); } catch (e) { console.error(`View failed: ${e.message}`); return null; }
}

function viewModel() {
  const { pick, build: b, rec } = app;
  const base = {
    status: app.status,
    log: logLines.slice(-12),
    positions: POSITIONS,
    ddVersion: dd.version,
    live: liveView(),
    remote: app.remote.enabled ? { urls: app.remote.urls } : null,
    autostart: autostartSupported() ? autostartEnabled() : null,
    version: VERSION,
    pid: process.pid,
    // Link til din OP.GG (alle skærme) + din profil (kun før/efter kampen).
    me: safeView(profileLink),
    profile: app.live ? null : safeView(profileView),
    voice: Boolean(app.cfg.voice),
    enemyAlerts: Boolean(app.cfg.enemyAlerts),
    update: app.update && { version: app.update.version, notes: app.update.notes, canApply: IS_SEA && !RUNS_FROM_ZIP, inProgress: updateRunning, error: app.update.error || null },
    draftStatus: app.draftStatus,
    minGames: MATCHUP_MIN_GAMES, // matchup-tal med færre kampe vises som usikre
    updateCheck: { at: updateCheck.at || null, ok: updateCheck.ok, error: updateCheck.error },
    draft: draftView(),
    plan: planView(),
    jungle: app.jungle && {
      ...Object.fromEntries(['BLUE', 'RED'].filter((side) => app.jungle[side]).map((side) => [side, app.jungle[side].map((r) => ({
        camps: r.route.map((c) => CAMP_NAMES[c] || c),
        games: r.play,
        share: r.share,
      }))])),
      rate: app.jungle.rate || null, // hvor de starter (procent) pr. side
    },
    history: historyView(),
    guide: safeView(guideView),
    enemyJungle: safeView(enemyJungleView),
    reviews: app.live ? null : safeView(reviewView),
    patterns: app.live ? null : safeView(patternsView),
    climb: app.live ? null : safeView(climbView),
    csPage: app.live ? null : safeView(csView),
    // Coachen: kun før og efter kampen (under kampen kun fakta og valg).
    coach: app.live ? null : safeView(coachView),
    // Tilt-vagten også i champion select før du låser (draften).
    climbGuard: app.live || !app.cfg.climbCheck ? null : safeView(() => tiltGuard()),
    obsClips: Boolean(app.cfg.obsClips),
    recordGames: Boolean(app.cfg.recordGames),
    obs: obsWanted() ? { status: obs.status, ready: obs.ready } : null,
    // Live-coachen: de vigtigste råd lige nu (kun under kampen og kun når den er slået til).
    liveCoach: Boolean(app.cfg.liveCoach),
    coachCalls: app.live && app.cfg.liveCoach ? (app.coach?.calls || []).slice(0, 3).map((c) => ({ key: c.key, text: c.text, why: c.key === 'ai' ? app.coach?.ai?.why || null : null })) : null,
    // AI live-coachen: til/fra, forbrug i denne kamp og evt. fejl (aldrig nøglen).
    aiLive: app.cfg.liveCoach ? { on: Boolean(app.cfg.aiLiveCoach), key: aiKeyAvailable(), max: Number(app.cfg.aiLiveMaxUsd) || 0,
      calls: app.coach?.aiCalls || 0, usd: Math.round((app.coach?.aiUsd || 0) * 1000) / 1000, error: app.coach?.aiError || null, capped: Boolean(app.coach?.aiCapped),
      replayTest: app.replayTest ? { on: true, started: Boolean(app.replayTest.started), calls: app.coach?.aiCalls || 0,
        usd: Math.round((app.coach?.aiUsd || 0) * 1000) / 1000, tips: (app.coach?.aiTips || []).filter((x) => !x.dropped).slice(-6).reverse().map((x) => ({ t: mmss(x.t), say: x.say, why: x.why })) } : null,
      model: aiLiveModel(), models: Object.entries(AI_PRICES).map(([id, p]) => ({ id, name: p.name, note: p.note })) } : null,
    // AI-coachen: om der er en nøgle (selve nøglen sendes aldrig til vinduet) og prisen pr. million tokens.
    ai: app.cfg.aiCoach ? { key: aiKeyAvailable(), model: AI_MODEL, price: AI_PRICE } : null,
    // "Se det i replayet": kun før/efter kampen.
    replay: app.live ? null : safeView(replayView),
    pool: app.live ? null : safeView(championPoolView),
    // Champion select: én linje om den champion du hover/har låst (din egen pulje i rollen).
    poolPick: app.live || !app.hover ? null : safeView(() => poolPick(app.hover.championId, app.hover.position)),
    wincons: safeView(winconsView),
    jgPlan: app.wincons && (!app.live || app.live.gameTime < 600) ? safeView(() => jgPlan(app.wincons)) : null,
    estimate: app.cfg.winEstimate ? safeView(estimateView) : null,
    myRunes: app.live ? null : safeView(myRunesView),
  };
  if (!pick || !b || !rec) return base;
  if (app.cfg.patterns) {
    const p = safeView(() => patternsFor(pick.championId, b.position));
    if (p) base.patternsPick = { games: p.games, minGames: PATTERN_MIN_GAMES, lines: p.lines.slice(0, 2).map((l) => l.text) };
  }
  if (app.cfg.coach && !app.live) {
    const c = safeView(() => coachPick(b.position, pick.championId));
    if (c) base.coachPick = c;
  }
  if (app.cfg.climbCheck) {
    const f = safeView(() => climbFocus(b.position));
    const pm = app.pickMastery?.championId === pick.championId ? app.pickMastery.points : null;
    const champName = dd.champions[pick.championId]?.name || '';
    const mastery = typeof pm === 'number' && pm < MASTERY_CROSS
      ? { text: `${gnum(pm)} mastery points on ${champName}. In iTero's data (1M+ solo queue games around Gold) win rate crosses 50% at approx. ${gnum(MASTERY_CROSS)} points (approx. 20 games); below 10,000 it sits around 44%.`, url: MASTERY_URL } : null;
    if (f || mastery) base.climbPick = { focus: f?.focus || null, guard: f?.guard || null, mastery };
  }
  const champ = dd.champions[pick.championId] || { name: `Champion ${pick.championId}` };
  const stats = roleStats(b);
  const rune = (id) => ({ name: runeName(id), icon: dd.runes[id]?.icon || null });
  return {
    ...base,
    champion: { name: champ.name, icon: champ.icon },
    position: b.position,
    roleOverride: app.roleOverride,
    gameMode: pick.gameMode,
    patch: b.build.version,
    patchNote: b.build.thinPatch ? `Patch ${b.build.newestVersion} is new and has too few games yet - using ${b.build.version}` : null,
    games: stats?.play,
    winRate: stats?.winRate,
    statsScope: stats?.scope,
    runeIndex: app.runeIndex,
    championId: pick.championId,
    runeOptions: rec.runeOptions.map((r) => ({
      primary: rune(r.primary_page_id),
      secondary: rune(r.secondary_page_id),
      primaryRunes: r.primary_rune_ids.map(rune),
      secondaryRunes: r.secondary_rune_ids.map(rune),
      shards: r.stat_mod_ids.map(runeName),
      games: r.mine ? null : r.play,
      winRate: r.mine ? null : r.win / r.play,
      matchup: r.matchup || null,
      mine: Boolean(r.mine),
    })),
    matchup: rec.matchup && {
      id: rec.matchup.id,
      name: rec.matchup.name,
      icon: dd.champions[rec.matchup.id]?.icon,
      winRate: rec.matchup.stats?.winRate ?? null,
      games: rec.matchup.stats?.games ?? null,
      manual: rec.matchup.manual,
    },
    spells: (app.appliedSpells || rec.spells || []).map((id) => ({ name: spellName(id), icon: dd.spells[id]?.icon })),
    skills: rec.skills,
    blocks: rec.blocks.map((bl) => ({
      title: bl.type,
      items: bl.items.map((i) => ({ id: i.id, count: i.count, name: itemName(i.id), icon: dd.items[i.id]?.icon })),
    })),
    notes: rec.notes,
    enemy: pick.enemyIds.length ? {
      champions: pick.enemyIds.map((id) => ({ id, name: dd.champions[id]?.name || '?', icon: dd.champions[id]?.icon })),
      adShare: rec.enemy?.adShare ?? null,
      apShare: rec.enemy?.apShare ?? null,
    } : null,
  };
}

// ---------- Start med computeren ----------

const AUTOSTART_FILE = {
  win32: path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'LoL Rune Helper.lnk'),
  darwin: path.join(os.homedir(), 'Library', 'LaunchAgents', 'dk.tvginvest.lolrunehelper.plist'),
}[process.platform];

const autostartSupported = () => Boolean(AUTOSTART_FILE);
const autostartEnabled = () => Boolean(AUTOSTART_FILE) && fs.existsSync(AUTOSTART_FILE);
// Som færdig programfil: start programmet selv. Fra kilde: node + scriptet.
const launchCommand = () => (IS_SEA ? [process.execPath] : [process.execPath, path.join(__dirname, 'lol-helper.js')]);
const xmlEscape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function setAutostart(on) {
  if (!on) {
    fs.rmSync(AUTOSTART_FILE, { force: true });
    return;
  }
  const [cmd, ...args] = launchCommand();
  args.push('--autostart'); // starter uden at åbne browseren
  if (process.platform === 'win32') {
    // Genvej i Start-mappen (minimeret vindue). Værdier via miljøvariabler, så stier med mellemrum er sikre.
    const ps = '$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:LRH_LNK);' +
      '$s.TargetPath=$env:LRH_TARGET;$s.Arguments=$env:LRH_ARGS;$s.WorkingDirectory=$env:LRH_DIR;$s.WindowStyle=7;$s.Save()';
    await new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-Command', ps], {
      windowsHide: true,
      env: { ...process.env, LRH_LNK: AUTOSTART_FILE, LRH_TARGET: cmd, LRH_ARGS: args.map((a) => `"${a}"`).join(' '), LRH_DIR: APP_DIR },
    }, (err) => (err ? reject(err) : resolve())));
  } else {
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dk.tvginvest.lolrunehelper</string>
  <key>ProgramArguments</key>
  <array>${[cmd, ...args].map((a) => `<string>${xmlEscape(a)}</string>`).join('')}</array>
  <key>WorkingDirectory</key><string>${xmlEscape(APP_DIR)}</string>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${xmlEscape(path.join(APP_DIR, 'lol-helper.log'))}</string>
  <key>StandardErrorPath</key><string>${xmlEscape(path.join(APP_DIR, 'lol-helper.log'))}</string>
</dict>
</plist>
`;
    fs.mkdirSync(path.dirname(AUTOSTART_FILE), { recursive: true });
    fs.writeFileSync(AUTOSTART_FILE, plist);
  }
}

const sseClients = new Set();
function broadcast() {
  if (!sseClients.size) return;
  let data;
  try {
    data = `data: ${JSON.stringify(viewModel())}\n\n`;
  } catch (e) {
    // Ikke log() her - den kalder broadcast() igen.
    console.error(`Error in window data: ${e.message}`);
    return;
  }
  for (const res of sseClients) res.write(data);
}

function setStatus(msg) {
  if (msg === app.status) return;
  app.status = msg;
  log(msg);
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
  });
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Telefon-adgang: hemmelig nøgle gemt ved siden af programmet, så QR-koden virker igen næste gang.
function setupRemote(cfg) {
  if (!cfg.remoteAccess) return;
  const file = path.join(APP_DIR, 'remote-token.txt');
  let token;
  try { token = fs.readFileSync(file, 'utf8').trim(); } catch {}
  if (!/^[a-f0-9]{32}$/.test(token || '')) {
    token = randomBytes(16).toString('hex');
    try { fs.writeFileSync(file, token); } catch { log('Could not save the phone key - it will change on next start.'); }
  }
  app.remote = { enabled: true, token, urls: [] };
}

// Tailscale-adresser ligger i 100.64.0.0/10. Trafikken dér er krypteret af Tailscale;
// wifi/LAN er almindelig HTTP, hvor nøglen kan aflyttes - derfor kun med "remoteLan": true.
const isTailscale = (ip) => {
  const [x, y] = String(ip || '').replace(/^::ffff:/, '').split('.').map(Number);
  return x === 100 && y >= 64 && y <= 127;
};

function remoteUrls(port) {
  const urls = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      const tailscale = isTailscale(a.address);
      if (!tailscale && !app.cfg.remoteLan) continue;
      urls.push({ label: tailscale ? 'Tailscale' : 'Wifi/network', url: `http://${a.address}:${port}/?token=${app.remote.token}` });
    }
  }
  return urls.sort((a, b) => (a.label === 'Tailscale' ? -1 : 1) - (b.label === 'Tailscale' ? -1 : 1));
}

// Tilladte Host-headers: beskytter mod DNS-rebinding (en fremmed side der "bliver" 127.0.0.1).
// Med telefon-adgang genberegnes listen løbende: ny IP fra routeren eller Tailscale startet efter programmet.
const allowedHosts = new Set();
const remoteRefresh = { port: 0, timer: null, at: 0 };
function setAllowedHosts(port) {
  remoteRefresh.port = port;
  remoteRefresh.at = Date.now();
  allowedHosts.clear();
  for (const h of ['127.0.0.1', 'localhost']) allowedHosts.add(`${h}:${port}`);
  if (!app.remote.enabled) return;
  const before = app.remote.urls.map((u) => u.url).join(' ');
  app.remote.urls = remoteUrls(port);
  const changed = app.remote.urls.map((u) => u.url).join(' ') !== before;
  if (changed) for (const u of app.remote.urls) log(`Phone (${u.label}): ${u.url}`);
  if ((changed || !remoteRefresh.timer) && !app.remote.urls.length) {
    log(app.cfg.remoteLan ? 'Phone: no network found yet.' : 'Phone: Tailscale not found (yet). Use Tailscale, or set "remoteLan": true in config.json for wifi.');
  }
  if (changed) broadcast();
  for (const u of app.remote.urls) allowedHosts.add(new URL(u.url).host);
  // Egne navne: computerens navn og fx et Tailscale MagicDNS-navn fra "remoteHosts" i config.json.
  const names = [os.hostname(), ...(Array.isArray(app.cfg.remoteHosts) ? app.cfg.remoteHosts : [])];
  for (const n of names) if (n) allowedHosts.add(`${String(n).toLowerCase()}:${port}`);
  if (!remoteRefresh.timer) {
    remoteRefresh.timer = setInterval(() => setAllowedHosts(remoteRefresh.port), 60 * 1000);
    remoteRefresh.timer.unref();
  }
}

// Sammenlign nøgler i konstant tid (ingen tids-lækage af hvor mange tegn der passer).
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

function startWindowServer(port) {
  const html = readAsset('gui.html');
  // En fejl i en forespørgsel må aldrig vælte programmet - svar 500 og log den.
  const server = http.createServer((req, res) => handleRequest(req, res, html).catch((e) => {
    log(`Error in the window: ${e.message}`);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end();
  }));
  return listenWithFallback(server, port);
}

async function handleRequest(req, res, html) {
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const host = String(req.headers.host || '').toLowerCase();
  // Ukendt Host med telefon-adgang: måske ny IP/Tailscale siden sidst - genberegn (højst hvert 5. sek.).
  if (allowedHosts.size && !allowedHosts.has(host) && app.remote.enabled && Date.now() - remoteRefresh.at > 5000) setAllowedHosts(remoteRefresh.port);
  if (allowedHosts.size && !allowedHosts.has(host)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Unknown address');
  }
  if (!LOOPBACK.has(req.socket.remoteAddress)) {
    if (!app.cfg.remoteLan && !isTailscale(req.socket.localAddress)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Phone access only works via Tailscale. Set "remoteLan": true in config.json to allow wifi.');
    }
    const { token } = app.remote;
    let query = null;
    try { query = new URL(req.url, 'http://x').searchParams.get('token'); } catch {}
    if (token && safeEqual(query, token)) {
      res.writeHead(302, { 'Set-Cookie': `lrh=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 3600}`, Location: '/' });
      return res.end();
    }
    const cookie = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith('lrh='))?.slice(4);
    if (!token || !safeEqual(cookie, token)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Missing key - scan the QR code in the window on the computer.');
    }
  }
  // POST kun som JSON: en fremmed hjemmeside kan ikke sende det uden CORS-forespørgsel, som vi ikke besvarer.
  if (req.method === 'POST' && req.headers['content-type'] !== 'application/json') return json(415, { error: 'JSON only' });
  if (req.method === 'GET' && req.url === '/') {
    // no-store: efter en opdatering skal vinduet altid hente den nye side (se pageVersion i gui.html).
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(html);
  }
  if (req.method === 'GET' && req.url === '/state') return json(200, viewModel());
  if (req.method === 'GET' && req.url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(viewModel())}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    // Vinduet åbnes: tjek for ny version, hvis det er mere end 10 min siden sidst.
    checkUpdateIfStale(10 * 60 * 1000);
    return;
  }
  if (req.method === 'POST' && req.url === '/api/check-update') {
    await checkUpdate();
    return json(200, { ok: updateCheck.ok, update: app.update?.version || null });
  }
  if (req.method === 'POST' && req.url === '/api/rune') {
    const { index } = await readBody(req);
    try {
      // Tjek inde i køen: en ny champion kan være låst, mens klikket ventede.
      await serial(() => {
        if (!app.rec?.runeOptions[index] || !app.client) throw Object.assign(new Error('No rune page to choose'), { badRequest: true });
        return applyRuneChoice(index);
      });
      return json(200, { ok: true });
    } catch (e) {
      if (e.badRequest) return json(400, { error: e.message });
      log(`Error: ${e.message}`);
      return json(500, { error: e.message });
    }
  }
  // Mine runer: træet til editoren, startside for en champion, og gem/slet din side.
  // Skift guide-build (null = programmets anbefaling). Gælder resten af kampen.
  if (req.method === 'POST' && req.url === '/api/guide-build') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const { key } = await readBody(req);
    const champ = app.live ? app.live.me.champ?.key : app.pick?.championId;
    const list = champ != null ? guideList(champ, 11, app.live?.me || null) : null;
    if (!list || (key != null && !list.some((b) => b.key === key))) return json(400, { error: 'Unknown build' });
    app.guideChoice = key == null ? null : { champ: String(champ), key };
    if (app.live) app.live.guide = guideFor(champ, app.live.enemies.map((p) => p.champ?.key).filter(Boolean), app.live.me);
    broadcast();
    return json(200, { ok: true });
  }
  if (req.method === 'POST' && req.url === '/api/cs-goal') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const v = Number((await readBody(req)).goal);
    if (!(v === 0 || (v >= 5 && v <= 10))) return json(400, { error: 'Goal must be 0 (auto) or 5-10' });
    app.cfg.csGoal = v;
    saveConfigValue('csGoal', v);
    broadcast();
    return json(200, { ok: true });
  }
  // Menuens sider under en kamp: live-strømmen udelader dem, så vinduet henter dem, når du åbner en side.
  if (req.method === 'GET' && req.url === '/api/pages') {
    return json(200, { profile: safeView(profileView), reviews: safeView(reviewView), patterns: safeView(patternsView), climb: safeView(climbView),
      csPage: safeView(csView), coach: safeView(coachView), pool: safeView(championPoolView), myRunes: safeView(myRunesView) });
  }
  if (req.method === 'GET' && req.url === '/api/accounts') return json(200, await accountsView(LOOPBACK.has(req.socket.remoteAddress)));
  if (req.method === 'POST' && req.url === '/api/accounts') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const b = await readBody(req);
    const list = accountList();
    try {
      if (b.remove) saveAccounts(list.filter((a) => accountId(a) !== String(b.remove)));
      else {
        const a = parseAccount(b.account, b.region);
        if (list.some((x) => accountId(x) === accountId(a))) throw new Error('That account is already on the list');
        if (list.length >= ACCOUNT_MAX) throw new Error(`At most ${ACCOUNT_MAX} accounts`);
        const short = (v) => String(v || '').trim().slice(0, 60);
        saveAccounts([...list, { ...a, login: short(b.login), note: short(b.note) }]);
      }
    } catch (e) { return json(400, { error: e.message }); }
    return json(200, { ok: true });
  }
  if (req.method === 'GET' && req.url === '/api/rune-trees') return json(200, runeTreesView());
  if (req.method === 'POST' && req.url === '/api/rune-start') {
    const championId = Number((await readBody(req)).championId);
    if (!dd.champions[championId]) return json(400, { error: 'Ukendt champion' });
    try {
      return json(200, await runeStartPage(championId));
    } catch (e) {
      return json(200, { page: null, source: null, error: `Could not fetch OP.GG's page (${e.message})` });
    }
  }
  if (req.method === 'POST' && req.url === '/api/my-runes') {
    const { championId: rawId, page, fromClient } = await readBody(req);
    const championId = Number(rawId);
    if (!dd.champions[championId]) return json(400, { error: 'Ukendt champion' });
    let clean = null;
    try {
      if (fromClient) {
        if (!app.client) throw new Error('The League client is not running');
        clean = validRunePage(pageFromClient(await lcu(app.client, 'GET', '/lol-perks/v1/currentpage')));
      } else if (page) clean = validRunePage(page);
    } catch (e) {
      return json(400, { error: `The page cannot be saved: ${e.message}` });
    }
    try {
      saveMyRunes(championId, clean);
      const applied = await serial(() => reapplyMyRunes(championId)).catch((e) => { log(`Error (runes): ${e.message}`); return false; });
      broadcast();
      return json(200, { ok: true, applied, page: clean });
    } catch (e) {
      return json(500, { error: e.message });
    }
  }
  if (req.method === 'POST' && req.url === '/api/role') {
    const { position } = await readBody(req);
    if (position !== null && !POSITIONS.includes(position)) return json(400, { error: 'Unknown role' });
    app.roleOverride = position;
    app.applied.pickKey = null; // løkken anvender igen med ny rolle
    app.pickRetry = null;
    log(position ? `Role set manually to ${position}.` : 'Role: automatic.');
    return json(200, { ok: true });
  }
  if (req.method === 'POST' && req.url === '/api/opponent') {
    const { championId } = await readBody(req);
    if (championId !== null && !app.pick?.enemyIds.includes(Number(championId))) return json(400, { error: 'Not on the enemy team' });
    app.opponentOverride = championId === null ? null : Number(championId);
    app.applied.itemKey = null; // løkken opdaterer med den nye modstander
    return json(200, { ok: true });
  }
  if (req.method === 'POST' && req.url === '/api/update') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    // Dobbeltklik (vinduet tegner knappen igen under download): kun én opdatering ad gangen.
    if (updateRunning) return json(409, { error: 'The update is already running' });
    const running = applyUpdate();
    json(200, { ok: true });
    broadcast(); // vinduet viser "Opdaterer..." og deaktiverer knappen
    try {
      await running;
    } catch (e) {
      updateFailed(e);
    }
    return;
  }
  if (req.method === 'POST' && req.url === '/api/voice') {
    const { enabled } = await readBody(req);
    app.cfg.voice = Boolean(enabled);
    saveConfigValue('voice', app.cfg.voice);
    log(app.cfg.voice ? 'Voice turned on.' : 'Voice turned off.');
    if (app.cfg.voice) { lastSpoken.clear(); speak('test', 'Voice is on'); }
    return json(200, { ok: true, enabled: app.cfg.voice });
  }
  if (req.method === 'POST' && req.url === '/api/obs') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const { enabled } = await readBody(req);
    app.cfg.obsClips = Boolean(enabled);
    saveConfigValue('obsClips', app.cfg.obsClips);
    if (app.cfg.obsClips) {
      log('OBS clips turned on - connects to OBS when a game is running.');
      obs.nextTry = 0;
      if (app.live) obsConnect();
    } else {
      if (!obsWanted() && !obsRecordingNow()) { obsClose(); obs.status = null; }
      log('OBS clips turned off.');
    }
    broadcast();
    return json(200, { ok: true, enabled: app.cfg.obsClips });
  }
  // Optag hele kampen med OBS. Slås det fra midt i en kamp, stoppes optagelsen stadig ved kampens slut.
  if (req.method === 'POST' && req.url === '/api/record') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const { enabled } = await readBody(req);
    app.cfg.recordGames = Boolean(enabled);
    saveConfigValue('recordGames', app.cfg.recordGames);
    if (app.cfg.recordGames) {
      log('Game recording turned on - OBS records the next game (requires OBS with WebSocket enabled).');
      obs.nextTry = 0;
      if (app.live) {
        obsConnect();
        if (obs.ready) obsStartRecording().then((r) => setObsStatus(r === true ? 'OBS connected - the game is being recorded.' : r)).catch(() => {});
      }
    } else {
      if (!obsWanted() && !obsRecordingNow()) { obsClose(); obs.status = null; }
      log(obsRecordingNow() ? 'Recording turned off - the current recording stops when the game ends.' : 'Game recording turned off.');
    }
    broadcast();
    return json(200, { ok: true, enabled: app.cfg.recordGames });
  }
  // Live-coach (direkte råd under kampen). Vinduet spørger først, fordi det er mod Riots regler.
  if (req.method === 'POST' && req.url === '/api/live-coach') {
    const { enabled } = await readBody(req);
    app.cfg.liveCoach = Boolean(enabled);
    saveConfigValue('liveCoach', app.cfg.liveCoach);
    if (!app.cfg.liveCoach) app.coach = null;
    log(app.cfg.liveCoach ? 'Live coach turned on (live tips during the game).' : 'Live coach turned off.');
    broadcast();
    return json(200, { ok: true, enabled: app.cfg.liveCoach });
  }
  // AI live-coach (Claude under kampen) - koster penge pr. råd, derfor kun fra computeren selv.
  if (req.method === 'POST' && req.url === '/api/ai-live') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const { enabled, model, replayTest } = await readBody(req);
    if (replayTest !== undefined) {
      app.replayTest = replayTest ? { started: false } : null;
      if (!replayTest && !app.live) app.coach = null;
      log(replayTest ? 'Replay test turned on: start a replay in League and the AI live coach gives you tips along the way (costs the same as a game).' : 'Replay test turned off.');
      broadcast();
      return json(200, { ok: true, replayTest: Boolean(app.replayTest) });
    }
    if (model !== undefined) {
      if (!AI_PRICES[model]) return json(400, { error: 'Unknown model' });
      app.cfg.aiLiveModel = model;
      saveConfigValue('aiLiveModel', model);
      log(`AI live coach now uses ${AI_PRICES[model].name}.`);
      broadcast();
      return json(200, { ok: true, model });
    }
    app.cfg.aiLiveCoach = Boolean(enabled);
    saveConfigValue('aiLiveCoach', app.cfg.aiLiveCoach);
    log(app.cfg.aiLiveCoach ? `AI live coach turned on (max $${Number(app.cfg.aiLiveMaxUsd) || 0} per game).` : 'AI live coach turned off.');
    broadcast();
    return json(200, { ok: true, enabled: app.cfg.aiLiveCoach });
  }
  // AI-coachens API-nøgle: gemmes i config.json, logges aldrig og sendes aldrig tilbage til vinduet.
  if (req.method === 'POST' && req.url === '/api/ai-key') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const key = String((await readBody(req)).key || '').trim();
    if (key.length > 300 || /\s/.test(key)) return json(400, { error: 'That does not look like an API key' });
    app.cfg.anthropicApiKey = key;
    saveConfigValue('anthropicApiKey', key);
    log(key ? 'AI coach: API key saved.' : 'AI coach: API key removed.');
    broadcast();
    return json(200, { ok: true });
  }
  // Kør AI-coachen på en kamp (koster penge - kun på dit klik og kun fra computeren selv). Svaret kommer via /events.
  if (req.method === 'POST' && req.url === '/api/ai-coach') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    if (!app.cfg.aiCoach) return json(400, { error: 'The AI coach is turned off (aiCoach)' });
    const { key } = await readBody(req);
    const g = history.games.find((x) => aiKeyOf(x) === key);
    if (!g) return json(404, { error: 'Game not found' });
    if (!aiGameData(g)) return json(409, { error: 'The game has no review yet (timeline from the client).' });
    if (!aiKeyAvailable()) return json(409, { error: 'Missing an Anthropic API key - add it under AI coach.' });
    if (aiJobs.get(key)?.step) return json(409, { error: 'The AI coach is already working on this game.' });
    runAiCoach(g).catch(() => {});
    return json(202, { ok: true });
  }
  // "Se det i replayet": kun fra computeren selv, kun dine egne kampe (fra history.json).
  if (req.method === 'POST' && req.url === '/api/replay') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const { gameId, t } = await readBody(req);
    if (!(Number(gameId) > 0) || !(Number(t) >= 0)) return json(400, { error: 'Missing game and time' });
    const r = await startReplay(Number(gameId), Number(t));
    return json(r.ok ? 200 : 409, r);
  }
  // Slå replay-spring til/fra: ændrer KUN EnableReplayApi i League's game.cfg (med backup) - på dit klik.
  if (req.method === 'POST' && req.url === '/api/replay-jump') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const { enabled } = await readBody(req);
    const r = await setReplayJump(Boolean(enabled));
    broadcast();
    return json(r.ok ? 200 : 409, r);
  }
  if (req.method === 'POST' && req.url === '/api/review-old') {
    if (!app.cfg.matchReview) return json(400, { error: 'Game review is turned off (matchReview)' });
    const r = await reviewOlderGames();
    broadcast();
    return json(r.ok ? 200 : 409, r);
  }
  // "Find klip til mine kampe": kobl OBS-klip i optagemappen til kampene (kun fra computeren selv).
  if (req.method === 'POST' && req.url === '/api/find-clips') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const r = await findClipsForGames();
    broadcast();
    return json(200, r);
  }
  // Video af dine dødsfald: kun fra computeren selv og kun filer programmet selv har gemt (se allowedClip).
  if ((req.method === 'GET' && req.url.startsWith('/clip?')) || (req.method === 'POST' && req.url === '/api/open-clip')) {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    const wanted = req.method === 'GET' ? new URL(req.url, 'http://x').searchParams.get('f') : (await readBody(req)).file;
    const file = allowedClip(wanted);
    if (!file) return json(403, { error: 'Not a clip from the app' });
    if (req.method === 'GET') return serveClip(req, res, file);
    if (!fs.existsSync(file)) return json(404, { error: 'The file no longer exists' });
    openFile(file);
    return json(200, { ok: true });
  }
  if (req.method === 'POST' && req.url === '/api/autostart') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { error: 'Only from the computer itself' });
    if (!autostartSupported()) return json(400, { error: 'Not supported here' });
    if (RUNS_FROM_ZIP) return json(400, { error: ZIP_HINT });
    const { enabled } = await readBody(req);
    try {
      await setAutostart(Boolean(enabled));
      log(enabled ? 'Now starts automatically with the computer.' : 'No longer starts automatically.');
      broadcast();
      return json(200, { ok: true, enabled: autostartEnabled() });
    } catch (e) {
      log(`Error: could not change autostart: ${e.message}`);
      return json(500, { error: e.message });
    }
  }
  json(404, { error: 'Not found' });
}

function listenWithFallback(server, port) {
  // Efter en opdatering lukker den gamle version om lidt: vent på samme port i stedet for at tage en ny.
  let waitForOld = process.argv.includes('--updated') ? 40 : 0;
  return new Promise((resolve, reject) => {
    const tryListen = (p, attempts) => {
      server.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && waitForOld-- > 0) return setTimeout(() => tryListen(p, attempts), 250);
        if (e.code === 'EADDRINUSE' && attempts > 0) return tryListen(p + 1, attempts - 1);
        reject(e);
      });
      // Uden telefon-adgang kun 127.0.0.1: vinduet kan ikke nås fra andre maskiner.
      server.listen(p, app.remote.enabled ? '0.0.0.0' : '127.0.0.1', () => {
        app.server = server;
        resolve(server.address().port);
      });
    };
    tryListen(port, 10);
  });
}

function openBrowser(url) {
  if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '', url], { windowsHide: true });
  else if (process.platform === 'darwin') execFile('open', [url]);
  else execFile('xdg-open', [url]);
}

// ---------- Champion select ----------

function titleFor() {
  const champ = dd.champions[app.pick.championId]?.name || `Champion ${app.pick.championId}`;
  return `${champ} ${app.build.position}`;
}

const perkKey = (r) => [...r.primary_rune_ids, ...r.secondary_rune_ids, ...r.stat_mod_ids].join(',');

async function applyRuneChoice(index) {
  const rune = app.rec.runeOptions[index];
  await applyRunes(app.client, rune, titleFor());
  app.runeIndex = index;
  app.appliedPerks = perkKey(rune);
  log(`  Runes: ${runeName(rune.primary_page_id)}: ${rune.primary_rune_ids.map(runeName).join(', ')} | ${runeName(rune.secondary_page_id)}: ${rune.secondary_rune_ids.map(runeName).join(', ')} | ${rune.stat_mod_ids.map(runeName).join(', ')}`);
}

async function applyItems() {
  const { cfg, rec } = app;
  if (cfg.setItemSet) await applyItemSet(app.client, app.pick.championId, titleFor(), rec.blocks);
  for (const note of rec.notes) log(`  Adapted: ${note}`);
  for (const block of rec.blocks) {
    const items = block.items.map((i) => (i.count > 1 ? `${i.count}x ` : '') + itemName(i.id)).join(', ');
    log(`  ${block.type}: ${items}`);
  }
  if (cfg.setItemSet) log(`  Item set "${PREFIX}${titleFor()}" is in the in-game shop.`);
}

// Runer/summoners venter højst så længe på lane-modstanderen; kommer den senere, opdateres bagefter.
const MATCHUP_WAIT_MS = 1500;
const PENDING = Symbol('pending');

async function handlePick(pick, pickKey, itemKey) {
  const { cfg } = app;
  const fullApply = pickKey !== app.applied.pickKey;
  app.pick = pick;
  const champName = dd.champions[pick.championId]?.name || `Champion ${pick.championId}`;
  if (pick.gameMode === 'CHERRY' || !buildMode(pick.gameMode, pick.mapId)) {
    app.applied = { pickKey, itemKey };
    app.pickStatus = 'Champion select - no builds for this game mode.';
    return log(pick.gameMode === 'CHERRY'
      ? `${champName}: Arena has no runes - skipping.`
      : `${champName}: game mode ${pick.gameMode} has no builds on OP.GG - skipping.`);
  }

  if (fullApply) {
    app.build = null;
    app.rec = null;
    app.runeIndex = 0;
    app.appliedSpells = null;
    app.appliedPerks = null;
    app.plan = null; // gameplanen fra en anden champion/rolle må ikke blive stående
    app.planKey = null;
    const position = app.roleOverride || POSITION_MAP[pick.assignedPosition];
    if (app.pickMastery?.championId !== pick.championId) fetchPickMastery(pick.championId).catch(() => {});
    try {
      app.build = await getBuild(cfg, pick.championId, position, pick.gameMode, pick.mapId);
    } catch (e) {
      // Nøglerne sættes først når buildet er hentet: løkken prøver igen med stigende pause (15 sek. -> 1 min).
      const n = app.pickRetry?.pickKey === pickKey ? app.pickRetry.n + 1 : 1;
      const waitS = Math.min(15 * n, 60);
      app.pickRetry = { pickKey, n, at: Date.now() + waitS * 1000 };
      app.applied = { pickKey: null, itemKey: null };
      app.pickStatus = `Champion select - could not fetch build from OP.GG, retrying in ${waitS} sec.`;
      log(`Could not fetch build for ${champName}: ${e.message}`);
      return;
    }
  }
  if (!app.build) return;
  app.applied = { pickKey, itemKey };
  app.pickRetry = null;
  const build = app.build;
  const matchupP = findMatchup(pick, build);
  const matchup = fullApply ? await Promise.race([matchupP, sleep(MATCHUP_WAIT_MS).then(() => PENDING)]) : await matchupP;
  if (matchup === PENDING) {
    // OP.GG er langsom: sæt runer/summoners/item set nu, og skift til matchup-data når de kommer
    // (runerne kun hvis auto-siden er urørt - samme vej som når modstanderholdet ændrer sig).
    await applyRec(pick, null, true);
    matchupP
      .then((m) => m && serial(() => {
        if (app.build !== build || app.applied.itemKey !== itemKey) return;
        return applyRec(pick, m, false);
      }))
      .then(() => broadcast(), (e) => log(`Error: ${e.message}`));
  } else {
    await applyRec(pick, matchup, fullApply);
  }
  app.pickStatus = 'Champion select - build set.';
}

// Anbefaling ud fra buildet + (evt.) lane-modstanderen, og sæt runer, summoners og item set.
// Hvert trin har sin egen fejlhåndtering, så en afvist rune-side ikke også koster spells og item set.
async function applyRec(pick, matchup, fullApply) {
  const { cfg } = app;
  const champName = dd.champions[pick.championId]?.name || `Champion ${pick.championId}`;
  const step = async (what, fn) => {
    try { await fn(); } catch (e) { log(`Error (${what}): ${e.message}`); }
  };
  const prevMatchup = app.rec?.matchup?.id ?? null;
  app.lastMatchup = matchup;
  app.rec = recommend(app.build.build, cfg, pick.enemyIds, matchup, pick.gameMode === 'ARAM' ? 12 : 11, pick.championId);
  const matchupChanged = (app.rec.matchup?.id ?? null) !== prevMatchup;
  // Rune-valgene kan være omrokeret (matchup-side først) - peg på den side der faktisk er sat.
  if (app.appliedPerks) app.runeIndex = app.rec.runeOptions.findIndex((r) => perkKey(r) === app.appliedPerks);
  // Gameplan mod lane-modstanderen og jungle-ruter (i baggrunden - runer/items venter ikke på dem).
  if (app.rec.matchup) ensurePlan(pick.championId, app.rec.matchup.id, app.build.position, app.build.build);
  else { app.plan = null; app.planKey = null; }
  ensureJungleRoutes(String(pick.championId), app.build.position);

  if (fullApply) {
    const stats = roleStats(app.build);
    log(`${champName} (${app.build.position}) - patch ${app.build.build.version || '?'}` +
      (app.build.build.thinPatch ? ` (${app.build.build.newestVersion} has too few games yet)` : '') +
      (stats ? `, ${stats.play.toLocaleString('en-US')} games, ${pct(stats.winRate)} WR (${stats.scope})` : ''));
    if (cfg.setRunes && app.rec.runeOptions.length) await step('runes', () => applyRuneChoice(0));
    if (cfg.setSpells && app.rec.spells) {
      await step('summoners', async () => {
        app.appliedSpells = await applySpells(app.client, cfg, pick.me, app.rec.spells);
        log(`  Summoners: ${spellName(app.appliedSpells[0])} (D) + ${spellName(app.appliedSpells[1])} (F)`);
      });
    }
    if (app.rec.skills.start.length) log(`  Skills: start ${app.rec.skills.start.join(' > ')}, max ${app.rec.skills.max.join(' > ')}`);
  } else {
    log(matchupChanged && app.rec.matchup
      ? `Lane opponent: ${app.rec.matchup.name}${app.rec.matchup.manual ? ' (picked manually)' : ''} - updating for ${champName}.`
      : `The enemy team changed - updating items for ${champName}.`);
    const top = app.rec.runeOptions[0];
    if (cfg.setRunes && top?.matchup && app.appliedPerks && perkKey(top) !== app.appliedPerks) {
      // Matchup-runer kun hvis du ikke selv har ændret auto-siden.
      await step('runes', async () => {
        if (await autoPageUntouched()) {
          await applyRuneChoice(0);
          log(`  Runes switched to the matchup vs ${top.matchup}.`);
        } else {
          log(`  You changed the rune page yourself - the matchup runes vs ${top.matchup} are a tab in the window.`);
        }
      });
    }
  }
  await step('item set', applyItems);
}

async function autoPageUntouched() {
  try {
    const page = await lcu(app.client, 'GET', '/lol-perks/v1/currentpage');
    return Boolean(page?.name?.startsWith(PREFIX)) && (page.selectedPerkIds || []).join(',') === app.appliedPerks;
  } catch {
    return false;
  }
}

// b = buildet da opslaget startede (app.build kan skifte undervejs, fx ved rolleskift).
async function findMatchup(pick, b = app.build) {
  if (!b || !POSITIONS.includes(b.position)) return null; // ARAM/URF har ingen lane-modstander
  const id = app.opponentOverride ?? await laneOpponent(app.cfg, b.position, pick.enemyIds);
  if (!id) return null;
  let build = null;
  try {
    build = await fetchBuild(app.cfg.region, 'ranked', pick.championId, b.position, id);
  } catch (e) {
    log(`  Could not fetch matchup data: ${e.message}`);
  }
  return { id, build, stats: matchupStats(b.build, id), manual: app.opponentOverride != null };
}

// Første rigtige champion select: gem formen af klientens svar (felter og typer - ingen navne eller id'er
// på spillere) i lcu-shapes.json, så programmets antagelser om LCU-felterne kan tjekkes bagefter.
// Kun én gang: slet filen for at få en ny.
const SHAPES_FILE = process.env.LOL_HELPER_SHAPES || path.join(APP_DIR, 'lcu-shapes.json');
const SHAPE_VALUES = new Set(['type', 'assignedPosition', 'gameMode', 'phase', 'position', 'cellId', 'actorCellId', 'localPlayerCellId',
  'championId', 'championPickIntent', 'spell1Id', 'spell2Id', 'ownedPageCount', 'mapId', 'id', 'isDeletable', 'current',
  'completed', 'isInProgress', 'isEditable', 'isActive', 'isValid', 'team', 'teamId', 'participantId', 'type', 'frameInterval']);
function shapeOf(v, key, depth = 0) {
  if (Array.isArray(v)) {
    const seen = new Map();
    for (const x of v.slice(0, 5)) { const s = shapeOf(x, key, depth + 1); seen.set(JSON.stringify(s), s); }
    return [...seen.values(), `(${v.length} items)`];
  }
  if (v && typeof v === 'object') {
    return depth > 6 ? 'object' : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shapeOf(x, k, depth + 1)]));
  }
  if (v === null || v === undefined) return null;
  return SHAPE_VALUES.has(key) && typeof v !== 'string' ? v : SHAPE_VALUES.has(key) && String(v).length <= 20 ? v : typeof v;
}

async function logLcuShapes(session) {
  if (app.shapesLogged || (process.env.LOL_HELPER_LCU && !process.env.LOL_HELPER_SHAPES)) return; // ikke mod testklienten
  app.shapesLogged = true;
  if (fs.existsSync(SHAPES_FILE)) return;
  const get = (p) => lcu(app.client, 'GET', p).catch((err) => ({ error: err.status || err.message }));
  const summoner = await get('/lol-summoner/v1/current-summoner');
  const out = {
    version: VERSION,
    champSelect: session,
    gameflow: await get('/lol-gameflow/v1/session'),
    pages: await get('/lol-perks/v1/pages'),
    inventory: await get('/lol-perks/v1/inventory'),
    currentpage: await get('/lol-perks/v1/currentpage'),
    summoner,
    itemSets: summoner?.summonerId ? await get(`/lol-item-sets/v1/item-sets/${summoner.summonerId}/sets`) : null,
  };
  try {
    fs.writeFileSync(SHAPES_FILE, JSON.stringify({ date: new Date().toISOString(), ...shapeOf(out) }, null, 1));
    log(`Client data format saved in ${path.basename(SHAPES_FILE)} (fields and types only).`);
  } catch {}
}

async function tick() {
  const { cfg } = app;
  if (!app.client) {
    app.client = await findClient();
    if (!app.client) { setStatus('Waiting for the League client...'); return 3000; }
  }
  const phase = await lcu(app.client, 'GET', '/lol-gameflow/v1/gameflow-phase');
  if (app.phase !== phase) { app.phase = phase; broadcast(); }
  // Din OP.GG-link: hvem er logget ind (kun GET, højst hvert minut) - også under kampen, så linket altid står der.
  refreshIdentity().catch(() => {});
  if (phase === 'InProgress') app.profileAfterGame = true;
  if (phase !== 'ChampSelect') {
    if (app.hover) { app.hover = null; broadcast(); }
    // Replay-knappen: klientens replay-indstillinger (kun GET, kun når klienten er ledig).
    if (!REPLAY_BUSY[phase] && !app.live) refreshReplayEnv().catch(() => {});
    setStatus(phase === 'InProgress' ? 'In game - good luck!' : 'Connected to the client - waiting for champion select.');
    if (app.applied.pickKey) {
      app.applied = { pickKey: null, itemKey: null };
      app.roleOverride = null;
      app.opponentOverride = null;
    }
    app.pickRetry = null;
    app.pickStatus = null;
    app.prefetched = null;
    if (app.draft || app.draftKey || app.draftStatus) { app.draft = null; app.draftKey = null; app.draftStatus = null; }
    // Tilbage i lobbyen uden kamp (fx dodge): vis ikke den gamle champion select.
    if ((app.pick || app.enemyJungle) && ['None', 'Lobby', 'Matchmaking', 'ReadyCheck'].includes(phase)) { clearPick(); broadcast(); }
    if (['None', 'Lobby', 'EndOfGame'].includes(phase)) {
      upgradeOldReviews(phase);
      refreshRecentGames().catch(() => {});
      // Din profil: ved start, efter hver kamp (+ igen 2 min efter, LP kan halte) og ellers højst hvert 10. min.
      const after = app.profileAfterGame || (app.profileRecheckAt && Date.now() > app.profileRecheckAt);
      if (app.profileAfterGame) { app.profileAfterGame = false; app.profileRecheckAt = Date.now() + 120000; } else if (after) app.profileRecheckAt = 0;
      refreshProfile(Boolean(after)).catch(() => {});
    }
    return cfg.pollMs;
  }
  const session = await lcu(app.client, 'GET', '/lol-champ-select/v1/session');
  const me = session.myTeam?.find((m) => m.cellId === session.localPlayerCellId);
  app.replayWatching = false; // i champion select kører der ikke et replay
  // Champion-puljen: den champion du hover (eller har låst) i din rolle.
  const hv = me?.championId > 0 ? me.championId : me?.championPickIntent;
  const hvPos = app.roleOverride || POSITION_MAP[me?.assignedPosition] || null;
  if ((app.hover?.championId || 0) !== (hv > 0 ? hv : 0) || (hv > 0 && app.hover?.position !== hvPos)) {
    app.hover = hv > 0 ? { championId: hv, position: hvPos } : null;
    broadcast();
  }
  const pickPending = (session.actions || []).flat()
    .some((a) => a.actorCellId === session.localPlayerCellId && a.type === 'pick' && !a.completed);
  try { updateEnemyJungleSelect(session, me); } catch {}
  try { winconsFromSession(session); } catch {}
  if (!(me?.championId > 0) || pickPending) {
    setStatus('Champion select - waiting for you to lock in a champion.');
    if (me) updateDraft(session, me);
    // Hent buildet allerede mens du hover, så runerne sættes i samme sekund du låser
    // (og matchup-buildet, når lane-modstanderen er kendt fra draften).
    const hover = me?.championId || me?.championPickIntent;
    const hoverPos = app.roleOverride || POSITION_MAP[me?.assignedPosition];
    const hoverOpp = app.draft?.opponent;
    const prefetch = `${hover}|${hoverOpp || ''}`;
    if (hover > 0 && prefetch !== app.prefetched) {
      app.prefetched = prefetch;
      getBuild(cfg, hover, hoverPos, 'CLASSIC').catch(() => {});
      if (hoverOpp && POSITIONS.includes(hoverPos)) fetchBuild(cfg.region, 'ranked', hover, hoverPos, hoverOpp).catch(() => {});
    }
    return cfg.pollMs;
  }
  const enemyIds = (session.theirTeam || []).map((m) => m.championId).filter((id) => id > 0).sort((a, b) => a - b);
  const pickKey = `${me.championId}:${me.assignedPosition}:${app.roleOverride || ''}`;
  const itemKey = `${pickKey}|${enemyIds.join(',')}|${app.opponentOverride ?? ''}`;
  // Fejlede buildet sidst, ventes der lidt før næste forsøg (handlePick sætter pausen).
  const retryWait = app.pickRetry?.pickKey === pickKey && Date.now() < app.pickRetry.at;
  if ((pickKey !== app.applied.pickKey || itemKey !== app.applied.itemKey) && !retryWait) {
    let gameMode = app.pick?.gameMode;
    let mapId = app.pick?.mapId;
    if (pickKey !== app.applied.pickKey || !app.pick) {
      setStatus('Champion select - fetching build...');
      // Svarer klienten ikke, prøves igen næste gang i stedet for at gætte på Summoner's Rift.
      const flow = await lcu(app.client, 'GET', '/lol-gameflow/v1/session').catch(() => null);
      if (!flow) return cfg.pollMs;
      gameMode = flow.gameData?.queue?.gameMode || flow.map?.gameMode || 'CLASSIC';
      mapId = flow.map?.id ?? flow.gameData?.queue?.mapId;
    }
    await serial(() => handlePick({ championId: me.championId, assignedPosition: me.assignedPosition, gameMode, mapId, me, enemyIds }, pickKey, itemKey));
    broadcast();
    logLcuShapes(session).catch(() => {});
  }
  setStatus(app.pickStatus || 'Champion select - build set.');
  return cfg.pollMs;
}

// ---------- Kun én kopi ----------
// Låsefil pr. port med pid + den port der faktisk lyttes på. Lægges FØR Data Dragon hentes, så to hurtige
// starter (dobbeltklik, autostart + klik) ikke begge starter, og en kopi der lytter på port+1 også findes.
const instanceLockFile = (port) => path.join(os.tmpdir(), `lol-rune-helper-${port}.lock`);
const instanceLock = { file: null };

function claimInstanceLock(port, actualPort = null) {
  if (!port) return;
  instanceLock.file = instanceLockFile(port);
  try { fs.writeFileSync(instanceLock.file, JSON.stringify({ pid: process.pid, port: actualPort })); } catch {}
}

// Returnerer { pid, port } for en anden kørende kopi, eller null (så ejer vi låsen).
async function otherInstance(port) {
  const file = instanceLockFile(port);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, port: null }), { flag: 'wx' });
      instanceLock.file = file;
      return null;
    } catch (e) {
      if (e.code !== 'EEXIST') return null; // kan ikke låse (fx skrivebeskyttet temp) - fortsæt som før
    }
    let other = null;
    try { other = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    if (other?.pid && other.pid !== process.pid && pidAlive(other.pid)) {
      // Den anden kopi starter stadig (henter data): vent op til 30 sek. på at den lytter.
      for (let i = 0; i < 60 && !other.port && pidAlive(other.pid); i++) {
        await sleep(500);
        try { other = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      }
      if (pidAlive(other.pid)) return other;
    }
    fs.rmSync(file, { force: true }); // efterladt af en kopi der ikke kører mere
  }
  return null;
}

process.on('exit', () => {
  if (!instanceLock.file) return;
  try {
    if (JSON.parse(fs.readFileSync(instanceLock.file, 'utf8')).pid === process.pid) fs.rmSync(instanceLock.file, { force: true });
  } catch {}
});

async function main() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 18) {
    console.error(`Requires Node 18 or newer (you have ${process.versions.node}). Get it at https://nodejs.org`);
    process.exit(1);
  }
  app.cfg = loadConfig();
  if (process.env.LOL_HELPER_PORT) app.cfg.port = Number(process.env.LOL_HELPER_PORT);
  if (process.env.LOL_HELPER_NO_WINDOW) app.cfg.openWindow = false;
  if (process.env.LOL_HELPER_REMOTE) app.cfg.remoteAccess = true;
  const updated = process.argv.includes('--updated');
  if (process.argv.includes('--autostart') || updated) app.cfg.openWindow = false; // efter opdatering genforbinder vinduet selv
  if (updated) {
    claimInstanceLock(app.cfg.port); // den gamle version lukker om lidt - overtag låsen
    try { fs.writeFileSync(UPDATE_PIDFILE, String(process.pid)); } catch {} // så den gamle kan stoppe os, hvis vi ikke kommer op
  }
  if (RUNS_FROM_ZIP) log(`Note: ${ZIP_HINT}`);

  // Kører programmet allerede? Så åbn bare dets vindue i stedet for at starte en kopi.
  const other = app.cfg.port && !updated ? await otherInstance(app.cfg.port) : null;
  const runningPort = other?.port || app.cfg.port;
  if (app.cfg.port && !updated) {
    try {
      const running = await fetch(`http://127.0.0.1:${runningPort}/state`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json());
      if (running && 'ddVersion' in running) {
        console.log('LoL Rune Helper is already running - opening the window.');
        // Bed den kørende kopi om at tjekke for opdatering (ældre versioner svarer 404 - det er ok).
        fetch(`http://127.0.0.1:${runningPort}/api/check-update`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(5000) }).catch(() => {});
        if (!process.argv.includes('--autostart')) openBrowser(`http://127.0.0.1:${runningPort}`);
        setTimeout(() => process.exit(0), 1500);
        return;
      }
    } catch {}
  }

  log(`LoL Rune Helper ${VERSION} starting...`);
  // Vinduet startes før Data Dragon, så det kan vise "Venter på internet" i stedet for at programmet lukker.
  setupRemote(app.cfg);
  const port = await startWindowServer(app.cfg.port);
  claimInstanceLock(app.cfg.port, port);
  const url = `http://127.0.0.1:${port}`;
  log(`Window: ${url}`);
  if (app.remote.enabled) {
    app.remote.urls = remoteUrls(port);
    for (const u of app.remote.urls) log(`Phone (${u.label}): ${u.url}`);
  }
  setAllowedHosts(port);
  if (app.cfg.openWindow) openBrowser(url);
  const ddVersion = await loadStaticDataWithRetry();
  if (IS_SEA) {
    // Ryd op efter en opdatering først nu, hvor vi lytter OG har data (= den gamle version har set os som sunde):
    // indtil da kan den gamle version rulle tilbage til .old.
    // På Windows er .old låst, til den gamle proces er lukket - prøv derfor igen lidt senere.
    fs.rm(UPDATE_PIDFILE, { force: true }, () => {});
    // Aldrig mens en opdatering kører: så er .old den backup, der skal rulles tilbage til.
    const rmOld = () => { if (!updateRunning) fs.rm(`${process.execPath}.old`, { force: true }, () => {}); };
    rmOld();
    setTimeout(rmOld, 5000).unref();
    setTimeout(rmOld, 60000).unref();
  }
  log(`Data Dragon ${ddVersion} loaded. Builds from OP.GG (${app.cfg.region}, ${app.cfg.buildChoice}).`);
  // OBS-klip der ikke står ved en kamp (fx efter en genstart midt i kampen) kobles til kampene - kun filer, intet netværk.
  try { recoverClips(); broadcast(); } catch (e) { log(`Clips: could not scan the recording folder (${e.message}).`); }
  setInterval(refreshStaticData, 15 * 60 * 1000); // ny patch / tilbage fra offline
  if (app.cfg.liveAdvice) liveLoop();
  pruneCache();
  setInterval(pruneCache, 3600 * 1000);
  if (app.cfg.autoUpdate) {
    checkUpdate();
    setInterval(checkUpdate, 3600 * 1000); // hver time
  }

  for (;;) {
    let wait = app.cfg.pollMs;
    try {
      wait = await tick();
    } catch (e) {
      if (['ECONNREFUSED', 'ECONNRESET', 'EPIPE'].includes(e.code)) {
        app.client = null;
        app.summonerRegion = null;
        app.puuid = null;
        app.me = null; app.meAt = 0; app.profile = null; app.profileAt = 0; // ny klient kan være en anden konto
        setStatus('Lost connection to the client - searching again...');
      } else {
        log(`Error: ${e.message}`);
      }
    }
    await sleep(wait);
  }
}

// Sikkerhedsnet: en overset fejl i en baggrundsopgave skal logges, ikke lukke programmet.
process.on('unhandledRejection', (e) => {
  try { log(`Error (unexpected): ${e?.message || e}`); } catch {}
});

main().catch((e) => {
  console.error(e);
  if (IS_SEA) setTimeout(() => process.exit(1), 30000); // hold vinduet åbent så fejlen kan læses
  else process.exit(1);
});
