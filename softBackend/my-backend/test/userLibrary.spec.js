import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/middleware/auth.js', () => ({
  getAuthUser: async (c) => c.env.testUser || null,
  isAdminRole: (role) => role === 'admin' || role === 'super_admin',
  requireAuth: async (c, next) => {
    const user = c.env.testUser;
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    c.set('user', user);
    await next();
  },
  requireSelfOrAdmin: (paramName) => async (c, next) => {
    const user = c.env.testUser;
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    if (user.id !== c.req.param(paramName) && !['admin', 'super_admin'].includes(user.role)) {
      return c.json({ error: 'Ruxsat yo‘q' }, 403);
    }
    c.set('user', user);
    await next();
  },
}));

vi.mock('../src/utils/gameIds.js', () => ({
  resolveGameId: async (_db, gameId) => String(gameId),
}));

vi.mock('../src/utils/gameMetadata.js', () => ({
  ensureGameArchiveUrlColumn: async () => {},
  ensureGameReleaseDateColumn: async () => {},
}));

import userApp from '../src/userIndex.js';

function createDb(changes = 1) {
  const calls = [];
  const db = {
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async run() {
          calls.push({ sql, args: this.args });
          return { meta: { changes } };
        },
      };
      return statement;
    },
  };
  return { db, calls };
}

describe('removing games from a user library', () => {
  let user;

  beforeEach(() => {
    user = { id: 'user-1', role: 'user' };
  });

  it('lets the owner remove an owned game', async () => {
    const { db, calls } = createDb();
    const response = await userApp.request(
      '/users/user-1/library/game-1',
      { method: 'DELETE' },
      { DB: db, testUser: user },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(calls).toEqual([{
      sql: 'DELETE FROM user_library WHERE user_id = ? AND game_id = ?',
      args: ['user-1', 'game-1'],
    }]);
  });

  it('does not let a regular user remove another account’s game', async () => {
    const { db, calls } = createDb();
    const response = await userApp.request(
      '/users/other-user/library/game-1',
      { method: 'DELETE' },
      { DB: db, testUser: user },
    );

    expect(response.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('reports when the game is not owned', async () => {
    const { db } = createDb(0);
    const response = await userApp.request(
      '/users/user-1/library/game-1',
      { method: 'DELETE' },
      { DB: db, testUser: user },
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: 'O‘yin akkauntda topilmadi' });
  });

  it('requires the account owner or an admin to read private account data', async () => {
    for (const path of [
      '/users/user-1/library',
      '/users/user-1/owns/game-1',
      '/users/user-1/wishlist',
      '/users/user-1/payments',
    ]) {
      const response = await userApp.request(path, {}, { DB: createDb().db });
      expect(response.status, path).toBe(401);
    }
  });

  it('does not expose another user’s library', async () => {
    const response = await userApp.request(
      '/users/other-user/library',
      {},
      { DB: createDb().db, testUser: user },
    );
    expect(response.status).toBe(403);
  });

  it('returns a server error instead of an empty library when loading fails', async () => {
    const db = {
      prepare() {
        return {
          bind() { return this; },
          async all() { throw new Error('database unavailable'); },
        };
      },
    };
    const response = await userApp.request(
      '/users/user-1/library',
      {},
      { DB: db, testUser: user },
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Kutubxonani yuklab bo‘lmadi' });
  });
});
