const grid = document.getElementById('grid');
const statusEl = document.getElementById('status');
const stampEl = document.getElementById('stamp');
const picker = document.getElementById('picker');
const options = document.getElementById('options');
const search = document.getElementById('search');
const countEl = document.getElementById('count');

const KEY = 'pulse.watch';
const MAX = 8;
let catalog = [];
let watch = loadWatch();
let es = null;

function loadWatch() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (Array.isArray(raw) && raw.length) return raw.slice(0, MAX);
  } catch {}
  return ['BTC', 'ETH', 'SOL'];
}

function saveWatch() {
  localStorage.setItem(KEY, JSON.stringify(watch));
  connect();
}

const usd = (n) => (n == null ? '—' : '$' + n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 4 : 0 }));
const idr = (n) => (n == null ? '' : 'Rp' + Math.round(n).toLocaleString('id-ID'));

function makeCard(symbol) {
  const el = document.createElement('article');
  el.className = 'card';
  el.dataset.sym = symbol;
  el.innerHTML = `
    <div class="sym"></div>
    <div class="usd">—</div>
    <div class="idr"></div>
    <div class="chg">—</div>
    <button class="drop" title="hapus">×</button>
    <canvas height="44"></canvas>
  `;
  el.querySelector('.drop').onclick = () => {
    if (watch.length <= 1) return;
    watch = watch.filter((s) => s !== symbol);
    saveWatch();
    syncGrid();
  };
  return el;
}

function syncGrid() {
  for (const el of [...grid.children]) {
    if (!watch.includes(el.dataset.sym)) el.remove();
  }
  watch.forEach((symbol, i) => {
    let el = grid.querySelector(`[data-sym="${symbol}"]`);
    if (!el) {
      el = makeCard(symbol);
      const meta = catalog.find((c) => c.symbol === symbol);
      if (meta) el.querySelector('.sym').textContent = meta.name;
    }
    if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] ?? null);
    el.querySelector('.drop').disabled = watch.length <= 1;
  });
  if (!watch.length) {
    grid.innerHTML = '<p class="empty">belum ada aset dipantau</p>';
  }
}

function drawSpark(canvas, series) {
  const ctx = canvas.getContext('2d');
  const w = (canvas.width = canvas.clientWidth || 200);
  const h = (canvas.height = 44);
  ctx.clearRect(0, 0, w, h);
  if (series.length < 2) return;
  const min = Math.min(...series);
  const span = Math.max(...series) - min || 1;
  ctx.beginPath();
  series.forEach((v, i) => {
    const x = (i / (series.length - 1)) * w;
    const y = h - ((v - min) / span) * (h - 6) - 3;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.strokeStyle = series.at(-1) >= series[0] ? '#3ddc97' : '#ff5f6d';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function render(data) {
  for (const asset of data.assets) {
    const el = grid.querySelector(`[data-sym="${asset.symbol}"]`);
    if (!el) continue;
    el.querySelector('.usd').textContent = usd(asset.usd);
    el.querySelector('.idr').textContent = idr(asset.idr);
    const chg = el.querySelector('.chg');
    chg.className = 'chg ' + (asset.change24h == null ? '' : asset.change24h >= 0 ? 'up' : 'down');
    chg.textContent = asset.change24h == null ? '—' : (asset.change24h >= 0 ? '+' : '') + asset.change24h.toFixed(2) + '%';
    drawSpark(el.querySelector('canvas'), data.history?.[asset.symbol] ?? []);
  }

  const age = data.ageMs ?? Infinity;
  statusEl.textContent = age > 60_000 ? `stale · ${Math.round(age / 1000)}s lalu` : 'live';
  statusEl.className = 'status ' + (age > 60_000 ? 'stale' : 'live');
  stampEl.textContent = data.at ? new Date(data.at).toLocaleTimeString('id-ID') : '—';
}

function connect() {
  es?.close();
  syncGrid();
  es = new EventSource(`/api/stream?watch=${encodeURIComponent(watch.join(','))}`);
  es.onmessage = (e) => render(JSON.parse(e.data));
  es.onerror = () => {
    statusEl.textContent = 'koneksi putus';
    statusEl.className = 'status down';
  };
}

function paintOptions() {
  const q = search.value.trim().toLowerCase();
  options.innerHTML = '';
  const hits = catalog.filter((c) => !q || c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q));

  if (!hits.length) {
    options.innerHTML = '<p class="empty">nggak ada yang cocok</p>';
  }

  for (const asset of hits) {
    const on = watch.includes(asset.symbol);
    const row = document.createElement('label');
    row.className = 'opt' + (on ? ' on' : '');
    row.innerHTML = `<input type="checkbox" ${on ? 'checked' : ''} /> ${asset.name}<small>${asset.symbol}</small>`;
    row.querySelector('input').onchange = (e) => {
      if (e.target.checked) {
        if (watch.length >= MAX) {
          e.target.checked = false;
          return;
        }
        watch = [...watch, asset.symbol];
      } else {
        if (watch.length <= 1) {
          e.target.checked = true;
          return;
        }
        watch = watch.filter((s) => s !== asset.symbol);
      }
      saveWatch();
      paintOptions();
    };
    options.appendChild(row);
  }
  countEl.textContent = String(watch.length);
}

async function openPicker() {
  picker.hidden = false;
  search.focus();
  try {
    const res = await fetch('/api/catalog');
    if (!res.ok) throw new Error();
    catalog = (await res.json()).assets;
    paintOptions();
  } catch {
    options.innerHTML = '<p class="empty">katalog nggak bisa dimuat · <button id="retry" class="ghost">coba lagi</button></p>';
    document.getElementById('retry').onclick = openPicker;
  }
}

document.getElementById('add').onclick = () => (picker.hidden ? openPicker() : (picker.hidden = true));
document.getElementById('close').onclick = () => (picker.hidden = true);
search.oninput = paintOptions;

addEventListener('keydown', (e) => {
  if (e.target === search) return;
  if (e.key === 'r' || e.key === 'R') fetch('/api/refresh');
  if (e.key === 's' || e.key === 'S') grid.classList.toggle('masked');
});

fetch('/api/catalog')
  .then((r) => (r.ok ? r.json() : Promise.reject()))
  .then((d) => {
    catalog = d.assets;
    connect();
  })
  .catch(() => connect());
