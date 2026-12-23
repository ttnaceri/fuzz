import { Hono } from 'hono';
import {
  actorCanGrantRolePermissions,
  getAdminPermission,
  isAdminRole,
  parseRolePermissions,
  ROLE_PERMISSION_KEYS,
} from './middleware/auth.js';
import { deleteGame } from './utils/deleteGame.js';
import {
  ensureGameArchiveUrlColumn,
  ensureGameReleaseDateColumn,
  normalizeGameInstallUrl,
} from './utils/gameMetadata.js';
import { notifyWishlistDiscount } from './utils/wishlistDiscountNotifications.js';
import { ensureProgressSchema } from './utils/progress.js';
import { API_KEY_SCOPES, ensureApiKeyTable, hashApiKey, parseApiKeyScopes } from './utils/apiKeys.js';
import {
  deleteExpiredPromoCodes,
  ensurePromoCodeTables,
  NO_DATE_PROMO_EXPIRY,
  normalizePromoCode,
} from './utils/promoCodes.js';
import { randomPasswordHash } from './utils/password.js';
import { ensureAuthStateSchema } from './utils/authState.js';
import { ensureRecoveryCodesTable } from './utils/recoveryCodes.js';
import {
  ACTIVATION_CODE_TTL_MS,
  ensureFirstPasswordTable,
  generateActivationCode,
  hashActivationCode,
} from './utils/firstPasswordSetup.js';
import {
  ensureFuzzLoginSchema,
  generateUniqueFuzzId,
  isValidFuzzId,
  isValidFuzzLogin,
} from './utils/fuzzLogin.js';
import { ensureResetTable } from './resetAuth.js';
import { ensureNumericGameIds, generateUniqueGameId, resolveGameId } from './utils/gameIds.js';
import {
  ensureMultiplayerBackendTable,
  normalizeMultiplayerBackendUrl,
} from './utils/multiplayerBackends.js';
import { ensureApiResaleSchema } from './utils/apiResale.js';
import {
  ensureMarketplaceSchema,
  getActiveMarketplaceSkins,
  normalizeMarketplaceCaseContents,
} from './utils/marketplace.js';
import {
  ensureTelegramSubscriptionsSchema,
  normalizeTelegramSubscription,
} from './utils/telegramSubscriptions.js';
import { ensureIgnoredUsersSchema, parseIgnoredUserIdentifiers } from './utils/ignoredUsers.js';
import {
  banUser,
  ensureFuzzSecureSchema,
  restoreExpiredUserBan,
  restoreExpiredUserBans,
  unbanUser,
} from './utils/fuzzSecure.js';
import {
  ensureProStatusSchema,
  getProStatusPlans,
} from './utils/proStatus.js';
import { ensurePaymentReceiptSchema } from './utils/paymentReceipts.js';
import { publishRealtimeEvent } from './utils/realtimeEvents.js';
import {
  centsToUsd,
  ensureResellerSchema,
  refundResellerOrder,
  toUsdCents,
} from './utils/reseller.js';
import resellerAdminApp from './resellerAdminIndex.js';

const adminApp = new Hono();
adminApp.route('/admin/resellers', resellerAdminApp);
const round2 = (num) => Math.round(Number(num) * 100) / 100;
const normalizePermissions = (permissions) => (
  Array.isArray(permissions) ? [...new Set(permissions)] : []
);
const permissionsAreValid = (permissions) => permissions.every((permission) => ROLE_PERMISSION_KEYS.includes(permission));

function routeMatches(routePath, requestPath) {
  const pattern = routePath.split('/').map((segment) => {
    if (segment === '*') return '.*';
    if (segment.startsWith(':')) return '[^/]+';
    return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/');
  return new RegExp(`^${pattern}/?$`).test(requestPath);
}

function actorCanUseAdminRoute(actor, method, path) {
  const permissions = getAdminPermission(`/fuzz/api${path}`, method);
  return isAdminRole(actor?.role)
    || (permissions.length > 0 && permissions.some((permission) => actor?.permissions?.includes(permission)));
}

export function getAssistantAdminRoutes(actor) {
  return [...new Set(adminApp.routes
    .filter(({ method, path }) => (
      ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
      && path.startsWith('/admin/')
      && (isAdminRole(actor?.role) || actorCanUseAdminRoute(actor, method, path))
    ))
    .map(({ method, path }) => `${method} ${path}`))]
    .sort();
}

function validateAssistantAdminRequest({ actor, method, path }) {
  if (
    typeof path !== 'string'
    || path.length > 512
    || !path.startsWith('/admin/')
    || path.includes('\\')
    || path.includes('#')
    || /(?:^|\/)\.\.?($|\/)/.test(path)
    || /%2f|%5c/i.test(path)
    || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
  ) {
    return { response: new Response(JSON.stringify({ error: 'Admin API so‘rovi noto‘g‘ri.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    }) };
  }

  let url;
  try {
    url = new URL(path, 'https://fuzz.internal');
  } catch {
    return { response: new Response(JSON.stringify({ error: 'Admin API manzili noto‘g‘ri.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    }) };
  }

  const routeExists = adminApp.routes.some((route) => (
    route.method === method && routeMatches(route.path, url.pathname)
  ));
  if (!routeExists) {
    return { response: new Response(JSON.stringify({ error: 'Bu admin API mavjud emas.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    }) };
  }
  if (!actorCanUseAdminRoute(actor, method, url.pathname)) {
    return { response: new Response(JSON.stringify({ error: 'Bu admin API uchun ruxsat yo‘q.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    }) };
  }
  return { url };
}

export function validateAssistantAdminApiRequest(request) {
  return validateAssistantAdminRequest(request).response || null;
}

export async function dispatchAssistantAdminRequest(request) {
  const { actor, env, method, body } = request;
  const validation = validateAssistantAdminRequest(request);
  if (validation.response) return validation.response;
  const { url } = validation;
  if (/^\/admin\/(?:all-games|games|bundles|promocodes)(?:\/|$)/.test(url.pathname)) {
    try {
      await ensureNumericGameIds(env.DB);
    } catch (error) {
      console.error('[game-id-migration] Failed to migrate game IDs for Fuzz AI:', error);
      return new Response(JSON.stringify({ error: 'O‘yin IDlarini yangilashda xatolik' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  const internalApp = new Hono();
  internalApp.use('*', async (c, next) => {
    c.set('user', actor);
    await next();
  });
  internalApp.route('/', adminApp);

  return internalApp.request(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, env);
}

async function ensureColumn(db, table, column, definition) {
  const columns = await db.prepare(`PRAGMA table_info(${table})`).all();
  if ((columns.results || []).some((entry) => entry.name === column)) return;
  await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
}

async function ensurePaymentMethodSchema(db) {
  await ensureColumn(db, 'payment_methods', 'provider', 'TEXT NOT NULL DEFAULT ""');
  await ensureColumn(db, 'payment_methods', 'api_key', 'TEXT NOT NULL DEFAULT ""');
  await ensureColumn(db, 'payment_methods', 'api_secret', 'TEXT NOT NULL DEFAULT ""');
  await ensureColumn(db, 'payment_methods', 'callback_url', 'TEXT NOT NULL DEFAULT ""');
}

async function ensureSpecialOrdersSchema(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS special_orders (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      product TEXT NOT NULL,
      currency TEXT NOT NULL,
      repeat_count INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();
}

function creatorDecisionText(type, decision, language, note) {
  const messages = {
    uz: {
      merchant: decision === 'approve' ? 'Marketplace mahsulot so‘rovingiz tasdiqlandi.' : 'Marketplace mahsulot so‘rovingiz rad etildi.',
      developer: decision === 'approve' ? 'O‘yin yuborish so‘rovingiz tasdiqlandi va o‘yin Fuzz’da e’lon qilindi.' : 'O‘yin yuborish so‘rovingiz rad etildi.',
      note: ' Izoh: ',
    },
    ru: {
      merchant: decision === 'approve' ? 'Ваша заявка на товар для Marketplace одобрена.' : 'Ваша заявка на товар для Marketplace отклонена.',
      developer: decision === 'approve' ? 'Ваша заявка на игру одобрена, игра опубликована в Fuzz.' : 'Ваша заявка на игру отклонена.',
      note: ' Комментарий: ',
    },
    en: {
      merchant: decision === 'approve' ? 'Your Marketplace product submission was approved.' : 'Your Marketplace product submission was rejected.',
      developer: decision === 'approve' ? 'Your game submission was approved and published on Fuzz.' : 'Your game submission was rejected.',
      note: ' Note: ',
    },
  };
  const copy = messages[language] || messages.uz;
  return `${copy[type]}${note ? `${copy.note}${note}` : ''}`;
}

adminApp.get('/admin/support/account-reports', async (c) => {
  try {
    if (c.get('user')?.role !== 'super_admin') {
      return c.json({ error: 'Faqat SuperAdmin bu so‘rovlarni ko‘ra oladi' }, 403);
    }
    await ensureResetTable(c.env.DB);
    const reports = await c.env.DB.prepare(`
      SELECT id, identifier, telegram_contact, status, created_at
      FROM account_help_reports
      ORDER BY created_at DESC
      LIMIT 100
    `).all();
    return c.json({ reports: reports.results || [] });
  } catch (error) {
    console.error('[admin/support] Account recovery reports could not be loaded:', error?.message || error);
    return c.json({ error: 'Yordam so‘rovlarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.get('/admin/security-events', async (c) => {
  try {
    await ensureAuthStateSchema(c.env.DB);
    const rawLimit = Number(c.req.query('limit') || 50);
    const limit = Math.min(100, Math.max(1, Number.isInteger(rawLimit) ? rawLimit : 50));
    const events = await c.env.DB.prepare(`
      SELECT events.id, events.user_id, users.username, events.event_type, events.details, events.created_at
      FROM auth_security_events AS events
      LEFT JOIN users ON users.id = events.user_id
      ORDER BY events.created_at DESC
      LIMIT ?
    `).bind(limit).all();
    return c.json({ events: events.results || [] });
  } catch (error) {
    console.error('[admin-security-events] Could not load events:', error?.message || error);
    return c.json({ error: 'Xavfsizlik tarixini yuklab bo‘lmadi' }, 500);
  }
});

export async function getTargetUserManageError(db, actor, target) {
  if (actor.id === target.id) return 'O‘zingizga bu amalni qo‘llay olmaysiz';
  const targetRole = target.role === 'banned' ? target.ban_previous_role : target.role;
  if (['admin', 'super_admin'].includes(targetRole) && actor.role !== 'super_admin') {
    return 'Admin akkauntini faqat super admin boshqara oladi';
  }
  const targetRoleId = target.role === 'banned' ? target.ban_previous_role_id : target.role_id;
  if (targetRoleId && !isAdminRole(actor.role)) {
    const assignedRole = await db.prepare('SELECT permissions FROM roles WHERE id = ?')
      .bind(targetRoleId).first();
    const permissions = parseRolePermissions(assignedRole?.permissions);
    if (!permissions.every((permission) => actor.permissions.includes(permission))) {
      return 'Ruxsatlari siznikidan yuqori foydalanuvchini boshqara olmaysiz';
    }
  }
  return null;
}

// ==========================================
// STATS
// ==========================================
adminApp.get('/admin/stats', async (c) => {
  try {
    const usersCount = await c.env.DB.prepare('SELECT COUNT(*) as c FROM users').first();
    const gamesCount = await c.env.DB.prepare('SELECT COUNT(*) as c FROM games').first();
    const bundlesCount = await c.env.DB.prepare('SELECT COUNT(*) as c FROM bundles').first();
    const eventsCount = await c.env.DB.prepare('SELECT COUNT(*) as c FROM events').first();
    const activeUsersCount = await c.env.DB.prepare(
      "SELECT COUNT(*) AS c FROM users WHERE role != 'banned' AND last_seen_at >= ?"
    ).bind(Date.now() - 5 * 60 * 1000).first();
    
    // ✅ YANGILANDI: Endi to'lovlar emas, userlarning umumiy balansi olinadi
    const totalBalance = await c.env.DB.prepare("SELECT SUM(balance) as sum FROM users").first();
    const cutoff = Date.now() - 90_000;
    const global = await c.env.DB.prepare(
      "SELECT COUNT(DISTINCT user_id) AS c FROM game_sessions WHERE status = 'active' AND last_heartbeat_at >= ?"
    ).bind(cutoff).first();
    const byGame = await c.env.DB.prepare(
      `SELECT game_id, COUNT(DISTINCT user_id) AS c
       FROM game_sessions
       WHERE status = 'active' AND last_heartbeat_at >= ?
       GROUP BY game_id ORDER BY c DESC`
    ).bind(cutoff).all();
    const playingByGame = (byGame.results || []).map((row) => ({ gameId: String(row.game_id), count: row.c }));
    
    return c.json({
      users: usersCount?.c || 0,
      games: gamesCount?.c || 0,
      bundles: bundlesCount?.c || 0,
      events: eventsCount?.c || 0,
      activeUsers: activeUsersCount?.c || 0,
      playingNow: global?.c || 0,
      playingByGame,
      totalBalance: round2(totalBalance?.sum || 0), // Nomini totalBalance ga o'zgartirdik
    });
  } catch (err) { return c.json({ error: 'Xato: ' + err.message }, 500); }
});

// ==========================================
// PAYMENTS
// ==========================================
adminApp.get('/admin/payments', async (c) => {
  try {
    const payments = await c.env.DB.prepare('SELECT * FROM payments ORDER BY created_at DESC').all();
    return c.json({ payments: payments.results || [] });
  } catch (err) {
    console.error('[admin/payments] Could not load payments:', err?.message || err);
    return c.json({ error: 'To‘lovlarni yuklab bo‘lmadi' }, 500);
  }
});

// ==========================================
// USERS
// ==========================================
adminApp.get('/admin/ignoreds', async (c) => {
  try {
    await ensureIgnoredUsersSchema(c.env.DB);
    const result = await c.env.DB.prepare(`
      SELECT id, identifier_value, identifier_type, created_at
      FROM ignored_user_rules ORDER BY created_at DESC
    `).all();
    const blockedUsers = await c.env.DB.prepare(`
      SELECT DISTINCT users.id, users.username, users.fuzz_login, users.email, users.telegram_id,
        ignored_user_rules.identifier_value AS matched_identifier
      FROM users
      JOIN ignored_user_rules ON (
        (ignored_user_rules.identifier_type = 'telegram_username'
          AND users.telegram_username = ignored_user_rules.identifier_value)
        OR (ignored_user_rules.identifier_type = 'email'
          AND lower(users.email) = ignored_user_rules.identifier_value)
        OR (ignored_user_rules.identifier_type = 'telegram_id'
          AND users.telegram_id = ignored_user_rules.identifier_value)
      )
      ORDER BY users.username
    `).all();
    return c.json({ rules: result.results || [], blockedUsers: blockedUsers.results || [] });
  } catch (error) {
    console.error('[admin/ignoreds] Could not load ignore rules:', error?.message || error);
    return c.json({ error: 'Ignore qoidalarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/ignoreds', async (c) => {
  try {
    const body = await c.req.json();
    const parsed = parseIgnoredUserIdentifiers(body?.values ?? body?.value);
    if (parsed.error) return c.json({ error: parsed.error }, 400);
    await ensureIgnoredUsersSchema(c.env.DB);
    const statements = parsed.identifiers.map((identifier) => c.env.DB.prepare(`
      INSERT INTO ignored_user_rules (id, identifier_value, identifier_type, created_by)
      VALUES (?, ?, ?, ?)
    `).bind(crypto.randomUUID(), identifier.value, identifier.type, c.get('user').id));
    await c.env.DB.batch(statements);
    return c.json({ success: true, added: statements.length }, 201);
  } catch (error) {
    if (/UNIQUE constraint failed/i.test(String(error?.message || error))) {
      return c.json({ error: 'Kiritilgan qiymatlardan biri avval qo‘shilgan.' }, 409);
    }
    console.error('[admin/ignoreds] Could not add ignore rules:', error?.message || error);
    return c.json({ error: 'Ignore qoidalarini qo‘shib bo‘lmadi' }, 500);
  }
});

adminApp.delete('/admin/ignoreds/:id', async (c) => {
  try {
    await ensureIgnoredUsersSchema(c.env.DB);
    const result = await c.env.DB.prepare('DELETE FROM ignored_user_rules WHERE id = ?')
      .bind(c.req.param('id')).run();
    if (result?.meta?.changes !== 1) return c.json({ error: 'Ignore qoidasi topilmadi' }, 404);
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin/ignoreds] Could not remove ignore rule:', error?.message || error);
    return c.json({ error: 'Ignore qoidasini o‘chirib bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/users/:id/ban', async (c) => {
  try {
    await ensureFuzzSecureSchema(c.env.DB);
    const userId = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    const hasExpiry = body.expiresAt !== undefined && body.expiresAt !== null && body.expiresAt !== '';
    const expiresAt = hasExpiry ? Number(body.expiresAt) : null;
    if (!reason || reason.length > 500) return c.json({ error: 'Ban sababi 1–500 belgi bo‘lishi kerak' }, 400);
    if (hasExpiry && (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now())) {
      return c.json({ error: 'Ban muddati kelajakdagi vaqt bo‘lishi kerak' }, 400);
    }

    let target = await c.env.DB.prepare(`
      SELECT id, role, role_id, ban_reason, ban_expires_at, ban_previous_role, ban_previous_role_id
      FROM users WHERE id = ?
    `).bind(userId).first();
    if (!target) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
    target = await restoreExpiredUserBan(c.env.DB, target);
    const actor = c.get('user');
    const permissionError = await getTargetUserManageError(c.env.DB, actor, target);
    if (permissionError) return c.json({ error: permissionError }, 403);

    if (!(await banUser(c.env.DB, userId, { reason, expiresAt }))) {
      return c.json({ error: 'Foydalanuvchini bloklab bo‘lmadi' }, 409);
    }
    await publishRealtimeEvent(c.env, userId, 'account.updated');
    return c.json({ success: true, expiresAt, reason });
  } catch (error) {
    console.error('[admin/users] Ban qo‘yilmadi:', error?.message || error);
    return c.json({ error: 'Foydalanuvchini bloklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/users/:id/unban', async (c) => {
  try {
    await ensureFuzzSecureSchema(c.env.DB);
    const userId = c.req.param('id');
    let target = await c.env.DB.prepare(`
      SELECT id, role, role_id, ban_expires_at, ban_previous_role, ban_previous_role_id
      FROM users WHERE id = ?
    `).bind(userId).first();
    if (!target) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
    target = await restoreExpiredUserBan(c.env.DB, target);
    const permissionError = await getTargetUserManageError(c.env.DB, c.get('user'), target);
    if (permissionError) return c.json({ error: permissionError }, 403);
    if (target.role !== 'banned') return c.json({ error: 'Foydalanuvchi bloklanmagan' }, 409);
    if (!(await unbanUser(c.env.DB, userId))) return c.json({ error: 'Blokni olib tashlab bo‘lmadi' }, 409);
    await publishRealtimeEvent(c.env, userId, 'account.updated');
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin/users] Ban olib tashlanmadi:', error?.message || error);
    return c.json({ error: 'Blokni olib tashlab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/users/:id/fuzz-secure/reset', async (c) => {
  try {
    await ensureAuthStateSchema(c.env.DB);
    await ensureFuzzSecureSchema(c.env.DB);
    await ensureRecoveryCodesTable(c.env.DB);
    const userId = c.req.param('id');
    const target = await c.env.DB.prepare(`
      SELECT id, role, role_id, ban_previous_role, ban_previous_role_id, auth_version
      FROM users WHERE id = ?
    `)
      .bind(userId).first();
    if (!target) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
    const permissionError = await getTargetUserManageError(c.env.DB, c.get('user'), target);
    if (permissionError) return c.json({ error: permissionError }, 403);

    const now = Date.now();
    const nextAuthVersion = Number(target.auth_version || 0) + 1;
    const result = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE users SET secure_secret = NULL, secure_enabled_at = NULL,
          auth_version = ?, security_restricted_until = ?
        WHERE id = ?
      `).bind(nextAuthVersion, now + 24 * 60 * 60 * 1000, userId),
      c.env.DB.prepare(`
        UPDATE fuzz_secure_challenges SET used_at = ?
        WHERE user_id = ? AND used_at IS NULL
      `).bind(now, userId),
      c.env.DB.prepare('DELETE FROM fuzz_recovery_codes WHERE user_id = ?').bind(userId),
      c.env.DB.prepare(`
        INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
        SELECT ?, ?, 'fuzz_secure_reset', NULL, ?
        WHERE EXISTS (
          SELECT 1 FROM users WHERE id = ? AND secure_secret IS NULL AND auth_version = ?
        )
      `).bind(crypto.randomUUID(), userId, now, userId, nextAuthVersion),
    ]);
    if (result?.[0]?.meta?.changes !== 1 || result?.[3]?.meta?.changes !== 1) {
      throw new Error('Fuzz Secure reset did not complete');
    }
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin/users] Fuzz Secure reset qilinmadi:', error?.message || error);
    return c.json({ error: 'Fuzz Secure reset qilinmadi' }, 500);
  }
});

adminApp.post('/admin/users', async (c) => {
  try {
    const { username, email, telegramId, telegram_id, balance = 0 } = await c.req.json();
    const normalizedUsername = typeof username === 'string' ? username.trim() : '';
    const normalizedEmail = typeof email === 'string' ? email.trim() : '';
    const normalizedTelegramId = String(telegramId || telegram_id || '').trim() || null;
    const normalizedBalance = Number(balance);

    if (!normalizedUsername || !normalizedEmail) {
      return c.json({ error: 'Username va email majburiy' }, 400);
    }
    if (!Number.isFinite(normalizedBalance) || normalizedBalance < 0) {
      return c.json({ error: 'Balans noto‘g‘ri' }, 400);
    }

    await ensureFirstPasswordTable(c.env.DB);
    await ensureFuzzLoginSchema(c.env.DB);
    const existing = await c.env.DB.prepare(
      'SELECT id FROM users WHERE email = ?'
    ).bind(normalizedEmail).first();
    if (existing) return c.json({ error: 'Bu email band!' }, 409);

    const id = crypto.randomUUID();
    const fuzzId = await generateUniqueFuzzId(c.env.DB);
    const code = generateActivationCode();
    const now = Date.now();
    const expiresAt = now + ACTIVATION_CODE_TTL_MS;
    const codeHash = await hashActivationCode(code);
    const passwordHash = await randomPasswordHash();

    await c.env.DB.batch([
      c.env.DB.prepare(`
        INSERT INTO users (id, username, email, password, role, balance, telegram_id, fuzz_id)
        VALUES (?, ?, ?, ?, 'user', ?, ?, ?)
      `).bind(id, normalizedUsername, normalizedEmail, passwordHash, normalizedBalance, normalizedTelegramId, fuzzId),
      c.env.DB.prepare(`
        INSERT INTO first_password_codes (user_id, code_hash, attempts, expires_at, used_at, created_at)
        VALUES (?, ?, 0, ?, NULL, ?)
      `).bind(id, codeHash, expiresAt, now),
    ]);

    return c.json({ user: { id, fuzz_id: fuzzId, username: normalizedUsername, fuzz_login: null }, activationCode: code, expiresAt }, 201);
  } catch (err) {
    if (/UNIQUE constraint failed/i.test(String(err?.message || err))) {
      return c.json({ error: 'Bu username yoki email band!' }, 409);
    }
    console.error('[admin/users] Foydalanuvchi yaratilmadi:', err?.message || err);
    return c.json({ error: 'Foydalanuvchi yaratilmadi' }, 500);
  }
});

adminApp.post('/admin/users/:id/activation-code', async (c) => {
  try {
    await ensureFirstPasswordTable(c.env.DB);
    const userId = c.req.param('id');
    const user = await c.env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
    if (!user) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);

    const existing = await c.env.DB.prepare(
      'SELECT used_at FROM first_password_codes WHERE user_id = ?'
    ).bind(userId).first();
    if (!existing || existing.used_at) {
      return c.json({ error: 'Bu foydalanuvchi uchun faollashtirish kodi mavjud emas' }, 409);
    }

    const code = generateActivationCode();
    const now = Date.now();
    const expiresAt = now + ACTIVATION_CODE_TTL_MS;
    const codeHash = await hashActivationCode(code);
    const result = await c.env.DB.prepare(`
      UPDATE first_password_codes
      SET code_hash = ?, attempts = 0, expires_at = ?, created_at = ?
      WHERE user_id = ? AND used_at IS NULL
    `).bind(codeHash, expiresAt, now, userId).run();

    if (result?.meta?.changes !== 1) {
      return c.json({ error: 'Faollashtirish kodini yangilab bo‘lmadi' }, 409);
    }
    return c.json({ activationCode: code, expiresAt });
  } catch (err) {
    console.error('[admin/users] Faollashtirish kodi yangilanmadi:', err?.message || err);
    return c.json({ error: 'Faollashtirish kodi yangilanmadi' }, 500);
  }
});

adminApp.get('/admin/users', async (c) => {
  try {
    await ensureFirstPasswordTable(c.env.DB);
    await ensureFuzzSecureSchema(c.env.DB);
    await restoreExpiredUserBans(c.env.DB);
    const users = await c.env.DB.prepare(`
      SELECT users.id, users.fuzz_id, users.fuzz_login, users.username, users.email, users.role, users.role_id,
        roles.name AS custom_role_name, users.balance, users.telegram_id, users.language, users.created_at,
        users.last_seen_at, users.last_login_at,
        users.ban_reason, users.ban_expires_at, users.secure_enabled_at,
        CASE WHEN first_password_codes.user_id IS NOT NULL AND first_password_codes.used_at IS NULL
          THEN 1 ELSE 0 END AS needs_activation
      FROM users
      LEFT JOIN roles ON roles.id = users.role_id
      LEFT JOIN first_password_codes ON first_password_codes.user_id = users.id
    `).all();
    return c.json({ users: (users.results || []).map(u => ({ ...u, balance: round2(u.balance || 0) })) });
  } catch (err) { return c.json({ error: 'Xato: ' + err.message }, 500); }
});

adminApp.get('/admin/users/search', async (c) => {
  try {
    const query = c.req.query('q');
    if (!query) return c.json({ users: [] });
    const users = await c.env.DB.prepare(
      `SELECT users.id, users.fuzz_id, users.fuzz_login, users.username, users.email, users.role, users.role_id,
        roles.name AS custom_role_name, users.balance, users.telegram_id, users.language, users.created_at
       FROM users LEFT JOIN roles ON roles.id = users.role_id
       WHERE users.username LIKE ? OR users.fuzz_login LIKE ? OR users.fuzz_id LIKE ? OR users.email LIKE ? OR users.telegram_id LIKE ?`
    ).bind(`%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`).all();
    return c.json({ users: (users.results || []).map(u => ({ ...u, balance: round2(u.balance || 0) })) });
  } catch (err) { return c.json({ error: 'Xato: ' + err.message }, 500); }
});

adminApp.put('/admin/users/:id', async (c) => {
  try {
    await ensureFuzzSecureSchema(c.env.DB);
    const body = await c.req.json();
    const { username, email, balance, role = 'user', role_id = null, telegram_id } = body;
    const actor = c.get('user');
    if (role_id !== null && role_id !== '' && typeof role_id !== 'string') {
      return c.json({ error: 'Role ID noto‘g‘ri' }, 400);
    }
    let targetUser = await c.env.DB.prepare(`
      SELECT id, role, role_id, fuzz_id, fuzz_login, ban_previous_role, ban_previous_role_id, ban_expires_at
      FROM users WHERE id = ?
    `)
      .bind(c.req.param('id')).first();
    if (!targetUser) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
    targetUser = await restoreExpiredUserBan(c.env.DB, targetUser);
    const targetRole = targetUser.role === 'banned'
      ? (targetUser.ban_previous_role || 'user')
      : targetUser.role;
    const targetRoleId = targetUser.role === 'banned'
      ? targetUser.ban_previous_role_id
      : targetUser.role_id;
    let updatedFuzzLogin = targetUser.fuzz_login;
    if (Object.hasOwn(body, 'fuzz_login')) {
      if (actor.role !== 'super_admin') {
        return c.json({ error: 'Fuzz Loginni faqat SuperAdmin o‘zgartira oladi' }, 403);
      }
      updatedFuzzLogin = String(body.fuzz_login || '').trim();
      if (!isValidFuzzLogin(updatedFuzzLogin)) {
        return c.json({ error: 'Fuzz Login 3–24 belgi bo‘lib, faqat harf, raqam va _ ishlatishi mumkin' }, 400);
      }
      const duplicateFuzzLogin = await c.env.DB.prepare(
        'SELECT id FROM users WHERE lower(fuzz_login) = lower(?) AND id != ?',
      ).bind(updatedFuzzLogin, c.req.param('id')).first();
      if (duplicateFuzzLogin) return c.json({ error: 'Bu Fuzz Login band' }, 409);
    }
    let updatedFuzzId = targetUser.fuzz_id;
    if (Object.hasOwn(body, 'fuzz_id')) {
      if (actor.role !== 'super_admin') {
        return c.json({ error: 'Fuzz IDni faqat Super Admin o‘zgartira oladi' }, 403);
      }
      updatedFuzzId = String(body.fuzz_id || '').trim();
      if (!isValidFuzzId(updatedFuzzId)) {
        return c.json({ error: 'Fuzz ID aynan 9 ta raqamdan iborat bo‘lishi kerak' }, 400);
      }
      const duplicateFuzzId = await c.env.DB.prepare(
        'SELECT id FROM users WHERE fuzz_id = ? AND id != ?',
      ).bind(updatedFuzzId, c.req.param('id')).first();
      if (duplicateFuzzId) return c.json({ error: 'Bu Fuzz ID boshqa foydalanuvchiga biriktirilgan' }, 409);
    }
    if (!isAdminRole(actor.role)) {
      if (targetRole !== 'user') return c.json({ error: 'Bu foydalanuvchi role ini faqat admin tahrirlay oladi' }, 403);
      if (targetRoleId) {
        const assignedRole = await c.env.DB.prepare('SELECT permissions FROM roles WHERE id = ?')
          .bind(targetRoleId).first();
        const targetPermissions = parseRolePermissions(assignedRole?.permissions);
        if (!targetPermissions.every((permission) => actor.permissions.includes(permission))) {
          return c.json({ error: 'Ruxsatlari siznikidan yuqori foydalanuvchini tahrirlay olmaysiz' }, 403);
        }
      }
    }
    const allowedBaseRoles = ['user', 'admin', 'super_admin', 'banned'];
    if (!allowedBaseRoles.includes(role)) return c.json({ error: 'Role noto‘g‘ri' }, 400);
    if (role_id && role !== 'user') return c.json({ error: 'Maxsus role faqat oddiy userga berilishi mumkin' }, 400);
    if (['admin', 'super_admin'].includes(role) && actor.role !== 'super_admin') {
      return c.json({ error: 'Bu role faqat super admin tomonidan beriladi' }, 403);
    }

    if (role_id) {
      const assignedRole = await c.env.DB.prepare('SELECT permissions FROM roles WHERE id = ?').bind(role_id).first();
      if (!assignedRole) return c.json({ error: 'Role topilmadi' }, 404);
      const permissions = parseRolePermissions(assignedRole.permissions);
      if (!actorCanGrantRolePermissions(actor, permissions)) {
        return c.json({ error: 'Sizda bu role ruxsatlarini berish huquqi yo‘q' }, 403);
      }
    }
    if (role === 'banned') {
      const permissionError = await getTargetUserManageError(c.env.DB, actor, targetUser);
      if (permissionError) return c.json({ error: permissionError }, 403);
      if (!(await banUser(c.env.DB, c.req.param('id'), {
        reason: 'Admin tomonidan bloklandi',
        expiresAt: null,
      }))) return c.json({ error: 'Foydalanuvchini bloklab bo‘lmadi' }, 409);
    } else if (targetUser.role === 'banned') {
      await unbanUser(c.env.DB, c.req.param('id'));
    }
    if (email) {
      const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ? AND id != ?').bind(email, c.req.param('id')).first();
      if (existing) return c.json({ error: 'Bu email band!' }, 409);
    }
    await c.env.DB.prepare('UPDATE users SET username = ?, email = ?, balance = ?, role = ?, role_id = ?, telegram_id = ?, fuzz_login = ?, fuzz_id = ? WHERE id = ?')
      .bind(username, email || null, round2(balance || 0), role, role_id || null, telegram_id || null, updatedFuzzLogin, updatedFuzzId, c.req.param('id')).run();
    await publishRealtimeEvent(c.env, c.req.param('id'), 'account.updated');
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato: ' + err.message }, 500); }
});

adminApp.delete('/admin/users/:id', async (c) => {
  try {
    await ensureFirstPasswordTable(c.env.DB);
    await ensureFuzzSecureSchema(c.env.DB);
    const userId = c.req.param('id');
    const user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
    if (!user) return c.json({ error: 'Foydalanuvchi topilmadi' }, 404);
    const actor = c.get('user');
    const permissionError = await getTargetUserManageError(c.env.DB, actor, user);
    if (permissionError) return c.json({ error: permissionError }, 403);
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM user_library WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM user_wishlist WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM fuzz_secure_challenges WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM game_stats WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM payment_requests WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM payments WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM reset_codes WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM first_password_codes WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM reg_sessions WHERE telegram_id = ?').bind(user.telegram_id || ''),
      c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId),
    ]);
    return c.json({ success: true, message: `Foydalanuvchi ${user.username} o'chirildi.` });
  } catch (err) { return c.json({ error: 'Xato: ' + err.message }, 500); }
});

// ==========================================
// COMPANIES
// ==========================================
adminApp.get('/admin/companies', async (c) => {
  try {
    const companies = await c.env.DB.prepare('SELECT * FROM companies').all();
    return c.json({ companies: companies.results || [] });
  } catch (err) {
    console.error('[admin/companies] Could not load companies:', err?.message || err);
    return c.json({ error: 'Kompaniyalarni yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/companies', async (c) => {
  try {
    const { name, logo, website, description } = await c.req.json();
    if (!name) return c.json({ error: 'Kompaniya nomini kiriting!' }, 400);
    const id = crypto.randomUUID();
    const safeLogo = (logo && logo.length > 2000) ? logo.substring(0, 2000) : (logo || '');
    await c.env.DB.prepare('INSERT INTO companies (id, name, logo, website, description) VALUES (?, ?, ?, ?, ?)')
      .bind(id, name, safeLogo, website || '', description || '').run();
    return c.json({ message: "Kompaniya qo'shildi!", id }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.put('/admin/companies/:id', async (c) => {
  try {
    const { name, logo, website, description } = await c.req.json();
    const safeLogo = (logo && logo.length > 2000) ? logo.substring(0, 2000) : (logo || '');
    await c.env.DB.prepare('UPDATE companies SET name = ?, logo = ?, website = ?, description = ? WHERE id = ?')
      .bind(name, safeLogo, website || '', description || '', c.req.param('id')).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.delete('/admin/companies/:id', async (c) => {
  try {
    const companyId = c.req.param('id');
    const company = await c.env.DB.prepare('SELECT id FROM companies WHERE id = ?')
      .bind(companyId).first();
    if (!company) return c.json({ error: 'Kompaniya topilmadi' }, 404);

    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE games SET company_id = NULL WHERE company_id = ?').bind(companyId),
      c.env.DB.prepare('DELETE FROM companies WHERE id = ?').bind(companyId),
    ]);
    return c.json({ success: true, message: 'Kompaniya o‘chirildi' });
  } catch (err) {
    console.error('[admin/companies] Kompaniya o‘chirilmadi:', err?.message || err);
    return c.json({ error: 'Kompaniyani o‘chirib bo‘lmadi' }, 500);
  }
});

// ==========================================
// GAMES
// ==========================================
adminApp.get('/admin/all-games', async (c) => {
  try {
    await ensureNumericGameIds(c.env.DB);
    await ensureGameReleaseDateColumn(c.env.DB);
    await ensureGameArchiveUrlColumn(c.env.DB);
    await ensureMarketplaceSchema(c.env.DB);
    const games = await c.env.DB.prepare('SELECT * FROM games').all();
    return c.json({ games: games.results || [] });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

adminApp.get('/admin/multiplayer-backends', async (c) => {
  try {
    await ensureMultiplayerBackendTable(c.env.DB);
    const backends = await c.env.DB.prepare(`
      SELECT multiplayer_backends.*, games.title
      FROM multiplayer_backends
      JOIN games ON games.id = multiplayer_backends.game_id
      ORDER BY multiplayer_backends.created_at DESC
    `).all();
    const apiOrigin = new URL(c.req.url).origin;
    return c.json({
      backends: (backends.results || []).map((backend) => ({
        ...backend,
        http_url: `${apiOrigin}/fuzz/api/games/${backend.game_id}/multiplayer`,
        websocket_url: `${apiOrigin.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:')}/fuzz/api/games/${backend.game_id}/multiplayer/connect`,
      })),
    });
  } catch (error) {
    console.error('[admin-multiplayer] Failed to list backends:', error);
    return c.json({ error: 'Multiplayer backendlarni yuklab bo‘lmadi' }, 500);
  }
});

adminApp.get('/admin/multiplayer-backends/games', async (c) => {
  try {
    await ensureNumericGameIds(c.env.DB);
    const games = await c.env.DB.prepare('SELECT id, title FROM games ORDER BY title').all();
    return c.json({ games: games.results || [] });
  } catch (error) {
    console.error('[admin-multiplayer] Failed to list games:', error);
    return c.json({ error: 'O‘yinlar ro‘yxatini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/multiplayer-backends', async (c) => {
  try {
    await ensureMultiplayerBackendTable(c.env.DB);
    const { game_id, backend_url } = await c.req.json();
    if (typeof game_id !== 'string' || !game_id.trim()) {
      return c.json({ error: 'Game ID kiriting' }, 400);
    }
    const backendUrl = normalizeMultiplayerBackendUrl(backend_url);
    if (!backendUrl) return c.json({ error: 'HTTPS/WSS backend URL kiriting (HTTP/WS faqat localhost uchun)' }, 400);

    const gameId = await resolveGameId(c.env.DB, game_id.trim());
    const game = await c.env.DB.prepare('SELECT id, game_url FROM games WHERE id = ?').bind(gameId).first();
    if (!game) return c.json({ error: 'O‘yin topilmadi' }, 404);

    let gameOrigin;
    try {
      const gameUrl = new URL(game.game_url);
      if (!['http:', 'https:'].includes(gameUrl.protocol) || gameUrl.username || gameUrl.password) {
        return c.json({ error: 'O‘yin URL http:// yoki https:// bo‘lishi kerak' }, 400);
      }
      gameOrigin = gameUrl.origin;
    } catch {
      return c.json({ error: 'O‘yin URL noto‘g‘ri' }, 400);
    }

    const id = crypto.randomUUID();
    const allowedOrigins = [...new Set([gameOrigin, new URL(c.req.url).origin, 'fuzz://app'])];
    try {
      await c.env.DB.prepare(`
        INSERT INTO multiplayer_backends (id, game_id, backend_url, allowed_origins)
        VALUES (?, ?, ?, ?)
      `).bind(id, gameId, backendUrl, JSON.stringify(allowedOrigins)).run();
    } catch (error) {
      if (String(error?.message || error).toLowerCase().includes('unique')) {
        return c.json({ error: 'Bu o‘yin uchun multiplayer backend allaqachon yaratilgan' }, 409);
      }
      throw error;
    }

    const apiOrigin = new URL(c.req.url).origin;
    return c.json({
      id,
      game_id: gameId,
      backend_url: backendUrl,
      status: 'active',
      http_url: `${apiOrigin}/fuzz/api/games/${gameId}/multiplayer`,
      websocket_url: `${apiOrigin.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:')}/fuzz/api/games/${gameId}/multiplayer/connect`,
    }, 201);
  } catch (error) {
    console.error('[admin-multiplayer] Failed to create backend:', error);
    return c.json({ error: 'Multiplayer backend yaratishda xatolik' }, 500);
  }
});

adminApp.put('/admin/multiplayer-backends/:id', async (c) => {
  try {
    await ensureMultiplayerBackendTable(c.env.DB);
    const body = await c.req.json();
    const backendUrl = normalizeMultiplayerBackendUrl(body?.backend_url);
    if (!backendUrl) return c.json({ error: 'HTTPS/WSS backend URL kiriting (HTTP/WS faqat localhost uchun)' }, 400);
    const result = await c.env.DB.prepare(`
      UPDATE multiplayer_backends SET backend_url = ? WHERE id = ?
    `).bind(backendUrl, c.req.param('id')).run();
    if (result.meta?.changes !== 1) return c.json({ error: 'Multiplayer backend topilmadi' }, 404);
    return c.json({ success: true, backend_url: backendUrl });
  } catch (error) {
    console.error('[admin-multiplayer] Failed to update backend URL:', error);
    return c.json({ error: 'Multiplayer backend URLni yangilab bo‘lmadi' }, 500);
  }
});

adminApp.delete('/admin/multiplayer-backends/:id', async (c) => {
  try {
    await ensureMultiplayerBackendTable(c.env.DB);
    const result = await c.env.DB.prepare(
      'DELETE FROM multiplayer_backends WHERE id = ?',
    ).bind(c.req.param('id')).run();
    if (result.meta?.changes !== 1) {
      return c.json({ error: 'Multiplayer backend topilmadi' }, 404);
    }
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin-multiplayer] Failed to delete backend:', error);
    return c.json({ error: 'Multiplayer backendni o‘chirib bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/games', async (c) => {
  try {
    const id = await generateUniqueGameId(c.env.DB);
    await ensureGameReleaseDateColumn(c.env.DB);
    await ensureGameArchiveUrlColumn(c.env.DB);
    await ensureMarketplaceSchema(c.env.DB);
    const { title, price, genre, image, game_url, archive_url, company_id, release_date, supports_mods } = await c.req.json();
    if (!title || !price || !company_id) return c.json({ error: 'Majburiy maydonlarni to\'ldiring!' }, 400);
    let gameUrl;
    let archiveUrl;
    try {
      gameUrl = normalizeGameInstallUrl(game_url, 'O‘yin URL');
      archiveUrl = normalizeGameInstallUrl(archive_url, 'Arxiv URL');
    } catch (error) {
      return c.json({ error: error.message }, 400);
    }
    if (!gameUrl && !archiveUrl) {
      return c.json({ error: 'Web URL yoki arxiv URL dan kamida bittasini kiriting' }, 400);
    }
    const safeImage = (image && image.length > 2000) ? image.substring(0, 2000) : (image || '');
    await c.env.DB.prepare('INSERT INTO games (id, title, price, genre, image, game_url, archive_url, company_id, available, release_date, supports_mods) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, title, parseFloat(price), genre || '', safeImage, gameUrl, archiveUrl, company_id, 1, release_date || null, supports_mods ? 1 : 0).run();
    return c.json({ message: "O'yin saqlandi!", id }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.put('/admin/games/:id', async (c) => {
  try {
    await ensureGameReleaseDateColumn(c.env.DB);
    await ensureGameArchiveUrlColumn(c.env.DB);
    await ensureMarketplaceSchema(c.env.DB);
    const { title, price, genre, image, game_url, archive_url, discount, release_date, supports_mods } = await c.req.json();
    const gameId = await resolveGameId(c.env.DB, c.req.param('id'));
    const currentGame = await c.env.DB.prepare('SELECT id, title, discount, game_url, archive_url FROM games WHERE id = ?').bind(gameId).first();
    if (!currentGame) return c.json({ error: 'O\'yin topilmadi' }, 404);
    let gameUrl;
    let archiveUrl;
    try {
      gameUrl = normalizeGameInstallUrl(game_url, 'O‘yin URL');
      archiveUrl = normalizeGameInstallUrl(archive_url, 'Arxiv URL');
    } catch (error) {
      return c.json({ error: error.message }, 400);
    }
    if (!gameUrl && !archiveUrl) {
      return c.json({ error: 'Web URL yoki arxiv URL dan kamida bittasini kiriting' }, 400);
    }
    const safeImage = (image && image.length > 2000) ? image.substring(0, 2000) : (image || '');
    const newDiscount = parseInt(discount) || 0;
    await c.env.DB.prepare('UPDATE games SET title = ?, price = ?, genre = ?, image = ?, game_url = ?, archive_url = ?, discount = ?, release_date = ?, supports_mods = ? WHERE id = ?')
      .bind(title, parseFloat(price), genre, safeImage, gameUrl, archiveUrl, newDiscount, release_date || null, supports_mods ? 1 : 0, gameId).run();

    if (newDiscount > Number(currentGame.discount || 0) && newDiscount > 0) {
      try {
        await notifyWishlistDiscount(c.env, { id: gameId, title, discount: newDiscount });
      } catch (error) {
        console.error(`[wishlist-discount] Could not process notifications for game ${gameId}:`, error);
      }
    }

    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.delete('/admin/games/:id', async (c) => {
  try {
    const deleted = await deleteGame(c.env.DB, c.req.param('id'));
    if (!deleted) return c.json({ error: 'O\'yin topilmadi' }, 404);
    return c.json({ success: true });
  } catch (err) {
    console.error('[admin-delete-game] Failed to delete game:', err);
    return c.json({ error: 'O\'yinni o\'chirishda xatolik: ' + err.message }, 500);
  }
});

adminApp.get('/admin/creator-applications', async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const type = c.req.query('type');
    const applications = await c.env.DB.prepare(`
      SELECT applications.id, applications.user_id, users.username, users.email,
        users.language, applications.application_type, applications.title,
        applications.request_data, applications.asset_key, applications.created_at
      FROM creator_applications AS applications
      JOIN users ON users.id = applications.user_id
      WHERE (? = '' OR applications.application_type = ?)
      ORDER BY applications.created_at ASC
      LIMIT 200
    `).bind(type || '', type || '').all();
    const parsedApplications = (applications.results || []).map((application) => ({
      ...application,
      request_data: JSON.parse(application.request_data),
    }));
    const caseSkinIds = [...new Set(parsedApplications
      .filter((application) => application.request_data.itemType === 'case')
      .flatMap((application) => (application.request_data.caseContents || [])
        .map((content) => content.skinItemId)))];
    const caseSkins = caseSkinIds.length
      ? await c.env.DB.prepare(`
        SELECT id, title, price FROM marketplace_items WHERE id IN (${caseSkinIds.map(() => '?').join(', ')})
      `).bind(...caseSkinIds).all()
      : { results: [] };
    const caseSkinsById = new Map((caseSkins.results || []).map((skin) => [skin.id, skin]));
    return c.json({
      applications: parsedApplications.map((application) => ({
        ...application,
        case_skins: (application.request_data.caseContents || [])
          .map((content) => caseSkinsById.get(content.skinItemId))
          .filter(Boolean),
      })),
    });
  } catch (error) {
    console.error('[admin/creator-applications] Could not load submissions:', error?.message || error);
    return c.json({ error: 'Sotuvchi va developer so‘rovlarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/creator-applications/:id/decision', async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const { decision, note } = await c.req.json();
    if (!['approve', 'reject'].includes(decision)) {
      return c.json({ error: 'Qaror approve yoki reject bo‘lishi kerak' }, 400);
    }

    const application = await c.env.DB.prepare(`
      SELECT applications.*, users.language
      FROM creator_applications AS applications
      JOIN users ON users.id = applications.user_id
      WHERE applications.id = ?
    `).bind(c.req.param('id')).first();
    if (!application) return c.json({ error: 'So‘rov topilmadi yoki allaqachon ko‘rib chiqilgan' }, 404);

    const request = JSON.parse(application.request_data);
    const safeNote = typeof note === 'string' ? note.trim().slice(0, 500) : '';
    const noticeText = creatorDecisionText(
      application.application_type,
      decision,
      application.language,
      safeNote,
    );
    const noticeId = crypto.randomUUID();
    const statements = [
      c.env.DB.prepare('DELETE FROM creator_applications WHERE id = ?').bind(application.id),
    ];
    let publicationIndex = -1;

    if (decision === 'approve' && application.application_type === 'merchant') {
      if (!['skin', 'other', 'case'].includes(request.itemType)) {
        return c.json({ error: 'Mahsulot turi noto‘g‘ri' }, 409);
      }
      if (request.itemType === 'skin') {
        const duplicateSkin = await c.env.DB.prepare(`
          SELECT 1 AS found FROM marketplace_items
          WHERE game_id = ? AND skin_id = ?
          UNION ALL
          SELECT 1 AS found FROM creator_applications
          WHERE id != ? AND application_type = 'merchant'
            AND json_extract(request_data, '$.gameId') = ?
            AND json_extract(request_data, '$.skinId') = ?
          LIMIT 1
        `).bind(
          request.gameId,
          request.skinId,
          application.id,
          request.gameId,
          request.skinId,
        ).first();
        if (duplicateSkin) return c.json({ error: 'Bu o‘yinda skin ID allaqachon ishlatilgan' }, 409);
      }
      if (request.itemType !== 'case') {
        const asset = await c.env.DB.prepare(`
          SELECT owner_id, file_name,
            (file_data IS NOT NULL OR EXISTS (
              SELECT 1 FROM creator_asset_chunks WHERE asset_key = creator_assets.asset_key
            )) AS has_file
          FROM creator_assets WHERE asset_key = ?
        `).bind(application.asset_key).first();
        if (
          !asset
          || asset.owner_id !== application.user_id
          || !Number(asset.has_file)
          || request.itemType === 'skin'
            && !['.glb', '.fbx'].some((extension) => String(asset.file_name || '').toLowerCase().endsWith(extension))
        ) {
          return c.json({ error: 'Mahsulot fayli D1 bazasida topilmadi' }, 409);
        }
      }
      if (request.itemType === 'skin') {
        const skinJsonAsset = await c.env.DB.prepare(`
          SELECT owner_id, file_name,
            (file_data IS NOT NULL OR EXISTS (
              SELECT 1 FROM creator_asset_chunks WHERE asset_key = creator_assets.asset_key
            )) AS has_file
          FROM creator_assets WHERE asset_key = ?
        `).bind(request.skinJsonAssetKey).first();
        if (
          !skinJsonAsset
          || skinJsonAsset.owner_id !== application.user_id
          || !Number(skinJsonAsset.has_file)
          || !String(skinJsonAsset.file_name || '').toLowerCase().endsWith('.json')
        ) return c.json({ error: 'Skin JSON fayli topilmadi' }, 409);
      }
      let caseContents = [];
      let caseSkins = [];
      if (request.itemType === 'case') {
        caseContents = normalizeMarketplaceCaseContents(request.caseContents);
        if (!caseContents) return c.json({ error: 'Case mukofotlari noto‘g‘ri' }, 409);
        caseSkins = await getActiveMarketplaceSkins(c.env.DB, caseContents);
        if (caseSkins.length !== caseContents.length) {
          return c.json({ error: 'Case’dagi ayrim skinlar endi faol marketplace mahsuloti emas' }, 409);
        }
        const casePrice = Number(request.price);
        const highestPrizePrice = Math.max(...caseSkins.map((skin) => Number(skin.price) || 0));
        if (!Number.isFinite(casePrice) || casePrice < highestPrizePrice) {
          return c.json({ error: 'Case narxi ichidagi eng qimmat skin narxidan kam bo‘lmasligi kerak' }, 409);
        }
      }
      const itemId = crypto.randomUUID();
      publicationIndex = statements.length;
      statements.push(c.env.DB.prepare(`
        INSERT INTO marketplace_items (
          id, seller_id, title, description, item_type, game_id, skin_id,
          price, image_url, asset_key, skin_json_asset_key, weapon_type, status
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active' WHERE changes() = 1
      `).bind(
        itemId,
        application.user_id,
        request.title,
        request.description,
        request.itemType,
        request.gameId,
        request.skinId || null,
        request.price,
        request.imageUrl,
        application.asset_key || '',
        request.skinJsonAssetKey || null,
        request.weaponType || '',
      ));
      if (request.itemType === 'case') {
        const skinsById = new Map(caseSkins.map((skin) => [skin.id, skin]));
        for (const content of caseContents) {
          const skin = skinsById.get(content.skinItemId);
          statements.push(c.env.DB.prepare(`
            INSERT INTO marketplace_case_contents (
              case_item_id, skin_item_id, probability, skin_price
            )
            SELECT ?, ?, ?, ? WHERE changes() = 1
          `).bind(itemId, skin.id, content.probability, Number(skin.price)));
        }
      }
    }

    if (decision === 'approve' && application.application_type === 'developer') {
      await ensureGameReleaseDateColumn(c.env.DB);
      await ensureGameArchiveUrlColumn(c.env.DB);
      const gameId = await generateUniqueGameId(c.env.DB);
      publicationIndex = statements.length;
      statements.push(c.env.DB.prepare(`
        INSERT INTO games (
          id, title, price, genre, image, game_url, archive_url,
          company_id, developer_id, available, release_date, supports_mods
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?
        WHERE changes() = 1
      `).bind(
        gameId,
        request.title,
        request.price,
        request.genre,
        request.imageUrl,
        request.gameUrl,
        request.archiveUrl,
        request.companyId,
        application.user_id,
        request.releaseDate,
        request.supportsMods ? 1 : 0,
      ));
    }

    const noticeIndex = statements.length;
    statements.push(c.env.DB.prepare(`
      INSERT INTO creator_notices (id, user_id, notice_type, message)
      SELECT ?, ?, ?, ? WHERE changes() = 1
    `).bind(noticeId, application.user_id, `creator_${decision}`, noticeText));
    if (decision === 'reject') {
      if (request.skinJsonAssetKey) {
        statements.push(c.env.DB.prepare('DELETE FROM creator_asset_chunks WHERE asset_key = ?')
          .bind(request.skinJsonAssetKey));
        statements.push(c.env.DB.prepare('DELETE FROM creator_assets WHERE asset_key = ?')
          .bind(request.skinJsonAssetKey));
      }
      if (application.asset_key) {
        statements.push(c.env.DB.prepare('DELETE FROM creator_asset_chunks WHERE asset_key = ?')
          .bind(application.asset_key));
      }
      statements.push(c.env.DB.prepare('DELETE FROM creator_assets WHERE asset_key = ?')
        .bind(application.asset_key || ''));
    }

    const results = await c.env.DB.batch(statements);
    const requestRemoved = Number(results?.[0]?.meta?.changes || 0) === 1;
    const publicationCreated = decision === 'reject'
      || publicationIndex >= 0 && Number(results?.[publicationIndex]?.meta?.changes || 0) === 1;
    const noticeCreated = Number(results?.[noticeIndex]?.meta?.changes || 0) === 1;
    if (!requestRemoved || !publicationCreated || !noticeCreated) {
      return c.json({ error: 'So‘rov parallel ravishda ko‘rib chiqilgan bo‘lishi mumkin; ro‘yxatni yangilang' }, 409);
    }

    await publishRealtimeEvent(c.env, application.user_id, 'creator.notice.created');
    return c.json({ success: true, noticeId });
  } catch (error) {
    console.error('[admin/creator-applications] Could not process submission:', error?.message || error);
    return c.json({ error: 'So‘rovni ko‘rib chiqib bo‘lmadi' }, 500);
  }
});

adminApp.get('/admin/addons', async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const addons = await c.env.DB.prepare(`
      SELECT addons.id, addons.game_id, games.title AS game_title,
        addons.title, addons.description, addons.image_url, addons.asset_key,
        addons.mod_type, addons.weapon_type,
        addons.created_at
      FROM addons JOIN games ON games.id = addons.game_id
      ORDER BY addons.created_at DESC
      LIMIT 200
    `).all();
    return c.json({ addons: addons.results || [] });
  } catch (error) {
    console.error('[admin/addons] Could not load add-ons:', error?.message || error);
    return c.json({ error: 'Add-ons ro‘yxatini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/addons', async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const { gameId, title, description, imageUrl, assetKey, modType, weaponType } = await c.req.json();
    const user = c.get('user');
    if (!gameId || !title || !assetKey) return c.json({ error: 'O‘yin, nom va mod faylini kiriting' }, 400);
    const game = await c.env.DB.prepare(
      'SELECT id FROM games WHERE id = ? AND supports_mods = 1'
    ).bind(String(gameId)).first();
    if (!game) return c.json({ error: 'Bu o‘yin modlarni qo‘llab-quvvatlamaydi' }, 400);
    const storedAsset = await c.env.DB.prepare(`
      SELECT owner_id, is_linked, file_data IS NOT NULL AS has_file
      FROM creator_assets WHERE asset_key = ?
    `).bind(String(assetKey)).first();
    if (!storedAsset || storedAsset.owner_id !== user.id || Number(storedAsset.is_linked)
      || !Number(storedAsset.has_file)) {
      return c.json({ error: 'Mod fayli topilmadi yoki allaqachon ishlatilgan' }, 400);
    }

    const addonId = crypto.randomUUID();
    await c.env.DB.batch([
      c.env.DB.prepare(`
        INSERT INTO addons (
          id, game_id, title, description, image_url, asset_key,
          mod_type, weapon_type
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(addonId, String(gameId), String(title).trim().slice(0, 160),
        String(description || '').trim().slice(0, 3000), String(imageUrl || '').slice(0, 2048),
        String(assetKey), ['hud', 'vehicle', 'weapon', 'other'].includes(modType) ? modType : 'other',
        modType === 'weapon' ? String(weaponType || '').trim().slice(0, 160) : ''),
      c.env.DB.prepare('UPDATE creator_assets SET is_linked = 1 WHERE asset_key = ? AND owner_id = ?')
        .bind(String(assetKey), user.id),
    ]);
    return c.json({ success: true, id: addonId }, 201);
  } catch (error) {
    console.error('[admin/addons] Could not create add-on:', error?.message || error);
    return c.json({ error: 'Add-on qo‘shilmadi' }, 500);
  }
});

adminApp.delete('/admin/addons/:id', async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const addon = await c.env.DB.prepare(
      'SELECT asset_key FROM addons WHERE id = ?'
    ).bind(c.req.param('id')).first();
    if (!addon) return c.json({ error: 'Add-on topilmadi' }, 404);
    await c.env.DB.prepare('DELETE FROM addons WHERE id = ?').bind(c.req.param('id')).run();
    await c.env.DB.prepare('DELETE FROM creator_assets WHERE asset_key = ?').bind(addon.asset_key).run();
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin/addons] Could not remove add-on:', error?.message || error);
    return c.json({ error: 'Add-on o‘chirilmadi' }, 500);
  }
});

// ==========================================
// BUNDLES
// ==========================================
adminApp.get('/admin/bundles', async (c) => {
  try {
    const bundles = await c.env.DB.prepare('SELECT * FROM bundles').all();
    return c.json({ bundles: bundles.results || [] });
  } catch (err) {
    console.error('[admin/bundles] Could not load bundles:', err?.message || err);
    return c.json({ error: 'Bundle’larni yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/bundles', async (c) => {
  try {
    const { name, description, image, price, discount } = await c.req.json();
    if (!name || !price) return c.json({ error: 'Nom va Narxni kiriting!' }, 400);
    const id = crypto.randomUUID();
    const safeImage = (image && image.length > 2000) ? image.substring(0, 2000) : (image || '');
    await c.env.DB.prepare('INSERT INTO bundles (id, name, description, image, price, discount) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, name, description || '', safeImage, parseFloat(price), parseInt(discount) || 0).run();
    return c.json({ message: "Bundle yaratildi!", id }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.put('/admin/bundles/:id', async (c) => {
  try {
    const { name, description, image, price, discount } = await c.req.json();
    const safeImage = (image && image.length > 2000) ? image.substring(0, 2000) : (image || '');
    await c.env.DB.prepare('UPDATE bundles SET name = ?, description = ?, image = ?, price = ?, discount = ? WHERE id = ?')
      .bind(name, description || '', safeImage, parseFloat(price), parseInt(discount) || 0, c.req.param('id')).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.delete('/admin/bundles/:id', async (c) => {
  try {
    await c.env.DB.prepare('DELETE FROM bundles WHERE id = ?').bind(c.req.param('id')).run();
    await c.env.DB.prepare('DELETE FROM bundle_games WHERE bundle_id = ?').bind(c.req.param('id')).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

adminApp.post('/admin/bundles/:id/games', async (c) => {
  try {
    const { gameId: requestedGameId } = await c.req.json();
    if (!requestedGameId) return c.json({ error: 'O\'yin ID sini kiriting!' }, 400);
    const gameId = await resolveGameId(c.env.DB, requestedGameId);
    const game = await c.env.DB.prepare('SELECT id FROM games WHERE id = ?').bind(gameId).first();
    if (!game) return c.json({ error: 'O\'yin topilmadi' }, 404);
    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO bundle_games (id, bundle_id, game_id) VALUES (?, ?, ?)')
      .bind(id, c.req.param('id'), game.id).run();
    return c.json({ message: "O'yin bundlega qo'shildi!" }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.delete('/admin/bundles/:id/games/:gameId', async (c) => {
  try {
    const gameId = await resolveGameId(c.env.DB, c.req.param('gameId'));
    const result = await c.env.DB.prepare(
      'DELETE FROM bundle_games WHERE bundle_id = ? AND game_id = ?',
    ).bind(c.req.param('id'), gameId).run();
    if (Number(result?.meta?.changes || 0) !== 1) {
      return c.json({ error: 'Bundle ichidagi o‘yin topilmadi' }, 404);
    }
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin/bundles] Could not remove game from bundle:', error?.message || error);
    return c.json({ error: 'O‘yinni bundle’dan olib tashlab bo‘lmadi' }, 500);
  }
});

// ==========================================
// EVENTS
// ==========================================
adminApp.get('/admin/events', async (c) => {
  try {
    await c.env.DB.prepare('DELETE FROM events WHERE end_date < CURRENT_TIMESTAMP').run();
    const events = await c.env.DB.prepare('SELECT * FROM events').all();
    return c.json({ events: events.results || [] });
  } catch (err) {
    console.error('[admin/events] Could not load events:', err?.message || err);
    return c.json({ error: 'Tadbirlarni yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/events', async (c) => {
  try {
    const { title, title_en, title_ru, title_uz, image, link_url, start_date, end_date } = await c.req.json();
    if (!start_date || !end_date) return c.json({ error: 'Boshlanish va tugash vaqtini kiriting!' }, 400);
    
    const id = crypto.randomUUID();
    const safeImage = (image && image.length > 2000) ? image.substring(0, 2000) : (image || '');
    
    await c.env.DB.prepare(`
      INSERT INTO events (id, title, title_en, title_ru, title_uz, image, link_url, start_date, end_date) 
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(id, title || title_uz || title_en, title_en || '', title_ru || '', title_uz || '', safeImage, link_url || '', start_date, end_date).run();
    
    return c.json({ message: "Event qo'shildi!", id }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi: ' + err.message }, 500); }
});

adminApp.put('/admin/events/:id', async (c) => {
  try {
    const { title_en, title_ru, title_uz, image, link_url, start_date, end_date } = await c.req.json();
    const id = c.req.param('id');
    const safeImage = (image && image.length > 2000) ? image.substring(0, 2000) : (image || '');
    
    await c.env.DB.prepare(`
      UPDATE events 
      SET title_en = ?, title_ru = ?, title_uz = ?, title = ?, image = ?, link_url = ?, start_date = ?, end_date = ? 
      WHERE id = ?
    `).bind(title_en || '', title_ru || '', title_uz || '', title_uz || title_en || 'Event', safeImage, link_url || '', start_date, end_date, id).run();
    
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Server xatosi: ' + err.message }, 500); }
});

adminApp.delete('/admin/events/:id', async (c) => {
  try {
    await c.env.DB.prepare('DELETE FROM events WHERE id = ?').bind(c.req.param('id')).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato: ' + err.message }, 500); }
});

adminApp.get('/admin/seasons', async (c) => {
  try {
    await ensureProgressSchema(c.env.DB);
    const result = await c.env.DB.prepare(
      'SELECT * FROM playtime_seasons ORDER BY starts_at DESC LIMIT 100',
    ).all();
    return c.json({ seasons: result.results || [] });
  } catch (error) {
    console.error('[admin-seasons] Could not load seasons:', error?.message || error);
    return c.json({ error: 'Mavsumlar ro‘yxatini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/seasons', async (c) => {
  try {
    await ensureProgressSchema(c.env.DB);
    const body = await c.req.json();
    const titleUz = typeof body?.titleUz === 'string' ? body.titleUz.trim().slice(0, 120) : '';
    const titleRu = typeof body?.titleRu === 'string' ? body.titleRu.trim().slice(0, 120) : '';
    const titleEn = typeof body?.titleEn === 'string' ? body.titleEn.trim().slice(0, 120) : '';
    const startsAt = Number(body?.startsAt);
    const endsAt = Number(body?.endsAt);
    const goalHours = Number(body?.goalHours);
    if (!titleUz || !Number.isSafeInteger(startsAt) || !Number.isSafeInteger(endsAt)
      || endsAt <= startsAt || endsAt - startsAt > 366 * 24 * 60 * 60 * 1000
      || !Number.isFinite(goalHours) || goalHours <= 0 || goalHours > 1000) {
      return c.json({ error: 'Mavsum nomi, sanalari yoki o‘yin vaqti noto‘g‘ri' }, 400);
    }
    const id = crypto.randomUUID();
    await c.env.DB.prepare(`
      INSERT INTO playtime_seasons (id, title_uz, title_ru, title_en, starts_at, ends_at, goal_seconds)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(id, titleUz, titleRu, titleEn, startsAt, endsAt, Math.ceil(goalHours * 3600)).run();
    return c.json({ id }, 201);
  } catch (error) {
    console.error('[admin-seasons] Could not create season:', error?.message || error);
    return c.json({ error: 'Mavsumiy tadbir yaratilmadi' }, 500);
  }
});

adminApp.delete('/admin/seasons/:id', async (c) => {
  try {
    await ensureProgressSchema(c.env.DB);
    const result = await c.env.DB.prepare('DELETE FROM playtime_seasons WHERE id = ?')
      .bind(c.req.param('id')).run();
    if (!Number(result?.meta?.changes || 0)) return c.json({ error: 'Mavsum topilmadi' }, 404);
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin-seasons] Could not delete season:', error?.message || error);
    return c.json({ error: 'Mavsumiy tadbir o‘chirilmadi' }, 500);
  }
});

// ==========================================
// PROMO CODES
// ==========================================
adminApp.get('/admin/promocodes', async (c) => {
  try {
    await deleteExpiredPromoCodes(c.env.DB);
    const promocodes = await c.env.DB.prepare(`
      SELECT p.id, p.code, p.discount_percent, p.credit_amount, p.discount_scope,
        p.game_id, g.title AS game_title,
        CASE WHEN p.has_date_expiry = 1 THEN p.expires_at ELSE NULL END AS expires_at,
        p.has_date_expiry, p.max_redemptions, p.created_at,
        COUNT(r.id) AS redemption_count
      FROM promo_codes_v2 p
      LEFT JOIN promo_code_redemptions_v2 r ON r.promo_code_id = p.id
      LEFT JOIN games g ON g.id = p.game_id
      GROUP BY p.id
      ORDER BY p.created_at DESC
    `).all();
    return c.json({ promocodes: promocodes.results || [] });
  } catch (err) {
    console.error('[admin-promocodes] Failed to list promo codes:', err);
    return c.json({ error: 'Promokodlarni yuklashda xatolik' }, 500);
  }
});

adminApp.post('/admin/promocodes', async (c) => {
  try {
    await ensurePromoCodeTables(c.env.DB);
    const {
      code: rawCode,
      discount_percent,
      credit_amount,
      discount_scope,
      game_id,
      expires_at,
      max_redemptions,
    } = await c.req.json();
    const code = normalizePromoCode(rawCode);
    const discount = discount_percent === '' || discount_percent == null ? null : Number(discount_percent);
    const credit = Number(credit_amount || 0);
    const creditCents = Math.round(credit * 100);
    const normalizedCredit = creditCents / 100;
    const scope = discount != null && discount_scope === 'specific_game' ? 'specific_game' : 'all_games';
    const gameId = scope === 'specific_game' && discount != null
      ? await resolveGameId(c.env.DB, game_id)
      : null;
    const hasDateExpiry = expires_at != null && expires_at !== '';
    const expiresAt = hasDateExpiry ? new Date(expires_at) : null;
    const maxRedemptions = max_redemptions == null || max_redemptions === ''
      ? null
      : Number(max_redemptions);

    if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code)) {
      return c.json({ error: 'Kod 3–32 ta harf, raqam, tire yoki pastki chiziqdan iborat bo‘lsin' }, 400);
    }
    if (
      !Number.isFinite(credit)
      || credit < 0
      || !Number.isSafeInteger(creditCents)
      || Math.abs(credit * 100 - creditCents) > 1e-8
    ) {
      return c.json({ error: 'Fuzz balansi musbat yoki nol va ko‘pi bilan 2 kasr xonali bo‘lishi kerak' }, 400);
    }
    if (discount != null && (!Number.isInteger(discount) || discount < 1 || discount > 100)) {
      return c.json({ error: 'Chegirma 1% dan 100% gacha bo‘lishi kerak' }, 400);
    }
    if (normalizedCredit === 0 && discount == null) {
      return c.json({ error: 'Balans mukofoti yoki chegirmadan kamida bittasini belgilang' }, 400);
    }
    if (discount != null && !['all_games', 'specific_game'].includes(discount_scope)) {
      return c.json({ error: 'Chegirma turini tanlang' }, 400);
    }
    if (maxRedemptions != null && (!Number.isSafeInteger(maxRedemptions) || maxRedemptions < 1)) {
      return c.json({ error: 'Foydalanish limiti kamida 1 ta butun son bo‘lishi kerak' }, 400);
    }
    if (!hasDateExpiry && maxRedemptions == null) {
      return c.json({ error: 'Tugash sanasi yoki foydalanish limitidan kamida bittasini belgilang' }, 400);
    }
    if (
      hasDateExpiry
      && (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now())
    ) {
      return c.json({ error: 'Tugash sanasi kelajakda bo‘lishi kerak' }, 400);
    }
    if (gameId) {
      const game = await c.env.DB.prepare('SELECT id FROM games WHERE id = ?').bind(gameId).first();
      if (!game) return c.json({ error: 'Tanlangan o‘yin topilmadi' }, 404);
    }

    const existing = await c.env.DB.prepare('SELECT id FROM promo_codes_v2 WHERE code = ?').bind(code).first();
    if (existing) return c.json({ error: 'Bu promokod allaqachon mavjud' }, 409);

    const id = crypto.randomUUID();
    await c.env.DB.prepare(`
      INSERT INTO promo_codes_v2 (
        id, code, discount_percent, credit_amount, discount_scope, game_id,
        expires_at, has_date_expiry, max_redemptions
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      code,
      discount,
      normalizedCredit,
      scope,
      gameId,
      hasDateExpiry ? expiresAt.toISOString() : NO_DATE_PROMO_EXPIRY,
      hasDateExpiry ? 1 : 0,
      maxRedemptions
    ).run();
    return c.json({ success: true, id }, 201);
  } catch (err) {
    console.error('[admin-promocodes] Failed to create promo code:', err);
    if (String(err?.message || '').includes('UNIQUE constraint failed')) {
      return c.json({ error: 'Bu promokod allaqachon mavjud' }, 409);
    }
    return c.json({ error: 'Promokod yaratishda xatolik' }, 500);
  }
});

adminApp.delete('/admin/promocodes/:id', async (c) => {
  try {
    await ensurePromoCodeTables(c.env.DB);
    await c.env.DB.prepare('DELETE FROM promo_codes_v2 WHERE id = ?').bind(c.req.param('id')).run();
    return c.json({ success: true });
  } catch (err) {
    console.error('[admin-promocodes] Failed to delete promo code:', err);
    return c.json({ error: 'Promokodni o‘chirishda xatolik' }, 500);
  }
});

// ==========================================
// API KEYS
// ==========================================
adminApp.get('/admin/api-keys', async (c) => {
  try {
    await ensureApiKeyTable(c.env.DB);
    const keys = await c.env.DB.prepare(`
      SELECT id, key_value, key_prefix, description, permissions, expires_at, created_at
      FROM api_keys WHERE owner_user_id IS NULL
      ORDER BY created_at DESC
    `).all();
    return c.json({
      keys: (keys.results || []).map((key) => ({
        id: key.id,
        key_prefix: key.key_prefix || (key.key_value.startsWith('fz_live_') ? key.key_value.slice(0, 14) : 'legacy'),
        description: key.description || '',
        permissions: parseApiKeyScopes(key.permissions),
        expires_at: key.expires_at,
        created_at: key.created_at,
      })),
    });
  } catch (err) {
    console.error('[admin-api-keys] Failed to list keys:', err);
    return c.json({ error: 'API kalitlarni yuklashda xatolik' }, 500);
  }
});

adminApp.post('/admin/api-keys', async (c) => {
  try {
    await ensureApiKeyTable(c.env.DB);
    const { description, permissions, expires_at } = await c.req.json();
    const scopes = Array.isArray(permissions)
      ? [...new Set(permissions.filter((scope) => API_KEY_SCOPES.includes(scope)))]
      : [];
    const expiresAt = new Date(expires_at);
    if (!description?.trim()) return c.json({ error: 'Tavsifni kiriting' }, 400);
    if (!scopes.length) return c.json({ error: 'Kamida bitta ruxsatni tanlang' }, 400);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      return c.json({ error: 'API kalitning tugash sanasi kelajakda bo‘lishi kerak' }, 400);
    }

    const id = crypto.randomUUID();
    const keyValue = 'fz_live_' + crypto.randomUUID().replace(/-/g, '');
    const keyHash = await hashApiKey(keyValue);
    await c.env.DB.prepare(`
      INSERT INTO api_keys (id, key_value, key_prefix, description, permissions, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(id, keyHash, keyValue.slice(0, 14), description.trim(), JSON.stringify(scopes), expiresAt.toISOString()).run();
    return c.json({ message: "API Key yaratildi!", key: keyValue }, 201);
  } catch (err) {
    console.error('[admin-api-keys] Failed to create key:', err);
    return c.json({ error: 'API kalit yaratishda xatolik' }, 500);
  }
});

adminApp.delete('/admin/api-keys/:id', async (c) => {
  try {
    await ensureApiKeyTable(c.env.DB);
    const result = await c.env.DB.prepare('DELETE FROM api_keys WHERE id = ? AND owner_user_id IS NULL')
      .bind(c.req.param('id')).run();
    if (result?.meta?.changes !== 1) return c.json({ error: 'API kalit topilmadi' }, 404);
    return c.json({ success: true });
  } catch (err) {
    console.error('[admin-api-keys] Failed to revoke key:', err);
    return c.json({ error: 'API kalitni bekor qilishda xatolik' }, 500);
  }
});

adminApp.get('/admin/api-plans', async (c) => {
  try {
    await ensureApiResaleSchema(c.env.DB);
    const plans = await c.env.DB.prepare(`
      SELECT id, name, duration_days, price_usd, active, updated_at
      FROM api_resale_plans ORDER BY duration_days
    `).all();
    return c.json({ plans: plans.results || [] });
  } catch (error) {
    console.error('[admin-api-plans] Could not load API plans:', error?.message || error);
    return c.json({ error: 'API rejalarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.put('/admin/api-plans/:id', async (c) => {
  try {
    await ensureApiResaleSchema(c.env.DB);
    const planId = c.req.param('id');
    const { price_usd: rawPrice, active } = await c.req.json();
    const rawPriceNumber = Number(rawPrice);
    if (!Number.isFinite(rawPriceNumber) || rawPriceNumber < 0 || rawPriceNumber > 10000
      || Math.abs(rawPriceNumber * 100 - Math.round(rawPriceNumber * 100)) > 1e-8
      || (active !== undefined && typeof active !== 'boolean')) {
      return c.json({ error: 'Narx 0–10,000 oralig‘ida va ko‘pi bilan 2 kasrli bo‘lishi kerak' }, 400);
    }
    const price = Math.round(rawPriceNumber * 100) / 100;
    const result = await c.env.DB.prepare(`
      UPDATE api_resale_plans
      SET price_usd = ?, active = COALESCE(?, active), updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(price, active === undefined ? null : Number(active), planId).run();
    if (result?.meta?.changes !== 1) return c.json({ error: 'API rejasi topilmadi' }, 404);
    const plan = await c.env.DB.prepare(`
      SELECT id, name, duration_days, price_usd, active, updated_at
      FROM api_resale_plans WHERE id = ?
    `).bind(planId).first();
    return c.json({ plan });
  } catch (error) {
    console.error('[admin-api-plans] Could not update API plan:', error?.message || error);
    return c.json({ error: 'API rejasini yangilab bo‘lmadi' }, 500);
  }
});

// ==========================================
// WEBHOOKS
// ==========================================
adminApp.get('/admin/webhooks', async (c) => {
  try {
    const webhooks = await c.env.DB.prepare('SELECT * FROM webhooks').all();
    return c.json({ webhooks: webhooks.results || [] });
  } catch (err) {
    console.error('[admin/webhooks] Could not load webhooks:', err?.message || err);
    return c.json({ error: 'Webhook’larni yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/webhooks', async (c) => {
  try {
    const { name, url, event_type, secret } = await c.req.json();
    if (!name || !url) return c.json({ error: 'Nom va URL ni kiriting!' }, 400);
    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO webhooks (id, name, url, event_type, secret) VALUES (?, ?, ?, ?, ?)')
      .bind(id, name, url, event_type || 'all', secret || '').run();
    return c.json({ message: "Webhook yaratildi!", id }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.delete('/admin/webhooks/:id', async (c) => {
  try {
    await c.env.DB.prepare('DELETE FROM webhooks WHERE id = ?').bind(c.req.param('id')).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

// ==========================================
// BACKEND SERVICES
// ==========================================
adminApp.get('/admin/backend', async (c) => {
  try {
    const services = await c.env.DB.prepare('SELECT * FROM backend_services').all();
    return c.json({ services: services.results || [] });
  } catch (err) {
    console.error('[admin/backend] Could not load services:', err?.message || err);
    return c.json({ error: 'Backend xizmatlarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/backend', async (c) => {
  try {
    const { name, url, status } = await c.req.json();
    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO backend_services (id, name, url, status) VALUES (?, ?, ?, ?)')
      .bind(id, name, url, status || 'active').run();
    return c.json({ message: "Xizmat qo'shildi!", id }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

// ==========================================
// ROLES
// ==========================================
adminApp.get('/admin/roles', async (c) => {
  try {
    const roles = await c.env.DB.prepare('SELECT * FROM roles').all();
    return c.json({
      roles: (roles.results || []).map((role) => ({
        ...role,
        permissions: parseRolePermissions(role.permissions),
      })),
    });
  } catch (err) { return c.json({ error: 'Rollarni yuklashda xato: ' + err.message }, 500); }
});

adminApp.post('/admin/roles', async (c) => {
  try {
    const { name, description, permissions: submittedPermissions } = await c.req.json();
    const normalizedName = typeof name === 'string' ? name.trim() : '';
    if (!Array.isArray(submittedPermissions)) return c.json({ error: 'Ruxsatlar ro‘yxati noto‘g‘ri' }, 400);
    const permissions = normalizePermissions(submittedPermissions);
    if (!normalizedName || normalizedName.length > 40) return c.json({ error: 'Rol nomi 1–40 belgi bo‘lishi kerak' }, 400);
    if (!permissionsAreValid(permissions)) return c.json({ error: 'Noma’lum ruxsat mavjud' }, 400);
    if (!actorCanGrantRolePermissions(c.get('user'), permissions)) {
      return c.json({ error: 'Sizda bu ruxsatlarni role ga berish huquqi yo‘q' }, 403);
    }
    const existing = await c.env.DB.prepare('SELECT id FROM roles WHERE lower(name) = lower(?)').bind(normalizedName).first();
    if (existing) return c.json({ error: 'Bu role nomi band' }, 409);
    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO roles (id, name, description, permissions) VALUES (?, ?, ?, ?)')
      .bind(id, normalizedName, description || '', JSON.stringify(permissions)).run();
    return c.json({ message: "Rol yaratildi!", id }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.put('/admin/roles/:id', async (c) => {
  try {
    const { name, description, permissions: submittedPermissions } = await c.req.json();
    const normalizedName = typeof name === 'string' ? name.trim() : '';
    if (!Array.isArray(submittedPermissions)) return c.json({ error: 'Ruxsatlar ro‘yxati noto‘g‘ri' }, 400);
    const permissions = normalizePermissions(submittedPermissions);
    if (!normalizedName || normalizedName.length > 40) return c.json({ error: 'Rol nomi 1–40 belgi bo‘lishi kerak' }, 400);
    if (!permissionsAreValid(permissions)) return c.json({ error: 'Noma’lum ruxsat mavjud' }, 400);
    if (!actorCanGrantRolePermissions(c.get('user'), permissions)) {
      return c.json({ error: 'Sizda bu ruxsatlarni role ga berish huquqi yo‘q' }, 403);
    }
    const roleId = c.req.param('id');
    const existing = await c.env.DB.prepare('SELECT id FROM roles WHERE lower(name) = lower(?) AND id != ?')
      .bind(normalizedName, roleId).first();
    if (existing) return c.json({ error: 'Bu role nomi band' }, 409);
    const result = await c.env.DB.prepare('UPDATE roles SET name = ?, description = ?, permissions = ? WHERE id = ?')
      .bind(normalizedName, description || '', JSON.stringify(permissions), roleId).run();
    if (!result.meta?.changes) return c.json({ error: 'Role topilmadi' }, 404);
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.delete('/admin/roles/:id', async (c) => {
  try {
    const roleId = c.req.param('id');
    const role = await c.env.DB.prepare('SELECT permissions FROM roles WHERE id = ?').bind(roleId).first();
    if (!role) return c.json({ error: 'Role topilmadi' }, 404);
    if (!actorCanGrantRolePermissions(c.get('user'), parseRolePermissions(role.permissions))) {
      return c.json({ error: 'Sizda bu rolni o‘chirish huquqi yo‘q' }, 403);
    }
    const assigned = await c.env.DB.prepare('SELECT COUNT(*) AS count FROM users WHERE role_id = ?').bind(roleId).first();
    if (Number(assigned?.count) > 0) return c.json({ error: 'Bu role foydalanuvchilarga biriktirilgan' }, 409);
    await c.env.DB.prepare('DELETE FROM roles WHERE id = ?').bind(roleId).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

// ==========================================
// RATES
// ==========================================
adminApp.get('/admin/rates', async (c) => {
  try {
    const rates = await c.env.DB.prepare('SELECT * FROM rates').all();
    return c.json({ rates: rates.results || [] });
  } catch (err) {
    console.error('[admin/rates] Could not load rates:', err?.message || err);
    return c.json({ error: 'Valyuta kurslarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/rates', async (c) => {
  try {
    const { currency, rate, source } = await c.req.json();
    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO rates (id, currency, rate, source) VALUES (?, ?, ?, ?)')
      .bind(id, currency, parseFloat(rate), source || 'manual').run();
    return c.json({ message: "Kurs saqlandi!", id }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.get('/admin/rates/fetch-api', async (c) => {
  try {
    const apiKey = c.env.EXCHANGE_RATE_API_KEY;
    if (!apiKey) return c.json({ error: "EXCHANGE_RATE_API_KEY sozlanmagan" }, 500);
    const res = await fetch(`https://v6.exchangerate-api.com/v6/${apiKey}/latest/USD`);
    const data = await res.json();
    const uzs = data?.conversion_rates?.UZS;
    if (!uzs) return c.json({ error: 'Kurs olinmadi' }, 502);
    return c.json({ rate: uzs, currency: 'USD', source: 'api' });
  } catch (err) {
    return c.json({ error: 'Server xatosi: ' + err.message }, 500);
  }
});

// ==========================================
// STARS RATES
// ==========================================
adminApp.get('/admin/stars-rates', async (c) => {
  try {
    const rates = await c.env.DB.prepare('SELECT * FROM stars_rates').all();
    return c.json({ rates: rates.results || [] });
  } catch (err) {
    console.error('[admin/stars-rates] Could not load rates:', err?.message || err);
    return c.json({ error: 'Stars kurslarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/stars-rates', async (c) => {
  try {
    const { amount_usd, stars_amount } = await c.req.json();
    if (!amount_usd || !stars_amount) return c.json({ error: 'Barcha maydonlarni to\'ldiring!' }, 400);
    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO stars_rates (id, amount_usd, stars_amount) VALUES (?, ?, ?)')
      .bind(id, parseFloat(amount_usd), parseInt(stars_amount)).run();
    return c.json({ message: "Kurs qo'shildi!", id }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.delete('/admin/stars-rates/:id', async (c) => {
  try {
    await c.env.DB.prepare('DELETE FROM stars_rates WHERE id = ?').bind(c.req.param('id')).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

// ==========================================
// PAYMENT METHODS
// ==========================================
adminApp.get('/admin/payment-methods', async (c) => {
  try {
    await ensurePaymentMethodSchema(c.env.DB);
    const methods = await c.env.DB.prepare('SELECT * FROM payment_methods').all();
    return c.json({ methods: methods.results || [] });
  } catch (err) {
    console.error('[admin/payment-methods] Could not load methods:', err?.message || err);
    return c.json({ error: 'To‘lov usullarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/payment-methods', async (c) => {
  try {
    await ensurePaymentMethodSchema(c.env.DB);
    const { name, logo_url, api_url, enabled, discount, provider, api_key, api_secret, callback_url } = await c.req.json();
    if (!name) return c.json({ error: 'Nomni kiriting!' }, 400);
    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO payment_methods (id, name, logo_url, api_url, enabled, discount, provider, api_key, api_secret, callback_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, name, logo_url || '', api_url || '', enabled ? 1 : 0, parseInt(discount) || 0, provider || '', api_key || '', api_secret || '', callback_url || '').run();
    return c.json({ message: "To'lov usuli qo'shildi!", id }, 201);
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.put('/admin/payment-methods/:id', async (c) => {
  try {
    await ensurePaymentMethodSchema(c.env.DB);
    const { name, logo_url, api_url, enabled, discount, provider, api_key, api_secret, callback_url } = await c.req.json();
    await c.env.DB.prepare('UPDATE payment_methods SET name = ?, logo_url = ?, api_url = ?, enabled = ?, discount = ?, provider = ?, api_key = ?, api_secret = ?, callback_url = ? WHERE id = ?')
      .bind(name, logo_url || '', api_url || '', enabled ? 1 : 0, parseInt(discount) || 0, provider || '', api_key || '', api_secret || '', callback_url || '', c.req.param('id')).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Server xatosi' }, 500); }
});

adminApp.delete('/admin/payment-methods/:id', async (c) => {
  try {
    await c.env.DB.prepare('DELETE FROM payment_methods WHERE id = ?').bind(c.req.param('id')).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

adminApp.get('/admin/pro-status', async (c) => {
  try {
    await ensureProStatusSchema(c.env.DB);
    return c.json({ plans: await getProStatusPlans(c.env.DB, true) });
  } catch (error) {
    console.error('[admin/pro-status] Could not load plans:', error?.message || error);
    return c.json({ error: 'STATUS rejalarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/pro-status', async (c) => {
  try {
    await ensureProStatusSchema(c.env.DB);
    const body = await c.req.json();
    const id = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const priceUsd = Number(body.priceUsd);
    const durationDays = body.durationDays == null || body.durationDays === ''
      ? null
      : Math.max(1, Math.min(3650, Number(body.durationDays)));
    const refundWindowHours = Number(body.refundWindowHours);
    const refundAfterWindowUsd = Number(body.refundAfterWindowUsd);
    if (!/^[a-z0-9_-]{3,80}$/.test(id) || !name || !Number.isFinite(priceUsd)
      || priceUsd < 0 || priceUsd > 100000
      || !Number.isFinite(refundWindowHours) || refundWindowHours < 0
      || !Number.isFinite(refundAfterWindowUsd) || refundAfterWindowUsd < 0) {
      return c.json({ error: 'STATUS ma’lumotlari noto‘g‘ri' }, 400);
    }
    const existing = await c.env.DB.prepare(
      'SELECT id FROM pro_status_plans WHERE id = ?'
    ).bind(id).first();
    if (existing) return c.json({ error: 'Bu STATUS ID allaqachon mavjud' }, 409);
    await c.env.DB.prepare(`
      INSERT INTO pro_status_plans (
        id, name, price_usd, duration_days, refund_window_ms,
        refund_after_window_usd, active
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      name,
      priceUsd,
      durationDays,
      Math.round(refundWindowHours * 60 * 60 * 1000),
      refundAfterWindowUsd,
      body.active === false ? 0 : 1,
    ).run();
    return c.json({ success: true, id }, 201);
  } catch (error) {
    console.error('[admin/pro-status] Could not create plan:', error?.message || error);
    return c.json({ error: 'STATUS yaratib bo‘lmadi' }, 500);
  }
});

adminApp.put('/admin/pro-status/:id', async (c) => {
  try {
    await ensureProStatusSchema(c.env.DB);
    const id = c.req.param('id');
    const body = await c.req.json();
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const priceUsd = Number(body.priceUsd);
    const durationDays = body.durationDays == null || body.durationDays === ''
      ? null
      : Math.max(1, Math.min(3650, Number(body.durationDays)));
    const refundWindowHours = Number(body.refundWindowHours);
    const refundAfterWindowUsd = Number(body.refundAfterWindowUsd);
    if (!name || !Number.isFinite(priceUsd) || priceUsd < 0 || priceUsd > 100000
      || !Number.isFinite(refundWindowHours) || refundWindowHours < 0
      || !Number.isFinite(refundAfterWindowUsd) || refundAfterWindowUsd < 0) {
      return c.json({ error: 'STATUS ma’lumotlari noto‘g‘ri' }, 400);
    }
    const result = await c.env.DB.prepare(`
      UPDATE pro_status_plans SET
        name = ?, price_usd = ?, duration_days = ?, refund_window_ms = ?,
        refund_after_window_usd = ?, active = ?
      WHERE id = ?
    `).bind(
      name,
      priceUsd,
      durationDays,
      Math.round(refundWindowHours * 60 * 60 * 1000),
      refundAfterWindowUsd,
      body.active === false ? 0 : 1,
      id,
    ).run();
    if (!result.meta?.changes) return c.json({ error: 'STATUS topilmadi' }, 404);
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin/pro-status] Could not update plan:', error?.message || error);
    return c.json({ error: 'STATUS yangilanmadi' }, 500);
  }
});

adminApp.delete('/admin/pro-status/:id', async (c) => {
  try {
    await ensureProStatusSchema(c.env.DB);
    const id = c.req.param('id');
    const active = await c.env.DB.prepare(`
      SELECT 1 AS found FROM pro_status_subscriptions
      WHERE plan_id = ? AND cancelled_at IS NULL
      LIMIT 1
    `).bind(id).first();
    if (active) return c.json({ error: 'Faol STATUSga ega userlar bor; avval statusni o‘chirish mumkin emas' }, 409);
    const result = await c.env.DB.prepare(
      'DELETE FROM pro_status_plans WHERE id = ?'
    ).bind(id).run();
    if (!result.meta?.changes) return c.json({ error: 'STATUS topilmadi' }, 404);
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin/pro-status] Could not delete plan:', error?.message || error);
    return c.json({ error: 'STATUS o‘chirilmadi' }, 500);
  }
});

adminApp.get('/admin/special-orders', async (c) => {
  const user = c.get('user');
  if (user?.role !== 'super_admin') return c.json({ error: 'Super admin ruxsati kerak' }, 403);
  try {
    await ensureSpecialOrdersSchema(c.env.DB);
    const orders = await c.env.DB.prepare('SELECT * FROM special_orders ORDER BY created_at DESC').all();
    return c.json({ orders: orders.results || [] });
  } catch (error) {
    return c.json({ error: 'Special orderlarni yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/special-orders', async (c) => {
  const user = c.get('user');
  if (user?.role !== 'super_admin') return c.json({ error: 'Super admin ruxsati kerak' }, 403);
  try {
    await ensureSpecialOrdersSchema(c.env.DB);
    const body = await c.req.json();
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 160) : '';
    const product = typeof body.product === 'string' ? body.product.trim().slice(0, 160) : '';
    const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase().slice(0, 12) : '';
    const repeatCount = Math.max(1, Math.min(100, Number(body.repeatCount) || 1));
    if (!title || !product || !currency) return c.json({ error: 'Nom, mahsulot va valyutani kiriting' }, 400);
    const id = crypto.randomUUID();
    await c.env.DB.prepare(`
      INSERT INTO special_orders (id, title, product, currency, repeat_count)
      VALUES (?, ?, ?, ?, ?)
    `).bind(id, title, product, currency, repeatCount).run();
    return c.json({ id }, 201);
  } catch (error) {
    return c.json({ error: 'Special order yaratib bo‘lmadi' }, 500);
  }
});

adminApp.delete('/admin/special-orders/:id', async (c) => {
  const user = c.get('user');
  if (user?.role !== 'super_admin') return c.json({ error: 'Super admin ruxsati kerak' }, 403);
  try {
    await ensureSpecialOrdersSchema(c.env.DB);
    await c.env.DB.prepare('DELETE FROM special_orders WHERE id = ?').bind(c.req.param('id')).run();
    return c.json({ success: true });
  } catch (error) {
    return c.json({ error: 'Special orderni o‘chirib bo‘lmadi' }, 500);
  }
});

// ==========================================
// SERVER STATUS
// ==========================================
adminApp.get('/admin/server', async (c) => {
  try {
    return c.json({
      status: 'online', uptime: '99.9%', cpu: Math.floor(Math.random() * 30) + 20,
      ram: Math.floor(Math.random() * 40) + 40, storage: Math.floor(Math.random() * 20) + 60,
      api_requests: Math.floor(Math.random() * 1000) + 500, errors: Math.floor(Math.random() * 5),
    });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

// ==========================================
// TELEGRAM SUPPORT
// ==========================================
adminApp.get('/admin/telegram/subscriptions', async (c) => {
  try {
    if (c.get('user')?.role !== 'super_admin') {
      return c.json({ error: 'Faqat super admin obunalarni boshqara oladi' }, 403);
    }
    await ensureTelegramSubscriptionsSchema(c.env.DB);
    const subscriptions = await c.env.DB.prepare(`
      SELECT id, chat_id, title, invite_url, subscription_type, created_at
      FROM telegram_subscriptions
      ORDER BY CASE subscription_type WHEN 'mandatory' THEN 0 ELSE 1 END, created_at DESC
    `).all();
    return c.json({ subscriptions: subscriptions.results || [] });
  } catch (error) {
    console.error('[admin/telegram/subscriptions] Could not load subscriptions:', error?.message || error);
    return c.json({ error: 'Obunalar ro‘yxatini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/telegram/subscriptions', async (c) => {
  try {
    if (c.get('user')?.role !== 'super_admin') {
      return c.json({ error: 'Faqat super admin obunalarni boshqara oladi' }, 403);
    }
    const { value, error } = normalizeTelegramSubscription(await c.req.json());
    if (error) return c.json({ error }, 400);
    await ensureTelegramSubscriptionsSchema(c.env.DB);
    const id = crypto.randomUUID();
    await c.env.DB.prepare(`
      INSERT INTO telegram_subscriptions
        (id, chat_id, title, invite_url, subscription_type, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      value.chatId,
      value.title,
      value.inviteUrl,
      value.subscriptionType,
      c.get('user').id,
    ).run();
    return c.json({ success: true, id }, 201);
  } catch (error) {
    if (/UNIQUE constraint failed/i.test(String(error?.message || error))) {
      return c.json({ error: 'Bu Telegram kanal yoki guruh allaqachon qo‘shilgan' }, 409);
    }
    console.error('[admin/telegram/subscriptions] Could not add subscription:', error?.message || error);
    return c.json({ error: 'Obunani qo‘shib bo‘lmadi' }, 500);
  }
});

adminApp.delete('/admin/telegram/subscriptions/:id', async (c) => {
  try {
    if (c.get('user')?.role !== 'super_admin') {
      return c.json({ error: 'Faqat super admin obunalarni boshqara oladi' }, 403);
    }
    await ensureTelegramSubscriptionsSchema(c.env.DB);
    const result = await c.env.DB.prepare('DELETE FROM telegram_subscriptions WHERE id = ?')
      .bind(c.req.param('id')).run();
    if (result?.meta?.changes !== 1) return c.json({ error: 'Obuna topilmadi' }, 404);
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin/telegram/subscriptions] Could not delete subscription:', error?.message || error);
    return c.json({ error: 'Obunani o‘chirib bo‘lmadi' }, 500);
  }
});

adminApp.get('/admin/telegram/users', async (c) => {
  try {
    const users = await c.env.DB.prepare('SELECT id, username, telegram_id, balance, created_at FROM users WHERE telegram_id IS NOT NULL').all();
    return c.json({ users: (users.results || []).map(u => ({ ...u, balance: round2(u.balance || 0) })) });
  } catch (err) {
    console.error('[admin/telegram/users] Could not load users:', err?.message || err);
    return c.json({ error: 'Telegram foydalanuvchilarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.get('/admin/telegram/messages', async (c) => {
  try {
    const messages = await c.env.DB.prepare('SELECT * FROM support_messages ORDER BY created_at DESC').all();
    return c.json({ messages: messages.results || [] });
  } catch (err) {
    console.error('[admin/telegram/messages] Could not load messages:', err?.message || err);
    return c.json({ error: 'Telegram xabarlarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/telegram/reply', async (c) => {
  try {
    const { chatId, text } = await c.req.json();
    if (!chatId || !text) return c.json({ error: 'Chat ID va xabar matni kerak!' }, 400);
    const BOT_TOKEN = c.env.BOT_TOKEN;
    if (!BOT_TOKEN) return c.json({ error: 'Bot token yo\'q' }, 500);
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    const resJson = await res.json();
    if (!resJson.ok) return c.json({ error: 'Telegram xatosi: ' + resJson.description }, 500);
    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO support_messages (id, chat_id, username, message) VALUES (?, ?, ?, ?)')
      .bind(id, chatId, 'Admin', text).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato: ' + err.message }, 500); }
});

// ==========================================
// PAYMENT REQUESTS (BULK APPROVE/REJECT)
// ==========================================
adminApp.get('/admin/payment-requests', async (c) => {
  try {
    const requests = await c.env.DB.prepare(`
      SELECT pr.*, u.username FROM payment_requests pr
      JOIN users u ON pr.user_id = u.id
      ORDER BY pr.created_at DESC
    `).all();
    return c.json({ requests: (requests.results || []).map(r => ({ ...r, amount_uzs: round2(r.amount_uzs || 0) })) });
  } catch (err) {
    console.error('[admin/payment-requests] Could not load requests:', err?.message || err);
    return c.json({ error: 'To‘lov so‘rovlarini yuklab bo‘lmadi' }, 500);
  }
});

// ==========================================
// PAYMENT REQUESTS (UZUM Card komissiyasi bilan)
// ==========================================
adminApp.get('/admin/payment-requests', async (c) => {
  try {
    const requests = await c.env.DB.prepare(`
      SELECT pr.*, u.username FROM payment_requests pr
      JOIN users u ON pr.user_id = u.id
      ORDER BY pr.created_at DESC
    `).all();
    return c.json({ requests: (requests.results || []).map(r => ({ ...r, amount_uzs: round2(r.amount_uzs || 0) })) });
  } catch (err) {
    console.error('[admin/payment-requests] Could not load requests:', err?.message || err);
    return c.json({ error: 'To‘lov so‘rovlarini yuklab bo‘lmadi' }, 500);
  }
});

adminApp.post('/admin/payment-requests/approve', async (c) => {
  try {
    await ensurePaymentReceiptSchema(c.env.DB);
    const { ids } = await c.req.json();
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return c.json({ error: 'So\'rovlar tanlanmagan' }, 400);
    }

    let processedCount = 0;
    let rate = 12500;
    try {
      const rateRes = await fetch('https://my-backend.updbackend.workers.dev/fuzz/api/rates/usd');
      const rateData = await rateRes.json();
      if (rateData?.usd_uzs) rate = rateData.usd_uzs;
    } catch (e) {}

    for (const id of ids) {
      const request = await c.env.DB.prepare('SELECT * FROM payment_requests WHERE id = ? AND status = "pending"').bind(id).first();
      if (!request) continue;

      const user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(request.user_id).first();
      if (!user) continue;

      // ==========================================
      // UZUM Card: +2 500 so'm komissiya
      // ==========================================
      let bonusUzs = 0;
      if (request.method === 'uzum_card') {
        bonusUzs = 2500;
        console.log(`🔵 [Approve] UZUM Card komissiyasi: +${bonusUzs} so'm`);
      }

      const createdAt = new Date(request.created_at);
      const now = new Date();
      const diffMinutes = (now - createdAt) / (1000 * 60);

      let finalAmountUzs = Number(request.amount_uzs) + bonusUzs;
      if (diffMinutes > 15) finalAmountUzs *= 1.15;

      const amountUsd = round2(finalAmountUzs / rate);
      const currentBalance = Number(user.balance) || 0;
      const newBalance = round2(currentBalance + amountUsd);

      const receiptNumber = `FUZZ-${Date.now().toString().slice(-8)}-${id.slice(0, 6).toUpperCase()}`;
      await c.env.DB.batch([
        c.env.DB.prepare('UPDATE users SET balance = ? WHERE id = ?').bind(newBalance, user.id),
        c.env.DB.prepare(`
          INSERT INTO payments (
            id, user_id, amount_usd, amount_uzs, payment_method,
            card_last4, payment_request_id, receipt_number, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `).bind(
          crypto.randomUUID(),
          user.id,
          amountUsd,
          finalAmountUzs,
          request.method || 'card',
          request.card_last4 || '',
          id,
          receiptNumber,
        ),
        c.env.DB.prepare('DELETE FROM payment_requests WHERE id = ?').bind(id)
      ]);
      await publishRealtimeEvent(c.env, user.id, 'account.updated');

      if (user.telegram_id && c.env.BOT_TOKEN) {
        const bonusText = diffMinutes > 15 ? `\n\n(Bonus: +15%)` : '';
        const uzumText = bonusUzs > 0 ? `\n(UZUM Card: +${bonusUzs.toLocaleString()} so'm)` : '';
        try {
          await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: user.telegram_id,
              text: `✅ Fuzz to‘lov cheki\n\nChek: ${receiptNumber}\nTo‘lov usuli: ${request.method || 'card'}\nMiqdor: ${finalAmountUzs.toLocaleString()} so‘m (~$${amountUsd})${bonusText}${uzumText}\nKarta: **** ${request.card_last4 || '----'}\nYangi balans: $${newBalance}\nVaqt: ${new Date().toLocaleString('uz-UZ')}`,
            }),
          });
        } catch (e) {}
      }
      processedCount++;
    }

    return c.json({ message: `${processedCount} ta tasdiqlandi!`, processedCount });
  } catch (err) { return c.json({ error: 'Xato: ' + err.message }, 500); }
});

adminApp.post('/admin/payment-requests/reject', async (c) => {
  try {
    const { ids } = await c.req.json();
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return c.json({ error: 'So\'rovlar tanlanmagan' }, 400);
    }

    for (const id of ids) {
      const request = await c.env.DB.prepare('SELECT * FROM payment_requests WHERE id = ? AND status = "pending"').bind(id).first();
      if (!request) continue;

      await c.env.DB.prepare('DELETE FROM payment_requests WHERE id = ?').bind(id).run();

      const user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(request.user_id).first();
      if (user?.telegram_id && c.env.BOT_TOKEN) {
        try {
          await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: user.telegram_id,
              text: `❌ To'lov so'rovingiz rad etildi.\n\nMiqdor: ${Number(request.amount_uzs).toLocaleString()} so'm`,
            }),
          });
        } catch (e) {}
      }
    }

    return c.json({ message: 'Rad etildi va o\'chirildi!' });
  } catch (err) { return c.json({ error: 'Xato: ' + err.message }, 500); }
});

adminApp.post('/admin/payment-requests/reject', async (c) => {
  console.log("🔵 [Reject] Endpoint chaqirildi");
  try {
    const body = await c.req.json();
    console.log("🔵 [Reject] Body:", body);

    const { ids } = body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return c.json({ error: 'So\'rovlar tanlanmagan' }, 400);
    }

    let processedCount = 0;
    for (const id of ids) {
      const request = await c.env.DB.prepare('SELECT * FROM payment_requests WHERE id = ? AND status = "pending"').bind(id).first();
      if (!request) continue;

      await c.env.DB.prepare('DELETE FROM payment_requests WHERE id = ?').bind(id).run();

      const user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(request.user_id).first();
      if (user?.telegram_id && c.env.BOT_TOKEN) {
        try {
          await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: user.telegram_id,
              text: `❌ To'lov so'rovingiz rad etildi.\n\nMiqdor: ${Number(request.amount_uzs).toLocaleString()} so'm`,
            }),
          });
        } catch (e) {}
      }
      processedCount++;
    }

    console.log(`✅ [Reject] Jami rad etildi: ${processedCount}`);
    return c.json({ message: `${processedCount} ta rad etildi!`, processedCount });
  } catch (err) {
    console.error("🔴 [Reject] Xato:", err.message, err);
    return c.json({ error: 'Xato: ' + err.message }, 500);
  }
});

export default adminApp;