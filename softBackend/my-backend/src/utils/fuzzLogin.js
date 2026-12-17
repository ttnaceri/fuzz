const migrationPromises = new WeakMap();
export const FUZZ_LOGIN_PATTERN = /^[a-zA-Z0-9_]{3,24}$/;
export const FUZZ_ID_PATTERN = /^\d{9}$/;

export function isValidFuzzLogin(value) {
  return typeof value === 'string' && FUZZ_LOGIN_PATTERN.test(value);
}

export function isValidFuzzId(value) {
  return typeof value === 'string' && FUZZ_ID_PATTERN.test(value);
}

export function generateFuzzId(usedIds = new Set()) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const random = new Uint32Array(1);
    crypto.getRandomValues(random);
    const fuzzId = String(100_000_000 + (random[0] % 900_000_000));
    if (!usedIds.has(fuzzId)) return fuzzId;
  }
  throw new Error('Could not generate an available Fuzz ID');
}

export async function generateUniqueFuzzId(db) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const fuzzId = generateFuzzId();
    const existing = await db.prepare('SELECT id FROM users WHERE fuzz_id = ?').bind(fuzzId).first();
    if (!existing) return fuzzId;
  }
  throw new Error('Could not generate a unique Fuzz ID');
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
      if (!names.has('fuzz_id')) {
        await db.prepare('ALTER TABLE users ADD COLUMN fuzz_id TEXT').run();
      }

      await db.prepare('DROP INDEX IF EXISTS idx_users_username_lower').run();
      const users = await db.prepare('SELECT id, fuzz_id FROM users ORDER BY id').all();
      const usedIds = new Set();
      const updates = [];
      for (const user of users.results || []) {
        const existingId = typeof user.fuzz_id === 'string' ? user.fuzz_id : '';
        const fuzzId = isValidFuzzId(existingId) && !usedIds.has(existingId)
          ? existingId
          : generateFuzzId(usedIds);
        usedIds.add(fuzzId);
        if (fuzzId !== existingId) {
          updates.push(db.prepare('UPDATE users SET fuzz_id = ? WHERE id = ?').bind(fuzzId, user.id));
        }
      }
      for (let index = 0; index < updates.length; index += 100) {
        await db.batch(updates.slice(index, index + 100));
      }
      await db.prepare(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_fuzz_login_lower
        ON users (lower(fuzz_login))
        WHERE fuzz_login IS NOT NULL AND trim(fuzz_login) != ''
      `).run();
      await db.prepare(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_public_fuzz_id
        ON users (fuzz_id)
        WHERE fuzz_id IS NOT NULL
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
