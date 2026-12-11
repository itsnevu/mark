// alerts.js: price alert rules, evaluated in the server tick (the Electron main
// process when running as the desktop app), so they keep working while the
// overlay is hidden.
//
// IMPORTANT: every threshold here is evaluated in USD. Prices arrive from the
// provider in USD and the display currency (config.currency) is applied only in
// the browser, so switching the overlay to IDR or EUR never changes when an
// alert fires. A "price" rule's value is a USD price.
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { bySymbol } from './catalog.js';
import { DATA_DIR } from './paths.js';

const STATE_FILE = path.join(DATA_DIR, 'alert-state.json');
const LOG_FILE = path.join(DATA_DIR, 'alerts.log');
const LOG_MAX_LINES = 500;
const WARMUP_MS = 60_000;
export const ALARM_MAX_MS = 5 * 60_000;
export const SNOOZE_MS = 60 * 60_000;

const bootAt = Date.now();
let ruleState = {}; // id → { armed, lastFired, side }
let snoozedUntil = 0;
let active = null; // the ringing alarm, or null
let stopTimer = null;
let listener = () => {};
let saveQueue = Promise.resolve();
let logLines = null;

export async function loadAlertState() {
  try {
    const raw = JSON.parse(await readFile(STATE_FILE, 'utf8'));
    ruleState = raw && typeof raw.rules === 'object' ? raw.rules : {};
    snoozedUntil = Number(raw?.snoozedUntil) || 0;
  } catch {
    ruleState = {};
  }
}

function saveState() {
  const body = JSON.stringify({ rules: ruleState, snoozedUntil });
  saveQueue = saveQueue
    .then(async () => {
      await mkdir(DATA_DIR, { recursive: true });
      await writeFile(`${STATE_FILE}.tmp`, body);
      await rename(`${STATE_FILE}.tmp`, STATE_FILE);
    })
    .catch(() => {});
}

async function log(line) {
  const entry = `${new Date().toISOString()} ${line}\n`;
  try {
    await mkdir(DATA_DIR, { recursive: true });
    if (logLines == null) {
      try {
        logLines = (await readFile(LOG_FILE, 'utf8')).split('\n').filter(Boolean).length;
      } catch {
        logLines = 0;
      }
    }
    await appendFile(LOG_FILE, entry);
    logLines += 1;
    if (logLines > LOG_MAX_LINES) {
      const kept = (await readFile(LOG_FILE, 'utf8')).split('\n').filter(Boolean).slice(-LOG_MAX_LINES);
      await writeFile(`${LOG_FILE}.tmp`, kept.join('\n') + '\n');
      await rename(`${LOG_FILE}.tmp`, LOG_FILE);
      logLines = kept.length;
    }
  } catch {}
}

const FIRE_LINE = /^(\S+) FIRE (\S+) (\S+) "(.*)" price=(\S+) mode=(\w+)$/;

/**
 * Alerts that fired, newest first: [{ at, symbol, ruleId, title, price, mode }].
 * mode: 'ring', or 'quiet' / 'snoozed' when it was logged without a sound.
 */
export async function alertHistory(limit = 20) {
  let text;
  try {
    text = await readFile(LOG_FILE, 'utf8');
  } catch {
    return [];
  }
  const lines = text.split('\n');
  const out = [];
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
    const m = FIRE_LINE.exec(lines[i].trim());
    const at = m ? Date.parse(m[1]) : NaN;
    if (!Number.isFinite(at)) continue;
    const price = Number(m[5]);
    out.push({ at, symbol: m[2], ruleId: m[3], title: m[4], price: Number.isFinite(price) ? price : null, mode: m[6] });
  }
  return out;
}

/** Subscribe to alarm changes: fn(alarm | null). One listener (the server). */
export function onAlarmChange(fn) {
  listener = fn;
}

export const activeAlarm = () => active;
export const snoozeUntil = () => snoozedUntil;

function minutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function inQuietHours(cfg, date = new Date()) {
  const q = cfg.alerts.quietHours;
  if (!q.enabled) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  const from = minutes(q.from);
  const to = minutes(q.to);
  return from <= to ? now >= from && now < to : now >= from || now < to;
}

function fmtUsd(n) {
  return '$' + n.toLocaleString('en-US', n < 1 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 2 });
}

/** Human-readable condition, e.g. "down 5% in 5 min" or "above $70,000". */
export function describeRule(rule) {
  if (rule.type === 'price') return `${rule.op} ${fmtUsd(rule.value)}`;
  return `${rule.threshold < 0 ? 'down' : 'up'} ${Math.abs(rule.threshold)}% in ${rule.windowMin} min`;
}

function raise(alarm) {
  clearTimeout(stopTimer);
  active = alarm;
  // An alarm never rings forever: stop on its own after 5 minutes.
  stopTimer = setTimeout(() => acknowledge('timeout'), ALARM_MAX_MS);
  stopTimer.unref?.();
  listener(active);
}

export function acknowledge(reason = 'ack') {
  if (!active) return false;
  clearTimeout(stopTimer);
  log(`ACK ${active.symbol} ${active.ruleId} (${reason})`);
  active = null;
  listener(null);
  return true;
}

export function snooze() {
  snoozedUntil = Date.now() + SNOOZE_MS;
  saveState();
  log(`SNOOZE all rules until ${new Date(snoozedUntil).toISOString()}`);
  acknowledge('snooze');
  listener(active);
}

/** Fire a fake alarm for the "Test" button in Settings (no state, no cooldown). */
export function testAlarm(rule) {
  const meta = bySymbol.get(rule.symbol) ?? { name: rule.symbol };
  raise({
    test: true,
    ruleId: rule.id ?? 'test',
    symbol: rule.symbol,
    name: meta.name,
    title: `${rule.symbol} test alert`,
    body: describeRule(rule),
    changePct: rule.type === 'pct' ? rule.threshold : null,
    direction: rule.type === 'pct' ? (rule.threshold < 0 ? 'down' : 'up') : rule.op === 'below' ? 'down' : 'up',
    sound: rule.sound,
    loop: false,
    notify: false,
    at: Date.now(),
  });
}

/**
 * Evaluate every rule against the price history.
 * history: Map symbol → [{ t, p }] in USD, oldest first.
 * stateAt: time of the last successful price fetch. tickMs: the tick interval.
 */
export function evaluate({ cfg, history, stateAt, tickMs, now = Date.now() }) {
  if (!cfg.features.alerts || !cfg.alerts.enabled) {
    if (active && !active.test) acknowledge('alerts disabled');
    return;
  }
  if (now - bootAt < WARMUP_MS) return; // no baseline yet
  if (!stateAt || now - stateAt > 2 * tickMs) return; // stale data: never alarm on it
  const snoozed = now < snoozedUntil;
  const quiet = inQuietHours(cfg, new Date(now));
  let dirty = false;

  for (const rule of cfg.alerts.rules) {
    if (!rule.enabled) continue;
    const series = history.get(rule.symbol);
    if (!series?.length) continue;
    const last = series.at(-1);
    const rs = (ruleState[rule.id] ??= { armed: true, lastFired: 0, side: null });
    const cooled = now - rs.lastFired >= rule.cooldownMin * 60_000;
    let fire = false;
    let changePct = null;
    let direction = 'up';

    if (rule.type === 'pct') {
      const from = now - rule.windowMin * 60_000;
      const inWindow = series.filter((x) => x.t >= from);
      if (inWindow.length < 2) continue;
      const first = inWindow[0].p;
      changePct = ((last.p - first) / first) * 100;
      const breach = rule.threshold < 0 ? changePct <= rule.threshold : changePct >= rule.threshold;
      direction = changePct < 0 ? 'down' : 'up';
      // Hysteresis: fire once per move. The rule re-arms only after the change
      // is back inside the threshold, and even then the cooldown must have run out.
      if (!breach && !rs.armed) {
        rs.armed = true;
        dirty = true;
      }
      if (breach && rs.armed && cooled) fire = true;
    } else {
      const side = last.p > rule.value ? 'above' : 'below';
      // Fire once when the price crosses to the watched side; not again while it stays there.
      if (rs.side !== null && side === rule.op && rs.side !== rule.op && cooled) fire = true;
      if (rs.side !== side) {
        rs.side = side;
        dirty = true;
      }
      direction = rule.op === 'below' ? 'down' : 'up';
    }

    if (!fire) continue;
    rs.armed = false;
    rs.lastFired = now;
    dirty = true;

    const meta = bySymbol.get(rule.symbol);
    const title =
      rule.type === 'pct'
        ? `${rule.symbol} ${direction} ${Math.abs(changePct).toFixed(1)}% in ${rule.windowMin} min`
        : `${rule.symbol} ${rule.op} ${fmtUsd(rule.value)}`;
    const body = `Now ${fmtUsd(last.p)} · ${new Date(now).toLocaleTimeString('en-GB')}`;
    const mode = snoozed ? 'snoozed' : quiet ? 'quiet' : 'ring';
    log(`FIRE ${rule.symbol} ${rule.id} "${title}" price=${last.p} mode=${mode}`);
    if (mode !== 'ring') continue; // quiet hours / snooze: logged, but silent
    raise({
      ruleId: rule.id,
      symbol: rule.symbol,
      name: meta?.name ?? rule.symbol,
      title,
      body,
      changePct,
      direction,
      price: last.p,
      sound: rule.sound,
      loop: rule.loop,
      notify: rule.notify,
      at: now,
    });
  }
  if (dirty) saveState();
}

/** Drop state of rules that no longer exist. */
export function pruneRules(cfg) {
  const ids = new Set(cfg.alerts.rules.map((r) => r.id));
  let changed = false;
  for (const id of Object.keys(ruleState)) {
    if (!ids.has(id)) {
      delete ruleState[id];
      changed = true;
    }
  }
  if (changed) saveState();
}
