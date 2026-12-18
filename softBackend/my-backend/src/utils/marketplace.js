import { ensureFuzzSecureSchema } from './fuzzSecure.js';

const schemaPromises = new WeakMap();
const CREATOR_AGE_REQUIREMENT_MS = 7 * 24 * 60 * 60 * 1000;
const CREATOR_TOP_UP_REQUIREMENT_CENTS = 500;

export const MARKETPLACE_ASSET_MAX_BYTES = 1_500_000;
export const MARKETPLACE_SKIN_ASSET_MAX_BYTES = 10_000_000;
export const MARKETPLACE_ASSET_CHUNK_BYTES = 1_000_000;
export const CREATOR_TERMS_VERSION = '2026-12-13';
export const CREATOR_PRIVACY_VERSION = '2026-12-14';

export function parseMarketplacePrice(value, { allowFree = false, minimum } = {}) {
  const price = Number(value);
  const minimumPrice = minimum ?? (allowFree ? 0 : 0.01);
  if (!Number.isFinite(price) || price < minimumPrice || price > 100000) return null;
  return Math.round(price * 100) / 100;
}

export function normalizeMarketplaceCaseContents(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) return null;

  const seen = new Set();
  let totalProbability = 0;
  const contents = [];
  for (const entry of value) {
    const skinItemId = typeof entry?.skinItemId === 'string' ? entry.skinItemId.trim() : '';
    const probability = Number(entry?.probability);
    const probabilityCents = Math.round(probability * 100);
    if (
      !/^[A-Za-z0-9_-]{1,64}$/.test(skinItemId)
      || seen.has(skinItemId)
      || !Number.isFinite(probability)
      || probability <= 0
      || probability > 100
      || Math.abs(probability * 100 - probabilityCents) > 1e-8
    ) return null;

    seen.add(skinItemId);
    totalProbability += probabilityCents;
    contents.push({ skinItemId, probability: probabilityCents / 100 });
  }

  return totalProbability === 10000 ? contents : null;
}

export async function getActiveMarketplaceSkins(db, caseContents) {
  if (!Array.isArray(caseContents) || caseContents.length === 0) return [];
  const placeholders = caseContents.map(() => '?').join(', ');
  const result = await db.prepare(`
    SELECT id, seller_id, title, price, game_id, skin_id, skin_json_asset_key,
      asset_key, weapon_type, image_url
    FROM marketplace_items
    WHERE item_type = 'skin' AND status = 'active' AND id IN (${placeholders})
  `).bind(...caseContents.map((content) => content.skinItemId)).all();
  return result.results || [];
}

const ASSET_TYPES = new Map([
  ['.zip', 'application/zip'],
  ['.7z', 'application/x-7z-compressed'],
  ['.rar', 'application/vnd.rar'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.glb', 'model/gltf-binary'],
  ['.fbx', 'application/octet-stream'],
  ['.json', 'application/json'],
]);

export function normalizeMarketplaceAssetName(value) {
  const fileName = String(value || '').split(/[\\/]/).pop() || '';
  const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  const extension = safeName.slice(safeName.lastIndexOf('.')).toLowerCase();
  const contentType = ASSET_TYPES.get(extension);
  if (!contentType || safeName.startsWith('.') || safeName.length < extension.length + 1) {
    return null;
  }
  return { fileName: safeName, contentType };
}

export async function readMarketplaceAssetBody(body, maxBytes = MARKETPLACE_ASSET_MAX_BYTES) {
  if (!body) throw new Error('ASSET_BODY_REQUIRED');

  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        try {
          await reader.cancel();
        } catch (error) {
          console.error('[marketplace] Could not cancel oversized asset upload:', error?.message || error);
        }
        throw new Error('ASSET_SIZE_LIMIT_EXCEEDED');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function normalizeMarketplaceAssetBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value) && value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    return Uint8Array.from(value);
  }
  throw new Error('Stored marketplace asset is not a D1 BLOB');
}

async function ensureColumn(db, table, column, definition) {
  const columns = await db.prepare(`PRAGMA table_info(${table})`).all();
  if ((columns.results || []).some((entry) => entry.name === column)) return;
  try {
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
  } catch (error) {
    const updated = await db.prepare(`PRAGMA table_info(${table})`).all();
    if (!(updated.results || []).some((entry) => entry.name === column)) throw error;
  }
}

export async function getCreatorEligibility(db, userId, now = Date.now()) {
  await ensureFuzzSecureSchema(db);
  const [user, payments, bans] = await Promise.all([
    db.prepare(`
      SELECT id, role, created_at,
        CASE WHEN julianday(created_at) < julianday('now', '-7 days') THEN 1 ELSE 0 END AS account_age_met
      FROM users WHERE id = ?
    `).bind(userId).first(),
    db.prepare(`
      SELECT MIN(CASE WHEN amount_usd > 0 THEN created_at END) AS first_payment_at,
        COALESCE(SUM(CASE WHEN amount_usd > 0 THEN amount_usd ELSE 0 END), 0) AS total_top_ups,
        CASE WHEN MIN(CASE WHEN amount_usd > 0 THEN created_at END) < datetime('now', '-7 days')
          THEN 1 ELSE 0 END AS first_payment_age_met
      FROM payments WHERE user_id = ?
    `).bind(userId).first(),
    db.prepare(`
      SELECT MAX(unbanned_at) AS latest_unban_at,
        MAX(CASE WHEN unbanned_at IS NULL THEN 1 ELSE 0 END) AS active_ban
      FROM user_ban_history WHERE user_id = ?
    `).bind(userId).first(),
  ]);
  if (!user) throw new Error('Creator eligibility user does not exist');

  const latestUnbanAt = bans?.latest_unban_at == null ? null : Number(bans.latest_unban_at);
  const availableAt = latestUnbanAt == null ? null : latestUnbanAt + CREATOR_AGE_REQUIREMENT_MS;
  const totalTopUpCents = Math.round(Number(payments?.total_top_ups || 0) * 100);
  const accountAgeMet = Number(user.account_age_met) === 1;
  const firstPaymentAgeMet = Number(payments?.first_payment_age_met) === 1;
  const minimumTopUpMet = totalTopUpCents >= CREATOR_TOP_UP_REQUIREMENT_CENTS;
  const banCooldownMet = !Number(bans?.active_ban || 0)
    && (availableAt == null || now > availableAt);

  return {
    eligible: accountAgeMet && firstPaymentAgeMet && minimumTopUpMet && banCooldownMet
      && user.role !== 'banned',
    accountAge: { met: accountAgeMet, createdAt: user.created_at },
    firstPaymentAge: { met: firstPaymentAgeMet, paidAt: payments?.first_payment_at || null },
    minimumTopUp: {
      met: minimumTopUpMet,
      total: totalTopUpCents / 100,
      required: CREATOR_TOP_UP_REQUIREMENT_CENTS / 100,
    },
    banCooldown: { met: banCooldownMet, availableAt },
  };
}

export async function ensureMarketplaceSchema(db) {
  let migration = schemaPromises.get(db);
  if (!migration) {
    migration = (async () => {
      const statements = [
        `CREATE TABLE IF NOT EXISTS creator_consents (
          user_id TEXT NOT NULL,
          creator_type TEXT NOT NULL CHECK (creator_type IN ('merchant', 'developer')),
          terms_version TEXT NOT NULL,
          privacy_version TEXT NOT NULL,
          accepted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (user_id, creator_type)
        )`,
        `CREATE TABLE IF NOT EXISTS creator_applications (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          application_type TEXT NOT NULL CHECK (application_type IN ('merchant', 'developer')),
          title TEXT NOT NULL,
          request_data TEXT NOT NULL,
          asset_key TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (user_id, application_type)
        )`,
        `CREATE TABLE IF NOT EXISTS creator_assets (
          asset_key TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          file_name TEXT NOT NULL DEFAULT 'download.bin',
          file_data BLOB,
          is_linked INTEGER NOT NULL DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS creator_asset_chunks (
          asset_key TEXT NOT NULL,
          chunk_index INTEGER NOT NULL,
          file_data BLOB NOT NULL,
          PRIMARY KEY (asset_key, chunk_index)
        )`,
        `CREATE TABLE IF NOT EXISTS marketplace_items (
          id TEXT PRIMARY KEY,
          seller_id TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          item_type TEXT NOT NULL DEFAULT 'skin',
          game_id TEXT,
          skin_id TEXT,
          skin_json_asset_key TEXT,
          price REAL NOT NULL CHECK (price >= 0),
          image_url TEXT NOT NULL DEFAULT '',
          asset_key TEXT NOT NULL,
          weapon_type TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS marketplace_purchases (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL,
          buyer_id TEXT NOT NULL,
          seller_id TEXT NOT NULL,
          price REAL NOT NULL CHECK (price >= 0),
          expires_at DATETIME,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (item_id, buyer_id)
        )`,
        `CREATE TABLE IF NOT EXISTS marketplace_case_contents (
          case_item_id TEXT NOT NULL,
          skin_item_id TEXT NOT NULL,
          probability REAL NOT NULL CHECK (probability > 0 AND probability <= 100),
          skin_price REAL NOT NULL CHECK (skin_price >= 0),
          PRIMARY KEY (case_item_id, skin_item_id)
        )`,
        `CREATE TABLE IF NOT EXISTS marketplace_case_purchases (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL,
          buyer_id TEXT NOT NULL,
          seller_id TEXT NOT NULL,
          price REAL NOT NULL CHECK (price >= 0),
          idempotency_key TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (buyer_id, idempotency_key)
        )`,
        `CREATE TABLE IF NOT EXISTS marketplace_case_openings (
          purchase_id TEXT PRIMARY KEY,
          buyer_id TEXT NOT NULL,
          case_item_id TEXT NOT NULL,
          skin_item_id TEXT NOT NULL,
          reward_price REAL NOT NULL CHECK (reward_price >= 0),
          case_seller_payout REAL NOT NULL CHECK (case_seller_payout >= 0),
          skin_seller_payout REAL NOT NULL CHECK (skin_seller_payout >= 0),
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS addons (
          id TEXT PRIMARY KEY,
          game_id TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          image_url TEXT NOT NULL DEFAULT '',
          asset_key TEXT NOT NULL,
          mod_type TEXT NOT NULL DEFAULT 'other',
          weapon_type TEXT NOT NULL DEFAULT '',
          developer_id TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS creator_notices (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          notice_type TEXT NOT NULL,
          message TEXT NOT NULL,
          read_at DATETIME,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS payments (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          amount_usd REAL,
          stars_paid INTEGER,
          charge_id TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
        'CREATE INDEX IF NOT EXISTS idx_marketplace_items_active ON marketplace_items(status, created_at DESC)',
        'CREATE INDEX IF NOT EXISTS idx_marketplace_items_seller ON marketplace_items(seller_id, created_at DESC)',
        'CREATE INDEX IF NOT EXISTS idx_marketplace_purchases_buyer ON marketplace_purchases(buyer_id, created_at DESC)',
        'CREATE INDEX IF NOT EXISTS idx_marketplace_case_purchases_buyer ON marketplace_case_purchases(buyer_id, created_at DESC)',
        'CREATE INDEX IF NOT EXISTS idx_marketplace_case_purchases_item ON marketplace_case_purchases(item_id, created_at DESC)',
        'CREATE INDEX IF NOT EXISTS idx_marketplace_case_openings_buyer ON marketplace_case_openings(buyer_id, created_at DESC)',
        'CREATE INDEX IF NOT EXISTS idx_marketplace_case_contents_case ON marketplace_case_contents(case_item_id)',
        'CREATE INDEX IF NOT EXISTS idx_creator_applications_type ON creator_applications(application_type, created_at)',
        'CREATE INDEX IF NOT EXISTS idx_creator_assets_owner ON creator_assets(owner_id, created_at DESC)',
        'CREATE INDEX IF NOT EXISTS idx_creator_notices_user ON creator_notices(user_id, created_at DESC)',
        'CREATE INDEX IF NOT EXISTS idx_payments_user_created ON payments(user_id, created_at)',
      ];
      for (const sql of statements) await db.prepare(sql).run();

      await ensureColumn(db, 'games', 'supports_mods', 'INTEGER NOT NULL DEFAULT 0');
      await ensureColumn(db, 'addons', 'mod_type', "TEXT NOT NULL DEFAULT 'other'");
      await ensureColumn(db, 'addons', 'weapon_type', "TEXT NOT NULL DEFAULT ''");
      await ensureColumn(db, 'marketplace_items', 'weapon_type', "TEXT NOT NULL DEFAULT ''");
      await ensureColumn(db, 'marketplace_items', 'skin_id', 'TEXT');
      await ensureColumn(db, 'marketplace_items', 'skin_json_asset_key', 'TEXT');
      await ensureColumn(db, 'marketplace_purchases', 'expires_at', 'DATETIME');
      await db.prepare(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_marketplace_items_game_skin_id
        ON marketplace_items(game_id, skin_id)
        WHERE item_type = 'skin' AND skin_id IS NOT NULL
      `).run();
      await ensureColumn(db, 'addons', 'developer_id', 'TEXT');
      await ensureColumn(db, 'games', 'developer_id', 'TEXT');
      await ensureColumn(db, 'creator_assets', 'file_name', "TEXT NOT NULL DEFAULT 'download.bin'");
      await ensureColumn(db, 'creator_assets', 'file_data', 'BLOB');
    })();
    schemaPromises.set(db, migration);
  }

  try {
    await migration;
  } catch (error) {
    schemaPromises.delete(db);
    throw error;
  }
}