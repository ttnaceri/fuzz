import { ensurePromoCodeTables, normalizePromoCode } from './promoCodes.js';

export class CheckoutError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'CheckoutError';
    this.status = status;
  }
}

const round2 = (value) => Math.round(value * 100) / 100;

export async function checkoutGames(db, userId, gameIds, rawPromoCode = '') {
  const ids = [...new Set((Array.isArray(gameIds) ? gameIds : []).map(String).filter(Boolean))];
  if (!ids.length || ids.length > 25) throw new CheckoutError('Savatda 1–25 ta o‘yin bo‘lishi kerak');

  const placeholders = ids.map(() => '?').join(', ');
  const result = await db.prepare(`
    SELECT id, price, discount
    FROM games
    WHERE available = 1 AND id IN (${placeholders})
  `).bind(...ids).all();
  const games = result.results || [];
  if (games.length !== ids.length) throw new CheckoutError('O‘yin topilmadi yoki sotuvda mavjud emas', 404);

  const owned = await db.prepare(`
    SELECT game_id FROM user_library
    WHERE user_id = ? AND game_id IN (${placeholders})
  `).bind(userId, ...ids).all();
  if ((owned.results || []).length) throw new CheckoutError('Savatda avval sotib olingan o‘yin bor');

  const subtotal = round2(games.reduce((sum, game) => {
    const price = Math.max(0, Number(game.price) || 0);
    const gameDiscount = Math.max(0, Math.min(100, Number(game.discount) || 0));
    return sum + price * (1 - gameDiscount / 100);
  }, 0));

  const promoCode = normalizePromoCode(rawPromoCode);
  let promo = null;
  let promoDiscount = 0;
  if (promoCode) {
    await ensurePromoCodeTables(db);
    promo = await db.prepare(`
      SELECT id, code, discount_percent
      FROM promo_codes
      WHERE code = ? AND datetime(expires_at) > CURRENT_TIMESTAMP
    `).bind(promoCode).first();
    if (!promo) throw new CheckoutError('Promokod noto‘g‘ri yoki muddati tugagan');

    const redemption = await db.prepare(`
      SELECT id FROM promo_code_redemptions
      WHERE promo_code_id = ? AND user_id = ?
    `).bind(promo.id, userId).first();
    if (redemption) throw new CheckoutError('Bu promokoddan avval foydalangansiz');
    promoDiscount = round2(subtotal * Number(promo.discount_percent) / 100);
  }

  const total = round2(Math.max(0, subtotal - promoDiscount));
  const debit = await db.prepare(`
    UPDATE users
    SET balance = ROUND(balance - ?, 2)
    WHERE id = ? AND balance >= ?
    RETURNING balance
  `).bind(total, userId, total).first();
  if (!debit) throw new CheckoutError('Balans yetarli emas');

  const statements = games.map((game) =>
    db.prepare('INSERT INTO user_library (id, user_id, game_id) VALUES (?, ?, ?)')
      .bind(crypto.randomUUID(), userId, game.id)
  );
  if (promo) {
    statements.push(db.prepare(`
      INSERT INTO promo_code_redemptions (id, promo_code_id, user_id)
      VALUES (?, ?, ?)
    `).bind(crypto.randomUUID(), promo.id, userId));
  }

  try {
    await db.batch(statements);
  } catch (error) {
    try {
      await db.prepare('UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?')
        .bind(total, userId)
        .run();
    } catch (refundError) {
      console.error('[checkout] Failed to refund after checkout error:', refundError);
      throw new Error('Xarid xatolandi va balansni avtomatik qaytarib bo‘lmadi. Yordam xizmatiga murojaat qiling.');
    }
    if (promo && String(error.message).toLowerCase().includes('unique')) {
      throw new CheckoutError('Bu promokoddan avval foydalangansiz');
    }
    throw new Error('Xaridni yakunlab bo‘lmadi; mablag‘ balansga qaytarildi.');
  }

  return {
    newBalance: Number(debit.balance),
    subtotal,
    promoDiscount,
    total,
    promoCode: promo?.code || null,
  };
}
