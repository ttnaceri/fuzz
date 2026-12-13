const schemaPromises = new WeakMap();

export async function ensureIgnoredUsersSchema(db) {
  let migration = schemaPromises.get(db);
  if (!migration) {
    migration = (async () => {
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS ignored_user_rules (
          id TEXT PRIMARY KEY,
          identifier_value TEXT NOT NULL UNIQUE,
          identifier_type TEXT NOT NULL CHECK (
            identifier_type IN ('telegram_username', 'email', 'telegram_id')
          ),
          created_by TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();
      try {
        await db.prepare('ALTER TABLE users ADD COLUMN telegram_username TEXT').run();
      } catch (error) {
        if (!String(error?.message || error).toLowerCase().includes('duplicate column name')) throw error;
      }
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

export async function findIgnoredUserRule(db, user) {
  await ensureIgnoredUsersSchema(db);
  const rawTelegramUsername = String(user?.telegram_username || user?.telegramUsername || '').trim().toLowerCase();
  const telegramUsername = rawTelegramUsername
    ? (rawTelegramUsername.startsWith('@') ? rawTelegramUsername : `@${rawTelegramUsername}`)
    : '';
  return db.prepare(`
    SELECT id, identifier_value, identifier_type
    FROM ignored_user_rules
    WHERE (identifier_type = 'telegram_username' AND identifier_value = ?)
      OR (identifier_type = 'email' AND identifier_value = ?)
      OR (identifier_type = 'telegram_id' AND identifier_value = ?)
    LIMIT 1
  `).bind(
    telegramUsername,
    String(user?.email || '').trim().toLowerCase(),
    String(user?.telegram_id || user?.telegramId || '').trim(),
  ).first();
}

function normalizeIdentifier(value) {
  const identifier = String(value || '').trim();
  if (/^@[A-Za-z0-9_]{5,32}$/.test(identifier)) {
    return { value: identifier.toLowerCase(), type: 'telegram_username' };
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(identifier)) {
    return { value: identifier.toLowerCase(), type: 'email' };
  }
  if (/^\d{5,20}$/.test(identifier)) {
    return { value: identifier, type: 'telegram_id' };
  }
  return null;
}

export function parseIgnoredUserIdentifiers(rawValues) {
  const values = Array.isArray(rawValues)
    ? rawValues
    : typeof rawValues === 'string' ? rawValues.split(/[\n,]+/) : [];
  const identifiers = [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
  if (!identifiers.length) return { error: 'Kamida bitta Telegram username, email yoki Telegram ID kiriting.' };
  if (identifiers.length > 10) return { error: 'Bir martada ko‘pi bilan 10 ta qiymat qo‘shish mumkin.' };

  const normalized = identifiers.map(normalizeIdentifier);
  if (normalized.some((identifier) => !identifier)) {
    return { error: 'Har bir qiymat Telegram @username, email yoki raqamlardan iborat Telegram ID bo‘lishi kerak.' };
  }
  return { identifiers: normalized };
}
