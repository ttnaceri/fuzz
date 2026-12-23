import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/utils/gameIds.js', () => ({
  resolveGameId: async (_db, gameId) => String(gameId),
}));

import adminApp from '../src/adminIndex.js';
import { getAdminPermission } from '../src/middleware/auth.js';

function createBundleGamesDb(changes = 1, failure = null) {
  const calls = [];
  const db = {
    prepare(sql) {
      let args = [];
      return {
        bind(...values) {
          args = values;
          return this;
        },
        async run() {
          calls.push({ sql, args });
          if (failure) throw failure;
          return { meta: { changes } };
        },
      };
    },
  };
  return { db, calls };
}

describe('admin bundle game removal', () => {
  it('deletes only the selected bundle-game relationship', async () => {
    const { db, calls } = createBundleGamesDb();
    const response = await adminApp.request('/admin/bundles/bundle-1/games/game-1', {
      method: 'DELETE',
    }, { DB: db });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(calls).toEqual([{
      sql: 'DELETE FROM bundle_games WHERE bundle_id = ? AND game_id = ?',
      args: ['bundle-1', 'game-1'],
    }]);
  });

  it('returns not found when the game is not part of the selected bundle', async () => {
    const { db, calls } = createBundleGamesDb(0);
    const response = await adminApp.request('/admin/bundles/bundle-1/games/game-2', {
      method: 'DELETE',
    }, { DB: db });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: 'Bundle ichidagi o‘yin topilmadi' });
    expect(calls).toHaveLength(1);
  });

  it('returns an explicit server error when the relationship cannot be removed', async () => {
    const { db } = createBundleGamesDb(0, new Error('database unavailable'));
    const response = await adminApp.request('/admin/bundles/bundle-1/games/game-1', {
      method: 'DELETE',
    }, { DB: db });

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: 'O‘yinni bundle’dan olib tashlab bo‘lmadi' });
  });

  it('requires the existing manage_bundles permission for the endpoint path', () => {
    expect(getAdminPermission(
      '/fuzz/api/admin/bundles/bundle-1/games/game-1',
      'DELETE',
    )).toEqual(['manage_bundles']);
  });
});
