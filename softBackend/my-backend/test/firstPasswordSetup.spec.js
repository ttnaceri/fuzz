import { describe, expect, it } from 'vitest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import adminApp from '../src/adminIndex.js';
import worker from '../src';
import {
  generateActivationCode,
  hashActivationCode,
  normalizeActivationCode,
} from '../src/utils/firstPasswordSetup.js';

function createDb({ existingUser = null } = {}) {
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
        async first() {
          if (sql.includes('SELECT id FROM users WHERE email')) return existingUser;
          return null;
        },
        async all() {
          if (sql.includes('PRAGMA table_info(users)')) {
            return { results: [{ name: 'id' }, { name: 'username' }] };
          }
          return { results: [] };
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

function createClaimDb(row, user) {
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
        async first() {
          if (sql.includes('SELECT first_password_codes.*')) return row;
          if (sql.includes('SELECT users.*')) return user;
          if (sql.includes('SELECT auth_version FROM users')) return { auth_version: user.auth_version || 0 };
          return null;
        },
        async all() {
          if (sql.includes('PRAGMA table_info(users)')) {
            return { results: [
              { name: 'id' }, { name: 'username' }, { name: 'fuzz_login' },
              { name: 'role' }, { name: 'role_id' }, { name: 'secure_secret' },
              { name: 'secure_enabled_at' }, { name: 'secure_first_login_completed' },
              { name: 'auth_version' },
              { name: 'security_restricted_until' },
            ] };
          }
          return { results: [] };
        },
      };
      return statement;
    },
    async batch(batchStatements) {
      const [claim, updatePassword, deleteCode] = batchStatements;
      statements.push(...batchStatements.map(({ sql, args }) => ({ sql, args })));

      const claimId = claim.args[0];
      const claimed = row && !row.used_at
        && row.code_hash === claim.args[2]
        && row.expires_at > claim.args[3]
        && row.attempts < claim.args[4];
      if (claimed) row.used_at = claimId;
      const passwordUpdated = claimed && updatePassword.args[4] === row.used_at;
      if (passwordUpdated) row = null;
      return [
        { meta: { changes: claimed ? 1 : 0 } },
        { meta: { changes: passwordUpdated ? 1 : 0 } },
        { meta: { changes: passwordUpdated && deleteCode.args[1] === claimId ? 1 : 0 } },
      ];
    },
  };
  return { db, statements };
}

async function postWorker(path, body, db) {
  const context = createExecutionContext();
  const response = await worker.fetch(new Request(`https://fuzz.test${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), { DB: db, JWT_SECRET: 'test-secret-for-first-password-flow' }, context);
  await waitOnExecutionContext(context);
  return response;
}

describe('admin-created first-password setup', () => {
  it('generates a one-time activation code and stores only its hash with a random password hash', async () => {
    const { db, statements } = createDb();
    const response = await adminApp.request('/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'new-user', email: 'new@example.com', balance: 5 }),
    }, { DB: db });

    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result.user).toMatchObject({ username: 'new-user' });
    expect(result.activationCode).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
    expect(result.expiresAt).toBeGreaterThan(Date.now());

    const userInsert = statements.find(({ sql }) => sql.includes('INSERT INTO users'));
    const codeInsert = statements.find(({ sql }) => sql.includes('INSERT INTO first_password_codes'));
    expect(userInsert.args[1]).toBe('new-user');
    expect(userInsert.args[3]).toMatch(/^pbkdf2\$/);
    expect(codeInsert.args[1]).not.toBe(result.activationCode);
    expect(codeInsert.args[1]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('allows duplicate display usernames', async () => {
    const { db, statements } = createDb();
    const response = await adminApp.request('/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'same-name', email: 'new@example.com' }),
    }, { DB: db });

    expect(response.status).toBe(201);
    expect(statements.some(({ sql }) => sql.includes('INSERT INTO users'))).toBe(true);
  });

  it('rejects duplicate emails without writing a user', async () => {
    const { db, statements } = createDb({ existingUser: { id: 'existing-id' } });
    const response = await adminApp.request('/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'same-name', email: 'taken@example.com' }),
    }, { DB: db });

    expect(response.status).toBe(409);
    expect(statements.some(({ sql }) => sql.includes('INSERT INTO users'))).toBe(false);
  });

  it('normalizes code formatting before hashing and rejects malformed codes', async () => {
    const code = generateActivationCode();

    expect(normalizeActivationCode(code.toLowerCase().replace(/-/g, ''))).toBe(code.replace(/-/g, ''));
    await expect(hashActivationCode(code)).resolves.toBe(await hashActivationCode(code.toLowerCase()));
    await expect(hashActivationCode('not-a-code')).rejects.toThrow('Activation code format is invalid');
  });

  it('sets the password once with a valid code and rejects replay', async () => {
    const activationCode = 'A1B2-C3D4-E5F6-0718';
    const row = {
      user_id: 'internal-id',
      code_hash: await hashActivationCode(activationCode),
      attempts: 0,
      expires_at: Date.now() + 60_000,
      used_at: null,
    };
    const user = {
      id: 'internal-id',
      fuzz_login: null,
      username: 'new-user',
      email: 'new@example.com',
      role: 'user',
      balance: 0,
      auth_version: 0,
    };
    const { db, statements } = createClaimDb(row, user);
    const requestBody = { fuzzLogin: 'new_login', activationCode, newPassword: 'a-strong-password1' };

    const response = await postWorker('/fuzz/api/auth/first-password', requestBody, db);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.token).toBeTruthy();
    expect(result.user).toMatchObject({ id: 'internal-id', username: 'new-user' });
    expect(result.secureRequired).toBeUndefined();
    expect(statements.some(({ sql }) => sql.includes('secure_first_login_completed = 1'))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes('SET used_at = ?') && sql.includes('used_at IS NULL'))).toBe(true);

    const replay = await postWorker('/fuzz/api/auth/first-password', requestBody, db);
    expect(replay.status).toBe(400);
  });

  it('opens initial password setup for an existing username without a password', async () => {
    let lookup = null;
    const db = {
      prepare(sql) {
        return {
          bind(...args) { this.args = args; return this; },
          async run() { return { meta: { changes: 1 } }; },
          async all() {
            if (sql.includes('PRAGMA table_info(users)')) {
              return { results: [{ name: 'id' }, { name: 'username' }] };
            }
            return { results: [] };
          },
          async first() {
            if (!sql.includes('SELECT first_password_codes.user_id')) return null;
            lookup = { sql, args: this.args };
            return this.args[0] === 'new-user' ? { user_id: 'internal-id' } : null;
          },
        };
      },
    };

    const response = await postWorker('/fuzz/api/auth/login', { username: 'new-user' }, db);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ setupRequired: true });
    expect(lookup.sql).toContain('users.username = ? COLLATE NOCASE');
    expect(lookup.sql).not.toContain('fuzz_id');
    expect(lookup.args).toEqual(['new-user', 'new-user']);
  });

  it('does not accept an unrelated numeric identifier as a login', async () => {
    const db = {
      prepare(sql) {
        return {
          args: [],
          bind(...args) { this.args = args; return this; },
          async run() { return { meta: { changes: 1 } }; },
          async all() {
            if (sql.includes('PRAGMA table_info(users)')) {
              return { results: [{ name: 'id' }, { name: 'username' }] };
            }
            return { results: [] };
          },
          async first() {
            if (!sql.includes('SELECT first_password_codes.user_id')) return null;
            return this.args[0] === 'new-user' ? { user_id: 'internal-id' } : null;
          },
        };
      },
    };

    const response = await postWorker('/fuzz/api/auth/login', { fuzzLogin: '123456789' }, db);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: 'Fuzz Login yoki parol xato' });
  });

  it('looks up password logins by Fuzz Login with only a null-login legacy fallback', async () => {
    let userLookup = null;
    const db = {
      prepare(sql) {
        return {
          args: [],
          bind(...args) { this.args = args; return this; },
          async run() { return { meta: { changes: 1 } }; },
          async all() {
            if (sql.includes('PRAGMA table_info(users)')) {
              return { results: [{ name: 'id' }, { name: 'username' }] };
            }
            return { results: [] };
          },
          async first() {
            if (sql.includes('SELECT users.*, roles.name AS custom_role_name')) {
              userLookup = { sql, args: this.args };
            }
            return null;
          },
        };
      },
    };

    const response = await postWorker('/fuzz/api/auth/login', {
      fuzzLogin: '123456789',
      password: 'some-password',
    }, db);

    expect(response.status).toBe(401);
    expect(userLookup.sql).toContain('WHERE users.fuzz_login = ? COLLATE NOCASE');
    expect(userLookup.sql).toContain('users.fuzz_login IS NULL AND users.username = ? COLLATE NOCASE');
    expect(userLookup.args).toEqual(['123456789', '123456789', '123456789']);
  });
});
