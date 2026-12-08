export async function ensureMultiplayerBackendTable(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS multiplayer_backends (
      id TEXT PRIMARY KEY,
      game_id TEXT NOT NULL UNIQUE,
      max_players INTEGER NOT NULL DEFAULT 8,
      status TEXT NOT NULL DEFAULT 'active',
      allowed_origins TEXT NOT NULL DEFAULT '[]',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();
}

export function parseAllowedOrigins(value) {
  try {
    const origins = JSON.parse(value || '[]');
    return Array.isArray(origins) ? origins.filter((origin) => typeof origin === 'string') : [];
  } catch {
    return [];
  }
}
