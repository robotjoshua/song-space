/**
 * Desktop shell for Song Space. The app itself (app/index.html) loads from disk and is offline.
 *
 * What a browser did for the web version is done here instead:
 *  - camera and microphone are allowed without a prompt (this app is the only page there is);
 *  - "Computer sound" opens our own picker (picker.html) with four kinds of choice:
 *      YouTube      a YouTube window of our own; its video and its sound alone come straight
 *                   into Song Space (youtube-inject.js, sent over a local WebRTC link)
 *      Sound only   everything playing on this computer, no picture
 *      A window     that window's picture + everything playing on this computer
 *      The screen   the screen + everything playing on this computer
 *
 * The YouTube window is the only part that uses the internet, and it has its own separate
 * session; the app's own session still refuses every network request.
 *
 *   npm start        run in a window
 *   npm run smoke    load hidden, check it booted and that capture works, exit
 *   Smoke options (environment): SMOKE_PICK = first | cancel | sound | picker | window[:title text]
 *   | youtube:<link>, SMOKE_TILE = sound | windows | screens | youtube (with picker),
 *   SMOKE_FLOW = <ms> to press the app's own button and report what arrived, SMOKE_SHOW = 1 to
 *   show the window.
 */
const { app, BrowserWindow, session, desktopCapturer, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const smoke = process.argv.includes('--smoke');
const smokePick = process.env.SMOKE_PICK || 'first';

// The YouTube link runs between two of our own windows on this machine: use plain local addresses.
// Occlusion tracking would freeze the YouTube picture whenever Song Space covers that window.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns,CalculateNativeWinOcclusion');

let mainWin = null;
let playerWin = null;
const SOUND_ONLY = 'sound-only';
const ICON = path.join(__dirname, '..', 'build', 'icon.ico');

// ------------------------------------------------------------------ the picker
/** Show the picker over the main window. Resolves with a choice id, or null if dismissed. */
function pickSource(sources) {
  return new Promise((resolve) => {
    const picker = new BrowserWindow({
      parent: mainWin,
      modal: true,
      width: 760,
      height: 640,
      minWidth: 420,
      minHeight: 360,
      show: false,
      title: 'Choose what to listen to',
      icon: ICON,
      autoHideMenuBar: true,
      minimizable: false,
      maximizable: false,
      backgroundColor: '#000000',
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        preload: path.join(__dirname, 'picker-preload.cjs'),
      },
    });
    picker.removeMenu();

    let settled = false;
    const finish = (id) => {
      if (settled) return;
      settled = true;
      ipcMain.removeListener('picker:choose', onChoose);
      if (!picker.isDestroyed()) picker.close();
      resolve(id);
    };
    const onChoose = (event, id) => {
      if (event.sender === picker.webContents) finish(typeof id === 'string' ? id.slice(0, 2000) : null);
    };
    ipcMain.on('picker:choose', onChoose);
    picker.on('closed', () => finish(null));

    picker.webContents.once('did-finish-load', () => {
      picker.webContents.send(
        'picker:sources',
        sources.map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.id.startsWith('screen:') ? 'screen' : 'window',
          thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
        })),
      );
      picker.show();
    });
    picker.loadFile(path.join(__dirname, 'picker.html'));
  });
}

/** Ask (or, in a smoke run, decide) what to capture. */
async function decide() {
  const all = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 320, height: 200 } });
  const own = [mainWin, playerWin].filter(Boolean).map((w) => w.getMediaSourceId());
  // Leave out our own windows, and overlays and widgets nobody would want to watch.
  const sources = all.filter((s) => !own.includes(s.id) && !/\.ini$|GeForce Overlay/i.test(s.name));
  const firstScreen = all.find((s) => s.id.startsWith('screen:')) || null;

  let id;
  if (!smoke) id = await pickSource(sources);
  else if (smokePick === 'cancel') id = null;
  else if (smokePick === 'sound') id = SOUND_ONLY;
  else if (smokePick.startsWith('youtube:')) id = smokePick;
  else if (smokePick === 'picker') {
    // Open the real picker and click one of its buttons, as a person would.
    const picking = pickSource(sources);
    setTimeout(() => {
      const picker = BrowserWindow.getAllWindows().find((w) => w !== mainWin && w !== playerWin);
      const sel = { sound: '#sound', windows: '#windows button.src', youtube: '#ytGo' }[process.env.SMOKE_TILE] || '#screens button.src';
      picker?.webContents
        .executeJavaScript(`(() => { const n = document.querySelectorAll('button').length; document.querySelector(${JSON.stringify(sel)})?.click(); return n; })()`)
        .then((n) => console.log(`PICKER buttons=${n}`));
    }, 1500);
    id = await picking;
  } else if (smokePick.startsWith('window')) {
    const want = smokePick.slice(7).toLowerCase();
    console.log(`SOURCES ${JSON.stringify(sources.map((s) => s.id.split(':')[0] + ' ' + s.name))}`);
    id = sources.find((s) => s.id.startsWith('window:') && s.name.toLowerCase().includes(want))?.id;
  } else id = (firstScreen || sources[0])?.id;

  if (!id) return { kind: 'cancel' };
  if (id.startsWith('youtube:')) return { kind: 'youtube', url: youtubeUrl(id.slice(8)) };
  // Sound only: the capture still needs a picture, so hand over a screen; the page drops it at once.
  if (id === SOUND_ONLY) return firstScreen ? { kind: 'sound', source: firstScreen } : { kind: 'cancel' };
  const source = all.find((s) => s.id === id);
  return source ? { kind: 'source', source } : { kind: 'cancel' };
}

// ------------------------------------------------------------------ the YouTube window
const YT_HOST = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i;
const YT_HELPERS = /(^|\.)(google\.com|youtube\.com|youtu\.be|youtube-nocookie\.com)$/i; // sign-in and consent pages

/** A pasted link, a bare video address, search words, or nothing (the YouTube home page). */
function youtubeUrl(text) {
  text = String(text || '').trim();
  if (!text) return 'https://www.youtube.com/';
  try {
    const u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (YT_HOST.test(u.hostname)) { u.protocol = 'https:'; return u.href; }
  } catch (_) { /* not a link: search for it */ }
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(text)}`;
}
const allowedNav = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && YT_HELPERS.test(u.hostname); } catch (_) { return false; } };

function openPlayer(url) {
  if (playerWin) {
    playerWin.loadURL(url);
    if (!smoke) { playerWin.show(); playerWin.focus(); }
    return;
  }
  const ses = session.fromPartition('persist:songspace-youtube');
  // Present as the Chrome this window is built on. With "Electron/x" (or this app's name) in the user agent,
  // YouTube stops topping up the video buffer after a minute or two and playback stalls; as plain Chrome
  // it keeps about two minutes buffered ahead.
  ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|song-space|Song Space)\/\S+/gi, ''));
  ses.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'fullscreen'));
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen');

  playerWin = new BrowserWindow({
    width: 1000,
    height: 640,
    minWidth: 480,
    minHeight: 320,
    show: !smoke,
    title: 'Song Space · YouTube',
    icon: ICON,
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    webPreferences: {
      session: ses,
      preload: path.join(__dirname, 'player-preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // keep playing and sending frames when Song Space is in front
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  const win = playerWin;
  const inject = fs.readFileSync(path.join(__dirname, 'youtube-inject.js'), 'utf8');
  const run = () => { if (!win.isDestroyed()) win.webContents.executeJavaScript(inject).catch(() => {}); };
  win.webContents.on('did-finish-load', run);
  win.webContents.on('did-navigate-in-page', run);
  win.webContents.on('will-navigate', (event, to) => { if (!allowedNav(to)) event.preventDefault(); });
  win.webContents.setWindowOpenHandler(({ url: to }) => {
    if (allowedNav(to)) win.loadURL(to);
    return { action: 'deny' };
  });
  win.on('page-title-updated', (event) => event.preventDefault());
  win.on('closed', () => {
    playerWin = null;
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('rtc', { type: 'closed' });
  });
  win.loadURL(url);
}

// Signalling for the local link, relayed between the two windows. Only known fields pass.
const clean = (m) => {
  if (!m || typeof m.type !== 'string') return null;
  const out = { type: m.type.slice(0, 20) };
  if (typeof m.sdp === 'string') out.sdp = m.sdp.slice(0, 200000);
  if (m.candidate && typeof m.candidate === 'object') {
    out.candidate = { candidate: String(m.candidate.candidate || ''), sdpMid: m.candidate.sdpMid ?? null, sdpMLineIndex: m.candidate.sdpMLineIndex ?? null };
  }
  return out;
};
ipcMain.on('rtc:fromApp', (event, m) => {
  if (mainWin && event.sender === mainWin.webContents && playerWin && (m = clean(m))) playerWin.webContents.send('rtc', m);
});
ipcMain.on('rtc:fromPlayer', (event, m) => {
  if (playerWin && event.sender === playerWin.webContents && mainWin && (m = clean(m))) mainWin.webContents.send('rtc', m);
});

// ------------------------------------------------------------------ the main window
let pending = null; // the choice the page asked for, waiting for its getDisplayMedia call

ipcMain.handle('capture:choose', async (event) => {
  if (!mainWin || event.sender !== mainWin.webContents) return { kind: 'cancel' };
  let choice;
  try { choice = await decide(); } catch (e) { console.error('choosing failed', e); choice = { kind: 'cancel' }; }
  pending = choice.kind === 'sound' || choice.kind === 'source' ? choice : null;
  if (choice.kind === 'youtube') openPlayer(choice.url);
  return { kind: choice.kind };
});

function createWindow() {
  mainWin = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: !smoke || !!process.env.SMOKE_SHOW,
    backgroundColor: '#000000',
    title: 'Song Space',
    icon: ICON,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Keep listening and drawing when the window is behind the one being captured.
      backgroundThrottling: false,
    },
  });
  const win = mainWin;

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('closed', () => {
    mainWin = null;
    if (playerWin) playerWin.destroy();
  });

  if (smoke) runSmoke(win);
  win.loadFile(path.join(__dirname, '..', 'app', 'index.html'));
}

function runSmoke(win) {
  const problems = [];
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') problems.push(event.message);
  });
  win.webContents.on('did-fail-load', (_e, code, description) => problems.push(`load failed: ${code} ${description}`));
  win.webContents.once('did-finish-load', async () => {
    if (process.env.SMOKE_FLOW) {
      // Press the app's own "Computer sound" button and look at what actually arrives.
      try {
        await new Promise((r) => setTimeout(r, 1500));
        await win.webContents.executeJavaScript(`document.getElementById('tabBtn').click()`, true);
        await new Promise((r) => setTimeout(r, Number(process.env.SMOKE_FLOW) > 1 ? Number(process.env.SMOKE_FLOW) : 6000));
        const flow = await win.webContents.executeJavaScript(`(() => {
          const out = { source, app: { points: points.length, chirps, floor: Math.round(floor), level: Math.round(cur.lvl), on: cur.on } };
          out.link = ytPc ? { connection: ytPc.connectionState, ice: ytPc.iceConnectionState } : null;
          out.tracks = tabStream ? tabStream.getTracks().map((t) => ({ kind: t.kind, label: t.label.slice(0, 40), state: t.readyState, muted: t.muted })) : null;
          out.video = { w: camVid.videoWidth, h: camVid.videoHeight, ready: camVid.readyState, paused: camVid.paused };
          try {
            const c = document.createElement('canvas'); c.width = 64; c.height = 36;
            const g = c.getContext('2d'); g.drawImage(camVid, 0, 0, 64, 36);
            const d = g.getImageData(0, 0, 64, 36).data; let sum = 0, min = 255, max = 0;
            for (let i = 0; i < d.length; i += 4) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3; sum += v; if (v < min) min = v; if (v > max) max = v; }
            out.picture = { mean: Math.round(sum / (d.length / 4)), min: Math.round(min), max: Math.round(max) };
          } catch (e) { out.picture = String(e); }
          if (analyser) {
            const f = new Float32Array(analyser.frequencyBinCount); analyser.getFloatFrequencyData(f);
            let peak = -Infinity, at = 0; for (let i = 2; i < f.length; i++) if (f[i] > peak) { peak = f[i]; at = i; }
            out.sound = { peakDb: Math.round(peak), peakHz: Math.round(at * ac.sampleRate / analyser.fftSize), ctx: ac.state };
          }
          return out;
        })()`);
        if (playerWin) {
          flow.player = await playerWin.webContents
            .executeJavaScript(`({ url: location.href.slice(0, 80), state: window.__songSpaceState ? window.__songSpaceState() : 'no script' })`)
            .catch((e) => String(e));
        }
        console.log(`FLOW ${JSON.stringify({ ...flow, problems })}`);
      } catch (e) {
        console.log(`FLOW ${JSON.stringify({ error: String(e), problems })}`);
      }
      app.exit(0);
      return;
    }
    try {
      await new Promise((r) => setTimeout(r, 2000));
      const report = await win.webContents.executeJavaScript(
        `(async () => {
          let capture;
          try {
            const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
            capture = { video: s.getVideoTracks().length, audio: s.getAudioTracks().length };
            s.getTracks().forEach((t) => t.stop());
          } catch (e) { capture = { error: e.name }; }
          await document.fonts.ready;
          return {
            title: document.title,
            secure: window.isSecureContext,
            mediaDevices: !!navigator.mediaDevices,
            recorder: typeof MediaRecorder !== 'undefined',
            canvases: document.querySelectorAll('canvas').length,
            fonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family + ' ' + f.weight),
            tabButton: document.getElementById('tabBtn')?.textContent.trim(),
            bridge: Object.keys(window.desktopCapture || {}).join(','),
            capture,
          };
        })()`,
        true,
      );
      console.log(`SMOKE ${JSON.stringify({ ...report, problems })}`);
      const captureOk = smokePick === 'cancel' ? !!report.capture.error : report.capture.video === 1 && report.capture.audio === 1;
      app.exit(report.secure && report.mediaDevices && report.fonts.length > 0 && captureOk && problems.length === 0 ? 0 : 1);
    } catch (e) {
      console.log(`SMOKE ${JSON.stringify({ error: String(e), problems })}`);
      app.exit(1);
    }
  });
}

app.whenReady().then(() => {
  const ses = session.defaultSession;

  // The app itself is offline by construction: refuse any request that is not a local file or
  // in-page data. (The YouTube window has its own session and is not affected.)
  ses.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: !/^(file|blob|data|devtools|chrome-extension):/.test(details.url) });
  });

  // Camera, microphone and screen capture are what the app is for; nothing else is granted.
  const allowed = new Set(['media', 'display-capture', 'fullscreen']);
  ses.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    // An answer with no video rejects the page's request. Electron also throws here once it has
    // rejected; that is expected.
    const deny = () => { try { callback({}); } catch (_) {} };
    let choice = pending;
    pending = null;
    if (!choice) {
      try { choice = await decide(); } catch (e) { console.error('choosing failed', e); }
    }
    if (!choice || !choice.source) return deny();
    // 'loopback' is everything playing on this computer (Windows has no per-window sound capture).
    callback({ video: choice.source, audio: 'loopback' });
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
