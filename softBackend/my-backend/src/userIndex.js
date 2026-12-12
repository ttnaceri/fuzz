import { Hono } from 'hono';
import { getAuthUser, requireAuth, requireSelfOrAdmin, isAdminRole } from './middleware/auth.js';
import { checkoutGames, CheckoutError } from './utils/gameCheckout.js';
import { formatPurchaseHistory } from './utils/consoleCommands.js';
import {
  getConsoleLocale,
  getConsoleMessages,
  localizeGiftError,
} from './utils/consoleLocalization.js';
import { PromoCodeError, redeemPromoCode, validatePromoCode } from './utils/promoCodes.js';
import { GiftTransferError, transferGame, transferGiftCard } from './utils/gifts.js';
import { ensureFirstPasswordTable } from './utils/firstPasswordSetup.js';
import { ensureFuzzLoginSchema, isValidFuzzLogin } from './utils/fuzzLogin.js';
import { ensureGameArchiveUrlColumn } from './utils/gameMetadata.js';
import { resolveGameId } from './utils/gameIds.js';
import { ensureMultiplayerBackendTable, parseAllowedOrigins } from './utils/multiplayerBackends.js';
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
import {
  ACTIVE_GAME_TTL_MS,
  ensureGameEngagementSchema,
  isValidGameSessionId,
  validateGameResultInput,
} from './utils/gameEngagement.js';

const userApp = new Hono();

userApp.use('/users/:userId/*', requireSelfOrAdmin('userId'));
async function requireSecurityCooldown(c, next) {
  const user = c.get('user');
  const state = await c.env.DB.prepare('SELECT security_restricted_until FROM users WHERE id = ?')
    .bind(user.id).first();
  const restrictedUntil = Number(state?.security_restricted_until || 0);
  if (restrictedUntil > Date.now()) {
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
userApp.use('/games/:id/sessions/*', requireAuth);
userApp.use('/games/:id/results', requireAuth);
userApp.use('/account/game-notes/*', requireAuth);
userApp.use('/gifts/*', requireAuth, requireSecurityCooldown);
userApp.use('/payment-request', requireAuth, requireSecurityCooldown);
userApp.use('/auth/fuzz-login', requireAuth);
userApp.use('/account/api-resale', requireAuth, requireSecurityCooldown);
userApp.use('/account/api-resale/*', requireAuth, requireSecurityCooldown);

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
    'SELECT id, game_id, max_players, status, allowed_origins FROM multiplayer_backends WHERE game_id = ?'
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

userApp.get('/users/:userId/library', async (c) => {
  try {
    await ensureGameArchiveUrlColumn(c.env.DB);
    const library = await c.env.DB.prepare(`
      SELECT g.* FROM games g
      JOIN user_library ul ON g.id = ul.game_id
      WHERE ul.user_id = ?
    `).bind(c.req.param('userId')).all();
    return c.json({ games: (library.results || []).map(stripUrl) });
  } catch (err) { return c.json({ games: [] }); }
});

// O'yin sotib olinganligini tekshirish
userApp.get('/users/:userId/owns/:gameId', async (c) => {
  try {
    const gameId = await resolveGameId(c.env.DB, c.req.param('gameId'));
    const owned = await c.env.DB.prepare(
      'SELECT * FROM user_library WHERE user_id = ? AND game_id = ?'
    ).bind(c.req.param('userId'), gameId).first();
    return c.json({ owned: !!owned });
  } catch (err) { return c.json({ owned: false }); }
});

userApp.post('/gifts/game', async (c) => {
  try {
    const sender = c.get('user');
    const { recipient, gameId } = await c.req.json();
    const result = await transferGame(c.env.DB, sender.id, recipient, gameId);
    return c.json({
      message: `${result.gameTitle} o‘yini ${result.recipientUsername} foydalanuvchisiga yuborildi.`,
      ...result,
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
    return c.json({
      message: `$${result.amount} ${result.recipientUsername} foydalanuvchisiga muvaffaqiyatli yuborildi.`,
      ...result,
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

    return c.json({ success: true, username: username.trim() });
  } catch (err) {
    return c.json({ error: 'Xato: ' + err.message }, 500);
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
    await ensureGameEngagementSchema(c.env.DB);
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
      c.env.DB.prepare('DELETE FROM game_results WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM active_game_sessions WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM telegram_note_rate_limits WHERE user_id = ?').bind(userId),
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
userApp.get('/users/:userId/wishlist', async (c) => {
  try {
    await ensureGameArchiveUrlColumn(c.env.DB);
    const wishlist = await c.env.DB.prepare(`
      SELECT g.* FROM games g
      JOIN user_wishlist uw ON g.id = uw.game_id
      WHERE uw.user_id = ?
    `).bind(c.req.param('userId')).all();
    return c.json({ games: (wishlist.results || []).map(stripUrl) });
  } catch (err) { return c.json({ games: [] }); }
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

userApp.post('/games/:id/sessions/heartbeat', async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'JSON ma’lumotlari noto‘g‘ri' }, 400);
    }
    if (!isValidGameSessionId(body?.sessionId)) {
      return c.json({ error: 'O‘yin sessiyasi ID noto‘g‘ri' }, 400);
    }

    const gameId = await resolveGameId(c.env.DB, c.req.param('id'));
    const game = await c.env.DB.prepare(
      'SELECT id, price, discount FROM games WHERE id = ?'
    ).bind(gameId).first();
    if (!game) return c.json({ error: 'O‘yin topilmadi' }, 404);
    const isFree = !(Number(game.price) > 0) || Number(game.discount) >= 100;
    if (!isFree && !isAdminRole(user.role)) {
      const owned = await c.env.DB.prepare(
        'SELECT id FROM user_library WHERE user_id = ? AND game_id = ?'
      ).bind(user.id, gameId).first();
      if (!owned) return c.json({ error: 'Bu o‘yinni avval sotib oling' }, 403);
    }

    await ensureGameEngagementSchema(c.env.DB);
    const now = Date.now();
    const result = await c.env.DB.prepare(`
      INSERT INTO active_game_sessions (session_id, user_id, game_id, first_seen_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET last_seen_at = excluded.last_seen_at
      WHERE active_game_sessions.user_id = excluded.user_id
        AND active_game_sessions.game_id = excluded.game_id
    `).bind(body.sessionId, user.id, gameId, now, now).run();
    if (result?.meta?.changes !== 1) {
      return c.json({ error: 'O‘yin sessiyasi boshqa foydalanuvchiga tegishli' }, 409);
    }
    return c.json({ success: true, expiresInSeconds: Math.floor(ACTIVE_GAME_TTL_MS / 1000) });
  } catch (error) {
    console.error('[game-session] Heartbeat failed:', error?.message || error);
    return c.json({ error: 'O‘yin sessiyasini yangilab bo‘lmadi' }, 500);
  }
});

userApp.delete('/games/:id/sessions/:sessionId', async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    const sessionId = c.req.param('sessionId');
    if (!isValidGameSessionId(sessionId)) return c.json({ error: 'O‘yin sessiyasi ID noto‘g‘ri' }, 400);
    const gameId = await resolveGameId(c.env.DB, c.req.param('id'));
    await ensureGameEngagementSchema(c.env.DB);
    await c.env.DB.prepare(`
      DELETE FROM active_game_sessions
      WHERE session_id = ? AND user_id = ? AND game_id = ?
    `).bind(sessionId, user.id, gameId).run();
    return c.json({ success: true });
  } catch (error) {
    console.error('[game-session] Could not close session:', error?.message || error);
    return c.json({ error: 'O‘yin sessiyasini yopib bo‘lmadi' }, 500);
  }
});

userApp.post('/games/:id/results', async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'JSON ma’lumotlari noto‘g‘ri' }, 400);
    }
    const validated = validateGameResultInput(body);
    if (validated.error) return c.json({ error: validated.error }, 400);

    const gameId = await resolveGameId(c.env.DB, c.req.param('id'));
    const game = await c.env.DB.prepare(
      'SELECT id, price, discount FROM games WHERE id = ?'
    ).bind(gameId).first();
    if (!game) return c.json({ error: 'O‘yin topilmadi' }, 404);
    const isFree = !(Number(game.price) > 0) || Number(game.discount) >= 100;
    if (!isFree && !isAdminRole(user.role)) {
      const owned = await c.env.DB.prepare(
        'SELECT id FROM user_library WHERE user_id = ? AND game_id = ?'
      ).bind(user.id, gameId).first();
      if (!owned) return c.json({ error: 'Bu o‘yinni avval sotib oling' }, 403);
    }

    await ensureGameEngagementSchema(c.env.DB);
    const { resultId, score, outcome, durationSeconds, detailsJson } = validated.value;
    const inserted = await c.env.DB.prepare(`
      INSERT INTO game_results
        (result_id, user_id, game_id, score, outcome, duration_seconds, details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, game_id, result_id) DO NOTHING
    `).bind(
      resultId, user.id, gameId, score, outcome, durationSeconds, detailsJson, Date.now(),
    ).run();
    return c.json({ success: true, duplicate: inserted?.meta?.changes !== 1 }, 201);
  } catch (error) {
    console.error('[game-result] Could not save result:', error?.message || error);
    return c.json({ error: 'O‘yin natijasini saqlab bo‘lmadi' }, 500);
  }
});

userApp.post('/account/game-notes/telegram', async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    if (!user.telegram_id) {
      return c.json({ error: 'Telegram akkauntingiz Fuzz profiliga ulanmagan' }, 400);
    }
    if (!c.env.BOT_TOKEN) return c.json({ error: 'Telegram boti sozlanmagan' }, 503);

    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'JSON ma’lumotlari noto‘g‘ri' }, 400);
    }
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 3500) {
      return c.json({ error: 'Eslatma 1–3500 belgi bo‘lishi kerak' }, 400);
    }

    await ensureGameEngagementSchema(c.env.DB);
    const now = Date.now();
    const rateLimit = await c.env.DB.prepare(`
      INSERT INTO telegram_note_rate_limits (user_id, last_sent_at)
      VALUES (?, ?)
      ON CONFLICT(user_id) DO UPDATE SET last_sent_at = excluded.last_sent_at
      WHERE telegram_note_rate_limits.last_sent_at <= ?
    `).bind(user.id, now, now - 10_000).run();
    if (rateLimit?.meta?.changes !== 1) {
      return c.json({ error: 'Telegram xabar yuborish uchun biroz kuting' }, 429);
    }

    let telegramResponse;
    try {
      const response = await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: user.telegram_id, text }),
      });
      telegramResponse = await response.json();
      if (!response.ok || !telegramResponse?.ok) {
        const chatNotStarted = /chat not found|bot can't initiate conversation/i
          .test(String(telegramResponse?.description || ''));
        return c.json({
          error: chatNotStarted
            ? 'Telegram’da Fuzz botiga /start yuboring, keyin qayta urinib ko‘ring'
            : 'Telegram xabarni yetkazmadi. Keyinroq qayta urinib ko‘ring',
        }, 502);
      }
    } catch (error) {
      console.error('[game-note] Telegram delivery failed:', error?.message || error);
      return c.json({ error: 'Telegram xabarni yetkazib bo‘lmadi' }, 502);
    }
    return c.json({ success: true });
  } catch (error) {
    console.error('[game-note] Could not deliver note:', error?.message || error);
    return c.json({ error: 'Eslatmani Telegram’ga yuborib bo‘lmadi' }, 500);
  }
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

userApp.post('/games/:id/multiplayer/rooms', async (c) => {
  try {
    const context = await getMultiplayerContext(c, c.req.param('id'));
    if (context.response) return context.response;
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
  } catch (err) { return c.json({ games: [] }); }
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
  } catch (err) { return c.json({ games: [] }); }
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
  } catch (err) { return c.json({ companies: [] }); }
});

userApp.get('/events', async (c) => {
  try {
    await c.env.DB.prepare('DELETE FROM events WHERE end_date < CURRENT_TIMESTAMP').run();
    const events = await c.env.DB.prepare('SELECT * FROM events').all();
    return c.json({ events: events.results || [] });
  } catch (err) { return c.json({ events: [] }); }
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
  } catch (err) { return c.json({ games: [] }); }
});

userApp.get('/bundles', async (c) => {
  try {
    const bundles = await c.env.DB.prepare('SELECT * FROM bundles').all();
    return c.json({ bundles: bundles.results || [] });
  } catch (err) { return c.json({ bundles: [] }); }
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
  let language = 'uz';
  try {
    const me = await getAuthUser(c);
    if (!me) return c.json({ error: 'Avtorizatsiya kerak' }, 401);

    const body = await c.req.json();
    const command = String(body?.command || '').trim();
    language = getConsoleLocale(body?.language, me.language);
    const text = getConsoleMessages(language);
    if (!command || command.length > 200) {
      return c.json({ error: text.invalidCommand }, 400);
    }

    const normalized = command.toLowerCase();
    if (normalized === 'status') {
      return c.json({ message: text.status });
    }

    if (normalized === 'whoami') {
      return c.json({
        message: [
          `${text.username}: ${me.username}`,
          `${text.fuzzLogin}: ${me.fuzz_login || text.notSet}`,
          `${text.role}: ${me.custom_role_name || me.role}`,
          `${text.telegramId}: ${me.telegram_id || text.notLinked}`,
          `${text.email}: ${me.email || text.notSet}`,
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
          return c.json({ message: text.giftGameSuccess(result.gameTitle, result.recipientUsername) });
        }

        const cardGift = command.match(/^gift\s+card\s+(\S+)\s+(\d+(?:\.\d+)?)$/i);
        if (cardGift) {
          const result = await transferGiftCard(c.env.DB, me.id, cardGift[1], cardGift[2]);
          return c.json({ message: text.giftCardSuccess(result.amount, result.recipientUsername) });
        }
        return c.json({ error: text.giftUsage }, 400);
      } catch (error) {
        if (error instanceof GiftTransferError) {
          return c.json({ error: localizeGiftError(error.message, language) }, error.status);
        }
        console.error('[console] Gift command failed:', error?.message || error);
        return c.json({ error: text.commandFailed }, 500);
      }
    }

    if (normalized === 'gift' || normalized.startsWith('gift ')) {
      return c.json({ error: text.giftUsage }, 400);
    }

    if (normalized === 'purchases') {
      const result = await c.env.DB.prepare(
        'SELECT amount_usd, stars_paid, created_at FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 5'
      ).bind(me.id).all();
      return c.json({ message: formatPurchaseHistory(result.results || [], language) });
    }

    if (normalized === 'refill card') {
      const cards = getConsoleCards(c.env).map((card) => ({
        label: card.label,
        number: card.number,
        holder: card.holder || null,
        last4: card.number.replace(/\D/g, '').slice(-4),
      }));
      if (!cards.length) {
        return c.json({ error: text.cardsMissing }, 503);
      }
      return c.json({
        type: 'cards',
        cards,
        message: text.cardGuide,
      });
    }

    const starsMatch = normalized.match(/^refill\s+stars\s+(\d+)$/);
    if (starsMatch) {
      const starsAmount = Number(starsMatch[1]);
      if (!Number.isSafeInteger(starsAmount) || starsAmount < 1 || starsAmount > 100000) {
        return c.json({ error: text.starsInvalid }, 400);
      }
      if (!me.telegram_id) {
        return c.json({ error: text.telegramRequired }, 400);
      }
      if (!c.env.BOT_TOKEN) {
        return c.json({ error: text.botMissing }, 503);
      }

      const configuredRate = await c.env.DB.prepare(
        'SELECT amount_usd FROM stars_rates WHERE stars_amount = ? ORDER BY created_at DESC LIMIT 1'
      ).bind(starsAmount).first();
      const amountUsd = configuredRate
        ? Number(configuredRate.amount_usd)
        : Math.round((starsAmount / 10) * 100) / 100;
      if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
        return c.json({ error: text.starsRateInvalid }, 500);
      }

      const invoiceResponse = await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/createInvoiceLink`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `Fuzz баланс +$${amountUsd}`,
          description: text.invoiceMessage(starsAmount, amountUsd),
          payload: `stars_pay|${me.telegram_id}|${amountUsd}`,
          provider_token: '',
          currency: 'XTR',
          prices: [{ label: `${starsAmount} Telegram Stars`, amount: starsAmount }],
        }),
      });
      const invoiceData = await invoiceResponse.json();
      if (!invoiceResponse.ok || !invoiceData?.ok || typeof invoiceData.result !== 'string') {
        console.error('[console] Telegram invoice link error:', invoiceData?.description || invoiceResponse.status);
        return c.json({ error: text.invoiceFailed }, 502);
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
          deliveryWarning = text.deliveryWarning;
        }
      } catch {
        deliveryWarning = text.deliveryWarning;
      }

      return c.json({
        type: 'invoice',
        url: invoiceData.result,
        message: text.invoiceMessage(starsAmount, amountUsd),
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
      if (!requestId) return c.json({ error: text.cancelNone }, 404);

      const result = await c.env.DB.prepare(
        "DELETE FROM payment_requests WHERE id = ? AND user_id = ? AND status = 'pending'"
      ).bind(requestId, me.id).run();
      if (!result.meta?.changes) {
        return c.json({ error: text.cancelConflict }, 409);
      }
      return c.json({ message: text.cancelSuccess });
    }

    const cardPaymentMatch = command.match(/^(\d{4})\s+([\d\s]+)$/);
    if (cardPaymentMatch) {
      const cardLast4 = cardPaymentMatch[1];
      const amountUzs = Number(cardPaymentMatch[2].replace(/\s/g, ''));
      if (!Number.isSafeInteger(amountUzs) || amountUzs <= 0) {
        return c.json({ error: text.amountInvalid }, 400);
      }

      const matches = getConsoleCards(c.env).filter(
        (card) => card.number.replace(/\D/g, '').endsWith(cardLast4)
      );
      if (matches.length === 0) return c.json({ error: text.cardNotFound }, 400);
      if (matches.length > 1) return c.json({ error: text.cardAmbiguous }, 409);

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
        message: text.paymentRequestSent(amountUzs.toLocaleString(language), matches[0].label, cardLast4),
      }, 201);
    }

    return c.json({ error: text.unknownCommand }, 400);
  } catch (err) {
    console.error('[console] Command failed:', err);
    return c.json({ error: getConsoleMessages(language).commandFailed }, 500);
  }
});

// ==========================================
// USER PAYMENTS (Xaridlar tarixi uchun)
// ==========================================
userApp.get('/users/:userId/payments', async (c) => {
  try {
    const userId = c.req.param('userId');
    const me = await getAuthUser(c);
    if (me.id !== userId && !isAdminRole(me.role)) return c.json({ error: 'Ruxsat yo\'q' }, 403);

    const payments = await c.env.DB.prepare(
      'SELECT id, amount_usd, stars_paid, created_at FROM payments WHERE user_id = ? ORDER BY created_at DESC'
    ).bind(userId).all();

    return c.json({ payments: payments.results || [] });
  } catch (err) {
    return c.json({ error: 'Xato: ' + err.message }, 500);
  }
});

export default userApp;