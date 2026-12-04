// candle-spark.js: <candle-spark symbol="ETH"> — a mini 24 h candlestick chart in pure SVG.
//   el.setCandles(candles)  render [{ t, o, h, l, c }] (oldest → newest)
//   el.setLoading()         grey skeleton candles
//   el.setLine(series)      fallback: the old close-price line
// Or let it load itself: el.load() fetches /api/ohlc?symbol=… and refreshes every 60 s.
// No axes, grid or labels. Up = #00E676, down = #FF6B6B (overridable with
// --candle-up / --candle-down). Hover shows O/H/L/C and the time.
const NS = 'http://www.w3.org/2000/svg';
const PAD = 4;
const REFRESH_MS = 60_000;

const STYLE = `
  :host { display: block; position: relative; width: 100%; height: var(--candle-height, 70px); }
  svg { display: block; width: 100%; height: 100%; overflow: visible; }
  .up { fill: var(--candle-up, #00E676); stroke: var(--candle-up, #00E676); }
  .down { fill: var(--candle-down, #FF6B6B); stroke: var(--candle-down, #FF6B6B); }
  .wick { stroke-width: 1; shape-rendering: crispEdges; }
  .skel { fill: rgba(140, 140, 140, .22); stroke: rgba(140, 140, 140, .22); animation: pulse 1.2s ease-in-out infinite alternate; }
  .last { stroke: currentColor; stroke-opacity: .25; stroke-dasharray: 2 3; stroke-width: 1; }
  .line { fill: none; stroke-width: 1.5; }
  .hit { fill: transparent; }
  .hit:hover + g rect, .hit:hover + g line { opacity: .75; }
  .tip {
    position: absolute; z-index: 2; pointer-events: none; white-space: nowrap;
    padding: 4px 7px; border-radius: 6px; background: rgba(10, 10, 10, .92); color: #eee;
    font: 11px/1.35 var(--font-mono, "Geist Mono", Consolas, monospace); transform: translate(-50%, calc(-100% - 6px));
  }
  .tip[hidden] { display: none; }
  @keyframes pulse { from { opacity: .5; } to { opacity: 1; } }
`;

function fmt(n) {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  return abs >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : abs >= 1 ? n.toFixed(2) : n.toPrecision(4);
}

class CandleSpark extends HTMLElement {
  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    this.root.innerHTML = `<style>${STYLE}</style><svg part="svg" preserveAspectRatio="none"></svg><div class="tip" hidden></div>`;
    this.svg = this.root.querySelector('svg');
    this.tip = this.root.querySelector('.tip');
    this.timer = null;
    this.candles = null;
    this.resize = new ResizeObserver(() => this.redraw());
  }

  connectedCallback() {
    this.resize.observe(this);
    if (this.hasAttribute('auto')) this.load();
  }

  disconnectedCallback() {
    this.resize.disconnect();
    clearTimeout(this.timer);
  }

  size() {
    return { w: Math.max(1, this.clientWidth), h: Math.max(1, this.clientHeight) };
  }

  clear() {
    this.svg.replaceChildren();
    const { w, h } = this.size();
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    return { w, h };
  }

  el(tag, attrs, parent = this.svg) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    parent.appendChild(node);
    return node;
  }

  /** Draw candle shapes for any list (used by the skeleton too). */
  drawCandles(list, { skeleton = false } = {}) {
    const { w, h } = this.clear();
    if (!list.length) return;
    const lo = Math.min(...list.map((c) => c.l));
    const hi = Math.max(...list.map((c) => c.h));
    const span = hi - lo || hi * 0.001 || 1;
    const y = (v) => PAD + (1 - (v - lo) / span) * (h - PAD * 2);
    const slot = w / list.length;
    const body = Math.max(1, slot * 0.6);

    list.forEach((c, i) => {
      const cx = Math.round(i * slot + slot / 2) + 0.5;
      const cls = skeleton ? 'skel' : c.c >= c.o ? 'up' : 'down';
      const top = y(Math.max(c.o, c.c));
      const bottom = y(Math.min(c.o, c.c));
      if (!skeleton) {
        const hit = this.el('rect', { class: 'hit', x: i * slot, y: 0, width: slot, height: h });
        hit.addEventListener('mouseenter', () => this.showTip(c, cx));
        hit.addEventListener('mouseleave', () => (this.tip.hidden = true));
      }
      const g = this.el('g', { class: cls });
      this.el('line', { class: 'wick', x1: cx, x2: cx, y1: y(c.h), y2: y(c.l) }, g);
      // Bodies at least 1 px tall so a doji stays visible.
      this.el('rect', { x: cx - body / 2, y: top, width: body, height: Math.max(1, bottom - top), stroke: 'none' }, g);
    });

    if (!skeleton) {
      const last = y(list.at(-1).c);
      this.el('line', { class: 'last', x1: 0, x2: w, y1: last, y2: last });
    }
  }

  showTip(c, x) {
    const time = new Date(c.t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    this.tip.textContent = `${time}  O ${fmt(c.o)}  H ${fmt(c.h)}  L ${fmt(c.l)}  C ${fmt(c.c)}`;
    this.tip.hidden = false;
    const half = this.tip.offsetWidth / 2;
    this.tip.style.left = `${Math.min(Math.max(x, half), this.clientWidth - half)}px`;
    this.tip.style.top = '0px';
  }

  setCandles(candles) {
    this.mode = 'candles';
    this.candles = candles;
    this.drawCandles(candles);
  }

  setLoading() {
    this.mode = 'loading';
    // Gentle random walk, grey: a placeholder with the right rhythm.
    let p = 100;
    const fake = Array.from({ length: 32 }, () => {
      const o = p;
      p += (Math.random() - 0.5) * 2;
      return { o, c: p, h: Math.max(o, p) + Math.random(), l: Math.min(o, p) - Math.random() };
    });
    this.drawCandles(fake, { skeleton: true });
  }

  setLine(series, up) {
    this.mode = 'line';
    this.series = series;
    const { w, h } = this.clear();
    if (series.length < 2) return;
    const lo = Math.min(...series);
    const span = Math.max(...series) - lo || 1;
    const d = series.map((v, i) => `${i ? 'L' : 'M'}${((i / (series.length - 1)) * w).toFixed(1)},${(PAD + (1 - (v - lo) / span) * (h - PAD * 2)).toFixed(1)}`).join('');
    this.el('path', { class: `line ${up ?? series.at(-1) >= series[0] ? 'up' : 'down'}`, d, fill: 'none' });
  }

  redraw() {
    if (this.mode === 'candles') this.drawCandles(this.candles);
    else if (this.mode === 'line') this.setLine(this.series);
  }

  /** Fetch /api/ohlc for this symbol, then every 60 s. Calls onData(result) when it arrives. */
  async load() {
    clearTimeout(this.timer);
    const symbol = this.getAttribute('symbol');
    if (!symbol) return;
    if (!this.candles) this.setLoading();
    try {
      const res = await fetch(`/api/ohlc?symbol=${encodeURIComponent(symbol)}`);
      const data = await res.json();
      if (!res.ok || !data.candles?.length) throw new Error(data.error ?? 'no candles');
      this.setCandles(data.candles);
      this.dispatchEvent(new CustomEvent('candles', { detail: data }));
    } catch {
      if (!this.candles) this.dispatchEvent(new CustomEvent('candles-error'));
    }
    if (this.isConnected && this.hasAttribute('auto')) this.timer = setTimeout(() => this.load(), REFRESH_MS);
  }
}

if (!customElements.get('candle-spark')) customElements.define('candle-spark', CandleSpark);
export { CandleSpark };
