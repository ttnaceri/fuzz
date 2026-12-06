import { describe, expect, it } from 'vitest';
import { redeemPromoCode, validatePromoCode } from '../src/utils/promoCodes.js';

function createDb({
  promo = {},
  redemption = null,
  balance = 20,
  promoColumns = ['has_date_expiry', 'max_redemptions'],
} = {}) {
  const redemptions = new Map();
  if (redemption) redemptions.set('user-1', redemption);
  const state = {
    promo: {
      id: 'promo-1',
      code: 'FUZZ10',
      discount_percent: 10,
      credit_amount: 5,
      discount_scope: 'all_games',
      game_id: null,
      game_title: null,
      has_date_expiry: 1,
      max_redemptions: null,
      redemption_count: 0,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      ...promo,
    },
    redemptions,
    balance,
    queries: [],
  };

  const db = {
    prepare(sql) {
      state.queries.push(sql);
      return {
        sql,
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async run() {
          if (sql.includes('DELETE FROM promo_code_redemptions_v2')) {
            for (const [userId, redemption] of state.redemptions) {
              if (redemption.id === this.args[0]) state.redemptions.delete(userId);
            }
          }
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes('SELECT migration_key')) return { migration_key: 'promo_rewards_v2' };
          if (sql.includes('FROM promo_codes_v2 p')) return state.promo;
          if (sql.includes('FROM promo_code_redemptions_v2')) {
            return state.redemptions.get(this.args[1]) || null;
          }
          if (sql.includes('SELECT balance FROM users')) return { balance: state.balance };
          throw new Error(`Unexpected query: ${sql}`);
        },
        async all() {
          if (sql.includes('PRAGMA table_info(promo_codes_v2)')) {
            return { results: promoColumns.map((name) => ({ name })) };
          }
          throw new Error(`Unexpected query: ${sql}`);
        },
      };
    },
    async batch(statements) {
      if (
        state.promo.max_redemptions != null
        && state.promo.redemption_count >= state.promo.max_redemptions
      ) {
        return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }];
      }
      const [insertRedemption, updateBalance] = statements;
      const [redemptionId, userId] = insertRedemption.args;
      state.redemptions.set(userId, {
        id: redemptionId,
        user_id: userId,
        wallet_credited_at: new Date().toISOString(),
        discount_redeemed_at: state.promo.discount_percent == null ? new Date().toISOString() : null,
      });
      state.balance += Number(updateBalance.args[0]);
      state.promo.redemption_count += 1;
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

  it('rejects new users after the global redemption cap is reached', async () => {
    const { db } = createDb({
      promo: { max_redemptions: 2, redemption_count: 2 },
    });

    await expect(validatePromoCode(db, 'new-user', 'FUZZ10')).rejects.toMatchObject({
      name: 'PromoCodeError',
      status: 409,
      message: 'Bu promokoddan foydalanish limiti tugagan',
    });
  });

  it('counts the first reward for a user toward the global cap', async () => {
    const { db, state } = createDb({
      promo: { max_redemptions: 1 },
    });

    await redeemPromoCode(db, 'user-1', 'FUZZ10');

    expect(state.promo.redemption_count).toBe(1);
    await expect(validatePromoCode(db, 'user-2', 'FUZZ10')).rejects.toMatchObject({
      status: 409,
      message: 'Bu promokoddan foydalanish limiti tugagan',
    });
    expect(state.balance).toBe(25);
  });

  it('still lets a counted user complete a pending combined reward', async () => {
    const { db } = createDb({
      promo: { max_redemptions: 1, redemption_count: 1 },
      redemption: {
        id: 'redemption-1',
        wallet_credited_at: new Date().toISOString(),
        discount_redeemed_at: null,
      },
    });

    await expect(validatePromoCode(db, 'user-1', 'FUZZ10')).resolves.toMatchObject({
      walletRedeemed: true,
      discountAvailable: true,
    });
  });

  it('accepts a usage-only code with no date expiry', async () => {
    const { db } = createDb({
      promo: { has_date_expiry: 0, max_redemptions: 4, expires_at: null },
    });

    await expect(validatePromoCode(db, 'user-1', 'FUZZ10')).resolves.toMatchObject({
      promo: { has_date_expiry: 0, max_redemptions: 4 },
    });
  });

  it('adds expiry-rule columns to existing promo tables', async () => {
    const { db, state } = createDb({ promoColumns: [] });

    await validatePromoCode(db, 'user-1', 'FUZZ10');

    expect(state.queries.some((sql) => sql.includes('ADD COLUMN has_date_expiry'))).toBe(true);
    expect(state.queries.some((sql) => sql.includes('ADD COLUMN max_redemptions'))).toBe(true);
  });
});
