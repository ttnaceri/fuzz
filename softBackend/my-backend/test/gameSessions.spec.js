import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/middleware/auth.js', () => ({
  getAuthUser: async (c) => c.env.testUser || null,
  isAdminRole: (role) => role === 'admin' || role === 'super_admin',
  requireAuth: async (c, next) => {
    if (!c.env.testUser) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    c.set('user', c.env.testUser);
    await next();
  },
  requireSelfOrAdmin: () => async (_c, next) => next(),
}));

vi.mock('../src/utils/gameIds.js', () => ({
  resolveGameId: async (_db, gameId) => String(gameId || ''),
}));

import userApp from '../src/userIndex.js';

function createDb({ price = 0, owned = true, sessionOwner = 'authenticated-user' } = {}) {
  const statements = [];
  let insertedSession;
  const db = {
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async run() {
          statements.push({ sql, args: this.args });
          if (sql.includes('INSERT INTO game_sessions')) {
            insertedSession = {
              id: this.args[0],
              user_id: this.args[1],
              game_id: this.args[2],
            };
          }
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes('SELECT price, discount FROM games')) {
            return { price, discount: 0 };
          }
          if (sql.includes('SELECT 1 AS owned FROM user_library')) {
            return owned ? { owned: 1 } : null;
          }
          if (sql.includes('SELECT user_id, game_id FROM game_sessions')) {
            return insertedSession
              ? { ...insertedSession, user_id: sessionOwner }
              : null;
          }
          return null;
        },
      };
      return statement;
    },
  };
  return { db, statements };
}

describe('authenticated game sessions', () => {
  it('uses the authenticated user rather than a client-supplied userId', async () => {
    const { db, statements } = createDb();
    const sessionId = crypto.randomUUID();
    const response = await userApp.request('/games/sessions/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: '837733035',
        sessionId,
        userId: 'spoofed-user',
        mode: 'multiplayer',
      }),
    }, { DB: db, testUser: { id: 'authenticated-user', role: 'user' } });

    expect(response.status).toBe(200);
    const insert = statements.find(({ sql }) => sql.includes('INSERT INTO game_sessions'));
    expect(insert.args.slice(0, 4)).toEqual([
      sessionId, 'authenticated-user', '837733035', 'multiplayer',
    ]);
  });

  it('rejects invalid session identifiers and denies paid games the user does not own', async () => {
    const user = { id: 'authenticated-user', role: 'user' };
    const invalid = await userApp.request('/games/sessions/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId: '837733035', sessionId: 'not-a-uuid' }),
    }, { DB: createDb().db, testUser: user });
    expect(invalid.status).toBe(400);

    const denied = await userApp.request('/games/sessions/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: '837733035',
        sessionId: crypto.randomUUID(),
      }),
    }, { DB: createDb({ price: 5, owned: false }).db, testUser: user });
    expect(denied.status).toBe(403);
  });

  it('rejects reuse of a session ID owned by a different account', async () => {
    const { db } = createDb({ sessionOwner: 'another-user' });
    const response = await userApp.request('/games/sessions/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: '837733035',
        sessionId: crypto.randomUUID(),
      }),
    }, { DB: db, testUser: { id: 'authenticated-user', role: 'user' } });

    expect(response.status).toBe(409);
  });
});
