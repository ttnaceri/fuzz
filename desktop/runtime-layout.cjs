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

module.exports = { ensureAccountData, ensureRuntimeLayout };
