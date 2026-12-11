# Mark

Crypto prices floating right on your Windows desktop: small transparent text over your
wallpaper, no window, no browser. Mark the prices you care about, right on your desktop.

[**⬇ Download for Windows**](https://github.com/itsnevu/mark/releases/latest)

Windows 10/11 · x64 · ~110 MB · requires internet · [SHA256](https://github.com/itsnevu/mark/releases/latest/download/SHA256SUMS.txt)

<!-- docs/overlay.png and docs/editor.png: replace with screenshots of your own desktop any time (about 900 px wide). -->
![Mark overlay on a wallpaper](docs/overlay.png)

## Install

1. Download `Mark-<version>-x64.exe` from the [Releases page](https://github.com/itsnevu/mark/releases/latest).
   Prefer not to install? Use `Mark-<version>-x64-portable.exe`.
2. Run it. It installs per-user, needs no admin rights, and starts right away.
3. If **Windows protected your PC** (SmartScreen) appears, click **More info** → **Run anyway**.
   This happens because the build is not code-signed (see [Security notes](#security-notes)).

## Uninstall

**Settings → Apps → Installed apps → Mark → Uninstall.**
Autostart is removed too. Your settings in `%APPDATA%\Mark` are kept on purpose;
delete that folder for a fully clean removal.

## Usage

**Tray:** left-click the icon to show or hide the overlay. Right-click it for Settings,
Start with Windows, and Quit. Closing the overlay does not quit the app.

**Overlay:** drag the price text to move it (the position is remembered). Right-click it
for always-on-top, click-through, opacity, and reset position. Hover the overlay to reveal
`+` (add an asset) and `×` (remove one).

| Hotkey | Action |
| --- | --- |
| `Ctrl+Alt+H` | hide / show the overlay |
| `Ctrl+Alt+P` | always on top |
| `Ctrl+Alt+T` | click-through (clicks pass to the desktop) |
| `Ctrl+Alt+E` | open Settings |
| `Ctrl+Alt+Plus` / `Ctrl+Alt+Minus` | opacity |
| `Ctrl+Alt+R` | reload the overlay |
| `Ctrl+Alt+Q` | pause / resume every optional feature |

**Settings editor:** watchlist (up to 8 assets), font, spacing, colors, logos, currency,
layout, and every feature switch. The overlay updates instantly and changes save on their own
after a short pause (`Ctrl+S` saves right away).

**Portfolio:** in Settings → Portfolio, enter how much of each asset you hold and, if you like,
your average buy price in USD. Switch on **Show total on the overlay** for one extra item with the
total value, its change, and profit / loss. **Hide amounts** leaves only the percentages, which is
handy while sharing your screen. Holdings are stored in your settings file and never leave this PC.

**Percent change:** choose whether the percentage covers the last hour, 24 hours, or 7 days
(Settings → Display). **Flash when a price moves** tints a price for a moment on every tick.

**Alerts:** add rules such as "BTC down 5% in 5 minutes" or "ETH below $1,600". An alarm rings
until you press **Stop** (or for 5 minutes at most), shows a notification, and keeps working
while the overlay is hidden. Thresholds are always in USD, whatever display currency you pick.
Settings → Alerts lists the alerts that fired recently, including silent ones.

**Other features** (each can be switched off, which also stops its background work): auto-hide
during fullscreen apps, spoken alerts, a generated price wallpaper, an ambilight edge glow, and
automatic updates.

![Settings editor](docs/editor.png)

## How it works

The app runs a tiny server on `127.0.0.1` (random port, reachable only from this computer).
It fetches prices from CoinGecko every 15 seconds and streams them to the overlay over SSE.
Settings, the price cache, logos, and logs live in `%APPDATA%\Mark`.

## Security notes

Builds are **not code-signed**, so SmartScreen will warn you. Before running a download,
compare its hash with `SHA256SUMS.txt` from the same Release:

```powershell
Get-FileHash .\Mark-1.0.0-x64.exe -Algorithm SHA256
```

The hash must match that file's line in `SHA256SUMS.txt` exactly.

Mark updates itself from this repository's Releases. Because builds are unsigned,
SmartScreen may warn again after an update.
To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Credits

Price data and logos come from [CoinGecko](https://www.coingecko.com/) (free public API).
The free API is rate-limited to roughly **10–30 requests per minute**. Mark makes one
request every 15 seconds. If you hit the limit, the overlay keeps showing the last prices
marked as stale and recovers on its own.

Fonts: [Figtree](https://github.com/erikdkennedy/figtree) and
[Geist Mono](https://github.com/vercel/geist-font), bundled under the SIL Open Font License 1.1.

## Build

[![build](https://github.com/itsnevu/mark/actions/workflows/build.yml/badge.svg)](https://github.com/itsnevu/mark/actions/workflows/build.yml)

```bash
npm ci
npm run desktop   # run the app from source
npm run dist      # installer + portable into release/
npm start         # server only, at http://localhost:7777
```

Contributing guide: [CONTRIBUTING.md](CONTRIBUTING.md). Version history: [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) © 2026 Navy Gibran
