import { api } from './api.js';

export async function installOwnedGameShortcut(game) {
  if (!window.fuzzDesktop) throw new Error('Fuzz desktop features are not available.');

  const { game_url: gameUrl } = await api.get(`/api/games/${game.id}/play`);
  if (!gameUrl) throw new Error('The game does not have a valid launch URL.');

  return window.fuzzDesktop.installGame({
    id: game.id,
    title: game.title,
    url: gameUrl,
  });
}
