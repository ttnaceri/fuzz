import { ensureApiKeyTable } from './apiKeys.js';

export const API_RESALE_CONTRACT_VERSION = '2026-03-v1';

const DEFAULT_API_PLANS = [
  ['daily', 'Daily', 1, 1],
  ['weekly', 'Weekly', 7, 4],
  ['monthly', 'Monthly', 30, 12],
  ['seasonal', 'Seasonal', 90, 30],
  ['yearly', 'Yearly', 365, 100],
];

export async function ensureApiResaleSchema(db) {
  await ensureApiKeyTable(db);
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS api_resale_plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      duration_days INTEGER NOT NULL,
      price_usd REAL NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS api_resale_contracts (
      user_id TEXT PRIMARY KEY,
      contract_version TEXT NOT NULL,
      language TEXT NOT NULL,
      accepted_at DATETIME NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS api_resale_subscriptions (
      user_id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      expires_at DATETIME NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS api_resale_purchases (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      amount_usd REAL NOT NULL,
      purchased_at DATETIME NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS api_wallet_transfers (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL,
      recipient_id TEXT NOT NULL,
      amount_usd REAL NOT NULL,
      idempotency_key TEXT NOT NULL,
      created_at DATETIME NOT NULL,
      UNIQUE(sender_id, idempotency_key)
    )
  `).run();

  await db.prepare(`
    INSERT OR IGNORE INTO api_resale_plans (id, name, duration_days, price_usd, active)
    VALUES ${DEFAULT_API_PLANS.map(() => '(?, ?, ?, ?, 1)').join(', ')}
  `).bind(...DEFAULT_API_PLANS.flat()).run();
}
