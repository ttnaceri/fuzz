import { describe, expect, it } from 'vitest';
import { redeemPromoCode, validatePromoCode } from '../src/utils/promoCodes.js';

function createDb({ promo = {}, redemption = null, balance = 20 } = {}) {
  const state = {
    promo: {
      id: 'promo-1',
      code: 'FUZZ10',
      discount_percent: 10,
      credit_amount: 5,
      discount_scope: 'all_games',
      game_id: null,
      game_title: null,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      ...promo,
    },
    redemption,
    balance,
  };

  const db = {
    prepare(sql) {
      return {
        sql,
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async run() {
          if (sql.includes('DELETE FROM promo_code_redemptions_v2')) {
            state.redemption = null;
          }
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes('SELECT migration_key')) return { migration_key: 'promo_rewards_v2' };
          if (sql.includes('FROM promo_codes_v2 p')) return state.promo;
          if (sql.includes('FROM promo_code_redemptions_v2')) return state.redemption;
          if (sql.includes('SELECT balance FROM users')) return { balance: state.balance };
          throw new Error(`Unexpected query: ${sql}`);
        },
      };
    },
    async batch(statements) {
      const [insertRedemption, updateBalance] = statements;
      const [redemptionId, userId] = insertRedemption.args;
      state.redemption = {
        id: redemptionId,
        user_id: userId,
        wallet_credited_at: new Date().toISOString(),
        discount_redeemed_at: state.promo.discount_percent == null ? new Date().toISOString() : null,
      };
      state.balance += Number(updateBalance.args[0]);
      return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
    },
  };

  return { db, state };
}

describe('promo code balance rewards', () => {
  it('keeps the discount available after validating a combined reward', async () => {
    const { db } = createDb();

    const state = await validatePromoCode(db, 'user-1', ' fuzz10 ');

    expect(state).toMatchObject({
      walletRedeemed: false,
      discountAvailable: true,
      promo: { code: 'FUZZ10', credit_amount: 5, discount_percent: 10 },
    });
  });

  it('credits a combined reward once and leaves its discount claimable', async () => {
    const { db, state } = createDb();

    const first = await redeemPromoCode(db, 'user-1', 'FUZZ10');
    const repeated = await redeemPromoCode(db, 'user-1', 'FUZZ10');

    expect(first).toMatchObject({
      creditGranted: 5,
      balance: 25,
      walletRedeemed: true,
      discountAvailable: true,
    });
    expect(repeated).toMatchObject({
      creditGranted: 0,
      balance: 25,
      walletRedeemed: true,
      discountAvailable: true,
    });
    expect(state.balance).toBe(25);
  });

  it('allows an already-credited balance-only code to be retried idempotently', async () => {
    const { db, state } = createDb({
      promo: { discount_percent: null },
    });

    const first = await redeemPromoCode(db, 'user-1', 'FUZZ10');
    const repeated = await redeemPromoCode(db, 'user-1', 'FUZZ10');

    expect(first.creditGranted).toBe(5);
    expect(repeated).toMatchObject({ creditGranted: 0, balance: 25, walletRedeemed: true });
    expect(state.balance).toBe(25);
  });

  it('rejects a discount-only code after its discount has been redeemed', async () => {
    const { db } = createDb({
      promo: { credit_amount: 0 },
      redemption: {
        id: 'redemption-1',
        wallet_credited_at: null,
        discount_redeemed_at: new Date().toISOString(),
      },
    });

    await expect(validatePromoCode(db, 'user-1', 'FUZZ10')).rejects.toMatchObject({
      name: 'PromoCodeError',
      status: 409,
    });
  });
});
