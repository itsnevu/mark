// Mark: Electron main process.
// The Mark server runs inside this process (random port on 127.0.0.1). The overlay,
// Settings, alarm sound, ambilight and wallpaper renderer are windows on that server.
const { app, BrowserWindow, Menu, Notification, Tray, dialog, globalShortcut, ipcMain, nativeImage, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createSoundPlayer } = require('./sound');
const { createSpeech } = require('./speech');
const { createFullscreenWatcher } = require('./fullscreen');
const { createWallpaper } = require('./wallpaper');
const { createAmbilight } = require('./ambilight');
const { createUpdater } = require('./updater');

const APP_ROOT = path.join(__dirname, '..');
// PowerShell scripts must live outside app.asar to be runnable (asarUnpack).
const SCRIPTS_DIR = path.join(APP_ROOT, 'desktop').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
const ICON = path.join(APP_ROOT, 'build', 'icon.ico');
const ICON_ALERT = path.join(APP_ROOT, 'build', 'icon-alert.ico');
const OVERLAY_HEIGHT = 120;
const OVERLAY_MAX_HEIGHT = 900; // the window follows the page height up to this
const SETTINGS_SIZE = { width: 1040, height: 760, minWidth: 880, minHeight: 620 };
const LOGIN_ITEM_NAME = 'Mark'; // also removed by build/installer.nsh on uninstall
const LEGACY_LOGIN_ITEM_NAME = 'PulseCard'; // pre-rename builds
const HIDDEN = process.argv.includes('--hidden');
// "Pause everything" turns these off and remembers what was on.
const PAUSABLE = ['alerts', 'voice', 'wallpaper', 'ambilight', 'autoHide', 'updates'];
const SECTION_FLAG = { alerts: ['alerts', 'enabled'], voice: ['alerts', 'voice', 'enabled'], wallpaper: ['wallpaper', 'enabled'], ambilight: ['ambilight', 'enabled'], autoHide: ['autoHide', 'enabled'], updates: ['updates', 'enabled'] };

app.setName('Mark');
app.setAppUserModelId('ai.venice.mark'); // before ready: needed for notifications

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  main();
}

function main() {
  const USER_DATA = app.getPath('userData');
  const LOG_DIR = path.join(USER_DATA, 'logs');
  const SETTINGS_FILE = path.join(USER_DATA, 'settings.json');
  const WINDOW_FILE = path.join(USER_DATA, 'window.json');
  const PAUSED_FILE = path.join(USER_DATA, 'paused.json');

  // The server reads its data location from this env var when imported.
  process.env.MARK_DATA_DIR = USER_DATA;
  process.env.MODE = 'desktop';

  // ── log: userData/logs/main.log, at most 3 files × 1 MB ─────────────────
  const LOG_FILE = path.join(LOG_DIR, 'main.log');
  const LOG_MAX = 1024 * 1024;
  let logWrites = 0;
  fs.mkdirSync(LOG_DIR, { recursive: true });

  function rotateLog() {
    try {
      if (fs.statSync(LOG_FILE).size < LOG_MAX) return;
    } catch {
      return;
    }
    try {
      fs.rmSync(path.join(LOG_DIR, 'main.2.log'), { force: true });
      if (fs.existsSync(path.join(LOG_DIR, 'main.1.log'))) {
        fs.renameSync(path.join(LOG_DIR, 'main.1.log'), path.join(LOG_DIR, 'main.2.log'));
      }
      fs.renameSync(LOG_FILE, path.join(LOG_DIR, 'main.1.log'));
    } catch {}
  }

  function writeLog(level, args) {
    const text = args.map((a) => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    try {
      if (++logWrites % 100 === 0) rotateLog();
      fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${level} ${text}\n`);
    } catch {}
  }

  rotateLog();
  for (const [name, level] of [['log', 'INFO'], ['warn', 'WARN'], ['error', 'ERROR']]) {
    const original = console[name].bind(console);
    console[name] = (...args) => {
      writeLog(level, args);
      original(...args);
    };
  }
  process.on('uncaughtException', (err) => console.error('uncaughtException', err));
  process.on('unhandledRejection', (err) => console.error('unhandledRejection', err));
  console.log(`Mark ${app.getVersion()} start ${HIDDEN ? '(--hidden)' : ''}`);

  // ── small JSON files in userData ─────────────────────────────────────────
  function readJson(file, fallback) {
    try {
      return { ...fallback, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch {
      return { ...fallback };
    }
  }
  function writeJson(file, value) {
    try {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2));
      fs.renameSync(`${file}.tmp`, file);
    } catch (err) {
      console.error(`failed to write ${file}`, err);
    }
  }

  const prefs = readJson(SETTINGS_FILE, { openAtLogin: null, overlayVisible: true, port: 0 });
  const windowState = readJson(WINDOW_FILE, { x: null, y: null, opacity: 1, alwaysOnTop: false, settings: null });
  const savePrefs = () => writeJson(SETTINGS_FILE, prefs);
  const saveWindowFile = () => writeJson(WINDOW_FILE, windowState);

  // ── carry over data from earlier names ("Pulse Card", "pulse-card", "Pivot") ──
  function migrateLegacyData() {
    for (const dirName of ['Pivot', 'Pulse Card', 'pulse-card']) {
      const legacyDir = path.join(app.getPath('appData'), dirName);
      if (legacyDir === USER_DATA || !fs.existsSync(legacyDir)) continue;
      for (const [name, newName = name] of [['pivot.config.json', 'mark.config.json'], ['config.json', 'mark.config.json'], ['window.json'], ['settings.json'], ['alert-state.json'], ['paused.json']]) {
        const from = path.join(legacyDir, name);
        const to = path.join(USER_DATA, newName);
        if (fs.existsSync(to) || !fs.existsSync(from)) continue;
        try {
          fs.copyFileSync(from, to);
          console.log(`migrated ${name} from ${legacyDir}`);
        } catch (err) {
          console.warn(`could not migrate ${name}`, err);
        }
      }
    }
    // config.json from an earlier Mark build in the same folder
    try {
      const now = path.join(USER_DATA, 'mark.config.json');
      for (const oldName of ['pivot.config.json', 'config.json']) {
        const old = path.join(USER_DATA, oldName);
        if (fs.existsSync(old) && !fs.existsSync(now)) fs.renameSync(old, now);
        else if (fs.existsSync(old)) fs.unlinkSync(old);
      }
    } catch (err) {
      console.warn('could not migrate config.json', err);
    }
  }
  migrateLegacyData();

  // Portable build / npm start: pick up a config file next to the exe or repo.
  function migrateConfig() {
    const target = path.join(USER_DATA, 'mark.config.json');
    if (fs.existsSync(target)) return;
    const candidates = [process.env.PORTABLE_EXECUTABLE_DIR, path.dirname(process.execPath), !app.isPackaged && APP_ROOT]
      .filter(Boolean)
      .flatMap((dir) => [path.join(dir, 'mark.config.json'), path.join(dir, 'pivot.config.json'), path.join(dir, 'config.json')]);
    for (const file of candidates) {
      try {
        JSON.parse(fs.readFileSync(file, 'utf8'));
        fs.copyFileSync(file, target);
        console.log(`migrated config from ${file}`);
        return;
      } catch {}
    }
  }

  // ── state ────────────────────────────────────────────────────────────────
  let tray = null;
  let overlay = null;
  let settingsWin = null;
  let server = null; // { url, port, close }
  let api = null; // the server module (getConfig, updateConfig, ...)
  let baseUrl = null;
  let quitting = false;
  let drag = null;
  let cfg = null; // last applied config
  let applied = {}; // last applied feature/section snapshot, to only act on changes
  let alarm = null;
  let autoHidden = false; // overlay hidden by the fullscreen rule
  let forceShown = false; // Ctrl+Alt+H while autoHidden: show until the next fullscreen
  let hotkeysOn = false;
  let flushWaiter = null;

  const getBaseUrl = () => baseUrl;
  const sound = createSoundPlayer({ userData: USER_DATA, getBaseUrl });
  const speech = createSpeech({ scriptsDir: SCRIPTS_DIR });
  const wallpaper = createWallpaper({ userData: USER_DATA, scriptsDir: SCRIPTS_DIR, getBaseUrl });
  const ambilight = createAmbilight({ scriptsDir: SCRIPTS_DIR, getBaseUrl });
  const updater = createUpdater({ onState: () => rebuildTrayMenu() });
  const watcher = createFullscreenWatcher({ scriptsDir: SCRIPTS_DIR, onChange: onFullscreen });

  const LOADING_HTML =
    'data:text/html;charset=utf-8,' +
    encodeURIComponent(
      '<!doctype html><html><body style="margin:0;background:transparent;padding:8px 6px;text-align:right;' +
        'font:12px Geist Mono,Cascadia Mono,Consolas,monospace;color:#fff;text-shadow:0 1px 2px #000">starting…</body></html>',
    );

  // ── login item ───────────────────────────────────────────────────────────
  const exePath = () => process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;

  function applyLoginItem() {
    if (!app.isPackaged) return; // never register electron.exe during development
    // The old autostart entry would start a second copy: drop it.
    app.setLoginItemSettings({ openAtLogin: false, name: LEGACY_LOGIN_ITEM_NAME });
    app.setLoginItemSettings({ openAtLogin: Boolean(prefs.openAtLogin), path: exePath(), args: ['--hidden'], name: LOGIN_ITEM_NAME });
  }

  // ── overlay ──────────────────────────────────────────────────────────────
  let previewWidth = null; // unsaved width from Settings' live preview
  const overlayWidth = () => previewWidth ?? cfg?.overlayWidth ?? 520;

  function clampToWorkArea(bounds) {
    const area = screen.getDisplayMatching(bounds).workArea;
    return {
      ...bounds,
      x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - bounds.width)),
      y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - bounds.height)),
    };
  }

  function defaultPosition() {
    const area = screen.getPrimaryDisplay().workArea;
    return { x: area.x + area.width - overlayWidth() - 24, y: area.y + 24 };
  }

  // Cards on monitor n (1 = leftmost): top-right corner of that monitor.
  function placeOnMonitor(n) {
    if (!overlay || overlay.isDestroyed() || n === 'auto') return;
    const displays = screen.getAllDisplays().sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
    const d = displays[Number(n) - 1];
    if (!d) return;
    const cur = overlay.getBounds();
    if (screen.getDisplayMatching(cur).id === d.id) return; // already there: keep the user's spot
    const area = d.workArea;
    overlay.setBounds({ ...cur, x: area.x + area.width - cur.width - 24, y: area.y + 24 });
    saveWindowState();
  }

  function saveWindowState() {
    if (!overlay || overlay.isDestroyed()) return;
    const [x, y] = overlay.getPosition();
    Object.assign(windowState, { x, y, opacity: overlay.getOpacity(), alwaysOnTop: overlay.isAlwaysOnTop() });
    saveWindowFile();
  }

  function createOverlay() {
    const start = Number.isFinite(windowState.x) && Number.isFinite(windowState.y) ? { x: windowState.x, y: windowState.y } : defaultPosition();
    const bounds = clampToWorkArea({ ...start, width: overlayWidth(), height: OVERLAY_HEIGHT });

    overlay = new BrowserWindow({
      ...bounds,
      type: 'toolbar', // WS_EX_TOOLWINDOW: not in Alt+Tab
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      hasShadow: false,
      alwaysOnTop: false,
      focusable: true,
      show: false,
      title: 'Mark',
      icon: ICON,
      webPreferences: {
        preload: path.join(__dirname, 'overlay-preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
    overlay.setMenu(null);
    overlay.setOpacity(Math.max(0.3, Math.min(1, Number(windowState.opacity) || 1)));
    if (windowState.alwaysOnTop) overlay.setAlwaysOnTop(true);
    lockNavigation(overlay);

    overlay.once('ready-to-show', () => syncOverlayVisibility());
    overlay.on('close', (e) => {
      if (quitting) return;
      e.preventDefault();
      setOverlayVisible(false);
    });
    overlay.on('moved', saveWindowState);
    overlay.webContents.on('did-fail-load', (_e, code, desc, url) => {
      if (code === -3 || !baseUrl) return; // -3 = aborted
      console.warn(`overlay failed to load ${url}: ${desc}`);
      setTimeout(() => overlay && !overlay.isDestroyed() && overlay.loadURL(`${baseUrl}/?embed=1`), 5000);
    });
    overlay.loadURL(LOADING_HTML);
  }

  /** Visible = user wants it AND the overlay feature is on AND not auto-hidden (or forced). */
  function syncOverlayVisibility() {
    if (!overlay || overlay.isDestroyed()) return;
    const want = prefs.overlayVisible && (cfg?.features.overlay ?? true) && (!autoHidden || forceShown);
    if (want && !overlay.isVisible()) overlay.showInactive();
    if (!want && overlay.isVisible()) overlay.hide();
    rebuildTrayMenu();
  }

  function setOverlayVisible(visible) {
    prefs.overlayVisible = visible;
    savePrefs();
    if (visible && cfg && !cfg.features.overlay) updateFeatures({ overlay: true });
    syncOverlayVisibility();
  }

  function toggleOverlay() {
    // While auto-hidden, the hotkey means "show it anyway" until the next fullscreen.
    if (autoHidden && !forceShown) {
      forceShown = true;
      prefs.overlayVisible = true;
      savePrefs();
      return syncOverlayVisibility();
    }
    setOverlayVisible(!overlay.isVisible());
  }

  function setAlwaysOnTop(on) {
    overlay.setAlwaysOnTop(on);
    saveWindowState();
    rebuildTrayMenu();
  }

  let clickThrough = false;
  function applyClickThrough(on) {
    clickThrough = on;
    if (!overlay || overlay.isDestroyed()) return;
    overlay.setIgnoreMouseEvents(on, { forward: true });
  }

  function setOverlayOpacity(value, persist = true) {
    overlay.setOpacity(Math.max(0.3, Math.min(1, Math.round(value * 100) / 100)));
    if (persist) saveWindowState();
  }

  function resetPosition() {
    const { x, y } = defaultPosition();
    overlay.setPosition(x, y);
    saveWindowState();
  }

  function overlayMenu() {
    const opacity = Math.round(overlay.getOpacity() * 10) * 10;
    return Menu.buildFromTemplate([
      { label: 'Always on top', type: 'checkbox', checked: overlay.isAlwaysOnTop(), accelerator: 'Ctrl+Alt+P', click: (i) => setAlwaysOnTop(i.checked) },
      { label: 'Click-through', type: 'checkbox', checked: Boolean(cfg?.features.clickThrough), accelerator: 'Ctrl+Alt+T', click: (i) => updateFeatures({ clickThrough: i.checked }) },
      {
        label: 'Opacity',
        submenu: [100, 90, 80, 70, 60, 50, 40, 30].map((p) => ({ label: `${p}%`, type: 'radio', checked: p === opacity, click: () => setOverlayOpacity(p / 100) })),
      },
      { label: 'Reload', accelerator: 'Ctrl+Alt+R', click: reloadOverlay },
      { label: 'Reset position', click: resetPosition },
      { type: 'separator' },
      { label: 'Settings', accelerator: 'Ctrl+Alt+E', click: showSettings },
      { label: 'Hide overlay', accelerator: 'Ctrl+Alt+H', click: () => setOverlayVisible(false) },
      { label: 'Quit', click: () => app.quit() },
    ]);
  }

  function reloadOverlay() {
    if (baseUrl) overlay.loadURL(`${baseUrl}/?embed=1`);
  }

  ipcMain.on('overlay:message', (event, msg) => {
    if (!overlay || event.sender !== overlay.webContents || !msg || typeof msg.type !== 'string') return;
    switch (msg.type) {
      case 'dragStart': {
        const [x, y] = overlay.getPosition();
        drag = { cursor: screen.getCursorScreenPoint(), x, y };
        break;
      }
      case 'drag': {
        if (!drag) break;
        const c = screen.getCursorScreenPoint();
        overlay.setPosition(drag.x + c.x - drag.cursor.x, drag.y + c.y - drag.cursor.y);
        break;
      }
      case 'dragEnd': {
        if (!drag) break;
        drag = null;
        overlay.setBounds(clampToWorkArea(overlay.getBounds()));
        saveWindowState();
        break;
      }
      case 'menu':
        overlayMenu().popup({ window: overlay });
        break;
      case 'interactive':
        // Click-through on: the page asks to catch clicks while the pointer is over a button / the picker.
        if (clickThrough) overlay.setIgnoreMouseEvents(!msg.on, { forward: true });
        break;
      case 'expand':
        // The page reports its new height through 'size'; only take focus for typing.
        if (msg.on === true) overlay.focus();
        break;
      case 'size': {
        if (drag || typeof msg.height !== 'number' || !Number.isFinite(msg.height)) break;
        const area = screen.getDisplayMatching(overlay.getBounds()).workArea;
        const height = Math.max(32, Math.min(Math.ceil(msg.height), area.height, OVERLAY_MAX_HEIGHT));
        overlay.setBounds(clampToWorkArea({ ...overlay.getBounds(), width: overlayWidth(), height }));
        break;
      }
      case 'opacity':
        if (typeof msg.value === 'number' && Number.isFinite(msg.value)) setOverlayOpacity(msg.value, false);
        break;
    }
  });

  // ── Settings window (frameless, custom title bar) ────────────────────────
  function settingsBounds() {
    const saved = windowState.settings;
    const base = { width: SETTINGS_SIZE.width, height: SETTINGS_SIZE.height };
    if (!saved || !Number.isFinite(saved.width)) return base;
    const b = { x: saved.x, y: saved.y, width: Math.max(SETTINGS_SIZE.minWidth, saved.width), height: Math.max(SETTINGS_SIZE.minHeight, saved.height) };
    const area = screen.getDisplayMatching(b).workArea;
    const visible = b.x < area.x + area.width && b.x + b.width > area.x && b.y < area.y + area.height && b.y + b.height > area.y;
    return visible ? b : base;
  }

  function saveSettingsBounds() {
    if (!settingsWin || settingsWin.isDestroyed() || settingsWin.isMinimized() || settingsWin.isMaximized()) return;
    windowState.settings = settingsWin.getBounds();
    saveWindowFile();
  }

  function createSettings() {
    settingsWin = new BrowserWindow({
      ...settingsBounds(),
      minWidth: SETTINGS_SIZE.minWidth,
      minHeight: SETTINGS_SIZE.minHeight,
      frame: false,
      show: false,
      title: 'Mark · Settings',
      icon: ICON,
      backgroundColor: '#050505',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    settingsWin.setMenu(null); // no menu: built-in reload/devtools are off
    lockNavigation(settingsWin);
    settingsWin.on('page-title-updated', (e) => e.preventDefault());
    settingsWin.on('resized', saveSettingsBounds);
    settingsWin.on('moved', saveSettingsBounds);
    settingsWin.on('close', (e) => {
      if (quitting) return;
      e.preventDefault();
      // Pending changes are saved first, never asked about.
      flushSettings().finally(() => settingsWin && !settingsWin.isDestroyed() && settingsWin.hide());
    });
    settingsWin.loadURL(LOADING_HTML);
  }

  /** Ask the Settings page to save pending changes; resolves when done (max 2 s). */
  function flushSettings() {
    if (!settingsWin || settingsWin.isDestroyed() || !baseUrl || !settingsWin.webContents.getURL().startsWith(baseUrl)) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(done, 2000);
      function done() {
        clearTimeout(timer);
        flushWaiter = null;
        resolve();
      }
      flushWaiter = done;
      settingsWin.webContents.send('mark:flush');
    });
  }

  function showSettings(section) {
    if (!settingsWin || settingsWin.isDestroyed()) createSettings();
    if (baseUrl && !settingsWin.webContents.getURL().startsWith(baseUrl)) settingsWin.loadURL(`${baseUrl}/edit`);
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
    if (typeof section === 'string') settingsWin.webContents.send('mark:focusSection', section);
  }

  // Pages may only navigate within the local server; new windows are denied.
  function lockNavigation(win) {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e, url) => {
      if (!baseUrl || !url.startsWith(baseUrl)) e.preventDefault();
    });
  }

  const fromSettings = (event) => settingsWin && !settingsWin.isDestroyed() && event.sender === settingsWin.webContents;
  ipcMain.handle('mark:showOverlay', () => setOverlayVisible(true));
  ipcMain.handle('mark:hideOverlay', () => setOverlayVisible(false));
  ipcMain.handle('mark:quit', () => app.quit());
  ipcMain.handle('mark:getVersion', () => app.getVersion());
  ipcMain.handle('mark:minimize', (e) => fromSettings(e) && settingsWin.minimize());
  ipcMain.handle('mark:close', (e) => fromSettings(e) && settingsWin.hide());
  ipcMain.handle('mark:toggleMaximize', (e) => {
    if (!fromSettings(e)) return;
    if (settingsWin.isFullScreen()) settingsWin.setFullScreen(false);
    else if (settingsWin.isMaximized()) settingsWin.unmaximize();
    else settingsWin.maximize();
  });
  ipcMain.handle('mark:toggleFullscreen', (e) => fromSettings(e) && settingsWin.setFullScreen(!settingsWin.isFullScreen()));
  ipcMain.on('mark:flushed', (e) => fromSettings(e) && flushWaiter?.());

  // ── tray ─────────────────────────────────────────────────────────────────
  function trayImage(alert) {
    const image = nativeImage.createFromPath(alert && fs.existsSync(ICON_ALERT) ? ICON_ALERT : ICON);
    return image.isEmpty() ? nativeImage.createEmpty() : image;
  }

  function createTray() {
    tray = new Tray(trayImage(false));
    tray.on('click', toggleOverlay);
    rebuildTrayMenu();
    // The tooltip carries the portfolio total: keep it close to the live prices.
    setInterval(() => tray && !tray.isDestroyed() && tray.setToolTip(trayTooltip()), 60_000).unref?.();
  }

  function trayTooltip() {
    if (!cfg) return 'Mark';
    const on = Object.values(cfg.features).filter(Boolean).length;
    const total = Object.keys(cfg.features).length;
    const parts = [`Mark · ${on}/${total} features on`];
    const portfolio = api?.portfolioSummary?.(); // null unless the total is shown with amounts
    if (portfolio) parts.push(portfolio);
    if (cfg.features.clickThrough) parts.push('click-through');
    if (alarm) parts.push(`ALARM: ${alarm.title}`);
    if (updater.state().ready) parts.push('Update ready · installs on quit');
    return parts.join(' · ').slice(0, 127);
  }

  function rebuildTrayMenu() {
    if (!tray) return;
    tray.setToolTip(trayTooltip());
    const up = updater.state();
    const updatesOn = Boolean(cfg?.features.updates);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        ...(alarm ? [{ label: `Stop alarm (${alarm.symbol})`, click: () => api?.acknowledgeAlarm() }, { label: 'Snooze alerts 1 hour', click: () => api?.snoozeAlarms() }, { type: 'separator' }] : []),
        { label: 'Show overlay', type: 'checkbox', checked: Boolean(overlay?.isVisible()), click: (i) => setOverlayVisible(i.checked) },
        { label: 'Settings', click: () => showSettings() },
        { label: 'Pause everything', type: 'checkbox', checked: isPaused(), accelerator: 'Ctrl+Alt+Q', click: () => togglePause() },
        { type: 'separator' },
        ...(updatesOn
          ? [
              ...(up.ready ? [{ label: 'Install update now', click: () => updater.installNow() }] : []),
              { label: app.isPackaged ? 'Check for updates' : 'Check for updates (not available in dev)', enabled: app.isPackaged, click: () => updater.check() },
            ]
          : []),
        {
          label: 'Start with Windows',
          type: 'checkbox',
          checked: Boolean(prefs.openAtLogin),
          enabled: app.isPackaged,
          click: (i) => {
            prefs.openAtLogin = i.checked;
            savePrefs();
            applyLoginItem();
          },
        },
        { label: 'Quit', click: () => app.quit() },
      ]),
    );
  }

  // ── hotkeys ──────────────────────────────────────────────────────────────
  const HOTKEYS = {
    'Ctrl+Alt+T': () => updateFeatures({ clickThrough: !cfg?.features.clickThrough }),
    'Ctrl+Alt+H': () => toggleOverlay(),
    'Ctrl+Alt+P': () => setAlwaysOnTop(!overlay.isAlwaysOnTop()),
    'Ctrl+Alt+E': () => showSettings(),
    'Ctrl+Alt+R': () => reloadOverlay(),
    'Ctrl+Alt+Q': () => togglePause(),
    'Ctrl+Alt+Plus': () => setOverlayOpacity(overlay.getOpacity() + 0.1),
    'Ctrl+Alt+numadd': () => setOverlayOpacity(overlay.getOpacity() + 0.1),
    'Ctrl+Alt+-': () => setOverlayOpacity(overlay.getOpacity() - 0.1),
    'Ctrl+Alt+numsub': () => setOverlayOpacity(overlay.getOpacity() - 0.1),
  };

  function setHotkeys(on) {
    if (on === hotkeysOn) return;
    hotkeysOn = on;
    if (!on) return globalShortcut.unregisterAll();
    for (const [accel, fn] of Object.entries(HOTKEYS)) {
      if (!globalShortcut.register(accel, fn)) console.warn(`hotkey ${accel} is already taken by another app`);
    }
  }

  // ── auto-hide (fullscreen apps) ──────────────────────────────────────────
  function onFullscreen(on) {
    if (on) forceShown = false; // a new fullscreen ends a Ctrl+Alt+H override
    autoHidden = on;
    syncOverlayVisibility();
    ambilight.setSuppressed(on);
  }

  // ── alarm ────────────────────────────────────────────────────────────────
  let alarmTimer = null;
  let alarmNote = null;
  function onAlarm(next) {
    alarm = next;
    clearTimeout(alarmTimer);
    if (!next) {
      alarmNote?.close();
      alarmNote = null;
      sound.stop();
      speech.stop();
      tray?.setImage(trayImage(false));
      return rebuildTrayMenu();
    }
    const voice = cfg.features.voice && cfg.alerts.voice.enabled;
    if (voice) {
      // One short beep, then the spoken sentence. No loop.
      sound.play({ sound: 'beep', volume: cfg.alerts.volume, loop: false });
      speech.phrase(next, cfg.alerts.voice.voice).then((text) => setTimeout(() => speech.speak(text, cfg.alerts.voice), 900));
    } else {
      sound.play({ sound: next.sound, volume: cfg.alerts.volume, loop: next.loop, customFile: cfg.alerts.customSound });
    }
    if (next.notify && Notification.isSupported()) {
      alarmNote?.close();
      const n = new Notification({
        title: next.title,
        body: next.body ?? '',
        urgency: 'critical',
        icon: ICON,
        actions: [{ type: 'button', text: 'Stop alarm' }, { type: 'button', text: 'Snooze 1 hour' }],
      });
      n.on('action', (_e, index) => (index === 1 ? api?.snoozeAlarms() : api?.acknowledgeAlarm()));
      n.on('click', () => showSettings('alerts'));
      n.show();
      alarmNote = n;
    }
    // Stops by itself after alerts.autoStopSec (0 = ring until stopped).
    const sec = cfg.alerts.autoStopSec ?? 30;
    if (sec > 0) alarmTimer = setTimeout(() => api?.acknowledgeAlarm(), sec * 1000);
    if (cfg.features.trayIcon) tray?.setImage(trayImage(true));
    rebuildTrayMenu();
  }

  // ── features: start/stop resources to match the config ───────────────────
  function snapshot(c) {
    return {
      overlay: c.features.overlay,
      clickThrough: c.features.clickThrough,
      hotkeys: c.features.hotkeys,
      autoHide: c.features.autoHide && c.autoHide.enabled ? JSON.stringify(c.autoHide) : null,
      ambilight: c.features.ambilight && c.ambilight.enabled,
      wallpaper: c.features.wallpaper && c.wallpaper.enabled ? JSON.stringify(c.wallpaper) : null,
      updates: c.features.updates && c.updates.enabled,
      voice: c.features.voice && c.alerts.voice.enabled,
      trayIcon: c.features.trayIcon,
    };
  }

  function applyFeatures(next) {
    const prevOverlayWidth = cfg?.overlayWidth;
    previewWidth = null; // saved: the real value wins
    const prevMonitor = cfg?.overlayMonitor;
    cfg = next;
    const s = snapshot(next);
    const changed = (k) => applied[k] !== s[k];

    if (changed('hotkeys')) setHotkeys(s.hotkeys);
    if (changed('clickThrough')) applyClickThrough(s.clickThrough);
    if (changed('autoHide')) {
      if (s.autoHide) watcher.start({ mode: next.autoHide.mode, delayMs: next.autoHide.delayMs, allowList: next.autoHide.allowList });
      else watcher.stop(); // kills fullscreen-watch.ps1
    }
    if (changed('ambilight')) (s.ambilight ? ambilight.open() : ambilight.close());
    if (changed('wallpaper')) {
      wallpaper.apply(next, Boolean(s.wallpaper));
      // Switched off: put the user's own wallpaper back instead of leaving the last price board.
      // A picture spanned across the monitors is the user's own choice: keep it.
      if (!s.wallpaper && !wallpaper.hasSpan()) wallpaper.restore().catch(() => {}); // nothing saved = nothing to undo
    }
    if (changed('updates')) (s.updates ? updater.start() : updater.stop());
    if (changed('voice') && !s.voice) speech.stop();
    if (changed('trayIcon') && !s.trayIcon) tray?.setImage(trayImage(false));
    if (prevMonitor !== next.overlayMonitor) placeOnMonitor(next.overlayMonitor);
    if (prevOverlayWidth !== next.overlayWidth && overlay && !overlay.isDestroyed()) {
      overlay.setBounds(clampToWorkArea({ ...overlay.getBounds(), width: next.overlayWidth }));
    }
    applied = s;
    syncOverlayVisibility();
  }

  async function updateFeatures(patch) {
    if (!api) return;
    try {
      await api.updateConfig((c) => {
        for (const [k, v] of Object.entries(patch)) {
          c.features[k] = v;
          const flag = SECTION_FLAG[k];
          if (flag) flag.slice(0, -1).reduce((o, key) => o[key], c)[flag.at(-1)] = v;
        }
      });
    } catch (err) {
      console.warn('could not update features', err.message);
    }
  }

  // ── pause everything (Ctrl+Alt+Q) ────────────────────────────────────────
  const isPaused = () => fs.existsSync(PAUSED_FILE);

  async function togglePause(on = !isPaused()) {
    if (!api || !cfg) return { paused: isPaused() };
    if (on && !isPaused()) {
      const before = Object.fromEntries(PAUSABLE.map((k) => [k, cfg.features[k]]));
      writeJson(PAUSED_FILE, { features: before, at: new Date().toISOString() });
      await updateFeatures(Object.fromEntries(PAUSABLE.map((k) => [k, false])));
      console.log('paused all features');
    } else if (!on && isPaused()) {
      const saved = readJson(PAUSED_FILE, { features: {} }).features;
      fs.rmSync(PAUSED_FILE, { force: true });
      await updateFeatures(Object.fromEntries(PAUSABLE.filter((k) => typeof saved[k] === 'boolean').map((k) => [k, saved[k]])));
      console.log('resumed features');
    }
    rebuildTrayMenu();
    return { paused: isPaused() };
  }

  // ── actions the Settings page can call (/api/desktop/<name>) ─────────────
  const actions = {
    voices: async () => ({ voices: await speech.listVoices() }),
    speak: async ({ text, voice }) => {
      if (typeof text !== 'string' || !text.trim() || text.length > 200) throw new Error('text must be 1–200 characters');
      const v = voice ?? cfg.alerts.voice;
      return { spoken: speech.speak(text.trim(), { rate: Number(v.rate) || 0, volume: Number(v.volume) || 80, voice: String(v.voice ?? '') }) };
    },
    playSound: async ({ sound: kind }) => {
      if (!['siren', 'beep', 'horn', 'custom'].includes(kind)) throw new Error('unknown sound');
      sound.play({ sound: kind, volume: cfg.alerts.volume, loop: false, customFile: cfg.alerts.customSound });
      setTimeout(() => !alarm && sound.stop(), 4000);
      return { ok: true };
    },
    pickSound: async () => {
      const result = await dialog.showOpenDialog(settingsWin ?? undefined, {
        title: 'Choose an alarm sound',
        properties: ['openFile'],
        filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'flac'] }],
      });
      if (result.canceled || !result.filePaths[0]) return { file: null };
      return { file: sound.importFile(result.filePaths[0]) };
    },
    pickImage: async () => {
      const result = await dialog.showOpenDialog(settingsWin ?? undefined, {
        title: 'Choose a picture for this monitor',
        properties: ['openFile'],
        filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp'] }],
      });
      return { file: result.canceled ? null : (result.filePaths[0] ?? null) };
    },
    wallpaperNow: async () => {
      const file = await wallpaper.generate(cfg); // null when every monitor is switched off
      return { file: file ? path.basename(file) : null };
    },
    wallpaperRestore: async () => wallpaper.restore(),
    pickSpanImage: async () => {
      const result = await dialog.showOpenDialog(settingsWin ?? undefined, {
        title: 'Choose one picture for all monitors',
        properties: ['openFile'],
        filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg'] }],
      });
      const file = result.canceled ? null : (result.filePaths[0] ?? null);
      return file ? { file, ...wallpaper.thumb(file) } : { file: null };
    },
    spanImage: async ({ file, zoom, cx, cy }) => wallpaper.span({ file, zoom, cx, cy }),
    spanClear: async ({ id }) => (wallpaper.spanClear(typeof id === 'string' ? id : ''), { ok: true }),
    monitors: async () => ({ monitors: await wallpaper.monitors() }),
    checkUpdates: async () => {
      if (!cfg.features.updates) return { message: 'Updates are turned off' };
      return updater.check();
    },
    updateStatus: async () => updater.state(),
    pauseAll: async ({ on }) => togglePause(Boolean(on)),
    pauseState: async () => ({ paused: isPaused() }),
    // GET: state; POST { on }: change it (same as the tray's "Start with Windows").
    startup: async (body) => {
      if (body && typeof body.on === 'boolean') {
        prefs.openAtLogin = body.on;
        savePrefs();
        applyLoginItem();
        rebuildTrayMenu();
      }
      return { on: Boolean(prefs.openAtLogin) };
    },
  };

  // ── server ───────────────────────────────────────────────────────────────
  async function startLocalServer() {
    api = await import(pathToFileURL(path.join(APP_ROOT, 'src', 'server.js')).href);
    const alerts = await import(pathToFileURL(path.join(APP_ROOT, 'src', 'alerts.js')).href);
    api.acknowledgeAlarm = () => alerts.acknowledge('tray');
    api.snoozeAlarms = () => alerts.snooze();
    const options = {
      host: '127.0.0.1',
      log: console,
      hooks: {
        desktop: true,
        version: app.getVersion(),
        launchOverlay: () => setOverlayVisible(true),
        onConfig: applyFeatures,
        // Unsaved preview from Settings: only the overlay's width follows (features stay as saved).
        onPreview: (c) => {
          previewWidth = c.overlayWidth;
          if (overlay && !overlay.isDestroyed()) overlay.setBounds(clampToWorkArea({ ...overlay.getBounds(), width: c.overlayWidth }));
        },
        onAlarm,
        actions,
      },
    };
    // Try the last port first so the page origin (and its storage) stays the same.
    if (prefs.port) {
      try {
        return await api.startServer({ ...options, port: prefs.port });
      } catch (err) {
        console.warn(`port ${prefs.port} unavailable (${err.code ?? err.message}), picking a new one`);
      }
    }
    return api.startServer({ ...options, port: 0 });
  }

  // ── lifecycle ────────────────────────────────────────────────────────────
  app.on('second-instance', () => {
    setOverlayVisible(true);
    showSettings();
  });

  app.whenReady().then(async () => {
    migrateConfig();
    createTray();
    createOverlay();
    createSettings();

    if (prefs.openAtLogin === null) {
      prefs.openAtLogin = true; // first run: on, unless the user turned it off before
      savePrefs();
    }
    applyLoginItem();

    try {
      server = await startLocalServer();
    } catch (err) {
      console.error('server failed to start', err);
      setHotkeys(true);
      overlay.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent('<body style="margin:0;padding:8px;color:#ff8b95;font:12px Consolas,monospace;text-shadow:0 1px 2px #000;text-align:right">server failed to start, see log</body>'),
      );
      return;
    }
    baseUrl = server.url;
    prefs.port = server.port;
    savePrefs();
    console.log(`server ready at ${baseUrl}`);

    sound.load(); // the hidden audio window exists from boot
    applyFeatures(api.getConfig());
    overlay.loadURL(`${baseUrl}/?embed=1`);
    settingsWin.loadURL(`${baseUrl}/edit`);
    if (!HIDDEN) showSettings();
  });

  // Windows hide instead of closing: the app lives on in the tray.
  app.on('window-all-closed', () => {});

  app.on('before-quit', (e) => {
    if (quitting) return;
    e.preventDefault();
    saveWindowState();
    saveSettingsBounds();
    savePrefs();
    // Save pending Settings changes, then stop every child process and timer.
    flushSettings().finally(() => {
      quitting = true;
      watcher.stop(); // no PowerShell left behind
      speech.stop();
      wallpaper.stop();
      updater.stop();
      ambilight.close();
      sound.destroy();
      // quitting is set, so this second quit passes straight through and the
      // normal 'quit' event fires (electron-updater installs a ready update on it).
      const done = () => app.quit();
      const guard = setTimeout(done, 3000); // never hang on a stuck close
      Promise.resolve(server?.close())
        .catch((err) => console.error('failed to close server', err))
        .finally(() => {
          clearTimeout(guard);
          console.log('quit');
          done();
        });
    });
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
}
