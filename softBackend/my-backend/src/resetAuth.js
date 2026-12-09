import { Hono } from 'hono';
import { hashPassword } from './utils/password.js';
import { createOpaqueToken, hashOpaqueToken } from './utils/oneTimeTokens.js';
import { ensureFuzzSecureSchema } from './utils/fuzzSecure.js';
import { ensureAuthStateSchema } from './utils/authState.js';

const RECOVERY_TTL_MS = 5 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 10;
const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*\d).{10,}$/i;
const GENERIC_RESPONSE = {
  message: 'Agar akkaunt topilsa va Telegram bot orqali bog‘langan bo‘lsa, tiklash havolasi yuboriladi.',
};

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
  await ensureAuthStateSchema(db);
  await ensureFuzzSecureSchema(db);
}

async function sendRecoveryLink(env, chatId, url) {
  if (!env.BOT_TOKEN) return false;
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: 'Parolni tiklash so‘rovi. Havola 5 daqiqa davomida va faqat bir marta ishlaydi. Agar bu siz bo‘lmasangiz, xabarni e’tiborsiz qoldiring.',
      reply_markup: { inline_keyboard: [[{ text: 'Parolni tiklash', url }]] },
    }),
  });
  const result = await response.json();
  return result.ok === true;
}

function getPublicAppUrl(env) {
  const configured = String(env.PUBLIC_APP_URL || 'https://fuzz-tau.vercel.app').trim();
  const url = new URL(configured);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
    throw new Error('PUBLIC_APP_URL must use HTTPS');
  }
  return url.origin;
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
    if (!user?.telegram_id) return c.json(GENERIC_RESPONSE);

    const token = createOpaqueToken();
    const expiresAt = now + RECOVERY_TTL_MS;
    await c.env.DB.prepare('DELETE FROM password_recovery_tokens WHERE user_id = ?')
      .bind(user.id).run();
    await c.env.DB.prepare(`
      INSERT INTO password_recovery_tokens (id, user_id, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).bind(
      crypto.randomUUID(),
      user.id,
      await hashOpaqueToken(token),
      expiresAt,
      now,
    ).run();

    const resetUrl = `${getPublicAppUrl(c.env)}/reset-password/new?token=${encodeURIComponent(token)}`;
    try {
      await sendRecoveryLink(c.env, user.telegram_id, resetUrl);
    } catch (error) {
      console.error('[password-recovery] Telegram notification failed:', error?.message || error);
    }
    return c.json(GENERIC_RESPONSE);
  } catch (error) {
    console.error('[password-recovery] Start failed:', error?.message || error);
    return c.json(GENERIC_RESPONSE);
  }
});

app.post('/auth/reset/verify', (c) => c.json({ error: 'Kod orqali tiklash bekor qilingan. Telegram havolasidan foydalaning.' }, 410));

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
