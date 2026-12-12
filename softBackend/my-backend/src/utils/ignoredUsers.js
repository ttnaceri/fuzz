const schemaPromises = new WeakMap();

export function normalizeIgnoredIdentifier(input) {
  if (typeof input !== 'string') return null;
  const identifier = input.trim();
  if (/^\d+$/.test(identifier)) {
    return /^\d{6,15}$/.test(identifier)
      ? { type: 'telegram_id', value: identifier }
      : null;
  }
  if (/^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(identifier)) {
    return { type: 'telegram_username', value: identifier.slice(1).toLowerCase() };
  }
  if (/^[^\s@]+@[^\s@]+\.com$/i.test(identifier)) {
    return { type: 'email', value: identifier.toLowerCase() };
  }
  return null;
}

export async function ensureIgnoredUsersSchema(db) {
  let schema = schemaPromises.get(db);
  if (!schema) {
    schema = Promise.all([
      db.prepare(`
        CREATE TABLE IF NOT EXISTS ignored_users (
          id TEXT PRIMARY KEY,
          identifier_type TEXT NOT NULL,
          identifier_value TEXT NOT NULL,
          created_by TEXT,
          created_at INTEGER NOT NULL,
          UNIQUE (identifier_type, identifier_value)
        )
      `).run(),
      db.prepare(`
        CREATE TABLE IF NOT EXISTS telegram_identities (
          telegram_id TEXT PRIMARY KEY,
          username TEXT,
          updated_at INTEGER NOT NULL
        )
      `).run(),
    ]);
    schemaPromises.set(db, schema);
  }

  try {
    await schema;
  } catch (error) {
    schemaPromises.delete(db);
    throw error;
  }
}

export async function rememberTelegramIdentity(db, telegramId, username) {
  const normalizedTelegramId = String(telegramId ?? '').trim();
  if (!/^\d{6,15}$/.test(normalizedTelegramId)) return;
  const normalizedUsername = typeof username === 'string'
    && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username)
    ? username.toLowerCase()
    : null;
  if (!normalizedUsername) return;

  await ensureIgnoredUsersSchema(db);
  await db.prepare(`
    INSERT INTO telegram_identities (telegram_id, username, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(telegram_id) DO UPDATE SET
      username = excluded.username,
      updated_at = excluded.updated_at
  `).bind(normalizedTelegramId, normalizedUsername, Date.now()).run();
}

export async function findIgnoredUser(db, { email, telegramId } = {}) {
  await ensureIgnoredUsersSchema(db);
  return db.prepare(`
    SELECT ignored_users.id, ignored_users.identifier_type, ignored_users.identifier_value
    FROM ignored_users
    LEFT JOIN telegram_identities
      ON telegram_identities.telegram_id = ?
    WHERE (ignored_users.identifier_type = 'telegram_id' AND ignored_users.identifier_value = ?)
      OR (ignored_users.identifier_type = 'email' AND lower(ignored_users.identifier_value) = lower(?))
      OR (
        ignored_users.identifier_type = 'telegram_username'
        AND lower(ignored_users.identifier_value) = lower(telegram_identities.username)
      )
    LIMIT 1
  `).bind(
    String(telegramId ?? ''),
    String(telegramId ?? ''),
    String(email ?? ''),
  ).first();
}

export async function findUserForIgnoredIdentifier(db, identifier) {
  await ensureIgnoredUsersSchema(db);
  const identityQuery = `
    SELECT users.id, users.role, users.role_id, users.ban_previous_role, users.ban_previous_role_id
    FROM users
    LEFT JOIN telegram_identities ON telegram_identities.telegram_id = users.telegram_id
  `;
  const whereByType = {
    email: 'lower(users.email) = lower(?)',
    telegram_id: 'users.telegram_id = ?',
    telegram_username: 'lower(telegram_identities.username) = lower(?)',
  };
  const where = whereByType[identifier.type];
  if (!where) return null;
  return db.prepare(`${identityQuery} WHERE ${where} LIMIT 1`)
    .bind(identifier.value).first();
}
