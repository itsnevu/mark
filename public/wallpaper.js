// wallpaper.js: a still, full-screen price board, captured to PNG by the desktop app.
const q = new URLSearchParams(location.search);
const theme = q.get('theme') === 'light' ? 'light' : 'dark';
const layout = q.get('layout') === 'row' ? 'row' : 'stack';
const spark = q.get('spark') !== '0';
const LOCALES = { USD: 'en-US', IDR: 'id-ID', EUR: 'de-DE', JPY: 'ja-JP', GBP: 'en-GB', SGD: 'en-SG', AUD: 'en-AU' };

document.body.classList.toggle('light', theme === 'light');
const board = document.getElementById('board');
board.classList.add(layout);

const [cfg, data] = await Promise.all([fetch('/api/config').then((r) => r.json()), fetch('/api/snapshot').then((r) => r.json())]);
const code = cfg.currency;
const rate = data.fx?.rates?.[code] ?? 1;
const fmt = (usd) => {
  if (usd == null) return '—';
  const n = usd * rate;
  const opts = Math.abs(n) < 1 ? { maximumSignificantDigits: 4 } : { minimumFractionDigits: cfg.decimals, maximumFractionDigits: cfg.decimals };
  return new Intl.NumberFormat(LOCALES[code] ?? 'en-US', { style: 'currency', currency: code, ...opts }).format(n);
};

for (const sym of cfg.symbolOrder) {
  const a = data.assets.find((x) => x.symbol === sym) ?? { symbol: sym, name: sym };
  const el = document.createElement('section');
  el.className = 'item';
  const up = (a.change24h ?? 0) >= 0;
  el.innerHTML = `<div class="head"><img src="/logo/${sym}.png" alt="" /><span>${a.name ?? sym}</span><span>${sym}</span></div>
    <div class="price">${fmt(a.usd)}</div>
    <div class="chg" style="color:${up ? cfg.upColor : cfg.downColor}">${a.change24h == null ? '—' : (up ? '+' : '') + a.change24h.toFixed(2) + '% 24h'}</div>
    ${spark ? '<canvas></canvas>' : ''}`;
  board.appendChild(el);
  const series = data.history?.[sym] ?? [];
  const c = el.querySelector('canvas');
  if (c && series.length > 1) {
    const w = (c.width = c.clientWidth * devicePixelRatio);
    const h = (c.height = c.clientHeight * devicePixelRatio);
    const ctx = c.getContext('2d');
    const min = Math.min(...series);
    const span = Math.max(...series) - min || 1;
    ctx.beginPath();
    series.forEach((v, i) => {
      const x = (i / (series.length - 1)) * w;
      const y = h - ((v - min) / span) * (h * 0.85) - h * 0.075;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.strokeStyle = series.at(-1) >= series[0] ? cfg.upColor : cfg.downColor;
    ctx.lineWidth = 2 * devicePixelRatio;
    ctx.stroke();
  }
}
document.getElementById('stamp').textContent = `Mark · ${new Date(data.at || Date.now()).toLocaleString('en-GB')}`;
await Promise.all([...document.images].map((img) => (img.complete ? null : new Promise((r) => (img.onload = img.onerror = r)))));
