import { describe, expect, it } from 'vitest';
import { calculateProStatusRefund, PRO_STATUS_PLANS } from '../src/utils/proStatus.js';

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
