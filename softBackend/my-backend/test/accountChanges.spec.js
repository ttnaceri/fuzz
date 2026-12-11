import { describe, expect, it, vi } from 'vitest';
import { changeProfileEmail, completeTelegramIdChange, startTelegramIdChange } from '../src/utils/accountChanges.js';
import { generateFuzzSecureCode, generateFuzzSecureSecret, encryptFuzzSecureSecret } from '../src/utils/fuzzSecure.js';
import { hashPassword } from '../src/utils/password.js';

function createAccountDb(user) {
  const state = { user: { ...user }, challenge: null, queries: [] };
  const db = {
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async all() {
          return { results: [{ name: 'auth_version' }, { name: 'security_restricted_until' }] };
        },
        async first() {
          state.queries.push(sql);
          if (sql.includes('SELECT password, secure_secret, telegram_id, email FROM users')) return state.user;
          if (sql.includes('SELECT id FROM users WHERE telegram_id')) {
            return state.user.telegram_id === this.args[0] ? { id: state.user.id } : null;
          }
          if (sql.includes('SELECT created_at FROM user_telegram_change_challenges')) {
            return state.challenge ? { created_at: state.challenge.created_at } : null;
          }
          if (sql.includes('SELECT * FROM user_telegram_change_challenges')) return state.challenge;
          return null;
        },
        async run() {
          if (sql.includes('INSERT INTO user_telegram_change_challenges')) {
            const [id, userId, oldId, newId, oldHash, newHash, expiresAt, createdAt] = this.args;
            state.challenge = {
              id,
              user_id: userId,
              old_telegram_id: oldId,
              new_telegram_id: newId,
              old_code_hash: oldHash,
              new_code_hash: newHash,
              expires_at: expiresAt,
              attempts: 0,
              created_at: createdAt,
              used_at: null,
            };
          }
          if (sql.includes('DELETE FROM user_telegram_change_challenges')
            && state.challenge?.id === this.args[0]
            && (!this.args[1] || state.challenge.used_at === this.args[1])) {
            state.challenge = null;
          }
          return { meta: { changes: 1 } };
        },
      };
      return statement;
    },
    async batch(statements) {
      const [claim, updateUser] = statements;
      const claimId = claim.args[0];
      const challenge = state.challenge;
      const claimOk = challenge
        && !challenge.used_at
        && challenge.expires_at > claim.args[5]
        && challenge.old_code_hash === claim.args[3]
        && challenge.new_code_hash === claim.args[4];
      if (claimOk) challenge.used_at = claimId;

      const args = updateUser.args;
      const updateOk = claimOk
        && state.user.id === args[2]
        && state.user.telegram_id === args[3]
        && state.user.telegram_id !== args[4]
        && challenge.used_at === args[7];
      if (updateOk) {
        state.user.telegram_id = args[0];
        state.user.auth_version = (state.user.auth_version || 0) + 1;
      }
      if (updateOk) state.challenge = null;
      return [
        { meta: { changes: claimOk ? 1 : 0 } },
        { meta: { changes: updateOk ? 1 : 0 } },
        { meta: { changes: updateOk ? 1 : 0 } },
        { meta: { changes: updateOk ? 1 : 0 } },
      ];
    },
  };
  return { db, state };
}

describe('account profile security changes', () => {
  it('requires a valid matching email before querying account credentials', async () => {
    const db = { prepare: vi.fn(() => { throw new Error('credentials must not be queried'); }) };
    const invalid = await changeProfileEmail({
      db,
      env: {},
      userId: 'user-1',
      email: 'not-an-email',
      confirmEmail: 'not-an-email',
    });
    const mismatch = await changeProfileEmail({
      db,
      env: {},
      userId: 'user-1',
      email: 'new@example.com',
      confirmEmail: 'other@example.com',
    });

    expect(invalid.status).toBe(400);
    expect(mismatch.status).toBe(400);
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it('requires codes delivered to both Telegram accounts and then invalidates the old session version', async () => {
    const env = { BOT_TOKEN: 'test-bot-token', JWT_SECRET: 'test-jwt-secret' };
    const secret = generateFuzzSecureSecret();
    const user = {
      id: 'user-1',
      password: await hashPassword('CorrectHorseBattery9'),
      secure_secret: await encryptFuzzSecureSecret(secret, env),
      telegram_id: '123456789',
      email: 'user@example.com',
      auth_version: 2,
    };
    const { db, state } = createAccountDb(user);
    const deliveries = [];
    const fetchImpl = vi.fn(async (_url, options) => {
      deliveries.push(JSON.parse(options.body));
      return { ok: true, json: async () => ({ ok: true }) };
    });
    const started = await startTelegramIdChange({
      db,
      env,
      userId: user.id,
      newTelegramId: '987654321',
      password: 'CorrectHorseBattery9',
      code: await generateFuzzSecureCode(secret),
      fetchImpl,
    });

    expect(started.status).toBe(200);
    expect(deliveries.map((message) => message.chat_id)).toEqual(['123456789', '987654321']);
    expect(deliveries.every((message) => message.parse_mode === 'HTML')).toBe(true);
    expect(state.user.telegram_id).toBe('123456789');
    const oldCode = deliveries[0].text.match(/: <code>(\d{6})<\/code>\./)[1];
    const newCode = deliveries[1].text.match(/: <code>(\d{6})<\/code>\./)[1];

    const completed = await completeTelegramIdChange({
      db,
      env,
      userId: user.id,
      oldCode,
      newCode,
      fetchImpl,
    });

    expect(completed).toMatchObject({ status: 200, telegramId: '987654321' });
    expect(state.user).toMatchObject({ telegram_id: '987654321', auth_version: 3 });
    expect(state.challenge).toBeNull();
    expect(deliveries).toHaveLength(4);
  });

  it('removes pending change codes if either Telegram account cannot receive them', async () => {
    const env = { BOT_TOKEN: 'test-bot-token', JWT_SECRET: 'test-jwt-secret' };
    const secret = generateFuzzSecureSecret();
    const user = {
      id: 'user-1',
      password: await hashPassword('CorrectHorseBattery9'),
      secure_secret: await encryptFuzzSecureSecret(secret, env),
      telegram_id: '123456789',
      email: 'user@example.com',
    };
    const { db, state } = createAccountDb(user);
    const result = await startTelegramIdChange({
      db,
      env,
      userId: user.id,
      newTelegramId: '987654321',
      password: 'CorrectHorseBattery9',
      code: await generateFuzzSecureCode(secret),
      fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ ok: false, description: 'blocked' }) }),
    });

    expect(result.status).toBe(502);
    expect(state.challenge).toBeNull();
    expect(state.user.telegram_id).toBe('123456789');
  });
});
