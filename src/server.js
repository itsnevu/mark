import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { exec, execFile, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fetchLive } from './live.js';
import { fetchSnapshot } from './providers.js';
import { readCache, writeCache } from './cache.js';
import { CATALOG, GROUPS, MAX_WATCH } from './catalog.js';
import { FONTS, LIMITS, MAX_HOLDINGS, MAX_RULES, SOUNDS, catalogForEditor, defaults, flushConfig, loadConfig, saveConfig, validate } from './config.js';
import { getLogo } from './logos.js';
import { CURRENCIES, getFx, startFx, stopFx } from './fx.js';
import { getOhlc, providerStatus } from './ohlc.js';
import { portfolioTotals } from '../public/portfolio.js';
import {
  acknowledge,
  activeAlarm,
  alertHistory,
  describeRule,
  evaluate,
  loadAlertState,
  onAlarmChange,
  pruneRules,
  snooze,
  snoozeUntil,
  testAlarm,
} from './alerts.js';

// Never below 10 s: the free CoinGecko API is rate-limited.
const TICK = Math.max(10_000, Number(process.env.TICK_MS ?? 20_000));
const LIVE_TICK = Math.max(2_000, Number(process.env.LIVE_TICK_MS ?? 5_000)); // exchange prices
const STALE = Number(process.env.STALE_MS ?? 60_000);
const HISTORY_MS = 61 * 60_000; // alerts look back up to 60 minutes
const SPARK_POINTS = 60;

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'); // app contents (read-only in builds)
const ROOT = path.join(REPO, 'public');
const ADMIN_HTML = path.join(REPO, 'desktop', 'admin.html');
const OVERLAY_PS1 = path.join(REPO, 'desktop', 'overlay.ps1');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const PAGES = { '/edit': ADMIN_HTML, '/wallpaper': path.join(ROOT, 'wallpaper.html'), '/glow': path.join(ROOT, 'glow.html') };

let config = defaults();
let configSource = 'default';
let launching = false;
let boundPort = 0;
let hooks = {}; // filled by the desktop app (electron/main.js); empty under `npm start`

const clients = new Set();
const history = new Map(); // symbol → [{ t, p }] in USD
let state = { at: 0, assets: [], error: null };

// symbol → [usd, change1h, change24h, change7d] for every priced asset. The portfolio
// total needs holdings outside the watchlist, so this covers the whole catalog.
function quotes() {
  const pct = (v) => (v == null ? null : Math.round(v * 1000) / 1000); // this goes out with every frame: keep it short
  const out = {};
  for (const a of state.assets) {
    if (a.usd != null) out[a.symbol] = [a.usd, pct(a.change1h), pct(a.change24h), pct(a.change7d)];
  }
  return out;
}

function frame(all = false) {
  const watch = all ? new Set(state.assets.map((a) => a.symbol)) : new Set(config.symbolOrder);
  const body = JSON.stringify({
    at: state.at,
    ageMs: state.at ? Date.now() - state.at : null,
    stale: !state.at || Date.now() - state.at > STALE,
    assets: state.assets.filter((a) => watch.has(a.symbol)),
    quotes: quotes(),
    error: state.error,
    history: Object.fromEntries([...watch].map((s) => [s, (history.get(s) ?? []).slice(-SPARK_POINTS).map((x) => x.p)])),
    // Prices stay in USD; the page converts with these rates.
    currency: config.currency,
    fx: getFx(),
  });
  return `data: ${body}\n\n`;
}

const configFrame = () => `event: config\ndata: ${JSON.stringify(config)}\n\n`;
const alarmFrame = () => `event: alarm\ndata: ${JSON.stringify({ alarm: activeAlarm(), snoozedUntil: snoozeUntil() })}\n\n`;

function push(chunk) {
  for (const res of clients) res.write(chunk);
}

const broadcast = () => push(frame());
const broadcastConfig = () => {
  push(configFrame());
  broadcast();
};

onAlarmChange((alarm) => {
  push(alarmFrame());
  hooks.onAlarm?.(alarm);
});

function json(res, code, obj) {
  send(res, code, 'application/json', JSON.stringify(obj));
}

// Endpoints that change something accept local pages only: Host must be loopback
// (defeats DNS rebinding) and Origin, when present, must match.
function localOnly(req) {
  const host = String(req.headers.host ?? '');
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return false;
  const origin = req.headers.origin;
  return !origin || origin === `http://${host}`;
}

// Actions also need a custom header, which forces a CORS preflight.
const trusted = (req) => localOnly(req) && req.headers['x-mark-action'] === '1';

function readBody(req, limit = 32_768) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('payload too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const raw = await readBody(req);
  return raw ? JSON.parse(raw) : {};
}

// The legacy overlay holds the mutex Local\mark-overlay; check that, not a variable.
function overlayRunning() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-Command', "try { [Threading.Mutex]::OpenExisting('Local\\mark-overlay').Dispose(); exit 0 } catch { exit 1 }"],
      { windowsHide: true, timeout: 10_000 },
      (err) => resolve(!err),
    );
  });
}

let base = null; // last CoinGecko snapshot (price + 24 h change)
let live = new Map(); // symbol → exchange price, refreshed every LIVE_TICK

// CoinGecko row, with the price replaced by the exchange price when it is sane;
// the 1 h / 24 h / 7 d changes are rescaled to that price.
function merge(assets) {
  return assets.map((a) => {
    const p = live.get(a.symbol);
    if (p == null || a.usd == null || Math.abs(p / a.usd - 1) > 0.25) return a;
    const rescale = (pct) => (pct == null ? null : ((1 + pct / 100) * (p / a.usd) - 1) * 100);
    return { ...a, usd: p, change1h: rescale(a.change1h), change24h: rescale(a.change24h), change7d: rescale(a.change7d) };
  });
}

async function liveTick() {
  base ??= state.assets?.length ? state.assets : null; // CoinGecko not back yet: start from the cache
  if (!base) return;
  const next = await fetchLive();
  if (!next.size) return;
  live = next;
  record(merge(base));
  evaluate({ cfg: config, history, stateAt: state.at, tickMs: LIVE_TICK });
  broadcast();
}

function record(assets) {
  const now = Date.now();
  state = { at: now, assets, error: null };
  for (const a of assets) {
    if (a.usd == null) continue;
    const series = history.get(a.symbol) ?? [];
    series.push({ t: now, p: a.usd });
    while (series.length && now - series[0].t > HISTORY_MS) series.shift();
    history.set(a.symbol, series);
  }
}

async function tick() {
  try {
    base = await fetchSnapshot(); // one request for the whole catalog
    const assets = merge(base);
    const now = Date.now();
    state = { at: now, assets, error: null };
    for (const a of assets) {
      if (a.usd == null) continue;
      const series = history.get(a.symbol) ?? [];
      series.push({ t: now, p: a.usd });
      while (series.length && now - series[0].t > HISTORY_MS) series.shift();
      history.set(a.symbol, series);
    }
    await writeCache({ at: state.at, assets: state.assets });
  } catch (err) {
    state = { ...state, error: String(err?.message ?? err) };
  }
  evaluate({ cfg: config, history, stateAt: state.at, tickMs: TICK });
  broadcast();
}

function send(res, code, type, body) {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

async function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.slice(1);
  const file = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(ROOT)) return send(res, 403, 'text/plain', 'forbidden');
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error();
    send(res, 200, MIME[path.extname(file)] ?? 'application/octet-stream', await readFile(file));
  } catch {
    send(res, 404, 'text/plain', 'not found');
  }
}

/** Apply a validated config: save, broadcast, tell the desktop app. */
async function commitConfig(value) {
  config = value;
  configSource = 'mark.config.json';
  await saveConfig(config);
  pruneRules(config);
  broadcastConfig();
  hooks.onConfig?.(config);
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/catalog') {
    return json(res, 200, { max: MAX_WATCH, groups: GROUPS, assets: CATALOG.map(({ id, symbol, name, group }) => ({ id, symbol, name, group })) });
  }

  if (PAGES[url.pathname]) {
    try {
      return send(res, 200, MIME['.html'], await readFile(PAGES[url.pathname]));
    } catch {
      return send(res, 404, 'text/plain', `${url.pathname} is missing`);
    }
  }

  if (url.pathname === '/api/config' && req.method === 'GET') {
    if (url.searchParams.get('reload') === '1') {
      ({ config, source: configSource } = await loadConfig());
      pruneRules(config);
      broadcastConfig();
      hooks.onConfig?.(config);
    }
    if (url.searchParams.get('meta') === '1') {
      return json(res, 200, {
        config,
        source: configSource,
        defaults: defaults(),
        fonts: FONTS,
        limits: LIMITS,
        currencies: CURRENCIES,
        sounds: SOUNDS,
        maxRules: MAX_RULES,
        maxHoldings: MAX_HOLDINGS,
        maxWatch: MAX_WATCH,
        groups: GROUPS,
        catalog: catalogForEditor(),
        fx: getFx(),
        desktop: Boolean(hooks.desktop),
        version: hooks.version ?? null,
      });
    }
    return json(res, 200, config);
  }

  if (url.pathname === '/api/config' && req.method === 'PUT') {
    if (!localOnly(req)) return json(res, 403, { errors: ['local requests only'] });
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
      return json(res, 415, { errors: ['content-type must be application/json'] });
    }
    let input;
    try {
      input = JSON.parse(await readBody(req));
    } catch (err) {
      return json(res, 400, { errors: [`invalid JSON: ${err.message}`] });
    }
    const result = validate(input);
    if (result.errors) return json(res, 400, { errors: result.errors });
    try {
      await commitConfig(result.value);
    } catch (err) {
      return json(res, 500, { errors: [`failed to write mark.config.json: ${err.message}`] });
    }
    return json(res, 200, config);
  }

  // Live preview: show unsaved settings on the real overlay without writing them.
  // { revert: true } goes back to the saved config.
  if (url.pathname === '/api/config/preview' && req.method === 'POST') {
    if (!localOnly(req) || !trusted(req)) return json(res, 403, { errors: ['local pages only'] });
    let input;
    try {
      input = JSON.parse(await readBody(req));
    } catch (err) {
      return json(res, 400, { errors: [`invalid JSON: ${err.message}`] });
    }
    if (input?.revert) {
      push(configFrame());
      hooks.onPreview?.(config);
      return json(res, 200, { ok: true });
    }
    const result = validate(input);
    if (result.errors) return json(res, 400, { errors: result.errors });
    push(`event: config
data: ${JSON.stringify(result.value)}

`);
    hooks.onPreview?.(result.value);
    return json(res, 200, { ok: true });
  }

  if (url.pathname === '/api/fx') return json(res, 200, getFx());

  // 24 h candles for one symbol (cached server-side, see ohlc.js).
  if (url.pathname === '/api/ohlc/providers') return json(res, 200, providerStatus());

  if (url.pathname === '/api/ohlc') {
    const sym = String(url.searchParams.get('symbol') ?? '').toUpperCase();
    try {
      return json(res, 200, await getOhlc(sym));
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // Light version of the snapshot, for the portfolio editor: prices only, whole catalog.
  if (url.pathname === '/api/quotes') return json(res, 200, { at: state.at, quotes: quotes() });

  // Alerts that fired, newest first (read from alerts.log).
  if (url.pathname === '/api/alerts/history') return json(res, 200, { items: await alertHistory(20) });

  if (url.pathname === '/api/alarm' && req.method === 'GET') {
    return json(res, 200, { alarm: activeAlarm(), snoozedUntil: snoozeUntil() });
  }

  const alarmAction = url.pathname.match(/^\/api\/alarm\/(ack|snooze|test)$/);
  if (alarmAction) {
    if (req.method !== 'POST') return json(res, 405, { error: 'use POST' });
    if (!trusted(req)) return json(res, 403, { error: 'local pages only' });
    if (alarmAction[1] === 'ack') return json(res, 200, { ok: acknowledge('ack') });
    if (alarmAction[1] === 'snooze') {
      snooze();
      return json(res, 200, { ok: true, snoozedUntil: snoozeUntil() });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON' });
    }
    const probe = validate({ ...config, alerts: { ...config.alerts, rules: [{ id: 'test', ...body, enabled: true }] } });
    if (probe.errors) return json(res, 400, { errors: probe.errors });
    testAlarm(probe.value.alerts.rules[0]);
    return json(res, 200, { ok: true, text: describeRule(probe.value.alerts.rules[0]) });
  }

  // Desktop-only actions (voices, speech, wallpaper, updates, sounds, window).
  const desk = url.pathname.match(/^\/api\/desktop\/([a-zA-Z]+)$/);
  if (desk) {
    const fn = hooks.actions?.[desk[1]];
    if (!fn) return json(res, 501, { error: 'only available in the desktop app' });
    if (req.method === 'GET') return json(res, 200, await fn({}));
    if (req.method !== 'POST') return json(res, 405, { error: 'use GET or POST' });
    if (!trusted(req)) return json(res, 403, { error: 'local pages only' });
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON' });
    }
    try {
      return json(res, 200, (await fn(body)) ?? { ok: true });
    } catch (err) {
      return json(res, 500, { error: String(err?.message ?? err) });
    }
  }

  if (url.pathname === '/api/overlay/launch') {
    if (req.method !== 'POST') return json(res, 405, { error: 'use POST' });
    if (!trusted(req)) return json(res, 403, { error: 'local editor only' });
    if (hooks.launchOverlay) {
      hooks.launchOverlay();
      return json(res, 202, { ok: true });
    }
    if (process.platform !== 'win32') return json(res, 501, { error: 'the overlay is Windows-only' });
    if (launching || (await overlayRunning())) return json(res, 409, { error: 'overlay is already running' });
    launching = true;
    setTimeout(() => (launching = false), 8000);
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', OVERLAY_PS1],
      { cwd: REPO, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, PORT: String(boundPort) } },
    );
    child.on('error', () => (launching = false));
    child.unref();
    return json(res, 202, { ok: true });
  }

  // Always answers with an image (logo or initials), never a 404 to an <img>.
  const logo = url.pathname.match(/^\/logo\/([A-Za-z0-9]{1,12})\.png$/);
  if (logo) {
    const sym = logo[1].toUpperCase();
    const img = await getLogo(sym, config.logos.source);
    res.writeHead(200, {
      'content-type': img.type,
      // Do not cache the fallback for long, so the real logo shows once online again.
      'cache-control': img.fallback ? 'no-store' : 'public, max-age=86400',
    });
    return res.end(img.body);
  }

  if (url.pathname === '/api/snapshot') {
    // ?all=1: every asset (the wallpaper can show assets outside the watchlist).
    return send(res, 200, 'application/json', frame(url.searchParams.get('all') === '1').slice(6));
  }

  if (url.pathname === '/api/stream') {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    res.write(configFrame());
    res.write(alarmFrame());
    res.write(frame());
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (url.pathname === '/api/refresh') {
    tick();
    return send(res, 202, 'application/json', '{"ok":true}');
  }

  serveStatic(res, url.pathname);
}

/** Current config (the desktop app reads it at boot). */
export const getConfig = () => config;

/** Save a config change made by the desktop app itself (tray, hotkeys). */
export async function updateConfig(mutate) {
  const next = structuredClone(config);
  mutate(next);
  const result = validate(next);
  if (result.errors) throw new Error(result.errors.join('; '));
  await commitConfig(result.value);
  return config;
}

/** Latest prices, for the wallpaper and ambilight renderers. */
export const getState = () => state;

/**
 * One line for the tray tooltip, e.g. "Portfolio $12,340 +1.25% 24h", in the display
 * currency. null when the total is not shown, amounts are hidden, or nothing is priced.
 */
export function portfolioSummary() {
  const p = config.portfolio;
  if (!p.show || p.hideValue || !p.holdings.length) return null;
  const key = `change${config.changeWindow}`;
  const bySym = new Map(state.assets.map((a) => [a.symbol, a]));
  const totals = portfolioTotals(p.holdings, (symbol) => {
    const a = bySym.get(symbol);
    return a?.usd == null ? null : { usd: a.usd, pct: a[key] };
  });
  if (!totals) return null;
  const rate = getFx().rates[config.currency] ?? null;
  const code = rate == null ? 'USD' : config.currency;
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: code, maximumFractionDigits: 0 }).format(totals.value * (rate ?? 1));
  const pct = totals.changePct == null ? '' : ` ${totals.changePct >= 0 ? '+' : ''}${totals.changePct.toFixed(2)}% ${config.changeWindow}`;
  return `Portfolio ${money}${pct}`;
}

/**
 * Start the server. port 0 = pick a free port (desktop app).
 * hooks (desktop only): { desktop, version, launchOverlay(), onConfig(cfg), onAlarm(alarm), actions: { name(body) } }
 * Returns { server, port, url, close() }.
 */
export async function startServer({ port = 7777, host = '127.0.0.1', hooks: desktopHooks = {}, log = console } = {}) {
  hooks = desktopHooks;
  ({ config, source: configSource } = await loadConfig());
  log.log(`config ← ${configSource}`);
  await loadAlertState();
  await startFx();

  const cached = await readCache();
  if (cached?.assets?.length) state = { at: cached.at ?? 0, assets: cached.assets, error: null };

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      log.error(`request ${req.url} failed: ${err?.stack ?? err}`);
      if (!res.headersSent) send(res, 500, 'text/plain', 'internal error');
      else res.end();
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  boundPort = server.address().port;
  const url = `http://${host === '0.0.0.0' ? 'localhost' : host}:${boundPort}`;

  tick();
  const timer = setInterval(tick, TICK);
  const liveTimer = setInterval(() => liveTick().catch(() => {}), LIVE_TICK);

  async function close() {
    clearInterval(timer);
    clearInterval(liveTimer);
    stopFx();
    for (const res of clients) res.end();
    clients.clear();
    await new Promise((resolve) => server.close(() => resolve()));
    await flushConfig();
  }

  return { server, port: boundPort, url, close };
}

// `npm start` / `node src/server.js`: port 7777, opens the browser.
const isCli = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCli) {
  const { url } = await startServer({
    port: Number(process.env.PORT ?? 7777),
    host: process.env.HOST ?? '127.0.0.1',
  });
  console.log(`mark    → ${url}`);
  console.log(`settings → ${url}/edit`);
  if (!process.env.NO_OPEN && process.env.MODE !== 'desktop') {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
    exec(`${cmd} ${url}`);
  }
}
