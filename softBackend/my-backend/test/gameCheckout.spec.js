import { describe, expect, it, vi } from 'vitest';
import { CheckoutError, checkoutGames } from '../src/utils/gameCheckout.js';

function createDb({ games, promo }) {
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
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes('SELECT migration_key')) return { migration_key: 'promo_rewards_v2' };
          if (sql.includes('FROM promo_codes_v2 p')) return promo;
          if (sql.includes('FROM promo_code_redemptions_v2')) return null;
          if (sql.includes('UPDATE users')) return { balance: 75 };
          throw new Error(`Unexpected query: ${sql}`);
        },
        async all() {
          if (sql.includes('PRAGMA table_info(promo_codes_v2)')) {
            return { results: [{ name: 'has_date_expiry' }, { name: 'max_redemptions' }] };
          }
          if (sql.includes('FROM games')) return { results: games };
          if (sql.includes('FROM user_library')) return { results: [] };
          throw new Error(`Unexpected query: ${sql}`);
        },
      };
      statements.push(statement);
      return statement;
    },
    batch: vi.fn(async (batchStatements) => batchStatements.map(() => ({ meta: { changes: 1 } }))),
  };
  return { db, statements };
}

const activePromo = {
  id: 'promo-1',
  code: 'GAME50',
  discount_percent: 50,
  credit_amount: 0,
  discount_scope: 'specific_game',
  game_id: 'game-1',
  game_title: 'Target Game',
  has_date_expiry: 1,
  max_redemptions: null,
  redemption_count: 0,
  expires_at: new Date(Date.now() + 60_000).toISOString(),
};

describe('checkout promo discounts', () => {
  it('discounts only the selected game while charging for the full eligible cart', async () => {
    const { db } = createDb({
      games: [
        { id: 'game-1', price: 40, discount: 25 },
        { id: 'game-2', price: 10, discount: 0 },
      ],
      promo: activePromo,
    });

    const result = await checkoutGames(db, 'user-1', ['game-1', 'game-2'], 'GAME50');

    expect(result).toMatchObject({
      subtotal: 40,
      promoDiscount: 15,
      total: 25,
      promoCode: 'GAME50',
    });
    expect(db.batch).toHaveBeenCalledOnce();
  });

  it('rejects a specific-game discount if its target is not in the cart', async () => {
    const { db, statements } = createDb({
      games: [{ id: 'game-2', price: 10, discount: 0 }],
      promo: activePromo,
    });

    await expect(checkoutGames(db, 'user-1', ['game-2'], 'GAME50')).rejects.toBeInstanceOf(CheckoutError);
    expect(statements.some(({ sql }) => sql.includes('UPDATE users'))).toBe(false);
    expect(db.batch).not.toHaveBeenCalled();
  });
});
