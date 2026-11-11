// Bridge for the YouTube window: nothing but the signalling for the local link to Song Space.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('songSpaceBridge', {
  signal: (message) => ipcRenderer.send('rtc:fromPlayer', message),
  onSignal: (handler) => ipcRenderer.on('rtc', (_event, message) => handler(message)),
});
