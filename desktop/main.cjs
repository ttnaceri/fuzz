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
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const { path7za } = require('7zip-bin');
const { createMp4Response } = require('./media-response.cjs');
const {
  formatLocalDateTime,
  LocalInstallScheduler,
  parseInstallCommand,
  throttleInstallChunks,
} = require('./install-scheduler.cjs');
const {
  ensureAccountData,
  ensureRuntimeLayout,
  getInstalledGameMode,
  isGameInstalled,
  resolveGameLauncherPath,
  resolveInstalledGameLaunchPath,
  resolveLocalGamePaths,
  resolveGameShortcutPaths,
  resolveInstalledGameShortcut,
} = require('./runtime-layout.cjs');
const { loadAutoUpdater } = require('./updater-loader.cjs');
const { createSplashHtml } = require('./splash.cjs');
const {
  isFuzzVisionExitInput,
  registerFuzzVisionShortcuts,
  unregisterFuzzVisionShortcuts,
} = require('./fuzz-vision-shortcuts.cjs');
const {
  shouldBlockDeveloperToolsShortcut,
  shouldBlockGameRestartShortcut,
  shouldBlockReloadOrFullscreenShortcut,
} = require('./game-shortcuts.cjs');

protocol.registerSchemesAsPrivileged([
  { scheme: 'fuzz', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const isPackaged = app.isPackaged;
const execFileAsync = promisify(execFile);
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
let fuzzVisionMode = false;
let fuzzVisionShortcutsActive = [];
let fuzzVisionRestoreState = null;
let applicationQuitting = false;
let runtimeAutoUpdater = null;
let updateCheckInterval = null;
let updateCheckInProgress = false;
let updateReadyForInstall = false;
let updatePromptVisible = false;
let lastUpdateCheckAt = 0;
let activeLocalInstall = null;
const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000;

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
    const logo = await fs.readFile(path.join(rendererRoot, 'image', 'installer.png'));
    const splashHtml = createSplashHtml(logo);
    await splashWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml)}`);
    if (process.platform === 'win32') {
      await setSplashStatus('Preparing installed games...');
      await migrateInstalledGameShortcuts();
    }
    const updateInstalled = await checkForStartupUpdates();
    if (updateInstalled) return;
    startUpdateMonitor();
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
  ipcMain.on('fuzz:splash-close', (event) => {
    if (BrowserWindow.fromWebContents(event.sender) !== splashWindow) return;
    app.quit();
  });

  ipcMain.handle('fuzz:window-control', (event, action) => {
    assertTrustedFrame(event);
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (fuzzVisionMode) return false;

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

  ipcMain.handle('fuzz:get-vision-mode', (event) => {
    assertTrustedFrame(event);
    return { enabled: fuzzVisionMode };
  });

  ipcMain.handle('fuzz:set-vision-mode', (event, enabled) => {
    assertTrustedFrame(event);
    return setFuzzVisionMode(enabled);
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

  ipcMain.handle('fuzz:get-installed-game-mode', async (event, gameId) => {
    assertTrustedFrame(event);
    return getInstalledGameMode(runtimeRoot, gameId);
  });

  ipcMain.handle('fuzz:launch-installed-game', async (event, gameId) => {
    assertTrustedFrame(event);
    if (process.platform !== 'win32') {
      throw new Error('Launching locally installed games is supported on Windows only.');
    }
    if (await getInstalledGameMode(runtimeRoot, gameId) !== 'local') {
      throw new Error('This game does not have a local installation.');
    }
    const launcherPath = await resolveInstalledGameLaunchPath(runtimeRoot, gameId);
    const error = await shell.openPath(launcherPath);
    if (error) throw new Error(`Could not open the game launcher: ${error}`);
    return true;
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

  ipcMain.handle('fuzz:install-local-game', async (event, game) => {
    assertTrustedFrame(event);
    if (process.platform !== 'win32') {
      throw new Error('Local game installation is supported on Windows only.');
    }

    return installLocalGame(game);
  });

  ipcMain.handle('fuzz:set-install-command', (event, rawCommand) => {
    assertTrustedFrame(event);
    const command = parseInstallCommand(rawCommand);
    const scheduler = activeLocalInstall;
    if (!scheduler) {
      throw new Error('Faol Local install yo‘q. Avval Desktop ilovasida o‘yinni o‘rnatishni boshlang.');
    }
    if (scheduler.phase === 'extracting') {
      throw new Error('Arxiv yuklab bo‘lindi; tezlik va vaqt sozlamalari faqat yuklab olish vaqtida o‘zgaradi.');
    }

    if (command.type === 'speed') {
      const selectedMode = command.enabled ? command.mode : 'max';
      scheduler.setSpeed(selectedMode);
      if (!command.enabled) {
        return { message: 'Tezlik standart qiymatga qaytarildi: maksimal tezlik.' };
      }
      return {
        message: command.mode === 'min'
          ? 'Minimal tezlik yoqildi: 1 KB/s.'
          : 'Maksimal tezlik yoqildi.',
      };
    }
    if (command.type === 'rate') {
      scheduler.setRate(command.bytesPerSecond);
      return {
        message: `Yuklab olish tezligi ${command.size} ${command.unit} / ${command.period} maqsadiga moslandi.`,
      };
    }

    const result = scheduler.setDeadlineAt(command.deadlineAt);
    if (!result.ok) throw new Error(result.error);
    return {
      message: `Arxivni yuklab olish ${formatLocalDateTime(command.deadlineAt)} gacha rejalashtirildi. Fuzz tezlikni shu muddatga moslaydi; internet tezligi o‘zgarishi natijaga ta’sir qilishi mumkin.`,
    };
  });

  ipcMain.handle('fuzz:set-game-player-active', (event, active) => {
    assertTrustedFrame(event);
    if (BrowserWindow.fromWebContents(event.sender) !== gameWindow) {
      throw new Error('The game player is not running in its dedicated window.');
    }
    gamePlayerActive = Boolean(active);
    if (!gamePlayerActive) {
      unregisterGameShortcut();
      if (updateReadyForInstall) void showUpdateReadyPrompt();
      return true;
    }

    return !gameWindow?.isFocused() || registerGameShortcut();
  });
}

async function installLocalGame(game) {
  const paths = resolveLocalGamePaths(runtimeRoot, game?.id, game?.title, game?.archiveUrl);
  if (activeLocalInstall) {
    throw new Error('Boshqa Local install davom etmoqda. U tugagach qayta urinib ko‘ring.');
  }
  const scheduler = new LocalInstallScheduler();
  activeLocalInstall = scheduler;

  try {
    await Promise.all([
      fs.mkdir(path.dirname(paths.archivePath), { recursive: true }),
      fs.mkdir(paths.extractionDirectory, { recursive: true }),
    ]);

    const response = await net.fetch(paths.archiveUrl);
    if (!response.ok || !response.body) {
      throw new Error(`Archive download failed with HTTP ${response.status}.`);
    }
    const finalUrl = new URL(response.url);
    if (!['http:', 'https:'].includes(finalUrl.protocol) || finalUrl.username || finalUrl.password) {
      throw new Error('The archive download redirected to an unsupported URL.');
    }
    scheduler.setTotalBytes(Number(response.headers.get('content-length')));
    scheduler.setPhase('downloading');
    await pipeline(
      Readable.from(throttleInstallChunks(Readable.fromWeb(response.body), scheduler)),
      fsSync.createWriteStream(paths.archivePath, { flags: 'wx' }),
    );
    scheduler.setPhase('extracting');

    let extractorPath = path7za;
    if (isPackaged) {
      const relativeExtractorPath = path.relative(app.getAppPath(), path7za);
      extractorPath = path.join(process.resourcesPath, 'app.asar.unpacked', relativeExtractorPath);
    }
    await fs.access(extractorPath);
    await execFileAsync(extractorPath, [
      'x',
      '-y',
      `-o${paths.extractionDirectory}`,
      paths.archivePath,
    ], { windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
    await assertSafeExtractedTree(paths.extractionDirectory);

    const choice = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose the game launcher',
      defaultPath: paths.extractionDirectory,
      properties: ['openFile'],
      filters: [{ name: 'Game launchers', extensions: ['exe', 'lnk'] }],
    });
    if (choice.canceled || choice.filePaths.length !== 1) {
      throw new Error('Local game installation was canceled before selecting a launcher.');
    }

    const selectedPath = path.resolve(choice.filePaths[0]);
    const relativeLauncherPath = path.relative(paths.extractionDirectory, selectedPath);
    const launcherPath = await resolveGameLauncherPath(paths.extractionDirectory, relativeLauncherPath);
    const previousManifest = await fs.readFile(paths.manifestPath).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    await fs.mkdir(path.dirname(paths.manifestPath), { recursive: true });

    let movedPreviousInstall = false;
    let newInstallMoved = false;
    try {
      try {
        await fs.rename(paths.gameDirectory, paths.backupDirectory);
        movedPreviousInstall = true;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }

      await fs.rename(paths.extractionDirectory, paths.gameDirectory);
      newInstallMoved = true;
      const launcherRelativeToInstall = path.relative(paths.extractionDirectory, launcherPath);
      const installManifest = {
        id: paths.id,
        title: paths.title,
        installMode: 'local',
        launcherPath: launcherRelativeToInstall,
        archiveUrl: paths.archiveUrl,
        installedAt: new Date().toISOString(),
      };
      const temporaryManifestPath = `${paths.manifestPath}.tmp`;
      await fs.writeFile(temporaryManifestPath, `${JSON.stringify(installManifest, null, 2)}\n`);
      await fs.rename(temporaryManifestPath, paths.manifestPath);
      if (movedPreviousInstall) await fs.rm(paths.backupDirectory, { recursive: true, force: true });
    } catch (error) {
      if (newInstallMoved) await fs.rm(paths.gameDirectory, { recursive: true, force: true });
      if (movedPreviousInstall) await fs.rename(paths.backupDirectory, paths.gameDirectory);
      if (previousManifest) {
        await fs.writeFile(paths.manifestPath, previousManifest);
      } else {
        await fs.rm(paths.manifestPath, { force: true });
      }
      throw error;
    }

    return true;
  } finally {
    if (activeLocalInstall === scheduler) activeLocalInstall = null;
    await Promise.all([
      fs.rm(paths.archivePath, { force: true }),
      fs.rm(paths.stagingDirectory, { recursive: true, force: true }),
    ]);
  }
}

async function assertSafeExtractedTree(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    const stats = await fs.lstat(entryPath);
    if (stats.isSymbolicLink()) {
      throw new Error('The archive contains a symbolic link and cannot be installed safely.');
    }
    const relativePath = path.relative(directory, entryPath);
    if (relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
      throw new Error('The archive contains a path outside its extraction folder.');
    }
    if (stats.isDirectory()) await assertSafeExtractedTree(entryPath);
  }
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
    if (path.extname(target).toLowerCase() === '.mp4') {
      return createMp4Response(request, target);
    }
    return net.fetch(pathToFileURL(target).toString());
  });
}

function createStartupSplash() {
  const window = new BrowserWindow({
    width: 560,
    height: 360,
    frame: false,
    resizable: false,
    maximizable: false,
    center: true,
    show: true,
    autoHideMenuBar: true,
    backgroundColor: '#100b0a',
    title: 'Fuzz - Updating',
    icon: path.join(__dirname, 'fuzz.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'splash-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });
  window.setMenuBarVisibility(false);
  return window;
}

async function setSplashStatus(message, progress = null) {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  await splashWindow.webContents.executeJavaScript(
    `window.setUpdateStatus(${JSON.stringify(message)}, ${JSON.stringify(progress)})`,
  );
}

async function checkForStartupUpdates() {
  while (true) {
    try {
      const autoUpdater = loadAutoUpdater();
      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = false;
      await setSplashStatus('Checking for updates...');
      const result = await autoUpdater.checkForUpdates();
      if (!result?.isUpdateAvailable) {
        lastUpdateCheckAt = Date.now();
        await setSplashStatus('No updates found. Starting Fuzz...');
        return false;
      }

      const onProgress = (progress) => {
        const percent = Math.max(0, Math.min(100, Math.round(progress.percent)));
        void setSplashStatus('Downloading update...', percent);
      };
      autoUpdater.on('download-progress', onProgress);
      try {
        await autoUpdater.downloadUpdate();
      } finally {
        autoUpdater.removeListener('download-progress', onProgress);
      }

      await setSplashStatus('Installing update...', 100);
      autoUpdater.quitAndInstall(false, true);
      return true;
    } catch (error) {
      console.error('[updater] Startup update check failed:', error);
      const choice = await dialog.showMessageBox(splashWindow, {
        type: 'warning',
        title: 'Fuzz Update',
        message: 'Could not check for updates.',
        detail: `${error.message || error}\n\nCheck your internet connection and try again, or continue without updating.`,
        buttons: ['Try Again', 'Start Fuzz'],
        defaultId: 0,
        cancelId: 1,
      });
      if (choice.response === 1) {
        await setSplashStatus('Update check skipped. Starting Fuzz...');
        return false;
      }
    }
  }
}

function startUpdateMonitor() {
  if (runtimeAutoUpdater || !isPackaged) return;

  try {
    runtimeAutoUpdater = loadAutoUpdater();
    runtimeAutoUpdater.autoDownload = true;
    runtimeAutoUpdater.autoInstallOnAppQuit = true;
    runtimeAutoUpdater.on('update-downloaded', () => {
      updateReadyForInstall = true;
      void showUpdateReadyPrompt();
    });

    updateCheckInterval = setInterval(() => {
      void checkForRuntimeUpdates(true);
    }, UPDATE_CHECK_INTERVAL_MS);
  } catch (error) {
    console.error('[updater] Could not start background update checks:', error);
  }
}

function checkForUpdatesWhenFocused(window) {
  if (!runtimeAutoUpdater) return;
  window.on('focus', () => {
    void checkForRuntimeUpdates();
  });
}

async function checkForRuntimeUpdates(force = false) {
  if (!runtimeAutoUpdater || updateCheckInProgress || updateReadyForInstall || applicationQuitting) return;
  if (!force && Date.now() - lastUpdateCheckAt < UPDATE_CHECK_INTERVAL_MS) return;

  updateCheckInProgress = true;
  lastUpdateCheckAt = Date.now();
  try {
    await runtimeAutoUpdater.checkForUpdates();
  } catch (error) {
    console.error('[updater] Background update check failed:', error);
  } finally {
    updateCheckInProgress = false;
  }
}

async function showUpdateReadyPrompt() {
  if (!updateReadyForInstall || updatePromptVisible || gamePlayerActive || applicationQuitting) return;

  updatePromptVisible = true;
  try {
    const options = {
      type: 'info',
      title: 'Fuzz Update',
      message: 'The Fuzz update has been downloaded.',
      detail: 'Fuzz will restart to install the update now.',
      buttons: ['Restart and Install', 'Later'],
      defaultId: 0,
      cancelId: 1,
    };
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    const result = parent
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options);
    if (result.response === 0) {
      applicationQuitting = true;
      runtimeAutoUpdater.quitAndInstall(false, true);
    }
  } catch (error) {
    console.error('[updater] Could not show update-ready prompt:', error);
  } finally {
    updatePromptVisible = false;
  }
}

function createMainWindow(initialMode = 'login') {
  const initialBounds = initialMode === 'login'
    ? getLoginWindowBounds()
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
  checkForUpdatesWhenFocused(window);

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
  window.on('close', (event) => {
    if (window === mainWindow && fuzzVisionMode && !applicationQuitting) {
      event.preventDefault();
    }
  });
  window.webContents.on('before-input-event', (event, input) => {
    if (window === mainWindow && fuzzVisionMode && isFuzzVisionExitInput(input)) {
      event.preventDefault();
      try {
        setFuzzVisionMode(false);
      } catch (error) {
        console.error('[desktop] Could not exit Fuzz Vision from keyboard:', error);
      }
      return;
    }
    if (
      shouldBlockDeveloperToolsShortcut(input)
      || shouldBlockReloadOrFullscreenShortcut(input)
    ) {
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
  checkForUpdatesWhenFocused(window);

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
      || shouldBlockReloadOrFullscreenShortcut(input)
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
    if (updateReadyForInstall) void showUpdateReadyPrompt();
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

function getLoginWindowBounds() {
  const { width: availableWidth, height: availableHeight } = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(705, Math.max(560, availableWidth - 24));
  const height = Math.min(485, Math.max(400, availableHeight - 24));
  return {
    width,
    height,
    minWidth: Math.min(560, width),
    minHeight: Math.min(400, height),
  };
}

function setMainWindowMode(mode) {
  if (mode !== 'login' && mode !== 'main') {
    throw new Error('Invalid desktop window mode.');
  }
  if (mode === mainWindowMode) return true;

  mainWindowMode = mode;
  if (!mainWindow || mainWindow.isDestroyed() || fuzzVisionMode) return true;

  const bounds = mode === 'login'
    ? getLoginWindowBounds()
    : { width: 1440, height: 900, minWidth: 900, minHeight: 600 };
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  mainWindow.setMinimumSize(bounds.minWidth, bounds.minHeight);
  mainWindow.setSize(bounds.width, bounds.height);
  mainWindow.center();
  return true;
}

function setFuzzVisionMode(enabled) {
  if (typeof enabled !== 'boolean') {
    throw new Error('Fuzz Vision mode must be enabled or disabled with a boolean value.');
  }
  if (!mainWindow || mainWindow.isDestroyed()) return { enabled: false };
  if (enabled === fuzzVisionMode) return { enabled: fuzzVisionMode };

  if (enabled) {
    const exitVision = () => {
      if (!fuzzVisionMode) return;
      try {
        setFuzzVisionMode(false);
      } catch (error) {
        console.error('[desktop] Could not exit Fuzz Vision:', error);
      }
    };
    const registeredShortcuts = registerFuzzVisionShortcuts(globalShortcut, exitVision);
    if (registeredShortcuts.length === 0) {
      throw new Error('Fuzz Vision shortcuts are already in use.');
    }

    const restoreState = {
      bounds: mainWindow.getBounds(),
      maximized: mainWindow.isMaximized(),
    };
    try {
      mainWindow.setFullScreen(true);
    } catch (error) {
      unregisterFuzzVisionShortcuts(globalShortcut, registeredShortcuts);
      throw error;
    }
    fuzzVisionShortcutsActive = registeredShortcuts;
    fuzzVisionRestoreState = restoreState;
    fuzzVisionMode = true;
    mainWindow.focus();
  } else {
    const restoreState = fuzzVisionRestoreState;
    mainWindow.setFullScreen(false);
    if (restoreState?.maximized) {
      mainWindow.maximize();
    } else if (restoreState?.bounds) {
      mainWindow.setBounds(restoreState.bounds);
    }
    fuzzVisionMode = false;
    unregisterFuzzVisionShortcuts(globalShortcut, fuzzVisionShortcutsActive);
    fuzzVisionShortcutsActive = [];
    fuzzVisionRestoreState = null;
    mainWindow.focus();
  }

  const state = { enabled: fuzzVisionMode };
  mainWindow.webContents.send('fuzz:vision-mode', state);
  return state;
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

app.on('before-quit', () => {
  applicationQuitting = true;
  if (updateCheckInterval) clearInterval(updateCheckInterval);
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
