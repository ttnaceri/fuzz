import { Hono } from 'hono';
import { authorizeApiKey } from './utils/apiKeys.js';
import { ensurePromoCodeTables, normalizePromoCode } from './utils/promoCodes.js';

const integrationApp = new Hono();

async function authorize(c, scope) {
  const result = await authorizeApiKey(c.env.DB, c.req.header('X-API-Key'), scope);
  if (!result.ok) return c.json({ error: result.error }, result.status);
  return null;
}

integrationApp.get('/games', async (c) => {
  const denied = await authorize(c, 'catalog:read');
  if (denied) return denied;

  try {
    const requestedLimit = Number.parseInt(c.req.query('limit') || '50', 10);
    const requestedOffset = Number.parseInt(c.req.query('offset') || '0', 10);
    const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, requestedLimit)) : 50;
    const offset = Number.isFinite(requestedOffset) ? Math.max(0, requestedOffset) : 0;
    const games = await c.env.DB.prepare(`
      SELECT g.id, g.title, g.price, g.genre, g.image, g.company_id,
        c.name AS company_name, g.discount, g.release_date, g.created_at
      FROM games g
      LEFT JOIN companies c ON c.id = g.company_id
      WHERE g.available = 1
      ORDER BY g.title, g.id
      LIMIT ? OFFSET ?
    `).bind(limit, offset).all();
    return c.json({
      data: games.results || [],
      pagination: { limit, offset },
    });
  } catch (error) {
    console.error('[integration-api] Failed to list games:', error);
    return c.json({ error: 'O‘yinlar katalogini yuklab bo‘lmadi' }, 500);
  }
});

integrationApp.get('/games/:id', async (c) => {
  const denied = await authorize(c, 'catalog:read');
  if (denied) return denied;

  try {
    const game = await c.env.DB.prepare(`
      SELECT g.id, g.title, g.price, g.genre, g.image, g.company_id,
        c.name AS company_name, g.discount, g.release_date, g.created_at
      FROM games g
      LEFT JOIN companies c ON c.id = g.company_id
      WHERE g.id = ? AND g.available = 1
    `).bind(c.req.param('id')).first();
    if (!game) return c.json({ error: 'O‘yin topilmadi' }, 404);
    return c.json({ data: game });
  } catch (error) {
    console.error('[integration-api] Failed to get game:', error);
    return c.json({ error: 'O‘yin ma’lumotini yuklab bo‘lmadi' }, 500);
  }
});

integrationApp.get('/companies', async (c) => {
  const denied = await authorize(c, 'catalog:read');
  if (denied) return denied;

  try {
    const companies = await c.env.DB.prepare(`
      SELECT id, name, logo, website, description
      FROM companies
      ORDER BY name, id
    `).all();
    return c.json({ data: companies.results || [] });
  } catch (error) {
    console.error('[integration-api] Failed to list companies:', error);
    return c.json({ error: 'Kompaniyalarni yuklab bo‘lmadi' }, 500);
  }
});

integrationApp.post('/promocodes/validate', async (c) => {
  const denied = await authorize(c, 'promocodes:validate');
  if (denied) return denied;

  try {
    await ensurePromoCodeTables(c.env.DB);
    const { code: rawCode } = await c.req.json();
    const code = normalizePromoCode(rawCode);
    if (!code) return c.json({ error: 'Promokod kiriting' }, 400);
    const promo = await c.env.DB.prepare(`
      SELECT code, discount_percent, credit_amount, discount_scope, game_id, expires_at
      FROM promo_codes_v2
      WHERE code = ? AND datetime(expires_at) > CURRENT_TIMESTAMP
    `).bind(code).first();
    if (!promo) return c.json({ valid: false, error: 'Promokod noto‘g‘ri yoki muddati tugagan' }, 404);
    return c.json({
      valid: true,
      data: {
        ...promo,
        discount_percent: promo.discount_percent == null ? null : Number(promo.discount_percent),
        credit_amount: Number(promo.credit_amount),
      },
    });
  } catch (error) {
    console.error('[integration-api] Failed to validate promo code:', error);
    return c.json({ error: 'Promokodni tekshirib bo‘lmadi' }, 500);
  }
});

export default integrationApp;
