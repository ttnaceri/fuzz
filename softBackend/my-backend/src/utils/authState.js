import { createToken } from './jwt.js';

const schemaMigrations = new WeakMap();

export async function ensureAuthStateSchema(db) {
  let migration = schemaMigrations.get(db);
  if (!migration) {
    migration = (async () => {
      const columns = await db.prepare('PRAGMA table_info(users)').all();
      const userColumns = columns.results || [];
      if (!userColumns.some((column) => column.name === 'auth_version')) {
        await db.prepare('ALTER TABLE users ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 0').run();
      }
      if (!userColumns.some((column) => column.name === 'security_restricted_until')) {
        await db.prepare('ALTER TABLE users ADD COLUMN security_restricted_until INTEGER NOT NULL DEFAULT 0').run();
      }
      if (!userColumns.some((column) => column.name === 'last_login_at')) {
        await db.prepare('ALTER TABLE users ADD COLUMN last_login_at INTEGER').run();
      }
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS auth_security_events (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          event_type TEXT NOT NULL,
          details TEXT,
          created_at INTEGER NOT NULL
        )
      `).run();
      await db.prepare(`
        CREATE INDEX IF NOT EXISTS idx_auth_security_events_user
        ON auth_security_events (user_id, created_at)
      `).run();
    })();
    schemaMigrations.set(db, migration);
  }

  try {
    await migration;
  } catch (error) {
    schemaMigrations.delete(db);
    throw error;
  }
}

export async function createUserSessionToken(db, env, userId, ttlSeconds) {
  await ensureAuthStateSchema(db);
  const row = await db.prepare('SELECT auth_version FROM users WHERE id = ?').bind(userId).first();
  if (!row) throw new Error('Cannot create a session for a missing user');
  await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(Date.now(), userId).run();
  return createToken({ sub: userId, ver: Number(row.auth_version || 0) }, env, ttlSeconds);
}
