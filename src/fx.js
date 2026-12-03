// fx.js: USD-based exchange rates from frankfurter.app, refreshed every 15 minutes.
// Order of trust: live fetch → .cache/fx.json → built-in table (marked as estimated).
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CACHE_DIR } from './paths.js';

export const CURRENCIES = ['USD', 'IDR', 'EUR', 'JPY', 'GBP', 'SGD', 'AUD'];
const FILE = path.join(CACHE_DIR, 'fx.json');
const URL_FX = 'https://api.frankfurter.app/latest?from=USD&to=' + CURRENCIES.filter((c) => c !== 'USD').join(',');
const REFRESH_MS = 15 * 60_000;
// Rough fallback rates, used only when neither the network nor the cache is available.
const FALLBACK = { USD: 1, IDR: 16360, EUR: 0.92, JPY: 150, GBP: 0.79, SGD: 1.34, AUD: 1.52 };

let fx = { rates: { ...FALLBACK }, at: 0, source: 'fallback' };
let timer = null;

function clean(rates) {
  const out = { USD: 1 };
  for (const c of CURRENCIES) if (c !== 'USD' && Number.isFinite(rates?.[c]) && rates[c] > 0) out[c] = rates[c];
  return Object.keys(out).length === CURRENCIES.length ? out : null;
}

async function refresh() {
  try {
    const res = await fetch(URL_FX, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rates = clean((await res.json()).rates);
    if (!rates) throw new Error('incomplete rates');
    fx = { rates, at: Date.now(), source: 'live' };
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(`${FILE}.tmp`, JSON.stringify(fx));
    await rename(`${FILE}.tmp`, FILE);
  } catch (err) {
    if (fx.source !== 'live') console.warn(`fx: ${err.message}, using ${fx.source} rates`);
  }
}

export async function startFx() {
  try {
    const cached = JSON.parse(await readFile(FILE, 'utf8'));
    const rates = clean(cached.rates);
    if (rates) fx = { rates, at: Number(cached.at) || 0, source: 'cache' };
  } catch {}
  await refresh();
  timer = setInterval(refresh, REFRESH_MS);
  timer.unref?.();
}

export function stopFx() {
  clearInterval(timer);
}

/** { rates, at, estimated }: estimated = true when running on the built-in table. */
export function getFx() {
  return { rates: fx.rates, at: fx.at, estimated: fx.source === 'fallback' };
}
