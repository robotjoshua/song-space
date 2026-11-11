// Lets the page ask whether the capture it was just given is "Sound only".
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopCapture', {
  soundOnly: () => ipcRenderer.invoke('capture:soundOnly'),
});
