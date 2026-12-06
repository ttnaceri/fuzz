const relatedTables = ['bundle_games', 'user_wishlist', 'user_library', 'game_stats'];

export async function deleteGame(db, gameId) {
  const game = await db.prepare('SELECT id FROM games WHERE id = ?').bind(gameId).first();
  if (!game) return false;

  const existingTables = await db.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name IN (?, ?, ?, ?)
  `).bind(...relatedTables).all();
  const availableTables = new Set((existingTables.results || []).map(({ name }) => name));
  const statements = relatedTables
    .filter((table) => availableTables.has(table))
    .map((table) => db.prepare(`DELETE FROM ${table} WHERE game_id = ?`).bind(gameId));

  statements.push(db.prepare('DELETE FROM games WHERE id = ?').bind(gameId));
  await db.batch(statements);
  return true;
}
