#!/usr/bin/env bash
# install.sh — cek prasyarat & siapkan pulse-card. Tanpa dependency buat diinstall.
set -euo pipefail

cd "$(dirname "$0")"

echo "pulse-card · setup"
echo "──────────────────"

# 1. Cek Node.js 20+
if ! command -v node >/dev/null 2>&1; then
  echo "✗ Node.js tidak ditemukan. Install Node.js 20+ dari https://nodejs.org" >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "✗ Butuh Node.js 20+, terpasang: $(node -v)" >&2
  exit 1
fi
echo "✓ Node.js $(node -v)"

# 2. Siapkan .env kalau belum ada (opsional)
if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  echo "✓ .env dibuat dari .env.example (semua opsional)"
fi

# 3. Siapkan folder cache
mkdir -p .cache
echo "✓ folder .cache siap"

# 4. Tanpa dependency: tidak ada npm install yang perlu dijalankan.
echo "✓ zero dependency — tidak ada paket untuk diunduh"

echo
echo "Selesai. Jalankan:  npm start"
