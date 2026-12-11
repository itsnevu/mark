// admin.js: the Settings window (/edit). Three columns: watchlist, controls, preview.
// Every change previews instantly; it is saved after 400 ms idle (or Ctrl+S).
import { portfolioTotals } from './portfolio.js';

const $ = (sel, root = document) => root.querySelector(sel);
const ACTION = { 'content-type': 'application/json', 'x-mark-action': '1' };

let meta = null; // { defaults, limits, fonts, currencies, catalog, groups, ... }
let cfg = null;
let dirty = false;
let saveTimer = null;
let saving = Promise.resolve();
let voices = [];

const statusEl = $('#status');
const frame = $('#preview');

// ── helpers ───────────────────────────────────────────────────────────────
const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
function set(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((o, k) => o[k], obj)[last] = value;
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => 'r' + Math.random().toString(36).slice(2, 9);
const assetMeta = (sym) => meta.catalog.find((c) => c.symbol === sym) ?? { symbol: sym, name: sym, group: '' };
const logo = (sym) => `/logo/${sym}.png?s=${cfg?.logos.source ?? 'cdn'}`;

let statusTimer = null;
function status(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = 'status ' + kind;
  // Short-lived toast; warnings (unsaved changes) and errors stay until replaced.
  clearTimeout(statusTimer);
  if (kind !== 'warn' && kind !== 'err') statusTimer = setTimeout(() => (statusEl.textContent = ''), 4000);
}

async function desktop(name, body) {
  const res = await fetch(`/api/desktop/${name}`, body === undefined ? {} : { method: 'POST', headers: ACTION, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

// ── change → preview → save ───────────────────────────────────────────────
function changed({ repaint = false } = {}) {
  dirty = true;
  document.body.classList.add('is-dirty');
  frame.contentWindow?.postMessage({ type: 'mark-config', config: cfg }, location.origin);
  frame.style.width = `${cfg.overlayWidth}px`;
  if (repaint) paintAll();
  else refreshState();
  // Nothing is written until the Save button (or Ctrl+S) is pressed, but the real
  // overlay previews the change right away.
  status('Previewing: click Save to keep these changes', 'warn');
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => fetch('/api/config/preview', { method: 'POST', headers: ACTION, body: JSON.stringify(cfg) }).catch(() => {}), 120);
}
let previewTimer = null;
const revertPreview = () => fetch('/api/config/preview', { method: 'POST', headers: ACTION, body: '{"revert":true}' }).catch(() => {});

function save() {
  clearTimeout(saveTimer);
  if (!dirty) return saving;
  const body = JSON.stringify(cfg);
  dirty = false;
  saving = saving.then(async () => {
    try {
      const res = await fetch('/api/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
      const data = await res.json();
      if (!res.ok) throw new Error((data.errors ?? ['save failed']).join(' · '));
      if (!dirty) document.body.classList.remove('is-dirty');
      status(`Saved ${new Date().toLocaleTimeString('en-GB')}`, 'ok');
      // One Save does everything: the desktop wallpaper follows right away.
      if (meta.desktop && cfg.features.wallpaper) {
        status('Saved · updating wallpaper…');
        desktop('wallpaperNow', {})
          .then(() => status(`Saved ${new Date().toLocaleTimeString('en-GB')} · wallpaper updated`, 'ok'))
          .catch((err) => status(`Saved, but the wallpaper failed: ${err.message}`, 'err'));
      }
    } catch (err) {
      dirty = true;
      status(err.message, 'err');
    }
  });
  return saving;
}

// ── column 1: watchlist ───────────────────────────────────────────────────
function setWatch(next) {
  if (!next.length || next.length > meta.maxWatch) return;
  cfg.symbolOrder = next;
  changed();
  paintWatch();
  if (!$('#picker').hidden) paintPicker();
}

function paintWatch() {
  const list = cfg.symbolOrder;
  const ol = $('#watchList');
  ol.innerHTML = '';
  list.forEach((sym, i) => {
    const m = assetMeta(sym);
    const li = document.createElement('li');
    li.className = 'watch-row';
    li.draggable = true;
    li.dataset.sym = sym;
    const only = list.length <= 1;
    li.innerHTML = `
      <span class="num">${i + 1}</span>
      <img class="logo" src="${logo(sym)}" alt="" />
      <span class="who"><b>${esc(m.name)}</b><small>${sym}</small></span>
      <span class="handle" title="Drag to reorder" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M5 4h6M5 8h6M5 12h6"/></svg></span>
      <button type="button" class="icon-btn" ${only ? 'disabled' : ''} title="${only ? 'Keep at least one asset' : 'Remove ' + sym}" aria-label="Remove ${sym}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`;
    li.querySelector('button').onclick = () => setWatch(list.filter((s) => s !== sym));
    li.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', sym);
      li.classList.add('dragging');
    });
    li.addEventListener('dragend', () => li.classList.remove('dragging'));
    li.addEventListener('dragover', (e) => e.preventDefault());
    li.addEventListener('drop', (e) => {
      e.preventDefault();
      const from = e.dataTransfer.getData('text/plain');
      if (!from || from === sym) return;
      const next = list.filter((s) => s !== from);
      next.splice(next.indexOf(sym), 0, from);
      setWatch(next);
    });
    // Keyboard reorder: Alt+Up / Alt+Down on a focused row.
    li.tabIndex = 0;
    li.addEventListener('keydown', (e) => {
      if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const to = i + (e.key === 'ArrowUp' ? -1 : 1);
      if (to < 0 || to >= list.length) return;
      const next = [...list];
      [next[i], next[to]] = [next[to], next[i]];
      setWatch(next);
      $(`#watchList [data-sym="${sym}"]`)?.focus();
    });
    ol.appendChild(li);
  });
  $('#watchCount').textContent = `${list.length} / ${meta.maxWatch}`;
  $('#watchEmpty').hidden = list.length > 0;
}

function paintPicker() {
  const q = $('#pickSearch').value.trim().toLowerCase();
  const list = cfg.symbolOrder;
  const full = list.length >= meta.maxWatch;
  $('#pickFull').hidden = !full;
  const box = $('#pickList');
  box.innerHTML = '';
  for (const group of meta.groups) {
    const members = meta.catalog.filter((c) => c.group === group && (!q || c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q)));
    if (!members.length) continue;
    const head = document.createElement('h3');
    head.className = 'pick-group';
    head.innerHTML = `${esc(group)} <small>${members.length}</small>`;
    box.appendChild(head);
    for (const c of members) {
      const on = list.includes(c.symbol);
      const row = document.createElement('label');
      row.className = 'pick-row' + (on ? ' on' : '');
      row.innerHTML = `
        <input type="checkbox" class="sr-check" ${on ? 'checked' : ''} ${!on && full ? 'disabled' : ''} />
        <span class="tick" aria-hidden="true"></span>
        <img class="logo" src="${logo(c.symbol)}" alt="" />
        <span class="who"><b>${esc(c.name)}</b><small>${c.symbol}</small></span>
        <small class="grp">${esc(c.group)}</small>`;
      row.querySelector('input').onchange = (e) => {
        if (e.target.checked) setWatch([...list, c.symbol]);
        else if (list.length > 1) setWatch(list.filter((s) => s !== c.symbol));
        else e.target.checked = true;
      };
      box.appendChild(row);
    }
  }
  if (!box.children.length) box.innerHTML = '<p class="muted-note">No matches</p>';
}

function openPicker(open) {
  $('#picker').hidden = !open;
  if (open) {
    paintPicker();
    $('#pickSearch').focus();
  } else $('#addAsset').focus();
}

$('#addAsset').onclick = () => openPicker($('#picker').hidden);
$('#pickClose').onclick = () => openPicker(false);
$('#pickSearch').oninput = paintPicker;

// ── column 2: controls (data-driven) ──────────────────────────────────────
const FEATURES = [
  ['overlay', 'Overlay', 'Prices on the desktop'],
  ['alerts', 'Alerts', 'Price rules and alarm sound'],
  ['voice', 'Voice', 'Speak alerts out loud'],
  ['wallpaper', 'Wallpaper', 'Generate a price wallpaper'],
  ['ambilight', 'Ambilight', 'Screen-edge glow by market mood'],
  ['autoHide', 'Auto-hide', 'Hide during fullscreen apps'],
  ['updates', 'Updates', 'Check GitHub for new versions'],
  ['clickThrough', 'Click-through', 'Clicks pass through the overlay'],
  ['trayIcon', 'Tray alarm icon', 'Tray icon turns orange while an alarm rings'],
  ['hotkeys', 'Hotkeys', 'Global Ctrl+Alt shortcuts'],
];
// Feature switches that also own a section's "enabled" flag.
const FEATURE_SECTION = { alerts: 'alerts.enabled', voice: 'alerts.voice.enabled', wallpaper: 'wallpaper.enabled', ambilight: 'ambilight.enabled', autoHide: 'autoHide.enabled', updates: 'updates.enabled' };

const SLIDER_UNITS = { fontSize: 'px', letterSpacing: 'px', itemGap: 'px', rowGap: 'px', 'logos.size': 'px', overlayWidth: 'px', 'autoHide.delayMs': ' ms', tickerSpeed: ' s', 'ambilight.thickness': 'px', 'wallpaper.intervalMin': ' min' };

const GROUPS = () => [
  {
    id: 'features',
    title: 'Features',
    items: [{ t: 'html', html: '<button type="button" class="btn primary wide" id="openMonitors" title="Choose which monitors get the wallpaper and place the cards"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="9" rx="1"/><path d="M5.5 14h5M8 11.5V14"/></svg>Monitors &amp; wallpaper</button>' }],
    build: buildFeatures,
  },
  {
    id: 'text',
    title: 'Text',
    items: [
      { t: 'slider', path: 'fontSize', label: 'Font size', step: 1 },
      { t: 'slider', path: 'weight', label: 'Weight', step: 100 },
      { t: 'slider', path: 'letterSpacing', label: 'Letter spacing', step: 0.1 },
      { t: 'slider', path: 'itemGap', label: 'Gap between assets', step: 1 },
      { t: 'slider', path: 'rowGap', label: 'Row gap', step: 1 },
      { t: 'slider', path: 'decimals', label: 'Decimals', step: 1 },
      { t: 'select', path: 'fontFamily', label: 'Font', options: meta.fonts.map((f) => [f, f]) },
    ],
  },
  {
    id: 'colors',
    title: 'Colors',
    items: [
      { t: 'color', path: 'textColor', label: 'Text' },
      { t: 'color', path: 'upColor', label: 'Up' },
      { t: 'color', path: 'downColor', label: 'Down' },
      { t: 'color', path: 'staleColor', label: 'Stale & alarm' },
    ],
  },
  {
    id: 'display',
    title: 'Display',
    items: [
      { t: 'select', path: 'currency', label: 'Currency', options: meta.currencies.map((c) => [c, c]) },
      { t: 'html', html: '<p id="fxNote" class="muted-note"></p>' },
      { t: 'switch', path: 'showSymbol', label: 'Symbol' },
      { t: 'switch', path: 'showPercent', label: 'Percent change' },
      { t: 'seg', path: 'changeWindow', label: 'Percent change over', options: [['1h', '1 hour'], ['24h', '24 hours'], ['7d', '7 days']] },
      { t: 'switch', path: 'showUsd', label: 'Price' },
      { t: 'switch', path: 'showIdr', label: 'Second line in IDR' },
      { t: 'switch', path: 'shadow', label: 'Text shadow' },
      { t: 'switch', path: 'flash', label: 'Flash when a price moves<small>Brief up / down tint on each tick</small>' },
      { t: 'switch', path: 'logos.on', label: 'Logos' },
      { t: 'slider', path: 'logos.size', label: 'Logo size', step: 1 },
      { t: 'select', path: 'logos.source', label: 'Logo source', options: [['cdn', 'CDN (cached)'], ['local', 'Local folder']] },
      { t: 'slider', path: 'opacity', label: 'Opacity', step: 0.05 },
    ],
  },
  {
    id: 'layout',
    title: 'Layout',
    items: [
      { t: 'seg', path: 'layout', label: 'Layout', options: [['inline', 'Inline'], ['grid', 'Grid'], ['list', 'List'], ['ticker', 'Ticker']] },
      { t: 'slider', path: 'columns', label: 'Columns', step: 1, when: () => cfg.layout === 'grid' },
      { t: 'slider', path: 'tickerSpeed', label: 'Ticker loop', step: 1, when: () => cfg.layout === 'ticker' },
      { t: 'slider', path: 'overlayWidth', label: 'Overlay width', step: 10 },
      { t: 'select', path: 'overlayMonitor', label: 'Show cards on', options: [['auto', 'Where I drag it'], ...Array.from({ length: meta.monitorCount ?? 1 }, (_, i) => [String(i + 1), `Monitor ${i + 1}${i === 0 ? ' (left)' : i === (meta.monitorCount ?? 1) - 1 ? ' (right)' : ''}`])] },
      { t: 'seg', path: 'align', label: 'Position', options: [['left', 'Left'], ['center', 'Center'], ['right', 'Right']] },
    ],
  },
  {
    id: 'portfolio',
    title: 'Portfolio',
    items: [
      { t: 'switch', path: 'portfolio.show', label: 'Show total on the overlay<small>One extra item after your prices</small>' },
      { t: 'switch', path: 'portfolio.pnl', label: 'Profit / loss<small>Against your average buy price</small>' },
      { t: 'switch', path: 'portfolio.hideValue', label: 'Hide amounts<small>Percentages only, for screen sharing</small>' },
    ],
    build: buildPortfolio,
  },
  {
    id: 'alerts',
    title: 'Alerts',
    feature: 'alerts',
    items: [
      { t: 'slider', path: 'alerts.volume', label: 'Volume', step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      { t: 'slider', path: 'alerts.autoStopSec', label: 'Auto-stop alarm after', step: 5, lim: [0, 300], fmt: (v) => (v ? `${v}s` : 'Off (5 min max)') },
      { t: 'switch', path: 'alerts.quietHours.enabled', label: 'Quiet hours' },
      { t: 'time2', label: 'Quiet from / to' },
      { t: 'html', html: '<div class="row"><button type="button" class="btn" id="pickSound">Choose custom sound…</button><span id="customSound" class="muted-note"></span></div>' },
    ],
    build: (body) => {
      buildRules(body);
      buildHistory(body);
    },
  },
  {
    id: 'voice',
    title: 'Voice',
    feature: 'voice',
    items: [
      { t: 'select', path: 'alerts.voice.voice', label: 'Voice', options: () => [['', 'System default'], ...voices.map((v) => [v.name, `${v.name}${v.culture ? ' · ' + v.culture : ''}`])] },
      { t: 'slider', path: 'alerts.voice.rate', label: 'Rate', step: 1, lim: [-10, 10] },
      { t: 'slider', path: 'alerts.voice.volume', label: 'Voice volume', step: 1, lim: [0, 100] },
      { t: 'html', html: '<button type="button" class="btn" id="testVoice">Test speech</button>' },
    ],
  },
  {
    id: 'autohide',
    title: 'Auto-hide',
    feature: 'autoHide',
    items: [
      { t: 'select', path: 'autoHide.mode', label: 'Hide when', options: [['fullscreen', 'An app is fullscreen'], ['maximized', 'Fullscreen or maximized']] },
      { t: 'slider', path: 'autoHide.delayMs', label: 'Delay', step: 50 },
      { t: 'list', path: 'autoHide.allowList', label: 'Never hide for (one .exe per line)', placeholder: 'obs64.exe' },
    ],
  },
  {
    id: 'wallpaper',
    title: 'Wallpaper',
    feature: 'wallpaper',
    items: [
      { t: 'slider', path: 'wallpaper.intervalMin', label: 'Refresh every', step: 5 },
      { t: 'seg', path: 'wallpaper.theme', label: 'Theme', options: [['dark', 'Dark'], ['light', 'Light']] },
      { t: 'seg', path: 'wallpaper.layout', label: 'Arrangement', options: [['row', 'Row'], ['stack', 'Stack']] },
      { t: 'switch', path: 'wallpaper.spark', label: 'Sparklines' },
      { t: 'html', html: '<div class="row"><button type="button" class="btn primary" id="wpMonitors">Choose monitors &amp; place cards →</button></div><div class="row"><button type="button" class="btn" id="wpNow">Create now</button><button type="button" class="btn" id="wpRestore">Restore original wallpaper</button></div>' },
    ],
  },
  {
    id: 'ambilight',
    title: 'Ambilight',
    feature: 'ambilight',
    items: [
      { t: 'slider', path: 'ambilight.intensity', label: 'Intensity', step: 0.05 },
      { t: 'slider', path: 'ambilight.thickness', label: 'Thickness', step: 4 },
      { t: 'slider', path: 'ambilight.smoothing', label: 'Smoothing', step: 0.01 },
    ],
  },
  {
    id: 'updates',
    title: 'Updates',
    feature: 'updates',
    items: [{ t: 'html', html: '<div class="row"><button type="button" class="btn" id="checkUpdates">Check for updates</button><span id="updateNote" class="muted-note"></span></div>' }],
  },
];

let controlId = 0;
function control(item) {
  const id = `c${++controlId}`;
  const wrap = document.createElement('div');
  wrap.className = 'ctl ctl-' + item.t;
  if (item.when) wrap.dataset.when = '1';
  wrap._item = item;
  const lim = item.lim ?? meta.limits[item.path] ?? meta.limits[item.path?.split('.').pop()];

  if (item.t === 'slider') {
    const fmt = item.fmt ?? ((v) => `${v}${SLIDER_UNITS[item.path] ?? ''}`);
    wrap.innerHTML = `<label for="${id}"><span>${item.label}</span><output for="${id}"></output></label>
      <input id="${id}" type="range" min="${lim[0]}" max="${lim[1]}" step="${item.step}" />`;
    const input = wrap.querySelector('input');
    const out = wrap.querySelector('output');
    wrap._sync = () => {
      input.value = get(cfg, item.path);
      out.textContent = fmt(Number(input.value));
    };
    input.oninput = () => {
      set(cfg, item.path, Number(input.value));
      out.textContent = fmt(Number(input.value));
      changed();
    };
  } else if (item.t === 'switch') {
    wrap.innerHTML = `<label class="switch" for="${id}"><span>${item.label}</span><input id="${id}" type="checkbox" role="switch" /><i aria-hidden="true"></i></label>`;
    const input = wrap.querySelector('input');
    wrap._sync = () => (input.checked = Boolean(get(cfg, item.path)));
    input.onchange = () => {
      set(cfg, item.path, input.checked);
      changed();
    };
  } else if (item.t === 'select') {
    wrap.innerHTML = `<label for="${id}">${item.label}</label><select id="${id}"></select>`;
    const sel = wrap.querySelector('select');
    wrap._sync = () => {
      const opts = typeof item.options === 'function' ? item.options() : item.options;
      sel.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
      sel.value = get(cfg, item.path);
    };
    sel.onchange = () => {
      set(cfg, item.path, sel.value);
      changed({ repaint: item.path === 'currency' });
    };
  } else if (item.t === 'color') {
    wrap.innerHTML = `<label for="${id}">${item.label}</label><input id="${id}" type="color" />
      <button type="button" class="icon-btn" title="Restore default" aria-label="Restore default ${item.label} color"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.5-3.5M3 3v3h3"/></svg></button>`;
    const input = wrap.querySelector('input');
    wrap._sync = () => (input.value = get(cfg, item.path));
    input.oninput = () => {
      set(cfg, item.path, input.value);
      changed();
    };
    wrap.querySelector('button').onclick = () => {
      set(cfg, item.path, get(meta.defaults, item.path));
      wrap._sync();
      changed();
    };
  } else if (item.t === 'seg') {
    wrap.innerHTML = `<span class="lbl" id="${id}">${item.label}</span><div class="seg" role="group" aria-labelledby="${id}">${item.options
      .map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`)
      .join('')}</div>`;
    const btns = [...wrap.querySelectorAll('button')];
    wrap._sync = () => btns.forEach((b) => {
      b.classList.toggle('on', b.dataset.v === get(cfg, item.path));
      b.setAttribute('aria-pressed', String(b.dataset.v === get(cfg, item.path)));
    });
    btns.forEach((b) => (b.onclick = () => {
      set(cfg, item.path, b.dataset.v);
      changed({ repaint: true });
    }));
  } else if (item.t === 'time2') {
    wrap.innerHTML = `<span class="lbl">${item.label}</span><div class="row">
      <label class="sr" for="${id}a">Quiet from</label><input id="${id}a" type="time" />
      <label class="sr" for="${id}b">Quiet until</label><input id="${id}b" type="time" /></div>`;
    const [a, b] = wrap.querySelectorAll('input');
    wrap._sync = () => {
      a.value = cfg.alerts.quietHours.from;
      b.value = cfg.alerts.quietHours.to;
    };
    a.onchange = () => a.value && ((cfg.alerts.quietHours.from = a.value), changed());
    b.onchange = () => b.value && ((cfg.alerts.quietHours.to = b.value), changed());
  } else if (item.t === 'list') {
    wrap.innerHTML = `<label for="${id}">${item.label}</label><textarea id="${id}" rows="3" spellcheck="false" placeholder="${item.placeholder ?? ''}"></textarea>`;
    const ta = wrap.querySelector('textarea');
    wrap._sync = () => (ta.value = get(cfg, item.path).join('\n'));
    ta.oninput = () => {
      const lines = ta.value.split('\n').map((s) => s.trim().toLowerCase()).filter(Boolean);
      const bad = lines.filter((s) => !/^[\w .()-]{1,80}\.exe$/.test(s));
      ta.setAttribute('aria-invalid', String(bad.length > 0));
      if (bad.length) return status(`Not an .exe name: ${bad[0]}`, 'err');
      set(cfg, item.path, lines);
      changed();
    };
  } else if (item.t === 'html') {
    wrap.innerHTML = item.html;
    wrap._sync = () => {};
  }
  return wrap;
}

function buildFeatures(body) {
  const pause = control({ t: 'html', html: '' });
  pause.innerHTML = `<label class="switch strong" for="pauseAll"><span>Pause everything <small>Ctrl+Alt+Q</small></span><input id="pauseAll" type="checkbox" role="switch" /><i aria-hidden="true"></i></label>`;
  const pauseInput = pause.querySelector('input');
  pause._sync = () => {};
  pauseInput.onchange = async () => {
    try {
      const r = await desktop('pauseAll', { on: pauseInput.checked });
      pauseInput.checked = Boolean(r.paused);
      await reloadConfig(true);
    } catch (err) {
      pauseInput.checked = false;
      status(err.message, 'err');
    }
  };
  desktop('pauseState').then((r) => (pauseInput.checked = Boolean(r.paused))).catch(() => (pause.hidden = true));
  body.appendChild(pause);

  // Start with Windows: Mark comes back after a restart exactly as you left it.
  const boot = control({ t: 'html', html: '' });
  boot.className = 'ctl ctl-switch';
  boot.innerHTML = `<label class="switch strong" for="startup"><span>Start with Windows<small>Back on after restart, same as you left it</small></span><input id="startup" type="checkbox" role="switch" /><i aria-hidden="true"></i></label>`;
  const bootInput = boot.querySelector('input');
  boot._sync = () => {};
  bootInput.onchange = () =>
    desktop('startup', { on: bootInput.checked })
      .then((r) => (bootInput.checked = Boolean(r.on)))
      .catch((err) => status(err.message, 'err'));
  desktop('startup').then((r) => (bootInput.checked = Boolean(r.on))).catch(() => (boot.hidden = true));
  body.appendChild(boot);

  for (const [key, label, note] of FEATURES) {
    const wrap = control({ t: 'html', html: '' });
    const id = `f-${key}`;
    wrap.className = 'ctl ctl-switch';
    wrap.innerHTML = `<label class="switch" for="${id}"><span>${label}<small>${note}</small></span><input id="${id}" type="checkbox" role="switch" /><i aria-hidden="true"></i></label>`;
    const input = wrap.querySelector('input');
    wrap._sync = () => (input.checked = cfg.features[key]);
    input.onchange = () => {
      cfg.features[key] = input.checked;
      if (FEATURE_SECTION[key]) set(cfg, FEATURE_SECTION[key], input.checked);
      changed({ repaint: true });
    };
    body.appendChild(wrap);
  }
}

// ── alert rules ───────────────────────────────────────────────────────────
const SOUND_LABEL = { siren: 'Siren', beep: 'Beep', horn: 'Horn', custom: 'Custom file' };

function describe(r) {
  if (r.type === 'price') return `${r.op} $${Number(r.value).toLocaleString('en-US')}`;
  return `${r.threshold < 0 ? 'down' : 'up'} ${Math.abs(r.threshold)}% / ${r.windowMin} min`;
}

function buildRules(body) {
  const box = document.createElement('div');
  box.className = 'rules';
  box.innerHTML = `<h3 class="sub">Rules <small id="ruleCount"></small></h3><ul id="ruleList" class="rule-list"></ul>
    <form id="ruleForm" class="rule-form" novalidate>
      <h3 class="sub">Add rule</h3>
      <label for="rSym">Asset</label><select id="rSym"></select>
      <label for="rType">Type</label><select id="rType"><option value="pct">% move in a window</option><option value="price">Price crosses</option></select>
      <div class="pct-only">
        <label for="rDir">Direction</label><select id="rDir"><option value="-1">Drops by</option><option value="1">Rises by</option></select>
        <label for="rThr">Threshold (%)</label><input id="rThr" type="number" min="0.5" max="50" step="0.1" value="5" />
        <label for="rWin">Window</label><select id="rWin">${[1, 2, 3, 5, 10, 15, 30, 60].map((m) => `<option value="${m}" ${m === 5 ? 'selected' : ''}>${m} min</option>`).join('')}</select>
      </div>
      <div class="price-only" hidden>
        <label for="rOp">When price is</label><select id="rOp"><option value="above">Above</option><option value="below">Below</option></select>
        <label for="rVal">USD price</label><input id="rVal" type="number" min="0" step="any" />
      </div>
      <label for="rSound">Sound</label>
      <div class="row"><select id="rSound">${meta.sounds.map((s) => `<option value="${s}">${SOUND_LABEL[s] ?? s}</option>`).join('')}</select><button type="button" class="btn" id="testSound">Test sound</button></div>
      <label for="rCool">Cooldown (min)</label><input id="rCool" type="number" min="1" max="240" step="1" value="30" />
      <label class="switch" for="rNotify"><span>Notification</span><input id="rNotify" type="checkbox" role="switch" checked /><i aria-hidden="true"></i></label>
      <label class="switch" for="rLoop"><span>Ring until stopped</span><input id="rLoop" type="checkbox" role="switch" /><i aria-hidden="true"></i></label>
      <button type="submit" class="btn primary wide">Add rule</button>
    </form>`;
  body.appendChild(box);

  const sym = $('#rSym', box);
  sym.innerHTML = meta.groups
    .map((g) => `<optgroup label="${esc(g)}">${meta.catalog.filter((c) => c.group === g).map((c) => `<option value="${c.symbol}">${c.symbol} · ${esc(c.name)}</option>`).join('')}</optgroup>`)
    .join('');
  const type = $('#rType', box);
  type.onchange = () => {
    $('.pct-only', box).hidden = type.value !== 'pct';
    $('.price-only', box).hidden = type.value !== 'price';
  };
  $('#testSound', box).onclick = () => desktop('playSound', { sound: $('#rSound', box).value }).catch((err) => status(err.message, 'err'));

  $('#ruleForm', box).onsubmit = (e) => {
    e.preventDefault();
    if (cfg.alerts.rules.length >= meta.maxRules) return status(`At most ${meta.maxRules} rules`, 'err');
    const rule = {
      id: uid(),
      symbol: sym.value,
      type: type.value,
      windowMin: Number($('#rWin', box).value),
      threshold: Number($('#rDir', box).value) * Number($('#rThr', box).value),
      op: $('#rOp', box).value,
      value: Number($('#rVal', box).value) || 0,
      sound: $('#rSound', box).value,
      cooldownMin: Number($('#rCool', box).value),
      notify: $('#rNotify', box).checked,
      loop: $('#rLoop', box).checked,
      enabled: true,
    };
    if (rule.type === 'pct' && !(Math.abs(rule.threshold) >= 0.5 && Math.abs(rule.threshold) <= 50)) return status('Threshold must be 0.5–50%', 'err');
    if (rule.type === 'price' && !(rule.value > 0)) return status('Enter a USD price above 0', 'err');
    if (!(rule.cooldownMin >= 1 && rule.cooldownMin <= 240)) return status('Cooldown must be 1–240 minutes', 'err');
    cfg.alerts.rules.push(rule);
    changed();
    paintRules();
  };
  paintRules();
}

function paintRules() {
  const ul = $('#ruleList');
  if (!ul) return;
  ul.innerHTML = '';
  $('#ruleCount').textContent = `${cfg.alerts.rules.length} / ${meta.maxRules}`;
  if (!cfg.alerts.rules.length) ul.innerHTML = '<li class="muted-note">No rules yet. One rule per asset with a high threshold works best.</li>';
  for (const r of cfg.alerts.rules) {
    const li = document.createElement('li');
    li.className = 'rule';
    const id = `rule-${r.id}`;
    li.innerHTML = `<img class="logo" src="${logo(r.symbol)}" alt="" /><span class="who"><b>${r.symbol}</b><small>${describe(r)} · ${SOUND_LABEL[r.sound]}</small></span>
      <label class="switch mini" for="${id}"><span class="sr">Rule active</span><input id="${id}" type="checkbox" role="switch" ${r.enabled ? 'checked' : ''} /><i aria-hidden="true"></i></label>
      <button type="button" class="icon-btn" data-act="test" title="Test (rings once)" aria-label="Test ${r.symbol} rule"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3l8 5-8 5z"/></svg></button>
      <button type="button" class="icon-btn" data-act="del" title="Delete" aria-label="Delete ${r.symbol} rule"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`;
    li.querySelector('input').onchange = (e) => {
      r.enabled = e.target.checked;
      changed();
    };
    li.querySelector('[data-act="test"]').onclick = () =>
      fetch('/api/alarm/test', { method: 'POST', headers: ACTION, body: JSON.stringify({ ...r, loop: false }) }).catch(() => {});
    li.querySelector('[data-act="del"]').onclick = () => {
      cfg.alerts.rules = cfg.alerts.rules.filter((x) => x !== r);
      changed();
      paintRules();
    };
    ul.appendChild(li);
  }
}

// ── alert history ─────────────────────────────────────────────────────────
let historyItems = null; // last answer of /api/alerts/history, so a repaint does not blink

function buildHistory(body) {
  const box = document.createElement('div');
  box.className = 'history';
  box.innerHTML = `<h3 class="sub">Recent alerts</h3><ul id="historyList" class="history-list"></ul>`;
  body.appendChild(box);
  paintHistory();
  fetch('/api/alerts/history')
    .then((r) => r.json())
    .then((d) => {
      historyItems = Array.isArray(d.items) ? d.items : [];
      paintHistory();
    })
    .catch(() => {});
}

function paintHistory() {
  const ul = $('#historyList');
  if (!ul) return;
  if (!historyItems) return void (ul.innerHTML = '');
  if (!historyItems.length) return void (ul.innerHTML = '<li class="muted-note">Nothing has fired yet.</li>');
  const today = new Date().toDateString();
  ul.innerHTML = historyItems
    .map((h) => {
      const d = new Date(h.at);
      const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      const when = d.toDateString() === today ? time : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${time}`;
      const silent = h.mode === 'ring' ? '' : `<small class="tag" title="Logged without a sound">${h.mode === 'quiet' ? 'quiet hours' : 'snoozed'}</small>`;
      return `<li class="history-row"><img class="logo" src="${logo(esc(h.symbol))}" alt="" /><span class="who"><b>${esc(h.title)}</b><small>${esc(when)}</small></span>${silent}</li>`;
    })
    .join('');
}

// ── portfolio ─────────────────────────────────────────────────────────────
let quotes = {}; // symbol → [usd, change1h, change24h, change7d], from /api/quotes
let quoteTimer = null;

/** A USD amount in the display currency. */
function fmtMoney(usd) {
  if (usd == null || !Number.isFinite(usd)) return '—';
  const rate = meta.fx?.rates?.[cfg.currency];
  const code = rate ? cfg.currency : 'USD';
  const n = usd * (rate || 1);
  const opts = n !== 0 && Math.abs(n) < 1 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2 };
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: code, ...opts }).format(n);
}

async function loadQuotes() {
  try {
    const d = await fetch('/api/quotes', { cache: 'no-store' }).then((r) => r.json());
    quotes = d.quotes ?? {};
    paintHoldingValues();
  } catch {}
}

function buildPortfolio(body) {
  const box = document.createElement('div');
  box.className = 'holdings';
  box.innerHTML = `<h3 class="sub">Holdings <small id="holdCount"></small></h3>
    <ul id="holdList" class="hold-list"></ul>
    <div class="row"><label class="sr" for="holdAdd">Asset to add</label><select id="holdAdd"></select><button type="button" class="btn" id="holdAddBtn">Add</button></div>
    <p id="holdTotal" class="hold-total"></p>
    <p class="muted-note">Stays on this PC, in your settings file. Average buy price is optional: leave it empty to skip profit / loss for that asset.</p>`;
  body.appendChild(box);
  $('#holdAddBtn', box).onclick = () => {
    const symbol = $('#holdAdd', box).value;
    if (!symbol || cfg.portfolio.holdings.some((h) => h.symbol === symbol)) return;
    if (cfg.portfolio.holdings.length >= meta.maxHoldings) return status(`At most ${meta.maxHoldings} holdings`, 'err');
    // Amount starts at 1 so the row is valid right away; the field is focused for typing over.
    cfg.portfolio.holdings.push({ symbol, amount: 1, cost: 0 });
    changed();
    paintHoldings();
    const input = $(`#holdList [data-sym="${symbol}"] input`);
    input?.focus();
    input?.select();
  };
  paintHoldings();
  loadQuotes();
  clearInterval(quoteTimer);
  quoteTimer = setInterval(loadQuotes, 15_000);
}

function paintHoldings() {
  const ul = $('#holdList');
  if (!ul) return;
  const list = cfg.portfolio.holdings;
  ul.innerHTML = '';
  for (const h of list) {
    const li = document.createElement('li');
    li.className = 'hold-row';
    li.dataset.sym = h.symbol;
    li.innerHTML = `<div class="hold-top"><img class="logo" src="${logo(h.symbol)}" alt="" /><b>${h.symbol}</b><span class="hold-value"></span>
        <button type="button" class="icon-btn" title="Remove" aria-label="Remove ${h.symbol} from holdings"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>
      <div class="hold-fields">
        <label><span>Amount</span><input type="number" min="0" step="any" inputmode="decimal" value="${h.amount}" /></label>
        <label><span>Avg buy (USD)</span><input type="number" min="0" step="any" inputmode="decimal" placeholder="optional" value="${h.cost > 0 ? h.cost : ''}" /></label>
      </div>`;
    const [amount, cost] = li.querySelectorAll('input');
    amount.oninput = () => {
      const n = Number(amount.value);
      const ok = amount.value.trim() !== '' && Number.isFinite(n) && n > 0 && n <= 1e15;
      amount.setAttribute('aria-invalid', String(!ok));
      if (!ok) return; // keep the last good amount until this one is valid
      h.amount = n;
      changed();
      paintHoldingValues();
    };
    cost.oninput = () => {
      const n = cost.value.trim() === '' ? 0 : Number(cost.value);
      const ok = Number.isFinite(n) && n >= 0 && n <= 1e12;
      cost.setAttribute('aria-invalid', String(!ok));
      if (!ok) return;
      h.cost = n;
      changed();
      paintHoldingValues();
    };
    li.querySelector('button').onclick = () => {
      cfg.portfolio.holdings = cfg.portfolio.holdings.filter((x) => x !== h);
      changed();
      paintHoldings();
    };
    ul.appendChild(li);
  }

  const held = new Set(list.map((h) => h.symbol));
  const add = $('#holdAdd');
  add.innerHTML = meta.groups
    .map((g) => {
      const members = meta.catalog.filter((c) => c.group === g && !held.has(c.symbol));
      return members.length ? `<optgroup label="${esc(g)}">${members.map((c) => `<option value="${c.symbol}">${c.symbol} · ${esc(c.name)}</option>`).join('')}</optgroup>` : '';
    })
    .join('');
  // Offer what is on the overlay first: that is most likely what you hold.
  const next = cfg.symbolOrder.find((s) => !held.has(s));
  if (next) add.value = next;
  $('#holdAddBtn').disabled = list.length >= meta.maxHoldings || !add.options.length;
  $('#holdCount').textContent = `${list.length} / ${meta.maxHoldings}`;
  paintHoldingValues();
}

/** Value per holding and the total line. Leaves the inputs alone (the caret stays put). */
function paintHoldingValues() {
  const ul = $('#holdList');
  if (!ul || !cfg) return;
  const quote = (symbol) => {
    const q = quotes[symbol];
    return q ? { usd: q[0], pct: q[{ '1h': 1, '24h': 2, '7d': 3 }[cfg.changeWindow]] } : null;
  };
  for (const h of cfg.portfolio.holdings) {
    const el = ul.querySelector(`[data-sym="${h.symbol}"] .hold-value`);
    if (!el) continue;
    const q = quote(h.symbol);
    el.textContent = q ? fmtMoney(h.amount * q.usd) : 'no price yet';
  }
  const out = $('#holdTotal');
  const t = portfolioTotals(cfg.portfolio.holdings, quote);
  if (!cfg.portfolio.holdings.length) out.textContent = 'Add what you hold to see its total value.';
  else if (!t) out.textContent = 'Waiting for prices…';
  else {
    const pct = (n, d = 2) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`;
    const parts = [`Total ${fmtMoney(t.value)}`];
    if (t.changePct != null) parts.push(`${pct(t.changePct)} ${cfg.changeWindow}`);
    if (t.pnl != null) parts.push(`P/L ${t.pnl >= 0 ? '+' : '−'}${fmtMoney(Math.abs(t.pnl))} (${pct(t.pnlPct, 1)})`);
    if (t.priced < t.total) parts.push(`${t.total - t.priced} without a price`);
    out.textContent = parts.join(' · ');
  }
}

// ── paint / state ─────────────────────────────────────────────────────────
function paintAll() {
  const root = $('#controls');
  const scroll = root.parentElement.scrollTop;
  root.innerHTML = '';
  for (const g of GROUPS()) {
    // Collapsible sections: only the essentials start open, so the page is not a wall of sliders.
    const sec = document.createElement('details');
    sec.className = 'group';
    sec.dataset.group = g.id;
    if (g.feature) sec.dataset.feature = g.feature;
    const remembered = localStorage.getItem(`mark.open.${g.id}`);
    sec.open = remembered == null ? ['features', 'alerts'].includes(g.id) : remembered === '1';
    sec.addEventListener('toggle', () => localStorage.setItem(`mark.open.${g.id}`, sec.open ? '1' : '0'));
    sec.innerHTML = `<summary><h2>${g.title}</h2></summary>`;
    const body = document.createElement('div');
    body.className = 'group-body';
    for (const item of g.items ?? []) body.appendChild(control(item));
    g.build?.(body);
    sec.appendChild(body);
    root.appendChild(sec);
  }
  // The lists look their nodes up in the document, so they paint only now that the
  // groups are attached (the calls inside the builders ran too early to find them).
  paintRules();
  paintHoldings();
  paintHistory();
  wireExtras();
  refreshState();
  root.parentElement.scrollTop = scroll;
  paintWatch();
}

function refreshState() {
  for (const el of document.querySelectorAll('.ctl')) {
    el._sync?.();
    if (el.dataset.when) el.hidden = !el._item.when();
  }
  // A feature that is off: its group dims and its controls are disabled (still readable).
  for (const sec of document.querySelectorAll('.group[data-feature]')) {
    const off = !cfg.features[sec.dataset.feature];
    sec.classList.toggle('muted', off);
    for (const el of sec.querySelectorAll('input, select, textarea, button')) el.disabled = off && el.id !== 'wpMonitors';
  }
  $('#customSound') && ($('#customSound').textContent = cfg.alerts.customSound ? `Custom: ${cfg.alerts.customSound}` : 'No custom sound');
  paintFx();
}

function paintFx() {
  const note = $('#fxNote');
  if (!note || !meta.fx) return;
  const mins = meta.fx.at ? Math.round((Date.now() - meta.fx.at) / 60_000) : null;
  note.textContent = meta.fx.estimated
    ? 'Using estimated rates (offline, no cache yet).'
    : `Rates updated ${mins == null ? '—' : mins < 1 ? 'just now' : `${mins} min ago`}. Alerts always use USD.`;
  note.classList.toggle('warn', meta.fx.estimated);
}

function wireExtras() {
  $('#pickSound') && ($('#pickSound').onclick = async () => {
    try {
      const r = await desktop('pickSound', {});
      if (r.file) {
        cfg.alerts.customSound = r.file;
        changed();
      }
    } catch (err) {
      status(err.message, 'err');
    }
  });
  $('#testVoice') && ($('#testVoice').onclick = () =>
    desktop('speak', { text: 'Bitcoin down 5.2 percent', voice: cfg.alerts.voice }).catch((err) => status(err.message, 'err')));
  $('#openMonitors') && ($('#openMonitors').onclick = () => { document.querySelector('[data-mode="wallpaper"]')?.click(); $('#wpEditor').scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'end' }); });
  $('#wpMonitors') && ($('#wpMonitors').onclick = () => document.querySelector('[data-mode="wallpaper"]')?.click());
  $('#wpNow') && ($('#wpNow').onclick = () => {
    status('Creating wallpaper…');
    desktop('wallpaperNow', {}).then((r) => status(`Wallpaper set: ${r.file ?? 'done'}`, 'ok')).catch((err) => status(err.message, 'err'));
  });
  $('#wpRestore') && ($('#wpRestore').onclick = () =>
    desktop('wallpaperRestore', {}).then(() => status('Original wallpaper restored', 'ok')).catch((err) => status(err.message, 'err')));
  $('#checkUpdates') && ($('#checkUpdates').onclick = () => {
    $('#updateNote').textContent = 'Checking…';
    desktop('checkUpdates', {}).then((r) => ($('#updateNote').textContent = r.message ?? '')).catch((err) => ($('#updateNote').textContent = err.message));
  });
  desktop('updateStatus').then((r) => $('#updateNote') && ($('#updateNote').textContent = r.message ?? '')).catch(() => {});
}

// ── actions column ────────────────────────────────────────────────────────
function confirmInline(text) {
  if (!dirty) return Promise.resolve(true);
  const box = $('#confirm');
  $('#confirmText').textContent = text;
  box.hidden = false;
  $('#confirmNo').focus();
  return new Promise((resolve) => {
    $('#confirmYes').onclick = () => ((box.hidden = true), resolve(true));
    $('#confirmNo').onclick = () => ((box.hidden = true), resolve(false));
  });
}

async function reloadConfig(force = false) {
  if (!force && !(await confirmInline('You have unsaved changes. Reload from disk anyway?'))) return;
  clearTimeout(saveTimer);
  await saving;
  const res = await fetch('/api/config?reload=1&meta=1');
  const data = await res.json();
  meta = data;
  cfg = structuredClone(data.config);
  if (dirty) revertPreview();
  dirty = false;
  document.body.classList.remove('is-dirty');
  frame.contentWindow?.postMessage({ type: 'mark-config', config: cfg }, location.origin);
  frame.style.width = `${cfg.overlayWidth}px`;
  paintAll();
  status(`Loaded from ${data.source}`, data.source === 'mark.config.json' ? 'ok' : 'err');
}

$('#save').onclick = () => {
  dirty = true;
  save();
};
$('#reload').onclick = () => reloadConfig().catch(() => status("Couldn't load the config", 'err'));
$('#reset').onclick = async () => {
  if (!(await confirmInline('Reset discards your unsaved changes. Continue?'))) return;
  const keep = {
    symbolOrder: cfg.symbolOrder,
    alerts: { ...meta.defaults.alerts, rules: cfg.alerts.rules },
    portfolio: { ...meta.defaults.portfolio, holdings: cfg.portfolio.holdings },
  };
  cfg = { ...structuredClone(meta.defaults), ...keep };
  changed({ repaint: true });
  status('Reset to defaults (watchlist, rules and holdings kept)', 'ok');
};
$('#launch').onclick = async () => {
  try {
    if (window.mark?.showOverlay) await window.mark.showOverlay();
    else {
      const res = await fetch('/api/overlay/launch', { method: 'POST', headers: ACTION });
      if (!res.ok && res.status !== 409) throw new Error((await res.json()).error);
    }
    status('Overlay shown', 'ok');
  } catch (err) {
    status(err.message, 'err');
  }
};

// Preview backdrop
for (const b of document.querySelectorAll('[data-bg]')) {
  if (b.tagName !== 'BUTTON') continue;
  b.onclick = () => {
    $('#stage').dataset.bg = b.dataset.bg;
    document.querySelectorAll('button[data-bg]').forEach((x) => x.classList.toggle('on', x === b));
  };
}

// Preview: follow its height; replace with a notice when the server is unreachable.
addEventListener('message', (e) => {
  if (e.origin === location.origin && e.data?.type === 'mark-preview-height') {
    frame.style.height = `${Math.min(Math.max(e.data.height, 40), 600)}px`;
  }
});
frame.addEventListener('load', () => frame.contentWindow?.postMessage({ type: 'mark-config', config: cfg }, location.origin));
$('#retryPreview').onclick = () => {
  frame.src = '/?embed=1';
  probe();
};
async function probe() {
  try {
    const r = await fetch('/api/fx', { cache: 'no-store' });
    if (!r.ok) throw new Error();
    meta.fx = await r.json();
    paintFx();
    $('#offline').hidden = true;
    frame.hidden = false;
  } catch {
    $('#offline').hidden = false;
    frame.hidden = true;
  }
}
setInterval(probe, 5000);

// Window controls (custom title bar)
$('#winMin').onclick = () => window.mark?.minimize();
$('#winMax').onclick = () => window.mark?.toggleMaximize();
document.querySelector('.titlebar').addEventListener('dblclick', (e) => {
  if (!e.target.closest('button')) window.mark?.toggleMaximize();
});
$('#winClose').onclick = async () => {
  if (dirty && !(await confirmInline('You have unsaved changes. Close without saving?'))) return;
  if (dirty) await revertPreview();
  if (window.mark?.close) window.mark.close();
  else window.close();
};
// Closing from the OS (Alt+F4, taskbar): the main process asks us to save first.
// Unsaved changes are discarded: only the Save button writes the config.
window.mark?.onFlush?.(async () => {
  if (dirty) await revertPreview();
  window.mark.flushed();
});

// Keyboard
addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && document.activeElement.type !== 'checkbox' && document.activeElement.type !== 'range';
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    dirty = true;
    save();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') {
    e.preventDefault();
    reloadConfig();
  } else if (e.key === 'F11') {
    e.preventDefault();
    window.mark?.toggleFullscreen();
  } else if (e.key === 'Escape' && !$('#picker').hidden) {
    openPicker(false);
  } else if (e.key === '/' && !typing) {
    e.preventDefault();
    openPicker(true);
  }
});

// ── boot ──────────────────────────────────────────────────────────────────
(async function boot() {
  try {
    const res = await fetch('/api/config?meta=1');
    meta = await res.json();
    cfg = structuredClone(meta.config);
    frame.style.width = `${cfg.overlayWidth}px`;
    if (meta.desktop) {
      voices = await desktop('voices').then((r) => r.voices ?? []).catch(() => []);
      meta.monitorCount = await desktop('monitors').then((r) => r.monitors?.length || 1).catch(() => 1);
    }
    paintAll();
    status(meta.desktop ? `Mark ${meta.version ?? ''}` : 'Browser mode: desktop-only features are inactive');
  } catch {
    status("Couldn't reach the Mark server", 'err');
    $('#offline').hidden = false;
    frame.hidden = true;
  }
})();

// Notification click → jump to the Alerts group.
window.mark?.onFocusSection?.((section) => {
  const el = document.querySelector(`.group[data-group="${CSS.escape(section)}"]`);
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el?.querySelector('input, select, button')?.focus({ preventScroll: true });
});

// ── wallpaper editor (preview column, "Wallpaper" mode) ───────────────────
let monitors = [];
let currentMonitor = null;
const wpFrame = $('#wpFrame');

function screenCfg(id, create = false) {
  let sc = cfg.wallpaper.screens.find((s) => s.id === id);
  if (!sc && create) {
    sc = { id, name: '', symbols: [], cards: {}, theme: null, off: !isMain(id) };
    cfg.wallpaper.screens.push(sc);
  }
  return sc;
}

// Untouched monitors: only the main one shows the Mark wallpaper.
function isMain(id) {
  const m = monitors.find((x) => x.id === id);
  return !m || (m.x === 0 && m.y === 0);
}
const monitorOn = (id) => {
  const sc = screenCfg(id);
  return sc ? !sc.off : isMain(id);
};

function sendWallpaperConfig() {
  const off = !(cfg.features.wallpaper && cfg.wallpaper.enabled && monitorOn(currentMonitor));
  wpFrame.contentWindow?.postMessage({ type: 'mark-config', config: cfg, off }, location.origin);
}

function wpChanged() {
  if (currentMonitor) desktop('spanClear', { id: currentMonitor }).catch(() => {});
  changed();
  sendWallpaperConfig();
  paintWallpaperControls();
}

async function loadMonitors() {
  try {
    monitors = (await desktop('monitors')).monitors ?? [];
    $('#monitorNote').textContent = `${monitors.length} monitor${monitors.length === 1 ? '' : 's'} detected. Click one to edit it.`;
  } catch {
    // Browser mode: no detection, one virtual screen.
    monitors = [{ id: 'default', index: 1, x: 0, y: 0, width: 1920, height: 1080, portrait: false }];
    $('#monitorNote').textContent = 'Monitor detection needs the desktop app; showing one 1920×1080 screen.';
  }
  if (!monitors.some((m) => m.id === currentMonitor)) currentMonitor = monitors[0]?.id ?? null;
  paintMonitorMap();
  openMonitor(currentMonitor);
}

function paintMonitorMap() {
  const map = $('#monitorMap');
  map.innerHTML = '';
  if (!monitors.length) return;
  const minX = Math.min(...monitors.map((m) => m.x));
  const minY = Math.min(...monitors.map((m) => m.y));
  const maxX = Math.max(...monitors.map((m) => m.x + m.width));
  const maxY = Math.max(...monitors.map((m) => m.y + m.height));
  const W = map.clientWidth || 600;
  const scale = Math.min(W / (maxX - minX), 130 / (maxY - minY));
  map.style.height = `${Math.ceil((maxY - minY) * scale) + 4}px`;
  const offset = (W - (maxX - minX) * scale) / 2;
  for (const m of monitors) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'monitor' + (m.id === currentMonitor ? ' on' : '');
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(m.id === currentMonitor));
    b.style.left = `${offset + (m.x - minX) * scale}px`;
    b.style.top = `${(m.y - minY) * scale}px`;
    b.style.width = `${m.width * scale - 4}px`;
    b.style.height = `${m.height * scale - 4}px`;
    const sc = screenCfg(m.id);
    const count = sc?.symbols?.length || cfg.symbolOrder.length;
    b.innerHTML = `<b>${m.index}</b><small>${m.width}×${m.height}</small><small>${!(cfg.features.wallpaper && cfg.wallpaper.enabled && monitorOn(m.id)) ? 'Off' : `${count} asset${count === 1 ? '' : 's'}`}</small>`;
    b.classList.toggle('off', !(cfg.features.wallpaper && cfg.wallpaper.enabled && monitorOn(m.id)));
    b.title = `Monitor ${m.index} · ${m.width}×${m.height}${m.portrait ? ' (portrait)' : ''}`;
    b.onclick = () => {
      currentMonitor = m.id;
      paintMonitorMap();
      openMonitor(m.id);
    };
    map.appendChild(b);
  }
}

function fitStage() {
  const m = monitors.find((x) => x.id === currentMonitor);
  if (!m) return;
  const stage = $('#wpStage');
  const maxW = stage.parentElement.clientWidth;
  const maxH = Math.max(240, innerHeight * 0.55);
  const scale = Math.min(maxW / m.width, maxH / m.height);
  wpFrame.style.width = `${m.width}px`;
  wpFrame.style.height = `${m.height}px`;
  wpFrame.style.transform = `scale(${scale})`;
  stage.style.width = `${m.width * scale}px`;
  stage.style.height = `${m.height * scale}px`;
}

function openMonitor(id) {
  if (!id) return;
  const url = `/wallpaper?edit=1&screen=${encodeURIComponent(id)}&main=${isMain(id) ? 1 : 0}`;
  if (wpFrame.getAttribute('src') !== url) wpFrame.src = url;
  else sendWallpaperConfig();
  fitStage();
  paintWallpaperControls();
}

function paintWallpaperControls() {
  if (!currentMonitor) return;
  const sc = screenCfg(currentMonitor);
  const own = sc?.symbols?.length ? sc.symbols : null;
  const list = own ?? cfg.symbolOrder;
  const chips = $('#wpChips');
  chips.innerHTML = own ? '' : '<span class="muted-note">Following the watchlist</span>';
  for (const sym of own ?? []) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.innerHTML = `<img class="logo" src="${logo(sym)}" alt="" />${sym}<button type="button" class="icon-btn" aria-label="Remove ${sym} from this monitor"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`;
    chip.querySelector('button').onclick = () => {
      sc.symbols = sc.symbols.filter((s) => s !== sym);
      delete sc.cards[sym];
      wpChanged();
    };
    chips.appendChild(chip);
  }
  const add = $('#wpAdd');
  const full = list.length >= meta.maxWatch && own;
  add.disabled = Boolean(full);
  add.innerHTML =
    `<option value="">${full ? `Limit of ${meta.maxWatch} reached` : 'Add asset to this monitor…'}</option>` +
    meta.groups
      .map((g) => `<optgroup label="${esc(g)}">${meta.catalog.filter((c) => c.group === g && !(own ?? []).includes(c.symbol)).map((c) => `<option value="${c.symbol}">${c.symbol} · ${esc(c.name)}</option>`).join('')}</optgroup>`)
      .join('');
  $('#wpUseWatch').disabled = !own;
  // While the feature is off nothing is shown anywhere, so no box looks ticked.
  $('#wpOn').checked = wallpaperActive() && monitorOn(currentMonitor);
  $('#wpFeatureOff').hidden = cfg.features.wallpaper && cfg.wallpaper.enabled;
  $('#wpOffRow').hidden = $('#wpOn').checked;
  const mode = sc?.image ? 'image' : sc?.color ? 'color' : '';
  $('#wpOffMode').value = mode;
  $('#wpColor').hidden = mode !== 'color';
  $('#wpPick').hidden = mode !== 'image';
  $('#wpImageName').textContent = mode === 'image' ? sc.image.split(/[\\/]/).pop() : '';
  if (sc?.color) $('#wpColor').value = sc.color;
  paintPalette(list);
  for (const b of document.querySelectorAll('#wpTheme button')) {
    const on = (sc?.theme ?? '') === b.dataset.v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
  paintMonitorMap();
}

function paintPalette(shown) {
  const q = $('#wpFind').value.trim().toLowerCase();
  const box = $('#wpPalette');
  box.replaceChildren();
  for (const c of meta.catalog) {
    if (q && !`${c.symbol} ${c.name}`.toLowerCase().includes(q)) continue;
    const chip = document.createElement('span');
    chip.className = 'chip drag' + (shown.includes(c.symbol) ? ' used' : '');
    chip.draggable = true;
    chip.title = `Drag ${c.name} onto the monitor`;
    chip.innerHTML = `<img class="logo" src="${logo(c.symbol)}" alt="" draggable="false" />${c.symbol}`;
    chip.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/x-mark-symbol', c.symbol);
      e.dataTransfer.effectAllowed = 'copy';
    });
    box.appendChild(chip);
  }
}
$('#wpFind').oninput = () => {
  const sc = screenCfg(currentMonitor);
  paintPalette(sc?.symbols?.length ? sc.symbols : cfg.symbolOrder);
};
async function pickMonitorImage() {
  const r = await desktop('pickImage', {}).catch((err) => (status(err.message, 'err'), {}));
  if (r.file) {
    const sc = screenCfg(currentMonitor, true);
    sc.image = r.file;
    sc.color = '';
  }
  wpChanged();
}
$('#wpOffMode').onchange = (e) => {
  const sc = screenCfg(currentMonitor, true);
  sc.color = e.target.value === 'color' ? $('#wpColor').value : '';
  if (e.target.value !== 'image') sc.image = '';
  if (e.target.value === 'image') return pickMonitorImage();
  wpChanged();
};
$('#wpPick').onclick = pickMonitorImage;
$('#wpColor').oninput = (e) => {
  screenCfg(currentMonitor, true).color = e.target.value;
  wpChanged();
};
function enableWallpaper() {
  cfg.features.wallpaper = true;
  cfg.wallpaper.enabled = true;
  refreshState();
}
$('#wpTurnOn').onclick = () => {
  enableWallpaper();
  wpChanged();
};
const wallpaperActive = () => cfg.features.wallpaper && cfg.wallpaper.enabled;
$('#wpOn').onchange = (e) => {
  const on = e.target.checked;
  if (on && !wallpaperActive()) {
    // First switch-on: exactly the monitor you ticked, nothing else takes over.
    for (const m of monitors) screenCfg(m.id, true).off = m.id !== currentMonitor;
    enableWallpaper();
  }
  screenCfg(currentMonitor, true).off = !on;
  wpChanged();
};

$('#wpAdd').onchange = (e) => {
  const sym = e.target.value;
  if (!sym) return;
  const sc = screenCfg(currentMonitor, true);
  // First own pick starts from the watchlist, so adding one asset does not drop the rest.
  if (!sc.symbols.length) sc.symbols = [...cfg.symbolOrder];
  if (sc.symbols.length < meta.maxWatch && !sc.symbols.includes(sym)) sc.symbols.push(sym);
  wpChanged();
};
$('#wpUseWatch').onclick = () => {
  const sc = screenCfg(currentMonitor);
  if (!sc) return;
  sc.symbols = [];
  sc.cards = {};
  wpChanged();
};
for (const b of document.querySelectorAll('#wpTheme button')) {
  b.onclick = () => {
    screenCfg(currentMonitor, true).theme = b.dataset.v || null;
    wpChanged();
  };
}
$('#wpAuto').onclick = () => {
  const sc = screenCfg(currentMonitor);
  if (sc) sc.cards = {};
  wpChanged();
};

// Card dragged inside the editor frame.
addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.data?.type !== 'mark-wallpaper-cards') return;
  const sc = screenCfg(e.data.screen, true);
  if (!sc.symbols.length) sc.symbols = [...cfg.symbolOrder];
  sc.cards = e.data.cards;
  if (Array.isArray(e.data.symbols) && e.data.symbols.join() !== sc.symbols.join()) {
    sc.symbols = e.data.symbols.slice(0, meta.maxWatch);
    wpChanged(); // a new asset was dropped: redraw with it
  } else changed();
});

// Preview mode switch: Overlay ↔ Wallpaper.
for (const b of document.querySelectorAll('[data-mode]')) {
  b.onclick = () => {
    const wall = b.dataset.mode === 'wallpaper';
    const spanMode = b.dataset.mode === 'span';
    const other = wall || spanMode;
    document.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
    $('#overlayPreview').querySelector('.stage').hidden = other;
    $('#overlayPreview').querySelector('.caption').hidden = other;
    $('.bg-seg').hidden = other;
    $('.bg-lbl').hidden = other;
    $('#wpEditor').hidden = !wall;
    $('#spanEditor').hidden = !spanMode;
    if (wall) loadMonitors();
    if (spanMode) loadMonitors().then(paintSpan);
  };
}
addEventListener('resize', () => {
  if (!$('#spanEditor').hidden) paintSpan();
  if (!$('#wpEditor').hidden) {
    paintMonitorMap();
    fitStage();
  }
});
wpFrame.addEventListener('load', sendWallpaperConfig);
// /edit#wallpaper opens the wallpaper editor directly.
if (location.hash === '#wallpaper') {
  const openWp = () => (meta?.catalog ? document.querySelector('[data-mode="wallpaper"]')?.click() : setTimeout(openWp, 200));
  openWp();
}

// ── span: one picture across every monitor ────────────────────────────────
// The picture covers the bounding box of all monitors; cx, cy = picture point at its centre.
const span = { file: null, width: 0, height: 0, thumb: '', zoom: 1, cx: 0.5, cy: 0.5 };

function spanGeometry(W) {
  const minX = Math.min(...monitors.map((m) => m.x));
  const minY = Math.min(...monitors.map((m) => m.y));
  const BW = Math.max(...monitors.map((m) => m.x + m.width)) - minX;
  const BH = Math.max(...monitors.map((m) => m.y + m.height)) - minY;
  const view = Math.min(W / BW, Math.max(160, innerHeight * 0.45) / BH); // screen px per monitor px
  const s = Math.max(BW / span.width, BH / span.height) * span.zoom; // monitor px per picture px
  const hx = BW / (2 * span.width * s), hy = BH / (2 * span.height * s);
  span.cx = Math.min(1 - hx, Math.max(hx, span.cx));
  span.cy = Math.min(1 - hy, Math.max(hy, span.cy));
  return { minX, minY, BW, BH, view, s, left: BW / 2 - span.cx * span.width * s, top: BH / 2 - span.cy * span.height * s };
}

function paintSpan() {
  const stage = $('#spanStage');
  $('#spanApply').disabled = !span.file || !monitors.length;
  if (!span.file || !monitors.length) return;
  const g = spanGeometry(stage.clientWidth || 600);
  stage.style.height = `${Math.ceil(g.BH * g.view)}px`;
  const imgW = span.width * g.s * g.view, imgH = span.height * g.s * g.view;
  const ox = (stage.clientWidth - g.BW * g.view) / 2;
  let html = `<img class="span-img" src="${span.thumb}" style="left:${ox + g.left * g.view}px;top:${g.top * g.view}px;width:${imgW}px;height:${imgH}px" alt="">`;
  for (const m of monitors) {
    const x = (m.x - g.minX) * g.view, y = (m.y - g.minY) * g.view;
    html += `<div class="span-mon" style="left:${ox + x}px;top:${y}px;width:${m.width * g.view - 2}px;height:${m.height * g.view - 2}px">`
      + `<img src="${span.thumb}" style="left:${g.left * g.view - x}px;top:${g.top * g.view - y}px;width:${imgW}px;height:${imgH}px" alt=""><b>${m.index}</b></div>`;
  }
  stage.innerHTML = html;
  $('#spanNote').textContent = `${span.width}×${span.height} picture across ${monitors.length} monitor${monitors.length === 1 ? '' : 's'}. Dimmed parts fall outside your screens.`;
}

$('#spanPick').onclick = async () => {
  const r = await desktop('pickSpanImage', {}).catch((err) => (status(err.message, 'err'), {}));
  if (!r.file) return;
  Object.assign(span, { file: r.file, width: r.width, height: r.height, thumb: r.thumb, zoom: 1, cx: 0.5, cy: 0.5 });
  $('#spanZoom').value = 1;
  $('#spanName').textContent = r.file.split(/[\\/]/).pop();
  paintSpan();
};
$('#spanZoom').oninput = (e) => {
  span.zoom = Number(e.target.value);
  paintSpan();
};
$('#spanCenter').onclick = () => {
  Object.assign(span, { zoom: 1, cx: 0.5, cy: 0.5 });
  $('#spanZoom').value = 1;
  paintSpan();
};
{
  const stage = $('#spanStage');
  let last = null;
  stage.onpointerdown = (e) => {
    if (!span.file) return;
    last = { x: e.clientX, y: e.clientY };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('drag');
  };
  stage.onpointermove = (e) => {
    if (!last) return;
    const g = spanGeometry(stage.clientWidth || 600);
    const k = g.s * g.view; // screen px per picture px
    span.cx -= (e.clientX - last.x) / k / span.width;
    span.cy -= (e.clientY - last.y) / k / span.height;
    last = { x: e.clientX, y: e.clientY };
    paintSpan();
  };
  stage.onpointerup = stage.onpointercancel = () => {
    last = null;
    stage.classList.remove('drag');
  };
}
$('#spanApply').onclick = async () => {
  $('#spanApply').disabled = true;
  status('Setting the picture on every monitor…');
  try {
    const r = await desktop('spanImage', { file: span.file, zoom: span.zoom, cx: span.cx, cy: span.cy });
    // Mark's own wallpaper would paint over it on its next refresh: switch Mark off on
    // these monitors and keep the cut pieces as their picture.
    if (cfg.features.wallpaper && cfg.wallpaper.enabled) {
      for (const t of r.files) screenCfg(t.id, true).off = true;
      changed();
      await save();
    }
    status('Picture set across all monitors', 'ok');
  } catch (err) {
    status(err.message, 'err');
  } finally {
    $('#spanApply').disabled = false;
  }
};
