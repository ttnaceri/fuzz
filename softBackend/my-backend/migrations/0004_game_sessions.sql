CREATE TABLE IF NOT EXISTS game_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'single-player',
  status TEXT NOT NULL DEFAULT 'active',
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  last_heartbeat_at INTEGER NOT NULL,
  played_seconds INTEGER NOT NULL DEFAULT 0,
  version TEXT,
  result TEXT,
  score INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_game_sessions_active
  ON game_sessions(status, last_heartbeat_at, game_id);

CREATE INDEX IF NOT EXISTS idx_game_sessions_user
  ON game_sessions(user_id, game_id, started_at);

CREATE TABLE IF NOT EXISTS telegram_note_send_limits (
  user_id TEXT PRIMARY KEY,
  last_sent_at INTEGER NOT NULL
);
