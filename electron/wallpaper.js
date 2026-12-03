// wallpaper.js: renders /wallpaper in an offscreen window, saves a PNG in
// userData/wallpapers (newest 10 kept) and sets it with desktop/set-wallpaper.ps1.
// The original wallpaper is remembered before the first change, for "Restore".
const { BrowserWindow, screen } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const KEEP = 10;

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

function regWallpaper() {
  return new Promise((resolve) => {
    execFile('reg.exe', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'WallPaper'], { windowsHide: true }, (err, out) => {
      const m = !err && /WallPaper\s+REG_SZ\s+(.*)/i.exec(out);
      resolve(m ? m[1].trim() : '');
    });
  });
}

function createWallpaper({ userData, scriptsDir, getBaseUrl }) {
  const dir = path.join(userData, 'wallpapers');
  const originalFile = path.join(userData, 'wallpaper-original.json');
  let timer = null;
  let busy = null;

  async function rememberOriginal() {
    if (fs.existsSync(originalFile)) return;
    const monitors = {};
    for (const line of (await ps(scriptsDir, ['-Action', 'get'])).split(/\r?\n/).filter(Boolean)) {
      const i = line.lastIndexOf('|');
      monitors[line.slice(0, i)] = line.slice(i + 1);
    }
    const fallback = await regWallpaper();
    fs.writeFileSync(originalFile, JSON.stringify({ monitors, fallback, at: new Date().toISOString() }, null, 2));
  }

  function prune() {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - KEEP))) fs.rmSync(path.join(dir, f), { force: true });
  }

  async function render(cfg) {
    const base = getBaseUrl();
    if (!base) throw new Error('server not ready');
    const display = screen.getPrimaryDisplay();
    const { width, height } = display.size;
    const scale = display.scaleFactor || 1;
    const win = new BrowserWindow({
      width: Math.round(width),
      height: Math.round(height),
      show: false,
      frame: false,
      webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, zoomFactor: 1 },
    });
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      const q = new URLSearchParams({ theme: cfg.wallpaper.theme, layout: cfg.wallpaper.layout, spark: cfg.wallpaper.spark ? '1' : '0', scale: String(scale) });
      await win.loadURL(`${base}/wallpaper?${q}`);
      await new Promise((r) => setTimeout(r, 400));
      const image = await win.webContents.capturePage();
      const png = image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' }).toPNG();
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.png`);
      fs.writeFileSync(file, png);
      prune();
      return file;
    } finally {
      win.destroy();
    }
  }

  /** Render and apply now. Serialised: a second call waits for the first. */
  function generate(cfg) {
    busy = (busy ?? Promise.resolve()).then(async () => {
      await rememberOriginal();
      const file = await render(cfg);
      await ps(scriptsDir, ['-Action', 'set', '-Path', file]);
      console.log(`wallpaper set: ${file}`);
      return file;
    });
    const job = busy;
    busy = busy.catch(() => {});
    return job;
  }

  async function restore() {
    stop();
    let saved;
    try {
      saved = JSON.parse(fs.readFileSync(originalFile, 'utf8'));
    } catch {
      throw new Error('no original wallpaper saved yet');
    }
    let restored = 0;
    for (const [monitor, file] of Object.entries(saved.monitors ?? {})) {
      const target = file || saved.fallback;
      if (!target || !fs.existsSync(target)) continue;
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

  return { generate, restore, apply, stop };
}

module.exports = { createWallpaper };
