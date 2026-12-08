function loadAutoUpdater(updaterModule = require('electron-updater')) {
  const autoUpdater = updaterModule.autoUpdater || updaterModule.default?.autoUpdater;
  if (!autoUpdater) {
    throw new Error('electron-updater did not expose an autoUpdater instance.');
  }
  return autoUpdater;
}

module.exports = { loadAutoUpdater };
