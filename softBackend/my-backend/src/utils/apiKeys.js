export const API_KEY_SCOPES = ['catalog:read', 'promocodes:validate'];

export async function ensureApiKeyTable(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      key_value TEXT NOT NULL,
      key_prefix TEXT,
      description TEXT,
      permissions TEXT,
      expires_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  const columns = await db.prepare('PRAGMA table_info(api_keys)').all();
  if ((columns.results || []).some((column) => column.name === 'key_prefix')) return;

  try {
    await db.prepare('ALTER TABLE api_keys ADD COLUMN key_prefix TEXT').run();
  } catch (error) {
    const updatedColumns = await db.prepare('PRAGMA table_info(api_keys)').all();
    if (!(updatedColumns.results || []).some((column) => column.name === 'key_prefix')) {
      throw error;
    }
  }
}

export async function hashApiKey(key) {
  const bytes = new TextEncoder().encode(key);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function parseApiKeyScopes(value) {
  try {
    const scopes = JSON.parse(value || '[]');
    return Array.isArray(scopes) ? scopes.filter((scope) => API_KEY_SCOPES.includes(scope)) : [];
  } catch {
    return [];
  }
}

export async function authorizeApiKey(db, key, requiredScope) {
  if (!key || !/^fz_live_[0-9a-f]{32}$/.test(key)) {
    return { ok: false, status: 401, error: 'API kalit noto‘g‘ri yoki kiritilmagan' };
  }

  await ensureApiKeyTable(db);
  const keyHash = await hashApiKey(key);
  const record = await db.prepare('SELECT id, permissions, expires_at FROM api_keys WHERE key_value = ?')
    .bind(keyHash)
    .first();
  if (!record) return { ok: false, status: 401, error: 'API kalit noto‘g‘ri yoki bekor qilingan' };
  if (record.expires_at && new Date(record.expires_at).getTime() <= Date.now()) {
    return { ok: false, status: 401, error: 'API kalit muddati tugagan' };
  }

  const scopes = parseApiKeyScopes(record.permissions);
  if (!scopes.includes(requiredScope)) {
    return { ok: false, status: 403, error: 'API kalitda bu amal uchun ruxsat yo‘q' };
  }

  return { ok: true, keyId: record.id };
}
