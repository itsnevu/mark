// portfolio.js: totals for the holdings in config.portfolio. Pure and dependency-free,
// so the pages and the server (tray tooltip) share one calculation.

export const WINDOWS = ['1h', '24h', '7d'];

/**
 * holdings: [{ symbol, amount, cost }]   cost = average buy price in USD, 0 = unknown
 * quote(symbol) → { usd, pct } | null    pct = change over the chosen window (may be null)
 *
 * Returns null while nothing is priced yet, otherwise (money in USD):
 *   value      what the priced holdings are worth now
 *   changePct  change of that value over the window, null when no asset reports one
 *   pnl        profit or loss against cost, over the holdings that have a cost; null when none do
 *   pnlPct     the same as a percentage of that cost
 *   priced     how many holdings have a price; total = how many there are
 */
export function portfolioTotals(holdings, quote) {
  const list = Array.isArray(holdings) ? holdings : [];
  let value = 0;
  let before = 0;
  let cost = 0;
  let costValue = 0;
  let priced = 0;
  let moved = 0;

  for (const h of list) {
    const q = quote(h.symbol);
    if (!q || !Number.isFinite(q.usd)) continue;
    priced += 1;
    const worth = h.amount * q.usd;
    value += worth;
    // No change reported for this asset: count it as flat instead of dropping it.
    const hasPct = Number.isFinite(q.pct) && q.pct > -100;
    before += hasPct ? worth / (1 + q.pct / 100) : worth;
    if (hasPct) moved += 1;
    if (h.cost > 0) {
      cost += h.amount * h.cost;
      costValue += worth;
    }
  }

  if (!priced) return null;
  return {
    value,
    changePct: moved && before > 0 ? (value / before - 1) * 100 : null,
    pnl: cost > 0 ? costValue - cost : null,
    pnlPct: cost > 0 ? (costValue / cost - 1) * 100 : null,
    priced,
    total: list.length,
  };
}
