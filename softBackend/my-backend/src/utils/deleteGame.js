import { resolveGameId } from './gameIds.js';

const relatedTables = [
  'bundle_games',
  'user_wishlist',
  'user_library',
  'game_stats',
  'legacy_game_ids',
  'game_results',
  'active_game_sessions',
];

export async function deleteGame(db, gameId) {
  const resolvedGameId = await resolveGameId(db, gameId);
  const game = await db.prepare('SELECT id FROM games WHERE id = ?').bind(resolvedGameId).first();
  if (!game) return false;

  const existingTables = await db.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name IN (?, ?, ?, ?, ?, ?, ?)
  `).bind(...relatedTables).all();
  const availableTables = new Set((existingTables.results || []).map(({ name }) => name));
  const statements = relatedTables
    .filter((table) => availableTables.has(table))
    .map((table) => db.prepare(`DELETE FROM ${table} WHERE game_id = ?`).bind(game.id));

  statements.push(db.prepare('DELETE FROM games WHERE id = ?').bind(game.id));
  await db.batch(statements);
  return true;
}
