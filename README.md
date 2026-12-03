# pulse-card

Dashboard lokal **satu halaman**: kartu harga kripto (BTC, ETH, SOL, …) plus
kurs **USD** dan **IDR**, perubahan 24 jam, dan sparkline 60 titik.
Data ditarik dari **CoinGecko public API** oleh server, bukan oleh browser —
jadi tidak ada masalah CORS.

## Prinsip

- **Node.js 20+, ESM, ZERO dependency.** Hanya `node:http`, `node:fs`,
  `node:child_process`, dan `fetch` global. Tanpa Express, bundler, React, DB.
- Semua jalan di **localhost:7777**. Tanpa auth, tanpa Docker, tanpa TLS.
- Browser **tidak pernah** memanggil CoinGecko langsung. Browser hanya baca
  `GET /api/stream` (SSE) + `GET /api/snapshot` buat load awal.

## Jalankan

```bash
./install.sh     # cek Node 20+ & siapkan folder (opsional, tanpa unduhan)
npm start        # nyalakan server + buka browser otomatis
```

Buka manual kalau perlu: <http://localhost:7777>

Mau tanpa buka browser otomatis: `NO_OPEN=1 npm start`.

## Alur data

- `npm start` menyalakan server; fetch pertama langsung jalan, lalu tiap **15 detik**.
- Snapshot terakhir yang berhasil disimpan ke `.cache/last.json`.
- **Fetch gagal / wifi putus:** kartu tetap menampilkan data cache terakhir dengan
  label kuning `STALE · 2m lalu`. Online lagi → pulih otomatis dalam 1 tick.

## Endpoint

| Endpoint | Guna |
| --- | --- |
| `GET /api/snapshot?watch=BTC,ETH` | state sekarang (JSON) buat load awal |
| `GET /api/stream?watch=BTC,ETH` | aliran update realtime (SSE), **difilter per koneksi** |
| `GET /api/catalog` | daftar aset yang bisa dipilih |
| `GET /api/refresh` | paksa satu tick fetch (dipakai tombol R) |

## Pilih aset

Tombol `+` di header buka panel pilih. Pilihan disimpan di browser
(localStorage `pulse.watch`), maksimal 8, dan tiap tab punya watchlist sendiri.
Tombol `×` di kartu buat ngelepas; kartu terakhir nggak bisa dihapus.

## Keyboard

- `R` — refresh manual
- `S` — sembunyikan/tampilkan angka (blur)

## Konfigurasi (opsional)

Semua lewat env var, lihat `.env.example`. Node 20 bisa load `.env` sendiri:

```bash
node --env-file=.env src/server.js
```

`PORT`, `HOST`, `TICK_MS` (interval polling), `STALE_MS` (ambang stale), `NO_OPEN`.

## Struktur

```
package.json
README.md
install.sh
.env.example
src/
  server.js      # HTTP + SSE, polling, cache, buka browser
  providers.js   # 1 request CoinGecko buat seluruh katalog
  catalog.js     # daftar aset + default watchlist
  cache.js       # baca/tulis .cache/last.json (atomik)
public/
  index.html
  card.css
  card.js
```
