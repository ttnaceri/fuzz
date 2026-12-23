const schemaPromises = new WeakMap();

export async function ensureProgressSchema(db) {
  let migration = schemaPromises.get(db);
  if (!migration) {
    migration = (async () => {
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS addon_wishlist (
          user_id TEXT NOT NULL,
          addon_id TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (user_id, addon_id)
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS playtime_seasons (
          id TEXT PRIMARY KEY,
          title_uz TEXT NOT NULL,
          title_ru TEXT NOT NULL DEFAULT '',
          title_en TEXT NOT NULL DEFAULT '',
          starts_at INTEGER NOT NULL,
          ends_at INTEGER NOT NULL,
          goal_seconds INTEGER NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS game_sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          game_id TEXT NOT NULL,
          mode TEXT NOT NULL DEFAULT 'single-player',
          status TEXT NOT NULL DEFAULT 'active',
          started_at INTEGER NOT NULL,
          ended_at INTEGER,
          last_heartbeat_at INTEGER NOT NULL,
          played_seconds INTEGER NOT NULL DEFAULT 0,
          version TEXT,
          result TEXT,
          score INTEGER NOT NULL DEFAULT 0
        )
      `).run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_game_sessions_progress ON game_sessions(user_id, started_at, played_seconds)').run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_playtime_seasons_dates ON playtime_seasons(starts_at, ends_at)').run();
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
