const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fuzzSplash', {
  close: () => ipcRenderer.send('fuzz:splash-close'),
});
