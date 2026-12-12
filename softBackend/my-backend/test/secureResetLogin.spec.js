import { afterEach, describe, expect, it, vi } from 'vitest';
import resetAuth from '../src/resetAuth.js';
import { hashNumericCode, hashOpaqueToken } from '../src/utils/oneTimeTokens.js';
import { verifyToken } from '../src/utils/jwt.js';
import { decryptFuzzSecureSecret, generateFuzzSecureCode } from '../src/utils/fuzzSecure.js';

const JWT_SECRET = 'secure-reset-login-test-secret';
const requestToken = 'single-use-secure-reset-request-token';
const code = '12345';

function createDb(challenge) {
  const statements = [];
  const user = {
    id: 'user-1',
    fuzz_login: 'fuzzuser',
    username: 'display-name',
    email: 'user@example.com',
    telegram_id: '123456789',
    role: 'user',
    role_id: null,
    balance: 4.5,
    auth_version: 0,
    secure_secret: 'previous-secure-secret',
    secure_enabled_at: 1,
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
              'id', 'username', 'fuzz_login', 'email', 'telegram_id', 'balance',
              'password', 'auth_version', 'security_restricted_until', 'secure_secret',
              'secure_enabled_at', 'secure_first_login_completed', 'role_id', 'last_seen_at',
              'ban_reason', 'ban_expires_at', 'ban_previous_role',
              'ban_previous_role_id',
            ].map((name) => ({ name })) };
          }
          return { results: [] };
        },
        async first() {
          if (sql.includes('FROM secure_reset_challenges')) {
            return this.args[0] === challenge.request_token_hash ? challenge : null;
          }
          if (sql.includes('LEFT JOIN roles')) return user;
          if (sql.includes('SELECT auth_version FROM users')) return { auth_version: user.auth_version };
          return null;
        },
      };
      return statement;
    },
    async batch(batchStatements) {
      const result = batchStatements.map((statement) => {
        statements.push({ sql: statement.sql, args: statement.args });
        if (statement.sql.includes('UPDATE users SET secure_secret = ?')) {
          user.secure_secret = statement.args[0];
          user.secure_enabled_at = statement.args[1];
          user.auth_version = statement.args[2];
        }
        return { meta: { changes: 1 } };
      });
      return result;
    },
  };
  return { db, statements, user };
}

async function postVerify(db, submittedCode = code, submittedToken = requestToken) {
  return resetAuth.request('/auth/secure-reset/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestToken: submittedToken, code: submittedCode }),
  }, { DB: db, JWT_SECRET });
}

async function makeChallenge() {
  const id = 'reset-challenge-1';
  return {
    id,
    user_id: 'user-1',
    telegram_id: '123456789',
    request_token_hash: await hashOpaqueToken(requestToken),
    code_hash: await hashNumericCode(JWT_SECRET, id, 'secure-reset', code),
    attempts: 0,
  };
}

function createStartDb({ recentRequest = false, user = { id: 'user-1' } } = {}) {
  const statements = [];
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
              'id', 'username', 'fuzz_login', 'email', 'telegram_id', 'balance',
              'password', 'auth_version', 'security_restricted_until', 'secure_secret',
              'secure_enabled_at', 'ban_reason', 'ban_expires_at', 'ban_previous_role',
              'ban_previous_role_id',
            ].map((name) => ({ name })) };
          }
          return { results: [] };
        },
        async first() {
          if (sql.includes('FROM password_recovery_requests')) {
            return recentRequest ? { id: 'recent-request' } : null;
          }
          if (sql.includes('SELECT id FROM users WHERE telegram_id = ?')) return user;
          return null;
        },
      };
      return statement;
    },
    async batch(batchStatements) {
      statements.push(...batchStatements.map(({ sql, args }) => ({ sql, args })));
      return batchStatements.map(() => ({ meta: { changes: 1 } }));
    },
  };
  return { db, statements };
}

async function postStart(db, botToken = 'test-bot-token') {
  return resetAuth.request('/auth/secure-reset/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ telegramId: '123456789' }),
  }, { DB: db, JWT_SECRET, BOT_TOKEN: botToken });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Telegram Fuzz Secure recovery login', () => {
  it('does not return an unusable request token when rate-limited', async () => {
    const { db } = createStartDb({ recentRequest: true });
    const response = await postStart(db);
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(body.requestToken).toBeUndefined();
  });

  it('does not create a success-shaped reset request when Telegram is unavailable', async () => {
    const { db, statements } = createStartDb();
    const response = await postStart(db, '');
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.requestToken).toBeUndefined();
    expect(statements.some(({ sql }) => sql.includes('INSERT INTO secure_reset_challenges'))).toBe(false);
  });

  it('reports Telegram delivery failure and clears its unusable challenge and throttle', async () => {
    const { db, statements } = createStartDb();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: false }),
    })));

    const response = await postStart(db);
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.requestToken).toBeUndefined();
    expect(statements.some(({ sql }) => sql.includes('DELETE FROM secure_reset_challenges'))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes('DELETE FROM password_recovery_requests WHERE request_hash'))).toBe(true);
  });

  it('sends the Secure recovery code as copyable monospace text', async () => {
    const { db } = createStartDb();
    const sendMessage = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }));
    vi.stubGlobal('fetch', sendMessage);

    const response = await postStart(db);
    const telegramRequest = JSON.parse(sendMessage.mock.calls[0][1].body);

    expect(response.status).toBe(200);
    expect(telegramRequest.parse_mode).toBe('HTML');
    expect(telegramRequest.text).toMatch(/<code>\d{5}<\/code>/);
  });

  it('resets Secure after a valid code and returns an authenticated session', async () => {
    const challenge = await makeChallenge();
    const { db, statements } = createDb(challenge);
    const response = await postVerify(db);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      token: expect.any(String),
      mode: 'my_device',
      user: { id: 'user-1', fuzz_login: 'fuzzuser', username: 'display-name' },
    });
    const payload = await verifyToken(body.token, { JWT_SECRET });
    expect(payload).toMatchObject({ sub: 'user-1', ver: 1 });
    expect(payload.purpose).toBeUndefined();
    const secureUpdate = statements.find(({ sql }) => /UPDATE users SET secure_secret = \?/i.test(sql));
    expect(secureUpdate).toBeTruthy();
    expect(secureUpdate.args[0]).not.toBe('previous-secure-secret');
    expect(secureUpdate.args[1]).toBeGreaterThan(1);
    const secret = await decryptFuzzSecureSecret(secureUpdate.args[0], { JWT_SECRET });
    expect(await generateFuzzSecureCode(secret)).toMatch(/^\d{6}$/);
    expect(statements.some(({ sql }) => /secure_first_login_completed = 1/i.test(sql))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes('DELETE FROM fuzz_recovery_codes'))).toBe(true);
    expect(statements.some(({ sql }) => typeof sql === 'string' && sql.includes("'fuzz_secure_reset'"))).toBe(true);
    expect(statements.some(({ sql, args }) => sql.includes('secure_secret = ? AND auth_version = ?')
      && args.includes(secureUpdate.args[0]))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes('INSERT INTO fuzz_secure_challenges'))).toBe(false);
  });

  it('rejects an incorrect code without creating a session', async () => {
    const challenge = await makeChallenge();
    const { db, statements } = createDb(challenge);
    const response = await postVerify(db, '99999');
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.token).toBeUndefined();
    expect(statements.some(({ sql }) => sql.includes('UPDATE secure_reset_challenges SET attempts'))).toBe(true);
  });

  it('rejects a request token that does not match the challenge', async () => {
    const challenge = await makeChallenge();
    const { db } = createDb(challenge);
    const response = await postVerify(db, code, 'different-request-token');
    expect(response.status).toBe(401);
  });
});
