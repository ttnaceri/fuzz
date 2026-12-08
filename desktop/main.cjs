const {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  net,
  protocol,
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
const { loadAutoUpdater } = require('./updater-loader.cjs');
const { createSplashHtml } = require('./splash.cjs');
const {
  shouldBlockDeveloperToolsShortcut,
  shouldBlockGameRestartShortcut,
} = require('./game-shortcuts.cjs');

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
const GAME_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

let mainWindow;
let gameWindow;
let splashWindow;
let gameShortcutActive = false;
let gamePlayerActive = false;
let pendingOpenGameId = null;
let gameWindowGameId = null;
let mainWindowMode = 'login';
let applicationStarted = false;

if (process.platform === 'win32') app.setAppUserModelId('com.fuzz.client');
app.setPath('userData', path.join(runtimeRoot, 'config', 'electron'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    if (commandLine.includes('--check-for-updates')) {
      checkForUpdates();
      return;
    }

    const gameId = getOpenGameId(commandLine);
    if (!gameId) return;
    if (!applicationStarted) {
      pendingOpenGameId = gameId;
      return;
    }
    openGamePlayerWindow(gameId).catch((error) => {
      console.error('[desktop] Could not open game player window:', error);
    });
  });

  app.whenReady().then(startApplication).catch((error) => {
    console.error('[desktop] Startup failed:', error);
    app.quit();
  });
}

async function startApplication() {
  await ensureRuntimeLayout(runtimeRoot);
  applicationStarted = true;
  registerIpcHandlers();

  if (isUpdateCheck) {
    checkForUpdates(true);
    return;
  }

  registerFuzzProtocol();
  if (isPackaged) {
    splashWindow = createStartupSplash();
    const logo = await fs.readFile(path.join(rendererRoot, 'image', 'logo.png'));
    const splashHtml = createSplashHtml(logo);
    await splashWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml)}`);
    if (process.platform === 'win32') {
      await setSplashStatus('O‘rnatilgan o‘yinlar tayyorlanmoqda...');
      await migrateInstalledGameShortcuts();
    }
    const updateInstalled = await checkForStartupUpdates();
    if (updateInstalled) return;
  }

  const gameId = pendingOpenGameId || getOpenGameId(process.argv);
  pendingOpenGameId = null;
  if (gameId) {
    await openGamePlayerWindow(gameId);
    return;
  }

  mainWindow = createMainWindow('login');
  await mainWindow.loadURL('fuzz://app/login');
}

function registerIpcHandlers() {
  ipcMain.handle('fuzz:window-control', (event, action) => {
    assertTrustedFrame(event);
    if (!mainWindow || mainWindow.isDestroyed()) return false;

    if (action === 'minimize') {
      mainWindow.minimize();
      return true;
    }
    if (action === 'toggle-maximize') {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
      return true;
    }
    if (action === 'close') {
      mainWindow.close();
      return true;
    }
    throw new Error('Invalid desktop window action.');
  });

  ipcMain.handle('fuzz:is-window-maximized', (event) => {
    assertTrustedFrame(event);
    return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
  });

  ipcMain.handle('fuzz:set-window-mode', (event, mode) => {
    assertTrustedFrame(event);
    return setMainWindowMode(mode);
  });

  ipcMain.handle('fuzz:open-game-window', async (event, gameId) => {
    assertTrustedFrame(event);
    return openGamePlayerWindow(gameId);
  });

  ipcMain.handle('fuzz:close-game-window', (event) => {
    assertTrustedFrame(event);
    if (BrowserWindow.fromWebContents(event.sender) !== gameWindow) {
      throw new Error('Only the game player window can close itself.');
    }
    gameWindow.close();
    return true;
  });

  ipcMain.handle('fuzz:ensure-account-data', async (event, user) => {
    assertTrustedFrame(event);
    return ensureAccountData(runtimeRoot, user);
  });

  ipcMain.handle('fuzz:is-game-installed', async (event, gameId, title) => {
    assertTrustedFrame(event);
    return isGameInstalled(runtimeRoot, gameId, title);
  });

  ipcMain.handle('fuzz:install-game', async (event, game) => {
    assertTrustedFrame(event);
    if (process.platform !== 'win32') {
      throw new Error('Installing game shortcuts is supported on Windows only.');
    }

    const paths = resolveGameShortcutPaths(runtimeRoot, game?.id, game?.title, game?.url);
    await fs.mkdir(paths.gameDirectory, { recursive: true });
    const launchArguments = getGameLaunchArguments(paths.id);
    const launchTarget = app.getPath('exe');
    await createWindowsGameShortcut({
      ...paths,
      launchArguments,
      launchTarget,
    });
    await fs.writeFile(paths.manifestPath, `${JSON.stringify({
      id: String(game.id),
      title: paths.title,
      gameUrl: paths.gameUrl,
      shortcut: path.basename(paths.shortcutPath),
      launchMode: 'game-player',
      launchTarget,
      launchArguments,
      installedAt: new Date().toISOString(),
    }, null, 2)}\n`);
    return true;
  });

  ipcMain.handle('fuzz:set-game-player-active', (event, active) => {
    assertTrustedFrame(event);
    if (BrowserWindow.fromWebContents(event.sender) !== gameWindow) {
      throw new Error('The game player is not running in its dedicated window.');
    }
    gamePlayerActive = Boolean(active);
    if (!gamePlayerActive) {
      unregisterGameShortcut();
      return true;
    }

    return !gameWindow?.isFocused() || registerGameShortcut();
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
      devTools: false,
    },
  });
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
      const autoUpdater = loadAutoUpdater();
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

function createMainWindow(initialMode = 'login') {
  const initialBounds = initialMode === 'login'
    ? { width: 800, height: 620, minWidth: 720, minHeight: 540 }
    : { width: 1440, height: 900, minWidth: 900, minHeight: 600 };
  mainWindowMode = initialMode;
  const window = new BrowserWindow({
    ...initialBounds,
    frame: false,
    show: false,
    autoHideMenuBar: true,
    icon: path.join(rendererRoot, 'image', 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });

  window.once('ready-to-show', () => {
    window.show();
    if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
    splashWindow = null;
  });
  const notifyWindowState = () => {
    if (!window.isDestroyed()) {
      window.webContents.send('fuzz:window-state', { maximized: window.isMaximized() });
    }
  };
  window.on('maximize', notifyWindowState);
  window.on('unmaximize', notifyWindowState);
  window.webContents.on('before-input-event', (event, input) => {
    if (shouldBlockDeveloperToolsShortcut(input)) {
      event.preventDefault();
    }
  });
  window.on('focus', unregisterGameShortcut);
  window.on('blur', () => {
    if (!gameWindow?.isFocused()) unregisterGameShortcut();
  });
  window.on('closed', () => {
    mainWindow = null;
  });
  configureExternalNavigation(window);
  return window;
}

async function openGamePlayerWindow(gameId) {
  const normalizedGameId = String(gameId || '');
  if (!GAME_ID_PATTERN.test(normalizedGameId)) {
    throw new Error('A valid game ID is required to launch a game.');
  }

  if (gameWindow && !gameWindow.isDestroyed()) {
    if (gameWindowGameId !== normalizedGameId) {
      gamePlayerActive = false;
      unregisterGameShortcut();
      gameWindowGameId = normalizedGameId;
      await gameWindow.loadURL(createGamePlayerUrl(normalizedGameId));
    }
    gameWindow.show();
    gameWindow.focus();
    return true;
  }

  gameWindowGameId = normalizedGameId;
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
      devTools: false,
    },
  });
  gameWindow = window;

  window.once('ready-to-show', () => {
    window.show();
    if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
    splashWindow = null;
  });
  window.on('focus', () => {
    if (gamePlayerActive && !registerGameShortcut()) {
      window.webContents.send('fuzz:break-menu-shortcut-error');
    }
  });
  window.on('blur', unregisterGameShortcut);
  window.webContents.on('before-input-event', (event, input) => {
    if (
      shouldBlockDeveloperToolsShortcut(input)
      || shouldBlockGameRestartShortcut(input, gamePlayerActive)
    ) {
      event.preventDefault();
    }
  });
  window.on('closed', () => {
    if (gameWindow !== window) return;
    gameWindow = null;
    gameWindowGameId = null;
    gamePlayerActive = false;
    unregisterGameShortcut();
  });
  configureExternalNavigation(window);

  try {
    await window.loadURL(createGamePlayerUrl(normalizedGameId));
  } catch (error) {
    if (!window.isDestroyed()) window.close();
    throw error;
  }
  return true;
}

function configureExternalNavigation(window) {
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
}

function setMainWindowMode(mode) {
  if (mode !== 'login' && mode !== 'main') {
    throw new Error('Invalid desktop window mode.');
  }
  if (mode === mainWindowMode) return true;

  mainWindowMode = mode;
  if (!mainWindow || mainWindow.isDestroyed()) return true;

  const bounds = mode === 'login'
    ? { width: 800, height: 620, minWidth: 720, minHeight: 540 }
    : { width: 1440, height: 900, minWidth: 900, minHeight: 600 };
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  mainWindow.setMinimumSize(bounds.minWidth, bounds.minHeight);
  mainWindow.setSize(bounds.width, bounds.height);
  mainWindow.center();
  return true;
}

function getOpenGameId(args) {
  const index = args.findIndex((argument) => argument === '--open-game');
  const rawId = index >= 0 ? args[index + 1] : '';
  return GAME_ID_PATTERN.test(String(rawId || '')) ? rawId : null;
}

function createGamePlayerUrl(gameId) {
  return `fuzz://app/game/${encodeURIComponent(gameId)}/play?standalone=1`;
}

function getGameLaunchArguments(gameId) {
  const appPath = isPackaged ? '' : `"${path.resolve(__dirname, '..')}" `;
  return `${appPath}--open-game ${gameId}`;
}

async function migrateInstalledGameShortcuts() {
  const installedRoot = path.join(runtimeRoot, 'games', 'installed');
  const directories = await fs.readdir(installedRoot, { withFileTypes: true });
  for (const directory of directories) {
    if (!directory.isDirectory() || !GAME_ID_PATTERN.test(directory.name)) continue;

    let shortcutPath;
    try {
      shortcutPath = await resolveInstalledGameShortcut(runtimeRoot, directory.name);
    } catch (error) {
      if (error.code !== 'GAME_NOT_INSTALLED') {
        console.warn(`[desktop] Could not migrate shortcut for ${directory.name}:`, error);
      }
      continue;
    }

    const manifestPath = path.join(runtimeRoot, 'games', 'manifests', `${directory.name}.json`);
    let manifest = {};
    try {
      manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
      if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        throw new Error('Invalid game manifest format.');
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.warn(`[desktop] Could not read manifest for ${directory.name}:`, error);
        continue;
      }
    }

    const launchTarget = app.getPath('exe');
    const launchArguments = getGameLaunchArguments(directory.name);
    if (manifest.launchMode === 'game-player'
      && manifest.launchTarget === launchTarget
      && manifest.launchArguments === launchArguments) continue;

    const title = String(manifest.title || directory.name);
    try {
      await createWindowsGameShortcut({
        shortcutPath,
        title,
        launchTarget,
        launchArguments,
      });
      await fs.writeFile(manifestPath, `${JSON.stringify({
        ...manifest,
        id: directory.name,
        title,
        shortcut: path.basename(shortcutPath),
        launchMode: 'game-player',
        launchTarget,
        launchArguments,
      }, null, 2)}\n`);
    } catch (error) {
      console.error(`[desktop] Could not update shortcut for ${directory.name}:`, error);
    }
  }
}

async function createWindowsGameShortcut(paths) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$shell = New-Object -ComObject WScript.Shell',
    '$shortcut = $shell.CreateShortcut($env:FUZZ_SHORTCUT_PATH)',
    '$shortcut.TargetPath = $env:FUZZ_LAUNCH_TARGET',
    '$shortcut.Arguments = $env:FUZZ_LAUNCH_ARGUMENTS',
    '$shortcut.Description = $env:FUZZ_GAME_TITLE',
    '$shortcut.Save()',
  ].join('; ');

  await new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      env: {
        ...process.env,
        FUZZ_SHORTCUT_PATH: paths.shortcutPath,
        FUZZ_LAUNCH_TARGET: paths.launchTarget,
        FUZZ_LAUNCH_ARGUMENTS: paths.launchArguments,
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
  gameShortcutActive = globalShortcut.register(GAME_SHORTCUT, () => {
    if (gamePlayerActive && gameWindow?.isFocused()) {
      gameWindow.webContents.send('fuzz:toggle-break-menu');
    }
  });
  return gameShortcutActive;
}

function unregisterGameShortcut() {
  if (!gameShortcutActive) return;
  globalShortcut.unregister(GAME_SHORTCUT);
  gameShortcutActive = false;
}

async function checkForUpdates(exitWhenIdle = false) {
  if (!isPackaged) return;
  try {
    const autoUpdater = loadAutoUpdater();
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
