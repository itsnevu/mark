// wallpaper.js: a still, full-screen price board, captured to PNG by the desktop app.
//   ?theme=dark|light  ?layout=row|stack  ?spark=0|1
//   ?screen=<monitor id>  use that monitor's assets and card positions (config.wallpaper.screens)
//   ?edit=1  Settings editor mode: cards can be dragged; positions are posted to the parent
//            window, and unsaved config arrives by postMessage ({ type: 'mark-config' }).
import './candle-spark.js';

const q = new URLSearchParams(location.search);
const EDIT = q.get('edit') === '1';
const SCREEN = q.get('screen') ?? '';
const LOCALES = { USD: 'en-US', IDR: 'id-ID', EUR: 'de-DE', JPY: 'ja-JP', GBP: 'en-GB', SGD: 'en-SG', AUD: 'en-AU' };
const board = document.getElementById('board');
const stamp = document.getElementById('stamp');

let cfg = null;
let editorOff = null; // the Settings editor says whether this monitor is on (same rule as its checkbox)
let data = null;
const candleCache = new Map(); // symbol → { candles, changePct } (one fetch per page life)

function screenOf(c) {
  return c.wallpaper.screens.find((s) => s.id === SCREEN) ?? null;
}

function money(usd) {
  if (usd == null) return '—';
  const code = cfg.currency;
  const n = usd * (data.fx?.rates?.[code] ?? 1);
  const opts = Math.abs(n) < 1 ? { maximumSignificantDigits: 4 } : { minimumFractionDigits: cfg.decimals, maximumFractionDigits: cfg.decimals };
  return new Intl.NumberFormat(LOCALES[code] ?? 'en-US', { style: 'currency', currency: code, ...opts }).format(n);
}

function setChange(el, pct) {
  const chg = el.querySelector('.chg');
  chg.style.color = (pct ?? 0) >= 0 ? cfg.upColor : cfg.downColor;
  chg.textContent = pct == null ? '—' : `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% 24h`;
}

// Candles and the 24 h change come from the same data; on failure keep the market % and draw a line.
async function loadCandles(sparkEl, a, el) {
  try {
    let r = candleCache.get(a.symbol);
    if (!r) {
      r = await fetch(`/api/ohlc?symbol=${encodeURIComponent(a.symbol)}`).then((x) => x.json());
      if (!r.candles?.length) throw new Error();
      candleCache.set(a.symbol, r);
    }
    sparkEl.setCandles(r.candles);
    setChange(el, r.changePct);
  } catch {
    sparkEl.setLine(data.history?.[a.symbol] ?? [], (a.change24h ?? 0) >= 0);
  }
}

// ── drag (edit mode) ──────────────────────────────────────────────────────
function makeDraggable(el, sym) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    // Switch the whole board to absolute positions on first drag (keeps where things are).
    if (!board.classList.contains('free')) freeze();
    const start = { x: e.clientX, y: e.clientY, left: el.offsetLeft, top: el.offsetTop };
    el.classList.add('dragging');
    const move = (ev) => {
      const left = Math.min(Math.max(0, start.left + ev.clientX - start.x), innerWidth - el.offsetWidth);
      const top = Math.min(Math.max(0, start.top + ev.clientY - start.y), innerHeight - el.offsetHeight);
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.classList.remove('dragging');
      post();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up, { once: true });
    el.addEventListener('pointercancel', up, { once: true });
  });
  el.dataset.sym = sym;
}

function freeze() {
  const rects = [...board.children].map((el) => [el, el.getBoundingClientRect()]);
  board.classList.add('free');
  for (const [el, r] of rects) {
    el.style.left = `${r.left}px`;
    el.style.top = `${r.top}px`;
    el.style.width = `${r.width}px`;
  }
}

function post(extra) {
  const cards = {};
  for (const el of board.children) {
    cards[el.dataset.sym] = { x: +(el.offsetLeft / innerWidth).toFixed(4), y: +(el.offsetTop / innerHeight).toFixed(4) };
  }
  if (extra) cards[extra.sym] = { x: extra.x, y: extra.y };
  window.parent.postMessage({ type: 'mark-wallpaper-cards', screen: SCREEN, cards, symbols: Object.keys(cards) }, location.origin);
}

// An asset dragged from the Settings list and dropped on this monitor: place it there.
function acceptDrops() {
  addEventListener('dragover', (e) => {
    if (![...e.dataTransfer.types].includes('text/x-mark-symbol')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    document.body.classList.add('drop-target');
  });
  addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) document.body.classList.remove('drop-target');
  });
  addEventListener('drop', (e) => {
    const sym = e.dataTransfer.getData('text/x-mark-symbol');
    document.body.classList.remove('drop-target');
    if (!sym) return;
    e.preventDefault();
    const existing = [...board.children].find((el) => el.dataset.sym === sym);
    if (!existing && board.children.length >= 8) return;
    if (!board.classList.contains('free')) freeze();
    if (existing) existing.remove(); // dropping a shown asset again moves it
    const x = Math.min(Math.max(0, e.clientX / innerWidth - 0.05), 0.9);
    const y = Math.min(Math.max(0, e.clientY / innerHeight - 0.04), 0.9);
    post({ sym, x: +x.toFixed(4), y: +y.toFixed(4) });
  });
}

// ── render ────────────────────────────────────────────────────────────────
async function render() {
  const sc = screenOf(cfg);
  const theme = sc?.theme ?? q.get('theme') ?? cfg.wallpaper.theme;
  const layout = (q.get('layout') ?? cfg.wallpaper.layout) === 'row' ? 'row' : 'stack';
  const spark = (q.get('spark') ?? (cfg.wallpaper.spark ? '1' : '0')) !== '0';
  const symbols = sc?.symbols?.length ? sc.symbols : cfg.symbolOrder;
  const positions = sc?.cards ?? {};
  const free = symbols.length > 0 && symbols.every((s) => positions[s]);
  document.body.classList.toggle('screen-off', EDIT && (editorOff ?? (sc ? Boolean(sc.off) : q.get('main') !== '1')));

  document.body.classList.toggle('light', theme === 'light');
  document.body.classList.toggle('editing', EDIT);
  board.className = `board ${layout}${free ? ' free' : ''}`;
  board.classList.toggle('dense', symbols.length > (innerHeight > innerWidth ? 4 : 6));
  board.replaceChildren();

  const jobs = [];
  for (const sym of symbols) {
    const a = data.assets.find((x) => x.symbol === sym) ?? { symbol: sym, name: sym, usd: null, change24h: null };
    const el = document.createElement('section');
    el.className = 'item';
    el.innerHTML = `<div class="head"><img src="/logo/${sym}.png" alt="" draggable="false" /><span>${a.name ?? sym}</span><span>${sym}</span></div>
      <div class="price">${money(a.usd)}</div>
      <div class="chg"></div>
      ${spark ? '<candle-spark></candle-spark>' : ''}`;
    setChange(el, a.change24h);
    if (free) {
      el.style.left = `${positions[sym].x * 100}vw`;
      el.style.top = `${positions[sym].y * 100}vh`;
    }
    if (EDIT) makeDraggable(el, sym);
    else el.dataset.sym = sym;
    board.appendChild(el);
    const sparkEl = el.querySelector('candle-spark');
    if (sparkEl) jobs.push(loadCandles(sparkEl, a, el));
  }
  stamp.textContent = `Mark · ${new Date(data.at || Date.now()).toLocaleString('en-GB')}`;
  await Promise.all(jobs);
  await Promise.all([...document.images].map((img) => (img.complete ? null : new Promise((r) => (img.onload = img.onerror = r)))));
}

[cfg, data] = await Promise.all([fetch('/api/config').then((r) => r.json()), fetch('/api/snapshot?all=1').then((r) => r.json())]);
await render();
document.body.dataset.ready = '1'; // the desktop app captures after this

if (EDIT) {
  acceptDrops();
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.data?.type !== 'mark-config' || !e.data.config) return;
    cfg = e.data.config;
    if (typeof e.data.off === 'boolean') editorOff = e.data.off;
    render();
  });
  addEventListener('resize', () => render());
}
