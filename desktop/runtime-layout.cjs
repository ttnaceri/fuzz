const fs = require('node:fs/promises');
const path = require('node:path');

const DIRECTORY_PATHS = [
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
];

const GAME_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const GAME_TITLE_PATTERN = /[<>:"/\\|?*\x00-\x1f]/g;

const DEFAULT_FILES = {
  'config/client.json': { language: 'uz', theme: 'dark', autoStart: false },
  'config/libraries.json': [],
  'logs/client.log': '',
  'logs/downloads.log': '',
  'logs/updater.log': '',
};

async function writeDefaultFile(root, relativePath, value) {
  const filePath = path.join(root, relativePath);
  try {
    await fs.writeFile(filePath, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`, {
      flag: 'wx',
    });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

async function ensureRuntimeLayout(root) {
  await Promise.all(DIRECTORY_PATHS.map((directory) => fs.mkdir(path.join(root, directory), { recursive: true })));
  await Promise.all(
    Object.entries(DEFAULT_FILES).map(([relativePath, value]) => writeDefaultFile(root, relativePath, value)),
  );
}

async function ensureAccountData(root, user) {
  const telegramId = String(user?.telegram_id || '');
  if (!/^\d{6,15}$/.test(telegramId)) {
    throw new Error('A valid Telegram ID is required to create local account data.');
  }

  const accountRoot = path.join(root, 'userdata', telegramId);
  await Promise.all([
    fs.mkdir(path.join(accountRoot, 'impressions'), { recursive: true }),
    fs.mkdir(path.join(accountRoot, 'games'), { recursive: true }),
  ]);

  const defaults = {
    'friends.json': [],
    'wishlist.json': [],
    'performance.json': { totalFuzzSeconds: 0, games: {} },
    'achievements.json': [],
    'settings.json': {},
  };
  await Promise.all(
    Object.entries(defaults).map(([fileName, value]) => writeDefaultFile(accountRoot, fileName, value)),
  );

  const profile = {
    id: String(user.id || ''),
    username: String(user.username || ''),
    email: String(user.email || ''),
    role: String(user.role || 'user'),
    telegram_id: telegramId,
    balance: Number(user.balance) || 0,
  };
  await fs.writeFile(path.join(accountRoot, 'profile.json'), `${JSON.stringify(profile, null, 2)}\n`);
  return accountRoot;
}

async function resolveInstalledGameShortcut(root, gameId) {
  const id = String(gameId || '');
  if (!GAME_ID_PATTERN.test(id)) {
    throw new Error('A valid game ID is required to launch a game.');
  }

  const gameDirectory = path.join(root, 'games', 'installed', id);
  let entries;
  try {
    entries = await fs.readdir(gameDirectory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') {
      const notInstalledError = new Error('This game is not installed in Fuzz Setup.');
      notInstalledError.code = 'GAME_NOT_INSTALLED';
      throw notInstalledError;
    }
    throw error;
  }

  const shortcuts = entries.filter(
    (entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === '.lnk',
  );
  if (shortcuts.length !== 1) {
    const error = new Error(shortcuts.length === 0
      ? 'The installed game shortcut was not found.'
      : 'Multiple shortcuts were found for this installed game.');
    error.code = shortcuts.length === 0 ? 'GAME_NOT_INSTALLED' : 'GAME_SHORTCUT_AMBIGUOUS';
    throw error;
  }

  return path.join(gameDirectory, shortcuts[0].name);
}

async function isGameInstalled(root, gameId, title) {
  try {
    await resolveInstalledGameShortcut(root, gameId);
    return true;
  } catch (error) {
    if (error.code !== 'GAME_NOT_INSTALLED' && error.code !== 'ENOENT') throw error;
  }

  const normalizedTitle = String(title || '').trim().toLocaleLowerCase();
  if (!normalizedTitle) return false;

  const installedRoot = path.join(root, 'games', 'installed');
  const manifestRoot = path.join(root, 'games', 'manifests');
  let directories;
  try {
    directories = await fs.readdir(installedRoot, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }

  for (const directory of directories) {
    if (!directory.isDirectory() || !GAME_ID_PATTERN.test(directory.name)) continue;
    try {
      const manifest = JSON.parse(await fs.readFile(path.join(manifestRoot, `${directory.name}.json`), 'utf8'));
      if (String(manifest.title || '').trim().toLocaleLowerCase() !== normalizedTitle) continue;
      await resolveInstalledGameShortcut(root, directory.name);
      return true;
    } catch (error) {
      if (error.code === 'GAME_NOT_INSTALLED' || error.code === 'ENOENT') continue;
      if (error instanceof SyntaxError) continue;
      throw error;
    }
  }
  return false;
}

function resolveGameShortcutPaths(root, gameId, title, rawUrl) {
  const id = String(gameId || '');
  if (!GAME_ID_PATTERN.test(id)) {
    throw new Error('A valid game ID is required to install a game.');
  }

  const name = String(title || '').trim();
  if (!name) throw new Error('A game title is required to install a game.');

  let gameUrl;
  try {
    gameUrl = new URL(String(rawUrl || ''));
  } catch {
    throw new Error('A valid game URL is required to install a game.');
  }
  if (!['http:', 'https:'].includes(gameUrl.protocol) || gameUrl.username || gameUrl.password) {
    throw new Error('Game URLs must use HTTP or HTTPS and cannot contain credentials.');
  }

  const safeTitle = name.replace(GAME_TITLE_PATTERN, '').replace(/[. ]+$/g, '').slice(0, 100).trim();
  if (!safeTitle) throw new Error('The game title cannot be used as a shortcut name.');

  const gameDirectory = path.join(root, 'games', 'installed', id);
  return {
    id,
    gameDirectory,
    shortcutPath: path.join(gameDirectory, `${id}.lnk`),
    manifestPath: path.join(root, 'games', 'manifests', `${id}.json`),
    title: name,
    gameUrl: gameUrl.toString(),
  };
}

module.exports = {
  ensureAccountData,
  ensureRuntimeLayout,
  isGameInstalled,
  resolveGameShortcutPaths,
  resolveInstalledGameShortcut,
};
