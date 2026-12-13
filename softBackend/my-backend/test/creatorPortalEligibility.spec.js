import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/middleware/auth.js', () => ({
  getAuthUser: async (c) => c.env.testUser || null,
  isAdminRole: (role) => role === 'admin' || role === 'super_admin',
  requireAuth: async (c, next) => {
    const user = c.env.testUser;
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    c.set('user', user);
    await next();
  },
  requireSelfOrAdmin: () => async (c, next) => next(),
}));

import marketplaceApp from '../src/marketplaceIndex.js';

function createDb() {
  return {
    prepare(sql) {
      const statement = {
        bind() {
          return this;
        },
        async run() {
          return { meta: { changes: 0 } };
        },
        async all() {
          if (sql === 'PRAGMA table_info(games)') {
            return { results: [{ name: 'supports_mods' }] };
          }
          if (sql === 'PRAGMA table_info(creator_assets)') {
            return { results: [{ name: 'file_name' }, { name: 'file_data' }] };
          }
          return { results: [] };
        },
        async first() {
          if (sql.includes('FROM users WHERE id = ?')) {
            return { id: 'user-1', role: 'user', created_at: '2026-01-01', account_age_met: 0 };
          }
          if (sql.includes('FROM payments WHERE user_id = ?')) {
            return { first_payment_at: null, total_top_ups: 0, first_payment_age_met: 0 };
          }
          if (sql.includes('FROM user_ban_history WHERE user_id = ?')) {
            return { latest_unban_at: null, active_ban: 0 };
          }
          if (sql.includes('COUNT(*) AS count')) return { count: 0 };
          return null;
        },
      };
      return statement;
    },
  };
}

describe('creator portal eligibility enforcement', () => {
  let env;

  beforeEach(() => {
    env = {
      DB: createDb(),
      testUser: { id: 'user-1', role: 'user' },
    };
  });

  it('returns the eligibility checklist in creator status', async () => {
    const response = await marketplaceApp.request('/creator/status', {}, env);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.eligibility).toMatchObject({
      eligible: false,
      accountAge: { met: false },
      firstPaymentAge: { met: false },
      minimumTopUp: { met: false },
    });
  });

  it('rejects a developer application before accepting its submission data', async () => {
    const response = await marketplaceApp.request('/creator/developer-applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test game' }),
    }, env);
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.error).toContain('talablariga');
    expect(body.eligibility.eligible).toBe(false);
  });
});
