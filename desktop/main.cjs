const { app, BrowserWindow, ipcMain, net, protocol, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  ensureAccountData,
  ensureRuntimeLayout,
  resolveInstalledGameShortcut,
} = require('./runtime-layout.cjs');

protocol.registerSchemesAsPrivileged([
  { scheme: 'fuzz', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const isPackaged = app.isPackaged;
const runtimeRoot = isPackaged
  ? path.dirname(app.getPath('exe'))
  : path.join(app.getPath('localAppData'), 'Fuzz', 'dev');
const rendererRoot = isPackaged
  ? path.join(runtimeRoot, 'bin', 'resources')
  : path.resolve(__dirname, '..', 'dist');
const isUpdateCheck = process.argv.includes('--check-for-updates');

if (process.platform === 'win32') app.setAppUserModelId('com.fuzz.client');
app.setPath('userData', path.join(runtimeRoot, 'config', 'electron'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    if (commandLine.includes('--check-for-updates')) checkForUpdates();
  });

  app.whenReady().then(async () => {
    await ensureRuntimeLayout(runtimeRoot);
    ipcMain.handle('fuzz:ensure-account-data', async (_event, user) => ensureAccountData(runtimeRoot, user));
    ipcMain.handle('fuzz:launch-game', async (event, gameId) => {
      if (!event.senderFrame?.url?.startsWith('fuzz://app/')) {
        throw new Error('Game launching is only available to the Fuzz desktop app.');
      }
      if (process.platform !== 'win32') {
        throw new Error('Launching installed games is supported on Windows only.');
      }

      const shortcutPath = await resolveInstalledGameShortcut(runtimeRoot, gameId);
      const launchError = await shell.openPath(shortcutPath);
      if (launchError) throw new Error(`Could not launch the game: ${launchError}`);
      return true;
    });

    if (isUpdateCheck) {
      checkForUpdates(true);
      return;
    }

    protocol.handle('fuzz', async (request) => {
      let requestPath;
      try {
        const requestUrl = new URL(request.url);
        if (requestUrl.hostname !== 'app') return new Response('Not Found', { status: 404 });
        requestPath = decodeURIComponent(requestUrl.pathname);
      } catch {
        return new Response('Bad Request', { status: 400 });
      }

      const filePath = path.resolve(rendererRoot, `.${requestPath}`);
      if (filePath !== rendererRoot && !filePath.startsWith(`${rendererRoot}${path.sep}`)) {
        return new Response('Forbidden', { status: 403 });
      }

      const candidate = requestPath.endsWith('/') ? path.join(filePath, 'index.html') : filePath;
      let target = candidate;
      try {
        if (!(await fs.stat(candidate)).isFile()) target = path.join(rendererRoot, 'index.html');
      } catch {
        if (path.extname(requestPath)) return new Response('Not Found', { status: 404 });
        target = path.join(rendererRoot, 'index.html');
      }
      return net.fetch(pathToFileURL(target).toString());
    });

    const window = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 900,
      minHeight: 600,
      show: false,
      autoHideMenuBar: true,
      icon: path.join(rendererRoot, 'image', 'logo.png'),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    window.once('ready-to-show', () => window.show());
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://') || url.startsWith('mailto:')) shell.openExternal(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith('fuzz://app/')) {
        event.preventDefault();
        if (url.startsWith('https://') || url.startsWith('mailto:')) shell.openExternal(url);
      }
    });
    await window.loadURL('fuzz://app/');
    if (isPackaged) checkForUpdates();
  }).catch((error) => {
    console.error('[desktop] Startup failed:', error);
    app.quit();
  });
}

async function checkForUpdates(exitWhenIdle = false) {
  if (!isPackaged) return;
  try {
    const { autoUpdater } = await import('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    if (exitWhenIdle) {
      autoUpdater.on('update-not-available', () => app.quit());
      autoUpdater.on('update-downloaded', () => autoUpdater.quitAndInstall());
      autoUpdater.on('error', (error) => {
        console.error('[updater] Update check failed:', error);
        app.quit();
      });
    }
    await autoUpdater.checkForUpdates();
  } catch (error) {
    console.error('[updater] Update check failed:', error);
    if (exitWhenIdle) app.quit();
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
