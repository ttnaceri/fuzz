export async function ensureMultiplayerBackendTable(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS multiplayer_backends (
      id TEXT PRIMARY KEY,
      game_id TEXT NOT NULL UNIQUE,
      max_players INTEGER NOT NULL DEFAULT 8,
      status TEXT NOT NULL DEFAULT 'active',
      allowed_origins TEXT NOT NULL DEFAULT '[]',
      backend_url TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();
  const columns = await db.prepare('PRAGMA table_info(multiplayer_backends)').all();
  if (!(columns.results || []).some((column) => column.name === 'backend_url')) {
    try {
      await db.prepare('ALTER TABLE multiplayer_backends ADD COLUMN backend_url TEXT').run();
    } catch (error) {
      if (!String(error?.message || error).toLowerCase().includes('duplicate column')) throw error;
    }
  }
}

export function normalizeMultiplayerBackendUrl(value) {
  if (typeof value !== 'string' || value.trim().length > 2048) return null;
  try {
    const url = new URL(value.trim());
    if (url.username || url.password || url.hash) return null;
    if (!['https:', 'wss:', 'http:', 'ws:'].includes(url.protocol)) return null;
    if (['http:', 'ws:'].includes(url.protocol)
      && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function parseAllowedOrigins(value) {
  try {
    const origins = JSON.parse(value || '[]');
    return Array.isArray(origins) ? origins.filter((origin) => typeof origin === 'string') : [];
  } catch {
    return [];
  }
}
