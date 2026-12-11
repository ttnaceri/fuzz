import { afterEach, describe, expect, it, vi } from 'vitest';
import resetAuth from '../src/resetAuth.js';
import { createNumericCode } from '../src/utils/oneTimeTokens.js';

function createRecoveryDb() {
  const state = {
    user: {
      id: 'user-1',
      username: 'fuzz-user',
      fuzz_login: 'fuzz-login',
      telegram_id: '123456789',
      password: 'old-password-hash',
      auth_version: 2,
    },
    challenge: null,
    usernameChallenge: null,
    attempts: 0,
    usernameAttempts: 0,
    events: [],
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
        async all() {
          if (sql.includes('PRAGMA table_info(users)')) {
            return { results: [{ name: 'auth_version' }, { name: 'security_restricted_until' }] };
          }
          return { results: [] };
        },
        async first() {
          if (sql.includes('WHERE fuzz_login = ? COLLATE NOCASE')) return state.user;
          if (sql.includes('SELECT id, telegram_id FROM users WHERE telegram_id = ?')) return state.user;
          if (sql.includes('SELECT id FROM password_recovery_requests')) return null;
          if (sql.includes('SELECT id FROM username_recovery_requests')) return null;
          if (sql.includes('SELECT id, code_hash, attempts FROM password_recovery_codes')) {
            return state.challenge && !state.challenge.used_at ? state.challenge : null;
          }
          if (sql.includes('FROM username_recovery_challenges')) {
            return state.usernameChallenge && !state.usernameChallenge.used_at ? state.usernameChallenge : null;
          }
          if (sql.includes('SELECT username FROM users WHERE id = ?')) return { username: state.user.username };
          return null;
        },
        async run() {
          if (sql.includes('INSERT INTO password_recovery_codes')) {
            const [id, userId, codeHash, expiresAt, createdAt] = this.args;
            state.challenge = { id, user_id: userId, code_hash: codeHash, expires_at: expiresAt, created_at: createdAt, attempts: 0, used_at: null };
          } else if (sql.includes('INSERT INTO username_recovery_challenges')) {
            const [id, userId, telegramId, codeHash, expiresAt, createdAt] = this.args;
            state.usernameChallenge = { id, user_id: userId, telegram_id: telegramId, code_hash: codeHash, expires_at: expiresAt, created_at: createdAt, attempts: 0, used_at: null };
          } else if (sql.includes('UPDATE password_recovery_codes SET attempts')) {
            state.attempts += 1;
            if (state.challenge) state.challenge.attempts = state.attempts;
          } else if (sql.includes('UPDATE username_recovery_challenges SET attempts')) {
            state.usernameAttempts += 1;
            if (state.usernameChallenge) state.usernameChallenge.attempts = state.usernameAttempts;
          } else if (sql.includes('DELETE FROM password_recovery_codes WHERE id = ?')) {
            if (state.challenge?.id === this.args[0]) state.challenge = null;
          } else if (sql.includes('DELETE FROM username_recovery_challenges WHERE id = ?')) {
            if (state.usernameChallenge?.id === this.args[0]) state.usernameChallenge = null;
          }
          return { meta: { changes: 1 } };
        },
      };
      return statement;
    },
    async batch(statements) {
      if (statements[0].sql.includes('UPDATE username_recovery_challenges SET used_at')) {
        const [claim, insertEvent] = statements;
        const challenge = state.usernameChallenge;
        const claimOk = challenge
          && !challenge.used_at
          && challenge.id === claim.args[1]
          && challenge.user_id === claim.args[2]
          && challenge.telegram_id === claim.args[3]
          && challenge.code_hash === claim.args[4]
          && challenge.expires_at > claim.args[5]
          && challenge.attempts < claim.args[6];
        if (claimOk) challenge.used_at = claim.args[0];
        if (claimOk && insertEvent.sql.includes("'username_recovered'")) state.events.push('username_recovered');
        if (claimOk) state.usernameChallenge = null;
        return statements.map((_, index) => ({ meta: { changes: index < 2 ? Number(claimOk) : Number(claimOk) } }));
      }

      const [claim, updateUser, insertEvent] = statements;
      const now = claim.args[4];
      const claimOk = state.challenge
        && !state.challenge.used_at
        && state.challenge.id === claim.args[1]
        && state.challenge.user_id === claim.args[2]
        && state.challenge.code_hash === claim.args[3]
        && state.challenge.expires_at > now
        && state.challenge.attempts < claim.args[5];
      if (claimOk) state.challenge.used_at = claim.args[0];
      const updateOk = claimOk
        && state.user.id === updateUser.args[2]
        && state.challenge.used_at === updateUser.args[4];
      if (updateOk) {
        state.user.password = updateUser.args[0];
        state.user.auth_version += 1;
        state.challenge = null;
      }
      if (updateOk && insertEvent.sql.includes("'password_recovered'")) state.events.push('password_recovered');
      return statements.map((_, index) => ({ meta: { changes: index === 0 ? Number(claimOk) : Number(updateOk) } }));
    },
  };
  return { db, state };
}

async function post(app, path, body, env) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, env);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Telegram account recovery', () => {
  it('creates unbiased fixed-length numeric codes for each recovery flow', () => {
    expect(createNumericCode(5)).toMatch(/^\d{5}$/);
    expect(createNumericCode(7)).toMatch(/^\d{7}$/);
    expect(() => createNumericCode(0)).toThrow();
    expect(() => createNumericCode(10)).toThrow();
  });

  it('sends a one-time five-digit code and only changes the password after verification', async () => {
    const { db, state } = createRecoveryDb();
    const message = vi.fn(async (_url, options) => {
      const body = JSON.parse(options.body);
      return { ok: true, json: async () => ({ ok: true, text: body.text }) };
    });
    vi.stubGlobal('fetch', message);
    const env = { DB: db, BOT_TOKEN: 'test-token', JWT_SECRET: 'test-secret' };

    const started = await post(resetAuth, '/auth/reset/start', { identifier: 'fuzz-login' }, env);
    expect(started.status).toBe(200);
    const telegramBody = JSON.parse(message.mock.calls[0][1].body);
    expect(telegramBody.parse_mode).toBe('HTML');
    const code = telegramBody.text.match(/: <code>(\d{5})<\/code>\./)?.[1];
    expect(code).toMatch(/^\d{5}$/);
    expect(state.challenge.code_hash).not.toBe(code);

    const wrong = await post(resetAuth, '/auth/reset/code/complete', {
      identifier: 'fuzz-login',
      code: '00000',
      newPassword: 'new-password9',
    }, env);
    expect(wrong.status).toBe(401);
    expect(state.user.password).toBe('old-password-hash');

    const completed = await post(resetAuth, '/auth/reset/code/complete', {
      identifier: 'fuzz-login',
      code,
      newPassword: 'new-password9',
    }, env);
    expect(completed.status).toBe(200);
    expect(state.user.password).toMatch(/^pbkdf2\$/);
    expect(state.user.auth_version).toBe(3);
    expect(state.events).toContain('password_recovered');
    expect(state.challenge).toBeNull();
  });

  it('reveals the username only after the linked Telegram code is verified', async () => {
    const { db, state } = createRecoveryDb();
    const message = vi.fn(async (_url, options) => ({
      ok: true,
      json: async () => ({ ok: true, text: JSON.parse(options.body).text }),
    }));
    vi.stubGlobal('fetch', message);
    const env = { DB: db, BOT_TOKEN: 'test-token', JWT_SECRET: 'test-secret' };

    const started = await post(resetAuth, '/auth/username-recovery/start', { telegramId: state.user.telegram_id }, env);
    expect(started.status).toBe(200);
    const telegramBody = JSON.parse(message.mock.calls[0][1].body);
    expect(telegramBody.parse_mode).toBe('HTML');
    const code = telegramBody.text.match(/: <code>(\d{7})<\/code>\./)?.[1];
    expect(code).toMatch(/^\d{7}$/);

    const wrong = await post(resetAuth, '/auth/username-recovery/verify', {
      telegramId: state.user.telegram_id,
      code: '0000000',
    }, env);
    expect(wrong.status).toBe(401);

    const verified = await post(resetAuth, '/auth/username-recovery/verify', {
      telegramId: state.user.telegram_id,
      code,
    }, env);
    expect(verified.status).toBe(200);
    expect(await verified.json()).toEqual({ username: state.user.username });
    expect(state.events).toContain('username_recovered');

    const replay = await post(resetAuth, '/auth/username-recovery/verify', {
      telegramId: state.user.telegram_id,
      code,
    }, env);
    expect(replay.status).toBe(410);
  });
});
