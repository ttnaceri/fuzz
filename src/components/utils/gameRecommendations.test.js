import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getGameRecommendations } from './gameRecommendations.js';

describe('game recommendations', () => {
  it('prefers wishlist genres, excludes owned and wishlisted games, and skips unavailable games', () => {
    const games = [
      { id: 'owned', title: 'Owned', genres: ['RPG'] },
      { id: 'wishlisted', title: 'Wishlist', genres: ['RPG'] },
      { id: 'rpg', title: 'RPG', genres: ['rpg'] },
      { id: 'adventure', title: 'Adventure', genre: 'Adventure' },
      { id: 'unavailable', title: 'Unavailable', genre: 'RPG', available: false },
    ];

    const recommendations = getGameRecommendations({
      games,
      library: [games[0]],
      wishlist: [games[1]],
    });

    assert.deepEqual(recommendations.map((game) => game.id), ['rpg', 'adventure']);
  });

  it('uses popular games as a cold-start fallback and does not mutate inputs', () => {
    const games = [
      { id: 'newer', title: 'Newer' },
      { id: 'popular', title: 'Popular' },
    ];
    const popularGames = [{ id: 'popular' }, { id: 'newer' }];

    const recommendations = getGameRecommendations({ games, popularGames });

    assert.deepEqual(recommendations.map((game) => game.id), ['popular', 'newer']);
    assert.deepEqual(games.map((game) => game.id), ['newer', 'popular']);
  });

  it('returns no more games than the requested limit', () => {
    const games = Array.from({ length: 5 }, (_, id) => ({ id, title: `Game ${id}` }));

    assert.equal(getGameRecommendations({ games, limit: 2 }).length, 2);
  });
});
