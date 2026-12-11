import { afterEach, describe, expect, it, vi } from 'vitest';
import resetAuth from '../src/resetAuth.js';

function createDb(candidateMatches, selectedUser) {
  const statements = [];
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
          return { meta: { changes: 1 } };
        },
        async all() {
          statements.push({ sql, args: this.args });
          if (sql.includes('PRAGMA table_info(users)')) {
            return { results: [
              { name: 'id' }, { name: 'username' }, { name: 'fuzz_login' },
              { name: 'email' }, { name: 'telegram_id' }, { name: 'balance' },
              { name: 'password' }, { name: 'auth_version' }, { name: 'security_restricted_until' },
            ] };
          }
          const value = this.args[0];
          return { results: candidateMatches[value] || [] };
        },
        async first() {
          if (sql.includes('SELECT id FROM password_recovery_requests')) return null;
          if (sql.includes('SELECT id, telegram_id FROM users WHERE id = ?')) return selectedUser;
          return null;
        },
      };
      return statement;
    },
  };
  return { db, statements };
}

async function post(body, env) {
  return resetAuth.request('/auth/account-help/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, env);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('account-help identity matching', () => {
  it('asks for another detail when a repeatable username matches multiple accounts', async () => {
    const { db } = createDb({
      'shared-name': [{ id: 'user-1' }, { id: 'user-2' }],
    });

    const response = await post({ purpose: 'username', details: ['shared-name'] }, {
      DB: db,
      JWT_SECRET: 'account-help-test-secret',
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ needsMoreDetails: true });
    expect(body.requestToken).toBeUndefined();
  });

  it('narrows matching accounts with a second detail before sending a Telegram code', async () => {
    const candidateMatches = {
      'shared-name': [{ id: 'user-1' }, { id: 'user-2' }],
      'person@example.com': [{ id: 'user-2' }],
    };
    const { db, statements } = createDb(candidateMatches, {
      id: 'user-2',
      telegram_id: '123456789',
    });
    const sendMessage = vi.fn(async (_url, options) => ({
      json: async () => ({ ok: true, text: JSON.parse(options.body).text }),
    }));
    vi.stubGlobal('fetch', sendMessage);

    const response = await post({
      purpose: 'username',
      details: ['shared-name', 'person@example.com'],
    }, {
      DB: db,
      BOT_TOKEN: 'test-bot-token',
      JWT_SECRET: 'account-help-test-secret',
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.requestToken).toBeTruthy();
    expect(body.message).toBeTruthy();
    const telegramRequest = JSON.parse(sendMessage.mock.calls[0][1].body);
    expect(telegramRequest.parse_mode).toBe('HTML');
    expect(telegramRequest.text).toMatch(/:\s<code>\d{5}<\/code>\./);
    expect(statements.some(({ sql }) => sql.includes('INSERT INTO account_help_challenges'))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes('lower(username) = lower(?)'))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes('lower(email) = lower(?)'))).toBe(true);
  });
});
