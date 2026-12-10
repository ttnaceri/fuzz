const migrationPromises = new WeakMap();
export const FUZZ_LOGIN_PATTERN = /^[a-zA-Z0-9_]{3,24}$/;

export function isValidFuzzLogin(value) {
  return typeof value === 'string' && FUZZ_LOGIN_PATTERN.test(value);
}

export async function ensureFuzzLoginSchema(db) {
  let migration = migrationPromises.get(db);
  if (!migration) {
    migration = (async () => {
      const columns = await db.prepare('PRAGMA table_info(users)').all();
      const names = new Set((columns.results || []).map((column) => column.name));
      if (!names.has('fuzz_login')) {
        await db.prepare('ALTER TABLE users ADD COLUMN fuzz_login TEXT').run();
      }

      await db.prepare('DROP INDEX IF EXISTS idx_users_username_lower').run();
      await db.prepare('DROP INDEX IF EXISTS idx_users_fuzz_id').run();
      if (names.has('fuzz_id')) {
        await db.prepare('ALTER TABLE users DROP COLUMN fuzz_id').run();
      }
      await db.prepare(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_fuzz_login_lower
        ON users (lower(fuzz_login))
        WHERE fuzz_login IS NOT NULL AND trim(fuzz_login) != ''
      `).run();
    })();
    migrationPromises.set(db, migration);
  }

  try {
    await migration;
  } catch (error) {
    migrationPromises.delete(db);
    throw error;
  }
}
