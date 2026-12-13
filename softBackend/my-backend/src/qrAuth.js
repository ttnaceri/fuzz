// softBackend/my-backend/src/qrAuth.js
import { Hono } from 'hono';
import { createToken, verifyToken } from './utils/jwt.js';
import { createUserSessionToken } from './utils/authState.js';
import { hashPassword, verifyPassword } from './utils/password.js';
import { ensureRoleSchema, getAuthUser, parseRolePermissions } from './middleware/auth.js';
import {
  createFuzzSecureChallenge,
  ensureFuzzSecureSchema,
  generateFuzzSecureSecret,
  restoreExpiredUserBan,
} from './utils/fuzzSecure.js';
import { ensureFuzzLoginSchema } from './utils/fuzzLogin.js';
import { ensureIgnoredUsersSchema, findIgnoredUserRule } from './utils/ignoredUsers.js';

const QR_TTL_MS = 2 * 60 * 1000;
const TOKEN_RE = /^[a-f0-9]{64}$/;

const round2 = (num) => Math.round(Number(num) * 100) / 100;
const publicUser = (u) => ({
  id: u.id,
  fuzz_login: u.fuzz_login || null,
  username: u.username,
  email: u.email,
  role: u.role,
  roleName: u.custom_role_name || u.role,
  roleId: u.role_id || null,
  permissions: parseRolePermissions(u.custom_role_permissions),
  balance: round2(u.balance || 0),
  secure_enabled: Boolean(u.secure_secret),
});

export const SESSION_MODES = ['my_device', 'fuzz_client', 'guest', 'single_use'];

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function random2Digit() {
  const n = 10 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90);
  return n.toString();
}

// Muddat hisoblash (sekundda)
export function getSessionTtlSeconds(mode, guestHours) {
  switch (mode) {
    case 'my_device':   return 60 * 60 * 24 * 365 * 10; // 10 yil
    case 'fuzz_client': return 60 * 60 * 24 * 365 * 10; // 10 yil
    case 'guest': {
      const hours = Math.floor(Math.max(1, Math.min(72, Number(guestHours) || 1)));
      return hours * 60 * 60;
    }
    case 'single_use':  return 5 * 60; // 5 daqiqa
    default:            return 60 * 60 * 24 * 365 * 10;
  }
}

export async function ensureQrTable(db) {
  await ensureFuzzLoginSchema(db);
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS qr_sessions (
      token TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      user_id TEXT,
      user_agent TEXT,
      mode TEXT DEFAULT 'my_device',
      guest_hours INTEGER DEFAULT 1,
      code TEXT,
      code_expires_at INTEGER,
      auth_attempts INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `).run();
  try { await db.prepare("ALTER TABLE qr_sessions ADD COLUMN mode TEXT DEFAULT 'my_device'").run(); } catch {}
  try { await db.prepare("ALTER TABLE qr_sessions ADD COLUMN guest_hours INTEGER DEFAULT 1").run(); } catch {}
  try { await db.prepare("ALTER TABLE qr_sessions ADD COLUMN code TEXT").run(); } catch {}
  try { await db.prepare("ALTER TABLE qr_sessions ADD COLUMN code_expires_at INTEGER").run(); } catch {}
  try { await db.prepare("ALTER TABLE qr_sessions ADD COLUMN auth_attempts INTEGER NOT NULL DEFAULT 0").run(); } catch {}
}

async function sendBotCode(botToken, chatId, code) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: `🔐 Fuzz QR tasdiqlash kodi\n\n<code>${code}</code>\n\nKod 1 daqiqa amal qiladi. Bu kodni hech kimga bermang.`,
        parse_mode: 'HTML',
      }),
    });
    return await res.json();
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

const qrApp = new Hono();

qrApp.use('/auth/qr/*', async (c, next) => {
  if (!c.env.JWT_SECRET) {
    return c.json({ error: "QR login sozlanmagan (JWT_SECRET yo'q)" }, 503);
  }
  try {
    await ensureQrTable(c.env.DB);
  } catch (e) {
    return c.json({ error: 'QR jadval xatosi', detail: String(e?.message || e) }, 500);
  }
  await next();
});

qrApp.post('/auth/qr/create', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const mode = ['my_device', 'fuzz_client'].includes(body.mode) ? body.mode : 'my_device';
    const now = Date.now();
    try {
      await c.env.DB.prepare('DELETE FROM qr_sessions WHERE expires_at < ?').bind(now - QR_TTL_MS).run();
    } catch (e) { /* ignore */ }

    const token = randomToken();
    const expiresAt = now + QR_TTL_MS;
    const ua = (c.req.header('User-Agent') || '').slice(0, 200);

    await c.env.DB.prepare(
      'INSERT INTO qr_sessions (token, status, user_agent, mode, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(token, 'pending', ua, mode, now, expiresAt).run();

    return c.json({ token, expiresAt, ttlMs: QR_TTL_MS });
  } catch (err) {
    return c.json({ error: 'QR yaratishda xato', detail: String(err?.message || err) }, 500);
  }
});

qrApp.post('/auth/qr/password-approve', async (c) => {
  try {
    const { token, fuzzLogin, password } = await c.req.json();
    const normalizedFuzzLogin = typeof fuzzLogin === 'string' ? fuzzLogin.trim() : '';
    if (!TOKEN_RE.test(token || '') || !normalizedFuzzLogin || typeof password !== 'string' || !password) {
      return c.json({ error: 'QR kodi, Fuzz Login va parolni kiriting' }, 400);
    }

    const challenge = await c.env.DB.prepare(`
      SELECT token, expires_at, auth_attempts
      FROM qr_sessions
      WHERE token = ? AND status = 'pending' AND expires_at > ?
    `).bind(token, Date.now()).first();
    if (!challenge) return c.json({ error: 'QR muddati tugagan yoki allaqachon ishlatilgan', code: 'QR_EXPIRED' }, 410);
    if (Number(challenge.auth_attempts || 0) >= 5) {
      return c.json({ error: 'Urinishlar tugadi. Yangi QR kod yarating.', code: 'QR_ATTEMPTS_EXHAUSTED' }, 429);
    }

    await ensureFuzzSecureSchema(c.env.DB);
    await ensureIgnoredUsersSchema(c.env.DB);
    const user = await c.env.DB.prepare('SELECT * FROM users WHERE fuzz_login = ? COLLATE NOCASE')
      .bind(normalizedFuzzLogin).first();
    const { ok, needsRehash } = user
      ? await verifyPassword(password, user.password)
      : { ok: false, needsRehash: false };
    if (!user || !ok) {
      const attempt = await c.env.DB.prepare(`
        UPDATE qr_sessions SET auth_attempts = auth_attempts + 1
        WHERE token = ? AND status = 'pending' AND expires_at > ? AND auth_attempts < 5
      `).bind(token, Date.now()).run();
      if (attempt?.meta?.changes !== 1) {
        return c.json({ error: 'Urinishlar tugadi. Yangi QR kod yarating.', code: 'QR_ATTEMPTS_EXHAUSTED' }, 429);
      }
      return c.json({ error: 'Fuzz Login yoki parol xato' }, 401);
    }

    if (await findIgnoredUserRule(c.env.DB, user)) {
      return c.json({ error: 'Akkaunt bloklangan', code: 'ACCOUNT_BLOCKED' }, 403);
    }

    const banState = await restoreExpiredUserBan(c.env.DB, user);
    if (banState?.role === 'banned') {
      return c.json({
        error: 'Akkaunt bloklangan',
        reason: banState.ban_reason || null,
        expiresAt: banState.ban_expires_at || null,
      }, 403);
    }
    if (needsRehash) {
      await c.env.DB.prepare('UPDATE users SET password = ? WHERE id = ?')
        .bind(await hashPassword(password), user.id).run();
    }

    let setupChallenge = null;
    if (!user.secure_secret) {
      await c.env.DB.prepare(`
        UPDATE users SET secure_first_login_completed = 1
        WHERE id = ? AND COALESCE(secure_first_login_completed, 0) = 0
      `).bind(user.id).run();
      setupChallenge = await createFuzzSecureChallenge({
        db: c.env.DB,
        env: c.env,
        userId: user.id,
        purpose: 'enroll',
        mode: 'my_device',
        secret: generateFuzzSecureSecret(),
      });
    }

    const ttlSeconds = Math.max(1, Math.ceil((Number(challenge.expires_at) - Date.now()) / 1000));
    const approvalToken = await createToken({
      sub: user.id,
      purpose: 'fuzz_qr_approval',
      qrToken: token,
    }, c.env, ttlSeconds);
    return c.json({
      approvalToken,
      user: { id: user.id, username: user.username },
      expiresAt: challenge.expires_at,
      ...(setupChallenge ? {
        secureSetupRequired: true,
        setupToken: setupChallenge.token,
        setupExpiresAt: setupChallenge.expiresAt,
      } : {}),
    });
  } catch (error) {
    console.error('[qr-auth] Password approval failed:', error?.message || error);
    return c.json({ error: 'QR login tasdiqlanmadi' }, 500);
  }
});

async function getQrApprover(c, qrToken) {
  const user = await getAuthUser(c);
  if (user) return user;

  const authorization = c.req.header('Authorization') || '';
  if (!authorization.startsWith('Bearer ')) return null;
  let payload;
  try {
    payload = await verifyToken(authorization.slice(7).trim(), c.env);
  } catch {
    return null;
  }
  if (
    payload?.purpose !== 'fuzz_qr_approval'
    || payload.qrToken !== qrToken
    || typeof payload.sub !== 'string'
  ) return null;

  await ensureFuzzSecureSchema(c.env.DB);
  const approver = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?')
    .bind(payload.sub).first();
  if (!approver) return null;
  const banState = await restoreExpiredUserBan(c.env.DB, approver);
  if (banState?.role === 'banned' || !approver.secure_secret) return null;
  return approver;
}

qrApp.get('/auth/qr/status', async (c) => {
  try {
    const token = c.req.query('token') || '';
    if (!TOKEN_RE.test(token)) return c.json({ error: "Noto'g'ri token" }, 400);

    const now = Date.now();
    const consumed = await c.env.DB.prepare(
      "UPDATE qr_sessions SET status = 'consumed' WHERE token = ? AND status = 'approved' AND expires_at > ? RETURNING user_id, mode, guest_hours"
    ).bind(token, now).first();

    if (consumed?.user_id) {
      await ensureRoleSchema(c.env.DB);
      await ensureFuzzSecureSchema(c.env.DB);
      const user = await c.env.DB.prepare(`
        SELECT users.*, roles.name AS custom_role_name, roles.permissions AS custom_role_permissions
        FROM users LEFT JOIN roles ON roles.id = users.role_id
        WHERE users.id = ?
      `).bind(consumed.user_id).first();
      if (!user || user.role === 'banned' || !user.secure_secret) return c.json({ status: 'expired' });

      const ttl = getSessionTtlSeconds(consumed.mode, consumed.guest_hours);
      const jwt = await createUserSessionToken(c.env.DB, c.env, user.id, ttl);
      return c.json({
        status: 'approved',
        user: publicUser(user),
        token: jwt,
        mode: consumed.mode,
        ttlSeconds: ttl,
      });
    }

    const row = await c.env.DB.prepare('SELECT status, expires_at FROM qr_sessions WHERE token = ?').bind(token).first();
    if (!row || row.status === 'consumed' || row.expires_at <= now) return c.json({ status: 'expired' });
    return c.json({ status: row.status });
  } catch (err) {
    return c.json({ error: 'Status xatosi', detail: String(err?.message || err) }, 500);
  }
});

// ==========================================
// APPROVE — My Device uchun kod yuborish
// ==========================================
qrApp.post('/auth/qr/approve', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const { token, mode, guestHours } = body;
    if (!TOKEN_RE.test(token || '')) return c.json({ error: "Noto'g'ri QR kod" }, 400);
    const user = await getQrApprover(c, token);
    if (!user) return c.json({ error: 'Tizimga kiring', code: 'AUTH_REQUIRED' }, 401);
    const secureState = await c.env.DB.prepare('SELECT secure_secret FROM users WHERE id = ?')
      .bind(user.id).first();
    if (!secureState?.secure_secret) {
      return c.json({ error: 'Avval parol bilan kirib, Fuzz Secure sozlamasini yakunlang', code: 'FUZZ_SECURE_REQUIRED' }, 403);
    }

    if (!SESSION_MODES.includes(mode)) return c.json({ error: "Noto'g'ri rejim" }, 400);

    // My Device uchun 2 xonali kod yuboramiz
    if (mode === 'my_device') {
      if (!user.telegram_id) {
        return c.json({ error: 'Telegram ulanmagan. Avval Telegram ID ni sozlang.' }, 400);
      }

      const code = random2Digit();
      const codeExpiresAt = Date.now() + 60 * 1000; // 1 daqiqa

      const res = await c.env.DB.prepare(
        "UPDATE qr_sessions SET status = 'pending_code', user_id = ?, mode = ?, code = ?, code_expires_at = ? WHERE token = ? AND status = 'pending' AND expires_at > ?"
      ).bind(user.id, mode, code, codeExpiresAt, token, Date.now()).run();

      if (!res.meta?.changes) return c.json({ error: 'QR eskirgan', code: 'QR_EXPIRED' }, 410);

      const msg = await sendBotCode(c.env.BOT_TOKEN, user.telegram_id, code);
      if (!msg.ok) {
        return c.json({ error: 'Kod yuborilmadi. Bot bilan bog\'lanishni tekshiring.' }, 502);
      }

      return c.json({ ok: true, requiresCode: true, message: 'Kod Telegramingizga yuborildi' });
    }

    // Boshqa rejimlar — darhol tasdiqlash
    const hours = mode === 'guest' ? Math.max(1, Math.min(72, Number(guestHours) || 1)) : 1;

    const res = await c.env.DB.prepare(
      "UPDATE qr_sessions SET status = 'approved', user_id = ?, mode = ?, guest_hours = ? WHERE token = ? AND status = 'pending' AND expires_at > ?"
    ).bind(user.id, mode, hours, token, Date.now()).run();

    if (!res.meta?.changes) return c.json({ error: 'QR eskirgan', code: 'QR_EXPIRED' }, 410);

    return c.json({ ok: true, requiresCode: false, mode });
  } catch (err) {
    return c.json({ error: 'Tasdiqlash xatosi', detail: String(err?.message || err) }, 500);
  }
});

// ==========================================
// VERIFY CODE — My Device uchun kodni tekshirish
// ==========================================
qrApp.post('/auth/qr/verify-code', async (c) => {
  try {
    const { token, code } = await c.req.json().catch(() => ({}));
    const user = await getQrApprover(c, token);
    if (!user) return c.json({ error: 'Tizimga kiring', code: 'AUTH_REQUIRED' }, 401);

    if (!TOKEN_RE.test(token || '')) return c.json({ error: "Noto'g'ri QR kod" }, 400);
    if (!/^\d{2}$/.test(String(code || ''))) return c.json({ error: 'Kod 2 xonali bo\'lishi kerak' }, 400);

    const row = await c.env.DB.prepare(
      "SELECT * FROM qr_sessions WHERE token = ? AND status = 'pending_code' AND user_id = ?"
    ).bind(token, user.id).first();

    if (!row) return c.json({ error: 'QR topilmadi yoki allaqachon tasdiqlangan' }, 404);
    if (!row.code_expires_at || row.code_expires_at < Date.now()) {
      return c.json({ error: 'Kod muddati o\'tgan. Qaytadan urinib ko\'ring.' }, 400);
    }
    if (String(code) !== row.code) {
      return c.json({ error: 'Kod xato' }, 400);
    }

    const res = await c.env.DB.prepare(
      "UPDATE qr_sessions SET status = 'approved', code = NULL, code_expires_at = NULL WHERE token = ? AND status = 'pending_code'"
    ).bind(token).run();

    if (!res.meta?.changes) return c.json({ error: 'Xato' }, 500);

    return c.json({ ok: true, status: 'approved', mode: row.mode });
  } catch (err) {
    return c.json({ error: 'Kod tekshirishda xato', detail: String(err?.message || err) }, 500);
  }
});

// ==========================================
// REJECT
// ==========================================
qrApp.post('/auth/qr/reject', async (c) => {
  try {
    const { token } = await c.req.json().catch(() => ({}));
    const user = await getQrApprover(c, token);
    if (!user) return c.json({ error: 'Tizimga kiring', code: 'AUTH_REQUIRED' }, 401);

    if (!TOKEN_RE.test(token || '')) return c.json({ error: "Noto'g'ri QR kod" }, 400);

    const res = await c.env.DB.prepare(
      "UPDATE qr_sessions SET status = 'rejected', user_id = ? WHERE token = ? AND status IN ('pending', 'pending_code') AND expires_at > ?"
    ).bind(user.id, token, Date.now()).run();

    if (!res.meta?.changes) return c.json({ error: 'QR eskirgan', code: 'QR_EXPIRED' }, 410);
    return c.json({ ok: true, status: 'rejected' });
  } catch (err) {
    return c.json({ error: 'Rad etish xatosi', detail: String(err?.message || err) }, 500);
  }
});

export default qrApp;