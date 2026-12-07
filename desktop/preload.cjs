const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fuzzDesktop', {
  ensureAccountData: (user) => ipcRenderer.invoke('fuzz:ensure-account-data', user),
});
