import './candle-spark.js';
import { portfolioTotals } from './portfolio.js';

// card.js: dashboard (/) and overlay (/?embed=1). The watchlist is config.symbolOrder,
// so every window (overlay, dashboard, Settings preview) shows the same assets.
const grid = document.getElementById('grid');
const statusEl = document.getElementById('status');
const stampEl = document.getElementById('stamp');
const picker = document.getElementById('picker');
const options = document.getElementById('options');
const search = document.getElementById('search');
const countEl = document.getElementById('count');
const alarmEl = document.getElementById('alarm');

const EMBED = new URLSearchParams(location.search).get('embed') === '1';
// Bridge to the overlay window: WebView2 (overlay.ps1) or Electron (overlay-preload.js).
const host = window.chrome?.webview ?? window.markHost;
const post = (msg) => host?.postMessage(msg);
const ACTION = { 'content-type': 'application/json', 'x-mark-action': '1' };
const FONT_STACK = '"Geist Mono", "Cascadia Mono", Consolas, monospace';
const LOCALES = { USD: 'en-US', IDR: 'id-ID', EUR: 'de-DE', JPY: 'ja-JP', GBP: 'en-GB', SGD: 'en-SG', AUD: 'en-AU' };

let MAX = 8;
let catalog = [];
let groups = [];
let cfg = null;
let lastData = null;
let es = null;
let retry = null;
let saving = Promise.resolve();

const watch = () => cfg?.symbolOrder ?? [];
/** Which change the percentage shows: '1h', '24h' or '7d'. */
const win = () => cfg?.changeWindow ?? '24h';
const QUOTE_PCT = { '1h': 1, '24h': 2, '7d': 3 }; // index into data.quotes[symbol]
const TOTAL = 'Σ'; // key of the portfolio item in lastUsd (never a real symbol)
const lastUsd = new Map(); // symbol → USD price last shown, to tell an up tick from a down tick
const logoSrc = (symbol) => `/logo/${symbol}.png?s=${cfg?.logos.source ?? 'cdn'}`;

// ── config ────────────────────────────────────────────────────────────────
function applyConfig(next) {
  cfg = next;
  const root = document.documentElement;
  const css = root.style;
  root.classList.add('cfg');
  css.setProperty('--up', cfg.upColor);
  css.setProperty('--down', cfg.downColor);
  css.setProperty('--warn', cfg.staleColor);
  css.setProperty('--logo-size', `${cfg.logos.size}px`);
  root.classList.toggle('cfg-no-logo', !cfg.logos.on);

  if (EMBED) {
    css.setProperty('--font-size', `${cfg.fontSize}px`);
    css.setProperty('--font-family', `"${cfg.fontFamily}", ${FONT_STACK}`);
    css.setProperty('--weight', String(cfg.weight));
    css.setProperty('--letter-spacing', `${cfg.letterSpacing}px`);
    css.setProperty('--row-gap', `${cfg.rowGap}px`);
    css.setProperty('--item-gap', `${cfg.itemGap}px`);
    css.setProperty('--stale', cfg.staleColor);
    css.setProperty('--ink', cfg.textColor);
    css.setProperty('--shadow', cfg.shadow ? '0 1px 2px #000' : 'none');
    css.setProperty('--justify', { left: 'flex-start', center: 'center', right: 'flex-end' }[cfg.align]);
    css.setProperty('--cols', String(cfg.columns));
    // "+12.34% 7d" is wider than "+12.34%": keep grid and list columns aligned.
    css.setProperty('--chg-w', win() === '24h' ? '7ch' : '10ch');
    css.setProperty('--ticker-duration', `${cfg.tickerSpeed}s`);
    root.dataset.layout = cfg.layout;
    // In the overlay the window does the opacity (real see-through); CSS opacity
    // over the colour key would only darken the text.
    if (host) {
      css.setProperty('--opacity', '1');
      post({ type: 'opacity', value: cfg.opacity });
    } else {
      css.setProperty('--opacity', String(cfg.opacity));
    }
    root.classList.toggle('cfg-no-sym', !cfg.showSymbol);
    root.classList.toggle('cfg-no-usd', !cfg.showUsd);
    root.classList.toggle('cfg-no-pct', !cfg.showPercent);
    root.classList.toggle('cfg-idr', cfg.showIdr);
  }

  for (const el of grid.querySelectorAll('.card[data-sym]')) {
    const img = el.querySelector('.logo');
    if (img.getAttribute('src') !== logoSrc(el.dataset.sym)) img.src = logoSrc(el.dataset.sym);
  }
  syncGrid();
  if (lastData) render(lastData);
  if (!picker.hidden) paintOptions();
}

/** Save a new watchlist (= symbolOrder) to the server. All windows follow via SSE. */
function setWatch(next) {
  if (!cfg || !next.length || next.length > MAX) return;
  applyConfig({ ...cfg, symbolOrder: next });
  const body = JSON.stringify(cfg);
  saving = saving.then(() =>
    fetch('/api/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body })
      .then((r) => (r.ok ? r.json() : r.json().then((e) => Promise.reject(e))))
      .catch((e) => console.warn('could not save watchlist', e)),
  );
}

// ── formatting ────────────────────────────────────────────────────────────
/** Format a USD price in the display currency, using the server's USD-based rates. */
function money(usd, data = lastData) {
  if (usd == null) return '—';
  const code = cfg?.currency ?? 'USD';
  const rate = data?.fx?.rates?.[code] ?? (code === 'USD' ? 1 : null);
  if (rate == null) return '—';
  const n = usd * rate;
  const locale = LOCALES[code] ?? 'en-US';
  const decimals = cfg?.decimals ?? 0;
  // Decimals apply to prices >= 1; below that use 4 significant digits so PEPE is not "$0".
  const opts =
    n !== 0 && Math.abs(n) < 1
      ? { style: 'currency', currency: code, maximumSignificantDigits: 4 }
      : { style: 'currency', currency: code, minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  try {
    return new Intl.NumberFormat(locale, opts).format(n);
  } catch {
    return `${code} ${n.toFixed(decimals)}`;
  }
}

/** Second price line ("showIdr"): rupiah, unless the main currency already is. */
function secondary(usd, data = lastData) {
  if (usd == null || cfg?.currency === 'IDR') return '';
  const rate = data?.fx?.rates?.IDR;
  return rate ? new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(usd * rate) : '';
}

// ── cards ─────────────────────────────────────────────────────────────────
function makeCard(symbol) {
  const el = document.createElement('article');
  el.className = 'card';
  el.dataset.sym = symbol;
  el.innerHTML = `
    <div class="sym"><img class="logo" alt="" draggable="false" /><span class="name"></span></div>
    <div class="usd">—</div>
    <div class="idr"></div>
    <div class="chg">—</div>
    <button class="drop" title="Remove" aria-label="Remove ${symbol}"><svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>
    <candle-spark class="spark" symbol="${symbol}"></candle-spark>
  `;
  const img = el.querySelector('.logo');
  img.onerror = () => (img.style.visibility = 'hidden');
  img.onload = () => (img.style.visibility = '');
  if (cfg) img.src = logoSrc(symbol);
  if (EMBED) el.querySelector('.name').textContent = symbol;
  else {
    // 24 h candles; the percentage is taken from the same candles so they always agree.
    const spark = el.querySelector('candle-spark');
    spark.setAttribute('auto', '');
    spark.addEventListener('candles', (e) => {
      el.dataset.candles = '1';
      el.candlePct = e.detail.changePct;
      if (win() === '24h') setChange(el, e.detail.changePct);
    });
    spark.addEventListener('candles-error', () => {
      delete el.dataset.candles;
      spark.setLine(lastData?.history?.[symbol] ?? []);
    });
  }
  el.querySelector('.drop').onclick = () => {
    if (watch().length <= 1) return;
    setWatch(watch().filter((s) => s !== symbol));
  };
  if (!EMBED) {
    el.draggable = true;
    el.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', symbol);
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', () => el.classList.remove('dragging'));
    el.addEventListener('dragover', (e) => e.preventDefault());
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      const from = e.dataTransfer.getData('text/plain');
      if (!from || from === symbol) return;
      const next = watch().filter((s) => s !== from);
      next.splice(next.indexOf(symbol), 0, from);
      setWatch(next);
    });
  }
  return el;
}

function syncGrid() {
  grid.querySelector('.empty')?.remove();
  const list = watch();
  for (const el of [...grid.querySelectorAll('.card[data-sym]')]) {
    if (!list.includes(el.dataset.sym)) {
      lastUsd.delete(el.dataset.sym);
      el.remove();
    }
  }
  list.forEach((symbol, i) => {
    let el = grid.querySelector(`.card[data-sym="${symbol}"]`);
    if (!el) el = makeCard(symbol);
    const nameEl = el.querySelector('.name');
    if (!EMBED && !nameEl.textContent) {
      const meta = catalog.find((c) => c.symbol === symbol);
      if (meta) nameEl.textContent = meta.name;
    }
    if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] ?? null);
    const drop = el.querySelector('.drop');
    drop.disabled = list.length <= 1;
    drop.title = list.length <= 1 ? 'Keep at least one asset' : 'Remove';
  });
  if (cfg && !list.length) grid.insertAdjacentHTML('beforeend', '<p class="empty">no assets watched yet</p>');
  syncTotal();
}

const signed = (pct, digits = 2) => (pct >= 0 ? '+' : '') + pct.toFixed(digits) + '%';

function setChange(el, pct) {
  const chg = el.querySelector('.chg');
  const w = win();
  chg.className = 'chg ' + (pct == null ? '' : pct >= 0 ? 'up' : 'down');
  // 24 h is the usual meaning of a bare percentage; any other window says so.
  chg.textContent = pct == null ? '—' : signed(pct) + (w === '24h' ? '' : ` ${w}`);
}

/** Write a price. With config.flash, tint it for a moment when the shown number moved. */
function setPrice(el, key, usd, text) {
  const node = el.querySelector('.usd');
  const prev = lastUsd.get(key);
  lastUsd.set(key, usd);
  if (node.textContent === text) return;
  node.textContent = text;
  // Same USD price but new text = the currency or the decimals changed: not a tick.
  if (!cfg?.flash || prev == null || usd == null || usd === prev) return;
  node.classList.remove('tick-up', 'tick-down');
  void node.offsetWidth; // restart the animation when two ticks come close together
  node.classList.add(usd > prev ? 'tick-up' : 'tick-down');
}

// ── portfolio total ───────────────────────────────────────────────────────
/** The "total" item after the assets; present only while config.portfolio.show is on. */
function syncTotal() {
  let el = grid.querySelector('.card.total');
  if (!cfg?.portfolio?.show || !cfg.portfolio.holdings.length) {
    el?.remove();
    lastUsd.delete(TOTAL);
    return null;
  }
  if (!el) {
    el = document.createElement('article');
    el.className = 'card total';
    el.innerHTML = `
      <div class="sym"><svg class="logo" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 8V2a6 6 0 0 1 6 6z" fill="currentColor"/></svg><span class="name">${EMBED ? 'TOTAL' : 'Portfolio'}</span></div>
      <div class="usd">—</div>
      <div class="idr"></div>
      <div class="chg">—</div>
      <div class="pnl"></div>
    `;
  }
  if (grid.lastElementChild !== el) grid.appendChild(el);
  return el;
}

function renderTotal(data) {
  const el = syncTotal();
  if (!el) return;
  const { holdings, hideValue, pnl: showPnl } = cfg.portfolio;
  const at = QUOTE_PCT[win()];
  const t = portfolioTotals(holdings, (symbol) => {
    const q = data.quotes?.[symbol];
    return q ? { usd: q[0], pct: q[at] } : null;
  });
  setPrice(el, TOTAL, t?.value ?? null, t && hideValue ? '•••' : money(t?.value, data));
  el.querySelector('.idr').textContent = t && !hideValue ? secondary(t.value, data) : '';
  setChange(el, t?.changePct ?? null);

  const pnl = el.querySelector('.pnl');
  const has = showPnl && t?.pnl != null;
  pnl.className = 'pnl' + (has ? (t.pnl >= 0 ? ' up' : ' down') : '');
  pnl.textContent = !has
    ? ''
    : hideValue
      ? `P/L ${signed(t.pnlPct, 1)}`
      : `P/L ${t.pnl >= 0 ? '+' : '−'}${money(Math.abs(t.pnl), data)} (${signed(t.pnlPct, 1)})`;
  // Some holdings may not have a price yet (provider down, delisted): say so on hover.
  el.title = t && t.priced < t.total ? `${t.priced} of ${t.total} holdings have a price` : '';
}


function render(data) {
  lastData = data;
  const w = win();
  for (const asset of data.assets) {
    const el = grid.querySelector(`.card[data-sym="${asset.symbol}"]`);
    if (!el) continue;
    setPrice(el, asset.symbol, asset.usd, money(asset.usd, data));
    el.querySelector('.idr').textContent = secondary(asset.usd, data);
    // 24 h: cards with candles show the candle-based change so chart and number agree.
    // Any other window, or no candles: the market's own figure.
    setChange(el, w === '24h' && el.dataset.candles ? el.candlePct : asset[`change${w}`] ?? null);
    const spark = el.querySelector('candle-spark');
    if (!EMBED && spark && spark.mode === 'line') spark.setLine(data.history?.[asset.symbol] ?? []);
  }
  renderTotal(data);

  const age = data.ageMs ?? Infinity;
  const estimated = data.fx?.estimated && cfg?.currency !== 'USD';
  statusEl.textContent = (age > 60_000 ? `stale · ${Math.round(age / 1000)}s ago` : 'live') + (estimated ? ' · estimated rate' : '');
  statusEl.className = 'status ' + (age > 60_000 ? 'stale' : 'live');
  stampEl.textContent = data.at ? new Date(data.at).toLocaleTimeString('en-GB') : '—';
  if (EMBED) embedStatus(data, estimated);
}

function ago(ms) {
  if (ms == null || !Number.isFinite(ms)) return '?';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  return `${Math.round(s / 3600)}h`;
}

function embedStatus(data, estimated) {
  document.body.classList.remove('offline');
  const stale = data.stale || (data.ageMs ?? Infinity) > 60_000;
  document.body.classList.toggle('stale', stale);
  grid.dataset.note = [stale ? `· ${ago(data.ageMs)}` : '', estimated ? '≈ rate' : ''].filter(Boolean).join(' ');
}

// ── alarm row ─────────────────────────────────────────────────────────────
function showAlarm({ alarm }) {
  if (!alarmEl) return;
  alarmEl.hidden = !alarm;
  if (!alarm) return;
  alarmEl.querySelector('.alarm-text').textContent = alarm.title;
}

async function alarmAction(kind) {
  await fetch(`/api/alarm/${kind}`, { method: 'POST', headers: ACTION, body: '{}' }).catch(() => {});
}

alarmEl?.querySelector('.alarm-stop').addEventListener('click', () => alarmAction('ack'));
alarmEl?.querySelector('.alarm-snooze').addEventListener('click', () => alarmAction('snooze'));

// Older builds kept the watchlist in localStorage; move it into the config once.
function migrateLocalWatch() {
  if (EMBED) return;
  try {
    const raw = localStorage.getItem('mark.watch');
    if (raw === null) return;
    localStorage.removeItem('mark.watch');
    const list = JSON.parse(raw).filter((s) => !catalog.length || catalog.some((c) => c.symbol === s));
    const merged = [...new Set([...watch(), ...list])].slice(0, MAX);
    if (merged.join() !== watch().join()) setWatch(merged);
  } catch {}
}

// ── stream ────────────────────────────────────────────────────────────────
function goOffline() {
  es?.close();
  es = null;
  document.body.classList.remove('stale');
  document.body.classList.add('offline');
  grid.dataset.note = 'offline';
  if (!retry) {
    retry = setTimeout(() => {
      retry = null;
      connect();
    }, 5000);
  }
}

function connect() {
  es?.close();
  es = new EventSource('/api/stream');
  es.onmessage = (e) => render(JSON.parse(e.data));
  es.addEventListener('config', (e) => {
    applyConfig(JSON.parse(e.data));
    migrateLocalWatch();
  });
  es.addEventListener('alarm', (e) => showAlarm(JSON.parse(e.data)));
  es.onerror = () => {
    if (EMBED) return goOffline();
    statusEl.textContent = 'disconnected';
    statusEl.className = 'status down';
  };
}

// ── picker ────────────────────────────────────────────────────────────────
function paintOptions() {
  const q = search.value.trim().toLowerCase();
  const list = watch();
  const full = list.length >= MAX;
  options.innerHTML = '';
  const hits = catalog.filter((c) => !q || c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q));
  if (!hits.length) options.innerHTML = '<p class="empty">no matches</p>';

  for (const group of groups) {
    const members = hits.filter((c) => c.group === group);
    if (!members.length) continue;
    const head = document.createElement('h3');
    head.className = 'opt-group';
    head.innerHTML = `${group} <small>${members.length}</small>`;
    options.appendChild(head);
    for (const asset of members) {
      const on = list.includes(asset.symbol);
      const row = document.createElement('label');
      row.className = 'opt' + (on ? ' on' : '') + (!on && full ? ' off' : '');
      row.innerHTML = `<input type="checkbox" ${on ? 'checked' : ''} ${!on && full ? 'disabled' : ''} /><img class="opt-logo" alt="" src="${logoSrc(asset.symbol)}" /> <span>${asset.name}</span><small>${asset.symbol}</small>`;
      row.querySelector('input').onchange = (e) => {
        if (e.target.checked) {
          if (list.length >= MAX) return (e.target.checked = false);
          setWatch([...list, asset.symbol]);
        } else {
          if (list.length <= 1) return (e.target.checked = true);
          setWatch(list.filter((s) => s !== asset.symbol));
        }
      };
      options.appendChild(row);
    }
  }
  countEl.textContent = `${list.length} / ${MAX}`;
  countEl.classList.toggle('full', full);
}

async function loadCatalog() {
  const res = await fetch('/api/catalog');
  if (!res.ok) throw new Error();
  const data = await res.json();
  catalog = data.assets;
  groups = data.groups;
  MAX = data.max;
}

async function openPicker() {
  picker.hidden = false;
  search.focus();
  try {
    if (!catalog.length) await loadCatalog();
    paintOptions();
  } catch {
    options.innerHTML = '<p class="empty">couldn\'t load the catalog · <button id="retry" class="ghost">try again</button></p>';
    document.getElementById('retry').onclick = openPicker;
  }
}

function setPicker(open) {
  if (open) openPicker();
  else picker.hidden = true;
  if (EMBED) post({ type: 'expand', on: open });
}

document.getElementById('add').onclick = () => setPicker(picker.hidden);

// Click-through overlays still need their buttons: ask the host to take clicks while
// the pointer is over something clickable (or the picker is open).
if (EMBED) {
  let inter = false;
  addEventListener('mousemove', (e) => {
    const want = !picker.hidden || Boolean(e.target.closest?.('button, input, label, .picker, .drop'));
    if (want !== inter) post({ type: 'interactive', on: (inter = want) });
  });
  document.addEventListener('mouseleave', () => {
    if (inter && picker.hidden) post({ type: 'interactive', on: (inter = false) });
  });
}
document.getElementById('close').onclick = () => setPicker(false);
search.oninput = paintOptions;
search.addEventListener('keydown', (e) => e.key === 'Escape' && setPicker(false));

addEventListener('keydown', (e) => {
  if (e.target === search) return;
  if (e.key === 'r' || e.key === 'R') fetch('/api/refresh');
  if (e.key === 's' || e.key === 'S') grid.classList.toggle('masked');
});

if (EMBED) {
  // Drag the overlay window: every card is a handle, except buttons.
  grid.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button') || !e.target.closest('.card')) return;
    e.preventDefault();
    grid.setPointerCapture(e.pointerId);
    post({ type: 'dragStart', screenX: e.screenX, screenY: e.screenY });
  });
  grid.addEventListener('pointermove', (e) => {
    if (grid.hasPointerCapture(e.pointerId)) post({ type: 'drag', screenX: e.screenX, screenY: e.screenY });
  });
  const end = (e) => {
    if (!grid.hasPointerCapture(e.pointerId)) return;
    grid.releasePointerCapture(e.pointerId);
    post({ type: 'dragEnd' });
  };
  grid.addEventListener('pointerup', end);
  grid.addEventListener('pointercancel', end);
  addEventListener('contextmenu', (e) => {
    if (e.target === search) return;
    e.preventDefault();
    post({ type: 'menu' });
  });
}

// Settings preview: the editor sends unsaved config straight to the frame.
addEventListener('message', (e) => {
  if (e.origin === location.origin && e.data?.type === 'mark-config' && e.data.config) applyConfig(e.data.config);
});

// In the desktop overlay: report content height so the window fits it.
if (EMBED && host) {
  let last = 0;
  new ResizeObserver(() => {
    const height = Math.ceil(document.body.offsetHeight);
    if (height !== last) post({ type: 'size', height: (last = height) });
  }).observe(document.body);
}

// In the Settings preview iframe: report content height to the editor.
if (EMBED && !host && window.parent !== window) {
  const report = () => window.parent.postMessage({ type: 'mark-preview-height', height: document.body.offsetHeight }, location.origin);
  new ResizeObserver(report).observe(document.body);
  report();
}

loadCatalog()
  .catch(() => {})
  .finally(() => {
    syncGrid();
    connect();
  });
