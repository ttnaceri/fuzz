const schemaPromises = new WeakMap();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const ACTIVE_GAME_TTL_MS = 90_000;
export const MAX_GAME_RESULT_SECONDS = 6 * 60 * 60;

export async function ensureGameEngagementSchema(db) {
  let schema = schemaPromises.get(db);
  if (!schema) {
    schema = (async () => {
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS active_game_sessions (
          session_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          game_id TEXT NOT NULL,
          first_seen_at INTEGER NOT NULL,
          last_seen_at INTEGER NOT NULL
        )
      `).run();
      await db.prepare(`
        CREATE INDEX IF NOT EXISTS idx_active_game_sessions_last_seen
        ON active_game_sessions(last_seen_at)
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS game_results (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          result_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          game_id TEXT NOT NULL,
          score REAL,
          outcome TEXT,
          duration_seconds INTEGER NOT NULL,
          details_json TEXT NOT NULL DEFAULT '{}',
          created_at INTEGER NOT NULL,
          UNIQUE(user_id, game_id, result_id)
        )
      `).run();
      await db.prepare(`
        CREATE INDEX IF NOT EXISTS idx_game_results_user_game_created
        ON game_results(user_id, game_id, created_at)
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS telegram_note_rate_limits (
          user_id TEXT PRIMARY KEY,
          last_sent_at INTEGER NOT NULL
        )
      `).run();
    })();
    schemaPromises.set(db, schema);
  }

  try {
    await schema;
  } catch (error) {
    schemaPromises.delete(db);
    throw error;
  }
}

export function isValidGameSessionId(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function validateGameResultInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Natija ma’lumotlari noto‘g‘ri' };
  }
  if (!isValidGameSessionId(body.resultId)) {
    return { error: 'Natija ID noto‘g‘ri' };
  }

  const durationSeconds = body.durationSeconds;
  if (typeof durationSeconds !== 'number'
    || !Number.isSafeInteger(durationSeconds)
    || durationSeconds < 0
    || durationSeconds > MAX_GAME_RESULT_SECONDS) {
    return { error: 'O‘yin vaqti 0–21600 soniya oralig‘ida bo‘lishi kerak' };
  }

  let score = null;
  if (body.score !== undefined && body.score !== null) {
    score = body.score;
    if (typeof score !== 'number' || !Number.isFinite(score) || Math.abs(score) > 1_000_000_000_000) {
      return { error: 'O‘yin natijasi noto‘g‘ri' };
    }
  }

  let outcome = null;
  if (body.outcome !== undefined && body.outcome !== null) {
    if (typeof body.outcome !== 'string' || !body.outcome.trim() || body.outcome.length > 40) {
      return { error: 'O‘yin yakuniy holati noto‘g‘ri' };
    }
    outcome = body.outcome.trim();
  }
  if (score === null && outcome === null) {
    return { error: 'O‘yin natijasi yoki yakuniy holat talab qilinadi' };
  }

  const details = body.details === undefined ? {} : body.details;
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    return { error: 'Qo‘shimcha natija ma’lumotlari noto‘g‘ri' };
  }
  const detailsJson = JSON.stringify(details);
  if (detailsJson.length > 4096) {
    return { error: 'Qo‘shimcha natija ma’lumotlari juda katta' };
  }

  return {
    value: {
      resultId: body.resultId,
      score,
      outcome,
      durationSeconds,
      detailsJson,
    },
  };
}
