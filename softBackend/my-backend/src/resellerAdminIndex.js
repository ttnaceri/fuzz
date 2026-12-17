import { Hono } from 'hono';
import { publishRealtimeEvent } from './utils/realtimeEvents.js';
import {
  centsToUsd,
  ensureResellerSchema,
  refundResellerOrder,
  toUsdCents,
} from './utils/reseller.js';

const resellerAdminApp = new Hono();

function auditStatement(db, actorId, accountId, action, resourceType, resourceId, details, now) {
  return db.prepare(`
    INSERT INTO reseller_audit_logs (
      id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    crypto.randomUUID(),
    String(actorId),
    accountId,
    action,
    resourceType,
    resourceId,
    JSON.stringify(details),
    now,
  );
}

function readServiceInput(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  const minAmount = Number(body?.min_amount);
  const maxAmount = Number(body?.max_amount);
  const wholesaleCents = toUsdCents(body?.wholesale_price_usd, { max: 100_000 });
  const suggestedCents = toUsdCents(body?.suggested_retail_price_usd, { max: 100_000 });
  const status = body?.status;
  if (!name || name.length > 120 || description.length > 1500
    || !Number.isSafeInteger(minAmount) || minAmount < 1
    || !Number.isSafeInteger(maxAmount) || maxAmount < minAmount || maxAmount > 1_000_000
    || !wholesaleCents || !suggestedCents || suggestedCents < wholesaleCents
    || !['active', 'disabled'].includes(status)) {
    return null;
  }
  return {
    name,
    description,
    minAmount,
    maxAmount,
    wholesaleCents,
    suggestedCents,
    status,
  };
}

resellerAdminApp.get('/accounts', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const accounts = await c.env.DB.prepare(`
      SELECT accounts.id, accounts.user_id, accounts.status, accounts.balance_cents,
        accounts.total_spent_cents, accounts.created_at, accounts.updated_at,
        accounts.reviewed_at, users.username, users.email, users.fuzz_login,
        (SELECT COUNT(*) FROM reseller_orders WHERE account_id = accounts.id) AS order_count,
        (SELECT COUNT(*) FROM reseller_api_keys
          WHERE account_id = accounts.id AND status = 'active') AS active_keys
      FROM reseller_accounts AS accounts
      JOIN users ON users.id = accounts.user_id
      ORDER BY CASE accounts.status
        WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'suspended' THEN 2 ELSE 3 END,
        accounts.created_at DESC
      LIMIT 500
    `).all();
    return c.json({
      accounts: (accounts.results || []).map((account) => ({
        id: account.id,
        userId: account.user_id,
        username: account.username,
        email: account.email,
        fuzzLogin: account.fuzz_login,
        status: account.status,
        balance: centsToUsd(account.balance_cents),
        totalSpent: centsToUsd(account.total_spent_cents),
        orderCount: Number(account.order_count),
        activeKeys: Number(account.active_keys),
        createdAt: account.created_at,
        updatedAt: account.updated_at,
        reviewedAt: account.reviewed_at,
      })),
    });
  } catch (error) {
    console.error('[admin-reseller] Could not load reseller accounts:', error?.message || error);
    return c.json({ error: 'Reseller hisoblarini yuklab bo‘lmadi' }, 500);
  }
});

resellerAdminApp.patch('/accounts/:id/status', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const body = await c.req.json();
    const status = body?.status;
    if (!['approved', 'rejected', 'suspended'].includes(status)) {
      return c.json({ error: 'Status approved, rejected yoki suspended bo‘lishi kerak' }, 400);
    }
    const id = c.req.param('id');
    const actor = c.get('user');
    const now = new Date().toISOString();
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE reseller_accounts SET status = ?, updated_at = ?, reviewed_at = ?, reviewed_by = ?
        WHERE id = ?
      `).bind(status, now, now, String(actor.id), id),
      c.env.DB.prepare(`
        INSERT INTO reseller_audit_logs (
          id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
        ) SELECT ?, ?, ?, 'account.status_changed', 'account', ?, ?, ?
        WHERE changes() = 1
      `).bind(
        crypto.randomUUID(),
        String(actor.id),
        id,
        id,
        JSON.stringify({ status }),
        now,
      ),
    ]);
    if (results[0]?.meta?.changes !== 1) return c.json({ error: 'Reseller hisobi topilmadi' }, 404);
    const account = await c.env.DB.prepare('SELECT user_id FROM reseller_accounts WHERE id = ?').bind(id).first();
    await publishRealtimeEvent(c.env, account.user_id, 'reseller.updated');
    return c.json({ success: true, status });
  } catch (error) {
    console.error('[admin-reseller] Could not update reseller status:', error?.message || error);
    return c.json({ error: 'Reseller statusini yangilab bo‘lmadi' }, 500);
  }
});

resellerAdminApp.post('/accounts/:id/balance', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const body = await c.req.json();
    const cents = toUsdCents(body?.amount, { max: 100_000 });
    const direction = body?.direction;
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (!cents || !['credit', 'debit'].includes(direction) || reason.length < 3 || reason.length > 300) {
      return c.json({ error: 'Ijobiy miqdor, credit/debit yo‘nalishi va 3–300 belgili sabab kiriting' }, 400);
    }
    const accountId = c.req.param('id');
    const actor = c.get('user');
    const now = new Date().toISOString();
    const delta = direction === 'credit' ? cents : -cents;
    const type = direction === 'credit' ? 'admin_credit' : 'admin_debit';
    const transactionId = crypto.randomUUID();
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE reseller_accounts SET balance_cents = balance_cents + ?, updated_at = ?
        WHERE id = ? AND balance_cents + ? >= 0
      `).bind(delta, now, accountId, delta),
      c.env.DB.prepare(`
        INSERT INTO reseller_transactions (
          id, account_id, type, amount_cents, balance_after_cents, actor_user_id, description, created_at
        )
        SELECT ?, ?, ?, ?, balance_cents, ?, ?, ?
        FROM reseller_accounts WHERE id = ? AND changes() = 1
      `).bind(
        transactionId,
        accountId,
        type,
        delta,
        String(actor.id),
        reason,
        now,
        accountId,
      ),
      c.env.DB.prepare(`
        INSERT INTO reseller_audit_logs (
          id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
        ) SELECT ?, ?, ?, 'balance.adjusted', 'transaction', ?, ?, ?
        WHERE changes() = 1
      `).bind(
        crypto.randomUUID(),
        String(actor.id),
        accountId,
        transactionId,
        JSON.stringify({ direction, amountCents: cents, reason }),
        now,
      ),
    ]);
    if (results[0]?.meta?.changes !== 1) {
      const exists = await c.env.DB.prepare('SELECT id FROM reseller_accounts WHERE id = ?').bind(accountId).first();
      return exists
        ? c.json({ error: 'Debitdan keyin reseller balansi manfiy bo‘lib qoladi' }, 409)
        : c.json({ error: 'Reseller hisobi topilmadi' }, 404);
    }
    if (results.some((result) => result?.meta?.changes !== 1)) {
      throw new Error('Reseller admin balance batch did not fully apply.');
    }
    const account = await c.env.DB.prepare(`
      SELECT balance_cents, user_id FROM reseller_accounts WHERE id = ?
    `).bind(accountId).first();
    await publishRealtimeEvent(c.env, account.user_id, 'reseller.updated');
    return c.json({
      transactionId,
      balance: centsToUsd(account.balance_cents),
    });
  } catch (error) {
    console.error('[admin-reseller] Could not adjust balance:', error?.message || error);
    return c.json({ error: 'Reseller balansini o‘zgartirib bo‘lmadi' }, 500);
  }
});

resellerAdminApp.get('/services', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const result = await c.env.DB.prepare(`
      SELECT id, name, description, min_amount, max_amount,
        wholesale_price_cents, suggested_retail_price_cents, status, created_at, updated_at
      FROM reseller_services ORDER BY created_at DESC LIMIT 500
    `).all();
    return c.json({
      services: (result.results || []).map((service) => ({
        id: service.id,
        name: service.name,
        description: service.description,
        minAmount: Number(service.min_amount),
        maxAmount: Number(service.max_amount),
        wholesalePrice: centsToUsd(service.wholesale_price_cents),
        suggestedRetailPrice: centsToUsd(service.suggested_retail_price_cents),
        status: service.status,
        createdAt: service.created_at,
        updatedAt: service.updated_at,
      })),
    });
  } catch (error) {
    console.error('[admin-reseller] Could not load services:', error?.message || error);
    return c.json({ error: 'Reseller xizmatlarini yuklab bo‘lmadi' }, 500);
  }
});

resellerAdminApp.post('/services', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const service = readServiceInput(await c.req.json());
    if (!service) return c.json({ error: 'Xizmat ma’lumotlari noto‘g‘ri' }, 400);
    const actor = c.get('user');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const result = await c.env.DB.batch([
      c.env.DB.prepare(`
        INSERT INTO reseller_services (
          id, name, description, min_amount, max_amount, wholesale_price_cents,
          suggested_retail_price_cents, status, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id,
        service.name,
        service.description,
        service.minAmount,
        service.maxAmount,
        service.wholesaleCents,
        service.suggestedCents,
        service.status,
        String(actor.id),
        now,
        now,
      ),
      auditStatement(c.env.DB, actor.id, null, 'service.created', 'service', id, {
        name: service.name,
        status: service.status,
      }, now),
    ]);
    if (result.some((entry) => entry?.meta?.changes !== 1)) throw new Error('Service creation batch did not fully apply.');
    return c.json({ id }, 201);
  } catch (error) {
    console.error('[admin-reseller] Could not create service:', error?.message || error);
    return c.json({ error: 'Reseller xizmatini yaratib bo‘lmadi' }, 500);
  }
});

resellerAdminApp.put('/services/:id', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const service = readServiceInput(await c.req.json());
    if (!service) return c.json({ error: 'Xizmat ma’lumotlari noto‘g‘ri' }, 400);
    const actor = c.get('user');
    const id = c.req.param('id');
    const now = new Date().toISOString();
    const result = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE reseller_services SET name = ?, description = ?, min_amount = ?, max_amount = ?,
          wholesale_price_cents = ?, suggested_retail_price_cents = ?, status = ?, updated_at = ?
        WHERE id = ?
      `).bind(
        service.name,
        service.description,
        service.minAmount,
        service.maxAmount,
        service.wholesaleCents,
        service.suggestedCents,
        service.status,
        now,
        id,
      ),
      c.env.DB.prepare(`
        INSERT INTO reseller_audit_logs (
          id, actor_user_id, action, resource_type, resource_id, details_json, created_at
        ) SELECT ?, ?, 'service.updated', 'service', ?, ?, ? WHERE changes() = 1
      `).bind(
        crypto.randomUUID(),
        String(actor.id),
        id,
        JSON.stringify({ status: service.status }),
        now,
      ),
    ]);
    if (result[0]?.meta?.changes !== 1) return c.json({ error: 'Reseller xizmati topilmadi' }, 404);
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin-reseller] Could not update service:', error?.message || error);
    return c.json({ error: 'Reseller xizmatini yangilab bo‘lmadi' }, 500);
  }
});

resellerAdminApp.get('/keys', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const keys = await c.env.DB.prepare(`
      SELECT keys.id, keys.account_id, keys.key_prefix, keys.status, keys.created_at,
        keys.revoked_at, keys.last_used_at, users.fuzz_login
      FROM reseller_api_keys AS keys
      JOIN reseller_accounts AS accounts ON accounts.id = keys.account_id
      JOIN users ON users.id = accounts.user_id
      ORDER BY keys.created_at DESC LIMIT 500
    `).all();
    return c.json({ keys: keys.results || [] });
  } catch (error) {
    console.error('[admin-reseller] Could not load API keys:', error?.message || error);
    return c.json({ error: 'Reseller API kalitlarini yuklab bo‘lmadi' }, 500);
  }
});

resellerAdminApp.delete('/keys/:id', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const id = c.req.param('id');
    const actor = c.get('user');
    const now = new Date().toISOString();
    const result = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE reseller_api_keys SET status = 'revoked', revoked_at = ?
        WHERE id = ? AND status = 'active'
      `).bind(now, id),
      c.env.DB.prepare(`
        INSERT INTO reseller_audit_logs (
          id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
        ) SELECT ?, ?, account_id, 'api_key.revoked_by_admin', 'api_key', ?, '{}', ?
        FROM reseller_api_keys WHERE id = ? AND changes() = 1
      `).bind(crypto.randomUUID(), String(actor.id), id, now, id),
    ]);
    if (result[0]?.meta?.changes !== 1) return c.json({ error: 'Faol reseller API kaliti topilmadi' }, 404);
    const key = await c.env.DB.prepare(`
      SELECT accounts.user_id FROM reseller_api_keys AS keys
      JOIN reseller_accounts AS accounts ON accounts.id = keys.account_id
      WHERE keys.id = ?
    `).bind(id).first();
    await publishRealtimeEvent(c.env, key.user_id, 'reseller.updated');
    return c.json({ success: true });
  } catch (error) {
    console.error('[admin-reseller] Could not revoke API key:', error?.message || error);
    return c.json({ error: 'Reseller API kalitini bekor qilib bo‘lmadi' }, 500);
  }
});

resellerAdminApp.get('/orders', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const result = await c.env.DB.prepare(`
      SELECT orders.id, orders.account_id, orders.service_id, orders.service_name,
        orders.quantity, orders.target, orders.cost_cents, orders.retail_cents,
        orders.revenue_cents, orders.profit_cents, orders.status,
        orders.created_at, orders.updated_at, orders.completed_at,
        users.fuzz_login
      FROM reseller_orders AS orders
      JOIN reseller_accounts AS accounts ON accounts.id = orders.account_id
      JOIN users ON users.id = accounts.user_id
      ORDER BY orders.created_at DESC LIMIT 500
    `).all();
    return c.json({
      orders: (result.results || []).map((order) => ({
        ...order,
        quantity: Number(order.quantity),
        cost: centsToUsd(order.cost_cents),
        retail: centsToUsd(order.retail_cents),
        revenue: centsToUsd(order.revenue_cents),
        profit: centsToUsd(order.profit_cents),
      })),
    });
  } catch (error) {
    console.error('[admin-reseller] Could not load orders:', error?.message || error);
    return c.json({ error: 'Reseller buyurtmalarini yuklab bo‘lmadi' }, 500);
  }
});

resellerAdminApp.post('/orders/:id/refund', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const body = await c.req.json();
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 300) return c.json({ error: 'Refund sababi 3–300 belgi bo‘lishi kerak' }, 400);
    const order = await c.env.DB.prepare(`
      SELECT id, account_id, cost_cents FROM reseller_orders WHERE id = ?
    `).bind(c.req.param('id')).first();
    if (!order) return c.json({ error: 'Buyurtma topilmadi' }, 404);
    const result = await refundResellerOrder(c.env.DB, order, String(c.get('user').id), reason);
    if (!result.refunded) return c.json({ error: 'Buyurtma avval refund qilingan' }, 409);
    const account = await c.env.DB.prepare(`
      SELECT user_id FROM reseller_accounts WHERE id = ?
    `).bind(order.account_id).first();
    await publishRealtimeEvent(c.env, account.user_id, 'reseller.updated');
    return c.json({ success: true, status: 'refunded' });
  } catch (error) {
    console.error('[admin-reseller] Could not refund order:', error?.message || error);
    return c.json({ error: 'Buyurtmani refund qilib bo‘lmadi' }, 500);
  }
});

resellerAdminApp.get('/audit', async (c) => {
  try {
    await ensureResellerSchema(c.env.DB);
    const logs = await c.env.DB.prepare(`
      SELECT logs.id, logs.actor_user_id, actor.fuzz_login AS actor_login,
        logs.account_id, target.fuzz_login AS reseller_login, logs.action,
        logs.resource_type, logs.resource_id, logs.details_json, logs.created_at
      FROM reseller_audit_logs AS logs
      LEFT JOIN users AS actor ON actor.id = logs.actor_user_id
      LEFT JOIN reseller_accounts AS accounts ON accounts.id = logs.account_id
      LEFT JOIN users AS target ON target.id = accounts.user_id
      ORDER BY logs.created_at DESC LIMIT 500
    `).all();
    return c.json({ logs: logs.results || [] });
  } catch (error) {
    console.error('[admin-reseller] Could not load audit log:', error?.message || error);
    return c.json({ error: 'Reseller audit logni yuklab bo‘lmadi' }, 500);
  }
});

export default resellerAdminApp;
