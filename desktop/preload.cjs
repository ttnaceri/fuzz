const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fuzzDesktop', {
  ensureAccountData: (user) => ipcRenderer.invoke('fuzz:ensure-account-data', user),
  launchGame: (gameId) => ipcRenderer.invoke('fuzz:launch-game', gameId),
  isGameInstalled: (gameId) => ipcRenderer.invoke('fuzz:is-game-installed', gameId),
  installGame: (game) => ipcRenderer.invoke('fuzz:install-game', game),
  closeBreakMenu: () => ipcRenderer.invoke('fuzz:close-break-menu'),
});
