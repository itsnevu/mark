// ohlc.js: 24 h candles (30-minute, about 48) for the price cards, through a
// router over every free public candle API we know. No API keys.
//
// For each symbol the router tries providers in order and remembers the one that
// worked, so the next refresh goes straight there. A provider that fails at the
// network level (timeout, blocked, 429, 5xx) is put on cooldown and skipped for a
// while; a provider that simply does not list the token is skipped for that token
// only. Results are cached per symbol so rate limits are respected.
import { bySymbol } from './catalog.js';

const FRESH_MS = 60_000; // refresh at most once a minute per symbol
const RETRY_MS = 60_000; // nothing worked: wait before trying again
const TIMEOUT_MS = 4_000; // per request; blocked hosts must not stall the router
const COOLDOWN_MS = 10 * 60_000; // provider down / rate-limited: skip it this long
const MIN_CANDLES = 12;
const DAY_MS = 24 * 3600_000;

const num = Number;
const since = () => Date.now() - DAY_MS;

class NotListed extends Error {}
class ProviderDown extends Error {}

async function getJson(url, init = {}) {
  let res;
  try {
    res = await fetch(url, { ...init, headers: { accept: 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new ProviderDown(err.name === 'TimeoutError' ? 'timeout' : err.message);
  }
  if (res.status === 429 || res.status === 418 || res.status >= 500) throw new ProviderDown(`HTTP ${res.status}`);
  if (!res.ok) throw new NotListed(`HTTP ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new NotListed('bad body');
  }
}

const rows = (list, map) => (Array.isArray(list) ? list.map(map) : []);
const binanceLike = (host) => async (sym) =>
  rows(await getJson(`${host}/api/v3/klines?symbol=${sym}USDT&interval=30m&limit=48`), (r) => ({ t: num(r[0]), o: num(r[1]), h: num(r[2]), l: num(r[3]), c: num(r[4]) }));

// Each provider: async (symbol) → candles (any order), or throws NotListed / ProviderDown.
const PROVIDERS = [
  {
    name: 'hyperliquid',
    fetch: async (sym) => {
      let body;
      try {
        body = await getJson('https://api.hyperliquid.xyz/info', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'candleSnapshot', req: { coin: sym, interval: '30m', startTime: since() } }),
        });
      } catch (err) {
        // Hyperliquid answers 500 for a coin it does not list: that is "not listed", not "down".
        if (err.message === 'HTTP 500') throw new NotListed('not listed');
        throw err;
      }
      return rows(body, (r) => ({ t: num(r.t), o: num(r.o), h: num(r.h), l: num(r.l), c: num(r.c) }));
    },
  },
  { name: 'binance', fetch: binanceLike('https://api.binance.com') },
  { name: 'binance-data', fetch: binanceLike('https://data-api.binance.vision') },
  {
    name: 'bybit',
    fetch: async (sym) =>
      rows((await getJson(`https://api.bybit.com/v5/market/kline?category=spot&symbol=${sym}USDT&interval=30&limit=48`)).result?.list, (r) => ({ t: num(r[0]), o: num(r[1]), h: num(r[2]), l: num(r[3]), c: num(r[4]) })),
  },
  {
    name: 'okx',
    fetch: async (sym) => rows((await getJson(`https://www.okx.com/api/v5/market/candles?instId=${sym}-USDT&bar=30m&limit=48`)).data, (r) => ({ t: num(r[0]), o: num(r[1]), h: num(r[2]), l: num(r[3]), c: num(r[4]) })),
  },
  {
    // Gate rows: [time(s), quoteVolume, close, high, low, open, ...]
    name: 'gate',
    fetch: async (sym) => rows(await getJson(`https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${sym}_USDT&interval=30m&limit=48`), (r) => ({ t: num(r[0]) * 1000, c: num(r[2]), h: num(r[3]), l: num(r[4]), o: num(r[5]) })),
  },
  {
    name: 'htx',
    fetch: async (sym) => {
      const body = await getJson(`https://api.huobi.pro/market/history/kline?symbol=${sym.toLowerCase()}usdt&period=30min&size=48`);
      if (body.status !== 'ok') throw new NotListed(body['err-msg'] ?? 'not listed');
      return rows(body.data, (r) => ({ t: num(r.id) * 1000, o: num(r.open), h: num(r.high), l: num(r.low), c: num(r.close) }));
    },
  },
  {
    // KuCoin rows: [time(s), open, close, high, low, ...]
    name: 'kucoin',
    fetch: async (sym) =>
      rows((await getJson(`https://api.kucoin.com/api/v1/market/candles?type=30min&symbol=${sym}-USDT&startAt=${Math.floor(since() / 1000)}`)).data, (r) => ({ t: num(r[0]) * 1000, o: num(r[1]), c: num(r[2]), h: num(r[3]), l: num(r[4]) })),
  },
  { name: 'mexc', fetch: binanceLike('https://api.mexc.com') },
  {
    name: 'bitget',
    fetch: async (sym) => rows((await getJson(`https://api.bitget.com/api/v2/spot/market/candles?symbol=${sym}USDT&granularity=30min&limit=48`)).data, (r) => ({ t: num(r[0]), o: num(r[1]), h: num(r[2]), l: num(r[3]), c: num(r[4]) })),
  },
  {
    name: 'kraken',
    fetch: async (sym) => {
      const pair = `${sym === 'BTC' ? 'XBT' : sym}USD`;
      const body = await getJson(`https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=30&since=${Math.floor(since() / 1000)}`);
      if (body.error?.length) throw new NotListed(body.error[0]);
      const key = Object.keys(body.result ?? {}).find((k) => k !== 'last');
      return rows(body.result?.[key], (r) => ({ t: num(r[0]) * 1000, o: num(r[1]), h: num(r[2]), l: num(r[3]), c: num(r[4]) }));
    },
  },
  {
    // Coinbase rows: [time(s), low, high, open, close, volume]; hourly (24 candles).
    name: 'coinbase',
    fetch: async (sym) => rows(await getJson(`https://api.exchange.coinbase.com/products/${sym}-USD/candles?granularity=3600`), (r) => ({ t: num(r[0]) * 1000, l: num(r[1]), h: num(r[2]), o: num(r[3]), c: num(r[4]) })),
  },
  {
    // Works for every catalog entry (including tokenized stocks), but tightly rate-limited: last.
    name: 'coingecko',
    byId: true,
    fetch: async (_sym, meta) => rows(await getJson(`https://api.coingecko.com/api/v3/coins/${encodeURIComponent(meta.id)}/ohlc?vs_currency=usd&days=1`), (r) => ({ t: num(r[0]), o: num(r[1]), h: num(r[2]), l: num(r[3]), c: num(r[4]) })),
  },
];

// Exchanges list a few tokens under another ticker.
const ALIASES = { POL: ['POL', 'MATIC'], RENDER: ['RENDER', 'RNDR'], TON: ['TON'], FET: ['FET'] };

const downUntil = new Map(); // provider → time it may be tried again
const notListed = new Map(); // `${provider}:${symbol}` → time to re-check
const preferred = new Map(); // symbol → provider name that worked last
const cache = new Map(); // symbol → { at, candles, source, error }
const inflight = new Map();

function clean(list) {
  const cutoff = since() - 30 * 60_000;
  const seen = new Set();
  return list
    .filter((r) => [r.t, r.o, r.h, r.l, r.c].every(Number.isFinite) && r.o > 0 && r.t >= cutoff)
    .map((r) => ({ t: r.t, o: r.o, c: r.c, h: Math.max(r.h, r.o, r.c), l: Math.min(r.l, r.o, r.c) }))
    .sort((a, b) => a.t - b.t) // oldest → newest
    .filter((r) => !seen.has(r.t) && seen.add(r.t));
}

async function route(meta) {
  const now = Date.now();
  // Tokenized stocks: exchange tickers like "NVDA" may be a different asset, so only
  // CoinGecko (looked up by exact id) is trusted for them.
  const pool = meta.group === 'Stocks' ? PROVIDERS.filter((p) => p.byId) : PROVIDERS;
  const order = [...pool].sort((a, b) => (preferred.get(meta.symbol) === b.name) - (preferred.get(meta.symbol) === a.name));
  const tried = [];
  for (const p of order) {
    if ((downUntil.get(p.name) ?? 0) > now) continue;
    if ((notListed.get(`${p.name}:${meta.symbol}`) ?? 0) > now) continue;
    for (const ticker of p.byId ? [meta.symbol] : (ALIASES[meta.symbol] ?? [meta.symbol])) {
      try {
        const candles = clean(await p.fetch(ticker, meta));
        if (candles.length >= MIN_CANDLES) {
          preferred.set(meta.symbol, p.name);
          return { candles, source: p.name };
        }
        tried.push(`${p.name}: ${candles.length} candles`);
      } catch (err) {
        tried.push(`${p.name}: ${err.message}`);
        if (err instanceof ProviderDown) {
          downUntil.set(p.name, now + COOLDOWN_MS);
          break;
        }
      }
    }
    if ((downUntil.get(p.name) ?? 0) <= now) notListed.set(`${p.name}:${meta.symbol}`, now + 6 * 3600_000);
  }
  throw new Error(`no candle source for ${meta.symbol} (${tried.join('; ') || 'all providers cooling down'})`);
}

/**
 * Candles for a symbol: { symbol, candles: [{ t, o, h, l, c }], changePct, source, at, error }.
 * changePct comes from the same candles (first open → last close), so the chart
 * and the percentage can never disagree.
 */
export async function getOhlc(symbol) {
  const meta = bySymbol.get(symbol);
  if (!meta) throw new Error('unknown symbol');
  const hit = cache.get(symbol);
  const age = hit ? Date.now() - hit.at : Infinity;
  const fresh = hit && age < (hit.error ? RETRY_MS : FRESH_MS);
  if (!fresh && !inflight.has(symbol)) {
    const job = route(meta)
      .then(({ candles, source }) => cache.set(symbol, { at: Date.now(), candles, source, error: null }))
      .catch((err) => cache.set(symbol, { at: Date.now(), candles: hit?.candles ?? [], source: hit?.source ?? null, error: err.message }))
      .finally(() => inflight.delete(symbol));
    inflight.set(symbol, job);
  }
  if (inflight.has(symbol) && !hit?.candles?.length) await inflight.get(symbol); // first time: wait
  const entry = cache.get(symbol) ?? { at: 0, candles: [], source: null, error: 'loading' };
  const { candles } = entry;
  const changePct = candles.length > 1 ? ((candles.at(-1).c - candles[0].o) / candles[0].o) * 100 : null;
  return { symbol, candles, changePct, source: entry.source, at: entry.at, error: candles.length ? null : entry.error };
}

/** Provider health, for diagnostics (/api/ohlc/providers). */
export function providerStatus() {
  const now = Date.now();
  return PROVIDERS.map((p) => ({ name: p.name, coolingDownFor: Math.max(0, (downUntil.get(p.name) ?? 0) - now) }));
}
