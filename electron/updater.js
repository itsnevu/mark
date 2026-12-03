// updater.js: auto-update from GitHub Releases through electron-updater.
// Errors are only logged, never shown as dialogs. In development it does nothing.
const { app } = require('electron');

const BOOT_DELAY_MS = 30_000;
const EVERY_MS = 6 * 60 * 60_000;

function createUpdater({ onState }) {
  let updater = null;
  let bootTimer = null;
  let timer = null;
  let state = { phase: app.isPackaged ? 'idle' : 'dev', message: app.isPackaged ? 'Up to date check pending' : 'Not available in development', ready: false };

  const setState = (next) => {
    state = { ...state, ...next };
    onState(state);
  };

  function load() {
    if (updater || !app.isPackaged) return updater;
    try {
      ({ autoUpdater: updater } = require('electron-updater'));
    } catch (err) {
      console.warn('electron-updater unavailable', err.message);
      return null;
    }
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.logger = { info: (m) => console.log('updater:', m), warn: (m) => console.warn('updater:', m), error: (m) => console.warn('updater:', m), debug: () => {} };
    updater.on('checking-for-update', () => setState({ phase: 'checking', message: 'Checking for updates…' }));
    updater.on('update-available', (i) => setState({ phase: 'available', message: `Downloading ${i.version}…` }));
    updater.on('update-not-available', () => setState({ phase: 'idle', message: `Up to date (${app.getVersion()})` }));
    updater.on('download-progress', (p) => setState({ phase: 'downloading', message: `Downloading… ${Math.round(p.percent)}%` }));
    updater.on('update-downloaded', (i) => setState({ phase: 'downloaded', ready: true, version: i.version, message: `Update ${i.version} ready · installs on quit` }));
    updater.on('error', (err) => {
      console.warn('update check failed', err?.message ?? err);
      setState({ phase: 'error', message: 'Update check failed (see log)' });
    });
    return updater;
  }

  async function check() {
    if (!app.isPackaged) {
      setState({ phase: 'dev', message: 'Not available in development' });
      return state;
    }
    const u = load();
    if (!u) return state;
    try {
      await u.checkForUpdates();
    } catch (err) {
      console.warn('update check failed', err?.message ?? err);
      setState({ phase: 'error', message: 'Update check failed (see log)' });
    }
    return state;
  }

  function start() {
    stop();
    if (!app.isPackaged) return;
    bootTimer = setTimeout(check, BOOT_DELAY_MS);
    timer = setInterval(check, EVERY_MS);
  }

  function stop() {
    clearTimeout(bootTimer);
    clearInterval(timer);
    bootTimer = timer = null;
  }

  function installNow() {
    if (state.ready && updater) updater.quitAndInstall(false, true);
  }

  return { start, stop, check, installNow, state: () => state };
}

module.exports = { createUpdater };
