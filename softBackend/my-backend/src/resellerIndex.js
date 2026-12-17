import { Hono } from 'hono';
import { requireAuth } from './middleware/auth.js';
import { isSecurityCooldownActive } from './utils/securityCooldown.js';
import { publishRealtimeEvents } from './utils/realtimeEvents.js';
import {
  centsToUsd,
  createResellerApiKey,
  ensureResellerSchema,
  hashResellerApiKey,
  ResellerProviderAdapter,
  ResellerProviderUnavailableError,
  refundResellerOrder,
  toUsdCents,
} from './utils/reseller.js';

const resellerApp = new Hono();
const IDEMPOTENCY_KEY_PATTERN = /^[a-zA-Z0-9._:-]{8,128}$/;

resellerApp.use('*', requireAuth);

async function requireFinancialClearance(c, next) {
  const user = c.get('user');
  if (user.role !== 'super_admin') {
    const state = await c.env.DB.prepare(
      'SELECT security_restricted_until FROM users WHERE id = ?',
    ).bind(user.id).first();
    if (isSecurityCooldownActive({ ...user, security_restricted_until: state?.security_restricted_until })) {
      return c.json({ error: 'Xavfsizlik sababli moliyaviy amallar vaqtincha cheklangan' }, 423);
    }
  }
  await next();
}

resellerApp.use('/fund', requireFinancialClearance);
resellerApp.use('/orders', requireFinancialClearance);
resellerApp.use('/orders/*', requireFinancialClearance);

async function getAccount(db, userId) {
  return db.prepare(`
    SELECT id, user_id, status, balance_cents, total_spent_cents, created_at, updated_at
    FROM reseller_accounts WHERE user_id = ?
  `).bind(userId).first();
}

function publicAccount(account) {
  if (!account) return null;
  return {
    id: account.id,
    status: account.status,
    balance: centsToUsd(account.balance_cents),
    totalSpent: centsToUsd(account.total_spent_cents),
    createdAt: account.created_at,
    updatedAt: account.updated_at,
  };
}

function publicOrder(order) {
  return {
    id: order.id,
    serviceId: order.service_id,
    serviceName: order.service_name,
    quantity: Number(order.quantity),
    target: order.target,
    cost: centsToUsd(order.cost_cents),
    retail: centsToUsd(order.retail_cents),
    revenue: centsToUsd(order.revenue_cents),
    profit: centsToUsd(order.profit_cents),
    status: order.status,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    completedAt: order.completed_at,
  };
}

function publicService(service) {
  const wholesale = Number(service.wholesale_price_cents);
  const retail = Number(service.retail_price_cents ?? service.suggested_retail_price_cents);
  return {
    id: service.id,
    name: service.name,
    description: service.description,
    minAmount: Number(service.min_amount),
    maxAmount: Number(service.max_amount),
    wholesalePrice: centsToUsd(wholesale),
    suggestedRetailPrice: centsToUsd(service.suggested_retail_price_cents),
    retailPrice: centsToUsd(retail),
    status: service.status,
  };
}

async function getDashboard(db, account) {
  const [services, orders, transactions, apiKey, stats] = await Promise.all([
    db.prepare(`
      SELECT services.*,
        prices.retail_price_cents,
        COALESCE(prices.retail_price_cents, services.suggested_retail_price_cents) AS current_retail_price_cents
      FROM reseller_services AS services
      LEFT JOIN reseller_service_prices AS prices
        ON prices.service_id = services.id AND prices.account_id = ?
      WHERE services.status = 'active'
      ORDER BY services.name, services.id
    `).bind(account.id).all(),
    db.prepare(`
      SELECT id, service_id, service_name, quantity, target, cost_cents, retail_cents,
        revenue_cents, profit_cents, status, created_at, updated_at, completed_at
      FROM reseller_orders WHERE account_id = ?
      ORDER BY created_at DESC LIMIT 100
    `).bind(account.id).all(),
    db.prepare(`
      SELECT id, type, amount_cents, balance_after_cents, reference_id, description, created_at
      FROM reseller_transactions WHERE account_id = ?
      ORDER BY created_at DESC LIMIT 100
    `).bind(account.id).all(),
    db.prepare(`
      SELECT id, key_prefix, status, created_at, last_used_at
      FROM reseller_api_keys WHERE account_id = ? AND status = 'active'
      ORDER BY created_at DESC LIMIT 1
    `).bind(account.id).first(),
    db.prepare(`
      SELECT
        COUNT(*) AS order_count,
        SUM(CASE WHEN status = 'completed' THEN revenue_cents ELSE 0 END) AS revenue_cents,
        SUM(CASE WHEN status = 'completed' THEN cost_cents ELSE 0 END) AS cost_cents,
        SUM(CASE WHEN status = 'completed' THEN profit_cents ELSE 0 END) AS profit_cents,
        SUM(CASE WHEN status = 'completed' AND date(created_at) = date('now')
          THEN profit_cents ELSE 0 END) AS today_profit_cents,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
        SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END) AS refunded_count
      FROM reseller_orders WHERE account_id = ?
    `).bind(account.id).first(),
  ]);
  return {
    services: (services.results || []).map((service) => ({
      ...publicService({
        ...service,
        retail_price_cents: service.current_retail_price_cents,
      }),
    })),
    orders: (orders.results || []).map(publicOrder),
    transactions: (transactions.results || []).map((transaction) => ({
      id: transaction.id,
      type: transaction.type,
      amount: centsToUsd(transaction.amount_cents),
      balanceAfter: centsToUsd(transaction.balance_after_cents),
      referenceId: transaction.reference_id,
      description: transaction.description,
      createdAt: transaction.created_at,
    })),
    apiKey: apiKey ? {
      id: apiKey.id,
      prefix: apiKey.key_prefix,
      status: apiKey.status,
      createdAt: apiKey.created_at,
      lastUsedAt: apiKey.last_used_at,
    } : null,
    stats: {
      orderCount: Number(stats?.order_count || 0),
      revenue: centsToUsd(stats?.revenue_cents),
      cost: centsToUsd(stats?.cost_cents),
      profit: centsToUsd(stats?.profit_cents),
      todayProfit: centsToUsd(stats?.today_profit_cents),
      pendingCount: Number(stats?.pending_count || 0),
      failedCount: Number(stats?.failed_count || 0),
      refundedCount: Number(stats?.refunded_count || 0),
    },
  };
}

async function findOrderByIdempotency(db, accountId, key) {
  return db.prepare(`
    SELECT id, service_id, service_name, quantity, target, cost_cents, retail_cents,
      revenue_cents, profit_cents, status, created_at, updated_at, completed_at
    FROM reseller_orders WHERE account_id = ? AND idempotency_key = ?
  `).bind(accountId, key).first();
}

resellerApp.get('/dashboard', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const account = await getAccount(c.env.DB, c.get('user').id);
    if (!account) return c.json({ account: null, providerAvailable: new ResellerProviderAdapter(c.env).isConfigured() });
    const dashboard = await getDashboard(c.env.DB, account);
    return c.json({
      account: publicAccount(account),
      providerAvailable: new ResellerProviderAdapter(c.env).isConfigured(),
      ...dashboard,
    });
  } catch (error) {
    console.error('[reseller] Could not load dashboard:', error?.message || error);
    return c.json({ error: 'Reseller ma’lumotlarini yuklab bo‘lmadi' }, 500);
  }
});

resellerApp.post('/apply', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const user = c.get('user');
    const accountId = crypto.randomUUID();
    const now = new Date().toISOString();
    const existing = await getAccount(c.env.DB, user.id);
    if (existing?.status === 'rejected') {
      await c.env.DB.batch([
        c.env.DB.prepare(`
          UPDATE reseller_accounts SET status = 'pending', updated_at = ?, reviewed_at = NULL, reviewed_by = NULL
          WHERE id = ? AND status = 'rejected'
        `).bind(now, existing.id),
        c.env.DB.prepare(`
          INSERT INTO reseller_audit_logs (
            id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
          ) SELECT ?, ?, ?, 'account.reapplied', 'account', ?, '{}', ? WHERE changes() = 1
        `).bind(crypto.randomUUID(), String(user.id), existing.id, existing.id, now),
      ]);
    } else if (!existing) {
      await c.env.DB.batch([
        c.env.DB.prepare(`
          INSERT INTO reseller_accounts (id, user_id, status, created_at, updated_at)
          VALUES (?, ?, 'pending', ?, ?)
        `).bind(accountId, String(user.id), now, now),
        c.env.DB.prepare(`
          INSERT INTO reseller_audit_logs (
            id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
          ) VALUES (?, ?, ?, 'account.applied', 'account', ?, '{}', ?)
        `).bind(crypto.randomUUID(), String(user.id), accountId, accountId, now),
      ]);
    }
    const account = await getAccount(c.env.DB, user.id);
    return c.json({ account: publicAccount(account) }, existing ? 200 : 201);
  } catch (error) {
    console.error('[reseller] Could not submit application:', error?.message || error);
    return c.json({ error: 'Reseller arizasini yuborib bo‘lmadi' }, 500);
  }
});

resellerApp.post('/fund', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const user = c.get('user');
    const account = await getAccount(c.env.DB, user.id);
    if (!account || account.status !== 'approved') {
      return c.json({ error: 'Reseller hisobi tasdiqlanmagan' }, 403);
    }
    const body = await c.req.json();
    const amountCents = toUsdCents(body?.amount, { max: 10_000 });
    const idempotencyKey = c.req.header('X-Idempotency-Key') || '';
    if (!amountCents || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      return c.json({ error: '0.01–10,000 USD miqdor va noyob X-Idempotency-Key kiriting' }, 400);
    }
    const existing = await c.env.DB.prepare(`
      SELECT id, amount_cents, balance_after_cents
      FROM reseller_transactions WHERE account_id = ? AND idempotency_key = ?
    `).bind(account.id, idempotencyKey).first();
    if (existing) {
      return c.json({
        transactionId: existing.id,
        amount: centsToUsd(existing.amount_cents),
        balance: centsToUsd(existing.balance_after_cents),
        idempotentReplay: true,
      });
    }

    const transactionId = crypto.randomUUID();
    const auditId = crypto.randomUUID();
    const now = new Date().toISOString();
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE users SET balance = ROUND(COALESCE(balance, 0) - ?, 2)
        WHERE id = ? AND COALESCE(balance, 0) >= ?
          AND EXISTS (SELECT 1 FROM reseller_accounts WHERE id = ? AND status = 'approved')
      `).bind(amountCents / 100, String(user.id), amountCents / 100, account.id),
      c.env.DB.prepare(`
        UPDATE reseller_accounts SET balance_cents = balance_cents + ?, updated_at = ?
        WHERE id = ? AND status = 'approved' AND changes() = 1
      `).bind(amountCents, now, account.id),
      c.env.DB.prepare(`
        INSERT INTO reseller_transactions (
          id, account_id, type, amount_cents, balance_after_cents, idempotency_key,
          actor_user_id, description, created_at
        )
        SELECT ?, ?, 'wallet_fund', ?, balance_cents, ?, ?, 'Transferred from Fuzz wallet', ?
        FROM reseller_accounts WHERE id = ? AND changes() = 1
      `).bind(
        transactionId,
        account.id,
        amountCents,
        idempotencyKey,
        String(user.id),
        now,
        account.id,
      ),
      c.env.DB.prepare(`
        INSERT INTO reseller_audit_logs (
          id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
        ) SELECT ?, ?, ?, 'wallet.funded', 'transaction', ?, ?, ?
        WHERE changes() = 1
      `).bind(
        auditId,
        String(user.id),
        account.id,
        transactionId,
        JSON.stringify({ amountCents }),
        now,
      ),
    ]);
    if (results[0]?.meta?.changes !== 1) {
      const replay = await c.env.DB.prepare(`
        SELECT id, amount_cents, balance_after_cents
        FROM reseller_transactions WHERE account_id = ? AND idempotency_key = ?
      `).bind(account.id, idempotencyKey).first();
      if (replay) {
        return c.json({
          transactionId: replay.id,
          amount: centsToUsd(replay.amount_cents),
          balance: centsToUsd(replay.balance_after_cents),
          idempotentReplay: true,
        });
      }
      return c.json({ error: 'Fuzz balansida mablag‘ yetarli emas' }, 402);
    }
    if (results.some((result) => result?.meta?.changes !== 1)) {
      throw new Error('Reseller wallet funding batch did not fully apply.');
    }
    await publishRealtimeEvents(c.env, user.id, ['account.updated', 'reseller.updated']);
    return c.json({
      transactionId,
      amount: centsToUsd(amountCents),
      idempotentReplay: false,
    }, 201);
  } catch (error) {
    if (/UNIQUE constraint failed: reseller_transactions\.account_id, reseller_transactions\.idempotency_key/i.test(String(error?.message || error))) {
      const user = c.get('user');
      const account = await getAccount(c.env.DB, user.id);
      const replay = account && await c.env.DB.prepare(`
        SELECT id, amount_cents, balance_after_cents
        FROM reseller_transactions WHERE account_id = ? AND idempotency_key = ?
      `).bind(account.id, c.req.header('X-Idempotency-Key')).first();
      if (replay) {
        return c.json({
          transactionId: replay.id,
          amount: centsToUsd(replay.amount_cents),
          balance: centsToUsd(replay.balance_after_cents),
          idempotentReplay: true,
        });
      }
    }
    console.error('[reseller] Could not fund reseller wallet:', error?.message || error);
    return c.json({ error: 'Reseller balansini to‘ldirib bo‘lmadi' }, 500);
  }
});

resellerApp.post('/api-keys', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const user = c.get('user');
    const account = await getAccount(c.env.DB, user.id);
    if (!account || account.status !== 'approved') return c.json({ error: 'Reseller hisobi tasdiqlanmagan' }, 403);
    const key = createResellerApiKey();
    const keyId = crypto.randomUUID();
    const keyHash = await hashResellerApiKey(key);
    const now = new Date().toISOString();
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE reseller_api_keys SET status = 'revoked', revoked_at = ?
        WHERE account_id = ? AND status = 'active'
      `).bind(now, account.id),
      c.env.DB.prepare(`
        INSERT INTO reseller_api_keys (id, account_id, key_hash, key_prefix, status, created_at)
        VALUES (?, ?, ?, ?, 'active', ?)
      `).bind(keyId, account.id, keyHash, key.slice(0, 23), now),
      c.env.DB.prepare(`
        INSERT INTO reseller_audit_logs (
          id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
        ) VALUES (?, ?, ?, 'api_key.created', 'api_key', ?, '{}', ?)
      `).bind(crypto.randomUUID(), String(user.id), account.id, keyId, now),
    ]);
    if (results[1]?.meta?.changes !== 1 || results[2]?.meta?.changes !== 1) {
      throw new Error('API key creation batch did not fully apply.');
    }
    await publishRealtimeEvents(c.env, user.id, ['reseller.updated']);
    return c.json({ id: keyId, key, keyPrefix: key.slice(0, 23) }, 201);
  } catch (error) {
    console.error('[reseller] Could not create API key:', error?.message || error);
    return c.json({ error: 'Reseller API kalitini yaratib bo‘lmadi' }, 500);
  }
});

resellerApp.delete('/api-keys/:id', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const user = c.get('user');
    const account = await getAccount(c.env.DB, user.id);
    if (!account) return c.json({ error: 'Reseller hisobi topilmadi' }, 404);
    const keyId = c.req.param('id');
    const now = new Date().toISOString();
    const result = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE reseller_api_keys SET status = 'revoked', revoked_at = ?
        WHERE id = ? AND account_id = ? AND status = 'active'
      `).bind(now, keyId, account.id),
      c.env.DB.prepare(`
        INSERT INTO reseller_audit_logs (
          id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
        ) SELECT ?, ?, ?, 'api_key.revoked', 'api_key', ?, '{}', ?
        WHERE changes() = 1
      `).bind(crypto.randomUUID(), String(user.id), account.id, keyId, now),
    ]);
    if (result[0]?.meta?.changes !== 1) return c.json({ error: 'Faol API kaliti topilmadi' }, 404);
    await publishRealtimeEvents(c.env, user.id, ['reseller.updated']);
    return c.json({ success: true });
  } catch (error) {
    console.error('[reseller] Could not revoke API key:', error?.message || error);
    return c.json({ error: 'Reseller API kalitini bekor qilib bo‘lmadi' }, 500);
  }
});

resellerApp.put('/services/:serviceId/price', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const user = c.get('user');
    const account = await getAccount(c.env.DB, user.id);
    if (!account || account.status !== 'approved') return c.json({ error: 'Reseller hisobi tasdiqlanmagan' }, 403);
    const body = await c.req.json();
    const retailCents = toUsdCents(body?.retail_price, { max: 100_000 });
    if (!retailCents) return c.json({ error: 'Sotuv narxi noto‘g‘ri' }, 400);
    const serviceId = c.req.param('serviceId');
    const service = await c.env.DB.prepare(`
      SELECT id, wholesale_price_cents FROM reseller_services WHERE id = ? AND status = 'active'
    `).bind(serviceId).first();
    if (!service) return c.json({ error: 'Faol xizmat topilmadi' }, 404);
    if (retailCents < Number(service.wholesale_price_cents)) {
      return c.json({ error: 'Sotuv narxi tannarxdan past bo‘lishi mumkin emas' }, 400);
    }
    const now = new Date().toISOString();
    await c.env.DB.batch([
      c.env.DB.prepare(`
        INSERT INTO reseller_service_prices (account_id, service_id, retail_price_cents, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(account_id, service_id) DO UPDATE SET
          retail_price_cents = excluded.retail_price_cents,
          updated_at = excluded.updated_at
      `).bind(account.id, serviceId, retailCents, now),
      c.env.DB.prepare(`
        INSERT INTO reseller_audit_logs (
          id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
        ) VALUES (?, ?, ?, 'service.price_updated', 'service', ?, ?, ?)
      `).bind(
        crypto.randomUUID(),
        String(user.id),
        account.id,
        serviceId,
        JSON.stringify({ retailCents }),
        now,
      ),
    ]);
    await publishRealtimeEvents(c.env, user.id, ['reseller.updated']);
    return c.json({ serviceId, retailPrice: centsToUsd(retailCents) });
  } catch (error) {
    console.error('[reseller] Could not update service price:', error?.message || error);
    return c.json({ error: 'Xizmat narxini yangilab bo‘lmadi' }, 500);
  }
});

export async function createResellerOrder(c, account, body, idempotencyKey) {
  if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    return c.json({ error: 'X-Idempotency-Key header talab qilinadi (8–128 ta belgi)' }, 400);
  }
  const existing = await findOrderByIdempotency(c.env.DB, account.id, idempotencyKey);
  if (existing) return c.json({ order: publicOrder(existing), idempotentReplay: true });

  const serviceId = typeof body?.service_id === 'string' ? body.service_id.trim() : '';
  const quantity = Number(body?.quantity);
  const target = typeof body?.target === 'string' ? body.target.trim() : '';
  if (!serviceId || !Number.isSafeInteger(quantity) || !target || target.length > 256 || /[\u0000-\u001f\u007f]/.test(target)) {
    return c.json({ error: 'Xizmat, butun miqdor va 256 belgigacha bo‘lgan target kiriting' }, 400);
  }
  const service = await c.env.DB.prepare(`
    SELECT services.id, services.name, services.min_amount, services.max_amount,
      services.wholesale_price_cents, services.suggested_retail_price_cents,
      COALESCE(prices.retail_price_cents, services.suggested_retail_price_cents) AS retail_price_cents
    FROM reseller_services AS services
    LEFT JOIN reseller_service_prices AS prices
      ON prices.service_id = services.id AND prices.account_id = ?
    WHERE services.id = ? AND services.status = 'active'
  `).bind(account.id, serviceId).first();
  if (!service) return c.json({ error: 'Faol xizmat topilmadi' }, 404);
  if (quantity < Number(service.min_amount) || quantity > Number(service.max_amount)) {
    return c.json({ error: 'Miqdor xizmatning ruxsat etilgan oralig‘idan tashqarida' }, 400);
  }
  const costCents = Number(service.wholesale_price_cents) * quantity;
  const retailCents = Number(service.retail_price_cents) * quantity;
  if (!Number.isSafeInteger(costCents) || !Number.isSafeInteger(retailCents)
    || costCents <= 0 || retailCents < costCents || costCents > 10_000_000) {
    return c.json({ error: 'Buyurtma narxi noto‘g‘ri' }, 400);
  }

  const provider = new ResellerProviderAdapter(c.env);
  if (!provider.isConfigured()) {
    return c.json({
      code: 'provider_unavailable',
      error: 'Haqiqiy top-up provayder ulanmagan. Buyurtma va pul yechimi amalga oshirilmadi.',
    }, 503);
  }

  const orderId = crypto.randomUUID();
  const transactionId = crypto.randomUUID();
  const now = new Date().toISOString();
  const profitCents = retailCents - costCents;
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`
      INSERT OR IGNORE INTO reseller_orders (
        id, account_id, service_id, service_name, quantity, target, cost_cents, retail_cents,
        revenue_cents, profit_cents, status, idempotency_key, created_at, updated_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM reseller_accounts
        WHERE id = ? AND status = 'approved' AND balance_cents >= ?
      )
    `).bind(
      orderId,
      account.id,
      service.id,
      service.name,
      quantity,
      target,
      costCents,
      retailCents,
      retailCents,
      profitCents,
      idempotencyKey,
      now,
      now,
      account.id,
      costCents,
    ),
    c.env.DB.prepare(`
      UPDATE reseller_accounts
      SET balance_cents = balance_cents - ?, total_spent_cents = total_spent_cents + ?, updated_at = ?
      WHERE id = ? AND status = 'approved' AND balance_cents >= ?
        AND EXISTS (SELECT 1 FROM reseller_orders WHERE id = ? AND account_id = ?)
    `).bind(costCents, costCents, now, account.id, costCents, orderId, account.id),
    c.env.DB.prepare(`
      INSERT INTO reseller_transactions (
        id, account_id, type, amount_cents, balance_after_cents, reference_id,
        idempotency_key, actor_user_id, description, created_at
      )
      SELECT ?, ?, 'order_debit', -?, balance_cents, ?, ?, ?, 'Wholesale cost reserved for order', ?
      FROM reseller_accounts WHERE id = ? AND changes() = 1
    `).bind(
      transactionId,
      account.id,
      costCents,
      orderId,
      `order:${idempotencyKey}`,
      String(c.get('user').id),
      now,
      account.id,
    ),
    c.env.DB.prepare(`
      INSERT INTO reseller_audit_logs (
        id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
      ) SELECT ?, ?, ?, 'order.created', 'order', ?, ?, ?
      WHERE changes() = 1
    `).bind(
      crypto.randomUUID(),
      String(c.get('user').id),
      account.id,
      orderId,
      JSON.stringify({ serviceId, quantity, costCents, retailCents }),
      now,
    ),
  ]);
  if (results[0]?.meta?.changes !== 1) {
    const replay = await findOrderByIdempotency(c.env.DB, account.id, idempotencyKey);
    if (replay) return c.json({ order: publicOrder(replay), idempotentReplay: true });
    return c.json({ error: 'Reseller balansida mablag‘ yetarli emas' }, 402);
  }
  if (results.some((result) => result?.meta?.changes !== 1)) {
    throw new Error('Reseller order debit batch did not fully apply.');
  }

  let providerResult;
  try {
    providerResult = await provider.submitOrder({
      id: orderId,
      serviceId,
      quantity,
      target,
    });
  } catch (error) {
    console.error('[reseller-provider] Order status could not be confirmed:', {
      orderId,
      message: error?.message || 'Unknown provider error',
    });
    await c.env.DB.prepare(`
      UPDATE reseller_orders SET status = 'processing', updated_at = ?
      WHERE id = ? AND status = 'pending'
    `).bind(new Date().toISOString(), orderId).run();
    return c.json({
      orderId,
      status: 'processing',
      message: 'Provayder javobi tasdiqlanmadi. Buyurtma tekshiruv uchun saqlandi.',
    }, 202);
  }

  if (providerResult.status === 'failed') {
    const order = await c.env.DB.prepare(`
      SELECT id, account_id, cost_cents FROM reseller_orders WHERE id = ?
    `).bind(orderId).first();
    await refundResellerOrder(c.env.DB, order, String(c.get('user').id), 'Provider reported order failure');
    await publishRealtimeEvents(c.env, c.get('user').id, ['reseller.updated']);
    return c.json({ orderId, status: 'refunded', message: 'Buyurtma bajarilmadi; mablag‘ reseller balansiga qaytarildi.' }, 201);
  }

  const completedAt = providerResult.status === 'completed' ? now : null;
  await c.env.DB.prepare(`
    UPDATE reseller_orders SET status = ?, provider_order_id = ?, updated_at = ?, completed_at = ?
    WHERE id = ? AND status = 'pending'
  `).bind(providerResult.status, providerResult.providerOrderId, new Date().toISOString(), completedAt, orderId).run();
  await publishRealtimeEvents(c.env, c.get('user').id, ['reseller.updated']);
  const order = await findOrderByIdempotency(c.env.DB, account.id, idempotencyKey);
  return c.json({ order: publicOrder(order), idempotentReplay: false }, providerResult.status === 'completed' ? 201 : 202);
}

resellerApp.post('/orders', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const user = c.get('user');
    const account = await getAccount(c.env.DB, user.id);
    if (!account || account.status !== 'approved') return c.json({ error: 'Reseller hisobi tasdiqlanmagan' }, 403);
    return await createResellerOrder(c, account, await c.req.json(), c.req.header('X-Idempotency-Key') || '');
  } catch (error) {
    if (error instanceof ResellerProviderUnavailableError) {
      return c.json({ code: 'provider_unavailable', error: 'Haqiqiy top-up provayder ulanmagan.' }, 503);
    }
    console.error('[reseller] Could not create order:', error?.message || error);
    return c.json({ error: 'Reseller buyurtmasini yaratib bo‘lmadi' }, 500);
  }
});

resellerApp.get('/orders/:id', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const account = await getAccount(c.env.DB, c.get('user').id);
    if (!account) return c.json({ error: 'Reseller hisobi topilmadi' }, 404);
    const order = await c.env.DB.prepare(`
      SELECT id, service_id, service_name, quantity, target, cost_cents, retail_cents,
        revenue_cents, profit_cents, status, created_at, updated_at, completed_at
      FROM reseller_orders WHERE id = ? AND account_id = ?
    `).bind(c.req.param('id'), account.id).first();
    if (!order) return c.json({ error: 'Buyurtma topilmadi' }, 404);
    return c.json({ order: publicOrder(order) });
  } catch (error) {
    console.error('[reseller] Could not load order:', error?.message || error);
    return c.json({ error: 'Buyurtma ma’lumotlarini yuklab bo‘lmadi' }, 500);
  }
});

export default resellerApp;
