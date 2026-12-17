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

function createDb({
  price = 0,
  owned = true,
  sessionOwner = 'authenticated-user',
  skins = [],
} = {}) {
  const statements = [];
  let inventoryQueryCount = 0;
  let inventoryQueryArgs;
  let inventoryQuerySql;
  let gamePlayerId = null;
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
          if (sql.includes('UPDATE users SET game_player_id = ?') && !gamePlayerId) {
            gamePlayerId = this.args[0];
          }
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
          if (sql.includes('SELECT id, username, game_player_id FROM users WHERE id = ?')) {
            return {
              id: this.args[0],
              username: 'Current Player',
              game_player_id: gamePlayerId,
            };
          }
          if (sql.includes('SELECT id, title, game_url, price, discount FROM games')) {
            return { id: this.args[0], title: 'Battle Face', price, discount: 0 };
          }
          if (sql.includes('SELECT price, discount FROM games')) {
            return { price, discount: 0 };
          }
          if (sql.includes('FROM multiplayer_backends WHERE game_id = ?')) {
            return { id: 'backend-id', game_id: this.args[0], max_players: 8, status: 'active' };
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
        async all() {
          if (sql.includes('PRAGMA table_info(users)')) {
            return { results: [{ name: 'game_player_id' }] };
          }
          if (sql.includes('SELECT DISTINCT items.skin_id AS id')) {
            inventoryQueryCount += 1;
            inventoryQueryArgs = this.args;
            inventoryQuerySql = sql;
            return { results: skins };
          }
          return { results: [] };
        },
      };
      return statement;
    },
  };
  return {
    db,
    statements,
    getInventoryQueryCount: () => inventoryQueryCount,
    getInventoryQueryArgs: () => inventoryQueryArgs,
    getInventoryQuerySql: () => inventoryQuerySql,
  };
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

  it('returns only authenticated-user skin IDs and caches the result for 60 seconds', async () => {
    const user = { id: crypto.randomUUID(), role: 'user' };
    const gameId = `battle-face-${crypto.randomUUID()}`;
    const {
      db,
      getInventoryQueryCount,
      getInventoryQueryArgs,
      getInventoryQuerySql,
    } = createDb({
      skins: [
        { id: 'firedancer', price: 99, email: 'private@example.com', token: 'secret' },
        { id: 'skin/../../private' },
      ],
    });
    const path = `/games/${gameId}/multiplayer/inventory/skins?userId=attacker`;

    const first = await userApp.request(path, {}, { DB: db, testUser: user });
    const firstBody = await first.json();
    const second = await userApp.request(path, {}, { DB: db, testUser: user });

    expect(first.status).toBe(200);
    expect(Object.keys(firstBody)).toEqual(['user', 'skins']);
    expect(Object.keys(firstBody.user)).toEqual(['id', 'name']);
    expect(firstBody.skins).toEqual([{ id: 'firedancer' }]);
    expect(firstBody.user.name).toBe('Current Player');
    expect(firstBody.user.id).toMatch(/^[0-9]{9}$/);
    expect(first.headers.get('Cache-Control')).toBe('private, max-age=60');
    expect(second.status).toBe(200);
    expect((await second.json()).user.id).toBe(firstBody.user.id);
    expect(getInventoryQueryCount()).toBe(1);
    expect(getInventoryQueryArgs()).toEqual([user.id, gameId]);
    expect(getInventoryQuerySql()).toContain('purchases.expires_at IS NULL');

    const anotherUser = { id: crypto.randomUUID(), role: 'user' };
    const otherInventory = createDb({ skins: [{ id: 'other-skin' }] });
    const otherResponse = await userApp.request(
      path,
      {},
      { DB: otherInventory.db, testUser: anotherUser },
    );
    expect((await otherResponse.json()).skins).toEqual([{ id: 'other-skin' }]);
    expect(otherInventory.getInventoryQueryArgs()).toEqual([anotherUser.id, gameId]);
  });

  it('limits the skin inventory response to 200 IDs', async () => {
    const user = { id: crypto.randomUUID(), role: 'user' };
    const gameId = `battle-face-${crypto.randomUUID()}`;
    const skins = Array.from({ length: 205 }, (_, index) => ({ id: `skin-${index}` }));
    const { db } = createDb({ skins });

    const response = await userApp.request(
      `/games/${gameId}/multiplayer/inventory/skins`,
      {},
      { DB: db, testUser: user },
    );

    expect((await response.json()).skins).toHaveLength(200);
  });
});
