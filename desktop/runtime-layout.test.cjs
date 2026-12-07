const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  ensureAccountData,
  ensureRuntimeLayout,
  isGameInstalled,
  resolveGameShortcutPaths,
  resolveInstalledGameShortcut,
} = require('./runtime-layout.cjs');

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
