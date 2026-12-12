import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import worker from '../src/index.js';
import { createToken } from '../src/utils/jwt.js';
import { encryptFuzzSecureSecret, generateFuzzSecureCode } from '../src/utils/fuzzSecure.js';

const JWT_SECRET = 'secure-reset-enrollment-test-secret';
const USER_ID = 'recovered-user';
const CHALLENGE_ID = 'secure-reset-enrollment';
const SECRET = 'JBSWY3DPEHPK3PXP';

function createDb(challenge, userOverrides = {}) {
  const statements = [];
  const user = {
    id: USER_ID,
    fuzz_login: null,
    username: 'recovered-user',
    email: 'recovered@example.com',
    telegram_id: '123456789',
    role: 'user',
    role_id: null,
    balance: 0,
    secure_secret: null,
    secure_first_login_completed: 1,
    auth_version: 0,
    ban_expires_at: null,
    ...userOverrides,
  };

  const db = {
    prepare(sql) {
      const statement = {
        sql,
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async run() {
          statements.push({ sql, args: this.args });
          return { meta: { changes: 1 } };
        },
        async all() {
          if (sql.includes('PRAGMA table_info(users)')) {
            return { results: [
              'id', 'username', 'fuzz_login', 'email', 'telegram_id', 'role', 'role_id',
              'balance', 'secure_secret', 'secure_enabled_at', 'auth_version',
              'secure_first_login_completed', 'security_restricted_until', 'last_seen_at',
              'ban_reason', 'ban_expires_at',
              'ban_previous_role', 'ban_previous_role_id',
            ].map((name) => ({ name })) };
          }
          return { results: [] };
        },
        async first() {
          if (sql.includes('FROM fuzz_secure_challenges')) return challenge;
          if (sql.includes('LEFT JOIN roles')) return user;
          if (sql.includes('FROM users WHERE id = ?') && sql.includes('auth_version')) return user;
          if (sql.includes('SELECT users.*')) return user;
          if (sql.includes('SELECT id FROM users WHERE lower(fuzz_login)')) return null;
          if (sql.includes('SELECT auth_version FROM users')) return { auth_version: user.auth_version };
          if (sql.includes('SELECT COUNT(*) AS count FROM fuzz_recovery_codes')) return { count: 0 };
          return null;
        },
      };
      return statement;
    },
    async batch(batchStatements) {
      statements.push(...batchStatements.map(({ sql, args }) => ({ sql, args })));
      const userUpdate = batchStatements.find(({ sql }) => sql.includes('UPDATE users SET fuzz_login = COALESCE'));
      if (userUpdate) {
        user.fuzz_login = userUpdate.args[0];
        user.secure_secret = userUpdate.args[1];
        user.auth_version += 1;
      }
      return batchStatements.map(() => ({ meta: { changes: 1 } }));
    },
  };

  return { db, statements, user };
}

describe('Telegram Secure reset enrollment', () => {
  it('accepts a first-login session without Secure and rejects it before first login', async () => {
    const env = { JWT_SECRET };
    const { db, user } = createDb(null);
    env.DB = db;
    const sessionToken = await createToken({ sub: USER_ID, ver: user.auth_version }, env, 900);

    const firstLoginContext = createExecutionContext();
    const firstLoginResponse = await worker.fetch(new Request('https://fuzz.test/fuzz/api/auth/me', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }), env, firstLoginContext);
    await waitOnExecutionContext(firstLoginContext);
    expect(firstLoginResponse.status).toBe(200);

    user.secure_first_login_completed = 0;
    const pendingContext = createExecutionContext();
    const pendingResponse = await worker.fetch(new Request('https://fuzz.test/fuzz/api/auth/me', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }), env, pendingContext);
    await waitOnExecutionContext(pendingContext);
    expect(pendingResponse.status).toBe(401);
  });

  it('rejects legacy recovery tokens as authenticated sessions', async () => {
    const env = { JWT_SECRET };
    const { db, user } = createDb(null);
    env.DB = db;
    const recoveryToken = await createToken({
      sub: USER_ID,
      purpose: 'fuzz_secure_recovery',
      ver: user.auth_version,
    }, env, 900);
    const context = createExecutionContext();
    const response = await worker.fetch(new Request('https://fuzz.test/fuzz/api/auth/me', {
      headers: { Authorization: `Bearer ${recoveryToken}` },
    }), env, context);
    await waitOnExecutionContext(context);
    expect(response.status).toBe(401);
  });

  it('sets the first Fuzz Login while enrolling Secure and only then issues a session', async () => {
    const env = { JWT_SECRET };
    const challenge = {
      id: CHALLENGE_ID,
      user_id: USER_ID,
      purpose: 'enroll',
      pending_secret: await encryptFuzzSecureSecret(SECRET, env),
      attempts: 0,
      expires_at: Date.now() + 60_000,
      used_at: null,
    };
    const setupToken = await createToken({
      sub: USER_ID,
      purpose: 'fuzz_secure_setup',
      challengeId: CHALLENGE_ID,
    }, env, 60);
    const { db, statements, user } = createDb(challenge);
    env.DB = db;
    const context = createExecutionContext();
    const response = await worker.fetch(new Request('https://fuzz.test/fuzz/api/auth/secure/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupToken,
        code: await generateFuzzSecureCode(SECRET),
        fuzzLogin: 'recovered_login',
      }),
    }), env, context);
    await waitOnExecutionContext(context);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.user.fuzz_login).toBe('recovered_login');
    expect(body.token).toBeTruthy();
    expect(user.secure_secret).toBeTruthy();
    expect(user.auth_version).toBe(1);
    expect(statements.some(({ sql }) => sql.includes('UPDATE users SET fuzz_login = COALESCE'))).toBe(true);
  });
});
