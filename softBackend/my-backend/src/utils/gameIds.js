import { generateNineDigitNumericId } from './numericId.js';

const migrationPromises = new WeakMap();
const GAME_ID_PATTERN = /^\d{9}$/;
const LEGACY_GAME_ID_TABLE = 'legacy_game_ids';
const MAX_MIGRATION_ATTEMPTS = 5;
const MAX_IDS_PER_INSERT = 50;

function quoteIdentifier(identifier) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(identifier)) {
    throw new Error('Invalid SQLite identifier while migrating game IDs');
  }
  return `"${identifier}"`;
}

async function getGameReferenceTables(db) {
  const tables = await db.prepare(`
    SELECT name FROM sqlite_master WHERE type = 'table'
  `).all();
  const references = [];

  for (const { name } of tables.results || []) {
    if (
      name === LEGACY_GAME_ID_TABLE
      || name.startsWith('_cf_')
      || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
    ) continue;
    const columns = await db.prepare(`PRAGMA table_info(${quoteIdentifier(name)})`).all();
    if ((columns.results || []).some((column) => column.name === 'game_id')) {
      references.push(name);
    }
  }
  return references;
}

async function migrateGameIds(db) {
  const columns = await db.prepare('PRAGMA table_info(games)').all();
  if (!(columns.results || []).some((column) => column.name === 'id')) return false;

  await db.prepare(`
    CREATE TABLE IF NOT EXISTS ${LEGACY_GAME_ID_TABLE} (
      legacy_id TEXT PRIMARY KEY,
      game_id TEXT NOT NULL UNIQUE
    )
  `).run();

  const referenceTables = await getGameReferenceTables(db);

  for (let attempt = 0; attempt < MAX_MIGRATION_ATTEMPTS; attempt++) {
    const [gamesResult, aliasesResult] = await Promise.all([
      db.prepare('SELECT id FROM games ORDER BY id').all(),
      db.prepare(`SELECT legacy_id, game_id FROM ${LEGACY_GAME_ID_TABLE}`).all(),
    ]);
    const games = gamesResult.results || [];
    const gameIds = new Set(games.map(({ id }) => String(id)));
    const aliases = new Map((aliasesResult.results || []).map(({ legacy_id, game_id }) => [
      String(legacy_id),
      String(game_id),
    ]));
    const usedIds = new Set([...gameIds, ...aliases.keys(), ...aliases.values()]);
    const invalidGames = games.filter(({ id }) => !GAME_ID_PATTERN.test(String(id)));

    if (!invalidGames.length) return true;

    const mappings = [];
    for (const { id } of invalidGames) {
      const legacyId = String(id);
      let gameId = aliases.get(legacyId);
      if (gameId && gameIds.has(gameId)) {
        throw new Error(`Legacy game ID ${legacyId} maps to an existing game ID`);
      }
      if (!gameId) {
        do {
          gameId = generateNineDigitNumericId();
        } while (usedIds.has(gameId));
        usedIds.add(gameId);
      }
      mappings.push({ legacyId, gameId });
    }

    const statements = [];
    for (let index = 0; index < mappings.length; index += MAX_IDS_PER_INSERT) {
      const chunk = mappings.slice(index, index + MAX_IDS_PER_INSERT);
      const values = chunk.map(() => '(?, ?)').join(', ');
      const bindings = chunk.flatMap(({ legacyId, gameId }) => [legacyId, gameId]);
      statements.push(db.prepare(`
        INSERT OR IGNORE INTO ${LEGACY_GAME_ID_TABLE} (legacy_id, game_id)
        VALUES ${values}
      `).bind(...bindings));
    }

    for (const table of referenceTables) {
      const name = quoteIdentifier(table);
      statements.push(db.prepare(`
        UPDATE ${name}
        SET game_id = (
          SELECT game_id FROM ${LEGACY_GAME_ID_TABLE}
          WHERE legacy_id = ${name}.game_id
        )
        WHERE game_id IN (SELECT legacy_id FROM ${LEGACY_GAME_ID_TABLE})
      `));
    }

    statements.push(db.prepare(`
      UPDATE games
      SET id = (
        SELECT game_id FROM ${LEGACY_GAME_ID_TABLE}
        WHERE legacy_id = games.id
      )
      WHERE id IN (SELECT legacy_id FROM ${LEGACY_GAME_ID_TABLE})
    `));
    await db.batch(statements);
  }

  const remaining = await db.prepare('SELECT id FROM games ORDER BY id').all();
  const invalidIds = (remaining.results || [])
    .map(({ id }) => String(id))
    .filter((id) => !GAME_ID_PATTERN.test(id));
  if (invalidIds.length) {
    throw new Error(`Could not migrate ${invalidIds.length} game IDs to nine-digit numeric IDs`);
  }
  return true;
}

export async function ensureNumericGameIds(db) {
  let migration = migrationPromises.get(db);
  if (!migration) {
    migration = migrateGameIds(db);
    migrationPromises.set(db, migration);
  }

  try {
    const migrated = await migration;
    if (!migrated) migrationPromises.delete(db);
  } catch (error) {
    migrationPromises.delete(db);
    throw error;
  }
}

export async function generateUniqueGameId(db) {
  await ensureNumericGameIds(db);
  for (let attempt = 0; attempt < 20; attempt++) {
    const gameId = generateNineDigitNumericId();
    const existing = await db.prepare(`
      SELECT id FROM games WHERE id = ?
      UNION ALL
      SELECT legacy_id FROM ${LEGACY_GAME_ID_TABLE} WHERE legacy_id = ?
      LIMIT 1
    `).bind(gameId, gameId).first();
    if (!existing) return gameId;
  }
  throw new Error('Could not allocate a unique numeric game ID');
}

export async function resolveGameId(db, value) {
  const gameId = String(value ?? '').trim();
  if (!gameId) return gameId;
  await ensureNumericGameIds(db);

  const game = await db.prepare('SELECT id FROM games WHERE id = ?').bind(gameId).first();
  if (game) return String(game.id);

  const legacy = await db.prepare(`
    SELECT game_id FROM ${LEGACY_GAME_ID_TABLE} WHERE legacy_id = ?
  `).bind(gameId).first();
  return legacy ? String(legacy.game_id) : gameId;
}
