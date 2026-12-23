import { Hono } from 'hono';
import { getAuthUser, requireAuth } from './middleware/auth.js';
import { ensureMarketplaceSchema } from './utils/marketplace.js';
import { ensureProgressSchema } from './utils/progress.js';

const progressApp = new Hono();

progressApp.use('/achievements', requireAuth);
progressApp.use('/addons/wishlist', requireAuth);
progressApp.use('/addons/wishlist/*', requireAuth);

const ACHIEVEMENTS = [
  { id: 'first-session', key: 'firstSession', kind: 'sessions', target: 1 },
  { id: 'one-hour', key: 'oneHour', kind: 'seconds', target: 3600 },
  { id: 'ten-hours', key: 'tenHours', kind: 'seconds', target: 36000 },
  { id: 'fifty-hours', key: 'fiftyHours', kind: 'seconds', target: 180000 },
  { id: 'three-games', key: 'threeGames', kind: 'games', target: 3 },
];

async function getPlaytimeStats(db, userId) {
  const stats = await db.prepare(`
    SELECT COALESCE(SUM(played_seconds), 0) AS seconds,
      COUNT(*) AS sessions, COUNT(DISTINCT game_id) AS games
    FROM game_sessions
    WHERE user_id = ?
  `).bind(userId).first();
  return {
    seconds: Number(stats?.seconds || 0),
    sessions: Number(stats?.sessions || 0),
    games: Number(stats?.games || 0),
  };
}

async function getSeasonRows(db, now, userId) {
  const result = await db.prepare(`
    SELECT id, title_uz, title_ru, title_en, starts_at, ends_at, goal_seconds
    FROM playtime_seasons
    WHERE ends_at >= ?
    ORDER BY starts_at ASC
    LIMIT 50
  `).bind(now).all();
  const seasons = result.results || [];
  if (!userId || seasons.length === 0) return seasons.map((season) => ({ ...season, progress_seconds: 0 }));

  return Promise.all(seasons.map(async (season) => {
    const progress = await db.prepare(`
      SELECT COALESCE(SUM(
        CASE
          WHEN started_at < ? AND COALESCE(ended_at, last_heartbeat_at) > ?
          THEN MIN(
            played_seconds,
            MAX(0, CAST((
              MIN(COALESCE(ended_at, last_heartbeat_at), ?) - MAX(started_at, ?)
            ) / 1000 AS INTEGER))
          )
          ELSE 0
        END
      ), 0) AS seconds
      FROM game_sessions
      WHERE user_id = ? AND started_at < ? AND COALESCE(ended_at, last_heartbeat_at) > ?
    `).bind(season.ends_at, season.starts_at, season.ends_at, season.starts_at,
      userId, season.ends_at, season.starts_at).first();
    return { ...season, progress_seconds: Number(progress?.seconds || 0) };
  }));
}

progressApp.get('/achievements', async (c) => {
  try {
    await ensureProgressSchema(c.env.DB);
    const stats = await getPlaytimeStats(c.env.DB, c.get('user').id);
    const achievements = ACHIEVEMENTS.map((achievement) => {
      const progress = stats[achievement.kind];
      return {
        ...achievement,
        progress,
        unlocked: progress >= achievement.target,
      };
    });
    return c.json({ achievements, stats });
  } catch (error) {
    console.error('[achievements] Could not load achievements:', error?.message || error);
    return c.json({ error: 'Yutuqlarni yuklab bo‘lmadi' }, 500);
  }
});

progressApp.get('/leaderboard', async (c) => {
  try {
    await ensureProgressSchema(c.env.DB);
    const seasonId = c.req.query('seasonId');
    let secondsExpression = 'SUM(sessions.played_seconds)';
    let where = '';
    const bindings = [];
    if (seasonId) {
      const season = await c.env.DB.prepare(
        'SELECT starts_at, ends_at FROM playtime_seasons WHERE id = ?',
      ).bind(seasonId).first();
      if (!season) return c.json({ error: 'Mavsum topilmadi' }, 404);
      secondsExpression = `SUM(CASE
        WHEN sessions.started_at < ? AND COALESCE(sessions.ended_at, sessions.last_heartbeat_at) > ?
        THEN MIN(sessions.played_seconds, MAX(0, CAST((
          MIN(COALESCE(sessions.ended_at, sessions.last_heartbeat_at), ?) - MAX(sessions.started_at, ?)
        ) / 1000 AS INTEGER)))
        ELSE 0
      END)`;
      bindings.push(season.ends_at, season.starts_at, season.ends_at, season.starts_at);
      where = 'WHERE sessions.started_at < ? AND COALESCE(sessions.ended_at, sessions.last_heartbeat_at) > ?';
      bindings.push(season.ends_at, season.starts_at);
    }
    const query = `
      SELECT sessions.user_id, users.username,
        COALESCE(${secondsExpression}, 0) AS played_seconds
      FROM game_sessions AS sessions
      JOIN users ON users.id = sessions.user_id
      ${where}
      GROUP BY sessions.user_id, users.username
      HAVING SUM(sessions.played_seconds) > 0
      ORDER BY played_seconds DESC, users.username ASC
      LIMIT 100
    `;
    const result = await c.env.DB.prepare(query).bind(...bindings).all();
    return c.json({
      leaderboard: (result.results || []).map((row, index) => ({
        rank: index + 1,
        userId: row.user_id,
        username: row.username,
        playedSeconds: Number(row.played_seconds || 0),
      })),
    });
  } catch (error) {
    console.error('[leaderboard] Could not load leaderboard:', error?.message || error);
    return c.json({ error: 'Reytingni yuklab bo‘lmadi' }, 500);
  }
});

progressApp.get('/seasons', async (c) => {
  try {
    await ensureProgressSchema(c.env.DB);
    const user = await getAuthUser(c);
    const seasons = await getSeasonRows(c.env.DB, Date.now(), user?.id);
    return c.json({ seasons });
  } catch (error) {
    console.error('[seasons] Could not load playtime events:', error?.message || error);
    return c.json({ error: 'Mavsumiy tadbirlarni yuklab bo‘lmadi' }, 500);
  }
});

progressApp.get('/addons/wishlist', requireAuth, async (c) => {
  try {
    await ensureProgressSchema(c.env.DB);
    await ensureMarketplaceSchema(c.env.DB);
    const result = await c.env.DB.prepare(`
      SELECT addons.id, addons.game_id, games.title AS game_title, addons.title,
        addons.description, addons.image_url, addons.mod_type, addons.weapon_type
      FROM addon_wishlist
      JOIN addons ON addons.id = addon_wishlist.addon_id AND addons.is_active = 1
      JOIN games ON games.id = addons.game_id
      WHERE addon_wishlist.user_id = ?
      ORDER BY addon_wishlist.created_at DESC
    `).bind(c.get('user').id).all();
    return c.json({ addons: result.results || [] });
  } catch (error) {
    console.error('[addon-wishlist] Could not load wishlist:', error?.message || error);
    return c.json({ error: 'Add-on Wishlist’ni yuklab bo‘lmadi' }, 500);
  }
});

progressApp.post('/addons/wishlist', requireAuth, async (c) => {
  try {
    await ensureProgressSchema(c.env.DB);
    await ensureMarketplaceSchema(c.env.DB);
    const body = await c.req.json();
    const addonId = typeof body?.addonId === 'string' ? body.addonId.trim() : '';
    if (!addonId || addonId.length > 128) return c.json({ error: 'Add-on ID noto‘g‘ri' }, 400);
    const addon = await c.env.DB.prepare('SELECT id FROM addons WHERE id = ? AND is_active = 1')
      .bind(addonId).first();
    if (!addon) return c.json({ error: 'Add-on topilmadi' }, 404);
    await c.env.DB.prepare(`
      INSERT INTO addon_wishlist (user_id, addon_id)
      VALUES (?, ?)
      ON CONFLICT(user_id, addon_id) DO NOTHING
    `).bind(c.get('user').id, addonId).run();
    return c.json({ success: true });
  } catch (error) {
    console.error('[addon-wishlist] Could not add item:', error?.message || error);
    return c.json({ error: 'Add-on Wishlist’ga qo‘shilmadi' }, 500);
  }
});

progressApp.delete('/addons/wishlist/:addonId', requireAuth, async (c) => {
  try {
    await ensureProgressSchema(c.env.DB);
    const addonId = c.req.param('addonId');
    const result = await c.env.DB.prepare(
      'DELETE FROM addon_wishlist WHERE user_id = ? AND addon_id = ?',
    ).bind(c.get('user').id, addonId).run();
    return c.json({ success: true, removed: Number(result?.meta?.changes || 0) > 0 });
  } catch (error) {
    console.error('[addon-wishlist] Could not remove item:', error?.message || error);
    return c.json({ error: 'Add-on Wishlist’dan o‘chirilmadi' }, 500);
  }
});

export default progressApp;
