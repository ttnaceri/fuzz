import { describe, expect, it } from 'vitest';
import { getCreatorEligibility } from '../src/utils/marketplace.js';

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

function createDb({ user, payments, bans }) {
  return {
    prepare(sql) {
      const statement = {
        bind() {
          return this;
        },
        async run() {
          return { meta: { changes: 0 } };
        },
        async first() {
          if (sql.includes('FROM users WHERE id = ?')) return user;
          if (sql.includes('FROM payments WHERE user_id = ?')) return payments;
          if (sql.includes('FROM user_ban_history WHERE user_id = ?')) return bans;
          return null;
        },
      };
      return statement;
    },
  };
}

function eligibilityDb({ created = 1, paid = 1, total = 5, lastUnban = null, activeBan = 0 }) {
  return createDb({
    user: { id: 'user-1', role: 'user', created_at: '2020-01-01', account_age_met: created },
    payments: {
      first_payment_at: '2020-01-01',
      total_top_ups: total,
      first_payment_age_met: paid,
    },
    bans: { latest_unban_at: lastUnban, active_ban: activeBan },
  });
}

describe('creator eligibility', () => {
  it('allows users who satisfy age, first-payment, top-up, and ban cooldown rules', async () => {
    const now = 2_000_000_000_000;
    const db = eligibilityDb({ lastUnban: now - SEVEN_DAYS - 1 });

    await expect(getCreatorEligibility(db, 'user-1', now)).resolves.toMatchObject({
      eligible: true,
      accountAge: { met: true },
      firstPaymentAge: { met: true },
      minimumTopUp: { met: true, total: 5, required: 5 },
      banCooldown: { met: true },
    });
  });

  it('keeps the application locked when any threshold is not met', async () => {
    const now = 2_000_000_000_000;
    const db = eligibilityDb({
      created: 0,
      paid: 0,
      total: 4.99,
      lastUnban: now - SEVEN_DAYS,
    });

    await expect(getCreatorEligibility(db, 'user-1', now)).resolves.toMatchObject({
      eligible: false,
      accountAge: { met: false },
      firstPaymentAge: { met: false },
      minimumTopUp: { met: false },
      banCooldown: { met: false },
    });
  });

  it('requires at least $5.00 in successful top-ups', async () => {
    const now = 2_000_000_000_000;
    const db = eligibilityDb({ total: 4.99, lastUnban: now - SEVEN_DAYS - 1 });

    await expect(getCreatorEligibility(db, 'user-1', now)).resolves.toMatchObject({
      eligible: false,
      minimumTopUp: { met: false, total: 4.99, required: 5 },
      firstPaymentAge: { met: true },
    });
  });

  it('does not allow a user with an active tracked ban', async () => {
    const db = eligibilityDb({ activeBan: 1 });

    await expect(getCreatorEligibility(db, 'user-1')).resolves.toMatchObject({
      eligible: false,
      banCooldown: { met: false },
    });
  });
});
