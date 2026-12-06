import { Hono } from 'hono';
import { getAuthUser, requireAuth, requireSelfOrAdmin, isAdminRole } from './middleware/auth.js';
import { checkoutGames, CheckoutError } from './utils/gameCheckout.js';
import { PromoCodeError, redeemPromoCode, validatePromoCode } from './utils/promoCodes.js';

const userApp = new Hono();

userApp.use('/users/:userId/*', requireSelfOrAdmin('userId'));
userApp.use('/store/*', requireAuth);
userApp.use('/promocodes/*', requireAuth);
userApp.use('/wishlist', requireAuth);
userApp.use('/wishlist/*', requireAuth);
userApp.use('/games/track-time', requireAuth);

const stripUrl = ({ game_url, ...rest }) => rest;

// User Library
userApp.get('/users/:userId/library', async (c) => {
  try {
    const library = await c.env.DB.prepare(`
      SELECT g.* FROM games g
      JOIN user_library ul ON g.id = ul.game_id
      WHERE ul.user_id = ?
    `).bind(c.req.param('userId')).all();
    return c.json({ games: (library.results || []).map(stripUrl) });
  } catch (err) { return c.json({ games: [] }); }
});

// O'yin sotib olinganligini tekshirish
userApp.get('/users/:userId/owns/:gameId', async (c) => {
  try {
    const owned = await c.env.DB.prepare(
      'SELECT * FROM user_library WHERE user_id = ? AND game_id = ?'
    ).bind(c.req.param('userId'), c.req.param('gameId')).first();
    return c.json({ owned: !!owned });
  } catch (err) { return c.json({ owned: false }); }
});

// FAQAT USERNAME'NI YANGILASH
userApp.put('/users/:userId/username', async (c) => {
  try {
    const { username } = await c.req.json();
    const userId = c.req.param('userId');

    if (!username || username.trim().length < 3) {
      return c.json({ error: 'Username kamida 3 belgidan iborat bo\'lishi kerak!' }, 400);
    }

    const existing = await c.env.DB.prepare(
      'SELECT id FROM users WHERE username = ? AND id != ?'
    ).bind(username.trim(), userId).first();

    if (existing) {
      return c.json({ error: 'Bu username band!' }, 409);
    }

    await c.env.DB.prepare('UPDATE users SET username = ? WHERE id = ?')
      .bind(username.trim(), userId).run();

    return c.json({ success: true, username: username.trim() });
  } catch (err) {
    return c.json({ error: 'Xato: ' + err.message }, 500);
  }
});

// ==========================================
// TELEGRAM ID NI O'ZGARTIRISH (Kod yuborish)
// ==========================================
userApp.post('/users/:userId/telegram/request', async (c) => {
  try {
    const userId = c.req.param('userId');
    const { telegramId } = await c.req.json();
    const newTid = String(telegramId || '').trim();

    if (!/^\d{6,15}$/.test(newTid)) {
      return c.json({ error: 'Noto\'g\'ri Telegram ID' }, 400);
    }

    // Bu ID boshqa foydalanuvchida band emasligini tekshirish
    const existing = await c.env.DB.prepare(
      'SELECT id FROM users WHERE telegram_id = ? AND id != ?'
    ).bind(newTid, userId).first();
    if (existing) {
      return c.json({ error: 'Bu Telegram ID allaqachon boshqa akkauntda ishlatilgan' }, 409);
    }

    // 5 xonali kod generatsiyasi
    const n = crypto.getRandomValues(new Uint32Array(1))[0] % 100000;
    const code = n.toString().padStart(5, '0');

    // Vaqtinchalik jadvalga yozish (users jadvaliga hali yozmaymiz)
    await c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS telegram_change_codes (
        user_id TEXT PRIMARY KEY,
        new_telegram_id TEXT NOT NULL,
        code TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER DEFAULT (unixepoch())
      )
    `).run();

    const expiresAt = Math.floor(Date.now() / 1000) + 300; // 5 daqiqa
    await c.env.DB.prepare(`
      INSERT INTO telegram_change_codes (user_id, new_telegram_id, code, expires_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        new_telegram_id = excluded.new_telegram_id,
        code = excluded.code,
        expires_at = excluded.expires_at,
        created_at = unixepoch()
    `).bind(userId, newTid, code, expiresAt).run();

    // Botga kod yuborish (BOT_TOKEN mavjud bo'lsa)
    if (c.env.BOT_TOKEN) {
      try {
        await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: newTid,
            text: `🔐 *Fuzz Telegram ID o'zgartirish kodi*\n\n\`${code}\`\n\nKod 5 daqiqa amal qiladi.`,
            parse_mode: 'Markdown',
          }),
        });
      } catch (e) {
        console.error('Bot xabar yuborishda xato:', e);
        return c.json({ error: 'Kod yuborilmadi. Bot bilan bog\'lanishni tekshiring.' }, 502);
      }
    } else {
      return c.json({ error: 'BOT_TOKEN sozlanmagan' }, 500);
    }

    return c.json({ success: true, message: 'Kod yangi Telegram ID ga yuborildi' });
  } catch (err) {
    return c.json({ error: 'Xato: ' + err.message }, 500);
  }
});

// ==========================================
// TELEGRAM ID NI O'ZGARTIRISH (Kodni tekshirish)
// ==========================================
userApp.post('/users/:userId/telegram/verify', async (c) => {
  try {
    const userId = c.req.param('userId');
    const { code } = await c.req.json();

    if (!code || String(code).length !== 5) {
      return c.json({ error: '5 xonali kodni kiriting' }, 400);
    }

    const row = await c.env.DB.prepare(
      'SELECT * FROM telegram_change_codes WHERE user_id = ?'
    ).bind(userId).first();

    if (!row) return c.json({ error: 'Kod so\'ralmagan' }, 400);
    if (row.expires_at < Math.floor(Date.now() / 1000)) return c.json({ error: 'Kod muddati o\'tgan' }, 400);
    if (row.code !== String(code)) return c.json({ error: 'Kod xato' }, 400);

    // Telegram ID ni yangilash
    await c.env.DB.prepare('UPDATE users SET telegram_id = ? WHERE id = ?')
      .bind(row.new_telegram_id, userId).run();

    // Kodni o'chirish
    await c.env.DB.prepare('DELETE FROM telegram_change_codes WHERE user_id = ?').bind(userId).run();

    return c.json({ success: true, message: 'Telegram ID yangilandi', telegram_id: row.new_telegram_id });
  } catch (err) {
    return c.json({ error: 'Xato: ' + err.message }, 500);
  }
});

// ==========================================
// DANGER ZONE: AKKAUNTNI O'CHIRISH
// ==========================================
userApp.delete('/users/:userId/danger', async (c) => {
  try {
    const userId = c.req.param('userId');
    const me = await getAuthUser(c);
    if (me.id !== userId && !isAdminRole(me.role)) {
      return c.json({ error: 'Ruxsat yo\'q' }, 403);
    }

    // Bog'liq jadvallardan tozalash
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM user_library WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM user_wishlist WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM game_stats WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM payment_requests WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM payments WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM reset_codes WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM telegram_change_codes WHERE user_id = ?').bind(userId),
      c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId),
    ]);

    return c.json({ success: true, message: 'Akkaunt o\'chirildi' });
  } catch (err) {
    return c.json({ error: 'Xato: ' + err.message }, 500);
  }
});

// Buy Game
userApp.post('/store/buy', async (c) => {
  try {
    const me = await getAuthUser(c);
    const { gameId, promoCode } = await c.req.json();
    if (!gameId) return c.json({ error: 'Ma\'lumot yetarli emas' }, 400);
    const purchase = await checkoutGames(c.env.DB, me.id, [gameId], promoCode);
    return c.json({ message: 'Sotib olindi!', ...purchase });
  } catch (err) {
    if (err instanceof CheckoutError) return c.json({ error: err.message }, err.status);
    console.error('[store-buy] Failed to purchase game:', err);
    return c.json({ error: 'Xaridni yakunlab bo‘lmadi' }, 500);
  }
});

userApp.post('/store/checkout', async (c) => {
  try {
    const me = await getAuthUser(c);
    const { gameIds, promoCode } = await c.req.json();
    const purchase = await checkoutGames(c.env.DB, me.id, gameIds, promoCode);
    return c.json({ message: 'Savat muvaffaqiyatli xarid qilindi!', ...purchase });
  } catch (err) {
    if (err instanceof CheckoutError) return c.json({ error: err.message }, err.status);
    console.error('[store-checkout] Failed to checkout cart:', err);
    return c.json({ error: 'Xaridni yakunlab bo‘lmadi' }, 500);
  }
});

userApp.post('/promocodes/validate', async (c) => {
  try {
    const me = await getAuthUser(c);
    const { code } = await c.req.json();
    const state = await validatePromoCode(c.env.DB, me.id, code);
    return c.json({
      valid: true,
      code: state.promo.code,
      discount_percent: state.promo.discount_percent == null ? null : Number(state.promo.discount_percent),
      credit_amount: Number(state.promo.credit_amount),
      discount_scope: state.promo.discount_scope,
      game_id: state.promo.game_id,
      game_title: state.promo.game_title,
      expires_at: state.promo.has_date_expiry ? state.promo.expires_at : null,
      max_redemptions: state.promo.max_redemptions == null ? null : Number(state.promo.max_redemptions),
      redemption_count: Number(state.promo.redemption_count),
      wallet_redeemed: state.walletRedeemed,
      discount_available: state.discountAvailable,
    });
  } catch (err) {
    if (err instanceof PromoCodeError) return c.json({ error: err.message }, err.status);
    console.error('[promocode-validate] Failed to validate code:', err);
    return c.json({ error: 'Promokodni tekshirib bo‘lmadi' }, 500);
  }
});

userApp.post('/promocodes/redeem', async (c) => {
  try {
    const me = await getAuthUser(c);
    const { code } = await c.req.json();
    const state = await redeemPromoCode(c.env.DB, me.id, code);
    return c.json({
      valid: true,
      code: state.promo.code,
      discount_percent: state.promo.discount_percent == null ? null : Number(state.promo.discount_percent),
      credit_amount: Number(state.promo.credit_amount),
      credit_granted: state.creditGranted,
      balance: state.balance,
      discount_scope: state.promo.discount_scope,
      game_id: state.promo.game_id,
      game_title: state.promo.game_title,
      expires_at: state.promo.has_date_expiry ? state.promo.expires_at : null,
      max_redemptions: state.promo.max_redemptions == null ? null : Number(state.promo.max_redemptions),
      redemption_count: Number(state.promo.redemption_count),
      wallet_redeemed: state.walletRedeemed,
      discount_available: state.discountAvailable,
    });
  } catch (err) {
    if (err instanceof PromoCodeError) return c.json({ error: err.message }, err.status);
    console.error('[promocode-redeem] Failed to redeem code:', err);
    return c.json({ error: 'Promokodni ishlatib bo‘lmadi' }, 500);
  }
});

// WISHLIST API'LARI
userApp.get('/users/:userId/wishlist', async (c) => {
  try {
    const wishlist = await c.env.DB.prepare(`
      SELECT g.* FROM games g
      JOIN user_wishlist uw ON g.id = uw.game_id
      WHERE uw.user_id = ?
    `).bind(c.req.param('userId')).all();
    return c.json({ games: (wishlist.results || []).map(stripUrl) });
  } catch (err) { return c.json({ games: [] }); }
});

userApp.post('/wishlist', async (c) => {
  try {
    const userId = (await getAuthUser(c)).id;
    const { gameId } = await c.req.json();
    if (!gameId) return c.json({ error: 'Ma\'lumot yetarli emas' }, 400);

    const existing = await c.env.DB.prepare('SELECT * FROM user_wishlist WHERE user_id = ? AND game_id = ?').bind(userId, gameId).first();
    if (existing) return c.json({ error: 'Allaqachon wishlistda!' }, 400);

    await c.env.DB.prepare('INSERT INTO user_wishlist (id, user_id, game_id) VALUES (?, ?, ?)')
      .bind(crypto.randomUUID(), userId, gameId).run();

    return c.json({ message: "Wishlistga qo'shildi!" });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

userApp.delete('/wishlist/:userId/:gameId', async (c) => {
  try {
    const me = await getAuthUser(c);
    if (me.id !== c.req.param('userId') && !isAdminRole(me.role)) return c.json({ error: 'Ruxsat yo\'q' }, 403);
    await c.env.DB.prepare('DELETE FROM user_wishlist WHERE user_id = ? AND game_id = ?')
      .bind(c.req.param('userId'), c.req.param('gameId')).run();
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

// Play Game
userApp.get('/games/:id/play', requireAuth, async (c) => {
  try {
    const me = await getAuthUser(c);
    const game = await c.env.DB.prepare('SELECT game_url, price, discount FROM games WHERE id = ?').bind(c.req.param('id')).first();
    if (!game) return c.json({ error: 'O\'yin topilmadi' }, 404);
    const isFree = !(Number(game.price) > 0) || Number(game.discount) >= 100;
    if (!isFree && !isAdminRole(me.role)) {
      const owned = await c.env.DB.prepare('SELECT id FROM user_library WHERE user_id = ? AND game_id = ?').bind(me.id, c.req.param('id')).first();
      if (!owned) return c.json({ error: 'Bu o\'yinni avval sotib oling' }, 403);
    }
    return c.json({ game_url: game.game_url });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

// Track Time
userApp.post('/games/track-time', async (c) => {
  try {
    const userId = (await getAuthUser(c)).id;
    const body = await c.req.json();
    const gameId = body.gameId;
    const seconds = Math.floor(Number(body.seconds));
    if (!gameId || !(seconds > 0) || seconds > 6 * 3600) return c.json({ error: 'Ma\'lumot yetarli emas' }, 400);
    const existing = await c.env.DB.prepare('SELECT * FROM game_stats WHERE user_id = ? AND game_id = ?').bind(userId, gameId).first();
    if (existing) {
      await c.env.DB.prepare('UPDATE game_stats SET total_seconds = total_seconds + ?, last_played = CURRENT_TIMESTAMP WHERE id = ?').bind(seconds, existing.id).run();
    } else {
      await c.env.DB.prepare('INSERT INTO game_stats (id, user_id, game_id, total_seconds) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), userId, gameId, seconds).run();
    }
    return c.json({ success: true });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

// Public Games (Filterlar bilan)
userApp.get('/games', async (c) => {
  try {
    const companyId = c.req.query('companyId');
    const filter = c.req.query('filter'); // 'new', 'discount', 'free', 'popular'
    const genre = c.req.query('genre');
    
    let query = 'SELECT g.*, c.name AS company_name FROM games g LEFT JOIN companies c ON c.id = g.company_id WHERE g.available = 1';
    let params = [];

    if (companyId) { query += ' AND g.company_id = ?'; params.push(companyId); }
    
    if (genre) { query += ' AND g.genre LIKE ?'; params.push(`%${genre}%`); }

    // Filtrlar
    if (filter === 'new') {
      query += ' ORDER BY created_at DESC LIMIT 20';
    } else if (filter === 'discount') {
      query += ' AND discount > 0 ORDER BY discount DESC';
    } else if (filter === 'free') {
      query += ' AND (price = 0 OR discount = 100) ORDER BY created_at DESC';
    } else if (filter === 'popular') {
      // Eng ko'p o'ynalgan (game_stats dan)
      query = `
        SELECT g.*, c.name AS company_name FROM games g
        LEFT JOIN companies c ON c.id = g.company_id
        LEFT JOIN (
          SELECT game_id, SUM(total_seconds) as total_time 
          FROM game_stats 
          GROUP BY game_id
        ) stats ON g.id = stats.game_id
        WHERE g.available = 1
        ORDER BY stats.total_time DESC LIMIT 20
      `;
    } else {
      query += ' ORDER BY created_at DESC';
    }

    const games = await c.env.DB.prepare(query).bind(...params).all();
    return c.json({ games: (games.results || []).map(stripUrl) });
  } catch (err) { return c.json({ games: [] }); }
});

// Public Games, Companies, Events
userApp.get('/games', async (c) => {
  try {
    const companyId = c.req.query('companyId');
    let query = 'SELECT g.*, c.name AS company_name FROM games g LEFT JOIN companies c ON c.id = g.company_id WHERE g.available = 1';
    let params = [];
    if (companyId) { query += ' AND g.company_id = ?'; params.push(companyId); }
    const games = await c.env.DB.prepare(query).bind(...params).all();
    return c.json({ games: (games.results || []).map(stripUrl) });
  } catch (err) { return c.json({ games: [] }); }
});

userApp.get('/games/:id', async (c) => {
  try {
    const game = await c.env.DB.prepare(`
      SELECT g.*, c.name AS company_name
      FROM games g
      LEFT JOIN companies c ON c.id = g.company_id
      WHERE g.id = ?
    `).bind(c.req.param('id')).first();
    if (!game) return c.json({ error: 'O\'yin topilmadi' }, 404);
    return c.json({ game: stripUrl(game) });
  } catch (err) { return c.json({ error: 'Xato' }, 500); }
});

userApp.get('/companies', async (c) => {
  try {
    const companies = await c.env.DB.prepare('SELECT * FROM companies').all();
    return c.json({ companies: companies.results || [] });
  } catch (err) { return c.json({ companies: [] }); }
});

userApp.get('/events', async (c) => {
  try {
    await c.env.DB.prepare('DELETE FROM events WHERE end_date < CURRENT_TIMESTAMP').run();
    const events = await c.env.DB.prepare('SELECT * FROM events').all();
    return c.json({ events: events.results || [] });
  } catch (err) { return c.json({ events: [] }); }
});

// Public: Bundle ichidagi o'yinlar
userApp.get('/bundles/:id/games', async (c) => {
  try {
    const games = await c.env.DB.prepare(`
      SELECT g.* FROM games g
      JOIN bundle_games bg ON g.id = bg.game_id
      WHERE bg.bundle_id = ?
    `).bind(c.req.param('id')).all();
    return c.json({ games: (games.results || []).map(stripUrl) });
  } catch (err) { return c.json({ games: [] }); }
});

userApp.get('/bundles', async (c) => {
  try {
    const bundles = await c.env.DB.prepare('SELECT * FROM bundles').all();
    return c.json({ bundles: bundles.results || [] });
  } catch (err) { return c.json({ bundles: [] }); }
});

// PAYMENT REQUEST (KARTA ORQALI TO'LOV SO'ROVI)
userApp.post('/payment-request', async (c) => {
  try {
    const me = await getAuthUser(c);
    if (!me) return c.json({ error: 'Avtorizatsiya kerak' }, 401);

    const { amount_uzs } = await c.req.json();
    if (!amount_uzs || Number(amount_uzs) <= 0) {
      return c.json({ error: 'Noto\'g\'ri miqdor' }, 400);
    }

    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      'INSERT INTO payment_requests (id, user_id, amount_uzs, status) VALUES (?, ?, ?, ?)'
    ).bind(id, me.id, Number(amount_uzs), 'pending').run();

    return c.json({ success: true, message: 'To\'lov so\'rovi yuborildi', id }, 201);
  } catch (err) {
    return c.json({ error: 'Server xatosi: ' + err.message }, 500);
  }
});

// ==========================================
// USER PAYMENTS (Xaridlar tarixi uchun)
// ==========================================
userApp.get('/users/:userId/payments', async (c) => {
  try {
    const userId = c.req.param('userId');
    const me = await getAuthUser(c);
    if (me.id !== userId && !isAdminRole(me.role)) return c.json({ error: 'Ruxsat yo\'q' }, 403);

    const payments = await c.env.DB.prepare(
      'SELECT id, amount_usd, stars_paid, created_at FROM payments WHERE user_id = ? ORDER BY created_at DESC'
    ).bind(userId).all();

    return c.json({ payments: payments.results || [] });
  } catch (err) {
    return c.json({ error: 'Xato: ' + err.message }, 500);
  }
});

export default userApp;