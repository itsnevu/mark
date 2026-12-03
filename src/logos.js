import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { bySymbol } from './catalog.js';
import { APP_DIR, CACHE_DIR as CACHE_ROOT, DATA_DIR } from './paths.js';

const CACHE_DIR = path.join(CACHE_ROOT, 'logos');
// Logo lokal: folder data dulu (bisa ditulis user di aplikasi terpasang), lalu public/logos.
const LOCAL_DIRS = [...new Set([path.join(DATA_DIR, 'logos'), path.join(APP_DIR, 'public', 'logos')])];
const CDN = 'https://assets.coingecko.com/coins/images/';
const MAX_BYTES = 200 * 1024;
const RETRY_MS = 5 * 60_000;

const inflight = new Map();
const failedAt = new Map();

// Cek isi file, bukan cuma header: PNG atau JPEG (beberapa logo CoinGecko memang JPEG).
function sniff(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}

async function readImage(file) {
  try {
    const body = await readFile(file);
    const type = body.length <= MAX_BYTES ? sniff(body) : null;
    return type ? { type, body } : null;
  } catch {
    return null;
  }
}

function fetchFromCdn(meta) {
  if (inflight.has(meta.symbol)) return inflight.get(meta.symbol);
  if (Date.now() - (failedAt.get(meta.symbol) ?? 0) < RETRY_MS) return Promise.resolve(null);

  const job = (async () => {
    try {
      const res = await fetch(CDN + meta.img, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!/^image\/(png|jpeg)\b/i.test(res.headers.get('content-type') ?? '')) throw new Error('bukan png/jpeg');
      if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('kegedean');
      const body = Buffer.from(await res.arrayBuffer());
      const type = body.length <= MAX_BYTES ? sniff(body) : null;
      if (!type) throw new Error('isi bukan gambar valid / kegedean');
      await mkdir(CACHE_DIR, { recursive: true });
      const file = path.join(CACHE_DIR, `${meta.symbol}.png`);
      await writeFile(`${file}.tmp`, body);
      await rename(`${file}.tmp`, file);
      failedAt.delete(meta.symbol);
      return { type, body };
    } catch {
      failedAt.set(meta.symbol, Date.now());
      return null;
    } finally {
      inflight.delete(meta.symbol);
    }
  })();
  inflight.set(meta.symbol, job);
  return job;
}

export function initialSvg(symbol) {
  const tag = symbol.replace(/[^A-Z0-9]/g, '').slice(0, 2) || '?';
  return Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">' +
      '<circle cx="16" cy="16" r="16" fill="#3a424c"/>' +
      `<text x="16" y="20.5" font-family="Segoe UI,Arial,sans-serif" font-size="12" font-weight="700" fill="#c9d1d9" text-anchor="middle">${tag}</text>` +
      '</svg>',
  );
}

/**
 * Selalu mengembalikan gambar: lokal (kalau source=local) → cache → CDN → SVG inisial.
 * { type, body, fallback }
 */
export async function getLogo(symbol, source) {
  const meta = bySymbol.get(symbol);
  if (meta) {
    if (source === 'local') {
      for (const dir of LOCAL_DIRS) {
        const local = await readImage(path.join(dir, `${symbol}.png`));
        if (local) return local;
      }
    }
    const cached = await readImage(path.join(CACHE_DIR, `${symbol}.png`));
    if (cached) return cached;
    const fetched = meta.img ? await fetchFromCdn(meta) : null;
    if (fetched) return fetched;
  }
  return { type: 'image/svg+xml', body: initialSvg(symbol), fallback: true };
}

/** Warm the cache from the image URL the markets endpoint returned. Skips if already cached. */
export async function ensureLogo(symbol, url) {
  const meta = bySymbol.get(symbol);
  if (!meta || !/^https:\/\//.test(url)) return;
  if (await readImage(path.join(CACHE_DIR, `${symbol}.png`))) return;
  if (inflight.has(symbol) || Date.now() - (failedAt.get(symbol) ?? 0) < RETRY_MS) return;
  const job = (async () => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!/^image\//i.test(res.headers.get('content-type') ?? '')) throw new Error('not an image');
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length > MAX_BYTES || !sniff(body)) throw new Error('too large or not png/jpeg');
      await mkdir(CACHE_DIR, { recursive: true });
      const file = path.join(CACHE_DIR, `${symbol}.png`);
      await writeFile(`${file}.tmp`, body);
      await rename(`${file}.tmp`, file);
      failedAt.delete(symbol);
    } catch {
      failedAt.set(symbol, Date.now());
    } finally {
      inflight.delete(symbol);
    }
  })();
  inflight.set(symbol, job);
  await job;
}

/** Cached logo buffer, or null. */
export async function readLogo(symbol) {
  return (await readImage(path.join(CACHE_DIR, `${symbol}.png`)))?.body ?? null;
}
