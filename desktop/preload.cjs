const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fuzzDesktop', {
  ensureAccountData: (user) => ipcRenderer.invoke('fuzz:ensure-account-data', user),
  isGameInstalled: (gameId) => ipcRenderer.invoke('fuzz:is-game-installed', gameId),
  installGame: (game) => ipcRenderer.invoke('fuzz:install-game', game),
  setGamePlayerActive: (active) => ipcRenderer.invoke('fuzz:set-game-player-active', active),
  onBreakMenuToggle: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('fuzz:toggle-break-menu', listener);
    return () => ipcRenderer.removeListener('fuzz:toggle-break-menu', listener);
  },
  onBreakMenuShortcutError: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('fuzz:break-menu-shortcut-error', listener);
    return () => ipcRenderer.removeListener('fuzz:break-menu-shortcut-error', listener);
  },
});
