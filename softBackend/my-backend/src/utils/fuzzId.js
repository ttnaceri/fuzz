import { generateNineDigitNumericId } from './numericId.js';

const migrationPromises = new WeakMap();
const FUZZ_ID_PATTERN = /^\d{9}$/;

export function canUpdateFuzzId(actorRole, currentFuzzId, requestedFuzzId) {
  return requestedFuzzId === undefined
    || String(requestedFuzzId) === currentFuzzId
    || actorRole === 'super_admin';
}

export function generateNumericFuzzId() {
  return generateNineDigitNumericId();
}

export async function ensureFuzzIdSchema(db) {
  let migration = migrationPromises.get(db);
  if (!migration) {
    migration = (async () => {
      const columns = await db.prepare('PRAGMA table_info(users)').all();
      if (!(columns.results || []).some((column) => column.name === 'fuzz_id')) {
        await db.prepare('ALTER TABLE users ADD COLUMN fuzz_id TEXT').run();
      }

      const users = await db.prepare('SELECT id, fuzz_id FROM users ORDER BY id').all();
      const used = new Set();
      const needsId = [];
      for (const user of users.results || []) {
        if (FUZZ_ID_PATTERN.test(String(user.fuzz_id || '')) && !used.has(user.fuzz_id)) {
          used.add(user.fuzz_id);
        } else {
          needsId.push(user);
        }
      }

      for (const user of needsId) {
        let fuzzId;
        do {
          fuzzId = generateNumericFuzzId();
        } while (used.has(fuzzId));
        used.add(fuzzId);
        await db.prepare('UPDATE users SET fuzz_id = ? WHERE id = ?').bind(fuzzId, user.id).run();
      }

      await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_fuzz_id ON users (fuzz_id)').run();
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

export async function generateUniqueFuzzId(db) {
  await ensureFuzzIdSchema(db);
  for (let attempt = 0; attempt < 20; attempt++) {
    const fuzzId = generateNumericFuzzId();
    const existing = await db.prepare('SELECT id FROM users WHERE fuzz_id = ?').bind(fuzzId).first();
    if (!existing) return fuzzId;
  }
  throw new Error('Could not allocate a unique Fuzz ID');
}
