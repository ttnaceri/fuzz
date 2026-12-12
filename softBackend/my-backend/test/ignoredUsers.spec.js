import { describe, expect, it } from 'vitest';
import { findIgnoredUser, normalizeIgnoredIdentifier } from '../src/utils/ignoredUsers.js';

describe('ignored user identifiers', () => {
  it('classifies Telegram usernames, .com email addresses, and Telegram IDs', () => {
    expect(normalizeIgnoredIdentifier('@Fuzz_User'))
      .toEqual({ type: 'telegram_username', value: 'fuzz_user' });
    expect(normalizeIgnoredIdentifier('Person@Example.com'))
      .toEqual({ type: 'email', value: 'person@example.com' });
    expect(normalizeIgnoredIdentifier('6465879965'))
      .toEqual({ type: 'telegram_id', value: '6465879965' });
  });

  it('rejects malformed or out-of-range identifiers', () => {
    expect(normalizeIgnoredIdentifier('@bad')).toBeNull();
    expect(normalizeIgnoredIdentifier('user@example.org')).toBeNull();
    expect(normalizeIgnoredIdentifier('12345')).toBeNull();
    expect(normalizeIgnoredIdentifier('not-an-identifier')).toBeNull();
  });

  it('matches ignored identifiers for an account by email or Telegram ID', async () => {
    const calls = [];
    const db = {
      prepare(sql) {
        return {
          bind(...args) {
            calls.push({ sql, args });
            return this;
          },
          async run() {
            return { success: true };
          },
          async first() {
            return { id: 'ignored-1', identifier_type: 'telegram_id', identifier_value: '6465879965' };
          },
        };
      },
    };

    await expect(findIgnoredUser(db, {
      email: 'person@example.com',
      telegramId: '6465879965',
    })).resolves.toEqual({
      id: 'ignored-1',
      identifier_type: 'telegram_id',
      identifier_value: '6465879965',
    });
    expect(calls.at(-1).args).toEqual(['6465879965', '6465879965', 'person@example.com']);
  });
});
