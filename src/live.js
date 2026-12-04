// live.js: fast prices (every few seconds) from exchange tickers, on top of the
// slower CoinGecko snapshot. Two requests cover most of the catalog:
//   Hyperliquid allMids        (HYPE, BTC, ETH, SOL, ...)
//   Binance ticker/price       (all USDT pairs, via the public data mirror)
// Tokens neither lists (and tokenized stocks) keep the CoinGecko price.
import { CATALOG } from './catalog.js';

const TIMEOUT_MS = 3000;
const ALIASES = { POL: ['POL', 'MATIC'], RENDER: ['RENDER', 'RNDR'] };
const SKIP = new Set(CATALOG.filter((c) => c.group === 'Stocks').map((c) => c.symbol));

async function json(url, init) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function hyperliquid() {
  const mids = await json('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'allMids' }),
  });
  const out = new Map();
  for (const [k, v] of Object.entries(mids ?? {})) if (!k.startsWith('@')) out.set(k, Number(v));
  return out;
}

async function binance() {
  const rows = await json('https://data-api.binance.vision/api/v3/ticker/price');
  const out = new Map();
  for (const r of Array.isArray(rows) ? rows : []) if (r.symbol?.endsWith('USDT')) out.set(r.symbol.slice(0, -4), Number(r.price));
  return out;
}

/** symbol → live USD price, for every catalog symbol an exchange lists. Never throws. */
export async function fetchLive() {
  const [hl, bn] = await Promise.all([hyperliquid().catch(() => new Map()), binance().catch(() => new Map())]);
  const out = new Map();
  for (const c of CATALOG) {
    if (SKIP.has(c.symbol)) continue;
    for (const t of ALIASES[c.symbol] ?? [c.symbol]) {
      const p = bn.get(t) ?? hl.get(t);
      if (Number.isFinite(p) && p > 0) {
        out.set(c.symbol, p);
        break;
      }
    }
  }
  return out;
}
