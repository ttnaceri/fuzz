import { Hono } from 'hono';
import { isAdminRole, requireAuth } from './middleware/auth.js';
import { normalizeGameInstallUrl } from './utils/gameMetadata.js';
import {
  CREATOR_PRIVACY_VERSION,
  CREATOR_TERMS_VERSION,
  ensureMarketplaceSchema,
  getCreatorEligibility,
  getActiveMarketplaceSkins,
  MARKETPLACE_ASSET_MAX_BYTES,
  MARKETPLACE_ASSET_CHUNK_BYTES,
  MARKETPLACE_SKIN_ASSET_MAX_BYTES,
  normalizeMarketplaceAssetBytes,
  normalizeMarketplaceAssetName,
  normalizeMarketplaceCaseContents,
  parseMarketplacePrice,
  readMarketplaceAssetBody,
} from './utils/marketplace.js';
import { invalidateMultiplayerSkinInventoryCache, requireSecurityCooldown } from './userIndex.js';
import { publishRealtimeEvents, publishRealtimeEvent } from './utils/realtimeEvents.js';

const marketplaceApp = new Hono();

function text(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function readAssetKey(value) {
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : '';
}

function secureIntegerBelow(maximum) {
  const range = 0x100000000;
  const limit = Math.floor(range / maximum) * maximum;
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= limit);
  return value[0] % maximum;
}

function chooseMarketplaceCaseReward(contents) {
  const draw = secureIntegerBelow(10000);
  let threshold = 0;
  for (const content of contents) {
    threshold += Math.round(Number(content.probability) * 100);
    if (draw < threshold) return content;
  }
  throw new Error('MARKETPLACE_CASE_PROBABILITIES_INVALID');
}

async function getOwnedUnlinkedAsset(db, key, userId) {
  const row = await db.prepare(
    `SELECT owner_id, is_linked, file_name,
      (file_data IS NOT NULL OR EXISTS (
        SELECT 1 FROM creator_asset_chunks WHERE asset_key = creator_assets.asset_key
      )) AS has_file
     FROM creator_assets WHERE asset_key = ?`
  ).bind(key).first();
  if (!row || row.owner_id !== userId || Number(row.is_linked) || !Number(row.has_file)) return null;
  return row;
}

async function requireCurrentConsent(db, userId, type) {
  return db.prepare(`
    SELECT 1 AS accepted FROM creator_consents
    WHERE user_id = ? AND creator_type = ? AND terms_version = ? AND privacy_version = ?
  `).bind(userId, type, CREATOR_TERMS_VERSION, CREATOR_PRIVACY_VERSION).first();
}

async function checkCreatorEligibility(c, userId) {
  const eligibility = await getCreatorEligibility(c.env.DB, userId);
  if (eligibility.eligible) return null;
  return c.json({
    error: 'Sotuvchi yoki dasturchi bo‘lish talablariga hali javob bermaysiz',
    eligibility,
  }, 403);
}

marketplaceApp.get('/marketplace', async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const items = await c.env.DB.prepare(`
      SELECT items.id, items.seller_id, users.username AS seller_name,
        items.title, items.description, items.item_type, items.game_id,
        games.title AS game_title, items.price, items.image_url, items.weapon_type, items.created_at
      FROM marketplace_items AS items
      JOIN users ON users.id = items.seller_id
      LEFT JOIN games ON games.id = items.game_id
      WHERE items.status = 'active'
      ORDER BY items.created_at DESC
      LIMIT 200
    `).all();
    const listings = items.results || [];
    const caseIds = listings.filter((item) => item.item_type === 'case').map((item) => item.id);
    const caseContents = caseIds.length
      ? await c.env.DB.prepare(`
        SELECT contents.case_item_id, contents.skin_item_id, contents.probability,
          contents.skin_price, skins.title AS skin_title, skins.skin_id,
          skins.game_id, games.title AS game_title
        FROM marketplace_case_contents AS contents
        JOIN marketplace_items AS skins ON skins.id = contents.skin_item_id
        LEFT JOIN games ON games.id = skins.game_id
        WHERE contents.case_item_id IN (${caseIds.map(() => '?').join(', ')})
        ORDER BY contents.case_item_id, skins.title
      `).bind(...caseIds).all()
      : { results: [] };
    const contentsByCase = new Map();
    for (const content of caseContents.results || []) {
      const contents = contentsByCase.get(content.case_item_id) || [];
      contents.push(content);
      contentsByCase.set(content.case_item_id, contents);
    }
    return c.json({
      items: listings.map((item) => ({
        ...item,
        case_contents: contentsByCase.get(item.id) || [],
      })),
    });
  } catch (error) {
    console.error('[marketplace] Could not load listings:', error?.message || error);
    return c.json({ error: 'Marketplace e’lonlarini yuklab bo‘lmadi' }, 500);
  }
});

marketplaceApp.get('/addons', async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const [addons, games] = await Promise.all([
      c.env.DB.prepare(`
        SELECT addons.id, addons.game_id, games.title AS game_title,
          addons.title, addons.description, addons.image_url, addons.asset_key,
          addons.mod_type, addons.weapon_type, addons.created_at
        FROM addons
        JOIN games ON games.id = addons.game_id AND games.supports_mods = 1
        WHERE addons.is_active = 1
        ORDER BY addons.created_at DESC
        LIMIT 200
      `).all(),
      c.env.DB.prepare(`
        SELECT id, title FROM games WHERE available = 1 AND supports_mods = 1 ORDER BY title
      `).all(),
    ]);
    return c.json({ addons: addons.results || [], games: games.results || [] });
  } catch (error) {
    console.error('[addons] Could not load mods:', error?.message || error);
    return c.json({ error: 'Add-ons ro‘yxatini yuklab bo‘lmadi' }, 500);
  }
});

marketplaceApp.post('/creator/mods', requireAuth, async (c) => {
  const user = c.get('user');
  const body = await c.req.json();
  const gameId = text(body.gameId, 128);
  const title = text(body.title, 160);
  const description = text(body.description, 3000);
  const assetKey = readAssetKey(body.assetKey);
  const modType = ['hud', 'vehicle', 'weapon', 'other'].includes(body.modType) ? body.modType : 'other';
  const weaponType = modType === 'weapon' ? text(body.weaponType, 160) : '';
  if (!gameId || !title || !assetKey || (modType === 'weapon' && !weaponType)) {
    return c.json({ error: 'O‘yin, nom, mod turi, qurol turi va mod faylini kiriting' }, 400);
  }
  try {
    await ensureMarketplaceSchema(c.env.DB);
    if (!await requireCurrentConsent(c.env.DB, user.id, 'developer')) {
      return c.json({ error: 'Avval developer shartlarini qabul qiling' }, 403);
    }
    const game = await c.env.DB.prepare(`
      SELECT id FROM games
      WHERE id = ? AND supports_mods = 1 AND developer_id = ?
    `).bind(gameId, user.id).first();
    if (!game) return c.json({ error: 'Bu o‘yin modlar uchun sizga tegishli emas' }, 403);
    const asset = await getOwnedUnlinkedAsset(c.env.DB, assetKey, user.id);
    if (!asset) return c.json({ error: 'Mod fayli topilmadi yoki allaqachon ishlatilgan' }, 409);
    const addonId = crypto.randomUUID();
    await c.env.DB.batch([
      c.env.DB.prepare(`
        INSERT INTO addons (
          id, game_id, title, description, image_url, asset_key,
          mod_type, weapon_type, developer_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        addonId,
        gameId,
        title,
        description,
        text(body.imageUrl, 2048),
        assetKey,
        modType,
        weaponType,
        user.id,
      ),
      c.env.DB.prepare('UPDATE creator_assets SET is_linked = 1 WHERE asset_key = ?').bind(assetKey),
    ]);
    return c.json({ addonId }, 201);
  } catch (error) {
    console.error('[creator/mods] Could not create mod:', error?.message || error);
    return c.json({ error: 'Modni yaratib bo‘lmadi' }, 500);
  }
});

marketplaceApp.get('/creator/mods', requireAuth, async (c) => {
  const user = c.get('user');
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const mods = await c.env.DB.prepare(`
      SELECT addons.id, addons.game_id, games.title AS game_title,
        addons.title, addons.description, addons.image_url, addons.asset_key,
        addons.mod_type, addons.weapon_type, addons.created_at
      FROM addons
      JOIN games ON games.id = addons.game_id
      WHERE addons.developer_id = ?
      ORDER BY addons.created_at DESC
    `).bind(user.id).all();
    return c.json({ mods: mods.results || [] });
  } catch (error) {
    console.error('[creator/mods] Could not load mods:', error?.message || error);
    return c.json({ error: 'Modlarni yuklab bo‘lmadi' }, 500);
  }
});

marketplaceApp.patch('/creator/mods/:id', requireAuth, async (c) => {
  const user = c.get('user');
  const body = await c.req.json();
  const title = text(body.title, 160);
  const description = text(body.description, 3000);
  const modType = ['hud', 'vehicle', 'weapon', 'other'].includes(body.modType) ? body.modType : 'other';
  const weaponType = modType === 'weapon' ? text(body.weaponType, 160) : '';
  if (!title || (modType === 'weapon' && !weaponType)) {
    return c.json({ error: 'Mod nomi va qurol turini kiriting' }, 400);
  }
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const result = await c.env.DB.prepare(`
      UPDATE addons
      SET title = ?, description = ?, image_url = ?, mod_type = ?, weapon_type = ?
      WHERE id = ? AND developer_id = ?
    `).bind(
      title,
      description,
      text(body.imageUrl, 2048),
      modType,
      weaponType,
      c.req.param('id'),
      user.id,
    ).run();
    if (!result.meta?.changes) return c.json({ error: 'Mod topilmadi yoki sizga tegishli emas' }, 404);
    return c.json({ success: true });
  } catch (error) {
    console.error('[creator/mods] Could not update mod:', error?.message || error);
    return c.json({ error: 'Modni tahrirlab bo‘lmadi' }, 500);
  }
});

marketplaceApp.delete('/creator/mods/:id', requireAuth, async (c) => {
  const user = c.get('user');
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const mod = await c.env.DB.prepare(`
      SELECT asset_key FROM addons WHERE id = ? AND developer_id = ?
    `).bind(c.req.param('id'), user.id).first();
    if (!mod) return c.json({ error: 'Mod topilmadi yoki sizga tegishli emas' }, 404);
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM addons WHERE id = ? AND developer_id = ?')
        .bind(c.req.param('id'), user.id),
      c.env.DB.prepare('DELETE FROM creator_assets WHERE asset_key = ? AND owner_id = ?')
        .bind(mod.asset_key, user.id),
    ]);
    return c.json({ success: true });
  } catch (error) {
    console.error('[creator/mods] Could not delete mod:', error?.message || error);
    return c.json({ error: 'Modni o‘chirib bo‘lmadi' }, 500);
  }
});

marketplaceApp.post('/marketplace/assets', requireAuth, async (c) => {
  const user = c.get('user');
  const assetType = c.req.query('assetType') || '';
  const skinAsset = ['skin-model', 'skin-json'].includes(assetType);
  const maxBytes = skinAsset ? MARKETPLACE_SKIN_ASSET_MAX_BYTES : MARKETPLACE_ASSET_MAX_BYTES;
  const asset = normalizeMarketplaceAssetName(c.req.query('filename'));
  if (!asset) return c.json({ error: 'Fayl turi qo‘llab-quvvatlanmaydi' }, 415);
  const extension = asset.fileName.slice(asset.fileName.lastIndexOf('.')).toLowerCase();
  if (
    (assetType === 'skin-model' && !['.glb', '.fbx'].includes(extension))
    || (assetType === 'skin-json' && extension !== '.json')
    || (!skinAsset && extension === '.json')
  ) return c.json({ error: 'Skin uchun mos fayl turini tanlang' }, 415);
  const contentLength = Number(c.req.header('Content-Length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return c.json({ error: `Fayl hajmi ${skinAsset ? '10 MB' : '1.5 MB'} dan oshmasligi kerak` }, 413);
  }
  if (!c.req.raw.body) return c.json({ error: 'Yuklash uchun fayl tanlang' }, 400);

  try {
    await ensureMarketplaceSchema(c.env.DB);
    const eligibilityError = await checkCreatorEligibility(c, user.id);
    if (eligibilityError) return eligibilityError;
    if (!await requireCurrentConsent(c.env.DB, user.id, 'merchant')) {
      return c.json({ error: 'Avval sotuvchi shartlarini qabul qiling' }, 403);
    }
    const recentUploads = await c.env.DB.prepare(`
      SELECT COUNT(*) AS count FROM creator_assets
      WHERE owner_id = ? AND created_at >= datetime('now', '-1 day')
    `).bind(user.id).first();
    if (Number(recentUploads?.count || 0) >= 10) {
      return c.json({ error: 'Bir kunda 10 ta fayldan ko‘p yuklash mumkin emas' }, 429);
    }

    const fileData = await readMarketplaceAssetBody(c.req.raw.body, maxBytes);
    if (!fileData.byteLength) return c.json({ error: 'Bo‘sh fayl yuklab bo‘lmaydi' }, 400);
    if (assetType === 'skin-json') {
      try {
        JSON.parse(new TextDecoder().decode(fileData));
      } catch {
        return c.json({ error: 'Skin JSON fayli yaroqsiz' }, 400);
      }
    }
    const assetKey = crypto.randomUUID();
    const assetStatements = [
      c.env.DB.prepare(`
        INSERT INTO creator_assets (asset_key, owner_id, size_bytes, file_name, file_data)
        VALUES (?, ?, ?, ?, ?)
      `).bind(assetKey, user.id, fileData.byteLength, asset.fileName, skinAsset ? null : fileData.buffer),
    ];
    if (skinAsset) {
      for (let offset = 0, chunkIndex = 0; offset < fileData.byteLength; offset += MARKETPLACE_ASSET_CHUNK_BYTES, chunkIndex += 1) {
        const chunk = fileData.slice(offset, offset + MARKETPLACE_ASSET_CHUNK_BYTES);
        assetStatements.push(c.env.DB.prepare(`
          INSERT INTO creator_asset_chunks (asset_key, chunk_index, file_data)
          VALUES (?, ?, ?)
        `).bind(assetKey, chunkIndex, chunk.buffer));
      }
    }
    await c.env.DB.batch(assetStatements);
    return c.json({
      assetKey,
      fileName: asset.fileName,
      sizeBytes: fileData.byteLength,
    }, 201);
  } catch (error) {
    if (error?.message === 'ASSET_SIZE_LIMIT_EXCEEDED') {
      return c.json({ error: `Fayl hajmi ${skinAsset ? '10 MB' : '1.5 MB'} dan oshmasligi kerak` }, 413);
    }
    console.error('[marketplace] Asset upload failed:', error?.message || error);
    return c.json({ error: 'Faylni D1 bazasiga saqlab bo‘lmadi' }, 500);
  }
});

marketplaceApp.get('/marketplace/assets/:key', requireAuth, async (c) => {
  const user = c.get('user');
  const key = readAssetKey(c.req.param('key'));
  if (!key) return c.json({ error: 'Fayl topilmadi' }, 404);

  try {
    await ensureMarketplaceSchema(c.env.DB);
    const [creatorAsset, marketplaceItem, addon, purchase] = await Promise.all([
      c.env.DB.prepare('SELECT owner_id FROM creator_assets WHERE asset_key = ?').bind(key).first(),
      c.env.DB.prepare(`
        SELECT seller_id FROM marketplace_items
        WHERE (asset_key = ? OR skin_json_asset_key = ?) AND status = 'active'
      `).bind(key, key).first(),
      c.env.DB.prepare('SELECT 1 AS found FROM addons WHERE asset_key = ? AND is_active = 1').bind(key).first(),
      c.env.DB.prepare(`
        SELECT 1 AS found FROM marketplace_purchases
        JOIN marketplace_items ON marketplace_items.id = marketplace_purchases.item_id
        WHERE (marketplace_items.asset_key = ? OR marketplace_items.skin_json_asset_key = ?)
          AND marketplace_purchases.buyer_id = ?
          AND (marketplace_purchases.expires_at IS NULL
            OR julianday(marketplace_purchases.expires_at) > julianday('now'))
      `).bind(key, key, user.id).first(),
    ]);
    const ownsAsset = creatorAsset?.owner_id === user.id || marketplaceItem?.seller_id === user.id;
    if (!ownsAsset && !addon && !purchase && !isAdminRole(user.role)) {
      return c.json({ error: 'Faylni yuklab olish uchun xarid qiling' }, 403);
    }

    const storedAsset = await c.env.DB.prepare(`
      SELECT file_data, file_name, size_bytes, asset_key
      FROM creator_assets WHERE asset_key = ?
    `).bind(key).first();
    if (!storedAsset) return c.json({ error: 'Fayl topilmadi' }, 404);
    let fileData;
    if (storedAsset.file_data) {
      fileData = normalizeMarketplaceAssetBytes(storedAsset.file_data);
    } else {
      const chunks = await c.env.DB.prepare(`
        SELECT chunk_index, file_data FROM creator_asset_chunks
        WHERE asset_key = ? ORDER BY chunk_index
      `).bind(key).all();
      const chunkRows = chunks.results || [];
      if (!chunkRows.length) return c.json({ error: 'Fayl topilmadi' }, 404);
      const chunkBytes = chunkRows.map((chunk, index) => {
        if (Number(chunk.chunk_index) !== index) throw new Error('Stored marketplace asset has missing chunks');
        return normalizeMarketplaceAssetBytes(chunk.file_data);
      });
      fileData = new Uint8Array(chunkBytes.reduce((size, chunk) => size + chunk.byteLength, 0));
      let offset = 0;
      for (const chunk of chunkBytes) {
        fileData.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }
    if (fileData.byteLength !== Number(storedAsset.size_bytes)) {
      console.error('[marketplace] Stored asset size does not match its metadata:', key);
      return c.json({ error: 'Fayl ma’lumotlari buzilgan' }, 500);
    }
    const storedName = normalizeMarketplaceAssetName(storedAsset.file_name);
    const fileName = storedName?.fileName || 'download.bin';
    return new Response(fileData, {
      headers: {
        'Content-Type': storedName?.contentType || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'X-File-Name': encodeURIComponent(fileName),
        'Content-Length': String(fileData.byteLength),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('[marketplace] Asset download failed:', error?.message || error);
    return c.json({ error: 'Faylni yuklab bo‘lmadi' }, 500);
  }
});

marketplaceApp.get('/marketplace/purchases', requireAuth, async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const userId = c.get('user').id;
    const [purchases, casePurchases] = await Promise.all([
      c.env.DB.prepare(`
      SELECT purchases.id AS purchase_id, purchases.price, purchases.created_at,
        items.id AS item_id, items.title, items.image_url, items.asset_key,
        items.item_type, items.skin_json_asset_key
      FROM marketplace_purchases AS purchases
      JOIN marketplace_items AS items ON items.id = purchases.item_id
      WHERE purchases.buyer_id = ?
      ORDER BY purchases.created_at DESC
      LIMIT 200
    `).bind(userId).all(),
      c.env.DB.prepare(`
        SELECT purchases.id AS purchase_id, purchases.price, purchases.created_at,
          items.id AS item_id, items.title, items.image_url, items.item_type,
          openings.skin_item_id AS reward_item_id, skins.title AS reward_title,
          skins.skin_id AS reward_skin_id
        FROM marketplace_case_purchases AS purchases
        JOIN marketplace_items AS items ON items.id = purchases.item_id
        LEFT JOIN marketplace_case_openings AS openings ON openings.purchase_id = purchases.id
        LEFT JOIN marketplace_items AS skins ON skins.id = openings.skin_item_id
        WHERE purchases.buyer_id = ?
        ORDER BY purchases.created_at DESC
        LIMIT 200
      `).bind(userId).all(),
    ]);
    return c.json({
      purchases: [
        ...(purchases.results || []),
        ...(casePurchases.results || []).map((purchase) => ({
          ...purchase,
          opened: Boolean(purchase.reward_item_id),
        })),
      ].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 200),
    });
  } catch (error) {
    console.error('[marketplace] Could not load purchases:', error?.message || error);
    return c.json({ error: 'Xaridlar tarixini yuklab bo‘lmadi' }, 500);
  }
});

marketplaceApp.post('/marketplace/:itemId/purchase', requireAuth, requireSecurityCooldown, async (c) => {
  const user = c.get('user');
  const itemId = c.req.param('itemId');
  const purchaseId = crypto.randomUUID();

  try {
    await ensureMarketplaceSchema(c.env.DB);
    const item = await c.env.DB.prepare(`
      SELECT id, seller_id, price, status, item_type FROM marketplace_items WHERE id = ?
    `).bind(itemId).first();
    if (!item || item.status !== 'active') return c.json({ error: 'E’lon topilmadi' }, 404);
    if (item.item_type === 'case') {
      return c.json({ error: 'Case mahsulotini alohida xarid qilish endpointidan oling' }, 400);
    }
    if (item.seller_id === user.id) return c.json({ error: 'O‘z mahsulotingizni sotib ololmaysiz' }, 400);

    const existing = await c.env.DB.prepare(`
      SELECT 1 AS owned FROM marketplace_purchases WHERE item_id = ? AND buyer_id = ?
    `).bind(itemId, user.id).first();
    if (existing) return c.json({ error: 'Bu mahsulot avval xarid qilingan' }, 409);

    const price = parseMarketplacePrice(item.price, {
      minimum: item.item_type === 'skin' ? 0.03 : 0.01,
    });
    if (price == null) {
      return c.json({
        error: item.item_type === 'skin'
          ? 'Skin narxi kamida $0.03 bo‘lishi kerak'
          : 'Mahsulot narxi noto‘g‘ri',
      }, 400);
    }
    const debit = await c.env.DB.prepare(`
      UPDATE users SET balance = ROUND(COALESCE(balance, 0) - ?, 2)
      WHERE id = ? AND COALESCE(balance, 0) >= ?
      RETURNING balance
    `).bind(price, user.id, price).first();
    if (!debit) return c.json({ error: 'Fuzz Wallet balansingiz yetarli emas' }, 400);

    let results;
    try {
      results = await c.env.DB.batch([
        c.env.DB.prepare(`
          INSERT INTO marketplace_purchases (id, item_id, buyer_id, seller_id, price)
          SELECT ?, ?, ?, ?, ?
          WHERE EXISTS (
            SELECT 1 FROM marketplace_items WHERE id = ? AND seller_id = ? AND status = 'active'
          )
        `).bind(purchaseId, itemId, user.id, item.seller_id, price, itemId, item.seller_id),
        c.env.DB.prepare(`
          UPDATE users SET balance = ROUND(COALESCE(balance, 0) + ?, 2)
          WHERE id = ? AND EXISTS (
            SELECT 1 FROM marketplace_purchases WHERE id = ? AND buyer_id = ?
          )
        `).bind(price, item.seller_id, purchaseId, user.id),
      ]);
    } catch (error) {
      await c.env.DB.prepare('UPDATE users SET balance = ROUND(COALESCE(balance, 0) + ?, 2) WHERE id = ?')
        .bind(price, user.id).run();
      if (String(error?.message || error).toLowerCase().includes('unique')) {
        return c.json({ error: 'Bu mahsulot avval xarid qilingan' }, 409);
      }
      throw error;
    }

    const purchaseCreated = Number(results?.[0]?.meta?.changes || 0) === 1;
    const sellerCredited = Number(results?.[1]?.meta?.changes || 0) === 1;
    if (!purchaseCreated || !sellerCredited) {
      await c.env.DB.prepare('DELETE FROM marketplace_purchases WHERE id = ?').bind(purchaseId).run();
      await c.env.DB.prepare('UPDATE users SET balance = ROUND(COALESCE(balance, 0) + ?, 2) WHERE id = ?')
        .bind(price, user.id).run();
      return c.json({ error: 'Xarid yakunlanmadi; mablag‘ balansingizga qaytarildi' }, 409);
    }

    await publishRealtimeEvents(c.env, user.id, ['account.updated', 'library.updated']);
    await publishRealtimeEvent(c.env, item.seller_id, 'account.updated');
    return c.json({
      success: true,
      purchaseId,
      price,
      newBalance: Number(debit.balance),
    }, 201);
  } catch (error) {
    console.error('[marketplace] Purchase failed:', error?.message || error);
    return c.json({ error: 'Marketplace xaridini yakunlab bo‘lmadi' }, 500);
  }
});

marketplaceApp.post('/marketplace/:itemId/case-purchase', requireAuth, requireSecurityCooldown, async (c) => {
  const user = c.get('user');
  const itemId = c.req.param('itemId');
  let idempotencyKey = '';

  try {
    await ensureMarketplaceSchema(c.env.DB);
    const body = await c.req.json();
    idempotencyKey = text(body?.idempotencyKey, 100);
    if (!/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey)) {
      return c.json({ error: 'Idempotency key noto‘g‘ri' }, 400);
    }
    const priorPurchase = await c.env.DB.prepare(`
      SELECT id, item_id FROM marketplace_case_purchases WHERE buyer_id = ? AND idempotency_key = ?
    `).bind(user.id, idempotencyKey).first();
    if (priorPurchase) {
      if (priorPurchase.item_id !== itemId) {
        return c.json({ error: 'Idempotency key boshqa case xaridida ishlatilgan' }, 409);
      }
      return c.json({ success: true, purchaseId: priorPurchase.id, replayed: true });
    }

    const item = await c.env.DB.prepare(`
      SELECT id, seller_id, price, status, item_type FROM marketplace_items WHERE id = ?
    `).bind(itemId).first();
    if (!item || item.item_type !== 'case' || item.status !== 'active') {
      return c.json({ error: 'Case topilmadi' }, 404);
    }
    if (item.seller_id === user.id) return c.json({ error: 'O‘z mahsulotingizni sotib ololmaysiz' }, 400);
    const price = parseMarketplacePrice(item.price, { minimum: 0.01 });
    if (price == null) return c.json({ error: 'Case narxi noto‘g‘ri' }, 400);

    const purchaseId = crypto.randomUUID();
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE users SET balance = ROUND(COALESCE(balance, 0) - ?, 2)
        WHERE id = ? AND COALESCE(balance, 0) >= ?
          AND EXISTS (
            SELECT 1 FROM marketplace_items
            WHERE id = ? AND item_type = 'case' AND status = 'active'
          )
          AND NOT EXISTS (
            SELECT 1 FROM marketplace_case_purchases
            WHERE buyer_id = ? AND idempotency_key = ?
          )
      `).bind(price, user.id, price, itemId, user.id, idempotencyKey),
      c.env.DB.prepare(`
        INSERT INTO marketplace_case_purchases (
          id, item_id, buyer_id, seller_id, price, idempotency_key
        )
        SELECT ?, ?, ?, ?, ?, ?
        WHERE changes() = 1 AND EXISTS (
          SELECT 1 FROM marketplace_items
          WHERE id = ? AND seller_id = ? AND item_type = 'case' AND status = 'active'
        )
      `).bind(purchaseId, itemId, user.id, item.seller_id, price, idempotencyKey, itemId, item.seller_id),
    ]);
    if (Number(results?.[1]?.meta?.changes || 0) !== 1) {
      const replay = await c.env.DB.prepare(`
        SELECT id, item_id FROM marketplace_case_purchases WHERE buyer_id = ? AND idempotency_key = ?
      `).bind(user.id, idempotencyKey).first();
      if (replay) {
        if (replay.item_id !== itemId) {
          return c.json({ error: 'Idempotency key boshqa case xaridida ishlatilgan' }, 409);
        }
        return c.json({ success: true, purchaseId: replay.id, replayed: true });
      }
      if (Number(results?.[0]?.meta?.changes || 0) === 1) {
        await c.env.DB.prepare(`
          UPDATE users SET balance = ROUND(COALESCE(balance, 0) + ?, 2) WHERE id = ?
        `).bind(price, user.id).run();
      }
      return c.json({ error: 'Case xaridi amalga oshmadi; balans yetarli yoki e’lon faol ekanini tekshiring' }, 409);
    }

    const balance = await c.env.DB.prepare('SELECT balance FROM users WHERE id = ?').bind(user.id).first();
    await publishRealtimeEvent(c.env, user.id, 'account.updated');
    return c.json({ success: true, purchaseId, price, newBalance: Number(balance?.balance || 0) }, 201);
  } catch (error) {
    if (String(error?.message || error).toLowerCase().includes('unique')) {
      const replay = await c.env.DB.prepare(`
        SELECT id, item_id FROM marketplace_case_purchases WHERE buyer_id = ? AND idempotency_key = ?
      `).bind(user.id, idempotencyKey).first();
      if (replay && replay.item_id === itemId) {
        return c.json({ success: true, purchaseId: replay.id, replayed: true });
      }
      if (replay) return c.json({ error: 'Idempotency key boshqa case xaridida ishlatilgan' }, 409);
    }
    console.error('[marketplace] Case purchase failed:', error?.message || error);
    return c.json({ error: 'Case xaridini yakunlab bo‘lmadi' }, 500);
  }
});

marketplaceApp.post('/marketplace/case-purchases/:purchaseId/open', requireAuth, requireSecurityCooldown, async (c) => {
  const user = c.get('user');
  const purchaseId = c.req.param('purchaseId');

  try {
    await ensureMarketplaceSchema(c.env.DB);
    const existingOpening = await c.env.DB.prepare(`
      SELECT openings.skin_item_id AS rewardItemId, skins.title AS rewardTitle,
        skins.skin_id AS rewardSkinId, skins.game_id AS rewardGameId
      FROM marketplace_case_openings AS openings
      JOIN marketplace_items AS skins ON skins.id = openings.skin_item_id
      WHERE openings.purchase_id = ? AND openings.buyer_id = ?
    `).bind(purchaseId, user.id).first();
    if (existingOpening) return c.json({ success: true, ...existingOpening, replayed: true });

    const purchase = await c.env.DB.prepare(`
      SELECT purchases.id, purchases.item_id, purchases.seller_id, purchases.price,
        items.title AS case_title
      FROM marketplace_case_purchases AS purchases
      JOIN marketplace_items AS items ON items.id = purchases.item_id
      WHERE purchases.id = ? AND purchases.buyer_id = ?
    `).bind(purchaseId, user.id).first();
    if (!purchase) return c.json({ error: 'Xarid qilingan case topilmadi' }, 404);
    const contents = await c.env.DB.prepare(`
      SELECT contents.skin_item_id, contents.probability, contents.skin_price,
        skins.title AS reward_title, skins.skin_id AS reward_skin_id,
        skins.game_id AS reward_game_id, skins.seller_id AS reward_seller_id
      FROM marketplace_case_contents AS contents
      JOIN marketplace_items AS skins ON skins.id = contents.skin_item_id
      WHERE contents.case_item_id = ?
    `).bind(purchase.item_id).all();
    const rewards = contents.results || [];
    if (!rewards.length) return c.json({ error: 'Case ichidagi skinlar topilmadi' }, 409);
    const reward = chooseMarketplaceCaseReward(rewards);
    const rewardPrice = Number(reward.skin_price);
    const caseSellerPayout = Math.round((Number(purchase.price) - rewardPrice) * 100) / 100;
    if (!Number.isFinite(rewardPrice) || rewardPrice < 0 || caseSellerPayout < 0) {
      return c.json({ error: 'Case mukofoti yoki narxi noto‘g‘ri' }, 409);
    }
    const sellers = await c.env.DB.prepare(`
      SELECT id FROM users WHERE id IN (?, ?)
    `).bind(reward.reward_seller_id, purchase.seller_id).all();
    if ((sellers.results || []).length < new Set([reward.reward_seller_id, purchase.seller_id]).size) {
      return c.json({ error: 'Mukofot sotuvchisi yoki case sotuvchisi akkaunti topilmadi' }, 409);
    }

    const results = await c.env.DB.batch([
      c.env.DB.prepare(`
        INSERT INTO marketplace_case_openings (
          purchase_id, buyer_id, case_item_id, skin_item_id, reward_price,
          case_seller_payout, skin_seller_payout
        )
        SELECT ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM marketplace_case_purchases
          WHERE id = ? AND buyer_id = ?
        ) AND NOT EXISTS (
          SELECT 1 FROM marketplace_case_openings WHERE purchase_id = ?
        )
      `).bind(
        purchaseId, user.id, purchase.item_id, reward.skin_item_id, rewardPrice,
        caseSellerPayout, rewardPrice, purchaseId, user.id, purchaseId,
      ),
      c.env.DB.prepare(`
        UPDATE users SET balance = ROUND(COALESCE(balance, 0) + ?, 2)
        WHERE id = ? AND changes() = 1
      `).bind(rewardPrice, reward.reward_seller_id),
      c.env.DB.prepare(`
        UPDATE users SET balance = ROUND(COALESCE(balance, 0) + ?, 2)
        WHERE id = ? AND changes() = 1
          AND EXISTS (SELECT 1 FROM marketplace_case_openings WHERE purchase_id = ?)
      `).bind(caseSellerPayout, purchase.seller_id, purchaseId),
    ]);
    if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
      const opened = await c.env.DB.prepare(`
        SELECT openings.skin_item_id AS rewardItemId, skins.title AS rewardTitle,
          skins.skin_id AS rewardSkinId, skins.game_id AS rewardGameId
        FROM marketplace_case_openings AS openings
        JOIN marketplace_items AS skins ON skins.id = openings.skin_item_id
        WHERE openings.purchase_id = ? AND openings.buyer_id = ?
      `).bind(purchaseId, user.id).first();
      if (opened) return c.json({ success: true, ...opened, replayed: true });
      return c.json({ error: 'Case’ni ochib bo‘lmadi' }, 409);
    }
    if (Number(results?.[1]?.meta?.changes || 0) !== 1
      || Number(results?.[2]?.meta?.changes || 0) !== 1) {
      console.error('[marketplace] Case opening payout was incomplete:', purchaseId);
      return c.json({ error: 'Case mukofotini to‘lashda xatolik yuz berdi' }, 500);
    }

    invalidateMultiplayerSkinInventoryCache(user.id, reward.reward_game_id);
    await publishRealtimeEvent(c.env, user.id, 'account.updated');
    await publishRealtimeEvent(c.env, reward.reward_seller_id, 'account.updated');
    await publishRealtimeEvent(c.env, purchase.seller_id, 'account.updated');
    return c.json({
      success: true,
      rewardItemId: reward.skin_item_id,
      rewardTitle: reward.reward_title,
      rewardSkinId: reward.reward_skin_id,
      rewardGameId: reward.reward_game_id,
      rewardPrice,
      caseSellerPayout,
    }, 201);
  } catch (error) {
    if (String(error?.message || error).toLowerCase().includes('unique')) {
      const replay = await c.env.DB.prepare(`
        SELECT openings.skin_item_id AS rewardItemId, skins.title AS rewardTitle,
          skins.skin_id AS rewardSkinId, skins.game_id AS rewardGameId
        FROM marketplace_case_openings AS openings
        JOIN marketplace_items AS skins ON skins.id = openings.skin_item_id
        WHERE openings.purchase_id = ? AND openings.buyer_id = ?
      `).bind(purchaseId, user.id).first();
      if (replay) return c.json({ success: true, ...replay, replayed: true });
    }
    console.error('[marketplace] Case opening failed:', error?.message || error);
    return c.json({ error: 'Case’ni ochib bo‘lmadi' }, 500);
  }
});

marketplaceApp.get('/creator/analytics', requireAuth, async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const userId = c.get('user').id;
    const [products, games, pendingApplications] = await Promise.all([
      c.env.DB.prepare(`
        SELECT items.id, items.title, items.price, items.status, items.created_at,
          COUNT(purchases.id) AS sales,
          COALESCE(SUM(purchases.price), 0) AS revenue,
          COUNT(DISTINCT purchases.buyer_id) AS buyers
        FROM marketplace_items AS items
        LEFT JOIN marketplace_purchases AS purchases ON purchases.item_id = items.id
        WHERE items.seller_id = ?
        GROUP BY items.id
        ORDER BY items.created_at DESC
      `).bind(userId).all(),
      c.env.DB.prepare(`
        SELECT games.id, games.title, games.price, games.available, games.created_at,
          (SELECT COUNT(DISTINCT library.user_id)
           FROM user_library AS library WHERE library.game_id = games.id) AS owners,
          (SELECT COUNT(DISTINCT stats.user_id)
           FROM game_stats AS stats WHERE stats.game_id = games.id AND stats.total_seconds > 0) AS players,
          (SELECT COALESCE(SUM(stats.total_seconds), 0)
           FROM game_stats AS stats WHERE stats.game_id = games.id) AS play_seconds
        FROM games
        WHERE games.developer_id = ?
        ORDER BY games.created_at DESC
      `).bind(userId).all(),
      c.env.DB.prepare(`
        SELECT application_type, title, created_at
        FROM creator_applications WHERE user_id = ?
      `).bind(userId).all(),
    ]);

    return c.json({
      products: products.results || [],
      games: games.results || [],
      pendingApplications: pendingApplications.results || [],
    });
  } catch (error) {
    console.error('[creator] Could not load creator analytics:', error?.message || error);
    return c.json({ error: 'Ijodkor statistikalarini yuklab bo‘lmadi' }, 500);
  }
});

marketplaceApp.get('/creator/status', requireAuth, async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const userId = c.get('user').id;
    const [consents, applications, notices] = await Promise.all([
      c.env.DB.prepare(`
        SELECT creator_type, terms_version, privacy_version, accepted_at
        FROM creator_consents WHERE user_id = ?
      `).bind(userId).all(),
      c.env.DB.prepare(`
        SELECT application_type, created_at FROM creator_applications WHERE user_id = ?
      `).bind(userId).all(),
      c.env.DB.prepare(`
        SELECT COUNT(*) AS count FROM creator_notices WHERE user_id = ? AND read_at IS NULL
      `).bind(userId).first(),
    ]);
    const eligibility = await getCreatorEligibility(c.env.DB, userId);
    return c.json({
      consents: consents.results || [],
      applications: applications.results || [],
      unreadNotices: Number(notices?.count || 0),
      eligibility,
      termsVersion: CREATOR_TERMS_VERSION,
      privacyVersion: CREATOR_PRIVACY_VERSION,
    });
  } catch (error) {
    console.error('[creator] Could not load account status:', error?.message || error);
    return c.json({ error: 'Sotuvchi/dasturchi holatini yuklab bo‘lmadi' }, 500);
  }
});

marketplaceApp.post('/creator/consent', requireAuth, async (c) => {
  try {
    const user = c.get('user');
    const body = await c.req.json();
    const type = body?.type;
    if (!['merchant', 'developer'].includes(type)
      || body?.termsAccepted !== true
      || body?.privacyAccepted !== true) {
      return c.json({ error: 'Shartlar va maxfiylik siyosatini qabul qiling' }, 400);
    }
    await ensureMarketplaceSchema(c.env.DB);
    await c.env.DB.prepare(`
      INSERT INTO creator_consents (user_id, creator_type, terms_version, privacy_version)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, creator_type) DO UPDATE SET
        terms_version = excluded.terms_version,
        privacy_version = excluded.privacy_version,
        accepted_at = CURRENT_TIMESTAMP
    `).bind(user.id, type, CREATOR_TERMS_VERSION, CREATOR_PRIVACY_VERSION).run();
    return c.json({ success: true });
  } catch (error) {
    console.error('[creator] Could not save consent:', error?.message || error);
    return c.json({ error: 'Rozilikni saqlab bo‘lmadi' }, 500);
  }
});

marketplaceApp.post('/creator/merchant-applications', requireAuth, async (c) => {
  const user = c.get('user');
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const eligibilityError = await checkCreatorEligibility(c, user.id);
    if (eligibilityError) return eligibilityError;
    if (!await requireCurrentConsent(c.env.DB, user.id, 'merchant')) {
      return c.json({ error: 'Avval sotuvchi shartlarini qabul qiling' }, 403);
    }
    const body = await c.req.json();
    const title = text(body?.title, 120);
    const description = text(body?.description, 3000);
    const itemType = ['skin', 'other', 'case'].includes(body?.itemType) ? body.itemType : '';
    const weaponType = itemType === 'skin' ? text(body?.weaponType, 160) : '';
    const skinId = itemType === 'skin' ? text(body?.skinId, 64) : '';
    const skinJsonAssetKey = itemType === 'skin' ? readAssetKey(body?.skinJsonAssetKey) : '';
    const gameId = itemType === 'case' ? '' : text(body?.gameId, 32);
    const imageUrl = text(body?.imageUrl, 2048);
    const caseContents = itemType === 'case' ? normalizeMarketplaceCaseContents(body?.caseContents) : [];
    const price = parseMarketplacePrice(body?.price, {
      minimum: itemType === 'skin' ? 0.03 : 0.01,
    });
    const assetKey = itemType === 'case' ? '' : readAssetKey(body?.assetKey);
    if (!title || !description || !itemType || price == null || (itemType !== 'case' && !assetKey)
      || (itemType === 'skin' && !gameId)
      || (itemType === 'skin' && (
        !weaponType
        || !/^[A-Za-z0-9_-]{1,64}$/.test(skinId)
        || !skinJsonAssetKey
        || skinJsonAssetKey === assetKey
      ))) {
      return c.json({ error: 'Mahsulot nomi, tavsifi, narxi va faylini to‘ldiring' }, 400);
    }
    if (itemType === 'case' && !caseContents) {
      return c.json({ error: 'Case skinlari va ehtimollari jami 100% bo‘lishi kerak' }, 400);
    }
    if (gameId && !(await c.env.DB.prepare('SELECT 1 AS found FROM games WHERE id = ?').bind(gameId).first())) {
      return c.json({ error: 'Tanlangan o‘yin topilmadi' }, 404);
    }
    if (itemType === 'case') {
      const prizeSkins = await getActiveMarketplaceSkins(c.env.DB, caseContents);
      if (prizeSkins.length !== caseContents.length) {
        return c.json({ error: 'Faqat mavjud, tasdiqlangan marketplace skinlarini case’ga qo‘shish mumkin' }, 400);
      }
      const highestPrizePrice = Math.max(...prizeSkins.map((skin) => Number(skin.price) || 0));
      if (price < highestPrizePrice) {
        return c.json({ error: 'Case narxi ichidagi eng qimmat skin narxidan kam bo‘lmasligi kerak' }, 400);
      }
    }
    if (itemType === 'skin') {
      const duplicateSkin = await c.env.DB.prepare(`
        SELECT 1 AS found FROM marketplace_items
        WHERE game_id = ? AND skin_id = ?
        UNION ALL
        SELECT 1 AS found FROM creator_applications
        WHERE application_type = 'merchant'
          AND json_extract(request_data, '$.gameId') = ?
          AND json_extract(request_data, '$.skinId') = ?
        LIMIT 1
      `).bind(gameId, skinId, gameId, skinId).first();
      if (duplicateSkin) return c.json({ error: 'Bu o‘yinda skin ID allaqachon ishlatilgan' }, 409);
    }
    if (imageUrl && !/^https?:\/\//i.test(imageUrl)) return c.json({ error: 'Cover URL noto‘g‘ri' }, 400);

    const asset = assetKey ? await getOwnedUnlinkedAsset(c.env.DB, assetKey, user.id) : null;
    const skinJsonAsset = itemType === 'skin'
      ? await getOwnedUnlinkedAsset(c.env.DB, skinJsonAssetKey, user.id)
      : null;
    const modelExtension = asset?.file_name?.slice(asset.file_name.lastIndexOf('.')).toLowerCase();
    const jsonExtension = skinJsonAsset?.file_name?.slice(skinJsonAsset.file_name.lastIndexOf('.')).toLowerCase();
    if (itemType !== 'case' && (
      !asset
      || !skinJsonAsset && itemType === 'skin'
      || itemType === 'skin' && (!['.glb', '.fbx'].includes(modelExtension) || jsonExtension !== '.json')
    )) {
      return c.json({ error: 'Model yoki JSON fayli topilmadi yoki yaroqsiz' }, 400);
    }
    const applicationId = crypto.randomUUID();
    const statements = [
      c.env.DB.prepare(`
        INSERT INTO creator_applications (id, user_id, application_type, title, request_data, asset_key)
        VALUES (?, ?, 'merchant', ?, ?, ?)
      `).bind(applicationId, user.id, title, JSON.stringify({
        title, description, itemType, weaponType, skinId, gameId: gameId || null, imageUrl, price,
        skinJsonAssetKey: skinJsonAssetKey || null,
        caseContents,
      }), assetKey || null),
    ];
    if (assetKey) {
      statements.push(c.env.DB.prepare('UPDATE creator_assets SET is_linked = 1 WHERE asset_key = ? AND owner_id = ?')
        .bind(assetKey, user.id));
    }
    if (skinJsonAssetKey) {
      statements.push(c.env.DB.prepare('UPDATE creator_assets SET is_linked = 1 WHERE asset_key = ? AND owner_id = ?')
        .bind(skinJsonAssetKey, user.id));
    }
    await c.env.DB.batch(statements);
    return c.json({ success: true, applicationId }, 201);
  } catch (error) {
    if (String(error?.message || error).toLowerCase().includes('unique')) {
      return c.json({ error: 'Sizda bu turdagi kutayotgan so‘rov mavjud' }, 409);
    }
    console.error('[creator] Merchant application failed:', error?.message || error);
    return c.json({ error: 'Sotuvchi so‘rovini yuborib bo‘lmadi' }, 500);
  }
});

marketplaceApp.post('/creator/developer-applications', requireAuth, async (c) => {
  const user = c.get('user');
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const eligibilityError = await checkCreatorEligibility(c, user.id);
    if (eligibilityError) return eligibilityError;
    if (!await requireCurrentConsent(c.env.DB, user.id, 'developer')) {
      return c.json({ error: 'Avval developer shartlarini qabul qiling' }, 403);
    }
    const body = await c.req.json();
    const title = text(body?.title, 160);
    const genre = text(body?.genre, 180);
    const companyId = text(body?.companyId, 100);
    const imageUrl = text(body?.imageUrl, 2048);
    const releaseDate = text(body?.releaseDate, 20);
    const price = parseMarketplacePrice(body?.price, { allowFree: true });
    if (!title || !companyId || price == null) {
      return c.json({ error: 'O‘yin nomi, narxi va kompaniyani kiriting' }, 400);
    }
    if (!await c.env.DB.prepare('SELECT 1 AS found FROM companies WHERE id = ?').bind(companyId).first()) {
      return c.json({ error: 'Kompaniya topilmadi' }, 404);
    }
    let gameUrl;
    let archiveUrl;
    try {
      gameUrl = normalizeGameInstallUrl(body?.gameUrl, 'Web o‘yin URL');
      archiveUrl = normalizeGameInstallUrl(body?.archiveUrl, 'Arxiv URL');
    } catch (error) {
      return c.json({ error: error.message }, 400);
    }
    if (!gameUrl && !archiveUrl) return c.json({ error: 'Web yoki arxiv URL dan birini kiriting' }, 400);
    if (imageUrl && !/^https?:\/\//i.test(imageUrl)) return c.json({ error: 'Cover URL noto‘g‘ri' }, 400);
    if (releaseDate && !/^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) {
      return c.json({ error: 'Chiqarilish sanasi noto‘g‘ri' }, 400);
    }

    const applicationId = crypto.randomUUID();
    await c.env.DB.prepare(`
      INSERT INTO creator_applications (id, user_id, application_type, title, request_data)
      VALUES (?, ?, 'developer', ?, ?)
    `).bind(applicationId, user.id, title, JSON.stringify({
      title, price, genre, companyId, imageUrl, gameUrl, archiveUrl,
      releaseDate: releaseDate || null,
      supportsMods: body?.supportsMods === true,
    })).run();
    return c.json({ success: true, applicationId }, 201);
  } catch (error) {
    if (String(error?.message || error).toLowerCase().includes('unique')) {
      return c.json({ error: 'Sizda bu turdagi kutayotgan so‘rov mavjud' }, 409);
    }
    console.error('[creator] Developer application failed:', error?.message || error);
    return c.json({ error: 'Developer so‘rovini yuborib bo‘lmadi' }, 500);
  }
});

marketplaceApp.get('/creator/notices', requireAuth, async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const notices = await c.env.DB.prepare(`
      SELECT id, notice_type, message, read_at, created_at
      FROM creator_notices WHERE user_id = ?
      ORDER BY created_at DESC LIMIT 100
    `).bind(c.get('user').id).all();
    return c.json({ notices: notices.results || [] });
  } catch (error) {
    console.error('[creator] Could not load notices:', error?.message || error);
    return c.json({ error: 'Bildirishnomalarni yuklab bo‘lmadi' }, 500);
  }
});

marketplaceApp.patch('/creator/notices/read-all', requireAuth, async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const result = await c.env.DB.prepare(`
      UPDATE creator_notices SET read_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND read_at IS NULL
    `).bind(c.get('user').id).run();
    return c.json({ success: true, updated: Number(result?.meta?.changes || 0) });
  } catch (error) {
    console.error('[creator] Could not mark all notices as read:', error?.message || error);
    return c.json({ error: 'Bildirishnomalarni yangilab bo‘lmadi' }, 500);
  }
});

marketplaceApp.patch('/creator/notices/:id/read', requireAuth, async (c) => {
  try {
    await ensureMarketplaceSchema(c.env.DB);
    const result = await c.env.DB.prepare(`
      UPDATE creator_notices SET read_at = CURRENT_TIMESTAMP
      WHERE id = ? AND user_id = ? AND read_at IS NULL
    `).bind(c.req.param('id'), c.get('user').id).run();
    return c.json({ success: true, updated: Number(result?.meta?.changes || 0) === 1 });
  } catch (error) {
    console.error('[creator] Could not mark notice as read:', error?.message || error);
    return c.json({ error: 'Bildirishnomani yangilab bo‘lmadi' }, 500);
  }
});

export default marketplaceApp;
