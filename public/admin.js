// admin.js: the Settings window (/edit). Three columns: watchlist, controls, preview.
// Every change previews instantly; it is saved after 400 ms idle (or Ctrl+S).
const $ = (sel, root = document) => root.querySelector(sel);
const ACTION = { 'content-type': 'application/json', 'x-mark-action': '1' };
const SAVE_IDLE_MS = 400;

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

function status(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = 'status ' + kind;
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
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, SAVE_IDLE_MS);
}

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
      { t: 'switch', path: 'showUsd', label: 'Price' },
      { t: 'switch', path: 'showIdr', label: 'Second line in IDR' },
      { t: 'switch', path: 'shadow', label: 'Text shadow' },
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
      { t: 'seg', path: 'align', label: 'Position', options: [['left', 'Left'], ['center', 'Center'], ['right', 'Right']] },
    ],
  },
  {
    id: 'alerts',
    title: 'Alerts',
    feature: 'alerts',
    items: [
      { t: 'slider', path: 'alerts.volume', label: 'Volume', step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      { t: 'switch', path: 'alerts.quietHours.enabled', label: 'Quiet hours' },
      { t: 'time2', label: 'Quiet from / to' },
      { t: 'html', html: '<div class="row"><button type="button" class="btn" id="pickSound">Choose custom sound…</button><span id="customSound" class="muted-note"></span></div>' },
    ],
    build: buildRules,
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
      { t: 'html', html: '<div class="row"><button type="button" class="btn" id="wpNow">Create now</button><button type="button" class="btn" id="wpRestore">Restore original wallpaper</button></div>' },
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

// ── paint / state ─────────────────────────────────────────────────────────
function paintAll() {
  const root = $('#controls');
  const scroll = root.parentElement.scrollTop;
  root.innerHTML = '';
  for (const g of GROUPS()) {
    const sec = document.createElement('section');
    sec.className = 'group';
    sec.dataset.group = g.id;
    if (g.feature) sec.dataset.feature = g.feature;
    sec.innerHTML = `<h2>${g.title}</h2>`;
    const body = document.createElement('div');
    body.className = 'group-body';
    for (const item of g.items ?? []) body.appendChild(control(item));
    g.build?.(body);
    sec.appendChild(body);
    root.appendChild(sec);
  }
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
    for (const el of sec.querySelectorAll('input, select, textarea, button')) el.disabled = off;
  }
  $('#customSound') && ($('#customSound').textContent = cfg.alerts.customSound ? `Custom: ${cfg.alerts.customSound}` : 'No custom sound');
  paintFx();
}

function paintFx() {
  const note = $('#fxNote');
  if (!note || !meta.fx) return;
  const mins = meta.fx.at ? Math.round((Date.now() - meta.fx.at) / 60_000) : null;
  note.textContent = meta.fx.estimated
    ? '⚠ Using estimated rates (offline, no cache yet).'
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
  const keep = { symbolOrder: cfg.symbolOrder, alerts: { ...meta.defaults.alerts, rules: cfg.alerts.rules } };
  cfg = { ...structuredClone(meta.defaults), ...keep };
  changed({ repaint: true });
  status('Reset to defaults (watchlist and rules kept)', 'ok');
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
  await save();
  if (window.mark?.close) window.mark.close();
  else window.close();
};
// Closing from the OS (Alt+F4, taskbar): the main process asks us to save first.
window.mark?.onFlush?.(async () => {
  await save();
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
