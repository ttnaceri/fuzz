import { describe, expect, it, vi } from 'vitest';
import {
  requestAdminTelegramIdChange,
  verifyAdminTelegramIdChange,
} from '../src/utils/adminTelegramIdChange.js';

function createDb() {
  const users = [{ id: 'user-1', username: 'fuzz-user', telegram_id: '123456789' }];
  let pending = null;
  const db = {
    prepare(sql) {
      let args = [];
      return {
        bind(...values) {
          args = values;
          return this;
        },
        async first() {
          if (sql.includes('SELECT id, username FROM users')) {
            return users.find((user) => user.telegram_id === args[0]) || null;
          }
          if (sql.includes('SELECT id FROM users WHERE telegram_id')) {
            return users.find((user) => user.telegram_id === args[0] && user.id !== args[1]) || null;
          }
          if (sql.includes('FROM admin_telegram_id_changes')) {
            return pending?.old_telegram_id === args[0] ? { ...pending } : null;
          }
          return null;
        },
        async run() {
          if (sql.includes('INSERT INTO admin_telegram_id_changes')) {
            pending = {
              user_id: args[0],
              old_telegram_id: args[1],
              new_telegram_id: args[2],
              code_hash: args[3],
              expires_at: args[4],
              attempts: 0,
            };
          } else if (sql.includes('UPDATE admin_telegram_id_changes')) {
            if (pending?.user_id === args[1]) pending.attempts = args[0];
          } else if (sql.includes('UPDATE users SET telegram_id')) {
            const user = users.find((item) => item.id === args[1] && item.telegram_id === args[2]);
            const alreadyUsed = users.some((item) => item.id !== args[4] && item.telegram_id === args[3]);
            if (user && !alreadyUsed) user.telegram_id = args[0];
            return { meta: { changes: user && !alreadyUsed ? 1 : 0 } };
          } else if (sql.includes('DELETE FROM admin_telegram_id_changes')) {
            if (pending?.user_id === args[0] && (!args[1] || pending.code_hash === args[1])) pending = null;
          }
          return { meta: { changes: 1 } };
        },
      };
    },
  };
  return { db, users, getPending: () => pending };
}

describe('admin Telegram ID verification', () => {
  it('sends a 3-digit code and changes the ID only after successful verification', async () => {
    const { db, users, getPending } = createDb();
    const fetchImpl = vi.fn(async (_url, options) => ({
      ok: true,
      json: async () => {
        const message = JSON.parse(options.body);
        expect(message.chat_id).toBe('987654321');
        expect(message.parse_mode).toBe('HTML');
        return { ok: true };
      },
    }));

    const requested = await requestAdminTelegramIdChange({
      db,
      botToken: 'test-token',
      oldTelegramId: '123456789',
      newTelegramId: '987654321',
      fetchImpl,
    });

    expect(requested.status).toBe(200);
    expect(users[0].telegram_id).toBe('123456789');
    expect(getPending().code_hash).not.toMatch(/^\d{3}$/);

    const sentCode = JSON.parse(fetchImpl.mock.calls[0][1].body).text.match(/kodi: <code>(\d{3})<\/code>/)[1];
    const wrongCode = sentCode === '000' ? '001' : '000';
    const rejected = await verifyAdminTelegramIdChange({ db, oldTelegramId: '123456789', code: wrongCode });
    expect(rejected.status).toBe(400);
    expect(users[0].telegram_id).toBe('123456789');

    const verified = await verifyAdminTelegramIdChange({ db, oldTelegramId: '123456789', code: sentCode });
    expect(verified.status).toBe(200);
    expect(users[0].telegram_id).toBe('987654321');
    expect(getPending()).toBeNull();
  });

  it('invalidates the pending code after five incorrect attempts', async () => {
    const { db, getPending } = createDb();
    await requestAdminTelegramIdChange({
      db,
      botToken: 'test-token',
      oldTelegramId: '123456789',
      newTelegramId: '987654321',
      fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true }) }),
    });

    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect((await verifyAdminTelegramIdChange({
        db, oldTelegramId: '123456789', code: '000',
      })).status).toBe(400);
    }
    const lastAttempt = await verifyAdminTelegramIdChange({
      db, oldTelegramId: '123456789', code: '000',
    });
    expect(lastAttempt.error).toContain('5 marta');
    expect(getPending()).toBeNull();
  });

  it('does not retain a code if Telegram rejects its delivery', async () => {
    const { db, getPending } = createDb();
    const result = await requestAdminTelegramIdChange({
      db,
      botToken: 'test-token',
      oldTelegramId: '123456789',
      newTelegramId: '987654321',
      fetchImpl: async () => ({ ok: true, json: async () => ({ ok: false, description: 'blocked by user' }) }),
    });

    expect(result.status).toBe(502);
    expect(result.error).toContain('blocked by user');
    expect(getPending()).toBeNull();
  });

  it('rejects a Telegram ID already assigned to another user', async () => {
    const { db, users } = createDb();
    users.push({ id: 'user-2', username: 'other-user', telegram_id: '987654321' });
    const result = await requestAdminTelegramIdChange({
      db,
      botToken: 'test-token',
      oldTelegramId: '123456789',
      newTelegramId: '987654321',
    });
    expect(result.status).toBe(409);
  });

  it('rejects requesting the currently linked Telegram ID', async () => {
    const { db } = createDb();
    const result = await requestAdminTelegramIdChange({
      db,
      botToken: 'test-token',
      oldTelegramId: '123456789',
      newTelegramId: '123456789',
    });
    expect(result.status).toBe(400);
  });
});
