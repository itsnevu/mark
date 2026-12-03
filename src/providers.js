import { CATALOG } from './catalog.js';

export async function fetchSnapshot() {
  const url = new URL('https://api.coingecko.com/api/v3/simple/price');
  url.searchParams.set('ids', CATALOG.map((c) => c.id).join(','));
  url.searchParams.set('vs_currencies', 'usd,idr');
  url.searchParams.set('include_24hr_change', 'true');

  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`provider HTTP ${res.status}`);
  const json = await res.json();

  return CATALOG.map((c) => {
    const row = json[c.id] ?? {};
    return {
      symbol: c.symbol,
      name: c.name,
      usd: typeof row.usd === 'number' ? row.usd : null,
      idr: typeof row.idr === 'number' ? row.idr : null,
      change24h: typeof row.usd_24h_change === 'number' ? row.usd_24h_change : null,
    };
  });
}
