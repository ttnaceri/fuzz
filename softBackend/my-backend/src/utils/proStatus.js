export const PRO_STATUS_PLANS = [
  {
    id: 'pro_monthly',
    name: 'PRO',
    priceUsd: 5,
    durationDays: 30,
    refundWindowMs: 2 * 60 * 60 * 1000,
    refundAfterWindowUsd: 1,
  },
  {
    id: 'pro_yearly',
    name: 'PRO (Yearly)',
    priceUsd: 36,
    durationDays: 365,
    refundWindowMs: 2 * 60 * 60 * 1000,
    refundAfterWindowUsd: 1,
  },
  {
    id: 'infinity',
    name: 'INFINITY',
    priceUsd: 100,
    durationDays: null,
    refundWindowMs: 5 * 60 * 60 * 1000,
    refundAfterWindowUsd: 0,
  },
];

const PRO_STATUS_DEFAULT_PLANS_MIGRATION = 'default_plans_seeded';

export async function ensureProStatusSchema(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS pro_status_plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      price_usd REAL NOT NULL,
      duration_days INTEGER,
      refund_window_ms INTEGER NOT NULL,
      refund_after_window_usd REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    )
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS pro_status_subscriptions (
      user_id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      purchased_at DATETIME NOT NULL,
      expires_at DATETIME,
      cancelled_at DATETIME,
      refund_amount_usd REAL NOT NULL DEFAULT 0,
      refunded_at DATETIME
    )
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS pro_status_purchases (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      amount_usd REAL NOT NULL,
      purchased_at DATETIME NOT NULL,
      cancelled_at DATETIME,
      refund_amount_usd REAL NOT NULL DEFAULT 0,
      refunded_at DATETIME
    )
  `).run();

  await db.prepare(`
    CREATE TABLE IF NOT EXISTS pro_status_schema_migrations (
      migration_key TEXT PRIMARY KEY,
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();
  const defaultPlansMigration = await db.prepare(`
    SELECT migration_key FROM pro_status_schema_migrations WHERE migration_key = ?
  `).bind(PRO_STATUS_DEFAULT_PLANS_MIGRATION).first();

  if (!defaultPlansMigration) {
    await db.prepare(`
      INSERT OR IGNORE INTO pro_status_plans (
        id, name, price_usd, duration_days, refund_window_ms, refund_after_window_usd, active
      ) VALUES (?, ?, ?, ?, ?, ?, 1), (?, ?, ?, ?, ?, ?, 1), (?, ?, ?, ?, ?, ?, 1)
    `).bind(
      'pro_monthly', 'PRO', 5, 30, 2 * 60 * 60 * 1000, 1,
      'pro_yearly', 'PRO (Yearly)', 36, 365, 2 * 60 * 60 * 1000, 1,
      'infinity', 'INFINITY', 100, null, 5 * 60 * 60 * 1000, 0,
    ).run();
    await db.prepare(`
      INSERT OR IGNORE INTO pro_status_schema_migrations (migration_key) VALUES (?)
    `).bind(PRO_STATUS_DEFAULT_PLANS_MIGRATION).run();
  }
}

export async function getProStatusPlans(db, includeInactive = false) {
  await ensureProStatusSchema(db);
  const query = includeInactive
    ? 'SELECT * FROM pro_status_plans ORDER BY name'
    : 'SELECT * FROM pro_status_plans WHERE active = 1 ORDER BY name';
  const result = await db.prepare(query).all();
  return (result.results || []).map((plan) => ({
    id: plan.id,
    name: plan.name,
    priceUsd: Number(plan.price_usd),
    durationDays: plan.duration_days == null ? null : Number(plan.duration_days),
    refundWindowMs: Number(plan.refund_window_ms),
    refundAfterWindowUsd: Number(plan.refund_after_window_usd),
    active: Number(plan.active) === 1,
  }));
}

export function calculateProStatusRefund(plan, amountUsd, purchasedAt, now = Date.now()) {
  const purchasedMs = new Date(purchasedAt).getTime();
  const amount = Number(amountUsd) || 0;
  if (!Number.isFinite(purchasedMs) || !Number.isFinite(amount)) return 0;
  const elapsedMs = Math.max(0, Number(now) - purchasedMs);
  if (elapsedMs < Number(plan.refundWindowMs)) return amount;
  return Math.min(amount, Number(plan.refundAfterWindowUsd) || 0);
}

export async function getActiveProStatus(db, userId, now = new Date()) {
  await ensureProStatusSchema(db);
  const status = await db.prepare(`
    SELECT subscriptions.plan_id, subscriptions.purchased_at, subscriptions.expires_at,
      plans.name, plans.price_usd, plans.duration_days
    FROM pro_status_subscriptions AS subscriptions
    JOIN pro_status_plans AS plans ON plans.id = subscriptions.plan_id
    WHERE subscriptions.user_id = ?
      AND subscriptions.cancelled_at IS NULL
      AND (subscriptions.expires_at IS NULL OR julianday(subscriptions.expires_at) > julianday(?))
      AND plans.active = 1
  `).bind(userId, now.toISOString()).first();
  return status || null;
}
