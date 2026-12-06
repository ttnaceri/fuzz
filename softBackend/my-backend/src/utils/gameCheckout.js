import { PromoCodeError, validatePromoCode } from './promoCodes.js';

export class CheckoutError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'CheckoutError';
    this.status = status;
  }
}

const round2 = (value) => Math.round(value * 100) / 100;

async function refundBalance(db, userId, amount) {
  if (amount <= 0) return;
  try {
    await db.prepare('UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?')
      .bind(amount, userId)
      .run();
  } catch (refundError) {
    console.error('[checkout] Failed to refund after checkout error:', refundError);
    throw new Error('Xarid xatolandi va balansni avtomatik qaytarib bo‘lmadi. Yordam xizmatiga murojaat qiling.');
  }
}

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

  const gamePrices = games.map((game) => {
    const price = Math.max(0, Number(game.price) || 0);
    const gameDiscount = Math.max(0, Math.min(100, Number(game.discount) || 0));
    return { id: String(game.id), price: price * (1 - gameDiscount / 100) };
  });
  const subtotal = round2(gamePrices.reduce((sum, game) => sum + game.price, 0));

  const promoCode = String(rawPromoCode || '').trim().toUpperCase();
  let promo = null;
  let promoDiscount = 0;
  let promoState = null;
  if (promoCode) {
    try {
      promoState = await validatePromoCode(db, userId, promoCode);
    } catch (error) {
      if (error instanceof PromoCodeError) throw new CheckoutError(error.message, error.status);
      throw error;
    }

    promo = promoState.promo;
    if (promo.discount_percent == null || !promoState.discountAvailable) {
      throw new CheckoutError('Bu promokod xarid chegirmasini bermaydi');
    }
    if (Number(promo.credit_amount) > 0 && !promoState.walletRedeemed) {
      throw new CheckoutError('Avval promokod sahifasida Fuzz balans mukofotini oling');
    }

    const discountBase = promo.discount_scope === 'specific_game'
      ? gamePrices.find((game) => game.id === String(promo.game_id))?.price
      : subtotal;
    if (discountBase == null) {
      throw new CheckoutError(`Bu promokod faqat "${promo.game_title || 'belgilangan'}" o‘yini uchun`);
    }
    promoDiscount = round2(discountBase * Number(promo.discount_percent) / 100);
  }

  const total = round2(Math.max(0, subtotal - promoDiscount));
  const debit = await db.prepare(`
    UPDATE users
    SET balance = ROUND(balance - ?, 2)
    WHERE id = ? AND balance >= ?
    RETURNING balance
  `).bind(total, userId, total).first();
  if (!debit) throw new CheckoutError('Balans yetarli emas');

  const statements = [];
  let promoRedemptionIndex = -1;
  if (promo) {
    const claimId = crypto.randomUUID();
    const redemptionId = promoState.redemption?.id || crypto.randomUUID();
    if (promoState.redemption) {
      statements.push(db.prepare(`
        UPDATE promo_code_redemptions_v2
        SET discount_redeemed_at = CURRENT_TIMESTAMP, discount_claim_id = ?
        WHERE id = ? AND discount_redeemed_at IS NULL
      `).bind(claimId, redemptionId));
    } else {
      statements.push(db.prepare(`
        INSERT INTO promo_code_redemptions_v2 (
          id, promo_code_id, user_id, redeemed_at, wallet_credited_at,
          discount_redeemed_at, discount_claim_id
        )
        SELECT ?, p.id, ?, CURRENT_TIMESTAMP, NULL, CURRENT_TIMESTAMP, ?
        FROM promo_codes_v2 p
        WHERE p.id = ?
          AND (p.has_date_expiry = 0 OR datetime(p.expires_at) > CURRENT_TIMESTAMP)
          AND (
            p.max_redemptions IS NULL
            OR (
              SELECT COUNT(*) FROM promo_code_redemptions_v2 r
              WHERE r.promo_code_id = p.id
            ) < p.max_redemptions
          )
      `).bind(redemptionId, userId, claimId, promo.id));
    }
    promoRedemptionIndex = statements.length - 1;
    for (const game of games) {
      statements.push(db.prepare(`
        INSERT INTO user_library (id, user_id, game_id)
        SELECT ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM promo_code_redemptions_v2
          WHERE id = ? AND discount_claim_id = ?
        )
      `).bind(crypto.randomUUID(), userId, game.id, redemptionId, claimId));
    }
  } else {
    statements.push(...games.map((game) =>
      db.prepare('INSERT INTO user_library (id, user_id, game_id) VALUES (?, ?, ?)')
        .bind(crypto.randomUUID(), userId, game.id)
    ));
  }

  let batchResults;
  try {
    batchResults = await db.batch(statements);
  } catch (error) {
    await refundBalance(db, userId, total);
    if (promo && String(error.message).toLowerCase().includes('unique')) {
      throw new CheckoutError('Bu promokoddan avval foydalangansiz', 409);
    }
    throw new Error('Xaridni yakunlab bo‘lmadi; mablag‘ balansga qaytarildi.');
  }

  if (promo && Number(batchResults?.[promoRedemptionIndex]?.meta?.changes || 0) !== 1) {
    await refundBalance(db, userId, total);
    try {
      await validatePromoCode(db, userId, promoCode);
    } catch (error) {
      if (error instanceof PromoCodeError) {
        throw new CheckoutError(error.message, error.status);
      }
      throw error;
    }
    throw new CheckoutError('Bu promokoddan avval foydalangansiz', 409);
  }

  return {
    newBalance: Number(debit.balance),
    subtotal,
    promoDiscount,
    total,
    promoCode: promo?.code || null,
  };
}
