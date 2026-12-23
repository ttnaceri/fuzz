function getGenres(game) {
  const genres = Array.isArray(game.genres)
    ? game.genres
    : typeof game.genre === 'string'
      ? game.genre.split(',')
      : [];

  return [...new Set(genres
    .filter((genre) => genre != null)
    .map((genre) => String(genre).trim().toLocaleLowerCase())
    .filter(Boolean))];
}

function isUnavailable(game) {
  return game.available === false
    || game.available === 0
    || game.available === '0'
    || game.availability === 'unavailable';
}

export function getGameRecommendations({
  games = [],
  library = [],
  wishlist = [],
  popularGames = [],
  limit = 12,
} = {}) {
  const resultLimit = Math.max(0, Math.floor(Number(limit) || 0));
  if (resultLimit === 0) return [];

  const ownedIds = new Set(library.map((game) => String(game.id)));
  const wishlistIds = new Set(wishlist.map((game) => String(game.id)));
  const preferences = new Map();

  for (const [items, weight] of [[library, 1], [wishlist, 2]]) {
    for (const game of items) {
      for (const genre of getGenres(game)) {
        preferences.set(genre, (preferences.get(genre) || 0) + weight);
      }
    }
  }

  const popularRanks = new Map(popularGames.map((game, index) => [String(game.id), index]));
  const candidates = games.filter((game) => (
    !isUnavailable(game)
    && !ownedIds.has(String(game.id))
    && !wishlistIds.has(String(game.id))
  ));

  return candidates
    .map((game) => {
      const affinity = getGenres(game).reduce((score, genre) => score + (preferences.get(genre) || 0), 0);
      const popularRank = popularRanks.get(String(game.id));
      const popularityBoost = popularRank === undefined ? 0 : Math.max(0, 1 - popularRank / Math.max(popularGames.length, 1));
      return { game, score: affinity + popularityBoost * 0.25, popularRank };
    })
    .sort((left, right) => (
      right.score - left.score
      || (left.popularRank ?? Number.MAX_SAFE_INTEGER) - (right.popularRank ?? Number.MAX_SAFE_INTEGER)
      || String(left.game.title || '').localeCompare(String(right.game.title || ''))
    ))
    .slice(0, resultLimit)
    .map(({ game }) => game);
}
