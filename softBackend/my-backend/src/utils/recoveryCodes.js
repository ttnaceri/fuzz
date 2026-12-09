import { hashOpaqueToken } from './oneTimeTokens.js';

export async function ensureRecoveryCodesTable(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS fuzz_recovery_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      code_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      used_at INTEGER
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_fuzz_recovery_codes_user
    ON fuzz_recovery_codes (user_id, used_at)
  `).run();
}

export function createRecoveryCodes(count = 10) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  return Array.from({ length: count }, () => {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const value = Array.from(bytes, (byte) => alphabet[byte & 31]).join('');
    return `${value.slice(0, 6)}-${value.slice(6, 12)}-${value.slice(12, 18)}-${value.slice(18)}`;
  });
}

export async function hashRecoveryCode(code) {
  return hashOpaqueToken(String(code || '').replace(/[^A-Z0-9]/gi, '').toUpperCase());
}

export async function recoveryCodeStatements(db, userId, codes, now = Date.now()) {
  await ensureRecoveryCodesTable(db);
  const statements = [db.prepare('DELETE FROM fuzz_recovery_codes WHERE user_id = ?').bind(userId)];
  for (const code of codes) {
    statements.push(db.prepare(`
      INSERT INTO fuzz_recovery_codes (id, user_id, code_hash, created_at)
      VALUES (?, ?, ?, ?)
    `).bind(crypto.randomUUID(), userId, await hashRecoveryCode(code), now));
  }
  return statements;
}

export async function findRecoveryCode(db, userId, code) {
  await ensureRecoveryCodesTable(db);
  const codeHash = await hashRecoveryCode(code);
  const row = await db.prepare(`
    SELECT id FROM fuzz_recovery_codes
    WHERE user_id = ? AND code_hash = ? AND used_at IS NULL
  `).bind(userId, codeHash).first();
  return row ? { id: row.id, codeHash } : null;
}
