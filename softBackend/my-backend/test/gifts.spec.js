import { describe, expect, it } from 'vitest';
import {
  GiftTransferError,
  transferGame,
  transferGiftCard,
} from '../src/utils/gifts.js';

function createDb({
  recipient = { id: 'recipient-id', username: 'friend', fuzz_login: 'friend_login', role: 'user' },
  senderBalance = 25,
  ownedGame = { id: 'game-id', title: 'Example Game' },
  recipientOwnsGame = false,
  gameTitleMatches = [],
  updateChanges = 2,
} = {}) {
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
        async first() {
          statements.push({ sql, args: this.args });
          if (sql.includes('SELECT id, username, fuzz_login, role')) {
            return this.args[0].toLowerCase() === 'friend_login' ? recipient : null;
          }
          if (sql.includes('SELECT balance FROM users')) return { balance: senderBalance };
          if (sql.includes('SELECT games.id, games.title')) return ownedGame;
          if (sql.includes('SELECT id FROM user_library')) {
            return recipientOwnsGame ? { id: 'owned-row' } : null;
          }
          return null;
        },
        async all() {
          statements.push({ sql, args: this.args });
          if (sql.includes('LOWER(games.title)')) return { results: gameTitleMatches };
          return { results: [] };
        },
        async run() {
          statements.push({ sql, args: this.args });
          return { meta: { changes: updateChanges } };
        },
      };
      return statement;
    },
    async batch(batchStatements) {
      statements.push(...batchStatements.map(({ sql, args }) => ({ sql, args })));
      return batchStatements.map((_statement, index) => ({ meta: { changes: index === 0 ? 1 : 1 } }));
    },
  };
  return { db, statements };
}

describe('user gifts', () => {
  it('resolves a recipient by exact Fuzz Login, including numeric logins', async () => {
    const { db, statements } = createDb();

    await transferGiftCard(db, 'sender-id', 'friend_login', 5);

    expect(statements.some(({ sql }) => sql.includes('WHERE fuzz_login = ? COLLATE NOCASE'))).toBe(true);
  });

  it('does not use repeatable display usernames to resolve gift recipients', async () => {
    const { db, statements } = createDb();

    await expect(transferGiftCard(db, 'sender-id', 'friend', 5))
      .rejects.toMatchObject({ status: 404 });

    expect(statements.some(({ sql }) => sql.includes('WHERE fuzz_login = ? COLLATE NOCASE'))).toBe(true);
  });

  it('rejects gift-card amounts outside the fixed choices', async () => {
    const { db, statements } = createDb();

    await expect(transferGiftCard(db, 'sender-id', 'friend', 6))
      .rejects.toMatchObject({ status: 400 });
    expect(statements).toHaveLength(0);
  });

  it('does not debit a sender with insufficient balance', async () => {
    const { db, statements } = createDb({ senderBalance: 4 });

    await expect(transferGiftCard(db, 'sender-id', 'friend_login', 5))
      .rejects.toMatchObject({ status: 400 });
    expect(statements.some(({ sql }) => sql.startsWith('UPDATE users'))).toBe(false);
  });

  it('updates both balances in one conditional statement for an allowed amount', async () => {
    const { db, statements } = createDb();

    await expect(transferGiftCard(db, 'sender-id', 'friend_login', 20))
      .resolves.toMatchObject({ amount: 20, recipientUsername: 'friend' });
    const update = statements.find(({ sql }) => sql.includes('UPDATE users'));
    expect(update.sql).toContain('CASE');
    expect(update.args).toContain(20);
  });

  it('moves an owned game to the recipient and avoids sending duplicates', async () => {
    const { db, statements } = createDb();

    await expect(transferGame(db, 'sender-id', 'friend_login', 'game-id'))
      .resolves.toMatchObject({ gameTitle: 'Example Game', recipientUsername: 'friend' });
    expect(statements.some(({ sql }) => sql.includes('INSERT INTO user_library'))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes('DELETE FROM user_library'))).toBe(true);
  });

  it('rejects a game gift if the recipient already owns the game', async () => {
    const { db, statements } = createDb({ recipientOwnsGame: true });

    await expect(transferGame(db, 'sender-id', 'friend', 'game-id'))
      .rejects.toBeInstanceOf(GiftTransferError);
    expect(statements.some(({ sql }) => sql.includes('INSERT INTO user_library'))).toBe(false);
  });
});
