/**
 * Desktop shell for Song Space. Loads app/index.html from disk: no server, no network.
 *
 * Two things a browser did for the web version are done here instead:
 *  - camera and microphone are allowed without a prompt (this app is the only page there is);
 *  - "Another window" (getDisplayMedia) opens our own picker, then captures that window's
 *    picture together with the sound playing on this computer.
 *
 *   npm start        run in a window
 *   npm run smoke    load hidden, check it booted and that capture works, exit
 */
const { app, BrowserWindow, session, desktopCapturer, ipcMain } = require('electron');
const path = require('node:path');

const smoke = process.argv.includes('--smoke');
// Smoke only: 'first' picks the first screen without the dialog, 'picker' opens the dialog and
// clicks a screen in it, 'cancel' answers as if the dialog had been dismissed.
const smokePick = process.env.SMOKE_PICK || 'first';

let mainWin = null;

// The picker's "Sound only" choice, and whether the capture now running is one.
const SOUND_ONLY = 'sound-only';
let soundOnly = false;
ipcMain.handle('capture:soundOnly', () => soundOnly);

/** Show the source picker over the main window. Resolves with a source id, or null if dismissed. */
function pickSource(sources) {
  return new Promise((resolve) => {
    const picker = new BrowserWindow({
      parent: mainWin,
      modal: true,
      width: 760,
      height: 560,
      minWidth: 420,
      minHeight: 360,
      show: false,
      title: 'Choose a window',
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
      if (event.sender === picker.webContents) finish(typeof id === 'string' ? id : null);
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

function createWindow() {
  mainWin = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: !smoke || !!process.env.SMOKE_SHOW,
    backgroundColor: '#000000',
    title: 'Song Space',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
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
  });

  if (smoke) {
    const problems = [];
    win.webContents.on('console-message', (event) => {
      if (event.level === 'error') problems.push(event.message);
    });
    win.webContents.on('did-fail-load', (_e, code, description) => problems.push(`load failed: ${code} ${description}`));
    win.webContents.once('did-finish-load', async () => {
      if (process.env.SMOKE_FLOW) {
        // Press the app's own "Another window" button and look at what actually arrives.
        try {
          await new Promise((r) => setTimeout(r, 1500));
          await win.webContents.executeJavaScript(`document.getElementById('tabBtn').click()`, true);
          await new Promise((r) => setTimeout(r, Number(process.env.SMOKE_FLOW) > 1 ? Number(process.env.SMOKE_FLOW) : 6000));
          const flow = await win.webContents.executeJavaScript(`(() => {
            const out = { source, toast: document.getElementById('msg')?.textContent || '', app: { points: points.length, chirps, floor: Math.round(floor), level: Math.round(cur.lvl), on: cur.on, monitor: monitor?.gain.value } };
            out.said = window.__said || [];
            out.tracks = tabStream ? tabStream.getTracks().map((t) => ({ kind: t.kind, label: t.label, state: t.readyState, muted: t.muted })) : null;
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
              bridge: typeof window.desktopCapture?.soundOnly,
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

  win.loadFile(path.join(__dirname, '..', 'app', 'index.html'));
}

app.whenReady().then(() => {
  const ses = session.defaultSession;

  // Offline by construction: refuse any request that is not a local file or in-page data.
  ses.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: !/^(file|blob|data|devtools|chrome-extension):/.test(details.url) });
  });

  // Camera, microphone and screen capture are what the app is for; nothing else is granted.
  const allowed = new Set(['media', 'display-capture', 'fullscreen']);
  ses.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  // "Another window": our picker, then that window's picture plus the computer's sound.
  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    // An answer with no video rejects the page's request (it sees AbortError and says
    // "No window was chosen"). Electron also throws here once it has rejected; that is expected.
    const deny = () => {
      try {
        callback({});
      } catch (_) {}
    };
    let chosen = null;
    try {
      const all = await desktopCapturer.getSources({
        types: ['window', 'screen'],
        thumbnailSize: { width: 320, height: 200 },
      });
      const own = mainWin ? mainWin.getMediaSourceId() : '';
      // Leave out this window, and overlays and widgets nobody would want to watch.
      const sources = all.filter((s) => s.id !== own && !/\.ini$|GeForce Overlay/i.test(s.name));
      let id;
      if (smoke && smokePick === 'sound') id = SOUND_ONLY;
      else
      if (smoke && smokePick === 'picker') {
        // Open the real picker and click its first screen tile, as a person would.
        const picking = pickSource(sources);
        setTimeout(() => {
          const picker = BrowserWindow.getAllWindows().find((w) => w !== mainWin);
          picker?.webContents
            .executeJavaScript(`(() => { const n = document.querySelectorAll('button.src').length; document.querySelector(({ sound: '#sound', windows: '#windows button.src' })[${JSON.stringify(process.env.SMOKE_TILE || "screens")}] || '#screens button.src')?.click(); return n; })()`)
            .then((n) => console.log(`PICKER tiles=${n}`));
        }, 1500);
        id = await picking;
      } else if (smoke && smokePick.startsWith('window')) {
        // 'window' = the first window; 'window:text' = the first window whose title contains text.
        const want = smokePick.slice(7).toLowerCase();
        console.log(`SOURCES ${JSON.stringify(sources.map((s) => s.id.split(':')[0] + ' ' + s.name))}`);
        id = sources.find((s) => s.id.startsWith('window:') && s.name.toLowerCase().includes(want))?.id;
      } else if (smoke) id = smokePick === 'cancel' ? null : (sources.find((s) => s.id.startsWith('screen:')) || sources[0])?.id;
      else id = await pickSource(sources);
      // Sound only: the request still needs a picture, so hand over a screen; the page drops it
      // straight away (it asks desktopCapture.soundOnly()).
      soundOnly = id === SOUND_ONLY;
      chosen = soundOnly ? all.find((s) => s.id.startsWith('screen:')) || null : sources.find((s) => s.id === id) || null;
    } catch (e) {
      console.error('listing windows failed', e);
    }
    if (!chosen) return deny();
    // 'loopback' is everything playing on this computer (Windows has no per-window sound capture).
    callback({ video: chosen, audio: 'loopback' });
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
