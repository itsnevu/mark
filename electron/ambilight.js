// ambilight.js: a fullscreen, click-through, transparent window on the primary
// monitor that glows at the screen edges by market mood (/glow). Destroyed, not
// hidden, when the feature is off.
const { BrowserWindow, screen } = require('electron');
const { execFile } = require('node:child_process');
const path = require('node:path');

function createAmbilight({ scriptsDir, getBaseUrl }) {
  let win = null;

  function attachBehindIcons() {
    const hwnd = win.getNativeWindowHandle();
    const value = hwnd.length >= 8 ? hwnd.readBigUInt64LE(0) : BigInt(hwnd.readUInt32LE(0));
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(scriptsDir, 'attach-workerw.ps1'), '-Hwnd', value.toString()],
      { windowsHide: true, timeout: 15_000 },
      (err, _out, stderr) => {
        if (err) console.warn('ambilight: could not sit behind the icons, using a normal window', String(stderr || err.message).trim());
      },
    );
  }

  function open() {
    if (win && !win.isDestroyed()) return;
    const base = getBaseUrl();
    if (!base) return;
    const { bounds } = screen.getPrimaryDisplay();
    win = new BrowserWindow({
      ...bounds,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      skipTaskbar: true,
      focusable: false,
      hasShadow: false,
      resizable: false,
      movable: false,
      alwaysOnTop: false,
      show: false,
      type: 'toolbar',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: true },
    });
    win.setIgnoreMouseEvents(true); // never clickable
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.once('ready-to-show', () => {
      win.showInactive();
      attachBehindIcons();
    });
    win.loadURL(`${base}/glow`);
  }

  function close() {
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
  }

  /** Temporarily hide (fullscreen app) without destroying. */
  function setSuppressed(on) {
    if (!win || win.isDestroyed()) return;
    if (on) win.hide();
    else win.showInactive();
  }

  return { open, close, setSuppressed, isOpen: () => Boolean(win && !win.isDestroyed()) };
}

module.exports = { createAmbilight };
