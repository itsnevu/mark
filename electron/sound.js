// sound.js (main): owns the hidden audio window. It exists from boot so alarms
// ring even while the overlay is hidden or closed.
const { BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const SOUND_EXT = /\.(mp3|wav|ogg|m4a|flac)$/i;

function createSoundPlayer({ userData, getBaseUrl }) {
  const soundsDir = path.join(userData, 'sounds');
  let win = null;
  let ready = false;
  const pending = [];

  function ensure() {
    if (win && !win.isDestroyed()) return;
    ready = false;
    win = new BrowserWindow({
      width: 1,
      height: 1,
      show: false,
      skipTaskbar: true,
      focusable: false,
      webPreferences: {
        preload: path.join(__dirname, 'sound-preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        autoplayPolicy: 'no-user-gesture-required',
        backgroundThrottling: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.on('did-finish-load', () => {
      ready = true;
      for (const [ch, msg] of pending.splice(0)) win.webContents.send(ch, msg);
    });
    win.webContents.on('render-process-gone', () => {
      win = null;
    });
  }

  function load() {
    ensure();
    const base = getBaseUrl();
    if (base) win.loadURL(`${base}/sound.html`);
  }

  function send(channel, msg) {
    ensure();
    if (ready) win.webContents.send(channel, msg);
    else pending.push([channel, msg]);
  }

  /** Play a sound: siren | beep | horn | custom (file name in userData/sounds). */
  function play({ sound, volume, loop, customFile }) {
    let bytes = null;
    if (sound === 'custom') {
      try {
        if (customFile) bytes = fs.readFileSync(path.join(soundsDir, path.basename(customFile)));
      } catch (err) {
        console.warn('custom sound missing, using beep', err.message);
      }
      if (!bytes) sound = 'beep';
    }
    send('sound:play', { sound, volume, loop: Boolean(loop), bytes });
  }

  const stop = () => send('sound:stop', null);

  /** Copy a user-picked audio file into userData/sounds; returns its file name. */
  function importFile(src) {
    if (!SOUND_EXT.test(src)) throw new Error('pick an mp3, wav, ogg, m4a or flac file');
    if (fs.statSync(src).size > 5 * 1024 * 1024) throw new Error('sound file must be under 5 MB');
    fs.mkdirSync(soundsDir, { recursive: true });
    const name = path.basename(src).replace(/[^\w.-]/g, '_').slice(-80);
    fs.copyFileSync(src, path.join(soundsDir, name));
    return name;
  }

  function destroy() {
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
  }

  return { load, play, stop, importFile, destroy };
}

module.exports = { createSoundPlayer };
