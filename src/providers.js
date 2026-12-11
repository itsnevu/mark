// providers.js: one CoinGecko request per tick for the whole catalog.
import { CATALOG } from './catalog.js';
import { ensureLogo } from './logos.js';

const BY_ID = new Map(CATALOG.map((c) => [c.id, c]));

export async function fetchSnapshot() {
  const url = new URL('https://api.coingecko.com/api/v3/coins/markets');
  url.searchParams.set('vs_currency', 'usd');
  url.searchParams.set('ids', CATALOG.map((c) => c.id).join(','));
  url.searchParams.set('per_page', '250');
  url.searchParams.set('price_change_percentage', '1h,24h,7d'); // same request, three windows

  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`provider HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error('provider returned an unexpected body');

  const bySym = new Map();
  for (const row of rows) {
    const meta = BY_ID.get(row?.id);
    if (!meta) continue;
    bySym.set(meta.symbol, row);
    if (typeof row.image === 'string') ensureLogo(meta.symbol, row.image);
  }

  // A token missing from the response (dead slug, delisted) just shows "—".
  return CATALOG.map((c) => {
    const row = bySym.get(c.symbol) ?? {};
    const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    return {
      symbol: c.symbol,
      name: c.name,
      usd: typeof row.current_price === 'number' ? row.current_price : null,
      change1h: pct(row.price_change_percentage_1h_in_currency),
      change24h: pct(row.price_change_percentage_24h_in_currency ?? row.price_change_percentage_24h),
      change7d: pct(row.price_change_percentage_7d_in_currency),
    };
  });
}
