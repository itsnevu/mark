# Contributing

Thanks for helping out.

## Dev setup

You need Windows 10/11 and Node.js 20+.

```bash
git clone https://github.com/itsnevu/mark.git
cd mark
npm ci
npm run desktop   # the Electron app from source
npm start         # or just the server at http://localhost:7777 (+ /edit)
```

Layout:

| Folder | Contents |
| --- | --- |
| `src/` | local server, CoinGecko provider, catalog, config, logos (zero dependencies) |
| `public/` | dashboard, overlay mode (`?embed=1`), editor scripts and styles, fonts |
| `electron/` | main process, preloads, tray, windows |
| `desktop/` | settings page and the legacy PowerShell overlay (`npm run overlay`) |
| `build/` | icon and NSIS installer script |

The app runtime has **no npm dependencies**. Electron and electron-builder are
devDependencies only. Please open an issue before proposing a runtime dependency.

## Pull requests

- **One PR, one feature or fix.** PRs that mix several things will be asked to split.
- **`npm run lint` must pass** before you open a PR. CI runs it too.
- User-visible changes get an entry under `[Unreleased]` in `CHANGELOG.md`.
- UI text is in English.
- Explain how you tested it, with screenshots if the look changed.
- Never commit `mark.config.json`, `.cache/`, `release/`, `node_modules/`, or downloaded logos.

## Releasing (maintainers)

1. Bump `version` in `package.json` and move the CHANGELOG entries to the new version.
2. `git tag v1.2.3 && git push origin v1.2.3`
3. The `build` workflow publishes the installer, portable build, and `SHA256SUMS.txt` to a GitHub Release.
