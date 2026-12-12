import { Hono } from 'hono';
import { hashPassword, verifyPassword } from './utils/password.js';
import {
  createNumericCode,
  createOpaqueToken,
  hashNumericCode,
  hashOpaqueToken,
} from './utils/oneTimeTokens.js';
import { createUserSessionToken, ensureAuthStateSchema } from './utils/authState.js';
import { ensureFuzzLoginSchema } from './utils/fuzzLogin.js';
import { ensureRoleSchema, parseRolePermissions } from './middleware/auth.js';
import {
  encryptFuzzSecureSecret,
  ensureFuzzSecureSchema,
  generateFuzzSecureSecret,
  restoreExpiredUserBan,
} from './utils/fuzzSecure.js';
import { ensureRecoveryCodesTable } from './utils/recoveryCodes.js';

const RECOVERY_TTL_MS = 5 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 10;
const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*\d).{10,}$/i;
const GENERIC_RESPONSE = {
  message: 'Agar akkaunt topilsa va Telegram bot orqali bog‘langan bo‘lsa, tiklash kodi yuboriladi.',
};
const CODE_TTL_MS = 5 * 60 * 1000;
const CODE_MAX_ATTEMPTS = 5;
const RESET_SESSION_TTL_SECONDS = 60 * 60 * 24 * 365;

export async function ensureResetTable(db) {
  await ensureFuzzLoginSchema(db);
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS password_recovery_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      created_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_password_recovery_user
    ON password_recovery_tokens (user_id, created_at)
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS password_recovery_requests (
      id TEXT PRIMARY KEY,
      request_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_password_recovery_requests
    ON password_recovery_requests (request_hash, created_at)
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS password_recovery_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      used_at TEXT,
      created_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_password_recovery_codes_user
    ON password_recovery_codes (user_id, created_at)
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS username_recovery_challenges (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      telegram_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      used_at TEXT,
      created_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_username_recovery_challenges_user
    ON username_recovery_challenges (user_id, created_at)
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS username_recovery_requests (
      id TEXT PRIMARY KEY,
      request_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_username_recovery_requests
    ON username_recovery_requests (request_hash, created_at)
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS account_help_challenges (
      id TEXT PRIMARY KEY,
      request_token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT,
      purpose TEXT NOT NULL,
      code_hash TEXT,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      verified_at INTEGER,
      used_at INTEGER,
      created_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS account_help_reports (
      id TEXT PRIMARY KEY,
      identifier TEXT NOT NULL,
      telegram_contact TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS secure_reset_challenges (
      id TEXT PRIMARY KEY,
      request_token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT,
      telegram_id TEXT,
      code_hash TEXT,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      used_at INTEGER,
      created_at INTEGER NOT NULL
    )
  `).run();
  await ensureAuthStateSchema(db);
  await ensureFuzzSecureSchema(db);
  await ensureRoleSchema(db);
}

async function sendTelegramCode(env, chatId, text) {
  if (!env.BOT_TOKEN) return false;
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
    }),
  });
  const result = await response.json();
  return result.ok === true;
}

async function requestFingerprint(c, identifier) {
  const ip = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
  return hashOpaqueToken(`${ip}|${identifier.toLowerCase()}`);
}

async function findAccountCandidates(db, value) {
  const normalized = value.trim();
  if (!normalized || normalized.length > 254) return [];

  if (normalized.includes('@')) {
    const rows = await db.prepare(
      'SELECT id FROM users WHERE lower(email) = lower(?) LIMIT 10',
    ).bind(normalized).all();
    return (rows.results || []).map((row) => row.id);
  }

  if (/^\d+(?:\.\d{1,2})?$/.test(normalized) && normalized.includes('.')) {
    const rows = await db.prepare(
      'SELECT id FROM users WHERE ABS(balance - ?) < 0.005 LIMIT 10',
    ).bind(Number(normalized)).all();
    return (rows.results || []).map((row) => row.id);
  }

  const conditions = ['lower(username) = lower(?)', 'lower(fuzz_login) = lower(?)'];
  const bindings = [normalized, normalized];
  if (/^\d{6,15}$/.test(normalized)) {
    conditions.push('telegram_id = ?');
    bindings.push(normalized);
  }
  const rows = await db.prepare(
    `SELECT id FROM users WHERE ${conditions.join(' OR ')} LIMIT 10`,
  ).bind(...bindings).all();
  return (rows.results || []).map((row) => row.id);
}

const app = new Hono();

app.post('/auth/secure-reset/start', async (c) => {
  try {
    await ensureResetTable(c.env.DB);
    const body = await c.req.json();
    const telegramId = String(body.telegramId || '').trim();
    if (!/^\d{6,15}$/.test(telegramId)) {
      return c.json({ error: 'Telegram ID 6–15 raqamdan iborat bo‘lishi kerak' }, 400);
    }
    if (!c.env.BOT_TOKEN) {
      return c.json({ error: 'Telegram tasdiqlash kodi yuborilmadi. Keyinroq qayta urinib ko‘ring.' }, 503);
    }

    const requestToken = createOpaqueToken();
    const challengeId = crypto.randomUUID();
    const now = Date.now();
    await c.env.DB.prepare('DELETE FROM password_recovery_requests WHERE created_at <= ?')
      .bind(now - 24 * 60 * 60 * 1000).run();
    const requestHash = await requestFingerprint(c, `secure-reset|${telegramId}`);
    const recent = await c.env.DB.prepare(`
      SELECT id FROM password_recovery_requests
      WHERE request_hash = ? AND created_at > ?
    `).bind(requestHash, now - 60_000).first();
    if (recent) {
      c.header('Retry-After', '60');
      return c.json({ error: 'Yangi kod so‘rashdan oldin 60 soniya kuting' }, 429);
    }
    await c.env.DB.prepare(`
      INSERT INTO password_recovery_requests (id, request_hash, created_at)
      VALUES (?, ?, ?)
    `).bind(crypto.randomUUID(), requestHash, now).run();

    const user = await c.env.DB.prepare(
      'SELECT id FROM users WHERE telegram_id = ?',
    ).bind(telegramId).first();
    const code = user && c.env.BOT_TOKEN ? createNumericCode(5) : null;
    const codeHash = code
      ? await hashNumericCode(c.env.JWT_SECRET, challengeId, 'secure-reset', code)
      : null;
    await c.env.DB.prepare(`
      INSERT INTO secure_reset_challenges
        (id, request_token_hash, user_id, telegram_id, code_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
      challengeId,
      await hashOpaqueToken(requestToken),
      user?.id || null,
      user ? telegramId : null,
      codeHash,
      now + CODE_TTL_MS,
      now,
    ).run();

    if (code) {
      try {
        const sent = await sendTelegramCode(
          c.env,
          telegramId,
          `Fuzz Secure tiklash kodi: <code>${code}</code>. Kod bir marta ishlaydi va 5 daqiqa amal qiladi.`,
        );
        if (!sent) throw new Error('Telegram rejected the verification code');
      } catch (error) {
        await c.env.DB.batch([
          c.env.DB.prepare('DELETE FROM secure_reset_challenges WHERE id = ?').bind(challengeId),
          c.env.DB.prepare('DELETE FROM password_recovery_requests WHERE request_hash = ?').bind(requestHash),
        ]);
        console.error('[secure-reset] Telegram notification failed:', error?.message || error);
        return c.json({ error: 'Telegram tasdiqlash kodi yuborilmadi. Keyinroq qayta urinib ko‘ring.' }, 503);
      }
    }
    return c.json({
      message: 'Agar Telegram ID akkauntga ulangan bo‘lsa, bot kod yuboradi.',
      requestToken,
    });
  } catch (error) {
    console.error('[secure-reset] Start failed:', error?.message || error);
    return c.json({ error: 'Fuzz Secure tiklash so‘rovini yuborib bo‘lmadi' }, 500);
  }
});

app.post('/auth/secure-reset/verify', async (c) => {
  try {
    await ensureResetTable(c.env.DB);
    await ensureRecoveryCodesTable(c.env.DB);
    const { requestToken, code } = await c.req.json();
    if (typeof requestToken !== 'string' || !requestToken || !/^\d{5}$/.test(String(code || ''))) {
      return c.json({ error: 'Tasdiqlash kodi noto‘g‘ri yoki eskirgan' }, 400);
    }
    const now = Date.now();
    const challenge = await c.env.DB.prepare(`
      SELECT id, user_id, telegram_id, code_hash, attempts
      FROM secure_reset_challenges
      WHERE request_token_hash = ? AND expires_at > ? AND used_at IS NULL
    `).bind(await hashOpaqueToken(requestToken), now).first();
    if (!challenge || !challenge.user_id || !challenge.code_hash
      || Number(challenge.attempts) >= CODE_MAX_ATTEMPTS) {
      return c.json({ error: 'Tasdiqlash kodi noto‘g‘ri yoki eskirgan' }, 401);
    }
    const codeHash = await hashNumericCode(c.env.JWT_SECRET, challenge.id, 'secure-reset', String(code));
    if (codeHash !== challenge.code_hash) {
      await c.env.DB.prepare(`
        UPDATE secure_reset_challenges SET attempts = attempts + 1
        WHERE id = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?
      `).bind(challenge.id, now, CODE_MAX_ATTEMPTS).run();
      return c.json({ error: 'Tasdiqlash kodi noto‘g‘ri yoki eskirgan' }, 401);
    }

    const user = await c.env.DB.prepare(`
      SELECT users.id, users.fuzz_login, users.username, users.email, users.telegram_id,
        users.role, users.role_id, users.balance, users.secure_secret, users.auth_version,
        roles.name AS custom_role_name, roles.permissions AS custom_role_permissions
      FROM users LEFT JOIN roles ON roles.id = users.role_id
      WHERE users.id = ?
    `).bind(challenge.user_id).first();
    if (!user) return c.json({ error: 'Akkaunt topilmadi' }, 404);
    const banState = await restoreExpiredUserBan(c.env.DB, user);
    if (banState?.role === 'banned') return c.json({ error: 'Akkaunt bloklangan' }, 403);

    const claimId = crypto.randomUUID();
    const nextAuthVersion = Number(user.auth_version || 0) + 1;
    const secureSecret = await encryptFuzzSecureSecret(generateFuzzSecureSecret(), c.env);
    const result = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE secure_reset_challenges SET used_at = ?
        WHERE id = ? AND request_token_hash = ? AND code_hash = ?
          AND expires_at > ? AND attempts < ? AND used_at IS NULL
      `).bind(
        claimId,
        challenge.id,
        await hashOpaqueToken(requestToken),
        codeHash,
        now,
        CODE_MAX_ATTEMPTS,
      ),
      c.env.DB.prepare(`
        UPDATE users SET secure_secret = ?, secure_enabled_at = ?,
          auth_version = ?, security_restricted_until = ?,
          secure_first_login_completed = 1
        WHERE id = ? AND telegram_id = ? AND auth_version = ? AND role != 'banned'
      `).bind(
        secureSecret,
        now,
        nextAuthVersion,
        now + 24 * 60 * 60 * 1000,
        user.id,
        challenge.telegram_id,
        Number(user.auth_version || 0),
      ),
      c.env.DB.prepare(`
        UPDATE secure_reset_challenges SET used_at = ?
        WHERE user_id = ? AND used_at IS NULL
      `).bind(now, user.id),
      c.env.DB.prepare(`
        UPDATE fuzz_secure_challenges SET used_at = ?
        WHERE user_id = ? AND used_at IS NULL
      `).bind(now, user.id),
      c.env.DB.prepare('DELETE FROM fuzz_recovery_codes WHERE user_id = ?')
        .bind(user.id),
      c.env.DB.prepare(`
        INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
        SELECT ?, ?, 'fuzz_secure_reset', NULL, ?
        WHERE EXISTS (
          SELECT 1 FROM users WHERE id = ? AND secure_secret = ? AND auth_version = ?
        )
      `).bind(crypto.randomUUID(), user.id, now, user.id, secureSecret, nextAuthVersion),
    ]);
    if (result?.[0]?.meta?.changes !== 1
      || result?.[1]?.meta?.changes !== 1
      || result?.[5]?.meta?.changes !== 1) {
      return c.json({ error: 'Tasdiqlash kodi eskirgan yoki ishlatilgan' }, 410);
    }

    const token = await createUserSessionToken(c.env.DB, c.env, user.id, RESET_SESSION_TTL_SECONDS);
    return c.json({
      token,
      user: {
        id: user.id,
        fuzz_login: user.fuzz_login || null,
        username: user.username,
        email: user.email || null,
        telegram_id: user.telegram_id || null,
        role: user.role || 'user',
        roleName: user.custom_role_name || user.role || 'user',
        roleId: user.role_id || null,
        permissions: parseRolePermissions(user.custom_role_permissions),
        balance: Number(user.balance || 0),
      },
      mode: 'my_device',
      ttlSeconds: RESET_SESSION_TTL_SECONDS,
    });
  } catch (error) {
    console.error('[secure-reset] Verification failed:', error?.message || error);
    return c.json({ error: 'Fuzz Secure tiklanmadi' }, 500);
  }
});

app.post('/auth/account-help/start', async (c) => {
  try {
    await ensureResetTable(c.env.DB);
    const body = await c.req.json();
    const purpose = body.purpose === 'password' ? 'password' : 'username';
    const values = Array.isArray(body.details)
      ? [...new Set(body.details.filter((value) => typeof value === 'string').map((value) => value.trim()).filter(Boolean))]
      : [];
    const knownPassword = typeof body.knownPassword === 'string' ? body.knownPassword : '';
    if (!values.length || values.length > 5) {
      return c.json({ error: 'Bitta yoki bir nechta akkaunt ma’lumotini kiriting' }, 400);
    }

    const fingerprint = await requestFingerprint(c, `${purpose}|${values.join('|')}`);
    const now = Date.now();
    await c.env.DB.prepare('DELETE FROM password_recovery_requests WHERE created_at <= ?')
      .bind(now - 24 * 60 * 60 * 1000).run();
    const recent = await c.env.DB.prepare(`
      SELECT id FROM password_recovery_requests
      WHERE request_hash = ? AND created_at > ?
    `).bind(fingerprint, now - 60_000).first();
    if (recent) return c.json({
      message: 'Moslikni aniqlash uchun yana bir akkaunt ma’lumotini kiriting.',
      needsMoreDetails: true,
    });
    await c.env.DB.prepare(`
      INSERT INTO password_recovery_requests (id, request_hash, created_at)
      VALUES (?, ?, ?)
    `).bind(crypto.randomUUID(), fingerprint, now).run();

    let candidates = null;
    for (const value of values) {
      const matches = new Set(await findAccountCandidates(c.env.DB, value));
      candidates = candidates === null
        ? matches
        : new Set([...candidates].filter((id) => matches.has(id)));
    }
    if (candidates?.size > 1 && knownPassword) {
      const candidateIds = [...candidates];
      const placeholders = candidateIds.map(() => '?').join(', ');
      const rows = await c.env.DB.prepare(
        `SELECT id, password FROM users WHERE id IN (${placeholders})`,
      ).bind(...candidateIds).all();
      const matchingIds = [];
      for (const row of rows.results || []) {
        if ((await verifyPassword(knownPassword, row.password)).ok) matchingIds.push(row.id);
      }
      candidates = new Set(matchingIds);
    }
    if (candidates?.size !== 1) {
      return c.json({
        message: 'Moslikni aniqlash uchun yana bir akkaunt ma’lumotini kiriting.',
        needsMoreDetails: true,
      });
    }

    const requestToken = createOpaqueToken();
    const challengeId = crypto.randomUUID();
    const user = await c.env.DB.prepare(
      'SELECT id, telegram_id FROM users WHERE id = ?',
    ).bind([...candidates][0]).first();

    const code = user?.telegram_id && c.env.BOT_TOKEN ? createNumericCode(5) : null;
    const codeHash = code
      ? await hashNumericCode(c.env.JWT_SECRET, challengeId, `account-help-${purpose}`, code)
      : null;
    await c.env.DB.prepare(`
      INSERT INTO account_help_challenges
        (id, request_token_hash, user_id, purpose, code_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
      challengeId,
      await hashOpaqueToken(requestToken),
      user?.id || null,
      purpose,
      codeHash,
      now + CODE_TTL_MS,
      now,
    ).run();

    if (code && user?.telegram_id) {
      try {
        const sent = await sendTelegramCode(
          c.env,
          user.telegram_id,
          `Fuzz akkauntni tiklash kodi: <code>${code}</code>. Kod bir marta ishlaydi va 5 daqiqa amal qiladi.`,
        );
        if (!sent) {
          await c.env.DB.prepare('DELETE FROM account_help_challenges WHERE id = ?')
            .bind(challengeId).run();
          console.error('[account-help] Telegram rejected the verification code');
        }
      } catch (error) {
        await c.env.DB.prepare('DELETE FROM account_help_challenges WHERE id = ?')
          .bind(challengeId).run();
        console.error('[account-help] Telegram notification failed:', error?.message || error);
      }
    }
    return c.json({
      message: 'Agar akkaunt topilsa, Telegram bot orqali kod yuboriladi.',
      requestToken,
    });
  } catch (error) {
    console.error('[account-help] Recovery request failed:', error?.message || error);
    return c.json({ error: 'Tiklash so‘rovini bajarib bo‘lmadi' }, 500);
  }
});

app.post('/auth/account-help/complete', async (c) => {
  try {
    await ensureResetTable(c.env.DB);
    const { requestToken, code, newPassword } = await c.req.json();
    if (typeof requestToken !== 'string' || !requestToken || !/^\d{5}$/.test(String(code || ''))) {
      return c.json({ error: 'Tasdiqlash kodi noto‘g‘ri yoki eskirgan' }, 400);
    }
    const password = typeof newPassword === 'string' ? newPassword : '';
    const now = Date.now();
    const challenge = await c.env.DB.prepare(`
      SELECT id, user_id, purpose, code_hash, attempts
      FROM account_help_challenges
      WHERE request_token_hash = ? AND expires_at > ? AND used_at IS NULL
    `).bind(await hashOpaqueToken(requestToken), now).first();
    if (!challenge || !challenge.user_id || !challenge.code_hash
      || Number(challenge.attempts) >= CODE_MAX_ATTEMPTS) {
      return c.json({ error: 'Tasdiqlash kodi noto‘g‘ri yoki eskirgan' }, 401);
    }

    const submittedHash = await hashNumericCode(
      c.env.JWT_SECRET,
      challenge.id,
      `account-help-${challenge.purpose}`,
      String(code),
    );
    if (submittedHash !== challenge.code_hash) {
      await c.env.DB.prepare(`
        UPDATE account_help_challenges SET attempts = attempts + 1
        WHERE id = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?
      `).bind(challenge.id, now, CODE_MAX_ATTEMPTS).run();
      return c.json({ error: 'Tasdiqlash kodi noto‘g‘ri yoki eskirgan' }, 401);
    }
    if (challenge.purpose === 'password'
      && (!PASSWORD_PATTERN.test(password) || password.length < MIN_PASSWORD_LENGTH)) {
      return c.json({ error: 'Parol kamida 10 belgi bo‘lib, harf va raqamni o‘z ichiga olishi kerak' }, 400);
    }

    const claimId = crypto.randomUUID();
    const statements = [
      c.env.DB.prepare(`
        UPDATE account_help_challenges SET used_at = ?, verified_at = ?
        WHERE id = ? AND request_token_hash = ? AND code_hash = ?
          AND expires_at > ? AND attempts < ? AND used_at IS NULL
      `).bind(
        claimId,
        now,
        challenge.id,
        await hashOpaqueToken(requestToken),
        submittedHash,
        now,
        CODE_MAX_ATTEMPTS,
      ),
    ];
    if (challenge.purpose === 'password') {
      statements.push(c.env.DB.prepare(`
        UPDATE users SET password = ?, auth_version = COALESCE(auth_version, 0) + 1
        WHERE id = ? AND EXISTS (
          SELECT 1 FROM account_help_challenges WHERE id = ? AND used_at = ?
        )
      `).bind(await hashPassword(password), challenge.user_id, challenge.id, claimId));
    }
    const results = await c.env.DB.batch(statements);
    if (results?.[0]?.meta?.changes !== 1
      || (challenge.purpose === 'password' && results?.[1]?.meta?.changes !== 1)) {
      return c.json({ error: 'Tasdiqlash kodi noto‘g‘ri yoki eskirgan' }, 410);
    }

    if (challenge.purpose === 'password') {
      await c.env.DB.prepare(`
        INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
        VALUES (?, ?, 'password_recovered', NULL, ?)
      `).bind(crypto.randomUUID(), challenge.user_id, now).run();
      return c.json({ message: 'Parol yangilandi. Yangi parol bilan qayta kiring.' });
    }
    const user = await c.env.DB.prepare('SELECT fuzz_login FROM users WHERE id = ?')
      .bind(challenge.user_id).first();
    return c.json({ fuzzLogin: user?.fuzz_login || null });
  } catch (error) {
    console.error('[account-help] Verification failed:', error?.message || error);
    return c.json({ error: 'Tiklash so‘rovini yakunlab bo‘lmadi' }, 500);
  }
});

app.post('/auth/account-help/report', async (c) => {
  try {
    await ensureResetTable(c.env.DB);
    const body = await c.req.json();
    const identifier = String(body.identifier || '').trim();
    const telegramContact = String(body.telegramContact || '').trim();
    const validIdentifier = /^[A-Za-z0-9_]{3,24}$/.test(identifier)
      || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(identifier);
    const validContact = /^@[A-Za-z0-9_]{5,32}$/.test(telegramContact)
      || /^\d{6,10}$/.test(telegramContact);
    if (!validIdentifier || !validContact) {
      return c.json({ error: 'Fuzz Login/email va Telegram ID yoki @username kiriting' }, 400);
    }
    const requestHash = await requestFingerprint(c, `hacked-report|${identifier}|${telegramContact}`);
    const now = Date.now();
    await c.env.DB.prepare('DELETE FROM password_recovery_requests WHERE created_at <= ?')
      .bind(now - 24 * 60 * 60 * 1000).run();
    const recent = await c.env.DB.prepare(`
      SELECT id FROM password_recovery_requests
      WHERE request_hash = ? AND created_at > ?
    `).bind(requestHash, now - 60_000).first();
    if (recent) return c.json({ message: 'So‘rovingiz qo‘llab-quvvatlash xizmatiga yuborildi.' });
    await c.env.DB.prepare(`
      INSERT INTO password_recovery_requests (id, request_hash, created_at)
      VALUES (?, ?, ?)
    `).bind(crypto.randomUUID(), requestHash, now).run();
    await c.env.DB.prepare(`
      INSERT INTO account_help_reports (id, identifier, telegram_contact, created_at)
      VALUES (?, ?, ?, ?)
    `).bind(crypto.randomUUID(), identifier, telegramContact, now).run();
    return c.json({ message: 'So‘rovingiz qo‘llab-quvvatlash xizmatiga yuborildi.' });
  } catch (error) {
    console.error('[account-help] Support report failed:', error?.message || error);
    return c.json({ error: 'Yordam so‘rovini yuborib bo‘lmadi' }, 500);
  }
});

app.post('/auth/reset/start', async (c) => {
  try {
    await ensureResetTable(c.env.DB);
    const body = await c.req.json();
    const identifier = String(
      body.identifier || body.username || body.telegramId || '',
    ).trim();
    if (!identifier || identifier.length > 254) return c.json(GENERIC_RESPONSE);

    const requestHash = await requestFingerprint(c, identifier);
    const now = Date.now();
    const recent = await c.env.DB.prepare(`
      SELECT id FROM password_recovery_requests
      WHERE request_hash = ? AND created_at > ?
    `).bind(requestHash, now - 60_000).first();
    if (recent) return c.json(GENERIC_RESPONSE);

    await c.env.DB.prepare('DELETE FROM password_recovery_requests WHERE created_at <= ?')
      .bind(now - 24 * 60 * 60 * 1000).run();
    await c.env.DB.prepare(`
      INSERT INTO password_recovery_requests (id, request_hash, created_at)
      VALUES (?, ?, ?)
    `).bind(crypto.randomUUID(), requestHash, now).run();

    const user = await c.env.DB.prepare(`
      SELECT id, telegram_id FROM users
      WHERE fuzz_login = ? COLLATE NOCASE
      LIMIT 1
    `).bind(identifier).first();
    if (user?.telegram_id && c.env.BOT_TOKEN) {
      const code = createNumericCode(5);
      const challengeId = crypto.randomUUID();
      const expiresAt = now + CODE_TTL_MS;
      const codeHash = await hashNumericCode(c.env.JWT_SECRET, challengeId, 'password-recovery', code);
      await c.env.DB.prepare('DELETE FROM password_recovery_codes WHERE user_id = ?')
        .bind(user.id).run();
      await c.env.DB.prepare(`
        INSERT INTO password_recovery_codes
          (id, user_id, code_hash, expires_at, attempts, created_at)
        VALUES (?, ?, ?, ?, 0, ?)
      `).bind(challengeId, user.id, codeHash, expiresAt, now).run();

      try {
        const sent = await sendTelegramCode(
          c.env,
          user.telegram_id,
          `Fuzz parolni tiklash kodi: <code>${code}</code>. Kod bir marta ishlaydi va 5 daqiqa amal qiladi.`,
        );
        if (!sent) {
          await c.env.DB.prepare('DELETE FROM password_recovery_codes WHERE id = ?')
            .bind(challengeId).run();
          console.error('[password-recovery] Telegram rejected the recovery code');
        }
      } catch (error) {
        await c.env.DB.prepare('DELETE FROM password_recovery_codes WHERE id = ?')
          .bind(challengeId).run();
        console.error('[password-recovery] Telegram notification failed:', error?.message || error);
      }
    }
    return c.json(GENERIC_RESPONSE);
  } catch (error) {
    console.error('[password-recovery] Start failed:', error?.message || error);
    return c.json(GENERIC_RESPONSE);
  }
});

app.post('/auth/reset/verify', (c) => c.json({ error: '5 xonali Telegram kodini yangi parol bilan birga kiriting.' }, 410));

app.post('/auth/username-recovery/start', async (c) => {
  try {
    await ensureResetTable(c.env.DB);
    const body = await c.req.json();
    const telegramId = String(body.telegramId || '').trim();
    if (!/^\d{6,15}$/.test(telegramId)) return c.json({ message: 'Agar akkaunt topilsa, Telegram bot orqali kod yuboriladi.' });

    const requestHash = await requestFingerprint(c, telegramId);
    const now = Date.now();
    const recent = await c.env.DB.prepare(`
      SELECT id FROM username_recovery_requests
      WHERE request_hash = ? AND created_at > ?
    `).bind(requestHash, now - 60_000).first();
    if (recent) return c.json({ message: 'Agar akkaunt topilsa, Telegram bot orqali kod yuboriladi.' });
    await c.env.DB.prepare('DELETE FROM username_recovery_requests WHERE created_at <= ?')
      .bind(now - 24 * 60 * 60 * 1000).run();
    await c.env.DB.prepare(`
      INSERT INTO username_recovery_requests (id, request_hash, created_at)
      VALUES (?, ?, ?)
    `).bind(crypto.randomUUID(), requestHash, now).run();

    const user = await c.env.DB.prepare(`
      SELECT id, telegram_id FROM users WHERE telegram_id = ? LIMIT 1
    `).bind(telegramId).first();
    if (user && c.env.BOT_TOKEN) {
      const code = createNumericCode(7);
      const challengeId = crypto.randomUUID();
      const expiresAt = now + CODE_TTL_MS;
      const codeHash = await hashNumericCode(c.env.JWT_SECRET, challengeId, 'username-recovery', code);
      await c.env.DB.prepare('DELETE FROM username_recovery_challenges WHERE user_id = ?')
        .bind(user.id).run();
      await c.env.DB.prepare(`
        INSERT INTO username_recovery_challenges
          (id, user_id, telegram_id, code_hash, expires_at, attempts, created_at)
        VALUES (?, ?, ?, ?, ?, 0, ?)
      `).bind(challengeId, user.id, telegramId, codeHash, expiresAt, now).run();

      try {
        const sent = await sendTelegramCode(
          c.env,
          telegramId,
          `Fuzz username tiklash kodi: <code>${code}</code>. Kod bir marta ishlaydi va 5 daqiqa amal qiladi.`,
        );
        if (!sent) {
          await c.env.DB.prepare('DELETE FROM username_recovery_challenges WHERE id = ?')
            .bind(challengeId).run();
          console.error('[username-recovery] Telegram rejected the verification code');
        }
      } catch (error) {
        await c.env.DB.prepare('DELETE FROM username_recovery_challenges WHERE id = ?')
          .bind(challengeId).run();
        console.error('[username-recovery] Telegram notification failed:', error?.message || error);
      }
    }
    return c.json({ message: 'Agar akkaunt topilsa, Telegram bot orqali kod yuboriladi.' });
  } catch (error) {
    console.error('[username-recovery] Start failed:', error?.message || error);
    return c.json({ message: 'Agar akkaunt topilsa, Telegram bot orqali kod yuboriladi.' });
  }
});

app.post('/auth/username-recovery/verify', async (c) => {
  try {
    await ensureResetTable(c.env.DB);
    const { telegramId: rawTelegramId, code } = await c.req.json();
    const telegramId = String(rawTelegramId || '').trim();
    if (!/^\d{6,15}$/.test(telegramId) || !/^\d{7}$/.test(String(code || ''))) {
      return c.json({ error: 'Tasdiqlash kodi noto‘g‘ri yoki eskirgan' }, 400);
    }
    const now = Date.now();
    const challenge = await c.env.DB.prepare(`
      SELECT id, user_id, code_hash, attempts FROM username_recovery_challenges
      WHERE telegram_id = ? AND expires_at > ? AND used_at IS NULL
      ORDER BY created_at DESC LIMIT 1
    `).bind(telegramId, now).first();
    if (!challenge || Number(challenge.attempts) >= CODE_MAX_ATTEMPTS) {
      return c.json({ error: 'Tasdiqlash kodi eskirgan yoki ishlatilgan' }, 410);
    }
    const codeHash = await hashNumericCode(
      c.env.JWT_SECRET,
      challenge.id,
      'username-recovery',
      String(code),
    );
    if (codeHash !== challenge.code_hash) {
      await c.env.DB.prepare(`
        UPDATE username_recovery_challenges SET attempts = attempts + 1
        WHERE id = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?
      `).bind(challenge.id, now, CODE_MAX_ATTEMPTS).run();
      return c.json({ error: 'Tasdiqlash kodi noto‘g‘ri yoki eskirgan' }, 401);
    }

    const claimId = crypto.randomUUID();
    const result = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE username_recovery_challenges SET used_at = ?
        WHERE id = ? AND user_id = ? AND telegram_id = ? AND code_hash = ?
          AND expires_at > ? AND attempts < ? AND used_at IS NULL
      `).bind(claimId, challenge.id, challenge.user_id, telegramId, codeHash, now, CODE_MAX_ATTEMPTS),
      c.env.DB.prepare(`
        INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
        SELECT ?, ?, 'username_recovered', NULL, ?
        WHERE EXISTS (
          SELECT 1 FROM username_recovery_challenges
          WHERE id = ? AND used_at = ?
        )
      `).bind(crypto.randomUUID(), challenge.user_id, now, challenge.id, claimId),
      c.env.DB.prepare('DELETE FROM username_recovery_challenges WHERE id = ? AND used_at = ?')
        .bind(challenge.id, claimId),
    ]);
    if (result?.[0]?.meta?.changes !== 1 || result?.[1]?.meta?.changes !== 1) {
      return c.json({ error: 'Tasdiqlash kodi eskirgan yoki ishlatilgan' }, 410);
    }
    const user = await c.env.DB.prepare('SELECT username FROM users WHERE id = ?')
      .bind(challenge.user_id).first();
    if (!user?.username) throw new Error('Verified username-recovery account is missing its username');
    return c.json({ username: user.username });
  } catch (error) {
    console.error('[username-recovery] Verification failed:', error?.message || error);
    return c.json({ error: 'Username tiklanmadi' }, 500);
  }
});

app.post('/auth/reset/code/complete', async (c) => {
  try {
    await ensureResetTable(c.env.DB);
    const { identifier: rawIdentifier, code, newPassword } = await c.req.json();
    const identifier = String(rawIdentifier || '').trim();
    if (!identifier || identifier.length > 254 || !/^\d{5}$/.test(String(code || ''))) {
      return c.json({ error: 'Tiklash kodi yoki ma’lumot noto‘g‘ri' }, 400);
    }
    if (typeof newPassword !== 'string'
      || !PASSWORD_PATTERN.test(newPassword)
      || newPassword.length < MIN_PASSWORD_LENGTH) {
      return c.json({ error: 'Parol kamida 10 belgi bo‘lib, harf va raqamni o‘z ichiga olishi kerak' }, 400);
    }

    const user = await c.env.DB.prepare(`
      SELECT id, telegram_id FROM users
      WHERE fuzz_login = ? COLLATE NOCASE
      LIMIT 1
    `).bind(identifier).first();
    if (!user?.telegram_id) {
      return c.json({ error: 'Tiklash kodi yoki ma’lumot noto‘g‘ri' }, 401);
    }
    const now = Date.now();
    const challenge = await c.env.DB.prepare(`
      SELECT id, code_hash, attempts FROM password_recovery_codes
      WHERE user_id = ? AND expires_at > ? AND used_at IS NULL
      ORDER BY created_at DESC LIMIT 1
    `).bind(user.id, now).first();
    if (!challenge || Number(challenge.attempts) >= CODE_MAX_ATTEMPTS) {
      return c.json({ error: 'Tiklash kodi eskirgan yoki ishlatilgan' }, 410);
    }
    const codeHash = await hashNumericCode(
      c.env.JWT_SECRET,
      challenge.id,
      'password-recovery',
      String(code),
    );
    if (codeHash !== challenge.code_hash) {
      await c.env.DB.prepare(`
        UPDATE password_recovery_codes SET attempts = attempts + 1
        WHERE id = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?
      `).bind(challenge.id, now, CODE_MAX_ATTEMPTS).run();
      return c.json({ error: 'Tiklash kodi yoki ma’lumot noto‘g‘ri' }, 401);
    }

    const passwordHash = await hashPassword(newPassword);
    const claimId = crypto.randomUUID();
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE password_recovery_codes SET used_at = ?
        WHERE id = ? AND user_id = ? AND code_hash = ? AND expires_at > ?
          AND attempts < ? AND used_at IS NULL
      `).bind(claimId, challenge.id, user.id, codeHash, now, CODE_MAX_ATTEMPTS),
      c.env.DB.prepare(`
        UPDATE users SET password = ?, auth_version = COALESCE(auth_version, 0) + 1,
          security_restricted_until = ?
        WHERE id = ? AND EXISTS (
          SELECT 1 FROM password_recovery_codes WHERE id = ? AND used_at = ?
        )
      `).bind(passwordHash, now + 24 * 60 * 60 * 1000, user.id, challenge.id, claimId),
      c.env.DB.prepare(`
        INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
        SELECT ?, ?, 'password_recovered', NULL, ?
        WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND password = ?)
          AND EXISTS (
            SELECT 1 FROM password_recovery_codes WHERE id = ? AND used_at = ?
          )
      `).bind(crypto.randomUUID(), user.id, now, user.id, passwordHash, challenge.id, claimId),
      c.env.DB.prepare('DELETE FROM password_recovery_codes WHERE user_id = ? AND id != ?')
        .bind(user.id, challenge.id),
    ]);
    if (results?.[0]?.meta?.changes !== 1
      || results?.[1]?.meta?.changes !== 1
      || results?.[2]?.meta?.changes !== 1) {
      return c.json({ error: 'Tiklash kodi eskirgan yoki ishlatilgan' }, 410);
    }

    try {
      const sent = await sendTelegramCode(
        c.env,
        user.telegram_id,
        'Fuzz akkauntingiz paroli tiklandi. Agar bu siz bo‘lmasangiz, Fuzz Support bilan bog‘laning.',
      );
      if (!sent) console.error('[password-recovery] Security notification was rejected by Telegram');
    } catch (error) {
      console.error('[password-recovery] Security notification failed:', error?.message || error);
    }
    return c.json({ ok: true });
  } catch (error) {
    console.error('[password-recovery] Code completion failed:', error?.message || error);
    return c.json({ error: 'Parolni tiklashda server xatosi' }, 500);
  }
});

app.post('/auth/reset/complete', async (c) => {
  try {
    await ensureResetTable(c.env.DB);
    const { resetToken, newPassword } = await c.req.json();
    if (typeof resetToken !== 'string' || !resetToken) {
      return c.json({ error: 'Tiklash havolasi noto‘g‘ri yoki muddati tugagan' }, 400);
    }
    if (typeof newPassword !== 'string' || !PASSWORD_PATTERN.test(newPassword) || newPassword.length < MIN_PASSWORD_LENGTH) {
      return c.json({ error: 'Parol kamida 10 belgi bo‘lib, harf va raqamni o‘z ichiga olishi kerak' }, 400);
    }

    const now = Date.now();
    const tokenHash = await hashOpaqueToken(resetToken);
    const token = await c.env.DB.prepare(`
      SELECT user_id FROM password_recovery_tokens
      WHERE token_hash = ? AND expires_at > ? AND used_at IS NULL
    `).bind(tokenHash, now).first();
    if (!token) return c.json({ error: 'Tiklash havolasi noto‘g‘ri, muddati tugagan yoki ishlatilgan' }, 410);

    const passwordHash = await hashPassword(newPassword);
    const claimId = crypto.randomUUID();
    const result = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE password_recovery_tokens SET used_at = ?
        WHERE token_hash = ? AND user_id = ? AND expires_at > ? AND used_at IS NULL
      `).bind(claimId, tokenHash, token.user_id, now),
      c.env.DB.prepare(`
        UPDATE users SET password = ?, auth_version = COALESCE(auth_version, 0) + 1,
          security_restricted_until = ?
        WHERE id = ? AND EXISTS (
          SELECT 1 FROM password_recovery_tokens WHERE token_hash = ? AND used_at = ?
        )
      `).bind(passwordHash, now + 24 * 60 * 60 * 1000, token.user_id, tokenHash, claimId),
      c.env.DB.prepare(`
        INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
        SELECT ?, ?, 'password_recovered', NULL, ?
        WHERE EXISTS (
          SELECT 1 FROM users WHERE id = ? AND password = ?
        ) AND EXISTS (
          SELECT 1 FROM password_recovery_tokens WHERE token_hash = ? AND used_at = ?
        )
      `).bind(
        crypto.randomUUID(),
        token.user_id,
        now,
        token.user_id,
        passwordHash,
        tokenHash,
        claimId,
      ),
      c.env.DB.prepare(`
        DELETE FROM password_recovery_tokens WHERE user_id = ?
          AND EXISTS (
            SELECT 1 FROM users WHERE id = ? AND password = ?
          )
      `).bind(token.user_id, token.user_id, passwordHash),
    ]);

    if (result?.[0]?.meta?.changes !== 1
      || result?.[1]?.meta?.changes !== 1
      || result?.[2]?.meta?.changes !== 1) {
      return c.json({ error: 'Tiklash havolasi noto‘g‘ri, muddati tugagan yoki ishlatilgan' }, 410);
    }

    const user = await c.env.DB.prepare('SELECT telegram_id FROM users WHERE id = ?')
      .bind(token.user_id).first();
    if (user?.telegram_id && c.env.BOT_TOKEN) {
      try {
        const response = await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: user.telegram_id,
            text: 'Fuzz akkauntingiz paroli tiklandi. Agar bu siz bo‘lmasangiz, Fuzz Support bilan bog‘laning.',
          }),
        });
        if (!response.ok) console.error('[password-recovery] Security notification failed:', response.status);
      } catch (error) {
        console.error('[password-recovery] Security notification failed:', error?.message || error);
      }
    }
    return c.json({ ok: true });
  } catch (error) {
    console.error('[password-recovery] Completion failed:', error?.message || error);
    return c.json({ error: 'Parolni tiklashda server xatosi' }, 500);
  }
});

export default app;
