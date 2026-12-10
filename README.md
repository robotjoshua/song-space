# Song Space (desktop)

The single-file Song Space web app in its own window. The app itself runs with no server and no network;
only the optional YouTube window goes online.

**Try it in your browser:** https://robotjoshua.github.io/song-space/ (the web version, republished from
`app/` on every push to `main`; everything except the built-in YouTube window works there).

```bash
npm install
npm start          # run in a window
npm run smoke      # load hidden, check it booted and that capture works, exit
npm run dist       # Windows installer + portable exe into release/
npm run dist:dir   # unpacked app only (faster)
```

## Layout

| Path | What |
| --- | --- |
| `app/index.html` | The whole app. Copied from `Downloads\Code & Data\song-space-studio.html` on 2026-11-11, with the edits below. |
| `app/fonts/` | Instrument Sans 400 / 500 / 600 (SIL Open Font License), so nothing loads from Google Fonts. |
| `electron/main.cjs` | The windows, permissions, the picker's choices and the capture handler. Blocks every network request from the app's own session. |
| `electron/picker.html`, `picker-preload.cjs` | The "Choose what to listen to" dialog. |
| `electron/youtube-inject.js`, `player-preload.cjs` | Run inside the YouTube window and send its video and sound to the app. |
| `electron/preload.cjs` | The app page's bridge: open the picker, carry the YouTube link's signalling. |
| `build/icon.*` | The app icon. |
| `scripts/copy-fonts.mjs` | Refreshes `app/fonts/` from `node_modules` (`npm run fonts`). |

## What differs from the browser version

- **"Browser tab" is now "YouTube / sound".** It opens a picker with four kinds of choice:
  - **YouTube, with its live video**: paste a link, type a search, or leave the box empty to browse.
    YouTube opens in a Song Space window of its own. Whatever video plays there shows in Song Space, and
    Song Space hears that video only, not the rest of the computer. It keeps working with the YouTube
    window behind Song Space. You control playback (and skip adverts) in the YouTube window; closing it
    stops the source.
  - **Sound only**: everything playing on this computer, no picture. For a music player, or a browser
    you want to keep using; the window can be minimized.
  - **A window**: that same computer-wide sound plus the window's picture. A minimized window is not
    listed (Windows cannot capture one).
  - **The whole screen**: computer-wide sound plus the screen.

  For the last three, Windows cannot capture one window's sound on its own, so mute anything you don't
  want in the cloud. To stop any of them, choose another source.
- **Camera and microphone** start without a browser prompt. If they are blocked, check Windows Settings →
  Privacy & security → Camera / Microphone → "Let desktop apps access".
- **Recordings and snapshots** open the normal Save dialog.
- **Saved looks and filter presets** live in this app's own storage, separate from any browser.
- Messages that told you to use Chrome were reworded.

## How the YouTube source works

The YouTube window is an ordinary browser window with its own session (cookies and sign-in are kept there,
apart from the app). It may only navigate within YouTube and Google's sign-in and consent pages. A small
script (`youtube-inject.js`) draws the playing `<video>` onto a 1280×720 canvas 30 times a second, takes the
video's own audio track, and sends both to the app over a WebRTC link between the two windows on this
machine. The page is not altered and playback is not rerouted, so you hear it as normal. Videos that
YouTube protects with DRM (rentals, some films) cannot be read this way.

## Checks

```bash
npm run smoke                                   # screen capture
SMOKE_PICK=cancel npm run smoke                 # the picker dismissed
SMOKE_FLOW=8000 SMOKE_PICK=sound npm run smoke  # press the app's button, pick Sound only, report what arrived
SMOKE_FLOW=20000 SMOKE_PICK=youtube:<link> npm run smoke   # the same through the YouTube window (goes online)
SMOKE_FLOW=8000 SMOKE_PICK=picker SMOKE_TILE=youtube npm run smoke   # the real picker, clicking Open YouTube
```
