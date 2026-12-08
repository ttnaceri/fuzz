import { describe, expect, it } from 'vitest';
import { formatPurchaseHistory } from '../src/utils/consoleCommands.js';

describe('console purchase history', () => {
  it('reports an empty purchase history clearly', () => {
    expect(formatPurchaseHistory([])).toBe('Xaridlar tarixi bo‘sh.');
  });

  it('formats up to five recent payments with amount and Stars count', () => {
    const payments = Array.from({ length: 6 }, (_, index) => ({
      amount_usd: index + 1,
      stars_paid: index === 0 ? 25 : 0,
      created_at: `2026-12-0${index + 1}T00:00:00.000Z`,
    }));

    const output = formatPurchaseHistory(payments);

    expect(output).toContain('So‘nggi 5 ta xarid:');
    expect(output).toContain('2026-12-01 — $1.00 · 25 ⭐');
    expect(output).toContain('2026-12-05 — $5.00');
    expect(output).not.toContain('2026-12-06');
  });
});
