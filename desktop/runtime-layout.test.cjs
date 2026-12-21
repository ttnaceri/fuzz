const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  shouldBlockDeveloperToolsShortcut,
  shouldBlockGameRestartShortcut,
  shouldBlockReloadOrFullscreenShortcut,
  shouldBlockCloseShortcut,
  shouldPreventGameWindowClose,
  registerGamePlayerShortcuts,
  unregisterGamePlayerShortcuts,
} = require('./game-shortcuts.cjs');
const { loadAutoUpdater } = require('./updater-loader.cjs');
const { createSplashHtml } = require('./splash.cjs');
const { buildFuzzJumpList, normalizeRecentGames } = require('./jump-list.cjs');
const { createMp4Response, resolveByteRange } = require('./media-response.cjs');
const {
  isFuzzVisionExitInput,
  registerFuzzVisionShortcuts,
  unregisterFuzzVisionShortcuts,
} = require('./fuzz-vision-shortcuts.cjs');
const {
  ensureAccountData,
  ensureRuntimeLayout,
  getInstalledGameMode,
  isGameInstalled,
  removeInstalledGame,
  resolveGameLauncherPath,
  resolveInstalledGameLaunchPath,
  resolveLocalGamePaths,
  resolveGameShortcutPaths,
  resolveInstalledGameShortcut,
} = require('./runtime-layout.cjs');

test('blocks Shift+F1 break-menu shortcuts only while the game player is active', () => {
  assert.equal(shouldBlockGameRestartShortcut({
    type: 'keyDown',
    key: 'F1',
    shift: true,
  }, true), true);

  assert.equal(shouldBlockGameRestartShortcut({
    type: 'keyDown',
    key: 'F1',
    shift: true,
    alt: true,
    control: false,
    meta: false,
  }, true), true);

  assert.equal(shouldBlockGameRestartShortcut({
    type: 'keyDown',
    key: 'F1',
    shift: true,
  }, false), false);
  assert.equal(shouldBlockGameRestartShortcut({
    type: 'keyUp',
    key: 'F1',
    shift: true,
  }, true), false);
  assert.equal(shouldBlockGameRestartShortcut({
    type: 'keyDown',
    key: 'F2',
    shift: true,
  }, true), false);
  assert.equal(shouldBlockGameRestartShortcut({
    type: 'keyDown',
    key: 'F1',
    shift: true,
    control: true,
  }, true), false);
});

test('registers each available break-menu shortcut and unregisters only registered shortcuts', () => {
  const attempted = [];
  const registered = [];
  const unregistered = [];
  const globalShortcut = {
    register: (shortcut) => {
      attempted.push(shortcut);
      if (shortcut === 'Shift+Alt+F1') return false;
      registered.push(shortcut);
      return true;
    },
    unregister: (shortcut) => unregistered.push(shortcut),
  };
  const active = registerGamePlayerShortcuts(globalShortcut, () => {});

  assert.deepEqual(attempted, ['Shift+F1', 'Shift+Alt+F1']);
  assert.deepEqual(registered, ['Shift+F1']);
  assert.deepEqual(active, ['Shift+F1']);
  unregisterGamePlayerShortcuts(globalShortcut, active);
  assert.deepEqual(unregistered, ['Shift+F1']);
});

test('prevents closing the game window except for authorized closes and application shutdown', () => {
  assert.equal(shouldPreventGameWindowClose(true, false, false), true);
  assert.equal(shouldPreventGameWindowClose(true, true, false), false);
  assert.equal(shouldPreventGameWindowClose(true, false, true), false);
  assert.equal(shouldPreventGameWindowClose(false, false, false), false);
});

test('builds a Windows jump list with recent games and Fuzz navigation tasks', () => {
  const categories = buildFuzzJumpList({
    executablePath: 'C:\\Fuzz\\Fuzz.exe',
    appPath: 'C:\\Fuzz\\resources\\app',
    isPackaged: true,
    recentGames: [{ id: 'game-1', title: 'Recent Game' }],
  });

  assert.equal(categories[0].name, 'Recent Games');
  assert.deepEqual(categories[0].items[0].args, ['--open-game', 'game-1']);
  assert.deepEqual(categories[1].items.map((item) => item.title), [
    'Store', 'Library', 'Community', 'Friends', 'Settings',
  ]);
  assert.deepEqual(categories[1].items[1].args, ['--open-page', 'library']);
});

test('normalizes recent games, filters invalid entries, and caps the list at five', () => {
  const games = normalizeRecentGames([
    { id: 'one', title: 'One' },
    { id: 'one', title: 'Duplicate' },
    { id: '../bad', title: 'Invalid' },
    ...Array.from({ length: 6 }, (_value, index) => ({ id: `game-${index}`, title: `Game ${index}` })),
  ]);

  assert.deepEqual(games.map((game) => game.id), ['one', 'game-0', 'game-1', 'game-2', 'game-3']);
});

test('registers both Fuzz Vision exit shortcuts and unregisters the active ones', () => {
  const registered = [];
  const unregistered = [];
  const globalShortcut = {
    register(shortcut) {
      registered.push(shortcut);
      return true;
    },
    unregister(shortcut) {
      unregistered.push(shortcut);
    },
  };
  const active = registerFuzzVisionShortcuts(globalShortcut, () => {});

  assert.deepEqual(active, ['Control+F1', 'Control+Alt+F1']);
  unregisterFuzzVisionShortcuts(globalShortcut, active);
  assert.deepEqual(unregistered, active);
});

test('exits Fuzz Vision from Ctrl+F1 or Escape in the focused window', () => {
  assert.equal(isFuzzVisionExitInput({ type: 'keyDown', key: 'F1', control: true }), true);
  assert.equal(isFuzzVisionExitInput({ type: 'keyDown', key: 'F1', control: true, alt: true }), true);
  assert.equal(isFuzzVisionExitInput({ type: 'keyDown', key: 'Escape' }), true);
  assert.equal(isFuzzVisionExitInput({ type: 'keyUp', key: 'F1', control: true }), false);
  assert.equal(isFuzzVisionExitInput({ type: 'keyDown', key: 'F1' }), false);
  assert.equal(isFuzzVisionExitInput({ type: 'keyDown', key: 'F1', control: true, shift: true }), false);
});

test('keeps the available Fuzz Vision shortcut if the other is already in use', () => {
  const globalShortcut = {
    register: (shortcut) => shortcut === 'Control+Alt+F1',
  };

  assert.deepEqual(registerFuzzVisionShortcuts(globalShortcut, () => {}), ['Control+Alt+F1']);
});

test('blocks DevTools shortcuts in the desktop app', () => {
  for (const input of [
    { type: 'keyDown', key: 'F12' },
    { type: 'keyDown', key: 'i', control: true, shift: true },
    { type: 'keyDown', key: 'j', control: true, shift: true },
    { type: 'keyDown', key: 'c', meta: true, alt: true },
  ]) {
    assert.equal(shouldBlockDeveloperToolsShortcut(input), true);
  }

  assert.equal(shouldBlockDeveloperToolsShortcut({ type: 'keyUp', key: 'F12' }), false);
  assert.equal(shouldBlockDeveloperToolsShortcut({ type: 'keyDown', key: 'i', control: true }), false);
});

test('blocks page reload and F11 fullscreen shortcuts in desktop windows', () => {
  for (const input of [
    { type: 'keyDown', key: 'r', control: true },
    { type: 'keyDown', key: 'R', control: true, shift: true },
    { type: 'keyDown', key: 'r', meta: true },
    { type: 'keyDown', key: 'F11' },
  ]) {
    assert.equal(shouldBlockReloadOrFullscreenShortcut(input), true);
  }

  assert.equal(shouldBlockReloadOrFullscreenShortcut({ type: 'keyUp', key: 'F11' }), false);
  assert.equal(shouldBlockReloadOrFullscreenShortcut({ type: 'keyDown', key: 'r' }), false);
  assert.equal(shouldBlockReloadOrFullscreenShortcut({ type: 'keyDown', key: 'r', control: true, alt: true }), false);
});

test('blocks Ctrl+W and Command+W close shortcuts', () => {
  assert.equal(shouldBlockCloseShortcut({ type: 'keyDown', key: 'w', control: true }), true);
  assert.equal(shouldBlockCloseShortcut({ type: 'keyDown', key: 'W', meta: true }), true);
  assert.equal(shouldBlockCloseShortcut({ type: 'keyDown', key: 'w', control: true, alt: true }), false);
  assert.equal(shouldBlockCloseShortcut({ type: 'keyUp', key: 'w', control: true }), false);
});

test('loads autoUpdater from CommonJS and ESM namespace export shapes', () => {
  const autoUpdater = {};

  assert.equal(loadAutoUpdater({ autoUpdater }), autoUpdater);
  assert.equal(loadAutoUpdater({ default: { autoUpdater } }), autoUpdater);
  assert.throws(
    () => loadAutoUpdater({}),
    /electron-updater did not expose an autoUpdater instance/,
  );
});

test('embeds the splash logo so it loads from the data URL origin', async () => {
  const logo = await fs.readFile(path.join(__dirname, '..', 'image', 'logo.png'));
  const html = createSplashHtml(logo);
  const embeddedLogo = html.match(/<img src="data:image\/png;base64,([^"]+)"/);

  assert.ok(embeddedLogo);
  assert.deepEqual(Buffer.from(embeddedLogo[1], 'base64'), logo);
});

test('shows English update status, automatic installation messaging, and bounded progress', () => {
  const html = createSplashHtml(Buffer.from('logo'));

  assert.match(html, /<html lang="en">/);
  assert.match(html, /Checking for updates/);
  assert.match(html, /Available updates are downloaded and installed before Fuzz starts\./);
  assert.match(html, /Fuzz will restart automatically after an update is installed\./);
  assert.match(html, /Installing update/);
  assert.match(html, /window\.setUpdateStatus = \(message, percent\)/);
  assert.match(html, /Math\.max\(0, Math\.min\(100, percent\)\)/);
  assert.match(html, /id="progress"/);
});

test('serves MP4 byte ranges with the correct media type', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fuzz-video-'));
  const videoPath = path.join(root, 'intro.mp4');
  const content = Buffer.from('0123456789');
  try {
    await fs.writeFile(videoPath, content);
    const response = await createMp4Response(
      new Request('https://fuzz.invalid/image/intro.mp4', { headers: { Range: 'bytes=2-5' } }),
      videoPath,
    );

    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-type'), 'video/mp4');
    assert.equal(response.headers.get('accept-ranges'), 'bytes');
    assert.equal(response.headers.get('content-range'), 'bytes 2-5/10');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from('2345'));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('rejects invalid MP4 ranges and accepts open-ended and suffix ranges', () => {
  assert.equal(resolveByteRange('bytes=10-11', 10), false);
  assert.deepEqual(resolveByteRange('bytes=5-', 10), { start: 5, end: 9 });
  assert.deepEqual(resolveByteRange('bytes=-3', 10), { start: 7, end: 9 });
});

test('creates the documented Fuzz runtime folders and default config', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fuzz-layout-'));
  try {
    await ensureRuntimeLayout(root);
    for (const relativePath of [
      'bin/resources',
      'config',
      'userdata',
      'games/installed',
      'games/manifests',
      'games/downloading',
      'games/staging',
      'cache/images',
      'cache/web',
      'cache/catalog',
      'logs',
      'updates/downloading',
      'updates/staging',
      'temp',
    ]) {
      assert.equal((await fs.stat(path.join(root, relativePath))).isDirectory(), true);
    }
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, 'config/libraries.json'), 'utf8')), []);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, 'config/client.json'), 'utf8')), {
      language: 'uz',
      theme: 'dark',
      autoStart: false,
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('creates per-Telegram account files without overwriting user data', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fuzz-account-'));
  const user = { id: 'user-id', username: 'test-user', telegram_id: '123456789', balance: 12.5 };
  try {
    const accountRoot = await ensureAccountData(root, user);
    const wishlistPath = path.join(accountRoot, 'wishlist.json');
    await fs.writeFile(wishlistPath, '["saved-game"]');
    await ensureAccountData(root, user);

    assert.equal(path.basename(accountRoot), user.telegram_id);
    assert.deepEqual(JSON.parse(await fs.readFile(wishlistPath, 'utf8')), ['saved-game']);
    assert.equal(JSON.parse(await fs.readFile(path.join(accountRoot, 'profile.json'), 'utf8')).balance, 12.5);
    assert.equal((await fs.stat(path.join(accountRoot, 'impressions'))).isDirectory(), true);
    assert.equal((await fs.stat(path.join(accountRoot, 'games'))).isDirectory(), true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('rejects invalid Telegram IDs instead of creating unsafe account paths', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fuzz-invalid-account-'));
  try {
    await assert.rejects(ensureAccountData(root, { telegram_id: '../unsafe' }), /valid Telegram ID/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('resolves the installed game shortcut and rejects invalid or missing installs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fuzz-installed-game-'));
  const gameDirectory = path.join(root, 'games', 'installed', 'game-123');
  const shortcutPath = path.join(gameDirectory, 'Example Game.lnk');
  try {
    await fs.mkdir(gameDirectory, { recursive: true });
    await fs.writeFile(shortcutPath, '');

    assert.equal(await resolveInstalledGameShortcut(root, 'game-123'), shortcutPath);
    await assert.rejects(resolveInstalledGameShortcut(root, '../outside'), /valid game ID/);
    await assert.rejects(resolveInstalledGameShortcut(root, 'not-installed'), /not installed/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('reports whether a game shortcut is installed', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fuzz-install-status-'));
  try {
    assert.equal(await isGameInstalled(root, 'game-123'), false);
    const gameDirectory = path.join(root, 'games', 'installed', 'game-123');
    await fs.mkdir(gameDirectory, { recursive: true });
    await fs.writeFile(path.join(gameDirectory, 'game-123.lnk'), '');
    assert.equal(await isGameInstalled(root, 'game-123'), true);
    await assert.rejects(isGameInstalled(root, '../unsafe'), /valid game ID/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('finds existing installations by title after a game ID migration', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fuzz-migrated-game-id-'));
  const oldGameId = 'legacy-game-123';
  const gameDirectory = path.join(root, 'games', 'installed', oldGameId);
  const manifestDirectory = path.join(root, 'games', 'manifests');
  try {
    await fs.mkdir(gameDirectory, { recursive: true });
    await fs.mkdir(manifestDirectory, { recursive: true });
    await fs.writeFile(path.join(gameDirectory, `${oldGameId}.lnk`), '');
    await fs.writeFile(path.join(manifestDirectory, `${oldGameId}.json`), JSON.stringify({
      id: oldGameId,
      title: 'Example Game',
    }));

    assert.equal(await isGameInstalled(root, '123456789', 'Example Game'), true);
    assert.equal(await isGameInstalled(root, '987654321', 'Other Game'), false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('builds safe per-game shortcut paths and rejects unsafe launch URLs', () => {
  const root = path.join(os.tmpdir(), 'fuzz-install-paths');
  const paths = resolveGameShortcutPaths(root, 'game-123', 'Example: Game?', 'https://example.com/play');
  assert.equal(paths.gameDirectory, path.join(root, 'games', 'installed', 'game-123'));
  assert.equal(paths.shortcutPath, path.join(paths.gameDirectory, 'game-123.lnk'));
  assert.equal(paths.gameUrl, 'https://example.com/play');

  assert.throws(
    () => resolveGameShortcutPaths(root, 'game-123', 'Example Game', 'javascript:alert(1)'),
    /HTTP or HTTPS/,
  );
  assert.throws(
    () => resolveGameShortcutPaths(root, '../unsafe', 'Example Game', 'https://example.com'),
    /valid game ID/,
  );
});

test('resolves supported local archive paths and rejects unsafe archive URLs', () => {
  const root = path.join(os.tmpdir(), 'fuzz-local-install-paths');
  const paths = resolveLocalGamePaths(root, 'game-123', 'Example Game', 'https://cdn.example/game.7z?download=1');

  assert.equal(paths.archiveUrl, 'https://cdn.example/game.7z?download=1');
  assert.match(paths.archivePath, /game-123-[0-9a-f-]+\.7z$/i);
  assert.equal(paths.gameDirectory, path.join(root, 'games', 'installed', 'game-123'));

  assert.throws(
    () => resolveLocalGamePaths(root, 'game-123', 'Example Game', 'https://cdn.example/game.exe'),
    /\.zip, \.rar or \.7z/,
  );
  assert.throws(
    () => resolveLocalGamePaths(root, 'game-123', 'Example Game', 'file:///C:/game.zip'),
    /HTTP or HTTPS/,
  );
});

test('recognizes and resolves local .exe and .lnk launchers while blocking paths outside the install folder', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fuzz-local-installed-game-'));
  const gameDirectory = path.join(root, 'games', 'installed', 'game-123');
  const manifestDirectory = path.join(root, 'games', 'manifests');
  try {
    await fs.mkdir(gameDirectory, { recursive: true });
    await fs.mkdir(manifestDirectory, { recursive: true });
    await fs.writeFile(path.join(gameDirectory, 'Game.exe'), 'launcher');
    await fs.writeFile(path.join(gameDirectory, 'Game.lnk'), 'shortcut');
    await fs.writeFile(path.join(manifestDirectory, 'game-123.json'), JSON.stringify({
      id: 'game-123',
      title: 'Example Game',
      installMode: 'local',
      launcherPath: 'Game.lnk',
    }));

    assert.equal(await getInstalledGameMode(root, 'game-123'), 'local');
    assert.equal(await isGameInstalled(root, 'game-123', 'Example Game'), true);
    assert.equal(await resolveInstalledGameLaunchPath(root, 'game-123'), path.join(gameDirectory, 'Game.lnk'));
    assert.equal(await resolveGameLauncherPath(gameDirectory, 'Game.exe'), path.join(gameDirectory, 'Game.exe'));

    await assert.rejects(resolveGameLauncherPath(gameDirectory, path.join('..', 'outside.exe')), /inside the game folder/);
    await assert.rejects(resolveGameLauncherPath(gameDirectory, 'notes.txt'), /\.exe or \.lnk/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('deletes only the selected installed game and its manifest', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fuzz-delete-installed-game-'));
  const selectedGame = path.join(root, 'games', 'installed', 'game-123');
  const otherGame = path.join(root, 'games', 'installed', 'game-456');
  const manifests = path.join(root, 'games', 'manifests');
  try {
    await fs.mkdir(selectedGame, { recursive: true });
    await fs.mkdir(otherGame, { recursive: true });
    await fs.mkdir(manifests, { recursive: true });
    await fs.writeFile(path.join(selectedGame, 'game.exe'), 'selected');
    await fs.writeFile(path.join(otherGame, 'game.exe'), 'keep');
    await fs.writeFile(path.join(manifests, 'game-123.json'), '{}');

    assert.equal(await removeInstalledGame(root, 'game-123'), true);
    await assert.rejects(fs.stat(selectedGame), { code: 'ENOENT' });
    await assert.rejects(fs.stat(path.join(manifests, 'game-123.json')), { code: 'ENOENT' });
    assert.equal(await fs.readFile(path.join(otherGame, 'game.exe'), 'utf8'), 'keep');
    await assert.rejects(removeInstalledGame(root, '../outside'), /valid game ID/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
