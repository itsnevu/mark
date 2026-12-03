// cache.js — snapshot terakhir disimpan ke disk (.cache/last.json),
// supaya saat start (mis. wifi lagi putus) kartu langsung punya data awal.
// API async: readCache() / writeCache(state).

import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.cache');
const FILE = path.join(DIR, 'last.json');

/** Baca snapshot terakhir; null kalau belum ada atau file rusak. */
export async function readCache() {
  try {
    const raw = await readFile(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Tulis snapshot secara atomik (tmp + rename). Tidak melempar kalau gagal. */
export async function writeCache(state) {
  try {
    await mkdir(DIR, { recursive: true });
    const tmp = path.join(DIR, `last.${process.pid}.tmp`);
    await writeFile(tmp, JSON.stringify(state), 'utf8');
    await rename(tmp, FILE);
    return true;
  } catch {
    return false;
  }
}

export { FILE as CACHE_FILE };
