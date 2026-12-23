import { Hono } from 'hono';
import { getAuthUser, requireAuth, requireSelfOrAdmin, isAdminRole } from './middleware/auth.js';
import { checkoutGames, CheckoutError } from './utils/gameCheckout.js';
import { formatPurchaseHistory } from './utils/consoleCommands.js';
import { PromoCodeError, redeemPromoCode, validatePromoCode } from './utils/promoCodes.js';
import { GiftTransferError, transferGame, transferGiftCard } from './utils/gifts.js';
import { ensureFirstPasswordTable } from './utils/firstPasswordSetup.js';
import { ensureFuzzLoginSchema, isValidFuzzLogin } from './utils/fuzzLogin.js';
import { ensureGameArchiveUrlColumn } from './utils/gameMetadata.js';
import { resolveGameId } from './utils/gameIds.js';
import { ensureMultiplayerBackendTable, parseAllowedOrigins } from './utils/multiplayerBackends.js';
import { ensureMarketplaceSchema } from './utils/marketplace.js';
import { getOrCreateGamePlayerIdentity } from './utils/gamePlayerIdentity.js';
import {
  changeProfileEmail,
  completeTelegramIdChange,
  ensureTelegramChangeTable,
  startTelegramIdChange,
} from './utils/accountChanges.js';
import {
  API_RESALE_CONTRACT_VERSION,
  ensureApiResaleSchema,
} from './utils/apiResale.js';
import {
  USER_API_KEY_SCOPES,
  hashApiKey,
} from './utils/apiKeys.js';
import { isSecurityCooldownActive } from './utils/securityCooldown.js';
import {
  calculateProStatusRefund,
  ensureProStatusSchema,
  getActiveProStatus,
  getProStatusPlans,
} from './utils/proStatus.js';
import { ensurePaymentReceiptSchema } from './utils/paymentReceipts.js';
import { publishRealtimeEvents, publishRealtimeEvent } from './utils/realtimeEvents.js';
import { createToken, verifyToken } from './utils/jwt.js';
import resellerApp from './resellerIndex.js';

const userApp = new Hono();
const multiplayerSkinInventoryCache = new Map();
const MULTIPLAYER_SKIN_INVENTORY_CACHE_TTL_MS = 60_000;
const MULTIPLAYER_SKIN_INVENTORY_CACHE_LIMIT = 500;

export function invalidateMultiplayerSkinInventoryCache(userId, gameId) {
  multiplayerSkinInventoryCache.delete(`${userId}:${gameId}`);
}

userApp.use('/users/:userId/*', requireSelfOrAdmin('userId'));
export async function requireSecurityCooldown(c, next) {
  const user = c.get('user');
  if (user.role === 'super_admin') return next();

  const state = await c.env.DB.prepare('SELECT security_restricted_until FROM users WHERE id = ?')
    .bind(user.id).first();
  const restrictedUntil = Number(state?.security_restricted_until || 0);
  if (isSecurityCooldownActive({ ...user, security_restricted_until: restrictedUntil })) {
    return c.json({
      error: 'Xavfsizlik sababli xarid va pul o‘tkazmalari vaqtincha cheklangan',
      restrictedUntil,
    }, 423);
  }
  await next();
}

userApp.use('/store/*', requireAuth, requireSecurityCooldown);
userApp.use('/promocodes/*', requireAuth, requireSecurityCooldown);
userApp.use('/wishlist', requireAuth);
userApp.use('/wishlist/*', requireAuth);
userApp.use('/games/track-time', requireAuth);
userApp.use('/games/sessions/*', requireAuth);
userApp.use('/notepad/telegram', requireAuth);
userApp.use('/gifts/*', requireAuth, requireSecurityCooldown);
userApp.use('/payment-request', requireAuth, requireSecurityCooldown);
userApp.use('/auth/fuzz-login', requireAuth);
userApp.use('/account/api-resale', requireAuth, requireSecurityCooldown);
userApp.use('/account/api-resale/*', requireAuth, requireSecurityCooldown);
userApp.use('/account/pro-status', requireAuth, requireSecurityCooldown);
userApp.use('/account/pro-status/*', requireAuth, requireSecurityCooldown);

userApp.get('/account/pro-status', async (c) => {
  try {
    await ensureProStatusSchema(c.env.DB);
    const user = c.get('user');
    const status = await getActiveProStatus(c.env.DB, user.id);
    return c.json({
      balance: Number(user.balance || 0),
      plans: await getProStatusPlans(c.env.DB),
      status,
    });
  } catch (error) {
    console.error('[pro-status] Could not load status:', error?.message || error);
    return c.json({ error: 'PRO status ma’lumotlarini yuklab bo‘lmadi' }, 500);
  }
});

userApp.post('/account/pro-status/purchase', async (c) => {
  try {
    await ensureProStatusSchema(c.env.DB);
    const user = c.get('user');
    const body = await c.req.json();
    const plan = (await getProStatusPlans(c.env.DB)).find((item) => item.id === body?.planId);
    if (!plan) return c.json({ error: 'STATUS rejasi topilmadi' }, 404);
    const active = await getActiveProStatus(c.env.DB, user.id);
    if (active) return c.json({ error: 'Faol STATUS mavjud. Avval uni bekor qiling.' }, 409);

    const now = new Date();
    const expiresAt = plan.durationDays
      ? new Date(now.getTime() + plan.durationDays * 24 * 60 * 60 * 1000).toISOString()
      : null;
    const purchaseId = crypto.randomUUID();
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE users SET balance = ROUND(COALESCE(balance, 0) - ?, 2)
        WHERE id = ? AND balance >= ?
      `).bind(plan.priceUsd, user.id, plan.priceUsd),
      c.env.DB.prepare(`
        INSERT INTO pro_status_purchases (
          id, user_id, plan_id, amount_usd, purchased_at
        ) SELECT ?, ?, ?, ?, ? WHERE changes() = 1
      `).bind(purchaseId, user.id, plan.id, plan.priceUsd, now.toISOString()),
      c.env.DB.prepare(`
        INSERT INTO pro_status_subscriptions (
          user_id, plan_id, purchased_at, expires_at
        ) SELECT ?, ?, ?, ? WHERE EXISTS (
          SELECT 1 FROM pro_status_purchases WHERE id = ?
        )
        ON CONFLICT(user_id) DO UPDATE SET
          plan_id = excluded.plan_id,
          purchased_at = excluded.purchased_at,
          expires_at = excluded.expires_at,
          cancelled_at = NULL,
          refund_amount_usd = 0,
          refunded_at = NULL
      `).bind(user.id, plan.id, now.toISOString(), expiresAt, purchaseId),
    ]);
    if (results[0]?.meta?.changes !== 1 || results[1]?.meta?.changes !== 1) {
      return c.json({ error: 'Balansingizda mablag‘ yetarli emas' }, 402);
    }
    await publishRealtimeEvent(c.env, user.id, 'account.updated');
    return c.json({
      success: true,
      status: await getActiveProStatus(c.env.DB, user.id),
    }, 201);
  } catch (error) {
    console.error('[pro-status] Could not purchase status:', error?.message || error);
    return c.json({ error: 'STATUS sotib olib bo‘lmadi' }, 500);
  }
});

userApp.post('/account/pro-status/cancel', async (c) => {
  try {
    await ensureProStatusSchema(c.env.DB);
    const user = c.get('user');
    const status = await c.env.DB.prepare(`
      SELECT subscriptions.plan_id, subscriptions.purchased_at,
        subscriptions.expires_at, purchases.id AS purchase_id,
        purchases.amount_usd
      FROM pro_status_subscriptions AS subscriptions
      JOIN pro_status_purchases AS purchases
        ON purchases.user_id = subscriptions.user_id
       AND purchases.plan_id = subscriptions.plan_id
       AND purchases.purchased_at = subscriptions.purchased_at
      WHERE subscriptions.user_id = ?
        AND subscriptions.cancelled_at IS NULL
        AND (subscriptions.expires_at IS NULL OR julianday(subscriptions.expires_at) > julianday(?))
      ORDER BY purchases.purchased_at DESC
      LIMIT 1
    `).bind(user.id, new Date().toISOString()).first();
    if (!status) return c.json({ error: 'Faol STATUS topilmadi' }, 404);
    const plan = (await getProStatusPlans(c.env.DB, true)).find((item) => item.id === status.plan_id);
    if (!plan) return c.json({ error: 'STATUS rejasi topilmadi' }, 404);
    const now = Date.now();
    const refundAmount = calculateProStatusRefund(plan, status.amount_usd, status.purchased_at, now);
    const refundedAt = new Date(now).toISOString();
    await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE users SET balance = ROUND(COALESCE(balance, 0) + ?, 2)
        WHERE id = ?
      `).bind(refundAmount, user.id),
      c.env.DB.prepare(`
        UPDATE pro_status_subscriptions
        SET cancelled_at = ?, refund_amount_usd = ?, refunded_at = ?
        WHERE user_id = ? AND cancelled_at IS NULL
      `).bind(refundedAt, refundAmount, refundedAt, user.id),
      c.env.DB.prepare(`
        UPDATE pro_status_purchases
        SET cancelled_at = ?, refund_amount_usd = ?, refunded_at = ?
        WHERE id = ?
      `).bind(refundedAt, refundAmount, refundedAt, status.purchase_id),
    ]);
    await publishRealtimeEvent(c.env, user.id, 'account.updated');
    return c.json({ success: true, refundAmount });
  } catch (error) {
    console.error('[pro-status] Could not cancel status:', error?.message || error);
    return c.json({ error: 'STATUS bekor qilib bo‘lmadi' }, 500);
  }
});

userApp.get('/account/api-resale', async (c) => {
  try {
    await ensureApiResaleSchema(c.env.DB);
    const user = c.get('user');
    const [plans, subscription, contract, key] = await Promise.all([
      c.env.DB.prepare(`
        SELECT id, name, duration_days, price_usd
        FROM api_resale_plans WHERE active = 1 ORDER BY duration_days
      `).all(),
      c.env.DB.prepare(`
        SELECT plan_id, expires_at FROM api_resale_subscriptions
          WHERE user_id = ? AND julianday(expires_at) > julianday(?)
        `).bind(user.id, new Date().toISOString()).first(),
      c.env.DB.prepare(`
        SELECT contract_version, language, accepted_at
        FROM api_resale_contracts WHERE user_id = ?
      `).bind(user.id).first(),
      c.env.DB.prepare(`
        SELECT key_prefix, expires_at, created_at FROM api_keys
        WHERE owner_user_id = ? ORDER BY created_at DESC LIMIT 1
      `).bind(user.id).first(),
    ]);
    return c.json({
      balance: Number(user.balance || 0),
      plans: plans.results || [],
      subscription: subscription || null,
      contract: contract?.contract_version === API_RESALE_CONTRACT_VERSION ? contract : null,
      apiKey: key || null,
    });
  } catch (error) {
    console.error('[api-resale] Could not load user API access:', error?.message || error);
    return c.json({ error: 'API resale ma’lumotlarini yuklab bo‘lmadi' }, 500);
  }
});

userApp.post('/account/api-resale/contract', async (c) => {
  try {
    await ensureApiResaleSchema(c.env.DB);
    const user = c.get('user');
    const body = await c.req.json();
    if (body.accepted !== true || !['en', 'ru', 'uz'].includes(body.language)) {
      return c.json({ error: 'Shartnomani qabul qilish va tilni tanlash talab qilinadi' }, 400);
    }
    await c.env.DB.prepare(`
      INSERT INTO api_resale_contracts (user_id, contract_version, language, accepted_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        contract_version = excluded.contract_version,
        language = excluded.language,
        accepted_at = excluded.accepted_at
    `).bind(user.id, API_RESALE_CONTRACT_VERSION, body.language, new Date().toISOString()).run();
    return c.json({ accepted: true, contract_version: API_RESALE_CONTRACT_VERSION });
  } catch (error) {
    console.error('[api-resale] Could not record contract acceptance:', error?.message || error);
    return c.json({ error: 'Shartnoma qabul qilinganini saqlab bo‘lmadi' }, 500);
  }
});

userApp.post('/account/api-resale/subscribe', async (c) => {
  try {
    await ensureApiResaleSchema(c.env.DB);
    const user = c.get('user');
    const { plan_id: planId } = await c.req.json();
    const contract = await c.env.DB.prepare(`
      SELECT contract_version FROM api_resale_contracts WHERE user_id = ?
    `).bind(user.id).first();
    if (contract?.contract_version !== API_RESALE_CONTRACT_VERSION) {
      return c.json({ error: 'Avval API resale shartnomasini qabul qiling' }, 403);
    }
    const plan = await c.env.DB.prepare(`
      SELECT id, price_usd, duration_days FROM api_resale_plans
      WHERE id = ? AND active = 1
    `).bind(planId).first();
    if (!plan) return c.json({ error: 'API rejasi topilmadi yoki faol emas' }, 404);

    const currentSubscription = await c.env.DB.prepare(`
      SELECT expires_at FROM api_resale_subscriptions
      WHERE user_id = ? AND julianday(expires_at) > julianday(?)
    `).bind(user.id, new Date().toISOString()).first();
    const now = Date.now();
    const start = currentSubscription ? Math.max(now, new Date(currentSubscription.expires_at).getTime()) : now;
    const expiresAt = new Date(start + Number(plan.duration_days) * 24 * 60 * 60 * 1000).toISOString();
    const purchaseId = crypto.randomUUID();
    const price = Number(plan.price_usd);
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE users SET balance = ROUND(COALESCE(balance, 0) - ?, 2)
        WHERE id = ? AND balance >= ?
      `).bind(price, user.id, price),
      c.env.DB.prepare(`
        INSERT INTO api_resale_purchases (id, user_id, plan_id, amount_usd, purchased_at)
        SELECT ?, ?, ?, ?, ? WHERE changes() = 1
      `).bind(purchaseId, user.id, plan.id, price, new Date(now).toISOString()),
      c.env.DB.prepare(`
        INSERT INTO api_resale_subscriptions (user_id, plan_id, expires_at, updated_at)
        SELECT ?, ?, ?, ? WHERE EXISTS (
          SELECT 1 FROM api_resale_purchases WHERE id = ?
        )
        ON CONFLICT(user_id) DO UPDATE SET
          plan_id = excluded.plan_id,
          expires_at = excluded.expires_at,
          updated_at = excluded.updated_at
      `).bind(user.id, plan.id, expiresAt, new Date(now).toISOString(), purchaseId),
      c.env.DB.prepare(`
        UPDATE api_keys SET expires_at = ?
        WHERE owner_user_id = ? AND julianday(expires_at) > julianday(?)
      `).bind(expiresAt, user.id, new Date(now).toISOString()),
    ]);
    if (results[0]?.meta?.changes !== 1) {
      return c.json({ error: 'Balansingizda mablag‘ yetarli emas' }, 402);
    }
    const updatedBalance = await c.env.DB.prepare('SELECT balance FROM users WHERE id = ?')
      .bind(user.id).first();
    await publishRealtimeEvent(c.env, user.id, 'account.updated');
    return c.json({ plan_id: plan.id, expires_at: expiresAt, balance: Number(updatedBalance?.balance || 0) });
  } catch (error) {
    console.error('[api-resale] Could not purchase API plan:', error?.message || error);
    return c.json({ error: 'API rejasini xarid qilib bo‘lmadi' }, 500);
  }
});

userApp.post('/account/api-resale/keys', async (c) => {
  try {
    await ensureApiResaleSchema(c.env.DB);
    const user = c.get('user');
    const contract = await c.env.DB.prepare(`
      SELECT contract_version FROM api_resale_contracts WHERE user_id = ?
    `).bind(user.id).first();
    if (contract?.contract_version !== API_RESALE_CONTRACT_VERSION) {
      return c.json({ error: 'Avval API resale shartnomasini qabul qiling' }, 403);
    }
    const subscription = await c.env.DB.prepare(`
      SELECT expires_at FROM api_resale_subscriptions
      WHERE user_id = ? AND julianday(expires_at) > julianday(?)
    `).bind(user.id, new Date().toISOString()).first();
    if (!subscription) return c.json({ error: 'Avval faol API rejasini xarid qiling' }, 403);

    const key = `fz_live_${crypto.randomUUID().replace(/-/g, '')}`;
    const keyId = crypto.randomUUID();
    const results = await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM api_keys WHERE owner_user_id = ?').bind(user.id),
      c.env.DB.prepare(`
        INSERT INTO api_keys (id, key_value, key_prefix, description, permissions, expires_at, owner_user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).bind(
        keyId,
        await hashApiKey(key),
        key.slice(0, 14),
        'User wallet resale API',
        JSON.stringify(USER_API_KEY_SCOPES),
        subscription.expires_at,
        user.id,
      ),
    ]);
    if (results[1]?.meta?.changes !== 1) {
      return c.json({ error: 'API kalit yaratilmadi' }, 500);
    }
    return c.json({ key, key_prefix: key.slice(0, 14), expires_at: subscription.expires_at }, 201);
  } catch (error) {
    console.error('[api-resale] Could not issue API key:', error?.message || error);
    return c.json({ error: 'API kalitni yaratib bo‘lmadi' }, 500);
  }
});

userApp.post('/auth/fuzz-login', async (c) => {
  try {
    await ensureFuzzLoginSchema(c.env.DB);
    const body = await c.req.json();
    const fuzzLogin = typeof body.fuzzLogin === 'string' ? body.fuzzLogin.trim() : '';
    if (!isValidFuzzLogin(fuzzLogin)) {
      return c.json({ error: 'Fuzz Login 3–24 belgi bo‘lib, faqat harf, raqam va _ ishlatishi mumkin' }, 400);
    }

    const user = c.get('user');
    if (user.fuzz_login) return c.json({ error: 'Fuzz Login bir marta tanlangach o‘zgartirilmaydi' }, 409);
    const result = await c.env.DB.prepare(`
      UPDATE users SET fuzz_login = ?
      WHERE id = ? AND fuzz_login IS NULL
    `).bind(fuzzLogin, user.id).run();
    if (result?.meta?.changes !== 1) {
      return c.json({ error: 'Fuzz Login saqlanmadi yoki allaqachon tanlangan' }, 409);
    }
    return c.json({ fuzz_login: fuzzLogin });
  } catch (error) {
    if (/UNIQUE constraint failed/i.test(String(error?.message || error))) {
      return c.json({ error: 'Bu Fuzz Login band. Boshqa login tanlang.' }, 409);
    }
    console.error('[fuzz-login] Could not assign login:', error?.message || error);
    return c.json({ error: 'Fuzz Login saqlanmadi' }, 500);
  }
});

const stripUrl = ({ game_url, archive_url, ...rest }) => ({
  ...rest,
  has_web_install: Boolean(game_url),
  has_local_install: Boolean(archive_url),
});

async function getMultiplayerContext(c, gameIdValue) {
  const user = await getAuthUser(c);
  if (!user) return { response: c.json({ error: 'Avtorizatsiya kerak' }, 401) };
  await ensureMultiplayerBackendTable(c.env.DB);
  const gameId = await resolveGameId(c.env.DB, gameIdValue);
  const game = await c.env.DB.prepare(
    'SELECT id, title, game_url, price, discount FROM games WHERE id = ?'
  ).bind(gameId).first();
  if (!game) return { response: c.json({ error: 'O‘yin topilmadi' }, 404) };
  const backend = await c.env.DB.prepare(
    'SELECT id, game_id, max_players, status, allowed_origins, backend_url FROM multiplayer_backends WHERE game_id = ?'
  ).bind(gameId).first();
  if (!backend || backend.status !== 'active') {
    return { response: c.json({ error: 'Bu o‘yin uchun multiplayer backend yoqilmagan' }, 404) };
  }
  const isFree = !(Number(game.price) > 0) || Number(game.discount) >= 100;
  if (!isFree && !isAdminRole(user.role)) {
    const owned = await c.env.DB.prepare(
      'SELECT id FROM user_library WHERE user_id = ? AND game_id = ?'
    ).bind(user.id, gameId).first();
    if (!owned) return { response: c.json({ error: 'Bu o‘yinni avval sotib oling' }, 403) };
  }
  return { user, game, gameId, backend };
}

async function callMultiplayerBackend(c, gameId, path, method = 'POST', payload = null) {
  if (!c.env.MULTIPLAYER_ROOMS) {
    return c.json({ error: 'Multiplayer backend sozlanmagan' }, 503);
  }
  const id = c.env.MULTIPLAYER_ROOMS.idFromName(String(gameId));
  const stub = c.env.MULTIPLAYER_ROOMS.get(id);
  const url = new URL(`https://multiplayer.internal${path}`);
  url.searchParams.set('gameId', String(gameId));
  if (method === 'GET' && payload?.userId) url.searchParams.set('userId', String(payload.userId));
  const request = new Request(url, {
    method,
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const response = await stub.fetch(request);
  const body = await response.json();
  return c.json(body, response.status);
}

function giftErrorResponse(c, error) {
  if (error instanceof GiftTransferError) {
    return c.json({ error: error.message }, error.status);
  }
  console.error('[gifts] Sovg‘ani o‘tkazishda xatolik:', error?.message || error);
  return c.json({ error: 'Sovg‘ani o‘tkazishda server xatosi' }, 500);
}

const getConsoleCards = (env) => [
  {
    label: 'Card',
    number: String(env.VITE_CARD_NUMBER || '').trim(),
    holder: String(env.VITE_CARD_HOLDER || '').trim(),
  },
  {
    label: 'UZUM',
    number: String(env.UZUM_CARD_NUMBER || '').trim(),
    holder: String(env.UZUM_CARD_HOLDER || '').trim(),
  },
].filter((card) => card.number.replace(/\D/g, '').length >= 4);

async function ensurePaymentRequestMetadata(db) {
  for (const column of ['payment_method TEXT', 'card_last4 TEXT', 'card_label TEXT']) {
    const name = column.split(' ')[0];
    try {
      await db.prepare(`ALTER TABLE payment_requests ADD COLUMN ${column}`).run();
    } catch (error) {
      if (!String(error?.message || error).toLowerCase().includes(`duplicate column name: ${name}`)) {
        throw error;
      }
    }
  }
}

// User Library
userApp.get('/console/users/suggestions', requireAuth, async (c) => {
  const prefix = c.req.query('q')?.trim() || '';
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(prefix)) return c.json({ users: [] });

  try {
    const user = c.get('user');
    const matches = await c.env.DB.prepare(`
      SELECT fuzz_login FROM users
      WHERE id != ?
        AND COALESCE(role, 'user') != 'banned'
        AND fuzz_login IS NOT NULL
        AND length(fuzz_login) > 0
        AND lower(substr(fuzz_login, 1, length(?))) = lower(?)
      ORDER BY lower(fuzz_login)
      LIMIT 8
    `).bind(user.id, prefix, prefix).all();
    return c.json({
      users: (matches.results || [])
        .map((match) => match.fuzz_login)
        .filter((fuzzLogin) => typeof fuzzLogin === 'string'),
    });
  } catch (error) {
    console.error('[user suggestions] Could not load Fuzz Login matches:', error?.message || error);
    return c.json({ error: 'Fuzz Login tavsiyalarini olib bo‘lmadi' }, 500);
  }
});

userApp.get('/users/:userId/library', requireSelfOrAdmin('userId'), async (c) => {
  try {
    await ensureGameArchiveUrlColumn(c.env.DB);
    const library = await c.env.DB.prepare(`
      SELECT g.* FROM games g
      JOIN user_library ul ON g.id = ul.game_id
      WHERE ul.user_id = ?
    `).bind(c.req.param('userId')).all();
    return c.json({ games: (library.results || []).map(stripUrl) });
  } catch (error) {
    console.error('[user-library] Could not load library:', error?.message || error);
    return c.json({ error: 'Kutubxonani yuklab bo‘lmadi' }, 500);
  }
});

userApp.delete('/users/:userId/library/:gameId', requireSelfOrAdmin('userId'), async (c) => {
  try {
    const user = await getAuthUser(c);
    const userId = c.req.param('userId');
    if (user.id !== userId && !isAdminRole(user.role)) {
      return c.json({ error: 'Ruxsat yo‘q' }, 403);
    }

    const gameId = await resolveGameId(c.env.DB, c.req.param('gameId'));
    const result = await c.env.DB.prepare(
      'DELETE FROM user_library WHERE user_id = ? AND game_id = ?'
    ).bind(userId, gameId).run();
    if (result?.meta?.changes !== 1) return c.json({ error: 'O‘yin akkauntda topilmadi' }, 404);
    return c.json({ success: true });
  } catch (error) {
    console.error('[user-library] Could not remove game from account:', error?.message || error);
    return c.json({ error: 'O‘yinni akkauntdan olib tashlab bo‘lmadi' }, 500);
  }
});

// O'yin sotib olinganligini tekshirish
userApp.get('/users/:userId/owns/:gameId', requireSelfOrAdmin('userId'), async (c) => {
  try {
    const gameId = await resolveGameId(c.env.DB, c.req.param('gameId'));
    const owned = await c.env.DB.prepare(
      'SELECT * FROM user_library WHERE user_id = ? AND game_id = ?'
    ).bind(c.req.param('userId'), gameId).first();
    return c.json({ owned: !!owned });
  } catch (error) {
    console.error('[game-ownership] Could not check ownership:', error?.message || error);
    return c.json({ error: 'O‘yin egaligini tekshirib bo‘lmadi' }, 500);
  }
});

userApp.post('/gifts/game', async (c) => {
  try {
    const sender = c.get('user');
    const { recipient, gameId } = await c.req.json();
    const result = await transferGame(c.env.DB, sender.id, recipient, gameId);
    await publishRealtimeEvents(c.env, sender.id, ['account.updated', 'library.updated']);
    if (result.recipientId) {
      await publishRealtimeEvent(c.env, result.recipientId, 'library.updated');
    }
    const { recipientId, ...publicResult } = result;
    return c.json({
      message: `${publicResult.gameTitle} o‘yini ${publicResult.recipientUsername} foydalanuvchisiga yuborildi.`,
      ...publicResult,
    });
  } catch (error) {
    return giftErrorResponse(c, error);
  }
});

userApp.post('/gifts/card', async (c) => {
  try {
    const sender = c.get('user');
    const { recipient, amount } = await c.req.json();
    const result = await transferGiftCard(c.env.DB, sender.id, recipient, amount);
    await publishRealtimeEvent(c.env, sender.id, 'account.updated');
    if (result.recipientId) {
      await publishRealtimeEvent(c.env, result.recipientId, 'account.updated');
    }
    const { recipientId, ...publicResult } = result;
    return c.json({
      message: `$${publicResult.amount} ${publicResult.recipientUsername} foydalanuvchisiga muvaffaqiyatli yuborildi.`,
      ...publicResult,
    });
  } catch (error) {
    return giftErrorResponse(c, error);
  }
});

// Display usernames are repeatable; account identity is the unique Fuzz Login.
userApp.put('/users/:userId/username', async (c) => {
  try {
    const { username } = await c.req.json();
    const userId = c.req.param('userId');

    if (!username || username.trim().length < 3) {
      return c.json({ error: 'Username kamida 3 belgidan iborat bo\'lishi kerak!' }, 400);
    }

    await c.env.DB.prepare('UPDATE users SET username = ? WHERE id = ?')
      .bind(username.trim(), userId).run();

    await publishRealtimeEvent(c.env, userId, 'account.updated');
    return c.json({ success: true, username: username.trim() });
  } catch (err) {
    return c.json({ error: 'Xato: ' + err.message }, 500);
  }
});

userApp.put('/users/:userId/avatar', async (c) => {
  try {
    const userId = c.req.param('userId');
    const body = await c.req.json();
    const avatarUrl = body?.avatarUrl;
    if (typeof avatarUrl !== 'string' || avatarUrl.length > 2048) {
      return c.json({ error: 'Profil rasmi manzili noto‘g‘ri' }, 400);
    }
    if (avatarUrl) {
      let parsedUrl;
      try {
        parsedUrl = new URL(avatarUrl);
      } catch {
        return c.json({ error: 'Profil rasmi manzili noto‘g‘ri' }, 400);
      }
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        return c.json({ error: 'Profil rasmi manzili noto‘g‘ri' }, 400);
      }
    }

    await c.env.DB.prepare('UPDATE users SET avatar_url = ? WHERE id = ?')
      .bind(avatarUrl || null, userId).run();
    await publishRealtimeEvent(c.env, userId, 'account.updated');
    return c.json({ success: true, avatar_url: avatarUrl || null });
  } catch (error) {
    console.error('[profile-avatar] Could not update profile image:', error?.message || error);
    return c.json({ error: 'Profil rasmini saqlab bo‘lmadi' }, 500);
  }
});

userApp.put('/users/:userId/email', async (c) => {
  try {
    const userId = c.req.param('userId');
    const body = await c.req.json();
    const result = await changeProfileEmail({
      db: c.env.DB,
      env: c.env,
      ...body,
      userId,
    });
    if (!result.error) await publishRealtimeEvent(c.env, userId, 'account.updated');
    return c.json(result.error ? { error: result.error } : result, result.status);
  } catch (error) {
    console.error('[account-email] Profile update failed:', error?.message || error);
    return c.json({ error: 'Email profilini yangilab bo‘lmadi' }, 500);
  }
});

userApp.post('/users/:userId/telegram/request', async (c) => {
  try {
    const userId = c.req.param('userId');
    const body = await c.req.json();
    const result = await startTelegramIdChange({
      db: c.env.DB,
      env: c.env,
      userId,
      newTelegramId: body.telegramId,
      password: body.password,
      code: body.authenticatorCode,
    });
    return c.json(result.error ? { error: result.error } : result, result.status);
  } catch (error) {
    console.error('[account-telegram] Change request failed:', error?.message || error);
    return c.json({ error: 'Telegram ID o‘zgartirish so‘rovini boshlab bo‘lmadi' }, 500);
  }
});

userApp.post('/users/:userId/telegram/verify', async (c) => {
  try {
    const userId = c.req.param('userId');
    const body = await c.req.json();
    const result = await completeTelegramIdChange({
      db: c.env.DB,
      env: c.env,
      userId,
      oldCode: body.oldCode,
      newCode: body.newCode,
    });
    if (!result.error) await publishRealtimeEvent(c.env, userId, 'account.updated');
    return c.json(result.error ? { error: result.error } : result, result.status);
  } catch (error) {
    console.error('[account-telegram] Change verification failed:', error?.message || error);
    return c.json({ error: 'Telegram ID o‘zgartirilmadi' }, 500);
  }
});

// ==========================================
// DANGER ZONE: AKKAUNTNI O'CHIRISH
// ==========================================
userApp.delete('/users/:userId/danger', async (c) => {
  try {
    await ensureFirstPasswordTable(c.env.DB);
    await ensureTelegramChangeTable(c.env.DB);
    const userId = c.req.param('userId');
    const me = await getAuthUser(c);
    if (me.id !== userId && !isAdminRole(me.role)) {
      return c.json({ error: 'Ruxsat yo\'q' }, 403);
    }

    // Bog'liq jadvallardan tozalash
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM user_library WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM user_wishlist WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM game_stats WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM payment_requests WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM payments WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM reset_codes WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM first_password_codes WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM telegram_change_codes WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM user_telegram_change_challenges WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId),
    ]);

    return c.json({ success: true, message: 'Akkaunt o\'chirildi' });
  } catch (err) {
    return c.json({ error: 'Xato: ' + err.message }, 500);
  }
});

// Buy Game
userApp.post('/store/buy', async (c) => {
  try {
    const me = await getAuthUser(c);
    const { gameId, promoCode } = await c.req.json();
    if (!gameId) return c.json({ error: 'Ma\'lumot yetarli emas' }, 400);
    const resolvedGameId = await resolveGameId(c.env.DB, gameId);
    const purchase = await checkoutGames(c.env.DB, me.id, [resolvedGameId], promoCode);
    await publishRealtimeEvents(c.env, me.id, ['account.updated', 'library.updated']);
    return c.json({ message: 'Sotib olindi!', ...purchase });
  } catch (err) {
    if (err instanceof CheckoutError) return c.json({ error: err.message }, err.status);
    console.error('[store-buy] Failed to purchase game:', err);
    return c.json({ error: 'Xaridni yakunlab bo‘lmadi' }, 500);
  }
});

userApp.post('/store/checkout', async (c) => {
  try {
    const me = await getAuthUser(c);
    const { gameIds, promoCode } = await c.req.json();
    const resolvedGameIds = Array.isArray(gameIds)
      ? await Promise.all(gameIds.map((gameId) => resolveGameId(c.env.DB, gameId)))
      : gameIds;
    const purchase = await checkoutGames(c.env.DB, me.id, resolvedGameIds, promoCode);
    await publishRealtimeEvents(c.env, me.id, ['account.updated', 'library.updated']);
    return c.json({ message: 'Savat muvaffaqiyatli xarid qilindi!', ...purchase });
  } catch (err) {
    if (err instanceof CheckoutError) return c.json({ error: err.message }, err.status);
    console.error('[store-checkout] Failed to checkout cart:', err);
    return c.json({ error: 'Xaridni yakunlab bo‘lmadi' }, 500);
  }
});

userApp.post('/promocodes/validate', async (c) => {
  try {
    const me = await getAuthUser(c);
    const { code } = await c.req.json();
    const state = await validatePromoCode(c.env.DB, me.id, code);
    return c.json({
      valid: true,
      code: state.promo.code,
      discount_percent: state.promo.discount_percent == null ? null : Number(state.promo.discount_percent),
      credit_amount: Number(state.promo.credit_amount),
      discount_scope: state.promo.discount_scope,
      game_id: state.promo.game_id,
      game_title: state.promo.game_title,
      expires_at: state.promo.has_date_expiry ? state.promo.expires_at : null,
      max_redemptions: state.promo.max_redemptions == null ? null : Number(state.promo.max_redemptions),
      redemption_count: Number(state.promo.redemption_count),
      wallet_redeemed: state.walletRedeemed,
      discount_available: state.discountAvailable,
    });
  } catch (err) {
    if (err instanceof PromoCodeError) return c.json({ error: err.message }, err.status);
    console.error('[promocode-validate] Failed to validate code:', err);
    return c.json({ error: 'Promokodni tekshirib bo‘lmadi' }, 500);
  }
});

userApp.post('/promocodes/redeem', async (c) => {
  try {
    const me = await getAuthUser(c);
    const { code } = await c.req.json();
    const state = await redeemPromoCode(c.env.DB, me.id, code);
    if (state.creditGranted) await publishRealtimeEvent(c.env, me.id, 'account.updated');
    return c.json({
      valid: true,
      code: state.promo.code,
      discount_percent: state.promo.discount_percent == null ? null : Number(state.promo.discount_percent),
      credit_amount: Number(state.promo.credit_amount),
      credit_granted: state.creditGranted,
      balance: state.balance,
      discount_scope: state.promo.discount_scope,
      game_id: state.promo.game_id,
      game_title: state.promo.game_title,
      expires_at: state.promo.has_date_expiry ? state.promo.expires_at : null,
      max_redemptions: state.promo.max_redemptions == null ? null : Number(state.promo.max_redemptions),
      redemption_count: Number(state.promo.redemption_count),
      wallet_redeemed: state.walletRedeemed,
      discount_available: state.discountAvailable,
    });
  } catch (err) {
    if (err instanceof PromoCodeError) return c.json({ error: err.message }, err.status);
    console.error('[promocode-redeem] Failed to redeem code:', err);
    return c.json({ error: 'Promokodni ishlatib bo‘lmadi' }, 500);
  }
});

// WISHLIST API'LARI
userApp.get('/users/:userId/wishlist', requireSelfOrAdmin('userId'), async (c) => {
  try {
    await ensureGameArchiveUrlColumn(c.env.DB);
    const wishlist = await c.env.DB.prepare(`
      SELECT g.* FROM games g
      JOIN user_wishlist uw ON g.id = uw.game_id
      WHERE uw.user_id = ?
    `).bind(c.req.param('userId')).all();
    return c.json({ games: (wishlist.results || []).map(stripUrl) });
  } catch (error) {
    console.error('[wishlist] Could not load wishlist:', error?.message || error);
    return c.json({ error: 'Wishlist’ni yuklab bo‘lmadi' }, 500);
  }
});

userApp.post('/wishlist', async (c) => {
  try {
    const userId = (await getAuthUser(c)).id;
    const { gameId: requestedGameId } = await c.req.json();
    if (!requestedGameId) return c.json({ error: 'Ma\'lumot yetarli emas' }, 400);
    const gameId = await resolveGameId(c.env.DB, requestedGameId);

    const existing = await c.env.DB.prepare('SELECT * FROM user_wishlist WHERE user_id = ? AND game_id = ?').bind(userId, gameId).first();
    if (existing) return c.json({ error: 'Allaqachon wishlistda!' }, 400);

    await c.env.DB.prepare('INSERT INTO user_wishlist (id, user_id, game_id) VALUES (?, ?, ?)')
      .bind(crypto.randomUUID(), userId, gameId).run();

    return c.json({ message: "Wishlistga qo'shildi!" });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

userApp.delete('/wishlist/:userId/:gameId', async (c) => {
  try {
    const me = await getAuthUser(c);
    if (me.id !== c.req.param('userId') && !isAdminRole(me.role)) return c.json({ error: 'Ruxsat yo\'q' }, 403);
    const gameId = await resolveGameId(c.env.DB, c.req.param('gameId'));
    await c.env.DB.prepare('DELETE FROM user_wishlist WHERE user_id = ? AND game_id = ?')
      .bind(c.req.param('userId'), gameId).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

// Play Game
userApp.get('/games/:id/play', requireAuth, async (c) => {
  try {
    await ensureGameArchiveUrlColumn(c.env.DB);
    const me = await getAuthUser(c);
    const gameId = await resolveGameId(c.env.DB, c.req.param('id'));
    const game = await c.env.DB.prepare('SELECT title, game_url, archive_url, price, discount FROM games WHERE id = ?').bind(gameId).first();
    if (!game) return c.json({ error: 'O\'yin topilmadi' }, 404);
    const isFree = !(Number(game.price) > 0) || Number(game.discount) >= 100;
    if (!isFree && !isAdminRole(me.role)) {
      const owned = await c.env.DB.prepare('SELECT id FROM user_library WHERE user_id = ? AND game_id = ?').bind(me.id, gameId).first();
      if (!owned) return c.json({ error: 'Bu o\'yinni avval sotib oling' }, 403);
    }
    return c.json({ game_url: game.game_url, archive_url: game.archive_url, title: game.title });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

userApp.get('/games/:id/multiplayer/rooms', async (c) => {
  try {
    const context = await getMultiplayerContext(c, c.req.param('id'));
    if (context.response) return context.response;
    return callMultiplayerBackend(c, context.gameId, '/rooms', 'GET');
  } catch (error) {
    console.error('[multiplayer] Failed to list rooms:', error);
    return c.json({ error: 'Xonalarni yuklab bo‘lmadi' }, 500);
  }
});

userApp.get('/games/:id/multiplayer/backend-url', async (c) => {
  try {
    const context = await getMultiplayerContext(c, c.req.param('id'));
    if (context.response) return context.response;
    if (!context.backend.backend_url) {
      return c.json({ error: 'Ushbu o‘yin uchun tashqi multiplayer backend URL sozlanmagan' }, 503);
    }
    return c.json({ backendUrl: context.backend.backend_url }, 200, {
      'Cache-Control': 'private, max-age=300',
    });
  } catch (error) {
    console.error('[multiplayer] Failed to load game backend URL:', error?.message || error);
    return c.json({ error: 'Multiplayer backend URLni yuklab bo‘lmadi' }, 500);
  }
});

userApp.get('/games/:id/multiplayer/inventory/skins', async (c) => {
  try {
    const context = await getMultiplayerContext(c, c.req.param('id'));
    if (context.response) return context.response;
    const identity = await getOrCreateGamePlayerIdentity(c.env.DB, context.user.id);

    const now = Date.now();
    const cacheKey = `${context.user.id}:${context.gameId}`;
    const cached = multiplayerSkinInventoryCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return c.json({
        user: identity,
        skins: cached.skins,
      }, 200, { 'Cache-Control': 'private, max-age=60' });
    }
    multiplayerSkinInventoryCache.delete(cacheKey);

    await ensureMarketplaceSchema(c.env.DB);
    const result = await c.env.DB.prepare(`
      SELECT id FROM (
        SELECT DISTINCT items.skin_id AS id
        FROM marketplace_purchases AS purchases
        JOIN marketplace_items AS items ON items.id = purchases.item_id
        WHERE purchases.buyer_id = ?
          AND items.game_id = ?
          AND items.item_type = 'skin'
          AND items.skin_id IS NOT NULL
          AND items.skin_id != ''
          AND (purchases.expires_at IS NULL OR julianday(purchases.expires_at) > julianday('now'))
        UNION ALL
        SELECT skins.skin_id AS id
        FROM marketplace_case_openings AS openings
        JOIN marketplace_items AS skins ON skins.id = openings.skin_item_id
        WHERE openings.buyer_id = ? AND skins.game_id = ?
          AND skins.item_type = 'skin'
          AND skins.skin_id IS NOT NULL AND skins.skin_id != ''
      )
      ORDER BY id
      LIMIT 200
    `).bind(context.user.id, context.gameId, context.user.id, context.gameId).all();
    const skins = (result.results || [])
      .map((item) => item.id)
      .filter((id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id))
      .slice(0, 200)
      .map((id) => ({ id }));

    for (const [key, value] of multiplayerSkinInventoryCache) {
      if (value.expiresAt <= now) multiplayerSkinInventoryCache.delete(key);
    }
    if (multiplayerSkinInventoryCache.size >= MULTIPLAYER_SKIN_INVENTORY_CACHE_LIMIT) {
      const oldestKey = multiplayerSkinInventoryCache.keys().next().value;
      if (oldestKey) multiplayerSkinInventoryCache.delete(oldestKey);
    }
    multiplayerSkinInventoryCache.set(cacheKey, {
      skins,
      expiresAt: now + MULTIPLAYER_SKIN_INVENTORY_CACHE_TTL_MS,
    });

    return c.json({
      user: identity,
      skins,
    }, 200, { 'Cache-Control': 'private, max-age=60' });
  } catch (error) {
    console.error('[multiplayer] Failed to load skin inventory:', error?.message || error);
    return c.json({ error: 'Skin inventarini yuklab bo‘lmadi' }, 500);
  }
});

userApp.post('/games/:id/multiplayer/rooms', async (c) => {
  try {
    const context = await getMultiplayerContext(c, c.req.param('id'));
    if (context.response) return context.response;
    if (!isAdminRole(context.user.role)) {
      const proStatus = await getActiveProStatus(c.env.DB, context.user.id);
      if (!proStatus) {
        return c.json({
          error: 'Server yaratish uchun faol PRO yoki INFINITY STATUS kerak',
          code: 'PRO_STATUS_REQUIRED',
        }, 403);
      }
    }
    return callMultiplayerBackend(c, context.gameId, '/rooms/create', 'POST', {
      gameId: context.gameId,
      userId: context.user.id,
      username: context.user.username,
      maxPlayers: context.backend.max_players,
    });
  } catch (error) {
    console.error('[multiplayer] Failed to create room:', error);
    return c.json({ error: 'Xona yaratib bo‘lmadi' }, 500);
  }
});

userApp.post('/games/:id/multiplayer/matchmaking', async (c) => {
  try {
    const context = await getMultiplayerContext(c, c.req.param('id'));
    if (context.response) return context.response;
    return callMultiplayerBackend(c, context.gameId, '/rooms/matchmaking', 'POST', {
      gameId: context.gameId,
      userId: context.user.id,
      username: context.user.username,
      maxPlayers: context.backend.max_players,
    });
  } catch (error) {
    console.error('[multiplayer] Matchmaking failed:', error);
    return c.json({ error: 'Matchmaking so‘rovi bajarilmadi' }, 500);
  }
});

userApp.post('/games/:id/multiplayer/rooms/:roomId/join', async (c) => {
  try {
    const context = await getMultiplayerContext(c, c.req.param('id'));
    if (context.response) return context.response;
    return callMultiplayerBackend(c, context.gameId, '/rooms/join', 'POST', {
      gameId: context.gameId,
      userId: context.user.id,
      username: context.user.username,
      roomId: c.req.param('roomId'),
    });
  } catch (error) {
    console.error('[multiplayer] Failed to join room:', error);
    return c.json({ error: 'Xonaga qo‘shilib bo‘lmadi' }, 500);
  }
});

userApp.delete('/games/:id/multiplayer/rooms/:roomId/leave', async (c) => {
  try {
    const context = await getMultiplayerContext(c, c.req.param('id'));
    if (context.response) return context.response;
    return callMultiplayerBackend(c, context.gameId, '/rooms/leave', 'POST', {
      gameId: context.gameId,
      userId: context.user.id,
      username: context.user.username,
      roomId: c.req.param('roomId'),
    });
  } catch (error) {
    console.error('[multiplayer] Failed to leave room:', error);
    return c.json({ error: 'Xonadan chiqib bo‘lmadi' }, 500);
  }
});

userApp.post('/games/:id/multiplayer/rooms/:roomId/ticket', async (c) => {
  try {
    const context = await getMultiplayerContext(c, c.req.param('id'));
    if (context.response) return context.response;
    return callMultiplayerBackend(c, context.gameId, '/rooms/ticket', 'POST', {
      gameId: context.gameId,
      userId: context.user.id,
      username: context.user.username,
      roomId: c.req.param('roomId'),
    });
  } catch (error) {
    console.error('[multiplayer] Failed to create WebSocket ticket:', error);
    return c.json({ error: 'WebSocket ticket yaratib bo‘lmadi' }, 500);
  }
});

userApp.get('/games/:id/multiplayer/rooms/:roomId/state', async (c) => {
  try {
    const context = await getMultiplayerContext(c, c.req.param('id'));
    if (context.response) return context.response;
    return callMultiplayerBackend(c, context.gameId, `/rooms/${encodeURIComponent(c.req.param('roomId'))}/state`, 'GET', {
      userId: context.user.id,
    });
  } catch (error) {
    console.error('[multiplayer] Failed to read room state:', error);
    return c.json({ error: 'Xona holatini olib bo‘lmadi' }, 500);
  }
});

userApp.get('/games/:id/multiplayer/connect', async (c) => {
  try {
    await ensureMultiplayerBackendTable(c.env.DB);
    const gameId = await resolveGameId(c.env.DB, c.req.param('id'));
    const backend = await c.env.DB.prepare(
      'SELECT status, allowed_origins FROM multiplayer_backends WHERE game_id = ?'
    ).bind(gameId).first();
    if (!backend || backend.status !== 'active') {
      return c.json({ error: 'Multiplayer backend yoqilmagan' }, 404);
    }
    const origin = c.req.header('Origin');
    if (origin && !parseAllowedOrigins(backend.allowed_origins).includes(origin)) {
      return c.json({ error: 'Bu origin uchun WebSocket ruxsati yo‘q' }, 403);
    }
    if (!c.env.MULTIPLAYER_ROOMS) {
      return c.json({ error: 'Multiplayer backend sozlanmagan' }, 503);
    }
    const id = c.env.MULTIPLAYER_ROOMS.idFromName(String(gameId));
    return c.env.MULTIPLAYER_ROOMS.get(id).fetch(c.req.raw);
  } catch (error) {
    console.error('[multiplayer] WebSocket connection failed:', error);
    return c.json({ error: 'WebSocket ulanishi bajarilmadi' }, 500);
  }
});

// Track Time
userApp.post('/games/track-time', async (c) => {
  try {
    const userId = (await getAuthUser(c)).id;
    const body = await c.req.json();
    const gameId = await resolveGameId(c.env.DB, body.gameId);
    const seconds = Math.floor(Number(body.seconds));
    if (!gameId || !(seconds > 0) || seconds > 6 * 3600) return c.json({ error: 'Ma\'lumot yetarli emas' }, 400);
    const existing = await c.env.DB.prepare('SELECT * FROM game_stats WHERE user_id = ? AND game_id = ?').bind(userId, gameId).first();
    if (existing) {
      await c.env.DB.prepare('UPDATE game_stats SET total_seconds = total_seconds + ?, last_played = CURRENT_TIMESTAMP WHERE id = ?').bind(seconds, existing.id).run();
    } else {
      await c.env.DB.prepare('INSERT INTO game_stats (id, user_id, game_id, total_seconds) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), userId, gameId, seconds).run();
    }
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

async function ensureGameSessionSchema(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS game_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      game_id TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'single-player',
      status TEXT NOT NULL DEFAULT 'active',
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      last_heartbeat_at INTEGER NOT NULL,
      played_seconds INTEGER NOT NULL DEFAULT 0,
      version TEXT,
      result TEXT,
      score INTEGER NOT NULL DEFAULT 0
    )
  `).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_game_sessions_active ON game_sessions(status, last_heartbeat_at, game_id)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_game_sessions_user ON game_sessions(user_id, game_id, started_at)').run();
}

userApp.post('/games/sessions/start', async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    await ensureGameSessionSchema(c.env.DB);
    const body = await c.req.json();
    const gameId = await resolveGameId(c.env.DB, body?.gameId);
    if (!gameId) return c.json({ error: 'Game ID noto‘g‘ri' }, 400);
    const game = await c.env.DB.prepare('SELECT price, discount FROM games WHERE id = ?').bind(gameId).first();
    if (!game) return c.json({ error: 'O‘yin topilmadi' }, 404);
    if (Number(game.price) > 0 && Number(game.discount) < 100 && !isAdminRole(user.role)) {
      const owned = await c.env.DB.prepare(
        'SELECT 1 AS owned FROM user_library WHERE user_id = ? AND game_id = ?'
      ).bind(user.id, gameId).first();
      if (!owned) return c.json({ error: 'Bu o‘yinni avval sotib oling' }, 403);
    }
    const now = Date.now();
    const idempotencyKey = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(idempotencyKey)) return c.json({ error: 'Session ID noto‘g‘ri' }, 400);
    await c.env.DB.prepare(`
      INSERT INTO game_sessions (id, user_id, game_id, mode, status, started_at, last_heartbeat_at, version)
      VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `).bind(idempotencyKey, user.id, gameId,
      ['single-player', 'multiplayer'].includes(body?.mode) ? body.mode : 'single-player',
      now, now,
      typeof body?.version === 'string' ? body.version.slice(0, 32) : null).run();
    const session = await c.env.DB.prepare('SELECT user_id, game_id FROM game_sessions WHERE id = ?')
      .bind(idempotencyKey).first();
    if (!session || session.user_id !== user.id || String(session.game_id) !== String(gameId)) {
      return c.json({ error: 'Session ID avval ishlatilgan' }, 409);
    }
    return c.json({ success: true, sessionId: idempotencyKey });
  } catch (error) {
    return c.json({ error: 'O‘yin sessiyasini boshlab bo‘lmadi' }, 500);
  }
});

userApp.post('/games/sessions/heartbeat', async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    await ensureGameSessionSchema(c.env.DB);
    const body = await c.req.json();
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return c.json({ error: 'Session ID noto‘g‘ri' }, 400);
    const now = Date.now();
    const result = await c.env.DB.prepare(`
      UPDATE game_sessions
      SET last_heartbeat_at = ?,
          played_seconds = MIN(played_seconds + MAX(0, MIN(90, CAST((? - last_heartbeat_at) / 1000 AS INTEGER))), 21600)
      WHERE id = ? AND user_id = ? AND status = 'active'
    `).bind(now, now, sessionId, user.id).run();
    return c.json({ success: true, updated: Number(result?.meta?.changes || 0) > 0 });
  } catch (error) {
    return c.json({ error: 'Heartbeat yuborib bo‘lmadi' }, 500);
  }
});

userApp.post('/games/sessions/end', async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    await ensureGameSessionSchema(c.env.DB);
    const body = await c.req.json();
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return c.json({ error: 'Session ID noto‘g‘ri' }, 400);
    const scoreInput = Number(body?.score);
    if (!Number.isSafeInteger(scoreInput) || scoreInput < 0 || scoreInput > 2_147_483_647) {
      return c.json({ error: 'Score noto‘g‘ri' }, 400);
    }
    if (body?.result != null && !['victory', 'defeat', 'abandoned'].includes(body.result)) {
      return c.json({ error: 'Natija turi noto‘g‘ri' }, 400);
    }
    const now = Date.now();
    const result = await c.env.DB.prepare(`
      UPDATE game_sessions
      SET status = 'ended', ended_at = ?, last_heartbeat_at = ?,
          played_seconds = MIN(played_seconds + MAX(0, MIN(90, CAST((? - last_heartbeat_at) / 1000 AS INTEGER))), 21600),
          score = ?, result = ?
      WHERE id = ? AND user_id = ? AND status = 'active'
    `).bind(now, now, now, scoreInput, body?.result || 'abandoned',
      sessionId, user.id).run();
    return c.json({ success: true, updated: Number(result?.meta?.changes || 0) > 0 });
  } catch (error) {
    return c.json({ error: 'O‘yin sessiyasini yopib bo‘lmadi' }, 500);
  }
});

userApp.post('/notepad/telegram', async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    if (!user.telegram_id) return c.json({ error: 'Telegram akkaunti ulanmagan' }, 400);
    const body = await c.req.json();
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) return c.json({ error: 'Xabar bo‘sh bo‘lmasligi kerak' }, 400);
    if (text.length > 4000) return c.json({ error: 'Xabar 4000 belgidan oshmasligi kerak' }, 400);
    if (!c.env.BOT_TOKEN) return c.json({ error: 'Telegram bot sozlanmagan' }, 503);
    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS telegram_note_send_limits (
        user_id TEXT PRIMARY KEY,
        last_sent_at INTEGER NOT NULL
      )
    `).run();
    const now = Date.now();
    const rateLimit = await c.env.DB.prepare(`
      INSERT INTO telegram_note_send_limits (user_id, last_sent_at) VALUES (?, ?)
      ON CONFLICT(user_id) DO UPDATE SET last_sent_at = excluded.last_sent_at
      WHERE telegram_note_send_limits.last_sent_at <= ?
    `).bind(user.id, now, now - 30_000).run();
    if (Number(rateLimit?.meta?.changes || 0) === 0) {
      return c.json({ error: 'Yuborish limiti: 30 soniyadan keyin urinib ko‘ring' }, 429);
    }

    const response = await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: String(user.telegram_id),
        text,
      }),
    });
    const telegramResult = await response.json().catch(() => null);
    if (!response.ok || telegramResult?.ok !== true) {
      if (response.status === 429) return c.json({ error: 'Telegram limitiga yetildi; keyinroq urinib ko‘ring' }, 429);
      return c.json({ error: telegramResult?.description ? 'Telegram xabarni qabul qilmadi' : 'Telegramga yuborib bo‘lmadi' }, 502);
    }
    return c.json({ success: true });
  } catch (error) {
    return c.json({ error: 'Telegramga yuborishda tarmoq xatosi' }, 502);
  }
});

// Public Games (Filterlar bilan)
userApp.get('/games', async (c) => {
  try {
    await ensureGameArchiveUrlColumn(c.env.DB);
    const companyId = c.req.query('companyId');
    const filter = c.req.query('filter'); // 'new', 'discount', 'free', 'popular'
    const genre = c.req.query('genre');
    
    let query = 'SELECT g.*, c.name AS company_name FROM games g LEFT JOIN companies c ON c.id = g.company_id WHERE g.available = 1';
    let params = [];

    if (companyId) { query += ' AND g.company_id = ?'; params.push(companyId); }
    
    if (genre) { query += ' AND g.genre LIKE ?'; params.push(`%${genre}%`); }

    // Filtrlar
    if (filter === 'new') {
      query += ' ORDER BY created_at DESC LIMIT 20';
    } else if (filter === 'discount') {
      query += ' AND discount > 0 ORDER BY discount DESC';
    } else if (filter === 'free') {
      query += ' AND (price = 0 OR discount = 100) ORDER BY created_at DESC';
    } else if (filter === 'popular') {
      // Eng ko'p o'ynalgan (game_stats dan)
      query = `
        SELECT g.*, c.name AS company_name FROM games g
        LEFT JOIN companies c ON c.id = g.company_id
        LEFT JOIN (
          SELECT game_id, SUM(total_seconds) as total_time 
          FROM game_stats 
          GROUP BY game_id
        ) stats ON g.id = stats.game_id
        WHERE g.available = 1
        ORDER BY stats.total_time DESC LIMIT 20
      `;
    } else {
      query += ' ORDER BY created_at DESC';
    }

    const games = await c.env.DB.prepare(query).bind(...params).all();
    return c.json({ games: (games.results || []).map(stripUrl) });
  } catch (error) {
    console.error('[games] Could not load catalog:', error?.message || error);
    return c.json({ error: 'O‘yinlar katalogini yuklab bo‘lmadi' }, 500);
  }
});

// Public Games, Companies, Events
userApp.get('/games', async (c) => {
  try {
    await ensureGameArchiveUrlColumn(c.env.DB);
    const companyId = c.req.query('companyId');
    let query = 'SELECT g.*, c.name AS company_name FROM games g LEFT JOIN companies c ON c.id = g.company_id WHERE g.available = 1';
    let params = [];
    if (companyId) { query += ' AND g.company_id = ?'; params.push(companyId); }
    const games = await c.env.DB.prepare(query).bind(...params).all();
    return c.json({ games: (games.results || []).map(stripUrl) });
  } catch (error) {
    console.error('[games] Could not load catalog:', error?.message || error);
    return c.json({ error: 'O‘yinlar katalogini yuklab bo‘lmadi' }, 500);
  }
});

userApp.get('/games/:id', async (c) => {
  try {
    await ensureGameArchiveUrlColumn(c.env.DB);
    const gameId = await resolveGameId(c.env.DB, c.req.param('id'));
    const game = await c.env.DB.prepare(`
      SELECT g.*, c.name AS company_name
      FROM games g
      LEFT JOIN companies c ON c.id = g.company_id
      WHERE g.id = ?
    `).bind(gameId).first();
    if (!game) return c.json({ error: 'O\'yin topilmadi' }, 404);
    return c.json({ game: stripUrl(game) });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

userApp.get('/companies', async (c) => {
  try {
    const companies = await c.env.DB.prepare('SELECT * FROM companies').all();
    return c.json({ companies: companies.results || [] });
  } catch (error) {
    console.error('[companies] Could not load companies:', error?.message || error);
    return c.json({ error: 'Kompaniyalarni yuklab bo‘lmadi' }, 500);
  }
});

userApp.get('/events', async (c) => {
  try {
    await c.env.DB.prepare('DELETE FROM events WHERE end_date < CURRENT_TIMESTAMP').run();
    const events = await c.env.DB.prepare('SELECT * FROM events').all();
    return c.json({ events: events.results || [] });
  } catch (error) {
    console.error('[events] Could not load events:', error?.message || error);
    return c.json({ error: 'Tadbirlarni yuklab bo‘lmadi' }, 500);
  }
});

// Public: Bundle ichidagi o'yinlar
userApp.get('/bundles/:id/games', async (c) => {
  try {
    await ensureGameArchiveUrlColumn(c.env.DB);
    const games = await c.env.DB.prepare(`
      SELECT g.* FROM games g
      JOIN bundle_games bg ON g.id = bg.game_id
      WHERE bg.bundle_id = ?
    `).bind(c.req.param('id')).all();
    return c.json({ games: (games.results || []).map(stripUrl) });
  } catch (error) {
    console.error('[bundles] Could not load bundle games:', error?.message || error);
    return c.json({ error: 'Bundle o‘yinlarini yuklab bo‘lmadi' }, 500);
  }
});

userApp.get('/bundles', async (c) => {
  try {
    const bundles = await c.env.DB.prepare('SELECT * FROM bundles').all();
    return c.json({ bundles: bundles.results || [] });
  } catch (error) {
    console.error('[bundles] Could not load bundles:', error?.message || error);
    return c.json({ error: 'Bundle’larni yuklab bo‘lmadi' }, 500);
  }
});

// PAYMENT REQUEST (KARTA ORQALI TO'LOV SO'ROVI)
userApp.post('/payment-request', async (c) => {
  try {
    const me = await getAuthUser(c);
    if (!me) return c.json({ error: 'Avtorizatsiya kerak' }, 401);

    const { amount_uzs, method = 'card', card_last4 } = await c.req.json();
    const amount = Number(amount_uzs);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return c.json({ error: 'Noto\'g\'ri miqdor' }, 400);
    }
    if (!['card', 'uzum_card'].includes(method)) {
      return c.json({ error: 'Noto\'g\'ri to\'lov usuli' }, 400);
    }
    if (!/^\d{4}$/.test(String(card_last4 || ''))) {
      return c.json({ error: 'Karta oxirgi 4 raqamini kiriting' }, 400);
    }

    await ensurePaymentRequestMetadata(c.env.DB);
    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      'INSERT INTO payment_requests (id, user_id, amount_uzs, status, payment_method, card_last4, card_label) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      id,
      me.id,
      amount,
      'pending',
      method,
      String(card_last4),
      method === 'uzum_card' ? 'UZUM Card' : 'Card',
    ).run();

    return c.json({ success: true, message: 'To\'lov so\'rovi yuborildi', id }, 201);
  } catch (err) {
    return c.json({ error: 'Server xatosi: ' + err.message }, 500);
  }
});

userApp.post('/console/command', async (c) => {
  try {
    const me = await getAuthUser(c);
    if (!me) return c.json({ error: 'Avtorizatsiya kerak' }, 401);

    const body = await c.req.json();
    const command = String(body?.command || '').trim();
    const locale = ['uz', 'ru', 'en'].includes(body?.locale) ? body.locale : (['uz', 'ru', 'en'].includes(me.language) ? me.language : 'uz');
    if (!command || command.length > 200) {
      return c.json({ error: 'Buyruq bo‘sh yoki juda uzun' }, 400);
    }

    const normalized = command.toLowerCase();
    if (normalized === 'status') {
      return c.json({
        message: locale === 'uz'
          ? `Akkaunt holati: Faol\nKeyingi to‘lov: Rejalashtirilmagan`
          : locale === 'ru'
            ? `Статус аккаунта: Активен\nСледующий платеж: Не запланирован`
            : `Account status: Active\nNext payment: No scheduled payment`,
      });
    }

    if (normalized === 'whoami') {
      return c.json({
        message: [
          `Username: ${me.username}`,
          `Fuzz Login: ${me.fuzz_login || 'Not set'}`,
          `Role: ${me.custom_role_name || me.role}`,
          `Telegram ID: ${me.telegram_id || 'Not linked'}`,
          `Email: ${me.email || 'Not set'}`,
        ].join('\n'),
      });
    }

    if (normalized.startsWith('gift game ') || normalized.startsWith('gift card ')) {
      try {
        const gameGift = command.match(/^gift\s+game\s+(\S+)\s+(.+)$/i);
        if (gameGift) {
          let gameSelector = gameGift[2].trim();
          if (
            (gameSelector.startsWith('"') && gameSelector.endsWith('"'))
            || (gameSelector.startsWith("'") && gameSelector.endsWith("'"))
          ) {
            gameSelector = gameSelector.slice(1, -1);
          }
          const result = await transferGame(c.env.DB, me.id, gameGift[1], gameSelector);
          await publishRealtimeEvents(c.env, me.id, ['account.updated', 'library.updated']);
          if (result.recipientId) {
            await publishRealtimeEvent(c.env, result.recipientId, 'library.updated');
          }
          return c.json({ message: `${result.gameTitle} o‘yini ${result.recipientUsername} ga o‘tkazildi.` });
        }

        const cardGift = command.match(/^gift\s+card\s+(\S+)\s+(\d+(?:\.\d+)?)$/i);
        if (cardGift) {
          const result = await transferGiftCard(c.env.DB, me.id, cardGift[1], cardGift[2]);
          await publishRealtimeEvent(c.env, me.id, 'account.updated');
          if (result.recipientId) {
            await publishRealtimeEvent(c.env, result.recipientId, 'account.updated');
          }
          return c.json({ message: `$${result.amount} ${result.recipientUsername} ga yuborildi.` });
        }
        return c.json({ error: 'Ishlatish: gift game <Fuzz Login> "<o‘yin nomi>" | gift card <Fuzz Login> <miqdor>' }, 400);
      } catch (error) {
        return giftErrorResponse(c, error);
      }
    }

    if (normalized === 'gift' || normalized.startsWith('gift ')) {
      return c.json({ error: 'Ishlatish: gift game <Fuzz Login> "<o‘yin nomi>" | gift card <Fuzz Login> <miqdor>' }, 400);
    }

    if (normalized === 'purchases') {
      const result = await c.env.DB.prepare(
        'SELECT amount_usd, stars_paid, created_at FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 5'
      ).bind(me.id).all();
      return c.json({ message: formatPurchaseHistory(result.results || []) });
    }

    if (normalized === 'refill card') {
      const cards = getConsoleCards(c.env).map((card) => ({
        label: card.label,
        number: card.number,
        holder: card.holder || null,
        last4: card.number.replace(/\D/g, '').slice(-4),
      }));
      if (!cards.length) {
        return c.json({ error: 'Карталар созланмаган. Cloudflare Worker variables’ни текширинг.' }, 503);
      }
      return c.json({
        type: 'cards',
        cards,
        message: 'Картага пул ўтказинг, сўнг карта охирги 4 рақами ва суммани юборинг: XXXX 50000. Бекор қилиш учун Cancel.',
      });
    }

    const starsMatch = normalized.match(/^refill\s+stars\s+(\d+)$/);
    if (starsMatch) {
      const starsAmount = Number(starsMatch[1]);
      if (!Number.isSafeInteger(starsAmount) || starsAmount < 1 || starsAmount > 100000) {
        return c.json({ error: 'Stars миқдори 1 дан 100000 гача бутун сон бўлиши керак.' }, 400);
      }
      if (!me.telegram_id) {
        return c.json({ error: 'Telegram аккаунтингиз уланмаган. Аввал профилда Telegram ID ни уланг.' }, 400);
      }
      if (!c.env.BOT_TOKEN) {
        return c.json({ error: 'Telegram тўлов боти созланмаган.' }, 503);
      }

      const configuredRate = await c.env.DB.prepare(
        'SELECT amount_usd FROM stars_rates WHERE stars_amount = ? ORDER BY created_at DESC LIMIT 1'
      ).bind(starsAmount).first();
      const amountUsd = configuredRate
        ? Number(configuredRate.amount_usd)
        : Math.round((starsAmount / 10) * 100) / 100;
      if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
        return c.json({ error: 'Stars курси нотўғри созланган.' }, 500);
      }

      const invoiceResponse = await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/createInvoiceLink`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `Fuzz баланс +$${amountUsd}`,
          description: `Балансни ${starsAmount} Telegram Stars билан тўлдириш`,
          payload: `stars_pay|${me.telegram_id}|${amountUsd}`,
          provider_token: '',
          currency: 'XTR',
          prices: [{ label: `${starsAmount} Telegram Stars`, amount: starsAmount }],
        }),
      });
      const invoiceData = await invoiceResponse.json();
      if (!invoiceResponse.ok || !invoiceData?.ok || typeof invoiceData.result !== 'string') {
        console.error('[console] Telegram invoice link error:', invoiceData?.description || invoiceResponse.status);
        return c.json({ error: 'Telegram тўлов ҳаволасини яратиб бўлмади.' }, 502);
      }

      let deliveryWarning = '';
      try {
        const messageResponse = await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: me.telegram_id,
            text: `${starsAmount}⭐ учун Fuzz баланс тўлов ҳаволаси тайёр. Балансга $${amountUsd} қўшилади.`,
            reply_markup: {
              inline_keyboard: [[{ text: 'Telegram Stars билан тўлаш', url: invoiceData.result }]],
            },
          }),
        });
        const messageData = await messageResponse.json();
        if (!messageResponse.ok || !messageData?.ok) {
          deliveryWarning = 'Bot Telegram’га ҳавола юбора олмади; консольдаги ҳаволадан фойдаланинг.';
        }
      } catch {
        deliveryWarning = 'Bot Telegram’га ҳавола юбора олмади; консольдаги ҳаволадан фойдаланинг.';
      }

      return c.json({
        type: 'invoice',
        url: invoiceData.result,
        message: `${starsAmount}⭐ учун Telegram тўлов ҳаволаси тайёр. Балансга $${amountUsd} қўшилади.`,
        deliveryWarning,
      });
    }

    if (normalized === 'cancel') {
      let requestId = String(body?.requestId || '');
      if (!requestId) {
        const latest = await c.env.DB.prepare(
          "SELECT id FROM payment_requests WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1"
        ).bind(me.id).first();
        requestId = latest?.id || '';
      }
      if (!requestId) return c.json({ error: 'Бекор қилиш учун очиқ тўлов сўрови йўқ.' }, 404);

      const result = await c.env.DB.prepare(
        "DELETE FROM payment_requests WHERE id = ? AND user_id = ? AND status = 'pending'"
      ).bind(requestId, me.id).run();
      if (!result.meta?.changes) {
        return c.json({ error: 'Сўров топилмади ёки аллақачон кўриб чиқилган.' }, 409);
      }
      return c.json({ message: 'Карта орқали тўлов сўрови бекор қилинди.' });
    }

    const cardPaymentMatch = command.match(/^(\d{4})\s+([\d\s]+)$/);
    if (cardPaymentMatch) {
      const cardLast4 = cardPaymentMatch[1];
      const amountUzs = Number(cardPaymentMatch[2].replace(/\s/g, ''));
      if (!Number.isSafeInteger(amountUzs) || amountUzs <= 0) {
        return c.json({ error: 'Сумма UZS да мусбат бутун сон бўлиши керак.' }, 400);
      }

      const matches = getConsoleCards(c.env).filter(
        (card) => card.number.replace(/\D/g, '').endsWith(cardLast4)
      );
      if (matches.length === 0) return c.json({ error: 'Бу охирги 4 рақамга мос карта топилмади.' }, 400);
      if (matches.length > 1) return c.json({ error: 'Карталарнинг охирги 4 рақами бир хил. Админга хабар беринг.' }, 409);

      await ensurePaymentRequestMetadata(c.env.DB);
      const id = crypto.randomUUID();
      await c.env.DB.prepare(
        `INSERT INTO payment_requests
          (id, user_id, amount_uzs, status, payment_method, card_last4, card_label)
         VALUES (?, ?, ?, 'pending', 'card', ?, ?)`
      ).bind(id, me.id, amountUzs, cardLast4, matches[0].label).run();

      return c.json({
        type: 'payment_request',
        requestId: id,
        message: `Тўлов сўрови юборилди: ${amountUzs.toLocaleString()} UZS, ${matches[0].label} •••• ${cardLast4}. Cancel деб ёзиб бекор қилишингиз мумкин.`,
      }, 201);
    }

    return c.json({ error: 'Буйруқ топилмади. Барча буйруқлар учун help деб ёзинг.' }, 400);
  } catch (err) {
    console.error('[console] Command failed:', err);
    return c.json({ error: 'Консол буйруғини бажариб бўлмади.' }, 500);
  }
});

// ==========================================
// USER PAYMENTS (Xaridlar tarixi uchun)
// ==========================================
userApp.post('/realtime/ticket', requireAuth, async (c) => {
  const user = c.get('user');
  if (!c.env.USER_REALTIME_HUB) {
    return c.json({ error: 'Real-time xizmati sozlanmagan' }, 503);
  }

  try {
    const jti = crypto.randomUUID();
    const ticket = await createToken({
      purpose: 'user-realtime',
      user_id: String(user.id),
      jti,
    }, c.env, 60);
    const claims = await verifyToken(ticket, c.env);
    const id = c.env.USER_REALTIME_HUB.idFromName(String(user.id));
    const response = await c.env.USER_REALTIME_HUB.get(id).fetch(
      'https://user-realtime.internal/ticket',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jti, expiresAt: claims.exp * 1000 }),
      },
    );
    if (!response.ok) {
      return c.json({ error: 'Real-time ulanish ruxsatini yaratib bo‘lmadi' }, response.status);
    }
    return c.json({ ticket, expiresAt: claims.exp * 1000 }, 201);
  } catch (error) {
    console.error('[realtime] Could not issue a connection ticket:', error?.message || error);
    return c.json({ error: 'Real-time ulanish ruxsatini yaratib bo‘lmadi' }, 500);
  }
});

userApp.get('/realtime/connect', async (c) => {
  const origin = c.req.header('Origin');
  const allowedOrigins = new Set([
    'https://fuzz-tau.vercel.app',
    'http://localhost:5173',
    'http://localhost:3000',
    'fuzz://app',
  ]);
  if (origin && !allowedOrigins.has(origin)) {
    return c.json({ error: 'Bu origin uchun WebSocket ruxsati yo‘q' }, 403);
  }
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
    return c.json({ error: 'WebSocket upgrade talab qilinadi' }, 426);
  }

  const ticket = new URL(c.req.url).searchParams.get('ticket') || '';
  if (!ticket || ticket.length > 2048) {
    return c.json({ error: 'Ulanish ruxsati noto‘g‘ri yoki muddati tugagan' }, 401);
  }
  let claims;
  try {
    claims = await verifyToken(ticket, c.env);
  } catch {
    return c.json({ error: 'Ulanish ruxsati noto‘g‘ri yoki muddati tugagan' }, 401);
  }
  if (
    claims?.purpose !== 'user-realtime'
    || typeof claims.user_id !== 'string'
    || !/^[0-9a-f-]{36}$/i.test(String(claims.jti || ''))
    || !c.env.USER_REALTIME_HUB
  ) {
    return c.json({ error: 'Real-time ulanishi mavjud emas' }, 404);
  }
  const id = c.env.USER_REALTIME_HUB.idFromName(claims.user_id);
  return c.env.USER_REALTIME_HUB.get(id).fetch(c.req.raw);
});

userApp.route('/reseller', resellerApp);

userApp.get('/users/:userId/payments', requireSelfOrAdmin('userId'), async (c) => {
  try {
    const userId = c.req.param('userId');
    const me = await getAuthUser(c);
    if (me.id !== userId && !isAdminRole(me.role)) return c.json({ error: 'Ruxsat yo\'q' }, 403);

    await ensurePaymentReceiptSchema(c.env.DB);
    const payments = await c.env.DB.prepare(
      `SELECT id, amount_usd, amount_uzs, stars_paid, payment_method,
        card_last4, payment_request_id, receipt_number, created_at
       FROM payments WHERE user_id = ? ORDER BY created_at DESC`
    ).bind(userId).all();

    return c.json({ payments: payments.results || [] });
  } catch (err) {
    return c.json({ error: 'Xato: ' + err.message }, 500);
  }
});

export default userApp;