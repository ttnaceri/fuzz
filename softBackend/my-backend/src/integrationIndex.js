import { Hono } from 'hono';
import { authorizeApiKey } from './utils/apiKeys.js';
import { ensurePromoCodeTables, normalizePromoCode } from './utils/promoCodes.js';
import { resolveGameId } from './utils/gameIds.js';
import { ensureApiResaleSchema, API_RESALE_CONTRACT_VERSION } from './utils/apiResale.js';
import { ensureFuzzSecureSchema, restoreExpiredUserBan } from './utils/fuzzSecure.js';
import { isSecurityCooldownActive } from './utils/securityCooldown.js';
import { publishRealtimeEvent } from './utils/realtimeEvents.js';
import { isAdminRole } from './middleware/auth.js';
import {
  authenticateResellerApiKey,
  centsToUsd,
  ensureResellerSchema,
  refundResellerOrder,
  ResellerProviderAdapter,
} from './utils/reseller.js';
import { createResellerOrder } from './resellerIndex.js';

const integrationApp = new Hono();
const RESELLER_API_PAGE_SIZE = 100;

async function authorizeResellerApi(c) {
  const authorization = await authenticateResellerApiKey(c);
  if (authorization.response) return { response: authorization.response };

  const account = await c.env.DB.prepare(`
    SELECT id, user_id, status FROM reseller_accounts WHERE id = ?
  `).bind(authorization.accountId).first();
  if (!account || account.status !== 'approved') {
    return { response: c.json({ error: 'Reseller hisob faol emas' }, 403) };
  }
  await ensureFuzzSecureSchema(c.env.DB);
  const owner = await c.env.DB.prepare(`
    SELECT id, role, ban_reason, ban_expires_at, ban_previous_role, ban_previous_role_id,
      security_restricted_until
    FROM users WHERE id = ?
  `).bind(account.user_id).first();
  if (!owner) return { response: c.json({ error: 'Reseller egasi topilmadi' }, 403) };
  const banState = await restoreExpiredUserBan(c.env.DB, owner);
  if (!banState || banState.role === 'banned') {
    return { response: c.json({ error: 'Reseller egasining akkaunti cheklangan' }, 403) };
  }
  if (!isAdminRole(banState.role) && isSecurityCooldownActive(banState)) {
    return { response: c.json({ error: 'Reseller pul amallari vaqtincha cheklangan' }, 423) };
  }
  c.set('user', { id: account.user_id });
  return { account, ownerUserId: account.user_id };
}

async function authorize(c, scope) {
  const result = await authorizeApiKey(c.env.DB, c.req.header('X-API-Key'), scope);
  if (!result.ok) return c.json({ error: result.error }, result.status);
  return null;
}

async function authorizeWalletTransfer(c) {
  const result = await authorizeApiKey(c.env.DB, c.req.header('X-API-Key'), 'wallet:transfer');
  if (!result.ok) return { response: c.json({ error: result.error }, result.status) };
  if (!result.ownerUserId) {
    return { response: c.json({ error: 'Bu API kalit wallet resale uchun ro‘yxatdan o‘tmagan' }, 403) };
  }

  await ensureApiResaleSchema(c.env.DB);
  await ensureFuzzSecureSchema(c.env.DB);
  const [user, contract, subscription] = await Promise.all([
    c.env.DB.prepare(`
      SELECT id, role, ban_reason, ban_expires_at, ban_previous_role, ban_previous_role_id,
        security_restricted_until
      FROM users WHERE id = ?
    `).bind(result.ownerUserId).first(),
    c.env.DB.prepare(`
      SELECT contract_version FROM api_resale_contracts WHERE user_id = ?
    `).bind(result.ownerUserId).first(),
    c.env.DB.prepare(`
      SELECT expires_at FROM api_resale_subscriptions WHERE user_id = ?
    `).bind(result.ownerUserId).first(),
  ]);
  if (!user) return { response: c.json({ error: 'API egasi topilmadi' }, 403) };
  const banState = await restoreExpiredUserBan(c.env.DB, user);
  if (!banState || banState.role === 'banned') {
    return { response: c.json({ error: 'API egasining akkaunti cheklangan' }, 403) };
  }
  if (isSecurityCooldownActive(user)) {
    return { response: c.json({ error: 'API egasining pul o‘tkazmalari vaqtincha cheklangan' }, 423) };
  }
  if (contract?.contract_version !== API_RESALE_CONTRACT_VERSION) {
    return { response: c.json({ error: 'API resale shartnomasi qabul qilinmagan' }, 403) };
  }
  if (!subscription || new Date(subscription.expires_at).getTime() <= Date.now()) {
    return { response: c.json({ error: 'API resale rejasining muddati tugagan' }, 403) };
  }
  return { ownerUserId: result.ownerUserId };
}

integrationApp.get('/games', async (c) => {
  const denied = await authorize(c, 'catalog:read');
  if (denied) return denied;

  try {
    const requestedLimit = Number.parseInt(c.req.query('limit') || '50', 10);
    const requestedOffset = Number.parseInt(c.req.query('offset') || '0', 10);
    const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, requestedLimit)) : 50;
    const offset = Number.isFinite(requestedOffset) ? Math.max(0, requestedOffset) : 0;
    const games = await c.env.DB.prepare(`
      SELECT g.id, g.title, g.price, g.genre, g.image, g.company_id,
        c.name AS company_name, g.discount, g.release_date, g.created_at
      FROM games g
      LEFT JOIN companies c ON c.id = g.company_id
      WHERE g.available = 1
      ORDER BY g.title, g.id
      LIMIT ? OFFSET ?
    `).bind(limit, offset).all();
    return c.json({
      data: games.results || [],
      pagination: { limit, offset },
    });
  } catch (error) {
    console.error('[integration-api] Failed to list games:', error);
    return c.json({ error: 'O‘yinlar katalogini yuklab bo‘lmadi' }, 500);
  }
});

integrationApp.get('/games/:id', async (c) => {
  const denied = await authorize(c, 'catalog:read');
  if (denied) return denied;

  try {
    const gameId = await resolveGameId(c.env.DB, c.req.param('id'));
    const game = await c.env.DB.prepare(`
      SELECT g.id, g.title, g.price, g.genre, g.image, g.company_id,
        c.name AS company_name, g.discount, g.release_date, g.created_at
      FROM games g
      LEFT JOIN companies c ON c.id = g.company_id
      WHERE g.id = ? AND g.available = 1
    `).bind(gameId).first();
    if (!game) return c.json({ error: 'O‘yin topilmadi' }, 404);
    return c.json({ data: game });
  } catch (error) {
    console.error('[integration-api] Failed to get game:', error);
    return c.json({ error: 'O‘yin ma’lumotini yuklab bo‘lmadi' }, 500);
  }
});

integrationApp.get('/companies', async (c) => {
  const denied = await authorize(c, 'catalog:read');
  if (denied) return denied;

  try {
    const companies = await c.env.DB.prepare(`
      SELECT id, name, logo, website, description
      FROM companies
      ORDER BY name, id
    `).all();
    return c.json({ data: companies.results || [] });
  } catch (error) {
    console.error('[integration-api] Failed to list companies:', error);
    return c.json({ error: 'Kompaniyalarni yuklab bo‘lmadi' }, 500);
  }
});

integrationApp.post('/promocodes/validate', async (c) => {
  const denied = await authorize(c, 'promocodes:validate');
  if (denied) return denied;

  try {
    await ensurePromoCodeTables(c.env.DB);
    const { code: rawCode } = await c.req.json();
    const code = normalizePromoCode(rawCode);
    if (!code) return c.json({ error: 'Promokod kiriting' }, 400);
    const promo = await c.env.DB.prepare(`
      SELECT p.code, p.discount_percent, p.credit_amount, p.discount_scope, p.game_id,
        CASE WHEN p.has_date_expiry = 1 THEN p.expires_at ELSE NULL END AS expires_at,
        p.max_redemptions,
        (
          SELECT COUNT(*) FROM promo_code_redemptions_v2 r
          WHERE r.promo_code_id = p.id
        ) AS redemption_count
      FROM promo_codes_v2 p
      WHERE p.code = ?
        AND (p.has_date_expiry = 0 OR datetime(p.expires_at) > CURRENT_TIMESTAMP)
    `).bind(code).first();
    if (!promo) return c.json({ valid: false, error: 'Promokod noto‘g‘ri yoki muddati tugagan' }, 404);
    if (
      promo.max_redemptions != null
      && Number(promo.redemption_count) >= Number(promo.max_redemptions)
    ) {
      return c.json({ valid: false, error: 'Bu promokoddan foydalanish limiti tugagan' }, 409);
    }
    return c.json({
      valid: true,
      data: {
        ...promo,
        discount_percent: promo.discount_percent == null ? null : Number(promo.discount_percent),
        credit_amount: Number(promo.credit_amount),
        max_redemptions: promo.max_redemptions == null ? null : Number(promo.max_redemptions),
        redemption_count: Number(promo.redemption_count),
      },
    });
  } catch (error) {
    console.error('[integration-api] Failed to validate promo code:', error);
    return c.json({ error: 'Promokodni tekshirib bo‘lmadi' }, 500);
  }
});

integrationApp.post('/wallet/transfers', async (c) => {
  const authorization = await authorizeWalletTransfer(c);
  if (authorization.response) return authorization.response;

  const idempotencyKey = c.req.header('X-Idempotency-Key') || '';
  if (!/^[a-zA-Z0-9._:-]{8,128}$/.test(idempotencyKey)) {
    return c.json({ error: 'X-Idempotency-Key header talab qilinadi (8–128 ta belgi)' }, 400);
  }

  try {
    const ownerId = authorization.ownerUserId;
    const existing = await c.env.DB.prepare(`
      SELECT transfers.id, transfers.amount_usd, users.fuzz_login
      FROM api_wallet_transfers AS transfers
      JOIN users ON users.id = transfers.recipient_id
      WHERE transfers.sender_id = ? AND transfers.idempotency_key = ?
    `).bind(ownerId, idempotencyKey).first();
    if (existing) {
      return c.json({
        transfer_id: existing.id,
        recipient: existing.fuzz_login,
        amount: Number(existing.amount_usd),
        idempotent_replay: true,
      });
    }

    const body = await c.req.json();
    const recipientLogin = typeof body.recipient === 'string' ? body.recipient.trim() : '';
    const amount = Number(body.amount);
    const cents = Math.round(amount * 100);
    if (!recipientLogin || !Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(cents)
      || Math.abs(amount * 100 - cents) > 1e-8) {
      return c.json({ error: 'Qabul qiluvchi Fuzz Login va 0 dan katta, 2 kasrli miqdor kiriting' }, 400);
    }

    await ensureFuzzSecureSchema(c.env.DB);
    const recipient = await c.env.DB.prepare(`
      SELECT id, fuzz_login, role, ban_reason, ban_expires_at, ban_previous_role, ban_previous_role_id
      FROM users WHERE fuzz_login = ? COLLATE NOCASE
    `).bind(recipientLogin).first();
    if (!recipient) return c.json({ error: 'Qabul qiluvchi Fuzz Login topilmadi' }, 404);
    if (recipient.id === ownerId) return c.json({ error: 'O‘zingizga pul o‘tkaza olmaysiz' }, 400);
    const recipientBan = await restoreExpiredUserBan(c.env.DB, recipient);
    if (!recipientBan || recipientBan.role === 'banned') {
      return c.json({ error: 'Qabul qiluvchining akkaunti cheklangan' }, 403);
    }

    const transferId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE users SET balance = ROUND(COALESCE(balance, 0) - ?, 2)
        WHERE id = ? AND balance >= ?
          AND EXISTS (SELECT 1 FROM users WHERE id = ?)
      `).bind(cents / 100, ownerId, cents / 100, recipient.id),
      c.env.DB.prepare(`
        INSERT INTO api_wallet_transfers (
          id, sender_id, recipient_id, amount_usd, idempotency_key, created_at
        )
        SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1
      `).bind(transferId, ownerId, recipient.id, cents / 100, idempotencyKey, createdAt),
      c.env.DB.prepare(`
        UPDATE users SET balance = ROUND(COALESCE(balance, 0) + ?, 2)
        WHERE id = ? AND EXISTS (
          SELECT 1 FROM api_wallet_transfers WHERE id = ?
        )
      `).bind(cents / 100, recipient.id, transferId),
    ]);
    if (results[0]?.meta?.changes !== 1) {
      const replay = await c.env.DB.prepare(`
        SELECT transfers.id, transfers.amount_usd, users.fuzz_login
        FROM api_wallet_transfers AS transfers
        JOIN users ON users.id = transfers.recipient_id
        WHERE transfers.sender_id = ? AND transfers.idempotency_key = ?
      `).bind(ownerId, idempotencyKey).first();
      if (replay) {
        return c.json({
          transfer_id: replay.id,
          recipient: replay.fuzz_login,
          amount: Number(replay.amount_usd),
          idempotent_replay: true,
        });
      }
      return c.json({ error: 'Balansingizda mablag‘ yetarli emas' }, 402);
    }
    if (results[1]?.meta?.changes !== 1 || results[2]?.meta?.changes !== 1) {
      console.error('[integration-api] Wallet transfer batch did not fully apply:', {
        transferId,
        changes: results.map((result) => result?.meta?.changes),
      });
      return c.json({ error: 'Pul o‘tkazmasi yakunlanmadi' }, 500);
    }
    await Promise.all([
      publishRealtimeEvent(c.env, ownerId, 'account.updated'),
      publishRealtimeEvent(c.env, recipient.id, 'account.updated'),
    ]);
    return c.json({
      transfer_id: transferId,
      recipient: recipient.fuzz_login,
      amount: cents / 100,
      idempotent_replay: false,
    }, 201);
  } catch (error) {
    if (/UNIQUE constraint failed: api_wallet_transfers\.sender_id, api_wallet_transfers\.idempotency_key/i.test(String(error?.message || error))) {
      const replay = await c.env.DB.prepare(`
        SELECT transfers.id, transfers.amount_usd, users.fuzz_login
        FROM api_wallet_transfers AS transfers
        JOIN users ON users.id = transfers.recipient_id
        WHERE transfers.sender_id = ? AND transfers.idempotency_key = ?
      `).bind(authorization.ownerUserId, idempotencyKey).first();
      if (replay) {
        return c.json({
          transfer_id: replay.id,
          recipient: replay.fuzz_login,
          amount: Number(replay.amount_usd),
          idempotent_replay: true,
        });
      }
    }
    console.error('[integration-api] Wallet transfer failed:', error?.message || error);
    return c.json({ error: 'Pul o‘tkazmasini bajarib bo‘lmadi' }, 500);
  }
});

function serializeResellerOrder(order) {
  return {
    id: order.id,
    service_id: order.service_id,
    service_name: order.service_name,
    quantity: Number(order.quantity),
    target: order.target,
    cost_usd: centsToUsd(order.cost_cents),
    retail_usd: centsToUsd(order.retail_cents),
    revenue_usd: centsToUsd(order.revenue_cents),
    profit_usd: centsToUsd(order.profit_cents),
    status: order.status,
    created_at: order.created_at,
    updated_at: order.updated_at,
    completed_at: order.completed_at,
  };
}

integrationApp.get('/reseller/services', async (c) => {
  const authorization = await authorizeResellerApi(c);
  if (authorization.response) return authorization.response;
  try {
    await ensureResellerSchema(c.env.DB);
    const services = await c.env.DB.prepare(`
      SELECT services.id, services.name, services.description, services.min_amount,
        services.max_amount, services.wholesale_price_cents,
        services.suggested_retail_price_cents,
        COALESCE(prices.retail_price_cents, services.suggested_retail_price_cents) AS retail_price_cents
      FROM reseller_services AS services
      LEFT JOIN reseller_service_prices AS prices
        ON prices.service_id = services.id AND prices.account_id = ?
      WHERE services.status = 'active'
      ORDER BY services.name, services.id
      LIMIT ?
    `).bind(authorization.account.id, RESELLER_API_PAGE_SIZE).all();
    return c.json({
      data: (services.results || []).map((service) => ({
        id: service.id,
        name: service.name,
        description: service.description,
        min_amount: Number(service.min_amount),
        max_amount: Number(service.max_amount),
        wholesale_price_usd: centsToUsd(service.wholesale_price_cents),
        suggested_retail_price_usd: centsToUsd(service.suggested_retail_price_cents),
        retail_price_usd: centsToUsd(service.retail_price_cents),
      })),
    });
  } catch (error) {
    console.error('[reseller-api] Could not load services:', error?.message || error);
    return c.json({ error: 'Xizmatlar ro‘yxatini yuklab bo‘lmadi' }, 500);
  }
});

integrationApp.post('/reseller/orders', async (c) => {
  const authorization = await authorizeResellerApi(c);
  if (authorization.response) return authorization.response;
  try {
    await ensureResellerSchema(c.env.DB);
    const body = await c.req.json();
    const result = await createResellerOrder(
      c,
      authorization.account,
      body,
      c.req.header('X-Idempotency-Key') || '',
    );
    return result;
  } catch (error) {
    console.error('[reseller-api] Could not create order:', error?.message || error);
    return c.json({ error: 'Buyurtmani yaratib bo‘lmadi' }, 500);
  }
});

integrationApp.get('/reseller/orders', async (c) => {
  const authorization = await authorizeResellerApi(c);
  if (authorization.response) return authorization.response;
  try {
    await ensureResellerSchema(c.env.DB);
    const orders = await c.env.DB.prepare(`
      SELECT id, service_id, service_name, quantity, target, cost_cents, retail_cents,
        revenue_cents, profit_cents, status, created_at, updated_at, completed_at
      FROM reseller_orders WHERE account_id = ?
      ORDER BY created_at DESC LIMIT ?
    `).bind(authorization.account.id, RESELLER_API_PAGE_SIZE).all();
    return c.json({ data: (orders.results || []).map(serializeResellerOrder) });
  } catch (error) {
    console.error('[reseller-api] Could not list orders:', error?.message || error);
    return c.json({ error: 'Buyurtmalarni yuklab bo‘lmadi' }, 500);
  }
});

integrationApp.get('/reseller/orders/:id', async (c) => {
  const authorization = await authorizeResellerApi(c);
  if (authorization.response) return authorization.response;
  try {
    await ensureResellerSchema(c.env.DB);
    let order = await c.env.DB.prepare(`
      SELECT id, account_id, service_id, service_name, quantity, target, cost_cents, retail_cents,
        revenue_cents, profit_cents, status, provider_order_id, created_at, updated_at, completed_at
      FROM reseller_orders WHERE id = ? AND account_id = ?
    `).bind(c.req.param('id'), authorization.account.id).first();
    if (!order) return c.json({ error: 'Buyurtma topilmadi' }, 404);

    if (['pending', 'processing'].includes(order.status) && order.provider_order_id) {
      const provider = new ResellerProviderAdapter(c.env);
      if (provider.isConfigured()) {
        try {
          const providerState = await provider.getOrder(order.provider_order_id);
          if (providerState.status === 'failed') {
            await refundResellerOrder(c.env.DB, order, authorization.ownerUserId, 'Provider reported order failure');
            await publishRealtimeEvent(c.env, authorization.ownerUserId, 'reseller.updated');
          } else {
            const completedAt = providerState.status === 'completed' ? new Date().toISOString() : null;
            await c.env.DB.prepare(`
              UPDATE reseller_orders SET status = ?, updated_at = ?, completed_at = COALESCE(?, completed_at)
              WHERE id = ? AND account_id = ? AND status IN ('pending', 'processing')
            `).bind(
              providerState.status,
              new Date().toISOString(),
              completedAt,
              order.id,
              authorization.account.id,
            ).run();
            await publishRealtimeEvent(c.env, authorization.ownerUserId, 'reseller.updated');
          }
          order = await c.env.DB.prepare(`
            SELECT id, account_id, service_id, service_name, quantity, target, cost_cents, retail_cents,
              revenue_cents, profit_cents, status, provider_order_id, created_at, updated_at, completed_at
            FROM reseller_orders WHERE id = ? AND account_id = ?
          `).bind(order.id, authorization.account.id).first();
        } catch (error) {
          console.error('[reseller-provider] Could not refresh order state:', {
            orderId: order.id,
            message: error?.message || 'Unknown provider error',
          });
        }
      }
    }

    return c.json({ order: serializeResellerOrder(order) });
  } catch (error) {
    console.error('[reseller-api] Could not load order:', error?.message || error);
    return c.json({ error: 'Buyurtma holatini olib bo‘lmadi' }, 500);
  }
});

export default integrationApp;
