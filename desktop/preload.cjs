const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fuzzDesktop', {
  getSessionId: () => ipcRenderer.sendSync('fuzz:get-session-id'),
  controlWindow: (action) => ipcRenderer.invoke('fuzz:window-control', action),
  isWindowMaximized: () => ipcRenderer.invoke('fuzz:is-window-maximized'),
  getStartupSetting: () => ipcRenderer.invoke('fuzz:get-startup-setting'),
  setStartupSetting: (enabled) => ipcRenderer.invoke('fuzz:set-startup-setting', enabled),
  getFuzzVisionMode: () => ipcRenderer.invoke('fuzz:get-vision-mode'),
  setFuzzVisionMode: (enabled) => ipcRenderer.invoke('fuzz:set-vision-mode', enabled),
  onWindowState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('fuzz:window-state', listener);
    return () => ipcRenderer.removeListener('fuzz:window-state', listener);
  },
  onFuzzVisionMode: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('fuzz:vision-mode', listener);
    return () => ipcRenderer.removeListener('fuzz:vision-mode', listener);
  },
  setWindowMode: (mode) => ipcRenderer.invoke('fuzz:set-window-mode', mode),
  openGameWindow: (gameId) => ipcRenderer.invoke('fuzz:open-game-window', gameId),
  getGameWindowState: () => ipcRenderer.invoke('fuzz:get-game-window-state'),
  onGameWindowState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('fuzz:game-window-state', listener);
    return () => ipcRenderer.removeListener('fuzz:game-window-state', listener);
  },
  focusLibraryWindow: () => ipcRenderer.invoke('fuzz:focus-library-window'),
  recordRecentGame: (game) => ipcRenderer.invoke('fuzz:record-recent-game', game),
  closeGameWindow: () => ipcRenderer.invoke('fuzz:close-game-window'),
  ensureAccountData: (user) => ipcRenderer.invoke('fuzz:ensure-account-data', user),
  isGameInstalled: (gameId, title) => ipcRenderer.invoke('fuzz:is-game-installed', gameId, title),
  getInstalledGameMode: (gameId) => ipcRenderer.invoke('fuzz:get-installed-game-mode', gameId),
  launchInstalledGame: (gameId) => ipcRenderer.invoke('fuzz:launch-installed-game', gameId),
  removeInstalledGame: (gameId) => ipcRenderer.invoke('fuzz:remove-installed-game', gameId),
  installGame: (game) => ipcRenderer.invoke('fuzz:install-game', game),
  installLocalGame: (game) => ipcRenderer.invoke('fuzz:install-local-game', game),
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
