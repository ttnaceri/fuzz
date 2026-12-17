const schemaReady = new WeakMap();
const RESELLER_API_KEY_PATTERN = /^fz_reseller_live_[0-9a-f]{64}$/;
const RATE_LIMIT_PER_MINUTE = 60;

export async function ensureResellerSchema(db) {
  let migration = schemaReady.get(db);
  if (!migration) {
    migration = (async () => {
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS reseller_accounts (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
          balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
          total_spent_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_spent_cents >= 0),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          reviewed_at TEXT,
          reviewed_by TEXT
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS reseller_services (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          min_amount INTEGER NOT NULL CHECK (min_amount > 0),
          max_amount INTEGER NOT NULL CHECK (max_amount >= min_amount),
          wholesale_price_cents INTEGER NOT NULL CHECK (wholesale_price_cents > 0),
          suggested_retail_price_cents INTEGER NOT NULL
            CHECK (suggested_retail_price_cents >= wholesale_price_cents),
          status TEXT NOT NULL DEFAULT 'disabled' CHECK (status IN ('active', 'disabled')),
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS reseller_service_prices (
          account_id TEXT NOT NULL,
          service_id TEXT NOT NULL,
          retail_price_cents INTEGER NOT NULL CHECK (retail_price_cents > 0),
          updated_at TEXT NOT NULL,
          PRIMARY KEY (account_id, service_id),
          FOREIGN KEY (account_id) REFERENCES reseller_accounts(id),
          FOREIGN KEY (service_id) REFERENCES reseller_services(id)
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS reseller_api_keys (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          key_hash TEXT NOT NULL UNIQUE,
          key_prefix TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
          created_at TEXT NOT NULL,
          revoked_at TEXT,
          last_used_at TEXT,
          FOREIGN KEY (account_id) REFERENCES reseller_accounts(id)
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS reseller_api_rate_limits (
          api_key_id TEXT PRIMARY KEY,
          window_start INTEGER NOT NULL,
          request_count INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (api_key_id) REFERENCES reseller_api_keys(id)
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS reseller_orders (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          service_id TEXT NOT NULL,
          service_name TEXT NOT NULL,
          quantity INTEGER NOT NULL CHECK (quantity > 0),
          target TEXT NOT NULL,
          cost_cents INTEGER NOT NULL CHECK (cost_cents > 0),
          retail_cents INTEGER NOT NULL CHECK (retail_cents > 0),
          revenue_cents INTEGER NOT NULL CHECK (revenue_cents > 0),
          profit_cents INTEGER NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'refunded')),
          provider_order_id TEXT,
          idempotency_key TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          completed_at TEXT,
          UNIQUE (account_id, idempotency_key),
          FOREIGN KEY (account_id) REFERENCES reseller_accounts(id),
          FOREIGN KEY (service_id) REFERENCES reseller_services(id)
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS reseller_transactions (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          type TEXT NOT NULL CHECK (type IN ('wallet_fund', 'order_debit', 'refund', 'admin_credit', 'admin_debit')),
          amount_cents INTEGER NOT NULL CHECK (amount_cents != 0),
          balance_after_cents INTEGER NOT NULL CHECK (balance_after_cents >= 0),
          reference_id TEXT,
          idempotency_key TEXT,
          actor_user_id TEXT,
          description TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          UNIQUE (account_id, idempotency_key),
          FOREIGN KEY (account_id) REFERENCES reseller_accounts(id)
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS reseller_audit_logs (
          id TEXT PRIMARY KEY,
          actor_user_id TEXT NOT NULL,
          account_id TEXT,
          action TEXT NOT NULL,
          resource_type TEXT NOT NULL,
          resource_id TEXT,
          details_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL
        )
      `).run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_reseller_orders_account_created ON reseller_orders(account_id, created_at DESC)').run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_reseller_orders_status ON reseller_orders(status, created_at DESC)').run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_reseller_transactions_account_created ON reseller_transactions(account_id, created_at DESC)').run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_reseller_audit_created ON reseller_audit_logs(created_at DESC)').run();
    })();
    schemaReady.set(db, migration);
  }

  try {
    await migration;
  } catch (error) {
    schemaReady.delete(db);
    throw error;
  }
}

export function toUsdCents(value, { min = 0.01, max = 100_000 } = {}) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < min || amount > max) return null;
  const cents = Math.round(amount * 100);
  return Number.isSafeInteger(cents) && Math.abs(amount * 100 - cents) < 1e-8 ? cents : null;
}

export function centsToUsd(cents) {
  return Number(cents || 0) / 100;
}

export function createResellerApiKey() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const random = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `fz_reseller_live_${random}`;
}

export async function hashResellerApiKey(key) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function authenticateResellerApiKey(c) {
  const key = c.req.header('X-API-Key') || '';
  if (!RESELLER_API_KEY_PATTERN.test(key)) {
    return { response: c.json({ error: 'Reseller API kaliti noto‘g‘ri yoki kiritilmagan' }, 401) };
  }

  await ensureResellerSchema(c.env.DB);
  const keyHash = await hashResellerApiKey(key);
  const record = await c.env.DB.prepare(`
    SELECT keys.id, keys.account_id, accounts.status AS account_status
    FROM reseller_api_keys AS keys
    JOIN reseller_accounts AS accounts ON accounts.id = keys.account_id
    WHERE keys.key_hash = ? AND keys.status = 'active'
  `).bind(keyHash).first();
  if (!record) {
    return { response: c.json({ error: 'Reseller API kaliti bekor qilingan yoki topilmadi' }, 401) };
  }
  if (record.account_status !== 'approved') {
    return { response: c.json({ error: 'Reseller hisob faol emas' }, 403) };
  }

  const now = Date.now();
  const windowStart = Math.floor(now / 60_000) * 60_000;
  await c.env.DB.prepare(`
    INSERT INTO reseller_api_rate_limits (api_key_id, window_start, request_count)
    VALUES (?, ?, 1)
    ON CONFLICT(api_key_id) DO UPDATE SET
      request_count = CASE
        WHEN reseller_api_rate_limits.window_start = excluded.window_start
          THEN reseller_api_rate_limits.request_count + 1
        ELSE 1
      END,
      window_start = excluded.window_start
  `).bind(record.id, windowStart).run();
  const usage = await c.env.DB.prepare(`
    SELECT request_count FROM reseller_api_rate_limits WHERE api_key_id = ?
  `).bind(record.id).first();
  if (Number(usage?.request_count) > RATE_LIMIT_PER_MINUTE) {
    return { response: c.json({ error: 'Reseller API so‘rovlari limiti oshdi' }, 429) };
  }

  await c.env.DB.prepare(`
    UPDATE reseller_api_keys SET last_used_at = ? WHERE id = ?
  `).bind(new Date(now).toISOString(), record.id).run();
  return { accountId: record.account_id, apiKeyId: record.id };
}

export async function writeResellerAudit(db, {
  actorUserId,
  accountId = null,
  action,
  resourceType,
  resourceId = null,
  details = {},
}) {
  await db.prepare(`
    INSERT INTO reseller_audit_logs (
      id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    crypto.randomUUID(),
    String(actorUserId),
    accountId,
    action,
    resourceType,
    resourceId,
    JSON.stringify(details),
    new Date().toISOString(),
  ).run();
}

export async function refundResellerOrder(db, order, actorUserId, reason) {
  const now = new Date().toISOString();
  const transactionId = crypto.randomUUID();
  const details = JSON.stringify({ orderId: order.id, costCents: Number(order.cost_cents), reason });
  const results = await db.batch([
    db.prepare(`
      UPDATE reseller_orders SET status = 'refunded', updated_at = ?
      WHERE id = ? AND status != 'refunded'
    `).bind(now, order.id),
    db.prepare(`
      UPDATE reseller_accounts
      SET balance_cents = balance_cents + ?, updated_at = ?
      WHERE id = ? AND EXISTS (
        SELECT 1 FROM reseller_orders WHERE id = ? AND status = 'refunded'
      ) AND NOT EXISTS (
        SELECT 1 FROM reseller_transactions
        WHERE reference_id = ? AND type = 'refund'
      )
    `).bind(Number(order.cost_cents), now, order.account_id, order.id, order.id),
    db.prepare(`
      INSERT INTO reseller_transactions (
        id, account_id, type, amount_cents, balance_after_cents, reference_id,
        actor_user_id, description, created_at
      )
      SELECT ?, ?, 'refund', ?, balance_cents, ?, ?, ?, ?
      FROM reseller_accounts WHERE id = ? AND changes() = 1
    `).bind(
      transactionId,
      order.account_id,
      Number(order.cost_cents),
      order.id,
      String(actorUserId),
      reason,
      now,
      order.account_id,
    ),
    db.prepare(`
      INSERT INTO reseller_audit_logs (
        id, actor_user_id, account_id, action, resource_type, resource_id, details_json, created_at
      ) SELECT ?, ?, ?, 'order.refund', 'order', ?, ?, ?
      WHERE changes() = 1
    `).bind(
      crypto.randomUUID(),
      String(actorUserId),
      order.account_id,
      order.id,
      details,
      now,
    ),
  ]);
  if (results[0]?.meta?.changes === 0) return { refunded: false };
  if (results.some((result) => result?.meta?.changes !== 1)) {
    throw new Error('Reseller order refund batch did not fully apply.');
  }
  return { refunded: true };
}

export class ResellerProviderUnavailableError extends Error {
  constructor() {
    super('Top-up provider is not configured.');
    this.name = 'ResellerProviderUnavailableError';
  }
}

export class ResellerProviderAdapter {
  constructor(env) {
    this.baseUrl = String(env?.RESELLER_PROVIDER_URL || '').replace(/\/+$/, '');
    this.apiKey = String(env?.RESELLER_PROVIDER_API_KEY || '');
    this.configured = false;
    if (this.baseUrl && this.apiKey) {
      try {
        const url = new URL(this.baseUrl);
        this.configured = url.protocol === 'https:';
      } catch {
        this.configured = false;
      }
    }
  }

  isConfigured() {
    return this.configured;
  }

  async submitOrder(order) {
    if (!this.configured) throw new ResellerProviderUnavailableError();
    const response = await fetch(`${this.baseUrl}/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': order.id,
      },
      body: JSON.stringify({
        order_id: order.id,
        service_id: order.serviceId,
        quantity: order.quantity,
        target: order.target,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Provider rejected order (${response.status}).`);
    const result = await response.json();
    if (!result || typeof result.id !== 'string'
      || !['pending', 'processing', 'completed', 'failed'].includes(result.status)) {
      throw new Error('Provider response did not match the reseller order contract.');
    }
    return { providerOrderId: result.id, status: result.status };
  }

  async getOrder(providerOrderId) {
    if (!this.configured) throw new ResellerProviderUnavailableError();
    const response = await fetch(`${this.baseUrl}/orders/${encodeURIComponent(providerOrderId)}`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Provider status request failed (${response.status}).`);
    const result = await response.json();
    if (!result || typeof result.id !== 'string'
      || !['pending', 'processing', 'completed', 'failed'].includes(result.status)) {
      throw new Error('Provider response did not match the reseller order contract.');
    }
    return { providerOrderId: result.id, status: result.status };
  }
}
