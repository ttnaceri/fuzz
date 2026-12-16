import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import {
  calculateProStatusRefund,
  ensureProStatusSchema,
  getProStatusPlans,
  PRO_STATUS_PLANS,
} from '../src/utils/proStatus.js';

const proPlan = PRO_STATUS_PLANS.find((plan) => plan.id === 'pro_monthly');
const infinityPlan = PRO_STATUS_PLANS.find((plan) => plan.id === 'infinity');

describe('PRO STATUS refund policy', () => {
  it('returns the full PRO payment within two hours', () => {
    const purchasedAt = '2026-12-15T10:00:00.000Z';
    expect(calculateProStatusRefund(
      proPlan,
      5,
      purchasedAt,
      new Date('2026-12-15T11:59:59.000Z').getTime(),
    )).toBe(5);
  });

  it('returns only $1 for PRO after two hours', () => {
    const purchasedAt = '2026-12-15T10:00:00.000Z';
    expect(calculateProStatusRefund(
      proPlan,
      5,
      purchasedAt,
      new Date('2026-12-15T12:00:00.000Z').getTime(),
    )).toBe(1);
  });

  it('returns the full INFINITY payment within five hours', () => {
    const purchasedAt = '2026-12-15T10:00:00.000Z';
    expect(calculateProStatusRefund(
      infinityPlan,
      100,
      purchasedAt,
      new Date('2026-12-15T14:59:59.000Z').getTime(),
    )).toBe(100);
  });

  it('returns no INFINITY refund after five hours', () => {
    const purchasedAt = '2026-12-15T10:00:00.000Z';
    expect(calculateProStatusRefund(
      infinityPlan,
      100,
      purchasedAt,
      new Date('2026-12-15T15:00:00.000Z').getTime(),
    )).toBe(0);
  });
});

describe('PRO STATUS schema', () => {
  it('creates valid purchase tables and does not restore deleted defaults', async () => {
    try {
      await ensureProStatusSchema(env.DB);
      const purchaseColumns = await env.DB.prepare('PRAGMA table_info(pro_status_purchases)').all();
      expect(purchaseColumns.results.map((column) => column.name)).toContain('user_id');
      expect(purchaseColumns.results.find((column) => column.name === 'user_id').notnull).toBe(1);
      expect(await getProStatusPlans(env.DB, true)).toHaveLength(3);

      await env.DB.prepare('DELETE FROM pro_status_plans').run();
      expect(await getProStatusPlans(env.DB, true)).toEqual([]);
    } finally {
      await env.DB.prepare('DROP TABLE IF EXISTS pro_status_schema_migrations').run();
      await env.DB.prepare('DROP TABLE IF EXISTS pro_status_purchases').run();
      await env.DB.prepare('DROP TABLE IF EXISTS pro_status_subscriptions').run();
      await env.DB.prepare('DROP TABLE IF EXISTS pro_status_plans').run();
    }
  });
});
