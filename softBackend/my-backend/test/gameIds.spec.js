import { describe, expect, it } from 'vitest';
import { ensureNumericGameIds, generateUniqueGameId, resolveGameId } from '../src/utils/gameIds.js';

function createDb({ games = [], references = {}, systemTables = [] } = {}) {
  const tables = {
    games: games.map((game) => ({ ...game })),
    ...Object.fromEntries(
      Object.entries(references).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]),
    ),
  };
  const aliases = [];
  const columns = {
    games: ['id'],
    ...Object.fromEntries(
      Object.entries(references).map(([name, rows]) => [name, Object.keys(rows[0] || {})]),
    ),
  };

  const db = {
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async all() {
          if (sql.includes('PRAGMA table_info')) {
            const table = sql.match(/PRAGMA table_info\(?\"?([A-Za-z_][A-Za-z0-9_]*)\"?\)?/)?.[1];
            if (table.startsWith('_cf_')) {
              throw new Error('D1 does not allow introspection of Cloudflare internal tables');
            }
            return { results: (columns[table] || []).map((name) => ({ name })) };
          }
          if (sql.includes("SELECT name FROM sqlite_master")) {
            return { results: [...Object.keys(tables), ...systemTables].map((name) => ({ name })) };
          }
          if (sql.includes('SELECT id FROM games ORDER BY id')) {
            return { results: tables.games.map(({ id }) => ({ id })) };
          }
          if (sql.includes('SELECT legacy_id, game_id FROM legacy_game_ids')) {
            return { results: aliases.map((alias) => ({ ...alias })) };
          }
          return { results: [] };
        },
        async first() {
          if (sql.includes('UNION ALL')) {
            const game = tables.games.find(({ id }) => id === this.args[0]);
            const alias = aliases.find(({ legacy_id }) => legacy_id === this.args[1]);
            return game ? { id: game.id } : alias ? { legacy_id: alias.legacy_id } : null;
          }
          if (sql.includes('SELECT id FROM games WHERE id = ?')) {
            return tables.games.find(({ id }) => id === this.args[0]) || null;
          }
          if (sql.includes('SELECT game_id FROM legacy_game_ids WHERE legacy_id = ?')) {
            return aliases.find(({ legacy_id }) => legacy_id === this.args[0]) || null;
          }
          return null;
        },
        async run() {
          if (sql.includes('CREATE TABLE IF NOT EXISTS legacy_game_ids')) {
            aliases.tableCreated = true;
          }
          return { meta: { changes: 1 } };
        },
        sql,
      };
      return statement;
    },
    async batch(statements) {
      for (const statement of statements) {
        if (statement.sql.includes('INSERT OR IGNORE INTO legacy_game_ids')) {
          if (statement.args.length > 100) {
            throw new Error('D1 supports at most 100 bound parameters per statement');
          }
          for (let index = 0; index < statement.args.length; index += 2) {
            const legacyId = statement.args[index];
            const gameId = statement.args[index + 1];
            if (
              !aliases.some((alias) => alias.legacy_id === legacyId)
              && !aliases.some((alias) => alias.game_id === gameId)
            ) {
              aliases.push({ legacy_id: legacyId, game_id: gameId });
            }
          }
          continue;
        }

        const table = statement.sql.match(/UPDATE "?([A-Za-z_][A-Za-z0-9_]*)"?/)?.[1];
        if (table === 'games') {
          for (const game of tables.games) {
            const alias = aliases.find(({ legacy_id }) => legacy_id === game.id);
            if (alias) game.id = alias.game_id;
          }
        } else if (table && tables[table]) {
          for (const row of tables[table]) {
            const alias = aliases.find(({ legacy_id }) => legacy_id === row.game_id);
            if (alias) row.game_id = alias.game_id;
          }
        }
      }
      return [];
    },
  };

  return { db, tables, aliases };
}

describe('numeric game IDs', () => {
  it('skips Cloudflare internal tables that D1 does not allow introspecting', async () => {
    const { db } = createDb({ systemTables: ['_cf_KV'] });

    await expect(ensureNumericGameIds(db)).resolves.toBeUndefined();
  });

  it('replaces legacy IDs and migrates every game_id reference', async () => {
    const legacyId = 'e4d38724-19f2-4c12-a77f-2a267b19468c';
    const { db, tables, aliases } = createDb({
      games: [{ id: legacyId }, { id: '123456789' }],
      references: {
        user_library: [{ user_id: 'user-1', game_id: legacyId }],
        game_stats: [{ user_id: 'user-1', game_id: legacyId }],
        bundle_games: [{ bundle_id: 'bundle-1', game_id: legacyId }],
        promo_codes_v2: [{ code: 'SALE', game_id: legacyId }],
      },
    });

    await ensureNumericGameIds(db);

    const newId = tables.games[0].id;
    expect(newId).toMatch(/^\d{9}$/);
    expect(tables.games[1].id).toBe('123456789');
    expect(tables.games.map(({ id }) => id).every((id) => /^\d{9}$/.test(id))).toBe(true);
    expect(tables.user_library[0].game_id).toBe(newId);
    expect(tables.game_stats[0].game_id).toBe(newId);
    expect(tables.bundle_games[0].game_id).toBe(newId);
    expect(tables.promo_codes_v2[0].game_id).toBe(newId);
    expect(aliases).toContainEqual({ legacy_id: legacyId, game_id: newId });
    await expect(resolveGameId(db, legacyId)).resolves.toBe(newId);
  });

  it('generates unique nine-digit IDs and resolves unknown IDs unchanged', async () => {
    const { db, tables } = createDb({ games: [{ id: '123456789' }] });
    await ensureNumericGameIds(db);

    const gameId = await generateUniqueGameId(db);
    expect(gameId).toMatch(/^\d{9}$/);
    expect(gameId).not.toBe('123456789');
    await expect(resolveGameId(db, 'unknown-game')).resolves.toBe('unknown-game');
  });

  it('batches large ID migrations within D1 bound-parameter limits', async () => {
    const games = Array.from({ length: 105 }, (_, index) => ({
      id: `legacy-game-${index}`,
    }));
    const { db, tables } = createDb({ games });

    await expect(ensureNumericGameIds(db)).resolves.toBeUndefined();
    expect(tables.games).toHaveLength(105);
    expect(tables.games.every(({ id }) => /^\d{9}$/.test(id))).toBe(true);
    expect(new Set(tables.games.map(({ id }) => id)).size).toBe(105);
  });
});
