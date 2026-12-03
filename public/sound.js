// sound.js: runs in Mark's hidden 1x1 window. Generates alarm tones with WebAudio
// (no asset files) or plays a user-picked file passed in as bytes.
let ctx = null;
let master = null;
let loopTimer = null;
let nodes = [];

function audio() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.connect(ctx.destination);
  }
  return ctx;
}

function tone(type, freqs, start, dur, gain = 0.35) {
  const c = audio();
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqs[0], start);
  // Sweep through the given frequencies across the note.
  freqs.slice(1).forEach((f, i) => osc.frequency.linearRampToValueAtTime(f, start + (dur * (i + 1)) / (freqs.length - 1)));
  g.gain.setValueAtTime(0, start);
  g.gain.linearRampToValueAtTime(gain, start + 0.02);
  g.gain.setValueAtTime(gain, start + dur - 0.04);
  g.gain.linearRampToValueAtTime(0, start + dur);
  osc.connect(g).connect(master);
  osc.start(start);
  osc.stop(start + dur + 0.02);
  nodes.push(osc);
}

// Each pattern returns its length in seconds.
const PATTERNS = {
  siren(t) {
    tone('sawtooth', [400, 900, 400], t, 1.2, 0.22);
    tone('sawtooth', [400, 900, 400], t + 1.2, 1.2, 0.22);
    return 2.6;
  },
  beep(t) {
    for (let i = 0; i < 3; i++) tone('square', [880, 880], t + i * 0.22, 0.12, 0.2);
    return 1.2;
  },
  horn(t) {
    tone('sawtooth', [220, 220], t, 0.45, 0.3);
    tone('sawtooth', [330, 330], t, 0.45, 0.18);
    tone('sawtooth', [220, 220], t + 0.6, 0.45, 0.3);
    tone('sawtooth', [330, 330], t + 0.6, 0.45, 0.18);
    return 1.6;
  },
};

let customBuffer = null;
async function playCustom(bytes, t) {
  const c = audio();
  if (bytes) customBuffer = await c.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  if (!customBuffer) return PATTERNS.beep(t);
  const src = c.createBufferSource();
  src.buffer = customBuffer;
  src.connect(master);
  src.start(t);
  nodes.push(src);
  return customBuffer.duration + 0.3;
}

function stop() {
  clearTimeout(loopTimer);
  loopTimer = null;
  for (const n of nodes) {
    try {
      n.stop();
    } catch {}
  }
  nodes = [];
}

async function play({ sound, volume, loop, bytes }) {
  stop();
  const c = audio();
  if (c.state === 'suspended') await c.resume();
  master.gain.value = Math.max(0, Math.min(1, volume ?? 0.8));
  let first = true;
  const once = async () => {
    nodes = nodes.filter(Boolean);
    const t = c.currentTime + 0.05;
    const len = sound === 'custom' ? await playCustom(first ? bytes : null, t) : (PATTERNS[sound] ?? PATTERNS.beep)(t);
    first = false;
    if (loop) loopTimer = setTimeout(once, len * 1000);
  };
  await once();
}

window.markSound?.onPlay((msg) => play(msg).catch((err) => console.error('sound failed', err)));
window.markSound?.onStop(stop);
