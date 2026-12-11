import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CATALOG, DEFAULT_WATCH, MAX_WATCH, bySymbol } from './catalog.js';
import { CURRENCIES } from './fx.js';
import { APP_DIR, CACHE_DIR, DATA_DIR } from './paths.js';

export const CONFIG_FILE = path.join(DATA_DIR, 'mark.config.json');
const FILE = CONFIG_FILE;
const EXAMPLE = path.join(APP_DIR, 'mark.config.example.json');
const BACKUP = path.join(CACHE_DIR, 'mark.config.json');

// Geist Mono and Figtree ship with the app (public/fonts); the rest are system fonts.
export const FONTS = ['Geist Mono', 'Figtree', 'Cascadia Mono', 'Consolas', 'Segoe UI', 'Inter', 'JetBrains Mono'];
export const ALIGNS = ['left', 'center', 'right'];
export const LAYOUTS = ['inline', 'grid', 'list', 'ticker'];
export const SOUNDS = ['siren', 'beep', 'horn', 'custom'];
export const FEATURE_KEYS = ['overlay', 'alerts', 'voice', 'wallpaper', 'ambilight', 'autoHide', 'updates', 'clickThrough', 'trayIcon', 'hotkeys'];
export const MAX_RULES = 20;
export const MAX_HOLDINGS = 40;
export const CHANGE_WINDOWS = ['1h', '24h', '7d'];

export const DEFAULTS = Object.freeze({
  fontSize: 12,
  fontFamily: 'Geist Mono',
  weight: 600,
  letterSpacing: 0.2,
  rowGap: 8,
  itemGap: 18,
  showSymbol: true,
  showPercent: true,
  showUsd: true,
  showIdr: false,
  decimals: 0,
  currency: 'USD',
  upColor: '#6ee7a8',
  downColor: '#ff8b95',
  staleColor: '#ffc44d',
  textColor: '#ffffff',
  shadow: true,
  opacity: 1,
  align: 'left',
  layout: 'inline',
  columns: 3,
  tickerSpeed: 40,
  overlayWidth: 520,
  overlayMonitor: 'auto', // 'auto' = where you drag it; '1'..'8' = monitor n, left to right
  changeWindow: '24h', // the percentage next to each price: change over 1h, 24h or 7d
  flash: false, // tint a price for a moment when it ticks up or down
  symbolOrder: [...DEFAULT_WATCH],
  logos: { on: true, size: 14, source: 'cdn' },
  // holdings: [{ symbol, amount, cost }]; cost = average buy price in USD (0 = not tracked).
  // show = a "total" item after the prices; hideValue = percentages only, no amounts.
  portfolio: { show: false, pnl: false, hideValue: false, holdings: [] },
  alerts: {
    enabled: true,
    volume: 0.8,
    autoStopSec: 30,
    customSound: '',
    quietHours: { enabled: false, from: '23:00', to: '07:00' },
    voice: { enabled: false, rate: 0, volume: 80, voice: '' },
    rules: [],
  },
  autoHide: { enabled: true, mode: 'fullscreen', delayMs: 400, allowList: [] },
  updates: { enabled: true, channel: 'stable' },
  // screens: per-monitor content. id = Windows monitor device path; symbols = what that
  // monitor shows (empty = the watchlist); cards = dragged positions as fractions of the screen.
  wallpaper: { enabled: false, intervalMin: 60, theme: 'dark', layout: 'stack', spark: true, screens: [] },
  ambilight: { enabled: false, intensity: 0.5, thickness: 64, smoothing: 0.08 },
  features: {
    overlay: true,
    alerts: true,
    voice: false,
    wallpaper: false,
    ambilight: false,
    autoHide: true,
    updates: true,
    clickThrough: false,
    trayIcon: false,
    hotkeys: true,
  },
});

export const LIMITS = {
  fontSize: [8, 40],
  rowGap: [0, 40],
  itemGap: [0, 40],
  opacity: [0.3, 1],
  decimals: [0, 6],
  weight: [300, 800],
  letterSpacing: [-1, 3],
  'logos.size': [10, 28],
  columns: [1, 8],
  tickerSpeed: [10, 120],
  overlayWidth: [320, 900],
  'alerts.volume': [0, 1],
  'alerts.autoStopSec': [0, 300],
  'voice.rate': [-10, 10],
  'voice.volume': [0, 100],
  windowMin: [1, 60],
  threshold: [0.5, 50],
  cooldownMin: [1, 240],
  'autoHide.delayMs': [0, 2000],
  'wallpaper.intervalMin': [5, 1440],
  'ambilight.intensity': [0, 1],
  'ambilight.thickness': [8, 256],
  'ambilight.smoothing': [0.01, 0.5],
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const clone = (v) => JSON.parse(JSON.stringify(v));

export const defaults = () => clone(DEFAULTS);

// Deep-merge input over defaults so a partial config still loads.
function merge(base, input) {
  if (!isObj(input)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(input)) out[k] = isObj(base[k]) && isObj(v) ? merge(base[k], v) : v;
  return out;
}

/**
 * Strict validation. Missing fields fall back to defaults, but values that ARE
 * present and out of range are rejected, never silently clamped.
 * Returns { value } or { errors: string[] }.
 */
export function validate(input) {
  if (!isObj(input)) return { errors: ['config must be a JSON object'] };
  const src = merge(defaults(), input);
  const errors = [];

  const range = (key, value, [lo, hi], int = false) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < lo || value > hi || (int && !Number.isInteger(value))) {
      errors.push(key + ' must be ' + (int ? 'an integer' : 'a number') + ' between ' + lo + ' and ' + hi);
      return undefined;
    }
    return value;
  };
  const bool = (key, value) => {
    if (typeof value === 'boolean') return value;
    errors.push(key + ' must be true or false');
    return undefined;
  };
  const oneOf = (key, value, list) => {
    if (list.includes(value)) return value;
    errors.push(key + ' must be one of: ' + list.join(', '));
    return undefined;
  };

  const out = {};
  for (const key of ['fontSize', 'rowGap', 'itemGap', 'opacity', 'letterSpacing']) out[key] = range(key, src[key], LIMITS[key]);
  for (const key of ['decimals', 'weight', 'columns', 'tickerSpeed', 'overlayWidth']) out[key] = range(key, src[key], LIMITS[key], true);
  out.overlayMonitor = /^(auto|[1-8])$/.test(String(src.overlayMonitor ?? 'auto')) ? String(src.overlayMonitor ?? 'auto') : (errors.push('overlayMonitor must be "auto" or 1-8'), undefined);
  if (out.weight !== undefined && out.weight % 100 !== 0) errors.push('weight must be a multiple of 100');

  out.fontFamily = oneOf('fontFamily', src.fontFamily, FONTS);
  out.currency = oneOf('currency', src.currency, CURRENCIES);
  out.align = oneOf('align', src.align, ALIGNS);
  out.layout = oneOf('layout', src.layout, LAYOUTS);
  out.changeWindow = oneOf('changeWindow', src.changeWindow, CHANGE_WINDOWS);
  for (const key of ['showSymbol', 'showPercent', 'showUsd', 'showIdr', 'shadow', 'flash']) out[key] = bool(key, src[key]);

  for (const key of ['upColor', 'downColor', 'staleColor', 'textColor']) {
    if (typeof src[key] === 'string' && HEX.test(src[key])) out[key] = src[key].toLowerCase();
    else errors.push(key + ' must be a hex color like #rrggbb');
  }

  // symbolOrder IS the watchlist: 1 to MAX_WATCH known symbols, in display order.
  if (Array.isArray(src.symbolOrder) && src.symbolOrder.every((s) => typeof s === 'string')) {
    const order = [...new Set(src.symbolOrder.map((s) => s.toUpperCase()))];
    const unknown = order.filter((s) => !bySymbol.has(s));
    if (unknown.length) errors.push('symbolOrder has unknown symbols: ' + unknown.join(', '));
    else if (order.length < 1 || order.length > MAX_WATCH) errors.push('symbolOrder must hold 1 to ' + MAX_WATCH + ' symbols');
    else out.symbolOrder = order;
  } else {
    errors.push('symbolOrder must be an array of symbols');
  }

  out.logos = {
    on: bool('logos.on', src.logos.on),
    size: range('logos.size', src.logos.size, LIMITS['logos.size']),
    source: oneOf('logos.source', src.logos.source, ['cdn', 'local']),
  };

  // ── portfolio ──
  const pf = src.portfolio;
  out.portfolio = {
    show: bool('portfolio.show', pf.show),
    pnl: bool('portfolio.pnl', pf.pnl),
    hideValue: bool('portfolio.hideValue', pf.hideValue),
    holdings: [],
  };
  if (!Array.isArray(pf.holdings)) errors.push('portfolio.holdings must be an array');
  else if (pf.holdings.length > MAX_HOLDINGS) errors.push('portfolio.holdings can hold at most ' + MAX_HOLDINGS + ' assets');
  else {
    const held = new Set();
    pf.holdings.forEach((h, i) => {
      const p = 'portfolio.holdings[' + i + '].';
      if (!isObj(h)) return errors.push(p.slice(0, -1) + ' must be an object');
      const symbol = typeof h.symbol === 'string' ? h.symbol.toUpperCase() : '';
      if (!bySymbol.has(symbol)) return errors.push(p + 'symbol must be in the catalog');
      if (held.has(symbol)) return errors.push(p + 'symbol ' + symbol + ' is listed twice');
      const cost = h.cost ?? 0;
      if (typeof h.amount !== 'number' || !Number.isFinite(h.amount) || h.amount <= 0 || h.amount > 1e15) return errors.push(p + 'amount must be a number above 0');
      if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0 || cost > 1e12) return errors.push(p + 'cost must be a USD price (0 = not tracked)');
      held.add(symbol);
      out.portfolio.holdings.push({ symbol, amount: h.amount, cost });
    });
  }

  // ── alerts ──
  const a = src.alerts;
  const alerts = {
    enabled: bool('alerts.enabled', a.enabled),
    volume: range('alerts.volume', a.volume, LIMITS['alerts.volume']),
    autoStopSec: range('alerts.autoStopSec', a.autoStopSec ?? 30, LIMITS['alerts.autoStopSec'], true),
    customSound: typeof a.customSound === 'string' && /^[\w.-]{0,80}$/.test(a.customSound) ? a.customSound : (errors.push('alerts.customSound must be a plain file name'), undefined),
    quietHours: {
      enabled: bool('alerts.quietHours.enabled', a.quietHours?.enabled),
      from: HHMM.test(a.quietHours?.from) ? a.quietHours.from : (errors.push('alerts.quietHours.from must be HH:MM'), undefined),
      to: HHMM.test(a.quietHours?.to) ? a.quietHours.to : (errors.push('alerts.quietHours.to must be HH:MM'), undefined),
    },
    voice: {
      enabled: bool('alerts.voice.enabled', a.voice?.enabled),
      rate: range('alerts.voice.rate', a.voice?.rate, LIMITS['voice.rate'], true),
      volume: range('alerts.voice.volume', a.voice?.volume, LIMITS['voice.volume'], true),
      voice: typeof a.voice?.voice === 'string' && a.voice.voice.length <= 120 && !/[\r\n]/.test(a.voice.voice) ? a.voice.voice : (errors.push('alerts.voice.voice must be a voice name'), undefined),
    },
    rules: [],
  };
  if (!Array.isArray(a.rules)) errors.push('alerts.rules must be an array');
  else if (a.rules.length > MAX_RULES) errors.push('alerts.rules can hold at most ' + MAX_RULES + ' rules');
  else {
    const ids = new Set();
    a.rules.forEach((r, i) => {
      const p = 'alerts.rules[' + i + '].';
      if (!isObj(r)) return errors.push(p.slice(0, -1) + ' must be an object');
      const rule = {
        id: typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) && !ids.has(r.id) ? r.id : (errors.push(p + 'id must be a unique short id'), undefined),
        symbol: typeof r.symbol === 'string' && bySymbol.has(r.symbol.toUpperCase()) ? r.symbol.toUpperCase() : (errors.push(p + 'symbol must be in the catalog'), undefined),
        type: oneOf(p + 'type', r.type, ['pct', 'price']),
        windowMin: range(p + 'windowMin', r.windowMin ?? 5, LIMITS.windowMin, true),
        threshold: 0,
        op: oneOf(p + 'op', r.op ?? 'below', ['above', 'below']),
        value: 0,
        sound: oneOf(p + 'sound', r.sound ?? 'beep', SOUNDS),
        cooldownMin: range(p + 'cooldownMin', r.cooldownMin ?? 30, LIMITS.cooldownMin, true),
        notify: bool(p + 'notify', r.notify ?? true),
        loop: bool(p + 'loop', r.loop ?? false),
        enabled: bool(p + 'enabled', r.enabled ?? true),
      };
      ids.add(rule.id);
      if (rule.type === 'pct') {
        const t = r.threshold;
        const [lo, hi] = LIMITS.threshold;
        if (typeof t !== 'number' || !Number.isFinite(t) || Math.abs(t) < lo || Math.abs(t) > hi) {
          errors.push(p + 'threshold must be between ' + lo + ' and ' + hi + ' (negative = drop, positive = rise)');
        } else rule.threshold = t;
      } else if (rule.type === 'price') {
        if (typeof r.value !== 'number' || !Number.isFinite(r.value) || r.value <= 0) errors.push(p + 'value must be a positive USD price');
        else rule.value = r.value;
      }
      alerts.rules.push(rule);
    });
  }
  out.alerts = alerts;

  const h = src.autoHide;
  const allow = Array.isArray(h.allowList) && h.allowList.length <= 50 && h.allowList.every((x) => typeof x === 'string' && /^[\w .()-]{1,80}\.exe$/i.test(x.trim()));
  out.autoHide = {
    enabled: bool('autoHide.enabled', h.enabled),
    mode: oneOf('autoHide.mode', h.mode, ['fullscreen', 'maximized']),
    delayMs: range('autoHide.delayMs', h.delayMs, LIMITS['autoHide.delayMs'], true),
    allowList: allow ? [...new Set(h.allowList.map((x) => x.trim().toLowerCase()))] : (errors.push('autoHide.allowList must be a list of .exe names'), undefined),
  };

  out.updates = { enabled: bool('updates.enabled', src.updates.enabled), channel: oneOf('updates.channel', src.updates.channel, ['stable']) };

  const w = src.wallpaper;
  out.wallpaper = {
    enabled: bool('wallpaper.enabled', w.enabled),
    intervalMin: range('wallpaper.intervalMin', w.intervalMin, LIMITS['wallpaper.intervalMin'], true),
    theme: oneOf('wallpaper.theme', w.theme, ['dark', 'light']),
    layout: oneOf('wallpaper.layout', w.layout, ['row', 'stack']),
    spark: bool('wallpaper.spark', w.spark),
    screens: [],
  };

  if (!Array.isArray(w.screens) || w.screens.length > 8) errors.push('wallpaper.screens must be a list of at most 8 monitors');
  else {
    w.screens.forEach((sc, i) => {
      const p = 'wallpaper.screens[' + i + '].';
      if (!isObj(sc)) return errors.push(p.slice(0, -1) + ' must be an object');
      if (typeof sc.id !== 'string' || !sc.id || sc.id.length > 300) return errors.push(p + 'id must be a monitor id');
      const symbols = Array.isArray(sc.symbols) ? [...new Set(sc.symbols.map((x) => String(x).toUpperCase()))] : null;
      if (!symbols || symbols.length > MAX_WATCH || symbols.some((x) => !bySymbol.has(x))) return errors.push(p + 'symbols must be up to ' + MAX_WATCH + ' catalog symbols');
      const cards = {};
      for (const [sym, pos] of Object.entries(isObj(sc.cards) ? sc.cards : {})) {
        const ok = bySymbol.has(sym) && isObj(pos) && [pos.x, pos.y].every((v) => typeof v === 'number' && v >= 0 && v <= 1);
        if (!ok) return errors.push(p + 'cards.' + sym + ' must be { x, y } between 0 and 1');
        cards[sym] = { x: Math.round(pos.x * 10000) / 10000, y: Math.round(pos.y * 10000) / 10000 };
      }
      const theme = sc.theme === undefined ? null : sc.theme;
      if (theme !== null && theme !== 'dark' && theme !== 'light') return errors.push(p + 'theme must be "dark", "light" or null');
      const color = typeof sc.color === 'string' && /^(#[0-9a-fA-F]{6})?$/.test(sc.color) ? sc.color : '';
      const image = typeof sc.image === 'string' && sc.image.length <= 400 && /\.(png|jpe?g|bmp|webp)$/i.test(sc.image) ? sc.image : '';
      out.wallpaper.screens.push({ id: sc.id, name: typeof sc.name === 'string' ? sc.name.slice(0, 40) : '', symbols, cards, theme, off: sc.off === true, color, image });
    });
  }

  const g = src.ambilight;
  out.ambilight = {
    enabled: bool('ambilight.enabled', g.enabled),
    intensity: range('ambilight.intensity', g.intensity, LIMITS['ambilight.intensity']),
    thickness: range('ambilight.thickness', g.thickness, LIMITS['ambilight.thickness'], true),
    smoothing: range('ambilight.smoothing', g.smoothing, LIMITS['ambilight.smoothing']),
  };

  out.features = {};
  for (const k of FEATURE_KEYS) out.features[k] = bool('features.' + k, src.features[k]);

  return errors.length ? { errors } : { value: out };
}

async function exists(file) {
  try {
    await readFile(file);
    return true;
  } catch {
    return false;
  }
}

let queue = Promise.resolve();
async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n');
  await rename(tmp, file);
}

/** Baca mark.config.json; buat dari contoh kalau belum ada; korup → .cache/mark.config.json → default. */
export async function loadConfig() {
  // Earlier names of this file: pivot.config.json, config.json. Move once, drop the rest.
  for (const oldName of ['pivot.config.json', 'config.json']) {
    const legacy = path.join(path.dirname(FILE), oldName);
    if (!(await exists(legacy))) continue;
    try {
      if (await exists(FILE)) await unlink(legacy);
      else {
        await rename(legacy, FILE);
        console.log(`migrated ${oldName} to mark.config.json`);
      }
    } catch (err) {
      console.warn(`could not migrate ${oldName}`, err);
    }
  }
  if (!(await exists(FILE))) {
    let seed = defaults();
    try {
      const fromExample = validate(JSON.parse(await readFile(EXAMPLE, 'utf8')));
      if (fromExample.value) seed = fromExample.value;
    } catch {}
    await writeJson(FILE, seed);
    console.log('created mark.config.json from mark.config.example.json');
  }

  try {
    const result = validate(JSON.parse(await readFile(FILE, 'utf8')));
    if (result.value) {
      await writeJson(BACKUP, result.value);
      return { config: result.value, source: 'mark.config.json' };
    }
    console.warn(`mark.config.json is invalid (${result.errors.join('; ')}), using last good backup`);
  } catch (err) {
    console.warn(`mark.config.json is corrupt (${err.message}), using last good backup`);
  }

  try {
    const result = validate(JSON.parse(await readFile(BACKUP, 'utf8')));
    if (result.value) return { config: result.value, source: '.cache/mark.config.json' };
  } catch {}
  return { config: defaults(), source: 'default' };
}

/** Tulis atomik (tmp + rename), berurutan, ke mark.config.json dan cadangan terakhir-valid. */
export function saveConfig(value) {
  queue = queue.then(async () => {
    await writeJson(FILE, value);
    await writeJson(BACKUP, value);
  });
  return queue;
}

/** Tunggu semua tulisan config selesai (dipakai saat aplikasi keluar). */
export const flushConfig = () => queue;

export const catalogForEditor = () => CATALOG.map(({ symbol, name, group }) => ({ symbol, name, group }));
