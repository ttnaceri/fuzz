import { describe, expect, it } from 'vitest';
import qrApp, { getSessionTtlSeconds } from '../src/qrAuth.js';
import { hashPassword } from '../src/utils/password.js';

const JWT_SECRET = 'test-secret-for-qr-password-approval';
const QR_TOKEN = 'a'.repeat(64);

function createDb({ expiresAt = Date.now() + 60_000, secureSecret = 'test-secure-secret' } = {}) {
  const user = {
    id: 'user-1',
    username: 'qr-user',
    fuzz_login: 'qr-login',
    password: null,
    role: 'user',
    secure_secret: secureSecret,
    secure_first_login_completed: 0,
    ban_expires_at: null,
  };
  const challenge = {
    token: QR_TOKEN,
    status: 'pending',
    expires_at: expiresAt,
    auth_attempts: 0,
    user_id: null,
    mode: 'fuzz_client',
    guest_hours: 1,
  };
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
          if (sql.includes('UPDATE qr_sessions SET auth_attempts')) {
            if (challenge.status === 'pending' && challenge.expires_at > this.args[1] && challenge.auth_attempts < 5) {
              challenge.auth_attempts += 1;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.includes("UPDATE qr_sessions SET status = 'approved'")) {
            if (challenge.status === 'pending' && challenge.expires_at > this.args[4]) {
              challenge.status = 'approved';
              challenge.user_id = this.args[0];
              challenge.mode = this.args[1];
              challenge.guest_hours = this.args[2];
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes("UPDATE qr_sessions SET status = 'consumed'")) {
            if (challenge.status !== 'approved' || challenge.expires_at <= this.args[1]) return null;
            challenge.status = 'consumed';
            return {
              user_id: challenge.user_id,
              mode: challenge.mode,
              guest_hours: challenge.guest_hours,
            };
          }
          if (sql.includes('SELECT status, expires_at FROM qr_sessions')) {
            return { status: challenge.status, expires_at: challenge.expires_at };
          }
          if (sql.includes('SELECT users.*, roles.name AS custom_role_name')) return user;
          if (sql.includes('SELECT auth_version FROM users')) return { auth_version: 0 };
          if (sql.includes('SELECT token, expires_at, auth_attempts')) {
            return challenge.status === 'pending' && challenge.expires_at > this.args[1] ? challenge : null;
          }
          if (sql.includes('SELECT * FROM users WHERE fuzz_login')) {
            return this.args[0].toLowerCase() === user.fuzz_login ? user : null;
          }
          if (sql.includes('SELECT * FROM users WHERE id')) {
            return this.args[0] === user.id ? user : null;
          }
          if (sql.includes('SELECT secure_secret FROM users')) {
            return { secure_secret: user.secure_secret };
          }
          return null;
        },
        async all() {
          if (sql.includes('PRAGMA table_info(users)')) {
            return { results: [
              { name: 'id' }, { name: 'username' }, { name: 'fuzz_login' },
              { name: 'secure_secret' }, { name: 'secure_enabled_at' },
            ] };
          }
          return { results: [] };
        },
      };
      return statement;
    },
  };
  return { db, challenge, statements, user };
}

async function post(db, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return qrApp.request(path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  }, { DB: db, JWT_SECRET });
}

async function get(db, path) {
  return qrApp.request(path, { method: 'GET' }, { DB: db, JWT_SECRET });
}

describe('password approval for QR login', () => {
  it('uses persistent durations for My Device and Fuzz Client and expires Rent Sessions at the selected time', () => {
    const tenYears = 60 * 60 * 24 * 365 * 10;

    expect(getSessionTtlSeconds('my_device')).toBe(tenYears);
    expect(getSessionTtlSeconds('fuzz_client')).toBe(tenYears);
    expect(getSessionTtlSeconds('guest', 6)).toBe(6 * 60 * 60);
    expect(getSessionTtlSeconds('guest', 0)).toBe(60 * 60);
    expect(getSessionTtlSeconds('guest', 100)).toBe(72 * 60 * 60);
  });

  it('issues a QR-bound approval credential and allows it to approve that QR only', async () => {
    const { db, challenge, user } = createDb();
    user.password = await hashPassword('correct-password');

    const login = await post(db, '/auth/qr/password-approve', {
      token: QR_TOKEN,
      fuzzLogin: user.fuzz_login,
      password: 'correct-password',
    });
    const loginData = await login.json();

    expect(login.status).toBe(200);
    expect(loginData.approvalToken).toBeTruthy();
    expect(loginData.token).toBeUndefined();
    expect(loginData.user.username).toBe(user.username);

    const mismatchedQr = await post(db, '/auth/qr/approve', {
      token: 'b'.repeat(64),
      mode: 'fuzz_client',
    }, loginData.approvalToken);
    expect(mismatchedQr.status).toBe(401);
    expect(challenge.status).toBe('pending');

    const approved = await post(db, '/auth/qr/approve', {
      token: QR_TOKEN,
      mode: 'fuzz_client',
    }, loginData.approvalToken);
    expect(approved.status).toBe(200);
    expect(challenge.status).toBe('approved');
  });

  it('rejects invalid credentials and expired challenges', async () => {
    const invalid = createDb();
    invalid.user.password = await hashPassword('correct-password');
    const badPassword = await post(invalid.db, '/auth/qr/password-approve', {
      token: QR_TOKEN,
      fuzzLogin: invalid.user.fuzz_login,
      password: 'wrong-password',
    });
    expect(badPassword.status).toBe(401);
    expect(invalid.challenge.auth_attempts).toBe(1);

    const expired = createDb({ expiresAt: Date.now() - 1 });
    expired.user.password = await hashPassword('correct-password');
    const expiredQr = await post(expired.db, '/auth/qr/password-approve', {
      token: QR_TOKEN,
      fuzzLogin: expired.user.fuzz_login,
      password: 'correct-password',
    });
    expect(expiredQr.status).toBe(410);

  });

  it('allows QR approval without requiring Fuzz Secure enrollment', async () => {
    const unconfigured = createDb({ secureSecret: null });
    unconfigured.user.password = await hashPassword('correct-password');
    const response = await post(unconfigured.db, '/auth/qr/password-approve', {
      token: QR_TOKEN,
      fuzzLogin: unconfigured.user.fuzz_login,
      password: 'correct-password',
    });
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.approvalToken).toBeTruthy();
    expect(result.secureSetupRequired).toBeUndefined();
    expect(result.setupToken).toBeUndefined();

    const approvedWithoutSetup = await post(unconfigured.db, '/auth/qr/approve', {
      token: QR_TOKEN,
      mode: 'fuzz_client',
    }, result.approvalToken);
    expect(approvedWithoutSetup.status).toBe(200);
    expect(unconfigured.challenge.status).toBe('approved');

    const loginStatus = await get(unconfigured.db, `/auth/qr/status?token=${QR_TOKEN}`);
    const loginResult = await loginStatus.json();
    expect(loginStatus.status).toBe(200);
    expect(loginResult.status).toBe('approved');
    expect(loginResult.token).toBeTruthy();
    expect(loginResult.user.secure_enabled).toBe(false);
  });
});
