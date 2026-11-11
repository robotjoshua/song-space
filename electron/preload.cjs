// Bridge for the app page: ask what to capture, and carry the YouTube link's signalling.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopCapture', {
  /** Opens the picker. Resolves { kind: 'cancel' | 'sound' | 'source' | 'youtube' }. */
  choose: () => ipcRenderer.invoke('capture:choose'),
  signal: (message) => ipcRenderer.send('rtc:fromApp', message),
  onSignal: (handler) => ipcRenderer.on('rtc', (_event, message) => handler(message)),
});
