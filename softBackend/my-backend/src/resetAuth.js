import { Hono } from 'hono';
import { hashPassword } from './utils/password.js';
import {
  createNumericCode,
  createOpaqueToken,
  hashNumericCode,
  hashOpaqueToken,
} from './utils/oneTimeTokens.js';
import { ensureFuzzSecureSchema } from './utils/fuzzSecure.js';
import { ensureAuthStateSchema } from './utils/authState.js';

const RECOVERY_TTL_MS = 5 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 10;
const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*\d).{10,}$/i;
const GENERIC_RESPONSE = {
  message: 'Agar akkaunt topilsa va Telegram bot orqali bog‘langan bo‘lsa, tiklash kodi yuboriladi.',
};
const CODE_TTL_MS = 5 * 60 * 1000;
const CODE_MAX_ATTEMPTS = 5;

export async function ensureResetTable(db) {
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
  await ensureAuthStateSchema(db);
  await ensureFuzzSecureSchema(db);
}

async function sendTelegramCode(env, chatId, text) {
  if (!env.BOT_TOKEN) return false;
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
    }),
  });
  const result = await response.json();
  return result.ok === true;
}

async function requestFingerprint(c, identifier) {
  const ip = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
  return hashOpaqueToken(`${ip}|${identifier.toLowerCase()}`);
}

const app = new Hono();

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
      WHERE username = ? COLLATE NOCASE
        OR fuzz_id = ?
      LIMIT 1
    `).bind(identifier, identifier).first();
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
          `Fuzz parolni tiklash kodi: ${code}. Kod bir marta ishlaydi va 5 daqiqa amal qiladi.`,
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
          `Fuzz username tiklash kodi: ${code}. Kod bir marta ishlaydi va 5 daqiqa amal qiladi.`,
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
      WHERE username = ? COLLATE NOCASE OR fuzz_id = ?
      LIMIT 1
    `).bind(identifier, identifier).first();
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
