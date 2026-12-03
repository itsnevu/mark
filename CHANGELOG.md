# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-04

### Added
- Settings window redesigned: watchlist, controls, and live preview columns with a custom title bar.
- Token picker grouped by category, up to 8 assets; watchlist stored in the config and shared by every window.
- One CoinGecko request per tick for the whole catalog (`coins/markets`); logos cached from its image URLs.
- Display currency: USD, IDR, EUR, JPY, GBP, SGD, AUD, with rates from frankfurter.app (cached, with an estimated fallback).
- Price alerts with an alarm sound, notifications, quiet hours, snooze, and an alarm row on the overlay. Thresholds are always in USD.
- Optional spoken alerts through Windows voices.
- Auto-hide while another app is fullscreen, with an allow list.
- Wallpaper generator and an ambilight edge glow (both off by default).
- Feature switches, plus "Pause everything" (`Ctrl+Alt+Q`).
- Auto-update from GitHub Releases.
- Windows desktop app (Electron): per-user NSIS installer and a portable build.
- Tray icon with show overlay, Settings, start with Windows, and quit.
- Frameless transparent overlay: draggable, remembers its position, stays on screen.
- Global hotkeys: hide, always on top, click-through, Settings, opacity, reload.
- Settings editor (`/edit`) with live preview, presets, and drag-and-drop asset order.
- `config.json` validated by the server, with a last-known-good backup, pushed to every window in real time over SSE.
- Token logos from CoinGecko with a local cache and initials fallback; optional local logos.
- Watchlist changes sync instantly across the overlay, dashboard, and editor preview.
- Catalog of 71 tokens.
- Self-hosted Figtree and Geist Mono fonts.
- Server runs inside the app process on a random `127.0.0.1` port.
- Data, logs (rotated, 3 files), and settings in `%APPDATA%\Mark`.

[Unreleased]: https://github.com/itsnevu/mark/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/itsnevu/mark/releases/tag/v1.0.0
