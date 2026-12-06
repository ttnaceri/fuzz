const LEGACY_PROMO_TABLES = ['promo_codes', 'promo_code_redemptions'];
const PROMO_SCHEMA_MIGRATION = 'promo_rewards_v2';
export const NO_DATE_PROMO_EXPIRY = '9999-12-31T23:59:59.999Z';

export class PromoCodeError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'PromoCodeError';
    this.status = status;
  }
}

export async function ensurePromoCodeTables(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS promo_codes_v2 (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL COLLATE NOCASE UNIQUE,
      discount_percent INTEGER,
      credit_amount REAL NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
      discount_scope TEXT NOT NULL DEFAULT 'all_games'
        CHECK (discount_scope IN ('all_games', 'specific_game')),
      game_id TEXT,
      expires_at DATETIME NOT NULL,
      has_date_expiry INTEGER NOT NULL DEFAULT 1 CHECK (has_date_expiry IN (0, 1)),
      max_redemptions INTEGER CHECK (max_redemptions IS NULL OR max_redemptions > 0),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      CHECK (discount_percent IS NULL OR discount_percent BETWEEN 1 AND 100),
      CHECK (discount_percent IS NOT NULL OR credit_amount > 0),
      CHECK (discount_percent IS NULL OR discount_scope = 'all_games' OR game_id IS NOT NULL)
    )
  `).run();

  const promoColumns = await db.prepare('PRAGMA table_info(promo_codes_v2)').all();
  const columnNames = new Set((promoColumns.results || []).map((column) => column.name));
  if (!columnNames.has('has_date_expiry')) {
    await db.prepare(`
      ALTER TABLE promo_codes_v2
      ADD COLUMN has_date_expiry INTEGER NOT NULL DEFAULT 1 CHECK (has_date_expiry IN (0, 1))
    `).run();
  }
  if (!columnNames.has('max_redemptions')) {
    await db.prepare(`
      ALTER TABLE promo_codes_v2
      ADD COLUMN max_redemptions INTEGER CHECK (max_redemptions IS NULL OR max_redemptions > 0)
    `).run();
  }

  await db.prepare(`
    CREATE TABLE IF NOT EXISTS promo_code_redemptions_v2 (
      id TEXT PRIMARY KEY,
      promo_code_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      redeemed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      wallet_credited_at DATETIME,
      discount_redeemed_at DATETIME,
      discount_claim_id TEXT,
      UNIQUE (promo_code_id, user_id),
      FOREIGN KEY (promo_code_id) REFERENCES promo_codes_v2(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).run();

  await db.prepare(`
    CREATE TABLE IF NOT EXISTS promo_code_schema_migrations (
      migration_key TEXT PRIMARY KEY,
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  const migration = await db.prepare(`
    SELECT migration_key FROM promo_code_schema_migrations WHERE migration_key = ?
  `).bind(PROMO_SCHEMA_MIGRATION).first();
  if (migration) return;

  const tables = await db.prepare(`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (?, ?)
  `).bind(...LEGACY_PROMO_TABLES).all();
  const legacyTableNames = new Set((tables.results || []).map((table) => table.name));

  if (legacyTableNames.has('promo_codes')) {
    await db.prepare(`
      INSERT OR IGNORE INTO promo_codes_v2 (
        id, code, discount_percent, credit_amount, discount_scope, game_id, expires_at, created_at
      )
      SELECT id, code, discount_percent, 0, 'all_games', NULL, expires_at, created_at
      FROM promo_codes
      WHERE datetime(expires_at) > CURRENT_TIMESTAMP
    `).run();
  }

  if (legacyTableNames.has('promo_code_redemptions')) {
    await db.prepare(`
      INSERT OR IGNORE INTO promo_code_redemptions_v2 (
        id, promo_code_id, user_id, redeemed_at, wallet_credited_at, discount_redeemed_at
      )
      SELECT r.id, r.promo_code_id, r.user_id, r.redeemed_at, NULL, r.redeemed_at
      FROM promo_code_redemptions r
      JOIN promo_codes_v2 p ON p.id = r.promo_code_id
    `).run();
  }

  await db.prepare(`
    INSERT OR IGNORE INTO promo_code_schema_migrations (migration_key) VALUES (?)
  `).bind(PROMO_SCHEMA_MIGRATION).run();
}

export async function deleteExpiredPromoCodes(db) {
  await ensurePromoCodeTables(db);
  const result = await db.prepare(`
    DELETE FROM promo_codes_v2
    WHERE (has_date_expiry = 1 AND datetime(expires_at) <= CURRENT_TIMESTAMP)
      OR (
        max_redemptions IS NOT NULL
        AND (
          SELECT COUNT(*) FROM promo_code_redemptions_v2 r
          WHERE r.promo_code_id = promo_codes_v2.id
        ) >= max_redemptions
        AND NOT EXISTS (
          SELECT 1 FROM promo_code_redemptions_v2 r
          WHERE r.promo_code_id = promo_codes_v2.id
            AND r.wallet_credited_at IS NOT NULL
            AND r.discount_redeemed_at IS NULL
        )
      )
  `).run();
  const tables = await db.prepare(`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?
  `).bind('promo_codes').all();
  if ((tables.results || []).length) {
    await db.prepare("DELETE FROM promo_codes WHERE datetime(expires_at) <= CURRENT_TIMESTAMP").run();
  }
  return result;
}

export function normalizePromoCode(value) {
  return String(value || '').trim().toUpperCase();
}

export async function validatePromoCode(db, userId, rawCode, { allowRedeemedWallet = false } = {}) {
  const code = normalizePromoCode(rawCode);
  if (!code) throw new PromoCodeError('Promokod kiriting', 400);

  await ensurePromoCodeTables(db);
  const promo = await db.prepare(`
    SELECT p.id, p.code, p.discount_percent, p.credit_amount, p.discount_scope, p.game_id,
      g.title AS game_title, p.expires_at, p.has_date_expiry, p.max_redemptions,
      (
        SELECT COUNT(*) FROM promo_code_redemptions_v2 r
        WHERE r.promo_code_id = p.id
      ) AS redemption_count
    FROM promo_codes_v2 p
    LEFT JOIN games g ON g.id = p.game_id
    WHERE p.code = ?
      AND (p.has_date_expiry = 0 OR datetime(p.expires_at) > CURRENT_TIMESTAMP)
  `).bind(code).first();
  if (!promo) throw new PromoCodeError('Promokod noto‘g‘ri yoki muddati tugagan', 404);

  const redemption = await db.prepare(`
    SELECT wallet_credited_at, discount_redeemed_at
    FROM promo_code_redemptions_v2
    WHERE promo_code_id = ? AND user_id = ?
  `).bind(promo.id, userId).first();
  if (
    !redemption
    && promo.max_redemptions != null
    && Number(promo.redemption_count) >= Number(promo.max_redemptions)
  ) {
    throw new PromoCodeError('Bu promokoddan foydalanish limiti tugagan', 409);
  }
  const walletRedeemed = Boolean(redemption?.wallet_credited_at);
  const discountAvailable = promo.discount_percent != null
    && (!redemption || (walletRedeemed && !redemption.discount_redeemed_at));

  if (redemption && !discountAvailable && !(allowRedeemedWallet && walletRedeemed)) {
    throw new PromoCodeError('Bu promokoddan avval foydalangansiz', 409);
  }

  return {
    promo,
    redemption,
    walletRedeemed,
    discountAvailable,
  };
}

export async function redeemPromoCode(db, userId, rawCode) {
  const state = await validatePromoCode(db, userId, rawCode, { allowRedeemedWallet: true });
  const { promo, walletRedeemed } = state;
  if (walletRedeemed) {
    const user = await db.prepare('SELECT balance FROM users WHERE id = ?').bind(userId).first();
    return { ...state, creditGranted: 0, balance: Number(user?.balance || 0) };
  }
  if (Number(promo.credit_amount) <= 0) {
    throw new PromoCodeError('Bu promokod Fuzz balansini oshirmaydi', 400);
  }

  const redemptionId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(`
      INSERT INTO promo_code_redemptions_v2 (
        id, promo_code_id, user_id, redeemed_at, wallet_credited_at, discount_redeemed_at
      )
      SELECT ?, p.id, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
        CASE WHEN p.discount_percent IS NULL THEN CURRENT_TIMESTAMP ELSE NULL END
      FROM promo_codes_v2 p
      WHERE p.id = ? AND p.credit_amount > 0
        AND (p.has_date_expiry = 0 OR datetime(p.expires_at) > CURRENT_TIMESTAMP)
        AND (
          p.max_redemptions IS NULL
          OR (
            SELECT COUNT(*) FROM promo_code_redemptions_v2 r
            WHERE r.promo_code_id = p.id
          ) < p.max_redemptions
        )
        AND EXISTS (SELECT 1 FROM users WHERE id = ?)
        AND NOT EXISTS (
          SELECT 1 FROM promo_code_redemptions_v2
          WHERE promo_code_id = p.id AND user_id = ?
        )
    `).bind(redemptionId, userId, promo.id, userId, userId),
    db.prepare(`
      UPDATE users
      SET balance = ROUND(COALESCE(balance, 0) + ?, 2)
      WHERE id = ? AND EXISTS (
        SELECT 1 FROM promo_code_redemptions_v2
        WHERE id = ? AND wallet_credited_at IS NOT NULL
      )
    `).bind(Number(promo.credit_amount), userId, redemptionId),
  ]);

  if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
    const latest = await validatePromoCode(db, userId, rawCode, { allowRedeemedWallet: true });
    if (latest.walletRedeemed) {
      const user = await db.prepare('SELECT balance FROM users WHERE id = ?').bind(userId).first();
      return { ...latest, creditGranted: 0, balance: Number(user?.balance || 0) };
    }
    throw new PromoCodeError('Promokodni ishlatib bo‘lmadi, qayta urinib ko‘ring', 409);
  }
  if (Number(results?.[1]?.meta?.changes || 0) !== 1) {
    await db.prepare('DELETE FROM promo_code_redemptions_v2 WHERE id = ?').bind(redemptionId).run();
    throw new Error('Fuzz balansiga mukofotni yozib bo‘lmadi');
  }

  const user = await db.prepare('SELECT balance FROM users WHERE id = ?').bind(userId).first();
  return {
    ...state,
    walletRedeemed: true,
    creditGranted: Number(promo.credit_amount),
    balance: Number(user?.balance || 0),
  };
}
