// paths.js: satu tempat untuk lokasi file.
// APP_DIR  = isi aplikasi (repo, atau app.asar di build Electron) → read-only.
// DATA_DIR = data yang boleh ditulis. Default repo (npm start); aplikasi desktop
//            mengarahkannya ke userData lewat env MARK_DATA_DIR sebelum import.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.MARK_DATA_DIR ? path.resolve(process.env.MARK_DATA_DIR) : APP_DIR;
export const CACHE_DIR = path.join(DATA_DIR, '.cache');
