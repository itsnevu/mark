import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fetchSnapshot } from './providers.js';
import { readCache, writeCache } from './cache.js';
import { CATALOG, DEFAULT_WATCH, MAX_WATCH, bySymbol } from './catalog.js';

const PORT = Number(process.env.PORT ?? 7777);
const HOST = process.env.HOST ?? '127.0.0.1';
const TICK = Number(process.env.TICK_MS ?? 15_000);
const STALE = Number(process.env.STALE_MS ?? 60_000);

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

const clients = new Map();
const history = new Map();
let state = { at: 0, assets: [], error: null };

function parseWatch(raw) {
  const picked = String(raw ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => bySymbol.has(s));
  const uniq = [...new Set(picked)].slice(0, MAX_WATCH);
  return new Set(uniq.length ? uniq : DEFAULT_WATCH);
}

function frame(watch) {
  const body = JSON.stringify({
    at: state.at,
    ageMs: state.at ? Date.now() - state.at : null,
    stale: !state.at || Date.now() - state.at > STALE,
    assets: state.assets.filter((a) => watch.has(a.symbol)),
    error: state.error,
    history: Object.fromEntries([...watch].map((s) => [s, history.get(s) ?? []])),
  });
  return `data: ${body}\n\n`;
}

function broadcast() {
  for (const [res, watch] of clients) res.write(frame(watch));
}

async function tick() {
  try {
    const assets = await fetchSnapshot();
    state = { at: Date.now(), assets, error: null };
    for (const a of assets) {
      if (a.usd == null) continue;
      const series = history.get(a.symbol) ?? [];
      series.push(a.usd);
      if (series.length > 60) series.shift();
      history.set(a.symbol, series);
    }
    await writeCache(state);
  } catch (err) {
    state = { ...state, error: String(err?.message ?? err) };
  }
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const watch = parseWatch(url.searchParams.get('watch'));

  if (url.pathname === '/api/catalog') {
    return send(res, 200, 'application/json', JSON.stringify({ max: MAX_WATCH, assets: CATALOG }));
  }

  if (url.pathname === '/api/snapshot') {
    return send(res, 200, 'application/json', frame(watch).slice(6));
  }

  if (url.pathname === '/api/stream') {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    res.write(frame(watch));
    clients.set(res, watch);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (url.pathname === '/api/refresh') {
    tick();
    return send(res, 202, 'application/json', '{"ok":true}');
  }

  serveStatic(res, url.pathname);
});

const cached = await readCache();
if (cached?.assets?.length) {
  state = { at: cached.at ?? 0, assets: cached.assets, error: null };
}

server.listen(PORT, HOST, () => {
  const url = `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`;
  console.log(`pulse-card → ${url}`);
  if (!process.env.NO_OPEN) {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
    exec(`${cmd} ${url}`);
  }
});

await tick();
setInterval(tick, TICK);
