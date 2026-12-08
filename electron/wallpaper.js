// wallpaper.js: renders /wallpaper in an offscreen window, saves PNGs in
// userData/wallpapers and sets them with desktop/set-wallpaper.ps1.
// Every monitor gets an image at its own resolution, so portrait monitors get a
// portrait layout instead of a cropped landscape one. The original wallpaper is
// remembered before the first change, for "Restore".
const { BrowserWindow, nativeImage, screen } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const KEEP = 30; // newest renders kept (a few sizes per run)

// Short, unique file tag per monitor. Device paths all end in the same interface GUID
// ({e6f07b5f-…}), and two identical monitors share the model part, so hash the whole id.
const monitorTag = (id) => require('node:crypto').createHash('sha1').update(String(id)).digest("hex").slice(0, 10);

function ps(scriptsDir, args) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(scriptsDir, 'set-wallpaper.ps1'), ...args],
      { windowsHide: true, timeout: 30_000 },
      (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(stdout)),
    );
  });
}

/** Monitors from set-wallpaper.ps1: [{ id, current, width, height }] in physical pixels. */
async function listMonitors(scriptsDir) {
  return (await ps(scriptsDir, ['-Action', 'get']))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [id, current = '', rect = ''] = line.split('|');
      const [x, y, width, height] = rect.split(',').map(Number);
      return { id, current, x, y, width, height };
    });
}

function regWallpaper() {
  return new Promise((resolve) => {
    execFile('reg.exe', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'WallPaper'], { windowsHide: true }, (err, out) => {
      const m = !err && /WallPaper\s+REG_SZ\s+(.*)/i.exec(out);
      resolve(m ? m[1].trim() : '');
    });
  });
}

// Windows' own "Solid color" background colour, as #rrggbb.
function windowsColor() {
  return new Promise((resolve) => {
    execFile('reg.exe', ['query', 'HKCU\\Control Panel\\Colors', '/v', 'Background'], { windowsHide: true }, (err, out) => {
      const m = !err && /Background\s+REG_SZ\s+(\d+)\s+(\d+)\s+(\d+)/i.exec(out);
      resolve(m ? '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('') : '#000000');
    });
  });
}

/**
 * Crop rectangles (picture pixels) for spanning one iw × ih picture across monitors laid
 * out at their desktop positions. The picture covers the monitors' bounding box (zoom ≥ 1
 * enlarges it); cx, cy (0–1) is the picture point at the centre of that box. Every crop has
 * the monitor's aspect ratio and sits where the monitor sits, so the pieces line up.
 */
function spanCrops(monitors, iw, ih, { zoom = 1, cx = 0.5, cy = 0.5 } = {}) {
  const minX = Math.min(...monitors.map((m) => m.x));
  const minY = Math.min(...monitors.map((m) => m.y));
  const BW = Math.max(...monitors.map((m) => m.x + m.width)) - minX;
  const BH = Math.max(...monitors.map((m) => m.y + m.height)) - minY;
  const s = Math.max(BW / iw, BH / ih) * Math.min(4, Math.max(1, Number(zoom) || 1)); // desktop px per picture px
  const clamp = (v, half) => Math.min(1 - half, Math.max(half, Number.isFinite(Number(v)) ? Number(v) : 0.5));
  const left = BW / 2 - clamp(cx, BW / (2 * iw * s)) * iw * s;
  const top = BH / 2 - clamp(cy, BH / (2 * ih * s)) * ih * s;
  return monitors.map((m) => {
    // Round the edges, not the sizes, so neighbouring crops share their border exactly.
    const x0 = Math.max(0, Math.round((m.x - minX - left) / s));
    const y0 = Math.max(0, Math.round((m.y - minY - top) / s));
    const x1 = Math.min(iw, Math.round((m.x + m.width - minX - left) / s));
    const y1 = Math.min(ih, Math.round((m.y + m.height - minY - top) / s));
    return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
  });
}

function createWallpaper({ userData, scriptsDir, getBaseUrl }) {
  const dir = path.join(userData, 'wallpapers');
  const originalFile = path.join(userData, 'wallpaper-original.json');
  // Span pieces per monitor { id: file }: the refresh keeps them instead of painting over.
  const spanFile = path.join(userData, 'wallpaper-span.json');
  const readSpan = () => {
    try {
      return JSON.parse(fs.readFileSync(spanFile, 'utf8'));
    } catch {
      return {};
    }
  };
  let timer = null;
  let busy = null;

  async function rememberOriginal(monitors) {
    if (fs.existsSync(originalFile)) return;
    const map = Object.fromEntries(monitors.map((m) => [m.id, m.current]));
    const fallback = await regWallpaper();
    fs.writeFileSync(originalFile, JSON.stringify({ monitors: map, fallback, at: new Date().toISOString() }, null, 2));
  }

  /** A small one-colour PNG (Windows stretches it to fill the monitor). */
  function solid(hex) {
    const file = path.join(dir, `solid-${hex.slice(1).toLowerCase()}.png`);
    if (!fs.existsSync(file)) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      const px = Buffer.alloc(16 * 16 * 4);
      for (let i = 0; i < px.length; i += 4) px.set([b, g, r, 255], i); // BGRA
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, nativeImage.createFromBitmap(px, { width: 16, height: 16 }).toPNG());
    }
    return file;
  }

  function prune() {
    const keep = new Set(Object.values(readSpan()).map((f) => path.basename(f)));
    const files = fs.readdirSync(dir).filter((f) => /\.(png|jpg)$/.test(f) && !f.startsWith('solid-') && !keep.has(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - KEEP))) fs.rmSync(path.join(dir, f), { force: true });
  }

  /** Render one PNG at exactly width × height pixels. */
  async function render(cfg, width, height, screenId) {
    const base = getBaseUrl();
    if (!base) throw new Error('server not ready');
    const win = new BrowserWindow({
      width,
      height,
      useContentSize: true,
      show: false,
      frame: false,
      enableLargerThanScreen: true,
      webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.setContentSize(width, height);
      const q = new URLSearchParams({ screen: screenId });
      await win.loadURL(`${base}/wallpaper?${q}`);
      // Wait until the page has its candles and logos (max 6 s), then let it paint.
      for (let i = 0; i < 30 && !(await win.webContents.executeJavaScript('document.body?.dataset.ready === "1"').catch(() => false)); i++) {
        await new Promise((r) => setTimeout(r, 200));
      }
      await new Promise((r) => setTimeout(r, 400));
      const image = await win.webContents.capturePage();
      const got = image.getSize();
      const png = (got.width === width && got.height === height ? image : image.resize({ width, height, quality: 'best' })).toPNG();
      fs.mkdirSync(dir, { recursive: true });
      const tag = monitorTag(screenId);
      const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${tag}-${width}x${height}.png`);
      fs.writeFileSync(file, png);
      return file;
    } finally {
      win.destroy();
    }
  }

  /**
   * Render and apply now, one image per monitor. Serialised; calls that arrive while one
   * is queued share it (Save + feature change = one render, with the newest config).
   */
  let queued = null;
  let queuedCfg = null;
  function generate(cfg) {
    queuedCfg = cfg;
    if (queued) return queued;
    queued = (busy ?? Promise.resolve()).then(() => {
      queued = null;
      return run(queuedCfg);
    });
    busy = queued.catch(() => {});
    return queued;
  }

  async function run(cfg) {
    {
      const monitors = await listMonitors(scriptsDir);
      if (!monitors.length) throw new Error('no monitors found');
      await rememberOriginal(monitors);
      // Every monitor: its own resolution and its own assets / card positions.
      const saved = (() => {
        try {
          return JSON.parse(fs.readFileSync(originalFile, 'utf8'));
        } catch {
          return {};
        }
      })();
      const spans = readSpan();
      const plan = await Promise.all(monitors.map(async (m) => {
        // Monitor switched off in the editor: give it back its own wallpaper.
        // A monitor shows Mark only when switched on in the editor; untouched monitors:
        // only the main one (at 0,0), so turning Wallpaper on never takes over every screen.
        const sc = cfg.wallpaper.screens.find((s) => s.id === m.id);
        const piece = spans[m.id];
        // A spanned picture stays on monitors where Mark is off.
        if (sc?.off && piece && fs.existsSync(piece)) return piece === m.current ? null : { id: m.id, file: piece, mark: false };
        const on = sc ? !sc.off : m.x === 0 && m.y === 0;
        if (!on) {
          // Windows has one background mode for all monitors: once one monitor shows a
          // picture, a "solid color" monitor needs a picture too. So: the colour picked in
          // the editor, else its own original picture, else the Windows solid colour.
          const own = saved.monitors?.[m.id] || saved.fallback;
          const picked = sc?.image && fs.existsSync(sc.image) ? sc.image : null;
          const target = picked ?? (sc?.color ? solid(sc.color) : own && fs.existsSync(own) ? own : solid(await windowsColor()));
          return target === m.current ? null : { id: m.id, file: target, mark: false };
        }
        // All monitors render at the same time, each in its own offscreen window.
        const { width, height } = m.width > 0 && m.height > 0 ? m : screen.getPrimaryDisplay().size;
        return { id: m.id, file: await render(cfg, width, height, m.id), mark: true };
      }));
      const todo = plan.filter(Boolean);
      // One PowerShell start for every monitor (each start costs about a second).
      if (todo.length) await ps(scriptsDir, ['-Action', 'map', '-Map', todo.map((t) => `${t.id}|${t.file}`).join('*')]);
      prune();
      console.log(`wallpaper set on ${todo.length} monitor(s)`);
      return todo.find((t) => t.mark)?.file ?? null;
    }
  }

  async function restore() {
    stop();
    let saved;
    try {
      saved = JSON.parse(fs.readFileSync(originalFile, 'utf8'));
    } catch {
      throw new Error('no original wallpaper saved yet');
    }
    fs.rmSync(spanFile, { force: true });
    let restored = 0;
    for (const [monitor, file] of Object.entries(saved.monitors ?? {})) {
      let target = file || saved.fallback;
      if (!target || !fs.existsSync(target)) target = solid(await windowsColor()); // it was a solid colour
      await ps(scriptsDir, ['-Action', 'set', '-Path', target, '-Monitor', monitor]);
      restored++;
    }
    if (!restored && saved.fallback && fs.existsSync(saved.fallback)) {
      await ps(scriptsDir, ['-Action', 'set', '-Path', saved.fallback]);
      restored++;
    }
    if (!restored) throw new Error('the original wallpaper file no longer exists');
    fs.rmSync(originalFile, { force: true });
    return { restored };
  }

  /** Apply feature state: on → generate now and every intervalMin; off → no timer, no capture. */
  function apply(cfg, on) {
    stop();
    if (!on) return;
    const run = () => generate(cfg).catch((err) => console.warn('wallpaper failed', err.message));
    run();
    timer = setInterval(run, cfg.wallpaper.intervalMin * 60_000);
  }

  function stop() {
    clearInterval(timer);
    timer = null;
  }

  /** Monitors, left to right, for the Settings editor. */
  async function monitorsForEditor() {
    let list = await listMonitors(scriptsDir).catch(() => []);
    list = list.filter((m) => m.width > 0);
    // Fallback: Electron's own display list (scaled to physical pixels) if the helper failed.
    if (!list.length) {
      list = screen.getAllDisplays().map((d) => ({
        id: String(d.id),
        x: Math.round(d.bounds.x * d.scaleFactor),
        y: Math.round(d.bounds.y * d.scaleFactor),
        width: Math.round(d.size.width * d.scaleFactor),
        height: Math.round(d.size.height * d.scaleFactor),
      }));
    }
    list.sort((a, b) => a.x - b.x || a.y - b.y);
    return list.map((m, i) => ({ id: m.id, index: i + 1, x: m.x, y: m.y, width: m.width, height: m.height, portrait: m.height > m.width }));
  }

  /**
   * One picture across every monitor, following their physical layout. The picture covers
   * the bounding box of all monitors (zoom ≥ 1 enlarges it); cx, cy (0–1) is the point of
   * the picture at the centre of that box. Every monitor gets its own crop at its own size.
   */
  /** Queued behind any running refresh, so the two never paint over each other. */
  function span(opts) {
    const job = (busy ?? Promise.resolve()).then(() => doSpan(opts));
    busy = job.catch(() => {});
    return job;
  }

  async function doSpan({ file, zoom = 1, cx = 0.5, cy = 0.5 }) {
    if (typeof file !== 'string' || !fs.existsSync(file)) throw new Error('picture not found');
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) throw new Error('this picture format cannot be read (use PNG or JPG)');
    const { width: iw, height: ih } = img.getSize();
    const monitors = (await listMonitors(scriptsDir)).filter((m) => m.width > 0 && m.height > 0);
    if (!monitors.length) throw new Error('no monitors found');
    await rememberOriginal(monitors);
    const crops = spanCrops(monitors, iw, ih, { zoom, cx, cy });
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const todo = monitors.map((m, i) => {
      // JPEG at full quality: several times faster to write than PNG, so the desktop changes sooner.
      const part = img.crop(crops[i]).resize({ width: m.width, height: m.height, quality: 'best' });
      const tag = monitorTag(m.id);
      const out = path.join(dir, `${stamp}-span-${tag}-${m.width}x${m.height}.jpg`);
      fs.writeFileSync(out, part.toJPEG(95));
      return { id: m.id, file: out };
    });
    // Recorded first: a refresh that starts now already keeps these pieces.
    fs.writeFileSync(spanFile, JSON.stringify(Object.fromEntries(todo.map((t) => [t.id, t.file])), null, 2));
    // -Fill: every piece is exactly its monitor's size; Windows' own "Span" mode would stretch it again.
    await ps(scriptsDir, ['-Action', 'map', '-Fill', '-Map', todo.map((t) => `${t.id}|${t.file}`).join('*')]);
    return { files: todo };
  }

  /** A small preview of a picture for the Settings page (data URL + real size). */
  function thumb(file) {
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) throw new Error('this picture format cannot be read (use PNG or JPG)');
    const size = img.getSize();
    return { ...size, thumb: img.resize({ width: Math.min(1200, size.width), quality: 'good' }).toDataURL() };
  }

  /** Stop spanning on one monitor (or all): its own settings apply again. */
  function spanClear(id) {
    const map = readSpan();
    if (id) delete map[id];
    if (!id || !Object.keys(map).length) fs.rmSync(spanFile, { force: true });
    else fs.writeFileSync(spanFile, JSON.stringify(map, null, 2));
  }

  const hasSpan = () => Object.values(readSpan()).some((f) => fs.existsSync(f));

  return { generate, restore, apply, stop, span, spanClear, hasSpan, thumb, monitors: monitorsForEditor };
}

module.exports = { createWallpaper, spanCrops };
