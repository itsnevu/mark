<div align="center">

<img src="build/icon-256.png" alt="Mark logo" width="96" height="96">

# Mark

**Live crypto prices on your Windows desktop.**<br>
A lightweight, transparent overlay that sits on your wallpaper: no window to manage, no browser tab to keep open.

[![Build](https://github.com/itsnevu/mark/actions/workflows/build.yml/badge.svg)](https://github.com/itsnevu/mark/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform: Windows 10 | 11](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D4.svg)

[**Download for Windows**](https://github.com/itsnevu/mark/releases/latest) ·
[Changelog](CHANGELOG.md) ·
[Report a bug](https://github.com/itsnevu/mark/issues/new/choose)

</div>

<!-- docs/overlay.png and docs/editor.png: replace with screenshots of your own desktop any time (about 900 px wide). -->
![Mark overlay on a desktop wallpaper](docs/overlay.png)

## Contents

- [Features](#features)
- [Installation](#installation)
- [Usage](#usage)
- [How it works](#how-it-works)
- [Privacy](#privacy)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [Building from source](#building-from-source)
- [Credits](#credits)
- [License](#license)

## Features

| Feature | Description |
| --- | --- |
| **Live overlay** | Track up to 8 assets from the built-in catalog, refreshed every few seconds. |
| **Fully customizable** | Font, spacing, colors, logos, layout, and seven display currencies, with a live preview. |
| **Portfolio** | Total value, change, and profit / loss, plus a mode that hides amounts for screen sharing. |
| **Price alerts** | Price and percent-move rules with an alarm, a notification, and optional spoken alerts. |
| **Wallpaper** | Price cards with 24-hour candles, per monitor or as one picture spanning all monitors. |
| **Unobtrusive** | Hides during fullscreen apps, supports click-through, and responds to global shortcuts. |
| **Local first** | No account. Settings and holdings stay on your PC. |

## Installation

**Requirements:** Windows 10 or 11 (x64), an internet connection, and about 110 MB of disk space.

1. Download `Mark-<version>-x64.exe` from the [latest release](https://github.com/itsnevu/mark/releases/latest).
   To run Mark without installing it, use `Mark-<version>-x64-portable.exe` instead.
2. Run the installer. It installs for the current user, needs no administrator rights, and starts Mark right away.
3. If **Windows protected your PC** (SmartScreen) appears, click **More info**, then **Run anyway**.
   This happens because the build is not code-signed; see [Security](#security) to verify the download first.

### Uninstalling

Open **Settings → Apps → Installed apps → Mark → Uninstall**. Autostart is removed as well.

Your settings in `%APPDATA%\Mark` are kept, so a reinstall picks up where you left off.
Delete that folder for a complete removal.

## Usage

### Tray and overlay

| Where | Action | Result |
| --- | --- | --- |
| Tray icon | Left-click | Show or hide the overlay |
| Tray icon | Right-click | Settings, Start with Windows, Quit |
| Overlay | Drag the price text | Move the overlay; its position is remembered |
| Overlay | Right-click | Always on top, click-through, opacity, reset position |
| Overlay | Hover | `+` adds an asset, `×` removes one |

Closing the overlay does not quit the app. Use **Quit** in the tray menu.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Alt+H` | Show or hide the overlay |
| `Ctrl+Alt+P` | Toggle always on top |
| `Ctrl+Alt+T` | Toggle click-through (clicks pass to the desktop) |
| `Ctrl+Alt+E` | Open Settings |
| `Ctrl+Alt+Plus` / `Ctrl+Alt+Minus` | Increase or decrease opacity |
| `Ctrl+Alt+R` | Reload the overlay |
| `Ctrl+Alt+Q` | Pause or resume all optional features |

### Settings

The Settings editor holds the watchlist, typography, colors, logos, currency, layout, and every
feature switch, with a live preview. The overlay updates instantly, and changes are saved
automatically after a short pause (`Ctrl+S` saves immediately).

Under **Display**, choose whether the percentage change covers the last **hour**, **24 hours**,
or **7 days**, and whether prices **flash** briefly when they move.

![Mark Settings editor](docs/editor.png)

### Portfolio

In **Settings → Portfolio**, enter the amount you hold of each asset and, optionally, your average
buy price in USD.

- **Show total on the overlay** adds an item with the total value, its change, and profit / loss.
- **Hide amounts** shows only percentages, which is useful while sharing your screen.

### Alerts

Create rules such as *"BTC down 5% in 5 minutes"* or *"ETH below $1,600"*. When a rule fires:

- an alarm sounds until you press **Stop** (for 5 minutes at most), and a notification appears;
- alerts keep working while the overlay is hidden;
- quiet hours and snooze silence the sound, but the alert is still recorded.

Thresholds are always in USD, regardless of the display currency. **Settings → Alerts** lists
recently fired alerts, including silent ones.

### Optional features

Each of the following can be switched off in Settings, which also stops its background work:

- Auto-hide while another app is fullscreen, with an allow list
- Spoken alerts using Windows voices
- A generated price wallpaper
- An ambilight glow around the screen edges
- Automatic updates

## How it works

Mark runs a small local server on `127.0.0.1`, on a random port that is reachable only from your
computer. Every 20 seconds it fetches the whole catalog from CoinGecko in a single request, and every
5 seconds it refreshes prices from public exchange tickers (Hyperliquid and Binance). Updates are
streamed to the overlay over Server-Sent Events.

Settings, the price cache, logos, and logs are stored in `%APPDATA%\Mark`.

## Privacy

Mark has no account, no sign-in, and no analytics. It connects only to:

- **Price and logo APIs**: CoinGecko, Hyperliquid, and Binance.
- **Candle data** for the wallpaper cards: public market-data APIs from major exchanges, tried in turn.
- **Exchange rates**: frankfurter.app, for display currencies other than USD.
- **GitHub Releases**: to check for updates, when automatic updates are on.

Your watchlist, holdings, and alert rules are never sent anywhere.

## Security

Releases are **not code-signed**, so Windows SmartScreen will show a warning. Before running a
download, compare its hash with `SHA256SUMS.txt` from the same release:

```powershell
Get-FileHash .\Mark-1.0.0-x64.exe -Algorithm SHA256
```

The output must match that file's line in `SHA256SUMS.txt` exactly.

Mark updates itself from this repository's releases. Because builds are unsigned, SmartScreen may
warn again after an update.

To report a vulnerability, please follow [SECURITY.md](SECURITY.md) rather than opening a public issue.

## Troubleshooting

**Prices are marked as stale.** The free CoinGecko API allows roughly 10–30 requests per minute.
When the limit is reached, Mark keeps showing the last known prices, marks them as stale, and
recovers on its own.

**A keyboard shortcut does nothing.** Another application has probably registered the same
shortcut. Mark notes this in `%APPDATA%\Mark\logs\main.log`.

**The overlay has disappeared.** Press `Ctrl+Alt+H` or left-click the tray icon. With auto-hide on,
the overlay also hides while another app is fullscreen and comes back when you leave it.

For anything else, please [open an issue](https://github.com/itsnevu/mark/issues/new/choose).

## Building from source

Requires Windows 10/11 and Node.js 20 or newer.

```bash
npm ci
npm run desktop   # run the app from source
npm run dist      # build the installer and portable app into release/
npm start         # run only the server, at http://localhost:7777
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout and pull request guidelines.

## Credits

- Price data and logos: [CoinGecko](https://www.coingecko.com/)
- Live prices: [Hyperliquid](https://hyperliquid.xyz/) and [Binance](https://www.binance.com/)
- Exchange rates: [frankfurter.app](https://www.frankfurter.app/)
- Fonts: [Figtree](https://github.com/erikdkennedy/figtree) and
  [Geist Mono](https://github.com/vercel/geist-font), bundled under the SIL Open Font License 1.1

## License

Released under the [MIT License](LICENSE). © 2026 Navy Gibran.
