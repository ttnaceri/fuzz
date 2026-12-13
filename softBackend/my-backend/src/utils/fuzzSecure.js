import { createToken, verifyToken } from './jwt.js';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const ENROLLMENT_TTL_MS = 10 * 60 * 1000;
const MAX_CHALLENGE_ATTEMPTS = 5;
const schemaMigrations = new WeakMap();

export async function ensureFuzzSecureSchema(db) {
  let migration = schemaMigrations.get(db);
  if (!migration) {
    migration = (async () => {
      for (const [column, definition] of [
        ['secure_secret', 'TEXT'],
        ['secure_enabled_at', 'INTEGER'],
        ['secure_first_login_completed', 'INTEGER NOT NULL DEFAULT 0'],
        ['ban_reason', 'TEXT'],
        ['ban_expires_at', 'INTEGER'],
        ['ban_previous_role', 'TEXT'],
        ['ban_previous_role_id', 'TEXT'],
      ]) {
        try {
          await db.prepare(`ALTER TABLE users ADD COLUMN ${column} ${definition}`).run();
        } catch (error) {
          if (!String(error?.message || error).toLowerCase().includes('duplicate column name')) throw error;
        }
      }

      await db.prepare(`
        CREATE TABLE IF NOT EXISTS fuzz_secure_challenges (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          purpose TEXT NOT NULL,
          mode TEXT NOT NULL DEFAULT 'my_device',
          guest_hours INTEGER NOT NULL DEFAULT 1,
          pending_secret TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          used_at INTEGER
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS user_ban_history (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          banned_at INTEGER NOT NULL,
          unbanned_at INTEGER
        )
      `).run();
      await db.prepare(`
        CREATE INDEX IF NOT EXISTS idx_user_ban_history_user
        ON user_ban_history(user_id, unbanned_at, banned_at)
      `).run();
      await db.prepare(`
        INSERT INTO user_ban_history (id, user_id, banned_at)
        SELECT lower(hex(randomblob(16))), users.id, ?
        FROM users
        WHERE users.role = 'banned'
          AND NOT EXISTS (
            SELECT 1 FROM user_ban_history
            WHERE user_ban_history.user_id = users.id
              AND user_ban_history.unbanned_at IS NULL
          )
      `).bind(Date.now()).run();
      for (const [column, definition] of [
        ['telegram_code_hash', 'TEXT'],
        ['telegram_code_expires_at', 'INTEGER'],
        ['telegram_code_used_at', 'INTEGER'],
        ['telegram_code_sent_at', 'INTEGER'],
      ]) {
        try {
          await db.prepare(`ALTER TABLE fuzz_secure_challenges ADD COLUMN ${column} ${definition}`).run();
        } catch (error) {
          if (!String(error?.message || error).toLowerCase().includes('duplicate column name')) throw error;
        }
      }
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

export function generateFuzzSecureSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = 0;
  let value = 0;
  let secret = '';

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      secret += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) secret += BASE32[(value << (5 - bits)) & 31];
  return secret;
}

function decodeBase32(secret) {
  const normalized = String(secret || '').replace(/[\s=-]/g, '').toUpperCase();
  if (!normalized || !/^[A-Z2-7]+$/.test(normalized)) {
    throw new Error('Fuzz Secure secret format is invalid.');
  }

  const bytes = [];
  let bits = 0;
  let value = 0;
  for (const character of normalized) {
    value = (value << 5) | BASE32.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

export async function generateFuzzSecureCode(secret, timestamp = Date.now()) {
  const counter = BigInt(Math.floor(timestamp / 30_000));
  const message = new Uint8Array(8);
  let remaining = counter;
  for (let index = message.length - 1; index >= 0; index -= 1) {
    message[index] = Number(remaining & 255n);
    remaining >>= 8n;
  }

  const key = await crypto.subtle.importKey(
    'raw',
    decodeBase32(secret),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = digest[digest.length - 1] & 15;
  const binary = (
    ((digest[offset] & 127) << 24)
    | (digest[offset + 1] << 16)
    | (digest[offset + 2] << 8)
    | digest[offset + 3]
  );
  return String(binary % 1_000_000).padStart(6, '0');
}

function codesMatch(expected, submitted) {
  let difference = expected.length ^ submitted.length;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ (submitted.charCodeAt(index) || 0);
  }
  return difference === 0;
}

export async function verifyFuzzSecureCode(secret, submitted, timestamp = Date.now()) {
  if (!/^\d{6}$/.test(String(submitted || ''))) return false;
  for (const offset of [-30_000, 0, 30_000]) {
    const expected = await generateFuzzSecureCode(secret, timestamp + offset);
    if (codesMatch(expected, submitted)) return true;
  }
  return false;
}

async function getEncryptionKey(env) {
  if (!env?.JWT_SECRET) throw new Error('JWT_SECRET sozlanmagan');
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.JWT_SECRET),
    'HKDF',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode('fuzz-secure-storage-v1'),
      info: new TextEncoder().encode('totp-secret-encryption'),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function encodeBase64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

function decodeBase64(value) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

export async function encryptFuzzSecureSecret(secret, env) {
  const key = await getEncryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(secret),
  );
  return `${encodeBase64(iv)}.${encodeBase64(new Uint8Array(ciphertext))}`;
}

export async function decryptFuzzSecureSecret(encrypted, env) {
  const [encodedIv, encodedCiphertext] = String(encrypted || '').split('.');
  if (!encodedIv || !encodedCiphertext) throw new Error('Fuzz Secure secret is invalid.');
  const key = await getEncryptionKey(env);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decodeBase64(encodedIv) },
    key,
    decodeBase64(encodedCiphertext),
  );
  return new TextDecoder().decode(plaintext);
}

export async function createFuzzSecureChallenge({
  db,
  env,
  userId,
  purpose,
  mode = 'my_device',
  guestHours = 1,
  secret = null,
}) {
  if (!['login', 'enroll', 'reset'].includes(purpose)) throw new Error('Fuzz Secure challenge purpose is invalid.');
  await ensureFuzzSecureSchema(db);
  const now = Date.now();
  const expiresAt = now + (purpose === 'login' ? CHALLENGE_TTL_MS : ENROLLMENT_TTL_MS);
  const id = crypto.randomUUID();
  const pendingSecret = secret ? await encryptFuzzSecureSecret(secret, env) : null;

  await db.prepare(`
    DELETE FROM fuzz_secure_challenges
    WHERE expires_at <= ? OR (used_at IS NOT NULL AND created_at <= ?)
  `).bind(now, now - 24 * 60 * 60 * 1000).run();
  await db.prepare(`
    INSERT INTO fuzz_secure_challenges
      (id, user_id, purpose, mode, guest_hours, pending_secret, attempts, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).bind(id, userId, purpose, mode, guestHours, pendingSecret, now, expiresAt).run();

  const tokenPurpose = purpose === 'login'
    ? 'fuzz_secure_login'
    : purpose === 'reset' ? 'fuzz_secure_reset' : 'fuzz_secure_setup';
  const ttlSeconds = Math.ceil((expiresAt - now) / 1000);
  const token = await createToken({ sub: userId, purpose: tokenPurpose, challengeId: id }, env, ttlSeconds);
  return { token, expiresAt };
}

export async function findFuzzSecureChallenge(db, env, token, purpose) {
  let payload;
  try {
    payload = await verifyToken(token, env);
  } catch {
    return null;
  }

  const expectedPurpose = purpose === 'login'
    ? 'fuzz_secure_login'
    : purpose === 'reset' ? 'fuzz_secure_reset' : 'fuzz_secure_setup';
  if (
    payload?.purpose !== expectedPurpose
    || typeof payload.sub !== 'string'
    || typeof payload.challengeId !== 'string'
  ) return null;

  const challenge = await db.prepare(`
    SELECT * FROM fuzz_secure_challenges
    WHERE id = ? AND user_id = ? AND purpose = ?
  `).bind(payload.challengeId, payload.sub, purpose).first();
  if (
    !challenge
    || challenge.used_at
    || Number(challenge.expires_at) <= Date.now()
    || Number(challenge.attempts) >= MAX_CHALLENGE_ATTEMPTS
  ) return null;

  return { payload, challenge };
}

export async function recordFuzzSecureAttempt(db, challengeId) {
  const result = await db.prepare(`
    UPDATE fuzz_secure_challenges
    SET attempts = attempts + 1
    WHERE id = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?
  `).bind(challengeId, Date.now(), MAX_CHALLENGE_ATTEMPTS).run();
  return result?.meta?.changes === 1;
}

export async function consumeFuzzSecureChallenge(db, challengeId) {
  const result = await db.prepare(`
    UPDATE fuzz_secure_challenges SET used_at = ?
    WHERE id = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?
  `).bind(Date.now(), challengeId, Date.now(), MAX_CHALLENGE_ATTEMPTS).run();
  return result?.meta?.changes === 1;
}

export async function restoreExpiredUserBan(db, user) {
  if (
    user?.role !== 'banned'
    || user.ban_expires_at == null
    || Number(user.ban_expires_at) > Date.now()
  ) return user;

  const now = Date.now();
  const results = await db.batch([
    db.prepare(`
      UPDATE users
      SET role = COALESCE(NULLIF(ban_previous_role, 'banned'), 'user'),
          role_id = ban_previous_role_id,
          ban_previous_role = NULL, ban_previous_role_id = NULL,
          ban_reason = NULL, ban_expires_at = NULL
      WHERE id = ? AND role = 'banned' AND ban_expires_at IS NOT NULL AND ban_expires_at <= ?
    `).bind(user.id, now),
    db.prepare(`
      UPDATE user_ban_history SET unbanned_at = ?
      WHERE user_id = ? AND unbanned_at IS NULL AND changes() = 1
    `).bind(now, user.id),
  ]);
  const result = results?.[0];
  if (result?.meta?.changes === 1) {
    return {
      ...user,
      role: user.ban_previous_role && user.ban_previous_role !== 'banned'
        ? user.ban_previous_role
        : 'user',
      role_id: user.ban_previous_role_id || null,
      ban_previous_role: null,
      ban_previous_role_id: null,
      ban_reason: null,
      ban_expires_at: null,
    };
  }

  return db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
}

export async function restoreExpiredUserBans(db, now = Date.now()) {
  const results = await db.batch([
    db.prepare(`
      UPDATE users
      SET role = COALESCE(NULLIF(ban_previous_role, 'banned'), 'user'),
          role_id = ban_previous_role_id,
          ban_previous_role = NULL, ban_previous_role_id = NULL,
          ban_reason = NULL, ban_expires_at = NULL
      WHERE role = 'banned' AND ban_expires_at IS NOT NULL AND ban_expires_at <= ?
    `).bind(now),
    db.prepare(`
      UPDATE user_ban_history SET unbanned_at = ?
      WHERE unbanned_at IS NULL
        AND user_id IN (SELECT id FROM users WHERE role != 'banned')
    `).bind(now),
  ]);
  return results?.[0];
}

export async function banUser(db, userId, { reason, expiresAt }) {
  const target = await db.prepare('SELECT role, role_id, ban_previous_role, ban_previous_role_id FROM users WHERE id = ?')
    .bind(userId).first();
  if (!target) return false;

  const previousRole = target.role === 'banned'
    ? (target.ban_previous_role || 'user')
    : target.role;
  const previousRoleId = target.role === 'banned'
    ? target.ban_previous_role_id
    : target.role_id;
  const now = Date.now();
  const results = await db.batch([
    db.prepare(`
      UPDATE users
      SET role = 'banned', role_id = NULL, ban_previous_role = ?, ban_previous_role_id = ?,
          ban_reason = ?, ban_expires_at = ?
      WHERE id = ?
    `).bind(previousRole, previousRoleId || null, reason, expiresAt, userId),
    db.prepare(`
      INSERT INTO user_ban_history (id, user_id, banned_at)
      SELECT ?, ?, ?
      WHERE changes() = 1 AND NOT EXISTS (
        SELECT 1 FROM user_ban_history
        WHERE user_id = ? AND unbanned_at IS NULL
      )
    `).bind(crypto.randomUUID(), userId, now, userId),
  ]);
  return results?.[0]?.meta?.changes === 1;
}

export async function unbanUser(db, userId) {
  const target = await db.prepare('SELECT role FROM users WHERE id = ?').bind(userId).first();
  if (!target) return false;
  if (target.role !== 'banned') return false;

  const now = Date.now();
  const results = await db.batch([
    db.prepare(`
      UPDATE users
      SET role = COALESCE(NULLIF(ban_previous_role, 'banned'), 'user'),
          role_id = ban_previous_role_id,
          ban_previous_role = NULL, ban_previous_role_id = NULL,
          ban_reason = NULL, ban_expires_at = NULL
      WHERE id = ? AND role = 'banned'
    `).bind(userId),
    db.prepare(`
      UPDATE user_ban_history SET unbanned_at = ?
      WHERE user_id = ? AND unbanned_at IS NULL AND changes() = 1
    `).bind(now, userId),
  ]);
  return results?.[0]?.meta?.changes === 1;
}
