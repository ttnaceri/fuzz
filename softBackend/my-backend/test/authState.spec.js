import { describe, expect, it } from 'vitest';
import { verifyToken } from '../src/utils/jwt.js';
import { createUserSessionToken } from '../src/utils/authState.js';

function createDb(authVersion) {
  return {
    prepare(sql) {
      return {
        run: async () => ({ success: true }),
        bind(...values) {
          return {
            first: async () => (sql.includes('SELECT auth_version')
              ? (authVersion == null ? null : { auth_version: authVersion })
              : null),
            run: async () => ({ success: true }),
          };
        },
        all: async () => ({ results: [{ name: 'auth_version' }] }),
      };
    },
  };
}

describe('versioned authentication sessions', () => {
  it('includes the current account auth version in issued session tokens', async () => {
    const env = { JWT_SECRET: 'test-jwt-secret' };
    const token = await createUserSessionToken(createDb(4), env, 'user-1', 60);

    await expect(verifyToken(token, env)).resolves.toMatchObject({ sub: 'user-1', ver: 4 });
  });

  it('accepts multiple concurrent sessions for the same account version', async () => {
    const env = { JWT_SECRET: 'test-jwt-secret' };
    const db = createDb(4);
    const firstToken = await createUserSessionToken(db, env, 'user-1', 60);
    const secondToken = await createUserSessionToken(db, env, 'user-1', 120);

    await expect(verifyToken(firstToken, env)).resolves.toMatchObject({ sub: 'user-1', ver: 4 });
    await expect(verifyToken(secondToken, env)).resolves.toMatchObject({ sub: 'user-1', ver: 4 });
  });

  it('does not issue a session for a missing account', async () => {
    await expect(createUserSessionToken(createDb(null), { JWT_SECRET: 'test-jwt-secret' }, 'missing', 60))
      .rejects.toThrow('Cannot create a session for a missing user');
  });
});
