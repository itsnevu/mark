// speech.js: spoken alerts through Windows SAPI (desktop/speak.ps1).
// One utterance at a time: while one is speaking, new ones are dropped (and logged).
const { execFile, spawn } = require('node:child_process');
const path = require('node:path');

function createSpeech({ scriptsDir }) {
  let child = null;
  let voices = null;

  function listVoices() {
    if (voices) return Promise.resolve(voices);
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(scriptsDir, 'list-voices.ps1')],
        { windowsHide: true, timeout: 15_000 },
        (err, stdout) => {
          if (err) {
            console.warn('could not list voices', err.message);
            return resolve([]);
          }
          voices = stdout
            .split(/\r?\n/)
            .filter(Boolean)
            .map((line) => {
              const [name, culture = ''] = line.split('|');
              return { name, culture, indonesian: culture.toLowerCase() === 'id-id' };
            });
          resolve(voices);
        },
      );
    });
  }

  /** Words for an alarm, in the voice's language (Indonesian voices get Indonesian). */
  async function phrase(alarm, voiceName) {
    const list = await listVoices();
    const v = list.find((x) => x.name === voiceName) ?? (voiceName ? null : list.find((x) => x.indonesian));
    const indonesian = Boolean(v?.indonesian);
    if (alarm.changePct == null) {
      return indonesian ? `${alarm.name} ${alarm.direction === 'down' ? 'di bawah' : 'di atas'} batas harga` : `${alarm.name} crossed ${alarm.direction === 'down' ? 'below' : 'above'} your price`;
    }
    const pct = Math.abs(alarm.changePct).toFixed(1);
    return indonesian
      ? `${alarm.name} ${alarm.direction === 'down' ? 'turun' : 'naik'} ${pct.replace('.', ',')} persen`
      : `${alarm.name} ${alarm.direction === 'down' ? 'down' : 'up'} ${pct} percent`;
  }

  /** Speak once. Returns false (and logs) when something is already speaking. */
  function speak(text, { rate = 0, volume = 80, voice = '' } = {}) {
    if (child) {
      console.log(`speech busy, dropped: "${text}"`);
      return false;
    }
    child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', path.join(scriptsDir, 'speak.ps1'), '-Rate', String(rate), '-Volume', String(volume), '-Voice', voice],
      { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] },
    );
    const proc = child;
    proc.stderr.on('data', (d) => console.warn('speak:', String(d).trim()));
    proc.on('error', (err) => console.warn('speak failed to start', err.message));
    proc.on('exit', () => {
      if (child === proc) child = null;
    });
    proc.stdin.end(text, 'utf8');
    return true;
  }

  function stop() {
    if (!child) return;
    try {
      child.kill();
    } catch {}
    child = null;
  }

  return { listVoices, phrase, speak, stop };
}

module.exports = { createSpeech };
