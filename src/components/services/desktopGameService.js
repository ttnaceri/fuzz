import { api } from './api.js';

export async function installOwnedGame(game, mode) {
  if (!window.fuzzDesktop) throw new Error('Fuzz desktop features are not available.');

  const { game_url: gameUrl, archive_url: archiveUrl } = await api.get(`/api/games/${game.id}/play`);
  if (mode === 'local') {
    if (!archiveUrl) throw new Error('The game does not have a local archive.');
    return window.fuzzDesktop.installLocalGame({
      id: game.id,
      title: game.title,
      archiveUrl,
    });
  }
  if (!gameUrl) throw new Error('The game does not have a valid launch URL.');

  return window.fuzzDesktop.installGame({
    id: game.id,
    title: game.title,
    url: gameUrl,
  });
}
