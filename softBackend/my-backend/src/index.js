import { Hono } from 'hono';
import { cors } from 'hono/cors';
import userApp from './userIndex.js';
import friendsApp from './friendsIndex.js';
import adminApp, { getTargetUserManageError } from './adminIndex.js';
import marketplaceApp from './marketplaceIndex.js';
import progressApp from './progressIndex.js';
import qrApp, { ensureQrTable, getSessionTtlSeconds, SESSION_MODES } from './qrAuth.js';
import registerAuth, { ensureRegisterTable, verifyRegistrationToken } from './registerAuth.js';
import resetAuth, { ensureResetTable } from './resetAuth.js';
import secureMobileApprovals from './secureMobileApprovals.js';
import { hashPassword, verifyPassword, randomPasswordHash } from './utils/password.js';
import { createUserSessionToken, ensureAuthStateSchema } from './utils/authState.js';
import {
  createRecoveryCodes,
  ensureRecoveryCodesTable,
  findRecoveryCode,
  recoveryCodeStatements,
} from './utils/recoveryCodes.js';
import {
  ensureRoleSchema,
  getAuthUser,
  isAdminRole,
  parseRolePermissions,
  requireAuth,
  requireAdmin,
  requireAdminPermission,
  requireRolePermission,
} from './middleware/auth.js';
import { ensureGameArchiveUrlColumn, ensureGameReleaseDateColumn } from './utils/gameMetadata.js';
import { notifyWishlistDiscount } from './utils/wishlistDiscountNotifications.js';
import integrationApp from './integrationIndex.js';
import assistantApp from './aiAssistantIndex.js';
import { deleteExpiredPromoCodes } from './utils/promoCodes.js';
import { createNumericCode } from './utils/oneTimeTokens.js';
import {
  requestAdminTelegramIdChange,
  verifyAdminTelegramIdChange,
} from './utils/adminTelegramIdChange.js';
import {
  ACTIVATION_CODE_MAX_ATTEMPTS,
  ACTIVATION_CODE_TTL_MS,
  ensureFirstPasswordTable,
  generateActivationCode,
  hashActivationCode,
  normalizeActivationCode,
} from './utils/firstPasswordSetup.js';
import { ensureFuzzLoginSchema, generateUniqueFuzzId, isValidFuzzLogin } from './utils/fuzzLogin.js';
import { ensureNumericGameIds, resolveGameId } from './utils/gameIds.js';
import { ensureMarketplaceSchema } from './utils/marketplace.js';
import { ensureIgnoredUsersSchema, findIgnoredUserRule } from './utils/ignoredUsers.js';
import { ensurePaymentReceiptSchema } from './utils/paymentReceipts.js';
import { UserRealtimeHub } from './userRealtimeHub.js';
import { publishRealtimeEvent } from './utils/realtimeEvents.js';
import {
  formatTelegramCurrency,
  resolveTelegramLanguage,
  telegramBotText,
} from './utils/telegramBotText.js';
import { ensureTelegramSubscriptionsSchema } from './utils/telegramSubscriptions.js';
import { deleteGame } from './utils/deleteGame.js';
import { ensureMultiplayerBackendTable, parseAllowedOrigins } from './utils/multiplayerBackends.js';
import {
  consumeFuzzSecureChallenge,
  createFuzzSecureChallenge,
  decryptFuzzSecureSecret,
  encryptFuzzSecureSecret,
  ensureFuzzSecureSchema,
  findFuzzSecureChallenge,
  generateFuzzSecureCode,
  generateFuzzSecureSecret,
  recordFuzzSecureAttempt,
  restoreExpiredUserBan,
  verifyFuzzSecureCode,
} from './utils/fuzzSecure.js';

const app = new Hono();

const allowedOrigins = ['https://fuzz-tau.vercel.app', 'http://localhost:5173', 'http://localhost:3000', 'fuzz://app'];

const corsMiddleware = cors({
  origin: async (origin, c) => {
    if (allowedOrigins.includes(origin)) return origin;
    const match = c.req.path.match(/^\/fuzz\/api\/games\/([^/]+)\/multiplayer(?:\/|$)/);
    if (!origin || !match) return undefined;
    await ensureMultiplayerBackendTable(c.env.DB);
    const backend = await c.env.DB.prepare(
      'SELECT allowed_origins FROM multiplayer_backends WHERE game_id = ?'
    ).bind(match[1]).first();
    return backend && parseAllowedOrigins(backend.allowed_origins).includes(origin) ? origin : undefined;
  },
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'X-Idempotency-Key'],
  exposeHeaders: ['X-File-Name'],
  credentials: true,
});

app.use('*', async (c, next) => {
  if (c.req.header('Upgrade')?.toLowerCase() === 'websocket') return next();
  return corsMiddleware(c, next);
});

// ==========================================
// RUXSATLAR
// ==========================================
app.use('/fuzz/api/admin/*', requireAdminPermission);
app.use('/fuzz/api/telegram/*', requireRolePermission('manage_telegram'));
app.use('/fuzz/api/upload', requireAuth);

app.use('/fuzz/api/init-db', async (c, next) => {
  let hasAdmin = false;
  try {
    hasAdmin = !!(await c.env.DB.prepare("SELECT id FROM users WHERE role IN ('admin','super_admin') LIMIT 1").first());
  } catch { /* users jadvali hali yo'q */ }
  if (hasAdmin) return requireAdmin(c, next);
  await next();
});

app.use('/fuzz/api/*', async (c, next) => {
  const gameIdRoutes = [
    /^\/fuzz\/api\/games(?:\/|$)/,
    /^\/fuzz\/api\/(?:bundles|promocodes)(?:\/|$)/,
    /^\/fuzz\/api\/users\/[^/]+\/(?:library|owns|wishlist)(?:\/|$)/,
    /^\/fuzz\/api\/(?:wishlist|store)(?:\/|$)/,
    /^\/fuzz\/api\/gifts\/game$/,
    /^\/fuzz\/api\/admin\/(?:all-games|games|bundles|promocodes)(?:\/|$)/,
    /^\/fuzz\/api\/console\/command$/,
  ];
  if (gameIdRoutes.some((route) => route.test(c.req.path))) {
    try {
      await ensureNumericGameIds(c.env.DB);
    } catch (error) {
      console.error('[game-id-migration] Failed to migrate game IDs:', error);
      return c.json({ error: 'O‘yin IDlarini yangilashda xatolik' }, 500);
    }
  }
  await next();
});

const MIN_PASSWORD = 10;
const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*\d).{10,}$/i;
async function hashTelegramSecureCode(env, challengeId, code) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.JWT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${challengeId}:${code}`),
  );
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
// YANGILANDI: email qo'shildi
const publicUser = (u) => ({
  id: u.id,
  fuzz_id: u.fuzz_id,
  fuzz_login: u.fuzz_login || null,
  username: u.username,
  email: u.email,
  avatar_url: u.avatar_url || null,
  telegram_id: u.telegram_id || null,
  role: u.role,
  roleName: u.custom_role_name || u.role,
  roleId: u.role_id || null,
  permissions: parseRolePermissions(u.permissions || u.custom_role_permissions),
  balance: round2(u.balance || 0),
  secure_enabled: Boolean(u.secure_secret),
});

const BANNED_WORDS = ['fuck', 'xxx', 'porn', 'sex', 'shit', 'bitch'];
const isNameValid = (name) => {
  if (!name) return false;
  return !BANNED_WORDS.some(word => name.toLowerCase().includes(word));
};

const round2 = (num) => Math.round(Number(num) * 100) / 100;

async function createSecureLoginChallenges(db, env, user, mode, guestHours) {
  if (!Number(user.secure_first_login_completed || 0)) {
    const claimed = await db.prepare(`
      UPDATE users SET secure_first_login_completed = 1
      WHERE id = ? AND COALESCE(secure_first_login_completed, 0) = 0
    `).bind(user.id).run();
    if (claimed?.meta?.changes === 1) {
      const ttlSeconds = getSessionTtlSeconds(mode, guestHours);
      const token = await createUserSessionToken(db, env, user.id, ttlSeconds);
      return {
        token,
        user: publicUser(user),
        mode,
        ttlSeconds,
      };
    }

    const currentSecurityState = await db.prepare(`
      SELECT secure_secret, secure_first_login_completed FROM users WHERE id = ?
    `).bind(user.id).first();
    if (!currentSecurityState) throw new Error('Cannot load user security state');
    user = { ...user, ...currentSecurityState };
    if (!Number(user.secure_first_login_completed || 0)) {
      throw new Error('Could not claim the initial login');
    }
  }

  const loginChallenge = await createFuzzSecureChallenge({
    db,
    env,
    userId: user.id,
    purpose: 'login',
    mode,
    guestHours,
  });
  if (user.secure_secret) {
    return {
      secureRequired: true,
      challengeToken: loginChallenge.token,
      expiresAt: loginChallenge.expiresAt,
    };
  }

  const enrollment = await createFuzzSecureChallenge({
    db,
    env,
    userId: user.id,
    purpose: 'enroll',
    mode,
    guestHours,
    secret: generateFuzzSecureSecret(),
  });
  return {
    secureRequired: true,
    secureSetupRequired: true,
    challengeToken: loginChallenge.token,
    setupToken: enrollment.token,
    setupExpiresAt: enrollment.expiresAt,
  };
}

// ==========================================
// TELEGRAM HELPERLARI
// ==========================================
async function sendTelegramMessage(botToken, chatId, text, replyMarkup = null, parseMode = null) {
  const body = { chat_id: chatId, text };
  if (replyMarkup) body.reply_markup = replyMarkup;
  if (parseMode) body.parse_mode = parseMode;
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch (e) {
    console.error("sendTelegramMessage xatosi:", e);
    return { ok: false, error: e.message };
  }
}

function escapeTelegramHtml(value) {
  return String(value).replace(/[&<>"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  })[character]);
}

async function answerCallbackQuery(botToken, callbackQueryId, text = null) {
  try {
    const body = { callback_query_id: callbackQueryId };
    if (text) body.text = text;
    await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    console.error("answerCallbackQuery xatosi:", e);
  }
}

const telegramSupportSchemas = new WeakMap();

async function ensureTelegramSupportSchema(db) {
  let migration = telegramSupportSchemas.get(db);
  if (!migration) {
    migration = db.prepare(`
      CREATE TABLE IF NOT EXISTS telegram_support_sessions (
        chat_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `).run();
    telegramSupportSchemas.set(db, migration);
  }
  try {
    await migration;
  } catch (error) {
    telegramSupportSchemas.delete(db);
    throw error;
  }
}

async function getTelegramExchangeRate(db, env, currency) {
  if (currency === 'USD') return 1;
  const configuredRate = await db.prepare(`
    SELECT rate FROM rates
    WHERE currency = ? COLLATE NOCASE
    ORDER BY created_at DESC LIMIT 1
  `).bind(currency).first();
  const rate = Number(configuredRate?.rate);
  if (Number.isFinite(rate) && rate > 0) return rate;

  if (currency !== 'UZS' || !env.EXCHANGE_RATE_API_KEY) return null;
  const response = await fetch(
    `https://v6.exchangerate-api.com/v6/${env.EXCHANGE_RATE_API_KEY}/latest/USD`,
  );
  const data = await response.json();
  const uzsRate = Number(data?.conversion_rates?.UZS);
  return response.ok && data?.result === 'success' && Number.isFinite(uzsRate) && uzsRate > 0
    ? uzsRate
    : null;
}

async function getTelegramSubscriptions(db, type = null) {
  await ensureTelegramSubscriptionsSchema(db);
  const query = type
    ? db.prepare(`
      SELECT chat_id, title, invite_url, subscription_type
      FROM telegram_subscriptions WHERE subscription_type = ?
      ORDER BY created_at, title
    `).bind(type)
    : db.prepare(`
      SELECT chat_id, title, invite_url, subscription_type
      FROM telegram_subscriptions ORDER BY created_at, title
    `);
  const result = await query.all();
  return result.results || [];
}

async function getTelegramMembership(botToken, chatId, userId) {
  const response = await fetch(`https://api.telegram.org/bot${botToken}/getChatMember`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, user_id: userId }),
  });
  const data = await response.json();
  if (!response.ok || !data?.ok) {
    throw new Error(data?.description || `getChatMember failed (${response.status})`);
  }
  const member = data.result;
  return ['creator', 'administrator', 'member'].includes(member?.status)
    || (member?.status === 'restricted' && member.is_member === true);
}

async function getMandatoryTelegramSubscriptionStatus(db, botToken, userId) {
  const subscriptions = await getTelegramSubscriptions(db, 'mandatory');
  const memberships = await Promise.all(subscriptions.map(async (subscription) => ({
    subscription,
    isMember: await getTelegramMembership(botToken, subscription.chat_id, userId),
  })));
  return {
    subscriptions,
    missing: memberships.filter(({ isMember }) => !isMember).map(({ subscription }) => subscription),
  };
}

function telegramSubscriptionButtons(subscriptions, language) {
  return {
    inline_keyboard: [
      ...subscriptions.map((subscription) => [{
        text: subscription.title,
        url: subscription.invite_url,
      }]),
      [{ text: telegramBotText(language, 'subscriptionCheck'), callback_data: 'subscription_check' }],
    ],
  };
}

// ==========================================
// HEALTH CHECK
// ==========================================
app.get('/fuzz/api/health', (c) => c.json({ status: 'ok', time: new Date().toISOString() }));

// ==========================================
// USD/UZS KURSI (Backend orqali olish)
// ==========================================
let __rateCache = { value: null, fetchedAt: 0 };
const RATE_CACHE_TTL_MS = 60 * 60 * 1000;

app.get('/fuzz/api/rates/usd', async (c) => {
  try {
    const now = Date.now();
    if (__rateCache.value !== null && (now - __rateCache.fetchedAt) < RATE_CACHE_TTL_MS) {
      return c.json({ usd_uzs: __rateCache.value, cached: true });
    }

    // Vercel'dagi yoki Cloudflare'dagi API kalitni olamiz
    const apiKey = c.env.EXCHANGE_RATE_API_KEY;
    if (!apiKey) {
      return c.json({ error: "EXCHANGE_RATE_API_KEY sozlanmagan" }, 500);
    }

    const res = await fetch(`https://v6.exchangerate-api.com/v6/${apiKey}/latest/USD`);
    const data = await res.json();
    const uzs = data?.conversion_rates?.UZS;

    if (!uzs || typeof uzs !== 'number') {
      return c.json({ error: 'Kurs olinmadi' }, 502);
    }

    __rateCache = { value: uzs, fetchedAt: now };
    return c.json({ usd_uzs: uzs, cached: false });
  } catch (err) {
    return c.json({ error: 'Server xatosi: ' + err.message }, 500);
  }
});

// ==========================================
// PUBLIC STARS RATES (frontend uchun)
// ==========================================
app.get('/fuzz/api/stars-rates', async (c) => {
  try {
    const rates = await c.env.DB.prepare(
      'SELECT amount_usd, stars_amount FROM stars_rates ORDER BY amount_usd ASC'
    ).all();
    return c.json({ rates: rates.results || [] });
  } catch (err) {
    console.error('[stars-rates] Could not load rates:', err?.message || err);
    return c.json({ error: 'Stars kurslarini yuklab bo‘lmadi' }, 500);
  }
});

// ==========================================
// TELEGRAM STATUS
// ==========================================
app.get('/fuzz/api/telegram/status', async (c) => {
  try {
    const BOT_TOKEN = c.env.BOT_TOKEN;
    if (!BOT_TOKEN) return c.json({ error: 'BOT_TOKEN yo\'q' });
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/getWebhookInfo`);
    const data = await res.json();
    return c.json(data);
  } catch (err) {
    return c.json({ error: err.message });
  }
});

// ==========================================
// DB INIT
// ==========================================
app.get('/fuzz/api/init-db', async (c) => {
  try {
    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, username TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL, role TEXT DEFAULT 'user', balance REAL DEFAULT 0,
        telegram_id TEXT, language TEXT DEFAULT 'uz', role_id TEXT, last_seen_at INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS companies (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, logo TEXT,
        website TEXT, description TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, price REAL DEFAULT 0, genre TEXT,
        image TEXT, game_url TEXT, archive_url TEXT, company_id TEXT, available INTEGER DEFAULT 1,
        discount INTEGER DEFAULT 0, release_date TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await ensureFuzzLoginSchema(c.env.DB);
    await ensureGameReleaseDateColumn(c.env.DB);
    await ensureGameArchiveUrlColumn(c.env.DB);
    await ensureMarketplaceSchema(c.env.DB);

    await c.env.DB.prepare(`
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY, 
    title TEXT, 
    title_en TEXT,
    title_ru TEXT,
    title_uz TEXT,
    image TEXT, link_url TEXT,
    start_date DATETIME, end_date DATETIME, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS user_library (
        id TEXT PRIMARY KEY, user_id TEXT, game_id TEXT, purchased_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS images (
        id TEXT PRIMARY KEY, base64_data TEXT NOT NULL, mime_type TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS game_stats (
        id TEXT PRIMARY KEY, user_id TEXT, game_id TEXT, total_seconds INTEGER DEFAULT 0,
        last_played DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS reset_codes (
        id TEXT PRIMARY KEY, username TEXT, code TEXT, expires_at DATETIME
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS bundles (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, image TEXT,
        price REAL DEFAULT 0, discount INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS bundle_games (
        id TEXT PRIMARY KEY, bundle_id TEXT, game_id TEXT
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY, key_value TEXT NOT NULL, description TEXT,
        permissions TEXT, expires_at DATETIME, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS webhooks (
        id TEXT PRIMARY KEY, name TEXT, url TEXT NOT NULL, event_type TEXT,
        secret TEXT, status TEXT DEFAULT 'active', created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS roles (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT,
        permissions TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();
    await ensureRoleSchema(c.env.DB);
    await ensureFuzzSecureSchema(c.env.DB);

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS rates (
        id TEXT PRIMARY KEY, currency TEXT, rate REAL, source TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS stars_rates (
        id TEXT PRIMARY KEY, amount_usd REAL, stars_amount INTEGER, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    const existingStarRate = await c.env.DB.prepare('SELECT * FROM stars_rates LIMIT 1').first();
    if (!existingStarRate) {
      await c.env.DB.prepare('INSERT INTO stars_rates (id, amount_usd, stars_amount) VALUES (?, ?, ?)').bind(crypto.randomUUID(), 1, 10).run();
    }

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY, user_id TEXT, amount_usd REAL, stars_paid INTEGER, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();
    await ensurePaymentReceiptSchema(c.env.DB);

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS support_messages (
        id TEXT PRIMARY KEY, chat_id TEXT, username TEXT, message TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS payment_methods (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        logo_url TEXT,
        api_url TEXT,
        enabled INTEGER DEFAULT 0,
        discount INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    const existingMethods = await c.env.DB.prepare('SELECT * FROM payment_methods LIMIT 1').first();
    if (!existingMethods) {
      const defaults = [
        { id: 'stars', name: 'Telegram Stars', logo: '/image/paymentsLogo/telegramStars.png', api: '', enabled: 1, discount: 0 },
        { id: 'card', name: 'Karta', logo: '/image/paymentsLogo/humoUzcard.png', api: '', enabled: 1, discount: 0 },
      ];
      for (const m of defaults) {
        await c.env.DB.prepare('INSERT INTO payment_methods (id, name, logo_url, api_url, enabled, discount) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(m.id, m.name, m.logo, m.api, m.enabled, m.discount).run();
      }
    }

    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS payment_requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        amount_uzs REAL NOT NULL,
        payment_method TEXT,
        card_last4 TEXT,
        card_label TEXT,
        status TEXT DEFAULT 'pending',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        approved_at DATETIME
      );
    `).run();

    await ensureQrTable(c.env.DB);
    await ensureRegisterTable(c.env.DB);
    await ensureResetTable(c.env.DB);
    await ensureNumericGameIds(c.env.DB);

    return c.json({ message: "Barcha jadvallar yaratildi!" });
  } catch (err) {
    return c.json({ error: "Xato: " + err.message }, 500);
  }
});

// ==========================================
// RASM YUKLASH
// ==========================================
app.post('/fuzz/api/upload', async (c) => {
  try {
    const { base64, mimeType } = await c.req.json();
    if (!base64) return c.json({ error: 'Rasm ma\'lumotlari topilmadi' }, 400);
    if (base64.length > 1500000) return c.json({ error: 'Rasm hajmi juda katta! (Max 1MB)' }, 400);

    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO images (id, base64_data, mime_type) VALUES (?, ?, ?)')
      .bind(id, base64, mimeType || 'image/jpeg').run();

    return c.json({ message: 'Rasm yuklandi!', url: `/api/images/${id}` }, 201);
  } catch (err) { return c.json({ error: 'Rasm yuklashda xato' }, 500); }
});

app.get('/fuzz/api/images/:id', async (c) => {
  try {
    const image = await c.env.DB.prepare('SELECT base64_data, mime_type FROM images WHERE id = ?').bind(c.req.param('id')).first();
    if (!image) return c.json({ error: 'Rasm topilmadi' }, 404);

    const binaryStr = atob(image.base64_data);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);

    return c.body(bytes, 200, {
      'Content-Type': image.mime_type || 'image/jpeg',
      'Cache-Control': 'public, max-age=31536000'
    });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

// ==========================================
// AUTHENTICATION
// ==========================================
app.post('/fuzz/api/auth/login', async (c) => {
  try {
    const body = await c.req.json();
    const normalizedLogin = typeof body.fuzzLogin === 'string'
      ? body.fuzzLogin.trim()
      : typeof body.username === 'string' ? body.username.trim() : '';
    const { password, mode = 'my_device', guestHours = 1 } = body;
    if (!normalizedLogin) return c.json({ error: 'Fuzz Login kerak' }, 401);
    await ensureFuzzLoginSchema(c.env.DB);
    if (typeof password !== 'string' || !password) {
      await ensureFirstPasswordTable(c.env.DB);
      const pendingSetup = await c.env.DB.prepare(`
        SELECT first_password_codes.user_id
        FROM first_password_codes
        JOIN users ON users.id = first_password_codes.user_id
        WHERE (users.fuzz_login = ? COLLATE NOCASE
          OR (users.fuzz_login IS NULL AND users.username = ? COLLATE NOCASE))
          AND first_password_codes.used_at IS NULL
      `).bind(normalizedLogin, normalizedLogin).first();
      if (pendingSetup) return c.json({ setupRequired: true });
      return c.json({ error: 'Fuzz Login yoki parol xato' }, 401);
    }
    if (!SESSION_MODES.includes(mode)) return c.json({ error: 'Sessiya turi noto‘g‘ri' }, 400);
    await ensureRoleSchema(c.env.DB);
    await ensureFuzzSecureSchema(c.env.DB);
    await ensureIgnoredUsersSchema(c.env.DB);
    const user = await c.env.DB.prepare(`
      SELECT users.*, roles.name AS custom_role_name, roles.permissions AS custom_role_permissions
      FROM users
      LEFT JOIN roles ON roles.id = users.role_id
      WHERE users.fuzz_login = ? COLLATE NOCASE
        OR (users.fuzz_login IS NULL AND users.username = ? COLLATE NOCASE)
      ORDER BY CASE WHEN users.fuzz_login = ? COLLATE NOCASE THEN 0 ELSE 1 END
      LIMIT 1
    `).bind(normalizedLogin, normalizedLogin, normalizedLogin).first();

    const { ok, needsRehash } = user ? await verifyPassword(password, user.password) : { ok: false };
    if (!user || !ok) return c.json({ error: 'Fuzz Login yoki parol xato' }, 401);
    if (await findIgnoredUserRule(c.env.DB, user)) {
      return c.json({ error: 'Akkaunt bloklangan' }, 403);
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
      await c.env.DB.prepare('UPDATE users SET password = ? WHERE id = ?').bind(await hashPassword(password), user.id).run();
    }

    const secureChallenge = await createSecureLoginChallenges(c.env.DB, c.env, user, mode, guestHours);
    return c.json(secureChallenge);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

app.post('/fuzz/api/auth/secure/setup-info', async (c) => {
  try {
    const { setupToken } = await c.req.json();
    const result = await findFuzzSecureChallenge(c.env.DB, c.env, setupToken, 'enroll')
      || await findFuzzSecureChallenge(c.env.DB, c.env, setupToken, 'reset');
    if (!result) return c.json({ error: 'Fuzz Secure sozlash muddati tugagan' }, 410);

    const secret = await decryptFuzzSecureSecret(result.challenge.pending_secret, c.env);
    return c.json({
      username: await c.env.DB.prepare('SELECT username FROM users WHERE id = ?')
        .bind(result.payload.sub).first().then((user) => user?.username || ''),
      secret,
    });
  } catch (error) {
    console.error('[fuzz-secure] Setup info could not be loaded:', error?.message || error);
    return c.json({ error: 'Fuzz Secure sozlash ma’lumotini olib bo‘lmadi' }, 500);
  }
});

app.post('/fuzz/api/auth/secure/telegram-send', async (c) => {
  try {
    const { challengeToken } = await c.req.json();
    await ensureFuzzSecureSchema(c.env.DB);
    const result = await findFuzzSecureChallenge(c.env.DB, c.env, challengeToken, 'login');
    if (!result) return c.json({ error: 'Xavfsiz kirish so‘rovi eskirgan' }, 410);
    const user = await c.env.DB.prepare('SELECT telegram_id FROM users WHERE id = ?')
      .bind(result.payload.sub).first();
    if (!user?.telegram_id) return c.json({ error: 'Akkauntga Telegram bot ulanmagan' }, 409);
    if (!c.env.BOT_TOKEN) return c.json({ error: 'Telegram bot hozir mavjud emas' }, 503);

    const now = Date.now();
    if (Number(result.challenge.telegram_code_sent_at || 0) > now - 60_000) {
      return c.json({ error: 'Yangi kodni bir daqiqadan so‘ng so‘rang' }, 429);
    }
    const code = createNumericCode(7);
    const codeHash = await hashTelegramSecureCode(c.env, result.challenge.id, code);
    const expiresAt = Math.min(Number(result.challenge.expires_at), now + 5 * 60_000);
    const saved = await c.env.DB.prepare(`
      UPDATE fuzz_secure_challenges SET telegram_code_hash = ?,
        telegram_code_expires_at = ?, telegram_code_used_at = NULL, telegram_code_sent_at = ?
      WHERE id = ? AND used_at IS NULL AND expires_at > ?
        AND (telegram_code_sent_at IS NULL OR telegram_code_sent_at <= ?)
    `).bind(codeHash, expiresAt, now, result.challenge.id, now, now - 60_000).run();
    if (saved?.meta?.changes !== 1) return c.json({ error: 'Kodni yuborish uchun yangi login so‘rovini boshlang' }, 429);

    const delivery = await sendTelegramMessage(
      c.env.BOT_TOKEN,
      user.telegram_id,
      `Fuzz Secure kirish tasdiqlash kodi: <code>${code}</code>. Kod bir marta ishlaydi va 5 daqiqa amal qiladi.`,
      null,
      'HTML',
    );
    if (!delivery?.ok) {
      await c.env.DB.prepare(`
        UPDATE fuzz_secure_challenges SET telegram_code_hash = NULL, telegram_code_expires_at = NULL
        WHERE id = ? AND telegram_code_hash = ?
      `).bind(result.challenge.id, codeHash).run();
      console.error('[fuzz-secure] Telegram login code delivery failed:', delivery?.description || delivery?.error);
      return c.json({ error: 'Telegram kodi yuborilmadi. Bot bilan yozishmani tekshiring.' }, 502);
    }
    return c.json({ sent: true, expiresAt });
  } catch (error) {
    console.error('[fuzz-secure] Telegram login code could not be sent:', error?.message || error);
    return c.json({ error: 'Telegram tasdiqlash kodini yuborib bo‘lmadi' }, 500);
  }
});

app.post('/fuzz/api/auth/secure/enroll', async (c) => {
  try {
    const { setupToken, code, fuzzLogin: requestedFuzzLogin } = await c.req.json();
    if (!/^\d{6}$/.test(String(code || ''))) {
      return c.json({ error: 'Xavfsizlik kodi 6 xonali bo‘lishi kerak' }, 400);
    }
    const result = await findFuzzSecureChallenge(c.env.DB, c.env, setupToken, 'enroll')
      || await findFuzzSecureChallenge(c.env.DB, c.env, setupToken, 'reset');
    if (!result) return c.json({ error: 'Fuzz Secure sozlash muddati tugagan' }, 410);
    const isSecureReset = result.challenge.purpose === 'reset';

    let user = await c.env.DB.prepare(`
      SELECT users.*, roles.name AS custom_role_name, roles.permissions AS custom_role_permissions
      FROM users LEFT JOIN roles ON roles.id = users.role_id WHERE users.id = ?
    `).bind(result.payload.sub).first();
    if (!user) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
    const banState = await restoreExpiredUserBan(c.env.DB, user);
    if (banState?.role === 'banned') return c.json({ error: 'Akkaunt bloklangan' }, 403);
    if (banState?.role !== user.role || banState?.role_id !== user.role_id) {
      user = await c.env.DB.prepare(`
        SELECT users.*, roles.name AS custom_role_name, roles.permissions AS custom_role_permissions
        FROM users LEFT JOIN roles ON roles.id = users.role_id WHERE users.id = ?
      `).bind(user.id).first();
      if (!user) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
    }
    if (!isSecureReset && user.secure_secret) return c.json({ error: 'Fuzz Secure allaqachon sozlangan' }, 409);
    if (isSecureReset && !user.secure_secret) return c.json({ error: 'Fuzz Secure allaqachon tiklanmoqda' }, 409);

    let fuzzLogin = null;
    if (!user.fuzz_login) {
      fuzzLogin = typeof requestedFuzzLogin === 'string' ? requestedFuzzLogin.trim() : '';
      if (!isValidFuzzLogin(fuzzLogin)) {
        return c.json({ error: 'Fuzz Login 3–24 belgi bo‘lib, faqat harf, raqam va _ ishlatishi mumkin' }, 400);
      }
      const duplicate = await c.env.DB.prepare(`
        SELECT id FROM users WHERE lower(fuzz_login) = lower(?) AND id != ?
      `).bind(fuzzLogin, user.id).first();
      if (duplicate) return c.json({ error: 'Bu Fuzz Login band. Boshqa login tanlang.' }, 409);
    } else if (requestedFuzzLogin != null) {
      return c.json({ error: 'Fuzz Login bir marta tanlangach o‘zgartirilmaydi' }, 409);
    }

    const secret = await decryptFuzzSecureSecret(result.challenge.pending_secret, c.env);
    if (!(await verifyFuzzSecureCode(secret, String(code)))) {
      const recorded = await recordFuzzSecureAttempt(c.env.DB, result.challenge.id);
      return c.json(
        { error: recorded ? 'Xavfsizlik kodi noto‘g‘ri' : 'Urinishlar tugadi. Qaytadan login qiling.' },
        recorded ? 401 : 429,
      );
    }

    const now = Date.now();
    const claimId = crypto.randomUUID();
    await ensureAuthStateSchema(c.env.DB);
    const updates = await c.env.DB.batch([
      c.env.DB.prepare(`
          UPDATE fuzz_secure_challenges SET used_at = ?
          WHERE id = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? AND attempts < 5
      `).bind(claimId, result.challenge.id, result.challenge.purpose, now),
      c.env.DB.prepare(`
        UPDATE users SET fuzz_login = COALESCE(fuzz_login, ?),
          secure_secret = ?, secure_enabled_at = ?,
          auth_version = COALESCE(auth_version, 0) + 1
          WHERE id = ? AND role != 'banned'
            AND ${isSecureReset ? 'secure_secret IS NOT NULL' : 'secure_secret IS NULL'}
          AND EXISTS (
            SELECT 1 FROM fuzz_secure_challenges
              WHERE id = ? AND used_at = ? AND purpose = ?
          )
      `).bind(
        fuzzLogin,
        result.challenge.pending_secret,
        now,
        result.payload.sub,
        result.challenge.id,
        claimId,
        result.challenge.purpose,
      ),
      c.env.DB.prepare(`
          INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
          SELECT ?, ?, ?, NULL, ?
          WHERE EXISTS (
            SELECT 1 FROM users WHERE id = ? AND secure_secret = ?
          )
      `).bind(
          crypto.randomUUID(),
          user.id,
          isSecureReset ? 'fuzz_secure_reset' : 'fuzz_secure_enabled',
          now,
          user.id,
          result.challenge.pending_secret,
      ),
    ]);
    if (updates?.[0]?.meta?.changes !== 1
      || updates?.[1]?.meta?.changes !== 1
      || updates?.[2]?.meta?.changes !== 1) {
      return c.json({ error: 'Fuzz Secure sozlash kodi allaqachon ishlatilgan yoki eskirgan' }, 409);
    }

    const ttlSeconds = getSessionTtlSeconds(result.challenge.mode, result.challenge.guest_hours);
    const token = await createUserSessionToken(c.env.DB, c.env, user.id, ttlSeconds);
    await ensureRecoveryCodesTable(c.env.DB);
    const recoveryCodeCount = isSecureReset ? null : await c.env.DB.prepare(`
      SELECT COUNT(*) AS count FROM fuzz_recovery_codes WHERE user_id = ? AND used_at IS NULL
    `).bind(user.id).first();
    const recoveryCodes = isSecureReset || Number(recoveryCodeCount?.count || 0) === 0
      ? createRecoveryCodes()
      : [];
    if (recoveryCodes.length) {
      await c.env.DB.batch(await recoveryCodeStatements(c.env.DB, user.id, recoveryCodes));
    }
    return c.json({
      token,
      user: publicUser({
        ...user,
        fuzz_login: user.fuzz_login || fuzzLogin,
        secure_secret: result.challenge.pending_secret,
      }),
      recoveryCodes,
      mode: result.challenge.mode,
      ttlSeconds,
    });
  } catch (error) {
    console.error('[fuzz-secure] Enrollment failed:', error?.message || error);
    return c.json({ error: 'Fuzz Secure sozlanmadi' }, 500);
  }
});

app.post('/fuzz/api/auth/secure/verify', async (c) => {
  try {
    const { challengeToken, code } = await c.req.json();
    const submittedCode = typeof code === 'string' ? code.trim() : '';
    if (!submittedCode || submittedCode.length > 64) {
      return c.json({ error: 'Authenticator yoki recovery kodini kiriting' }, 400);
    }
    const result = await findFuzzSecureChallenge(c.env.DB, c.env, challengeToken, 'login');
    if (!result) return c.json({ error: 'Xavfsizlik kodi muddati tugagan. Qaytadan login qiling.' }, 410);

    let user = await c.env.DB.prepare(`
      SELECT users.*, roles.name AS custom_role_name, roles.permissions AS custom_role_permissions
      FROM users LEFT JOIN roles ON roles.id = users.role_id WHERE users.id = ?
    `).bind(result.payload.sub).first();
    if (!user) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
    const banState = await restoreExpiredUserBan(c.env.DB, user);
    if (banState?.role === 'banned') return c.json({ error: 'Akkaunt bloklangan' }, 403);
    if (banState?.role !== user.role || banState?.role_id !== user.role_id) {
      user = await c.env.DB.prepare(`
        SELECT users.*, roles.name AS custom_role_name, roles.permissions AS custom_role_permissions
        FROM users LEFT JOIN roles ON roles.id = users.role_id WHERE users.id = ?
      `).bind(user.id).first();
      if (!user) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
    }
    if (!user.secure_secret) return c.json({ error: 'Fuzz Secure hali sozlanmagan' }, 409);

    const secret = await decryptFuzzSecureSecret(user.secure_secret, c.env);
    const validTotp = await verifyFuzzSecureCode(secret, submittedCode);
    const recoveryCode = validTotp ? null : await findRecoveryCode(c.env.DB, user.id, submittedCode);
    const telegramCodeHash = /^\d{7}$/.test(submittedCode)
      ? await hashTelegramSecureCode(c.env, result.challenge.id, submittedCode)
      : null;
    const telegramCodeValid = !validTotp
      && !recoveryCode
      && telegramCodeHash
      && result.challenge.telegram_code_hash === telegramCodeHash
      && !result.challenge.telegram_code_used_at
      && Number(result.challenge.telegram_code_expires_at) > Date.now();
    if (!validTotp && !recoveryCode && !telegramCodeValid) {
      const recorded = await recordFuzzSecureAttempt(c.env.DB, result.challenge.id);
      return c.json(
        { error: recorded ? 'Xavfsizlik kodi noto‘g‘ri' : 'Urinishlar tugadi. Qaytadan login qiling.' },
        recorded ? 401 : 429,
      );
    }
    if (recoveryCode) {
      const claimId = crypto.randomUUID();
      const now = Date.now();
      await ensureAuthStateSchema(c.env.DB);
      const results = await c.env.DB.batch([
        c.env.DB.prepare(`
          UPDATE fuzz_secure_challenges SET used_at = ?
          WHERE id = ? AND used_at IS NULL AND expires_at > ? AND attempts < 5
        `).bind(claimId, result.challenge.id, now),
        c.env.DB.prepare(`
          UPDATE fuzz_recovery_codes SET used_at = ?
          WHERE id = ? AND user_id = ? AND used_at IS NULL
            AND EXISTS (
              SELECT 1 FROM fuzz_secure_challenges WHERE id = ? AND used_at = ?
            )
        `).bind(now, recoveryCode.id, user.id, result.challenge.id, claimId),
      ]);
      if (results?.[0]?.meta?.changes !== 1 || results?.[1]?.meta?.changes !== 1) {
        return c.json({ error: 'Recovery kodi ishlatilgan yoki xavfsizlik so‘rovi eskirgan' }, 410);
      }
    } else if (telegramCodeValid) {
      const now = Date.now();
      const used = await c.env.DB.prepare(`
        UPDATE fuzz_secure_challenges SET used_at = ?, telegram_code_used_at = ?
        WHERE id = ? AND used_at IS NULL AND expires_at > ? AND attempts < 5
          AND telegram_code_hash = ? AND telegram_code_used_at IS NULL
          AND telegram_code_expires_at > ?
      `).bind(now, now, result.challenge.id, now, telegramCodeHash, now).run();
      if (used?.meta?.changes !== 1) {
        return c.json({ error: 'Telegram kodi ishlatilgan yoki eskirgan' }, 410);
      }
    } else if (!(await consumeFuzzSecureChallenge(c.env.DB, result.challenge.id))) {
      return c.json({ error: 'Xavfsizlik kodi allaqachon ishlatilgan yoki eskirgan' }, 410);
    }

    const ttlSeconds = getSessionTtlSeconds(result.challenge.mode, result.challenge.guest_hours);
    const token = await createUserSessionToken(c.env.DB, c.env, user.id, ttlSeconds);
    await c.env.DB.prepare(`
      INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
      VALUES (?, ?, ?, NULL, ?)
    `).bind(
      crypto.randomUUID(),
      user.id,
      recoveryCode
        ? 'login_recovery_code'
        : telegramCodeValid ? 'login_telegram' : 'login_authenticator',
      Date.now(),
    ).run();
    return c.json({
      token,
      user: publicUser(user),
      mode: result.challenge.mode,
      ttlSeconds,
    });
  } catch (error) {
    console.error('[fuzz-secure] Login verification failed:', error?.message || error);
    return c.json({ error: 'Xavfsizlik kodi tekshirilmadi' }, 500);
  }
});

app.get('/fuzz/api/auth/secure/code', requireAuth, async (c) => {
  try {
    const user = c.get('user');
    const row = await c.env.DB.prepare('SELECT secure_secret FROM users WHERE id = ?')
      .bind(user.id).first();
    if (!row?.secure_secret) return c.json({ error: 'Fuzz Secure hali sozlanmagan' }, 409);

    const secret = await decryptFuzzSecureSecret(row.secure_secret, c.env);
    const now = Date.now();
    const expiresAt = (Math.floor(now / 30_000) + 1) * 30_000;
    const code = await generateFuzzSecureCode(secret, now);
    return c.json({ code, expiresAt, serverTime: now });
  } catch (error) {
    console.error('[fuzz-secure] Code could not be generated:', error?.message || error);
    return c.json({ error: 'Fuzz Secure kodini olib bo‘lmadi' }, 500);
  }
});

app.post('/fuzz/api/auth/secure/recovery-codes', requireAuth, async (c) => {
  try {
    const user = c.get('user');
    const { code } = await c.req.json();
    if (!/^\d{6}$/.test(String(code || ''))) {
      return c.json({ error: 'Authenticator’dan 6 xonali kod kiriting' }, 400);
    }
    const row = await c.env.DB.prepare('SELECT secure_secret FROM users WHERE id = ?')
      .bind(user.id).first();
    if (!row?.secure_secret) return c.json({ error: 'Fuzz Secure hali sozlanmagan' }, 409);
    const secret = await decryptFuzzSecureSecret(row.secure_secret, c.env);
    if (!(await verifyFuzzSecureCode(secret, String(code)))) {
      return c.json({ error: 'Authenticator kodi noto‘g‘ri' }, 401);
    }

    const recoveryCodes = createRecoveryCodes();
    const now = Date.now();
    await c.env.DB.batch([
      ...(await recoveryCodeStatements(c.env.DB, user.id, recoveryCodes, now)),
      c.env.DB.prepare(`
        INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
        VALUES (?, ?, 'recovery_codes_regenerated', NULL, ?)
      `).bind(crypto.randomUUID(), user.id, now),
    ]);
    return c.json({ recoveryCodes });
  } catch (error) {
    console.error('[fuzz-secure] Recovery codes could not be regenerated:', error?.message || error);
    return c.json({ error: 'Recovery kodlarini yaratib bo‘lmadi' }, 500);
  }
});

app.post('/fuzz/api/auth/first-password', async (c) => {
  try {
    const { fuzzLogin, activationCode, newPassword, mode = 'my_device', guestHours = 1 } = await c.req.json();
    const normalizedFuzzLogin = typeof fuzzLogin === 'string' ? fuzzLogin.trim() : '';
    if (!normalizedFuzzLogin || !activationCode || !newPassword) {
      return c.json({ error: 'Fuzz Login, kod va yangi parol kerak' }, 400);
    }
    if (!isValidFuzzLogin(normalizedFuzzLogin)) {
      return c.json({ error: 'Fuzz Login 3–24 belgi bo‘lib, faqat harf, raqam va _ ishlatishi mumkin' }, 400);
    }
    if (!SESSION_MODES.includes(mode)) return c.json({ error: 'Sessiya turi noto‘g‘ri' }, 400);
    if (typeof newPassword !== 'string' || !PASSWORD_PATTERN.test(newPassword)) {
      return c.json({ error: `Parol kamida ${MIN_PASSWORD} belgi bo‘lib, harf va raqamni o‘z ichiga olishi kerak` }, 400);
    }

    await ensureFirstPasswordTable(c.env.DB);
    await ensureFuzzLoginSchema(c.env.DB);
    const submittedCodeHash = normalizeActivationCode(activationCode)
      ? await hashActivationCode(activationCode)
      : null;
    if (!submittedCodeHash) return c.json({ error: 'Faollashtirish kodi noto‘g‘ri yoki muddati tugagan' }, 400);
    const row = await c.env.DB.prepare(`
      SELECT first_password_codes.*, users.username
      FROM first_password_codes
      JOIN users ON users.id = first_password_codes.user_id
      WHERE first_password_codes.code_hash = ?
        AND first_password_codes.used_at IS NULL
        AND first_password_codes.expires_at > ?
    `).bind(submittedCodeHash, Date.now()).first();
    if (!row || row.used_at || row.expires_at <= Date.now()) {
      return c.json({ error: 'Faollashtirish kodi noto‘g‘ri yoki muddati tugagan' }, 400);
    }
    if ((row.attempts || 0) >= ACTIVATION_CODE_MAX_ATTEMPTS) {
      return c.json({ error: 'Urinishlar tugadi. Admin yangi kod berishi kerak.' }, 429);
    }

    const duplicateFuzzLogin = await c.env.DB.prepare(
      'SELECT id FROM users WHERE lower(fuzz_login) = lower(?)',
    ).bind(normalizedFuzzLogin).first();
    if (duplicateFuzzLogin) return c.json({ error: 'Bu Fuzz Login band' }, 409);

    const claimId = crypto.randomUUID();
    const passwordHash = await hashPassword(newPassword);
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE first_password_codes SET used_at = ?
        WHERE user_id = ? AND code_hash = ? AND used_at IS NULL
          AND expires_at > ? AND attempts < ?
      `).bind(claimId, row.user_id, submittedCodeHash, Date.now(), ACTIVATION_CODE_MAX_ATTEMPTS),
      c.env.DB.prepare(`
        UPDATE users SET password = ?, fuzz_login = ?
        WHERE id = ? AND EXISTS (
          SELECT 1 FROM first_password_codes WHERE user_id = ? AND used_at = ?
        )
      `).bind(passwordHash, normalizedFuzzLogin, row.user_id, row.user_id, claimId),
      c.env.DB.prepare('DELETE FROM first_password_codes WHERE user_id = ? AND used_at = ?')
        .bind(row.user_id, claimId),
    ]);

    if (results?.[0]?.meta?.changes !== 1 || results?.[1]?.meta?.changes !== 1) {
      return c.json({ error: 'Kod ishlatilgan yoki muddati tugagan' }, 400);
    }

    await ensureRoleSchema(c.env.DB);
    await ensureFuzzSecureSchema(c.env.DB);
    const user = await c.env.DB.prepare(`
      SELECT users.*, roles.name AS custom_role_name, roles.permissions AS custom_role_permissions
      FROM users
      LEFT JOIN roles ON roles.id = users.role_id
      WHERE users.id = ?
    `).bind(row.user_id).first();
    if (!user) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
    const banState = await restoreExpiredUserBan(c.env.DB, user);
    if (banState?.role === 'banned') return c.json({ error: 'Akkaunt bloklangan' }, 403);

    return c.json(await createSecureLoginChallenges(c.env.DB, c.env, user, mode, guestHours));
  } catch (err) {
    console.error('[auth] Birinchi parol o‘rnatilmadi:', err?.message || err);
    return c.json({ error: 'Parolni o‘rnatishda server xatosi' }, 500);
  }
});

app.get('/fuzz/api/auth/me', requireAuth, async (c) => {
  const user = await getAuthUser(c);
  return c.json({ user: publicUser(user) });
});

app.get('/fuzz/api/auth/security-events', requireAuth, async (c) => {
  try {
    await ensureAuthStateSchema(c.env.DB);
    const user = c.get('user');
    const events = await c.env.DB.prepare(`
      SELECT id, event_type, created_at FROM auth_security_events
      WHERE user_id = ? ORDER BY created_at DESC LIMIT 50
    `).bind(user.id).all();
    return c.json({ events: events.results || [] });
  } catch (error) {
    console.error('[auth] Could not load security history:', error?.message || error);
    return c.json({ error: 'Xavfsizlik tarixini yuklab bo‘lmadi' }, 500);
  }
});

app.post('/fuzz/api/auth/sessions/revoke-all', requireAuth, async (c) => {
  try {
    const user = c.get('user');
    const { password, code } = await c.req.json();
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return c.json({ error: '6 xonali Fuzz Secure kodini kiriting' }, 400);
    }
    const row = await c.env.DB.prepare('SELECT password, secure_secret FROM users WHERE id = ?')
      .bind(user.id).first();
    if (!row?.secure_secret || !(await verifyPassword(password || '', row.password)).ok) {
      return c.json({ error: 'Parol yoki Fuzz Secure kodi noto‘g‘ri' }, 401);
    }
    const secret = await decryptFuzzSecureSecret(row.secure_secret, c.env);
    if (!(await verifyFuzzSecureCode(secret, code))) {
      return c.json({ error: 'Parol yoki Fuzz Secure kodi noto‘g‘ri' }, 401);
    }

    await ensureAuthStateSchema(c.env.DB);
    const now = Date.now();
    const result = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE users SET auth_version = COALESCE(auth_version, 0) + 1 WHERE id = ?
      `).bind(user.id),
      c.env.DB.prepare(`
        INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
        VALUES (?, ?, 'sessions_revoked', NULL, ?)
      `).bind(crypto.randomUUID(), user.id, now),
    ]);
    if (result?.[0]?.meta?.changes !== 1 || result?.[1]?.meta?.changes !== 1) {
      throw new Error('All-session revocation did not complete');
    }
    return c.json({ revoked: true });
  } catch (error) {
    console.error('[auth] Could not revoke all sessions:', error?.message || error);
    return c.json({ error: 'Sessiyalarni tugatib bo‘lmadi' }, 500);
  }
});

app.post('/fuzz/api/auth/presence', requireAuth, async (c) => {
  const user = c.get('user');
  await c.env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?')
    .bind(Date.now(), user.id)
    .run();
  return c.json({ success: true });
});

app.post('/fuzz/api/auth/logout', (c) => c.json({ ok: true }));

app.post('/fuzz/api/auth/change-password', requireAuth, async (c) => {
  try {
    const me = await getAuthUser(c);
    const { oldPassword, newPassword } = await c.req.json();
    if (typeof newPassword !== 'string' || !PASSWORD_PATTERN.test(newPassword)) {
      return c.json({ error: `Parol kamida ${MIN_PASSWORD} belgi bo‘lib, harf va raqamni o‘z ichiga olishi kerak` }, 400);
    }
    const row = await c.env.DB.prepare('SELECT password FROM users WHERE id = ?').bind(me.id).first();
    const { ok } = await verifyPassword(oldPassword || '', row?.password);
    if (!ok) return c.json({ error: 'Eski parol xato' }, 400);
    await ensureAuthStateSchema(c.env.DB);
    const now = Date.now();
    await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE users SET password = ?, auth_version = COALESCE(auth_version, 0) + 1,
          security_restricted_until = ?
        WHERE id = ?
      `).bind(await hashPassword(newPassword), now + 24 * 60 * 60 * 1000, me.id),
      c.env.DB.prepare(`
        INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
        VALUES (?, ?, 'password_changed', NULL, ?)
      `).bind(crypto.randomUUID(), me.id, now),
    ]);
    await c.env.DB.prepare('DELETE FROM fuzz_secure_challenges WHERE user_id = ?')
      .bind(me.id).run();
    if (me.telegram_id && c.env.BOT_TOKEN) {
      try {
        const notice = await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: me.telegram_id, text: 'Fuzz akkauntingiz paroli o‘zgartirildi.' }),
        });
        if (!notice.ok) console.error('[auth] Password-change notification failed:', notice.status);
      } catch (error) {
        console.error('[auth] Password-change notification failed:', error?.message || error);
      }
    }
    return c.json({ message: 'Parol yangilandi!' });
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

// ==========================================
// YANGI: ADMIN TOMONIDAN USER QO'SHISH UCHUN REGISTER
// ==========================================
app.post('/fuzz/api/auth/register', async (c) => {
  return c.json({ error: 'Bu ro‘yxatdan o‘tish usuli qo‘llab-quvvatlanmaydi' }, 410);
});

// ==========================================
// CONSOLE COMMANDS (TUZATILGAN KILL)
// ==========================================
app.post('/fuzz/api/admin/console', async (c) => {
  try {
    const { command } = await c.req.json();
    if (!command) return c.json({ error: 'Buyruq kiritilmadi' }, 400);

    const parts = command.trim().split(/\s+/);
    const action = parts[0].toLowerCase();
    let response = '';

    if (action === 'kill') {
      await ensureFirstPasswordTable(c.env.DB);
      await ensureFuzzSecureSchema(c.env.DB);
      const target = parts[1];
      if (!target) {
        response = "Xato: Fuzz Login kiriting.";
      } else if (target === 'all') {
        if (!isAdminRole(c.get('user').role)) {
          return c.json({ error: 'Barcha foydalanuvchilarni faqat admin o‘chira oladi' }, 403);
        }
        const deletableUsers = `SELECT id FROM users
          WHERE role NOT IN ('admin', 'super_admin')
            AND NOT (role = 'banned' AND ban_previous_role IN ('admin', 'super_admin'))`;
        await c.env.DB.batch([
          c.env.DB.prepare(`DELETE FROM fuzz_secure_challenges WHERE user_id IN (${deletableUsers})`),
          c.env.DB.prepare(`DELETE FROM user_library WHERE user_id IN (${deletableUsers})`),
          c.env.DB.prepare(`DELETE FROM user_wishlist WHERE user_id IN (${deletableUsers})`),
          c.env.DB.prepare(`DELETE FROM game_stats WHERE user_id IN (${deletableUsers})`),
          c.env.DB.prepare(`DELETE FROM payment_requests WHERE user_id IN (${deletableUsers})`),
          c.env.DB.prepare(`DELETE FROM payments WHERE user_id IN (${deletableUsers})`),
          c.env.DB.prepare(`DELETE FROM reset_codes WHERE user_id IN (${deletableUsers})`),
          c.env.DB.prepare(`DELETE FROM first_password_codes WHERE user_id IN (${deletableUsers})`),
          c.env.DB.prepare(`DELETE FROM users WHERE id IN (${deletableUsers})`),
        ]);
        response = "Barcha oddiy foydalanuvchilar va ularning ma'lumotlari o'chirildi.";
      } else {
        let user = await c.env.DB.prepare('SELECT * FROM users WHERE fuzz_login = ? COLLATE NOCASE').bind(target).first();
        if (user) {
          user = await restoreExpiredUserBan(c.env.DB, user);
          const permissionError = await getTargetUserManageError(c.env.DB, c.get('user'), user);
          if (permissionError) return c.json({ error: permissionError }, 403);
          // Avval unga tegishli barcha ma'lumotlarni o'chiramiz
          await c.env.DB.batch([
            c.env.DB.prepare('DELETE FROM fuzz_secure_challenges WHERE user_id = ?').bind(user.id),
            c.env.DB.prepare('DELETE FROM user_library WHERE user_id = ?').bind(user.id),
            c.env.DB.prepare('DELETE FROM user_wishlist WHERE user_id = ?').bind(user.id),
            c.env.DB.prepare('DELETE FROM game_stats WHERE user_id = ?').bind(user.id),
            c.env.DB.prepare('DELETE FROM payment_requests WHERE user_id = ?').bind(user.id),
            c.env.DB.prepare('DELETE FROM payments WHERE user_id = ?').bind(user.id),
            c.env.DB.prepare('DELETE FROM reset_codes WHERE user_id = ?').bind(user.id),
            c.env.DB.prepare('DELETE FROM first_password_codes WHERE user_id = ?').bind(user.id),
            c.env.DB.prepare('DELETE FROM reg_sessions WHERE telegram_id = ?').bind(user.telegram_id || ''),
            c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
          ]);
          response = `Foydalanuvchi ${target} va unga tegishli barcha ma'lumotlar o'chirildi.`;
        } else {
          const deleted = await deleteGame(c.env.DB, target);
          if (!deleted) return c.json({ error: 'O\'yin topilmadi' }, 404);
          response = `O'yin ${target} o'chirildi.`;
        }
      }
    } else if (action === 'give') {
      const targetUser = parts[1];
      const typeOrId = parts[2];
      const amount = parts[3];
      if (amount && !isNaN(amount)) {
        const updated = await c.env.DB.prepare('UPDATE users SET balance = balance + ? WHERE fuzz_login = ? COLLATE NOCASE').bind(parseFloat(amount), targetUser).run();
        if (updated?.meta?.changes !== 1) return c.json({ error: 'Fuzz Login topilmadi' }, 404);
        response = `${targetUser} ga $${amount} qo'shildi.`;
      } else {
        const user = await c.env.DB.prepare('SELECT * FROM users WHERE fuzz_login = ? COLLATE NOCASE').bind(targetUser).first();
        if (!user) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
        const gameId = await resolveGameId(c.env.DB, typeOrId);
        const game = await c.env.DB.prepare('SELECT id FROM games WHERE id = ?').bind(gameId).first();
        if (!game) return c.json({ error: 'O\'yin topilmadi' }, 404);
        await c.env.DB.prepare('INSERT INTO user_library (id, user_id, game_id) VALUES (?, ?, ?)').bind(crypto.randomUUID(), user.id, game.id).run();
        response = `${targetUser} ga o'yin qo'shildi.`;
      }
    } else if (action === 'take') {
      const targetUser = parts[1];
      const typeOrId = parts[2];
      const amount = parts[3];
      if (amount && !isNaN(amount)) {
        const updated = await c.env.DB.prepare('UPDATE users SET balance = balance - ? WHERE fuzz_login = ? COLLATE NOCASE').bind(parseFloat(amount), targetUser).run();
        if (updated?.meta?.changes !== 1) return c.json({ error: 'Fuzz Login topilmadi' }, 404);
        response = `${targetUser} dan $${amount} ayirildi.`;
      } else {
        response = `${targetUser} dan o'yin olib tashlandi.`;
      }
    } else if (action === 'discount') {
      const gameId = await resolveGameId(c.env.DB, parts[1]);
      const percent = parseInt(parts[2]);
      if (!Number.isInteger(percent) || percent < 10 || percent > 95) return c.json({ error: 'Chegirma 10% dan 95% gacha bo\'lishi kerak!' }, 400);
      const game = await c.env.DB.prepare('SELECT id, title, discount FROM games WHERE id = ?').bind(gameId).first();
      if (!game) return c.json({ error: 'O\'yin topilmadi' }, 404);
      await c.env.DB.prepare('UPDATE games SET discount = ? WHERE id = ?').bind(percent, gameId).run();
      if (percent > Number(game.discount || 0)) {
        try {
          await notifyWishlistDiscount(c.env, { id: gameId, title: game.title, discount: percent });
        } catch (error) {
          console.error(`[wishlist-discount] Could not process notifications for game ${gameId}:`, error);
        }
      }
      response = `Chegirma qo'llanildi.`;
    } else if (action === 'edittgid') {
      const currentUser = c.get('user');
      if (!isAdminRole(currentUser.role) && !currentUser.permissions.includes('manage_users')) {
        return c.json({ error: 'edittgid uchun manage_users ruxsati kerak' }, 403);
      }

      if (parts[1]?.toLowerCase() === 'verify') {
        const oldTelegramId = parts[2];
        const code = parts[3];
        if (parts.length !== 4 || !/^\d{6,15}$/.test(oldTelegramId || '')) {
          return c.json({ error: 'Foydalanish: edittgid verify <eski_id> <3_xonali_kod>' }, 400);
        }
        const result = await verifyAdminTelegramIdChange({
          db: c.env.DB,
          oldTelegramId,
          code,
        });
        return c.json(result.error ? { error: result.error } : { message: result.message }, result.status);
      }

      const oldTelegramId = parts[1];
      const newTelegramId = parts[2];
      if (parts.length !== 3 || !/^\d{6,15}$/.test(oldTelegramId || '') || !/^\d{6,15}$/.test(newTelegramId || '')) {
        return c.json({ error: 'Foydalanish: edittgid <eski_id> <yangi_id> (har biri 6–15 raqam)' }, 400);
      }
      if (oldTelegramId === newTelegramId) {
        return c.json({ error: 'Eski va yangi Telegram ID bir xil' }, 400);
      }

      const result = await requestAdminTelegramIdChange({
        db: c.env.DB,
        botToken: c.env.BOT_TOKEN,
        oldTelegramId,
        newTelegramId,
      });
      if (result.error) return c.json({ error: result.error }, result.status);
      response = result.message;
    } else if (action === 'newname' || action === 'newuser') {
      const newName = parts[1];
      const newBalance = parseFloat(parts[2]) || 0;
      if (!newName || !isNameValid(newName)) return c.json({ error: 'Nom noto\'g\'ri!' }, 400);
      const id = crypto.randomUUID();
      await ensureFuzzLoginSchema(c.env.DB);
      const fuzzId = await generateUniqueFuzzId(c.env.DB);
      await ensureFirstPasswordTable(c.env.DB);
      const activationCode = generateActivationCode();
      const now = Date.now();
      const codeHash = await hashActivationCode(activationCode);
      await c.env.DB.batch([
        c.env.DB.prepare('INSERT INTO users (id, fuzz_id, username, email, password, role, balance) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(id, fuzzId, newName, `account-${id}@pending.fuzz.invalid`, await randomPasswordHash(), 'user', newBalance),
        c.env.DB.prepare(`
          INSERT INTO first_password_codes (user_id, code_hash, attempts, expires_at, used_at, created_at)
          VALUES (?, ?, 0, ?, NULL, ?)
        `).bind(id, codeHash, now + ACTIVATION_CODE_TTL_MS, now),
      ]);
      response = `${newName} yaratildi. Bir martalik faollashtirish kodi: ${activationCode}`;
    } else if (action === 'newupd') {
      const username = parts[1];
      const newRole = parts[2];
      if (!['user', 'admin', 'super_admin', 'banned'].includes(newRole)) {
        return c.json({ error: 'Role noto‘g‘ri' }, 400);
      }
      await ensureFuzzSecureSchema(c.env.DB);
      let target = await c.env.DB.prepare(`
        SELECT id, role, role_id, ban_previous_role, ban_previous_role_id
        FROM users WHERE fuzz_login = ? COLLATE NOCASE
      `).bind(username).first();
      if (!target) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
      target = await restoreExpiredUserBan(c.env.DB, target);
      const permissionError = await getTargetUserManageError(c.env.DB, c.get('user'), target);
      if (permissionError) return c.json({ error: permissionError }, 403);
      if (newRole === 'banned') {
        if (!(await banUser(c.env.DB, target.id, {
          reason: 'Admin konsoli orqali bloklandi',
          expiresAt: null,
        }))) return c.json({ error: 'Foydalanuvchini bloklab bo‘lmadi' }, 409);
      } else {
        if (['admin', 'super_admin'].includes(newRole) && c.get('user').role !== 'super_admin') {
          return c.json({ error: 'Bu role faqat super admin tomonidan beriladi' }, 403);
        }
        if (target.role === 'banned') await unbanUser(c.env.DB, target.id);
        await c.env.DB.prepare('UPDATE users SET role = ?, role_id = NULL WHERE id = ?')
          .bind(newRole, target.id).run();
      }
      response = `${username} ning roli ${newRole} ga o'zgartirildi.`;
    } else if (action === 'ban') {
      const username = parts[1];
      await ensureFuzzSecureSchema(c.env.DB);
      let target = await c.env.DB.prepare(`
        SELECT id, role, role_id, ban_previous_role, ban_previous_role_id
        FROM users WHERE fuzz_login = ? COLLATE NOCASE
      `).bind(username).first();
      if (!target) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
      target = await restoreExpiredUserBan(c.env.DB, target);
      const permissionError = await getTargetUserManageError(c.env.DB, c.get('user'), target);
      if (permissionError) return c.json({ error: permissionError }, 403);
      if (!(await banUser(c.env.DB, target.id, {
        reason: 'Admin konsoli orqali bloklandi',
        expiresAt: null,
      }))) return c.json({ error: 'Foydalanuvchini bloklab bo‘lmadi' }, 409);
      response = `${username} bloklandi.`;
    } else if (action === 'unban') {
      const username = parts[1];
      await ensureFuzzSecureSchema(c.env.DB);
      let target = await c.env.DB.prepare(`
        SELECT id, role, role_id, ban_previous_role, ban_previous_role_id
        FROM users WHERE fuzz_login = ? COLLATE NOCASE
      `).bind(username).first();
      if (!target) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
      target = await restoreExpiredUserBan(c.env.DB, target);
      const permissionError = await getTargetUserManageError(c.env.DB, c.get('user'), target);
      if (permissionError) return c.json({ error: permissionError }, 403);
      if (target.role !== 'banned' || !(await unbanUser(c.env.DB, target.id))) {
        return c.json({ error: 'Foydalanuvchi bloklanmagan yoki blokni olib bo‘lmadi' }, 409);
      }
      response = `${username} blokdan chiqarildi.`;
    } else if (action === 'help') {
      response = 'User targets use Fuzz Login: kill, give, take, newUpd, ban, unBan. newName creates a first-password activation code. Other commands: discount, edittgid, open, darkmode, clear, cls, exit.';
    }

    return c.json({ message: response });
  } catch (err) { return c.json({ error: 'Xato: ' + err.message }, 500); }
});

// ==========================================
// PUBLIC PAYMENT METHODS
// ==========================================
app.get('/fuzz/api/payment-methods', async (c) => {
  try {
    const methods = await c.env.DB.prepare('SELECT * FROM payment_methods WHERE enabled = 1').all();
    return c.json({ methods: methods.results || [] });
  } catch (err) {
    console.error('[payment-methods] Could not load methods:', err?.message || err);
    return c.json({ error: 'To‘lov usullarini yuklab bo‘lmadi' }, 500);
  }
});

// ==========================================
// UZUM CARD MA'LUMOTLARINI QAYTARISH
// ==========================================
app.get('/fuzz/api/payment/uzum-card', async (c) => {
  try {
    const cardNumber = c.env.UZUM_CARD_NUMBER;
    const cardHolder = c.env.UZUM_CARD_HOLDER;

    if (!cardNumber) {
      return c.json({ error: "UZUM_CARD_NUMBER sozlanmagan" }, 500);
    }

    return c.json({
      cardNumber,
      cardHolder: cardHolder || '—',
      currency: 'UZS',
      fee: 2500,
    });
  } catch (err) {
    return c.json({ error: 'Server xatosi: ' + err.message }, 500);
  }
});


// ==========================================
// PUBLIC BUNDLES
// ==========================================
app.get('/fuzz/api/bundles/:id', async (c) => {
  try {
    const bundle = await c.env.DB.prepare('SELECT * FROM bundles WHERE id = ?').bind(c.req.param('id')).first();
    if (!bundle) return c.json({ error: 'Bundle topilmadi' }, 404);
    return c.json({ bundle });
  } catch (err) {
    return c.json({ error: 'Server xatosi' }, 500);
  }
});

// ==========================================
// TELEGRAM WEBHOOK
// ==========================================
app.post('/fuzz/telegram/webhook', async (c) => {
  try {
    const expectedSecret = c.env.TELEGRAM_WEBHOOK_SECRET;
    if (!expectedSecret || c.req.header('X-Telegram-Bot-Api-Secret-Token') !== expectedSecret) {
      return c.json({ ok: false }, 401);
    }

    const update = await c.req.json();
    const BOT_TOKEN = c.env.BOT_TOKEN;
    if (!BOT_TOKEN) {
      console.error("BOT_TOKEN topilmadi!");
      return c.json({ ok: false, error: 'Bot token yo\'q' }, 500);
    }

    // 0. SUCCESSFUL PAYMENT
    if (update.message?.successful_payment) {
      const payment = update.message.successful_payment;
      const chatId = update.message.chat.id;
      const parts = String(payment.invoice_payload || '').split('|');
      const payerAccount = await c.env.DB.prepare(
        'SELECT language FROM users WHERE telegram_id = ?'
      ).bind(String(chatId)).first();
      const language = resolveTelegramLanguage(payerAccount?.language, update.message.from?.language_code);

      if (payment.currency === 'XTR'
        && (parts.length === 3 || parts.length === 4)
        && parts[0] === 'stars_pay') {
        const recipientTelegramId = parts[1];
        const amountUsd = Number(parts[2]);
        const expectedPayerId = parts.length === 3 ? recipientTelegramId : null;
        const expectedStars = parts.length === 4 ? Number(parts[3]) : null;
        if (expectedPayerId && expectedPayerId !== String(chatId)) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'invoiceWrongPayer'));
          return c.json({ ok: true });
        }
        if (!Number.isFinite(amountUsd) || amountUsd <= 0
          || (expectedStars != null && (!Number.isSafeInteger(expectedStars)
            || expectedStars !== Number(payment.total_amount)))) {
          console.error('[telegram-payment] Invalid invoice payload or paid Stars amount');
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'paymentFailed'));
          return c.json({ ok: true });
        }

        const user = await c.env.DB.prepare(
          'SELECT id, telegram_id, fuzz_login, language FROM users WHERE telegram_id = ?'
        ).bind(String(recipientTelegramId)).first();
        const chargeId = payment.telegram_payment_charge_id || crypto.randomUUID();
        if (!user) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'targetNotFound'));
          return c.json({ ok: true });
        }

        try {
          await c.env.DB.prepare('ALTER TABLE payments ADD COLUMN charge_id TEXT').run();
        } catch (error) {
          if (!String(error?.message || error).toLowerCase().includes('duplicate column name')) throw error;
        }
        const results = await c.env.DB.batch([
          c.env.DB.prepare(`
            INSERT INTO payments (id, user_id, amount_usd, stars_paid, charge_id)
            SELECT ?, ?, ?, ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM payments WHERE charge_id = ?)
          `).bind(crypto.randomUUID(), user.id, amountUsd, payment.total_amount, chargeId, chargeId),
          c.env.DB.prepare(`
            UPDATE users SET balance = ROUND(COALESCE(balance, 0) + ?, 2)
            WHERE id = ? AND changes() = 1
          `).bind(amountUsd, user.id),
        ]);
        if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'paymentAlreadyHandled'));
          return c.json({ ok: true });
        }
        if (Number(results?.[1]?.meta?.changes || 0) !== 1) {
          console.error('[telegram-payment] Payment was recorded but the recipient balance was not updated');
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'paymentFailed'));
          return c.json({ ok: true });
        }
        await publishRealtimeEvent(c.env, user.id, 'account.updated');
        await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'paymentSuccess', {
          amount: round2(amountUsd).toFixed(2),
          recipient: user.fuzz_login || recipientTelegramId,
        }));
      }
      return c.json({ ok: true });
    }

    // 1. XABARLAR
    if (update.message) {
      const chatId = update.message.chat.id;
      const text = update.message.text || '';
      const from = update.message.from;
      const firstName = from.first_name || 'User';
      const lastName = from.last_name || '';
      const tgUsername = from.username || '';
      const linkedAccount = c.env.DB ? await c.env.DB.prepare(`
        SELECT id, balance, language, fuzz_login
        FROM users WHERE telegram_id = ?
      `).bind(String(from.id || chatId)).first() : null;
      const language = resolveTelegramLanguage(linkedAccount?.language, from.language_code);
      if (linkedAccount && from.username) {
        try {
          await ensureIgnoredUsersSchema(c.env.DB);
          await c.env.DB.prepare('UPDATE users SET telegram_username = ? WHERE id = ?')
            .bind(`@${String(from.username).toLowerCase()}`, linkedAccount.id).run();
        } catch (error) {
          console.error('[telegram-bot] Could not update linked username:', error?.message || error);
        }
      }

      if (text.startsWith('/start')) {
        const textParts = text.split(' ');
        const startParam = textParts.length > 1 ? textParts[1] : null;

        if (startParam && startParam.startsWith('reg_')) {
          const token = startParam.slice(4);
          if (!/^[a-f0-9]{64}$/.test(token)) {
            await sendTelegramMessage(BOT_TOKEN, chatId, "❌ Noto'g'ri registratsiya havolasi");
            return c.json({ ok: true });
          }
          const verified = await verifyRegistrationToken(
            c.env.DB,
            token,
            chatId,
            Date.now(),
            from.username,
          );
          if (!verified) {
            await sendTelegramMessage(BOT_TOKEN, chatId, "❌ Havola eskirgan yoki ishlatilgan. Saytda qaytadan boshlang.");
            return c.json({ ok: true });
          }
          const webAppUrl = `https://fuzz-tau.vercel.app/register/confirm?token=${token}`;
          await sendTelegramMessage(
            BOT_TOKEN, chatId,
            "Tasdiqlash uchun quyidagi tugmani bosing:",
            { inline_keyboard: [[{ text: "✅ Tasdiqlash", web_app: { url: webAppUrl } }]] }
          );
          return c.json({ ok: true });
        }

        if (startParam && startParam.startsWith('pay_')) {
          try {
            const status = await getMandatoryTelegramSubscriptionStatus(c.env.DB, BOT_TOKEN, from.id || chatId);
            if (status.missing.length) {
              await sendTelegramMessage(
                BOT_TOKEN,
                chatId,
                telegramBotText(language, 'subscriptionRequired'),
                telegramSubscriptionButtons(status.missing, language),
              );
              return c.json({ ok: true });
            }
          } catch (error) {
            console.error('[telegram-subscriptions] Could not verify payment-link access:', error?.message || error);
            await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'subscriptionCheckFailed'));
            return c.json({ ok: true });
          }
          const amountUsd = parseFloat(startParam.split('_')[1]);
          const rate = isNaN(amountUsd) ? null : await c.env.DB.prepare(
            'SELECT stars_amount FROM stars_rates WHERE amount_usd = ? ORDER BY created_at DESC LIMIT 1'
          ).bind(amountUsd).first();
          const starsAmount = rate ? parseInt(rate.stars_amount, 10) : NaN;

          if (isNaN(amountUsd) || isNaN(starsAmount) || starsAmount <= 0) {
            await sendTelegramMessage(BOT_TOKEN, chatId, "❌ Noto'g'ri to'lov parametri.");
            return c.json({ ok: true });
          }

          await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendInvoice`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              title: `Fuzz Balans +$${amountUsd}`,
              description: `Balansingizni $${amountUsd} ga to'ldirish`,
              payload: `stars_pay|${chatId}|${amountUsd}`,
              provider_token: "",
              currency: "XTR",
              prices: [{ label: `${amountUsd} USD`, amount: starsAmount }],
            }),
          });
          return c.json({ ok: true });
        }

        const nickname = tgUsername ? `@${tgUsername}` : firstName;
        await sendTelegramMessage(
          BOT_TOKEN,
          chatId,
          `Salom, ${escapeTelegramHtml(nickname)}!\n\nFuzz App botiga xush kelibsiz.\nSizning ID: <code>${escapeTelegramHtml(chatId)}</code>\n\nBizni tanlaganingiz uchun rahmat.`,
          null,
          'HTML',
        );
        return c.json({ ok: true });
      }

      const commandMatch = text.trim().match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
      const commandName = commandMatch?.[1]?.toLowerCase();
      const argumentsText = commandMatch?.[2]?.trim() || '';
      const isPrivateChat = update.message.chat?.type === 'private';

      if (['wallet', 'mybalance', 'topup', 'help', 'cancel', 'subscriptions'].includes(commandName) && !isPrivateChat) {
        await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'privateChatOnly'));
        return c.json({ ok: true });
      }

      if (['wallet', 'mybalance', 'topup'].includes(commandName)) {
        try {
          const status = await getMandatoryTelegramSubscriptionStatus(c.env.DB, BOT_TOKEN, from.id || chatId);
          if (status.missing.length) {
            await sendTelegramMessage(
              BOT_TOKEN,
              chatId,
              telegramBotText(language, 'subscriptionRequired'),
              telegramSubscriptionButtons(status.missing, language),
            );
            return c.json({ ok: true });
          }
        } catch (error) {
          console.error('[telegram-subscriptions] Could not verify mandatory subscriptions:', error?.message || error);
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'subscriptionCheckFailed'));
          return c.json({ ok: true });
        }
      }

      if (commandName === 'subscriptions') {
        try {
          const subscriptions = await getTelegramSubscriptions(c.env.DB);
          if (!subscriptions.length) {
            await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'subscriptionsEmpty'));
            return c.json({ ok: true });
          }
          const details = subscriptions.map((subscription) => {
            const type = subscription.subscription_type === 'mandatory'
              ? 'subscriptionListMandatory'
              : 'subscriptionListOptional';
            return `• ${subscription.title} — ${telegramBotText(language, type)}`;
          }).join('\n');
          await sendTelegramMessage(
            BOT_TOKEN,
            chatId,
            `${telegramBotText(language, 'subscriptionsTitle')}\n${details}`,
            {
              inline_keyboard: subscriptions.map((subscription) => [{
                text: subscription.title,
                url: subscription.invite_url,
              }]),
            },
          );
        } catch (error) {
          console.error('[telegram-subscriptions] Could not list subscriptions:', error?.message || error);
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'subscriptionCheckFailed'));
        }
        return c.json({ ok: true });
      }

      if (commandName === 'wallet') {
        if (!linkedAccount) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'notLinked'));
          return c.json({ ok: true });
        }
        const payments = await c.env.DB.prepare(`
          SELECT amount_usd, stars_paid, created_at
          FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 5
        `).bind(linkedAccount.id).all();
        const recentPayments = (payments.results || []).map((payment) => {
          const date = new Date(payment.created_at);
          const formattedDate = Number.isNaN(date.getTime())
            ? String(payment.created_at || '')
            : date.toLocaleDateString(language);
          return telegramBotText(language, 'paymentLine', {
            amount: round2(payment.amount_usd || 0).toFixed(2),
            stars: Number(payment.stars_paid || 0) > 0 ? Number(payment.stars_paid) : '—',
            date: formattedDate,
          });
        });
        const history = recentPayments.length
          ? recentPayments.join('\n')
          : telegramBotText(language, 'walletNoPayments');
        await sendTelegramMessage(
          BOT_TOKEN,
          chatId,
          `${telegramBotText(language, 'walletTitle')}\n${telegramBotText(language, 'walletBalance')}: $${round2(linkedAccount.balance || 0).toFixed(2)}\n\n${telegramBotText(language, 'walletHistory')}:\n${history}`,
        );
        return c.json({ ok: true });
      }

      if (commandName === 'mybalance') {
        if (!linkedAccount) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'notLinked'));
          return c.json({ ok: true });
        }
        const currency = argumentsText.toUpperCase();
        if (!/^[A-Z]{3}$/.test(currency) || !['USD', 'UZS', 'EUR'].includes(currency)) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'myBalanceUsage'));
          return c.json({ ok: true });
        }
        let rate = null;
        try {
          rate = await getTelegramExchangeRate(c.env.DB, c.env, currency);
        } catch (error) {
          console.error('[telegram-bot] Exchange rate lookup failed:', error?.message || error);
        }
        if (!rate) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'unsupportedCurrency'));
          return c.json({ ok: true });
        }
        const convertedBalance = Number(linkedAccount.balance || 0) * rate;
        await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'balanceInCurrency', {
          balance: formatTelegramCurrency(convertedBalance, currency, language),
        }));
        return c.json({ ok: true });
      }

      if (commandName === 'topup') {
        const match = argumentsText.match(/^(\d{5,20})\s+(\d{1,6})$/);
        if (!match) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'topupUsage'));
          return c.json({ ok: true });
        }
        const recipientTelegramId = match[1];
        const starsAmount = Number(match[2]);
        if (!Number.isSafeInteger(starsAmount) || starsAmount < 1 || starsAmount > 100000) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'invalidStars'));
          return c.json({ ok: true });
        }
        const recipient = await c.env.DB.prepare(
          'SELECT id FROM users WHERE telegram_id = ?'
        ).bind(recipientTelegramId).first();
        if (!recipient) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'targetNotFound'));
          return c.json({ ok: true });
        }
        const configuredRate = await c.env.DB.prepare(`
          SELECT amount_usd FROM stars_rates
          WHERE stars_amount = ? ORDER BY created_at DESC LIMIT 1
        `).bind(starsAmount).first();
        const amountUsd = configuredRate
          ? round2(configuredRate.amount_usd)
          : round2(starsAmount / 10);
        if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'invoiceFailure'));
          return c.json({ ok: true });
        }

        const invoiceResponse = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/createInvoiceLink`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: `Fuzz Wallet $${amountUsd.toFixed(2)}`,
            description: `${starsAmount} Telegram Stars for Fuzz account ${recipientTelegramId}`,
            payload: `stars_pay|${recipientTelegramId}|${amountUsd.toFixed(2)}|${starsAmount}`,
            provider_token: '',
            currency: 'XTR',
            prices: [{ label: `${starsAmount} Telegram Stars`, amount: starsAmount }],
          }),
        });
        const invoiceData = await invoiceResponse.json();
        if (!invoiceResponse.ok || !invoiceData?.ok || typeof invoiceData.result !== 'string') {
          console.error('[telegram-bot] Invoice link creation failed:', invoiceData?.description || invoiceResponse.status);
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'invoiceFailure'));
          return c.json({ ok: true });
        }

        await sendTelegramMessage(
          BOT_TOKEN,
          chatId,
          telegramBotText(language, 'topupReady', {
            stars: starsAmount,
            amount: amountUsd.toFixed(2),
          }),
          { inline_keyboard: [[{
            text: `${starsAmount}⭐ · $${amountUsd.toFixed(2)}`,
            url: invoiceData.result,
          }]] },
        );
        return c.json({ ok: true });
      }

      if (commandName === 'help') {
        const adminIds = String(c.env.ADMIN_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
        if (!adminIds.length) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'supportUnavailable'));
          return c.json({ ok: true });
        }
        await ensureTelegramSupportSchema(c.env.DB);
        const now = Date.now();
        await c.env.DB.prepare(`
          INSERT INTO telegram_support_sessions (chat_id, user_id, active, created_at, updated_at)
          VALUES (?, ?, 1, ?, ?)
          ON CONFLICT(chat_id) DO UPDATE SET
            user_id = excluded.user_id, active = 1, updated_at = excluded.updated_at
        `).bind(String(chatId), String(from.id || chatId), now, now).run();
        await sendTelegramMessage(
          BOT_TOKEN,
          chatId,
          `${telegramBotText(language, 'helpPrompt')}\n\n${telegramBotText(language, 'helpCommands')}`,
          { inline_keyboard: [[{
            text: telegramBotText(language, 'cancel'),
            callback_data: 'support_cancel',
          }]] },
        );
        return c.json({ ok: true });
      }

      if (commandName === 'cancel') {
        await ensureTelegramSupportSchema(c.env.DB);
        await c.env.DB.prepare(`
          UPDATE telegram_support_sessions SET active = 0, updated_at = ?
          WHERE chat_id = ? AND active = 1
        `).bind(Date.now(), String(chatId)).run();
        await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'supportCancelled'));
        return c.json({ ok: true });
      }

      if (text.startsWith('/')) {
        await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'unknownCommand'));
        return c.json({ ok: true });
      }

      if (text && !text.startsWith('/')) {
        await ensureTelegramSupportSchema(c.env.DB);
        const supportSession = await c.env.DB.prepare(`
          SELECT active FROM telegram_support_sessions WHERE chat_id = ?
        `).bind(String(chatId)).first();
        if (!Number(supportSession?.active)) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'supportUseHelp'));
          return c.json({ ok: true });
        }
        const adminIds = String(c.env.ADMIN_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
        if (!adminIds.length) {
          await c.env.DB.prepare(`
            UPDATE telegram_support_sessions SET active = 0, updated_at = ? WHERE chat_id = ?
          `).bind(Date.now(), String(chatId)).run();
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'supportUnavailable'));
          return c.json({ ok: true });
        }
        try {
          await c.env.DB.prepare('INSERT INTO support_messages (id, chat_id, username, message) VALUES (?, ?, ?, ?)')
            .bind(crypto.randomUUID(), chatId.toString(), tgUsername || firstName, text).run();
        } catch (error) {
          console.error('[telegram-support] Could not store support message:', error?.message || error);
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'supportUnavailable'));
          return c.json({ ok: true });
        }

        let delivered = 0;
        for (const adminId of adminIds) {
          const result = await sendTelegramMessage(
            BOT_TOKEN,
            adminId,
            `New support message\n\nFrom: ${firstName} ${lastName} (@${tgUsername || 'n/a'})\nTelegram ID: ${chatId}\n\n${text}`,
          );
          if (result?.ok) delivered += 1;
          else console.error('[telegram-support] Admin notification failed:', adminId, result?.description || result?.error);
        }
        if (!delivered) {
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'supportUnavailable'));
          return c.json({ ok: true });
        }
        await c.env.DB.prepare(`
          UPDATE telegram_support_sessions SET updated_at = ? WHERE chat_id = ? AND active = 1
        `).bind(Date.now(), String(chatId)).run();
        await sendTelegramMessage(
          BOT_TOKEN,
          chatId,
          telegramBotText(language, 'supportReceived'),
          { inline_keyboard: [[{
            text: telegramBotText(language, 'cancel'),
            callback_data: 'support_cancel',
          }]] },
        );
        return c.json({ ok: true });
      }

      return c.json({ ok: true });
    }

    // 2. CALLBACK QUERY
    if (update.callback_query) {
      const callbackQuery = update.callback_query;
      const chatId = callbackQuery.message.chat.id;
      const data = callbackQuery.data;

      if (data === 'subscription_check') {
        if (callbackQuery.message.chat.type !== 'private'
          || String(callbackQuery.from.id) !== String(chatId)) {
          await answerCallbackQuery(BOT_TOKEN, callbackQuery.id);
          return c.json({ ok: true });
        }
        const account = await c.env.DB.prepare(
          'SELECT language FROM users WHERE telegram_id = ?'
        ).bind(String(chatId)).first();
        const language = resolveTelegramLanguage(account?.language, callbackQuery.from.language_code);
        try {
          const status = await getMandatoryTelegramSubscriptionStatus(c.env.DB, BOT_TOKEN, chatId);
          if (!status.missing.length) {
            await answerCallbackQuery(
              BOT_TOKEN,
              callbackQuery.id,
              telegramBotText(language, 'subscriptionVerified'),
            );
            await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'subscriptionVerified'));
          } else {
            await answerCallbackQuery(
              BOT_TOKEN,
              callbackQuery.id,
              telegramBotText(language, 'subscriptionMissing'),
            );
            await sendTelegramMessage(
              BOT_TOKEN,
              chatId,
              telegramBotText(language, 'subscriptionRequired'),
              telegramSubscriptionButtons(status.missing, language),
            );
          }
        } catch (error) {
          console.error('[telegram-subscriptions] Could not verify callback membership:', error?.message || error);
          await answerCallbackQuery(
            BOT_TOKEN,
            callbackQuery.id,
            telegramBotText(language, 'subscriptionCheckFailed'),
          );
          await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'subscriptionCheckFailed'));
        }
        return c.json({ ok: true });
      }

      if (data === 'support_cancel') {
        if (callbackQuery.message.chat.type !== 'private'
          || String(callbackQuery.from.id) !== String(chatId)) {
          await answerCallbackQuery(BOT_TOKEN, callbackQuery.id);
          return c.json({ ok: true });
        }
        await ensureTelegramSupportSchema(c.env.DB);
        await c.env.DB.prepare(`
          UPDATE telegram_support_sessions SET active = 0, updated_at = ?
          WHERE chat_id = ? AND active = 1
        `).bind(Date.now(), String(chatId)).run();
        const account = await c.env.DB.prepare(
          'SELECT language FROM users WHERE telegram_id = ?'
        ).bind(String(chatId)).first();
        const language = resolveTelegramLanguage(account?.language, callbackQuery.from.language_code);
        await answerCallbackQuery(BOT_TOKEN, callbackQuery.id, telegramBotText(language, 'cancel'));
        try {
          const result = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/editMessageReplyMarkup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              message_id: callbackQuery.message.message_id,
              reply_markup: { inline_keyboard: [] },
            }),
          });
          if (!result.ok) console.error('[telegram-support] Could not remove the Cancel button:', result.status);
        } catch (error) {
          console.error('[telegram-support] Could not remove the Cancel button:', error?.message || error);
        }
        await sendTelegramMessage(BOT_TOKEN, chatId, telegramBotText(language, 'supportCancelled'));
        return c.json({ ok: true });
      }

      if (data.startsWith('lang_')) {
        const lang = data.split('_')[1];
        const firstName = callbackQuery.from.first_name || 'User';
        const lastName = callbackQuery.from.last_name || '';

        await c.env.DB.prepare('UPDATE users SET language = ? WHERE telegram_id = ?').bind(lang, chatId.toString()).run();
        await answerCallbackQuery(BOT_TOKEN, callbackQuery.id);

        let welcomeMessage = '';
        const displayName = escapeTelegramHtml(`${firstName} ${lastName}`.trim());
        const formattedChatId = `<code>${escapeTelegramHtml(chatId)}</code>`;
        if (lang === 'uz') welcomeMessage = `Salom, ${displayName}!\n\nFuzz App botiga xush kelibsiz.\nSizning ID: ${formattedChatId}\n\nBizni tanlaganingiz uchun rahmat.`;
        else if (lang === 'en') welcomeMessage = `Hi ${displayName}!\n\nWelcome to Fuzz App bot.\nYour ID: ${formattedChatId}\n\nThank you for choosing us.`;
        else if (lang === 'ru') welcomeMessage = `Привет, ${displayName}!\n\nДобро пожаловать в бот Fuzz App.\nВаш ID: ${formattedChatId}\n\nСпасибо, что выбрали нас.`;

        await sendTelegramMessage(
          BOT_TOKEN,
          chatId,
          welcomeMessage,
          null,
          'HTML',
        );
        return c.json({ ok: true });
      }

      await answerCallbackQuery(BOT_TOKEN, callbackQuery.id);
      return c.json({ ok: true });
    }

    // 3. PRE-CHECKOUT
    if (update.pre_checkout_query) {
      try {
        await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/answerPreCheckoutQuery`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pre_checkout_query_id: update.pre_checkout_query.id, ok: true }),
        });
      } catch (e) { console.error("Pre-checkout xatosi:", e); }
      return c.json({ ok: true });
    }

    return c.json({ ok: true });
  } catch (err) {
    console.error("Webhook xatosi:", err);
    return c.json({ ok: true });
  }
});

// ==========================================
// TELEGRAM WEBHOOK SOZLASH
// ==========================================
app.post('/fuzz/api/telegram/set-webhook', async (c) => {
  try {
    const BOT_TOKEN = c.env.BOT_TOKEN;
    if (!BOT_TOKEN) return c.json({ error: 'BOT_TOKEN yo\'q' }, 500);

    const webhookUrl = 'https://my-backend.updbackend.workers.dev/fuzz/telegram/webhook';
    const secret = c.env.TELEGRAM_WEBHOOK_SECRET;
    if (!secret) return c.json({ error: "TELEGRAM_WEBHOOK_SECRET yo'q" }, 500);
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: webhookUrl, secret_token: secret }),
    });
    return c.json(await res.json());
  } catch (err) { return c.json({ error: err.message }, 500); }
});

app.post('/fuzz/api/telegram/delete-webhook', async (c) => {
  try {
    const BOT_TOKEN = c.env.BOT_TOKEN;
    if (!BOT_TOKEN) return c.json({ error: 'BOT_TOKEN yo\'q' }, 500);
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/deleteWebhook`);
    return c.json(await res.json());
  } catch (err) { return c.json({ error: err.message }, 500); }
});

// ==========================================
// ROUTE MOUNTING
// ==========================================
app.route('/fuzz/api', qrApp);
app.route('/fuzz/api', userApp);
app.route('/fuzz/api', friendsApp);
app.route('/fuzz/api', adminApp);
app.route('/fuzz/api', marketplaceApp);
app.route('/fuzz/api', progressApp);
app.route('/fuzz/api', assistantApp);
app.route('/fuzz/api', registerAuth);
app.route('/fuzz/api', resetAuth);
app.route('/fuzz/api/auth/secure/mobile-approvals', secureMobileApprovals);
app.route('/fuzz/api/v1', integrationApp);

// ==========================================
// PAYMENT REQUEST (KARTA ORQALI TO'LOV)
// ==========================================
userApp.post('/payment-request', async (c) => {
  try {
    const me = await getAuthUser(c); // JWT orqali userni olamiz
    const { amount_uzs } = await c.req.json();

    if (!amount_uzs || Number(amount_uzs) <= 0) {
      return c.json({ error: 'Noto\'g\'ri miqdor' }, 400);
    }

    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO payment_requests (id, user_id, amount_uzs, status) VALUES (?, ?, ?, ?)')
      .bind(id, me.id, Number(amount_uzs), 'pending').run();

    return c.json({ success: true, message: 'To\'lov so\'rovi yuborildi' }, 201);
  } catch (err) {
    return c.json({ error: 'Server xatosi: ' + err.message }, 500);
  }
});

export default {
  fetch: (request, env, ctx) => app.fetch(request, env, ctx),
  async scheduled(_event, env) {
    try {
      await deleteExpiredPromoCodes(env.DB);
    } catch (error) {
      console.error('[promo-expiry] Failed to delete expired promo codes:', error);
      throw error;
    }
  },
};

export { MultiplayerRooms } from './multiplayerRooms.js';
export { UserRealtimeHub };