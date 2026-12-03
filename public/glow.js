// glow.js: ambilight. Edge gradients coloured by the watchlist's average 24 h change:
// upColor when positive, downColor when negative, strength = min(1, |change| / 10).
const canvas = document.getElementById('glow');
const ctx = canvas.getContext('2d');
const FRAME_MS = 1000 / 30; // capped at 30 fps

let cfg = null;
let target = { r: 0, g: 0, b: 0, a: 0 };
let now = { r: 0, g: 0, b: 0, a: 0 };
let last = 0;

const hex = (h) => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) });

function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
}
addEventListener('resize', resize);
resize();

function retarget(data) {
  if (!cfg) return;
  const changes = data.assets.map((a) => a.change24h).filter((x) => typeof x === 'number');
  if (!changes.length || data.stale) {
    target = { ...target, a: 0 };
    return;
  }
  const avg = changes.reduce((s, x) => s + x, 0) / changes.length;
  const color = hex(avg >= 0 ? cfg.upColor : cfg.downColor);
  target = { ...color, a: Math.min(1, Math.abs(avg) / 10) * cfg.ambilight.intensity };
}

function draw(t) {
  requestAnimationFrame(draw);
  if (t - last < FRAME_MS) return;
  last = t;
  const k = cfg?.ambilight.smoothing ?? 0.08;
  for (const c of ['r', 'g', 'b', 'a']) now[c] += (target[c] - now[c]) * k;
  const w = canvas.width;
  const h = canvas.height;
  const d = (cfg?.ambilight.thickness ?? 64) * devicePixelRatio;
  ctx.clearRect(0, 0, w, h);
  if (now.a < 0.005) return;
  const solid = `rgba(${now.r | 0},${now.g | 0},${now.b | 0},${now.a.toFixed(3)})`;
  const clear = `rgba(${now.r | 0},${now.g | 0},${now.b | 0},0)`;
  const edge = (x0, y0, x1, y1, rect) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, solid);
    g.addColorStop(1, clear);
    ctx.fillStyle = g;
    ctx.fillRect(...rect);
  };
  edge(0, 0, 0, d, [0, 0, w, d]);
  edge(0, h, 0, h - d, [0, h - d, w, d]);
  edge(0, 0, d, 0, [0, 0, d, h]);
  edge(w, 0, w - d, 0, [w - d, 0, d, h]);
}
requestAnimationFrame(draw);

const es = new EventSource('/api/stream');
es.addEventListener('config', (e) => (cfg = JSON.parse(e.data)));
es.onmessage = (e) => retarget(JSON.parse(e.data));
