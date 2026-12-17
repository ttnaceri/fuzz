const schemaPromises = new WeakMap();
const PLAYER_ID_PATTERN = /^[0-9]{9}$/;

async function ensureGamePlayerIdentitySchema(db) {
  let migration = schemaPromises.get(db);
  if (!migration) {
    migration = (async () => {
      const columns = await db.prepare('PRAGMA table_info(users)').all();
      if (!(columns.results || []).some((column) => column.name === 'game_player_id')) {
        await db.prepare('ALTER TABLE users ADD COLUMN game_player_id TEXT').run();
      }
      await db.prepare(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_game_player_id
        ON users(game_player_id) WHERE game_player_id IS NOT NULL
      `).run();
    })();
    schemaPromises.set(db, migration);
  }

  try {
    await migration;
  } catch (error) {
    schemaPromises.delete(db);
    throw error;
  }
}

export async function getOrCreateGamePlayerIdentity(db, userId) {
  await ensureGamePlayerIdentitySchema(db);
  let user = await db.prepare(
    'SELECT id, username, game_player_id FROM users WHERE id = ?'
  ).bind(userId).first();
  if (!user) throw new Error('Authenticated game player does not exist');
  if (PLAYER_ID_PATTERN.test(String(user.game_player_id || ''))) {
    return { id: user.game_player_id, name: user.username || '' };
  }
  if (user.game_player_id != null && user.game_player_id !== '') {
    throw new Error('Stored game player ID is invalid');
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = String(100_000_000 + Math.floor(Math.random() * 900_000_000));
    try {
      await db.prepare(`
        UPDATE users SET game_player_id = ?
        WHERE id = ? AND game_player_id IS NULL
      `).bind(candidate, userId).run();
    } catch (error) {
      if (/unique constraint/i.test(String(error?.message || error))) continue;
      throw error;
    }

    user = await db.prepare(
      'SELECT id, username, game_player_id FROM users WHERE id = ?'
    ).bind(userId).first();
    if (!user) throw new Error('Authenticated game player does not exist');
    if (PLAYER_ID_PATTERN.test(String(user.game_player_id || ''))) {
      return { id: user.game_player_id, name: user.username || '' };
    }
  }

  throw new Error('Could not allocate a unique game player ID');
}
