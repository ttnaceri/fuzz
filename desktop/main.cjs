const {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  net,
  protocol,
  screen,
  shell,
} = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  ensureAccountData,
  ensureRuntimeLayout,
  isGameInstalled,
  resolveGameShortcutPaths,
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
const GAME_SHORTCUT = 'Shift+Tab';

let mainWindow;
let splashWindow;
let breakMenuWindow;
let gameShortcutActive = false;

if (process.platform === 'win32') app.setAppUserModelId('com.fuzz.client');
app.setPath('userData', path.join(runtimeRoot, 'config', 'electron'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    if (commandLine.includes('--check-for-updates')) checkForUpdates();
  });

  app.whenReady().then(startApplication).catch((error) => {
    console.error('[desktop] Startup failed:', error);
    app.quit();
  });
}

async function startApplication() {
  await ensureRuntimeLayout(runtimeRoot);
  registerIpcHandlers();

  if (isUpdateCheck) {
    checkForUpdates(true);
    return;
  }

  registerFuzzProtocol();
  if (isPackaged) {
    splashWindow = createStartupSplash();
    await splashWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(createSplashHtml())}`);
    const updateInstalled = await checkForStartupUpdates();
    if (updateInstalled) return;
  }

  mainWindow = createMainWindow();
  await mainWindow.loadURL('fuzz://app/');
}

function registerIpcHandlers() {
  ipcMain.handle('fuzz:ensure-account-data', async (event, user) => {
    assertTrustedFrame(event);
    return ensureAccountData(runtimeRoot, user);
  });

  ipcMain.handle('fuzz:is-game-installed', async (event, gameId) => {
    assertTrustedFrame(event);
    return isGameInstalled(runtimeRoot, gameId);
  });

  ipcMain.handle('fuzz:install-game', async (event, game) => {
    assertTrustedFrame(event);
    if (process.platform !== 'win32') {
      throw new Error('Installing game shortcuts is supported on Windows only.');
    }

    const paths = resolveGameShortcutPaths(runtimeRoot, game?.id, game?.title, game?.url);
    await fs.mkdir(paths.gameDirectory, { recursive: true });
    await createWindowsGameShortcut(paths);
    await fs.writeFile(paths.manifestPath, `${JSON.stringify({
      id: String(game.id),
      title: paths.title,
      gameUrl: paths.gameUrl,
      shortcut: path.basename(paths.shortcutPath),
      installedAt: new Date().toISOString(),
    }, null, 2)}\n`);
    return true;
  });

  ipcMain.handle('fuzz:launch-game', async (event, gameId) => {
    assertTrustedFrame(event);
    if (process.platform !== 'win32') {
      throw new Error('Launching installed games is supported on Windows only.');
    }

    const shortcutPath = await resolveInstalledGameShortcut(runtimeRoot, gameId);
    const breakMenuAvailable = registerGameShortcut();
    if (!breakMenuAvailable) {
      await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'Fuzz Break Menu',
        message: 'Shift+Tab shortcut is already in use.',
        detail: 'The game will still open, but the Fuzz Break Menu shortcut is unavailable.',
        buttons: ['OK'],
      });
    }

    const launchError = await shell.openPath(shortcutPath);
    if (launchError) {
      unregisterGameShortcut();
      throw new Error(`Could not launch the game: ${launchError}`);
    }
    return { breakMenuAvailable };
  });

  ipcMain.handle('fuzz:close-break-menu', (event) => {
    assertTrustedFrame(event);
    breakMenuWindow?.hide();
  });
}

function assertTrustedFrame(event) {
  if (!event.senderFrame?.url?.startsWith('fuzz://app/')) {
    throw new Error('This action is only available to the Fuzz desktop app.');
  }
}

function registerFuzzProtocol() {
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
}

function createStartupSplash() {
  return new BrowserWindow({
    width: 440,
    height: 300,
    resizable: false,
    frame: false,
    center: true,
    show: true,
    backgroundColor: '#160c0a',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
}

function createSplashHtml() {
  const logo = pathToFileURL(path.join(rendererRoot, 'image', 'logo.png')).toString();
  return `<!doctype html>
<html lang="uz">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}body{margin:0;height:100vh;display:grid;place-items:center;background:#160c0a;color:#f5eeee;font:14px "Segoe UI",sans-serif}
main{text-align:center;width:100%;padding:28px}img{width:76px;height:76px;object-fit:contain;margin-bottom:12px}
h1{font-size:23px;margin:0 0 16px}p{color:#c9b8b2;margin:0 0 20px;min-height:20px}
.spinner{width:24px;height:24px;margin:auto;border:3px solid #542017;border-top-color:#e0331d;border-radius:50%;animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
</style></head>
<body><main><img src="${logo}" alt="Fuzz"><h1>Fuzz</h1><p id="status">Yangilanishlar tekshirilmoqda...</p><div class="spinner"></div></main></body>
</html>`;
}

async function setSplashStatus(message) {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  await splashWindow.webContents.executeJavaScript(
    `document.getElementById('status').textContent = ${JSON.stringify(message)}`,
  );
}

async function checkForStartupUpdates() {
  while (true) {
    try {
      const { autoUpdater } = await import('electron-updater');
      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = false;
      await setSplashStatus('Yangilanishlar tekshirilmoqda...');
      const result = await autoUpdater.checkForUpdates();
      if (!result?.isUpdateAvailable) {
        await setSplashStatus('Yangilanish topilmadi. Fuzz ochilmoqda...');
        return false;
      }

      const onProgress = (progress) => {
        void setSplashStatus(`Yangilanish yuklanmoqda... ${Math.round(progress.percent)}%`);
      };
      autoUpdater.on('download-progress', onProgress);
      try {
        await autoUpdater.downloadUpdate();
      } finally {
        autoUpdater.removeListener('download-progress', onProgress);
      }

      await setSplashStatus('Yangilanish o‘rnatilmoqda...');
      autoUpdater.quitAndInstall(false, true);
      return true;
    } catch (error) {
      console.error('[updater] Startup update check failed:', error);
      const choice = await dialog.showMessageBox(splashWindow, {
        type: 'warning',
        title: 'Fuzz yangilanishi',
        message: 'Yangilanishni tekshirib bo‘lmadi.',
        detail: `${error.message || error}\n\nInternetni tekshirib qayta urinib ko‘ring yoki Fuzz’ni hozircha yangilanishsiz oching.`,
        buttons: ['Qayta urinish', 'Fuzz’ni ochish'],
        defaultId: 0,
        cancelId: 1,
      });
      if (choice.response === 1) {
        await setSplashStatus('Yangilanish tekshiruvi o‘tkazib yuborildi. Fuzz ochilmoqda...');
        return false;
      }
    }
  }
}

function createMainWindow() {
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

  window.once('ready-to-show', () => {
    window.show();
    if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
    splashWindow = null;
  });
  window.on('focus', () => {
    setTimeout(() => {
      if (mainWindow === window && window.isFocused() && !breakMenuWindow?.isVisible()) {
        unregisterGameShortcut();
      }
    }, 1200);
  });
  window.on('closed', () => {
    mainWindow = null;
    if (breakMenuWindow && !breakMenuWindow.isDestroyed()) breakMenuWindow.close();
  });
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
  return window;
}

async function createWindowsGameShortcut(paths) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$shell = New-Object -ComObject WScript.Shell',
    '$shortcut = $shell.CreateShortcut($env:FUZZ_SHORTCUT_PATH)',
    "$shortcut.TargetPath = Join-Path $env:WINDIR 'explorer.exe'",
    '$shortcut.Arguments = $env:FUZZ_GAME_URL',
    '$shortcut.Description = $env:FUZZ_GAME_TITLE',
    '$shortcut.Save()',
  ].join('; ');

  await new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      env: {
        ...process.env,
        FUZZ_SHORTCUT_PATH: paths.shortcutPath,
        FUZZ_GAME_URL: paths.gameUrl,
        FUZZ_GAME_TITLE: paths.title,
      },
    }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error(`Could not create the game shortcut: ${String(stderr || error.message).trim()}`));
        return;
      }
      resolve();
    });
  });
}

function registerGameShortcut() {
  if (gameShortcutActive) return true;
  gameShortcutActive = globalShortcut.register(GAME_SHORTCUT, toggleBreakMenu);
  return gameShortcutActive;
}

function unregisterGameShortcut() {
  if (!gameShortcutActive) return;
  globalShortcut.unregister(GAME_SHORTCUT);
  gameShortcutActive = false;
  breakMenuWindow?.hide();
}

function toggleBreakMenu() {
  if (!gameShortcutActive) return;
  if (breakMenuWindow?.isVisible()) {
    breakMenuWindow.hide();
    return;
  }

  if (!breakMenuWindow || breakMenuWindow.isDestroyed()) {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    breakMenuWindow = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    breakMenuWindow.setAlwaysOnTop(true, 'screen-saver');
    breakMenuWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    breakMenuWindow.on('closed', () => { breakMenuWindow = null; });
    breakMenuWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    breakMenuWindow.loadURL('fuzz://app/break-menu').catch((error) => {
      console.error('[desktop] Could not load Break Menu:', error);
    });
  }

  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  breakMenuWindow.setBounds(display.bounds);
  breakMenuWindow.setAlwaysOnTop(true, 'screen-saver');
  breakMenuWindow.show();
  breakMenuWindow.focus();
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

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
