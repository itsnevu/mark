# desktop/

- `admin.html`: the Settings editor page, served at `/edit` (used by the desktop app and `npm start`).
- `overlay.ps1`, `fetch-webview2.ps1`, `install-autostart.ps1`: the **legacy** overlay built on
  PowerShell + WinForms + WebView2, kept for people who run from source without Electron.
  The desktop app (`electron/`) replaces it.

## Legacy overlay

```powershell
npm start            # terminal 1: server on 127.0.0.1:7777
npm run overlay      # terminal 2: overlay
```

On first run it downloads the WebView2 1.0.2903.40 DLLs from NuGet into `desktop/lib/`
(git-ignored). It needs the WebView2 Runtime:
<https://go.microsoft.com/fwlink/p/?LinkId=2124703>

Hotkeys: `Ctrl+Alt+P` always on top, `Ctrl+Alt+H` hide, `Ctrl+Alt+Plus/Minus` opacity,
`Ctrl+Alt+R` reload. Right-click the text for a menu. Position and opacity are saved in
`.cache/overlay.json`.

Autostart (overlay only; start the server yourself):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File desktop/install-autostart.ps1             # install
powershell -NoProfile -ExecutionPolicy Bypass -File desktop/install-autostart.ps1 -Uninstall  # remove
```

Limitations: the color-key transparency passes clicks through the gaps between letters,
and `Win+D` hides the overlay because it is a normal window.
