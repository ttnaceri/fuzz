export async function ensurePromoCodeTables(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS promo_codes (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL COLLATE NOCASE UNIQUE,
      discount_percent INTEGER NOT NULL CHECK (discount_percent BETWEEN 1 AND 100),
      expires_at DATETIME NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  await db.prepare(`
    CREATE TABLE IF NOT EXISTS promo_code_redemptions (
      id TEXT PRIMARY KEY,
      promo_code_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      redeemed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (promo_code_id, user_id),
      FOREIGN KEY (promo_code_id) REFERENCES promo_codes(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).run();
}

export async function deleteExpiredPromoCodes(db) {
  await ensurePromoCodeTables(db);
  return db.prepare("DELETE FROM promo_codes WHERE datetime(expires_at) <= CURRENT_TIMESTAMP").run();
}

export function normalizePromoCode(value) {
  return String(value || '').trim().toUpperCase();
}
