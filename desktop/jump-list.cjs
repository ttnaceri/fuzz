const GAME_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const MAX_RECENT_GAMES = 5;

function normalizeRecentGames(games) {
  if (!Array.isArray(games)) return [];
  const seen = new Set();
  const recent = [];
  for (const game of games) {
    const id = String(game?.id || '');
    const title = String(game?.title || '').trim().slice(0, 100);
    if (!GAME_ID_PATTERN.test(id) || !title || seen.has(id)) continue;
    seen.add(id);
    recent.push({ id, title });
    if (recent.length === MAX_RECENT_GAMES) break;
  }
  return recent;
}

function buildFuzzJumpList({ executablePath, appPath, isPackaged, recentGames = [] }) {
  const executableArgs = (args) => isPackaged ? args : [appPath, ...args];
  const task = (title, args) => ({
    type: 'task',
    title,
    program: executablePath,
    args: executableArgs(args),
    iconPath: executablePath,
    iconIndex: 0,
  });

  const categories = [];
  const recentItems = normalizeRecentGames(recentGames).map((game) => task(game.title, ['--open-game', game.id]));
  if (recentItems.length) {
    categories.push({ type: 'custom', name: 'Recent Games', items: recentItems });
  }
  categories.push({
    type: 'tasks',
    items: [
      task('Store', ['--open-page', 'store']),
      task('Library', ['--open-page', 'library']),
      task('Community', ['--open-page', 'community']),
      task('Friends', ['--open-page', 'friends']),
      task('Settings', ['--open-page', 'settings']),
    ],
  });
  return categories;
}

module.exports = { buildFuzzJumpList, normalizeRecentGames };
