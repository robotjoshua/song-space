// Bridge for the source picker: receive the list, send back one id (or null to cancel).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('picker', {
  onSources: (handler) => ipcRenderer.on('picker:sources', (_event, sources) => handler(sources)),
  choose: (id) => ipcRenderer.send('picker:choose', id),
});
