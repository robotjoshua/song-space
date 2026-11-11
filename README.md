# Song Space (desktop)

The single-file Song Space web app in its own window. No server and no network.

```bash
npm install
npm start          # run in a window
npm run smoke      # load hidden, check it booted and that window capture works, exit
npm run dist       # Windows installer + portable exe into release/
npm run dist:dir   # unpacked app only (faster)
```

## Layout

| Path | What |
| --- | --- |
| `app/index.html` | The whole app. Copied from `Downloads\Code & Data\song-space-studio.html` on 2026-11-11, with the edits below. |
| `app/fonts/` | Instrument Sans 400 / 500 / 600 (SIL Open Font License), so nothing loads from Google Fonts. |
| `electron/main.cjs` | The window, permissions and the capture handler. Blocks every network request. |
| `electron/picker.html`, `picker-preload.cjs` | The "Choose a window" dialog. |
| `scripts/copy-fonts.mjs` | Refreshes `app/fonts/` from `node_modules` (`npm run fonts`). |

## What differs from the browser version

- **"Browser tab" is now "Computer sound".** It opens a picker with three kinds of choice:
  - **Sound only**: everything playing on this computer, no picture. Use this for YouTube or a music
    player; the window can be minimized or on another desktop.
  - **A window**: the same sound plus that window's picture. A minimized window is not listed (Windows
    cannot capture one), and a browser that is completely covered may stop updating its picture.
  - **The whole screen**: the same sound plus the screen.

  Windows cannot capture one window's sound on its own, so mute anything you don't want in the cloud. To
  stop, choose another source.
- **Camera and microphone** start without a browser prompt. If they are blocked, check Windows Settings →
  Privacy & security → Camera / Microphone → "Let desktop apps access".
- **Recordings and snapshots** open the normal Save dialog.
- **Saved looks and filter presets** live in this app's own storage, separate from any browser.
- Messages that told you to use Chrome were reworded.

`SMOKE_PICK=cancel npm run smoke` checks the path where the picker is dismissed.
