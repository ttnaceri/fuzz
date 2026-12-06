import { describe, expect, it, vi } from 'vitest';
import { deleteGame } from '../src/utils/deleteGame.js';

function createDb({ game = { id: 'game-1' }, tables = [] } = {}) {
  const batch = vi.fn().mockResolvedValue([]);
  const prepare = vi.fn((sql) => ({
    bind: vi.fn((...values) => ({
      first: vi.fn().mockResolvedValue(sql.startsWith('SELECT id FROM games') ? game : null),
      all: vi.fn().mockResolvedValue({ results: tables }),
      sql,
      values,
    })),
  }));
  return { db: { prepare, batch }, batch, prepare };
}

describe('deleteGame', () => {
  it('removes existing game references before deleting the game', async () => {
    const { db, batch } = createDb({
      tables: [{ name: 'bundle_games' }, { name: 'user_library' }, { name: 'game_stats' }],
    });

    await expect(deleteGame(db, 'game-1')).resolves.toBe(true);

    expect(batch).toHaveBeenCalledTimes(1);
    const statements = batch.mock.calls[0][0];
    expect(statements.map(({ sql }) => sql)).toEqual([
      'DELETE FROM bundle_games WHERE game_id = ?',
      'DELETE FROM user_library WHERE game_id = ?',
      'DELETE FROM game_stats WHERE game_id = ?',
      'DELETE FROM games WHERE id = ?',
    ]);
    expect(statements.every(({ values }) => values[0] === 'game-1')).toBe(true);
  });

  it('does not run deletes for a missing game', async () => {
    const { db, batch } = createDb({ game: null });

    await expect(deleteGame(db, 'missing')).resolves.toBe(false);

    expect(batch).not.toHaveBeenCalled();
  });
});
