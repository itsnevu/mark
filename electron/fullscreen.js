// fullscreen.js: runs desktop/fullscreen-watch.ps1 as one long-lived process and
// reports whether another app is fullscreen. Never crashes the app: if PowerShell
// fails, it logs a warning and reports "not fullscreen" forever.
const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

function createFullscreenWatcher({ scriptsDir, onChange }) {
  let child = null;
  let opts = null;
  let current = false;
  let hideTimer = null;

  function emit(on, why = '') {
    if (on === current) return;
    current = on;
    // In the log on purpose: "the overlay vanished" is otherwise impossible to trace.
    console.log(on ? `auto-hide: overlay hidden for ${why || 'a fullscreen app'}` : 'auto-hide: overlay shown again');
    onChange(on);
  }

  function handle(line, settings) {
    const parts = line.trim().split(' ');
    const hit = parts[0] === '1';
    const pid = Number(parts[1]);
    const exe = (parts.slice(2).join(' ') || '').toLowerCase();
    // Our own windows (overlay, Settings) never count.
    const own = pid === process.pid || (exe && exe === path.basename(process.execPath).toLowerCase());
    const allowed = exe && settings.allowList.includes(exe);
    const fullscreen = hit && !own && !allowed;
    clearTimeout(hideTimer);
    if (fullscreen) hideTimer = setTimeout(() => emit(true, exe), settings.delayMs);
    else emit(false); // show again right away
  }

  function start(settings) {
    const key = JSON.stringify(settings);
    if (child && opts === key) return;
    stop();
    opts = key;
    try {
      child = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', path.join(scriptsDir, 'fullscreen-watch.ps1'), '-Mode', settings.mode, '-ParentPid', String(process.pid)],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      );
    } catch (err) {
      console.warn('auto-hide: could not start PowerShell, overlay stays visible', err.message);
      child = null;
      return;
    }
    const proc = child;
    readline.createInterface({ input: proc.stdout }).on('line', (line) => handle(line, settings));
    proc.stderr.on('data', (d) => console.warn('fullscreen-watch:', String(d).trim()));
    proc.on('error', (err) => {
      console.warn('auto-hide: PowerShell failed, overlay stays visible', err.message);
      if (child === proc) child = null;
      emit(false);
    });
    proc.on('exit', (code) => {
      if (child !== proc) return;
      child = null;
      if (code) console.warn(`auto-hide: watcher exited with code ${code}`);
      emit(false);
    });
  }

  function stop() {
    clearTimeout(hideTimer);
    opts = null;
    if (child) {
      const proc = child;
      child = null;
      try {
        proc.kill();
      } catch {}
    }
    emit(false);
  }

  return { start, stop, isFullscreen: () => current, running: () => Boolean(child) };
}

module.exports = { createFullscreenWatcher };
