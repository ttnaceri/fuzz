import { describe, expect, it } from 'vitest';
import { findIgnoredUserRule, parseIgnoredUserIdentifiers } from '../src/utils/ignoredUsers.js';

function createDb(blockedValue) {
  return {
    prepare(sql) {
      let params = [];
      return {
        bind(...values) {
          params = values;
          return this;
        },
        async run() {
          return { success: true };
        },
        async first() {
          if (!sql.includes('FROM ignored_user_rules')) return null;
          const index = params.indexOf(blockedValue);
          if (index < 0) return null;
          const types = ['telegram_username', 'email', 'telegram_id'];
          return { id: 'rule-1', identifier_value: blockedValue, identifier_type: types[index] };
        },
      };
    },
  };
}

describe('ignored user identifiers', () => {
  it('normalizes usernames and email addresses and retains numeric Telegram IDs', () => {
    expect(parseIgnoredUserIdentifiers('@Sample_User\nNAME@example.com\n123456789')).toEqual({
      identifiers: [
        { value: '@sample_user', type: 'telegram_username' },
        { value: 'name@example.com', type: 'email' },
        { value: '123456789', type: 'telegram_id' },
      ],
    });
  });

  it('rejects invalid entries and batches over ten identifiers', () => {
    expect(parseIgnoredUserIdentifiers('not an identifier').error).toBeTruthy();
    expect(parseIgnoredUserIdentifiers(Array.from({ length: 11 }, (_, i) => `${100000 + i}`)).error)
      .toContain('10');
  });

  it('matches ignored Telegram usernames, emails, and Telegram IDs to accounts', async () => {
    const user = {
      telegram_username: '@Sample_User',
      email: 'NAME@example.com',
      telegram_id: '123456789',
    };
    await expect(findIgnoredUserRule(createDb('@sample_user'), user)).resolves.toMatchObject({
      identifier_type: 'telegram_username',
    });
    await expect(findIgnoredUserRule(createDb('name@example.com'), user)).resolves.toMatchObject({
      identifier_type: 'email',
    });
    await expect(findIgnoredUserRule(createDb('123456789'), user)).resolves.toMatchObject({
      identifier_type: 'telegram_id',
    });
  });
});