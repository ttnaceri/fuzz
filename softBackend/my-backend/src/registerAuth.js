import { Hono } from 'hono';
import { hashPassword } from './utils/password.js';
import { createOpaqueToken, hashOpaqueToken } from './utils/oneTimeTokens.js';
import { createUserSessionToken } from './utils/authState.js';
import { ensureFuzzLoginSchema, generateUniqueFuzzId, isValidFuzzLogin } from './utils/fuzzLogin.js';
import { ensureIgnoredUsersSchema, findIgnoredUserRule } from './utils/ignoredUsers.js';
import {
  encryptFuzzSecureSecret,
  ensureFuzzSecureSchema,
  generateFuzzSecureSecret,
} from './utils/fuzzSecure.js';

const REGISTRATION_TTL_MS = 15 * 60 * 1000;
const TELEGRAM_LINK_TTL_MS = 5 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 10;
const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*\d).{10,}$/i;
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,24}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CREATE_SESSION_TTL_SECONDS = 60 * 60 * 24 * 365;

export async function ensureRegisterTable(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS registration_challenges (
      id TEXT PRIMARY KEY,
      telegram_id TEXT NOT NULL,
      session_token_hash TEXT NOT NULL UNIQUE,
      verification_token_hash TEXT NOT NULL UNIQUE,
      pending_secret TEXT,
      telegram_username TEXT,
      verified_at INTEGER,
      used_at INTEGER,
      expires_at INTEGER NOT NULL,
      verification_expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )
  `).run();
  try {
    await db.prepare('ALTER TABLE registration_challenges ADD COLUMN telegram_username TEXT').run();
  } catch (error) {
    if (!String(error?.message || error).toLowerCase().includes('duplicate column name')) throw error;
  }
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_registration_challenges_telegram
    ON registration_challenges (telegram_id, created_at)
  `).run();
  await ensureFuzzLoginSchema(db);
}

function getPublicAppUrl(env) {
  const configured = String(env.PUBLIC_APP_URL || 'https://fuzz-tau.vercel.app').trim();
  try {
    const url = new URL(configured);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') throw new Error('Public app URL must use HTTPS');
    return url.origin;
  } catch (error) {
    throw new Error(`PUBLIC_APP_URL noto'g'ri: ${error.message}`);
  }
}

async function sendRegistrationLink(env, telegramId, token, appUrl) {
  if (!env.BOT_TOKEN) return false;
  const confirmUrl = `${appUrl}/register/confirm?token=${encodeURIComponent(token)}`;
  const botName = String(env.BOT_USERNAME || 'FuzzAppBot').replace(/^@/, '');
  const startUrl = `https://t.me/${botName}?start=reg_${encodeURIComponent(token)}`;
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: telegramId,
      text: `Fuzz akkauntini ro'yxatdan o'tkazishni tasdiqlash uchun havolani oching. Havola 5 daqiqa amal qiladi.\n\n${confirmUrl}`,
      reply_markup: { inline_keyboard: [[{ text: 'Tasdiqlash', url: confirmUrl }]] },
    }),
  });
  const result = await response.json();
  return result.ok === true;
}

async function getRegistrationSession(db, sessionToken, now = Date.now()) {
  if (typeof sessionToken !== 'string' || !sessionToken) return null;
  const sessionHash = await hashOpaqueToken(sessionToken);
  return db.prepare(`
    SELECT * FROM registration_challenges
    WHERE session_token_hash = ? AND used_at IS NULL AND expires_at > ?
  `).bind(sessionHash, now).first();
}

export async function verifyRegistrationToken(db, token, telegramChatId = null, now = Date.now(), telegramUsername = null) {
  if (typeof token !== 'string' || !token) return false;
  await ensureRegisterTable(db);
  const tokenHash = await hashOpaqueToken(token);
  const challenge = await db.prepare(`
    SELECT id, telegram_id, telegram_username, verified_at FROM registration_challenges
    WHERE verification_token_hash = ? AND used_at IS NULL AND verification_expires_at > ?
  `).bind(tokenHash, now).first();
  if (!challenge || (telegramChatId !== null && challenge.telegram_id !== String(telegramChatId))) {
    return false;
  }
  const normalizedTelegramUsername = String(telegramUsername || '').replace(/^@/, '').toLowerCase();
  if (/^[a-z0-9_]{5,32}$/.test(normalizedTelegramUsername)) {
    await db.prepare('UPDATE registration_challenges SET telegram_username = ? WHERE id = ?')
      .bind(`@${normalizedTelegramUsername}`, challenge.id).run();
    challenge.telegram_username = `@${normalizedTelegramUsername}`;
  }
  if (challenge.verified_at) return true;
  const result = await db.prepare(`
    UPDATE registration_challenges SET verified_at = ?
    WHERE id = ? AND verified_at IS NULL AND used_at IS NULL AND verification_expires_at > ?
    RETURNING id
  `).bind(now, challenge.id, now).first();
  return Boolean(result?.id);
}

const app = new Hono();

app.post('/auth/register/start', async (c) => {
  try {
    await ensureRegisterTable(c.env.DB);
    const { telegramId } = await c.req.json();
    const normalizedTelegramId = String(telegramId || '').trim();
    if (!/^\d{6,15}$/.test(normalizedTelegramId)) {
      return c.json({ error: 'Noto‘g‘ri Telegram ID' }, 400);
    }
    if (await findIgnoredUserRule(c.env.DB, { telegram_id: normalizedTelegramId })) {
      return c.json({ error: 'Bu Telegram akkaunt ro‘yxatdan o‘ta olmaydi' }, 403);
    }

    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE telegram_id = ?')
      .bind(normalizedTelegramId).first();
    if (existing) return c.json({ error: 'Bu Telegram akkaunt allaqachon ishlatilgan' }, 409);

    const now = Date.now();
    await c.env.DB.prepare(`
      DELETE FROM registration_challenges
      WHERE expires_at <= ? OR used_at IS NOT NULL
    `).bind(now).run();
    const recent = await c.env.DB.prepare(`
      SELECT id FROM registration_challenges
      WHERE telegram_id = ? AND created_at > ? AND used_at IS NULL
    `).bind(normalizedTelegramId, now - 60_000).first();
    if (recent) return c.json({ error: 'Yangi tasdiqlash havolasini 1 daqiqadan so‘ng so‘rang' }, 429);

    const sessionToken = createOpaqueToken();
    const verificationToken = createOpaqueToken();
    const id = crypto.randomUUID();
    const fuzzId = await generateUniqueFuzzId(c.env.DB);
    const appUrl = getPublicAppUrl(c.env);
    const result = await c.env.DB.prepare(`
      INSERT INTO registration_challenges
        (id, telegram_id, session_token_hash, verification_token_hash, expires_at, verification_expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      normalizedTelegramId,
      await hashOpaqueToken(sessionToken),
      await hashOpaqueToken(verificationToken),
      now + REGISTRATION_TTL_MS,
      now + TELEGRAM_LINK_TTL_MS,
      now,
    ).run();
    if (result?.meta?.changes !== 1) throw new Error('Registration challenge could not be created');

    let telegramMessageSent = false;
    try {
      telegramMessageSent = await sendRegistrationLink(
        c.env,
        normalizedTelegramId,
        verificationToken,
        appUrl,
      );
    } catch (error) {
      console.error('[auth-register] Could not send Telegram verification:', error?.message || error);
    }

    const botName = String(c.env.BOT_USERNAME || 'FuzzAppBot').replace(/^@/, '');
    return c.json({
      sessionToken,
      expiresAt: now + REGISTRATION_TTL_MS,
      telegramMessageSent,
      startBotUrl: `https://t.me/${botName}?start=reg_${encodeURIComponent(verificationToken)}`,
    }, 201);
  } catch (error) {
    console.error('[auth-register] Registration start failed:', error?.message || error);
    return c.json({ error: 'Ro‘yxatdan o‘tish so‘rovini boshlashda xatolik' }, 500);
  }
});

app.post('/auth/register/confirm', async (c) => {
  try {
    const { token } = await c.req.json();
    if (typeof token !== 'string' || !token) return c.json({ error: 'Tasdiqlash havolasi noto‘g‘ri' }, 400);
    const verified = await verifyRegistrationToken(c.env.DB, token);
    if (!verified) return c.json({ error: 'Tasdiqlash havolasi eskirgan yoki ishlatilgan' }, 410);
    return c.json({ verified: true });
  } catch (error) {
    console.error('[auth-register] Link verification failed:', error?.message || error);
    return c.json({ error: 'Telegram tasdiqlanmadi' }, 500);
  }
});

app.get('/auth/register/status', async (c) => {
  try {
    await ensureRegisterTable(c.env.DB);
    const challenge = await getRegistrationSession(
      c.env.DB,
      c.req.query('sessionToken'),
    );
    if (!challenge) return c.json({ error: 'Ro‘yxatdan o‘tish sessiyasi eskirgan' }, 410);
    return c.json({ verified: Boolean(challenge.verified_at), expiresAt: challenge.expires_at });
  } catch (error) {
    console.error('[auth-register] Challenge status failed:', error?.message || error);
    return c.json({ error: 'Tasdiqlash holatini tekshirib bo‘lmadi' }, 500);
  }
});

app.post('/auth/register/secure-info', async (c) => {
  try {
    await ensureRegisterTable(c.env.DB);
    await ensureFuzzSecureSchema(c.env.DB);
    await ensureIgnoredUsersSchema(c.env.DB);
    const { sessionToken } = await c.req.json();
    const challenge = await getRegistrationSession(c.env.DB, sessionToken);
    if (!challenge) return c.json({ error: 'Ro‘yxatdan o‘tish sessiyasi eskirgan' }, 410);
    if (!challenge.verified_at) return c.json({ error: 'Avval Telegramni tasdiqlang' }, 403);

    let encryptedSecret = challenge.pending_secret;
    if (!encryptedSecret) {
      encryptedSecret = await encryptFuzzSecureSecret(generateFuzzSecureSecret(), c.env);
      await c.env.DB.prepare(`
        UPDATE registration_challenges SET pending_secret = ?
        WHERE id = ? AND used_at IS NULL AND expires_at > ? AND verified_at IS NOT NULL
      `).bind(encryptedSecret, challenge.id, Date.now()).run();
      const fresh = await getRegistrationSession(c.env.DB, sessionToken);
      encryptedSecret = fresh?.pending_secret;
    }
    if (!encryptedSecret) return c.json({ error: 'Fuzz Secure sozlashni boshlash imkonsiz' }, 409);
    const { decryptFuzzSecureSecret } = await import('./utils/fuzzSecure.js');
    return c.json({ secret: await decryptFuzzSecureSecret(encryptedSecret, c.env) });
  } catch (error) {
    console.error('[auth-register] Secure setup information failed:', error?.message || error);
    return c.json({ error: 'Fuzz Secure sozlash ma’lumotini olib bo‘lmadi' }, 500);
  }
});

app.post('/auth/register/complete', async (c) => {
  try {
    await ensureRegisterTable(c.env.DB);
    await ensureFuzzSecureSchema(c.env.DB);
    await ensureIgnoredUsersSchema(c.env.DB);
    const {
      sessionToken,
      username,
      fuzzLogin,
      email,
      confirmEmail,
      password,
      confirmPassword,
    } = await c.req.json();
    const challenge = await getRegistrationSession(c.env.DB, sessionToken);
    if (!challenge) return c.json({ error: 'Ro‘yxatdan o‘tish sessiyasi eskirgan' }, 410);
    if (!challenge.verified_at) return c.json({ error: 'Avval Telegramni tasdiqlang' }, 403);

    const normalizedUsername = typeof username === 'string' ? username.trim() : '';
    const normalizedFuzzLogin = typeof fuzzLogin === 'string' ? fuzzLogin.trim() : '';
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!USERNAME_PATTERN.test(normalizedUsername)) {
      return c.json({ error: 'Username 3–24 belgi bo‘lib, faqat harf, raqam va _ ishlatishi mumkin' }, 400);
    }
    if (!isValidFuzzLogin(normalizedFuzzLogin)) {
      return c.json({ error: 'Fuzz Login 3–24 belgi bo‘lib, faqat harf, raqam va _ ishlatishi mumkin' }, 400);
    }
    if (!EMAIL_PATTERN.test(normalizedEmail) || normalizedEmail.length > 254) {
      return c.json({ error: 'Email formati noto‘g‘ri' }, 400);
    }
    if (normalizedEmail !== String(confirmEmail || '').trim().toLowerCase()) {
      return c.json({ error: 'Email manzillar mos kelmadi' }, 400);
    }
    if (typeof password !== 'string' || !PASSWORD_PATTERN.test(password) || password.length < MIN_PASSWORD_LENGTH) {
      return c.json({ error: 'Parol kamida 10 belgi bo‘lib, harf va raqamni o‘z ichiga olishi kerak' }, 400);
    }
    if (password !== confirmPassword) return c.json({ error: 'Parollar mos kelmadi' }, 400);
    if (await findIgnoredUserRule(c.env.DB, {
      username: normalizedUsername,
      email: normalizedEmail,
      telegram_id: challenge.telegram_id,
      telegram_username: challenge.telegram_username,
    })) {
      return c.json({ error: 'Akkaunt bloklash qoidasi tufayli yaratilmaydi' }, 403);
    }
    const existing = await c.env.DB.prepare(`
      SELECT id FROM users
      WHERE lower(fuzz_login) = lower(?) OR lower(email) = lower(?) OR telegram_id = ?
    `).bind(normalizedFuzzLogin, normalizedEmail, challenge.telegram_id).first();
    if (existing) return c.json({ error: 'Fuzz Login, email yoki Telegram ID band' }, 409);

    const id = crypto.randomUUID();
    const passwordHash = await hashPassword(password);
    const now = Date.now();
    const claimId = crypto.randomUUID();
    await ensureAuthStateSchema(c.env.DB);
    const challengeClaim = await c.env.DB.prepare(`
      UPDATE registration_challenges SET used_at = ?
      WHERE id = ? AND session_token_hash = ? AND verified_at IS NOT NULL
        AND used_at IS NULL AND expires_at > ?
      RETURNING telegram_id, pending_secret
    `).bind(claimId, challenge.id, await hashOpaqueToken(sessionToken), now).first();
    if (!challengeClaim) return c.json({ error: 'Ro‘yxatdan o‘tish sessiyasi eskirgan yoki ishlatilgan' }, 410);

    const statements = [
      c.env.DB.prepare(`
        INSERT INTO users
          (id, fuzz_id, fuzz_login, username, email, password, role, telegram_id, telegram_username,
            secure_secret, secure_enabled_at, secure_first_login_completed)
        SELECT ?, ?, ?, ?, ?, ?, 'user', ?, ?, NULL, NULL, 1
        WHERE EXISTS (
          SELECT 1 FROM registration_challenges WHERE id = ? AND used_at = ?
        )
      `).bind(
        id,
        fuzzId,
        normalizedFuzzLogin,
        normalizedUsername,
        normalizedEmail,
        passwordHash,
        challengeClaim.telegram_id,
        challenge.telegram_username,
        challenge.id,
        claimId,
      ),
      c.env.DB.prepare(`
        INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
        SELECT ?, ?, 'account_registered', NULL, ?
        WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)
      `).bind(crypto.randomUUID(), id, now, id),
      c.env.DB.prepare('DELETE FROM registration_challenges WHERE id = ? AND used_at = ?')
        .bind(challenge.id, claimId),
    ];
    const results = await c.env.DB.batch(statements);
    if (results?.[0]?.meta?.changes !== 1) {
      return c.json({ error: 'Akkaunt yaratilmadi. Username yoki email band bo‘lishi mumkin.' }, 409);
    }

    const token = await createUserSessionToken(c.env.DB, c.env, id, CREATE_SESSION_TTL_SECONDS);
    return c.json({
      token,
      user: { id, fuzz_id: fuzzId, fuzz_login: normalizedFuzzLogin, username: normalizedUsername, email: normalizedEmail, telegram_id: challengeClaim.telegram_id, role: 'user' },
      mode: 'my_device',
      ttlSeconds: CREATE_SESSION_TTL_SECONDS,
    }, 201);
  } catch (error) {
    if (/UNIQUE constraint failed/i.test(String(error?.message || error))) {
      return c.json({ error: 'Fuzz Login, email yoki Telegram ID band' }, 409);
    }
    console.error('[auth-register] Registration completion failed:', error?.message || error);
    return c.json({ error: 'Ro‘yxatdan o‘tishni yakunlab bo‘lmadi' }, 500);
  }
});

export default app;
