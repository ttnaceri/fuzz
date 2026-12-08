export const ACTIVATION_CODE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ACTIVATION_CODE_MAX_ATTEMPTS = 5;

export async function ensureFirstPasswordTable(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS first_password_codes (
      user_id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      used_at TEXT,
      created_at INTEGER NOT NULL
    );
  `).run();
}

export function generateActivationCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const value = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  return value.match(/.{4}/g).join('-');
}

export function normalizeActivationCode(code) {
  const normalized = String(code || '').replace(/-/g, '').trim().toUpperCase();
  return /^[0-9A-F]{16}$/.test(normalized) ? normalized : null;
}

export async function hashActivationCode(code) {
  const normalized = normalizeActivationCode(code);
  if (!normalized) throw new Error('Activation code format is invalid');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
