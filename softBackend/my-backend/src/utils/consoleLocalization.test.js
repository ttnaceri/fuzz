import { describe, expect, it } from 'vitest';
import {
  getConsoleLocale,
  getConsoleMessages,
  localizeGiftError,
} from './consoleLocalization.js';
import { formatPurchaseHistory } from './consoleCommands.js';

describe('console localization', () => {
  it('uses a supported selected language and safely falls back to the stored language', () => {
    expect(getConsoleLocale('ru', 'uz')).toBe('ru');
    expect(getConsoleLocale('unsupported', 'en')).toBe('en');
    expect(getConsoleLocale('unsupported', 'invalid')).toBe('uz');
    expect(getConsoleMessages('en').status).toContain('Account status');
  });

  it('formats purchase history in the selected language', () => {
    expect(formatPurchaseHistory([], 'ru')).toBe('История покупок пуста.');
    const output = formatPurchaseHistory([{
      amount_usd: 2,
      stars_paid: 10,
      created_at: '2026-12-01T00:00:00.000Z',
    }], 'en');

    expect(output).toContain('Recent purchases (1):');
    expect(output).toContain('2026-12-01 — $2.00 · 10 ⭐');
  });

  it('does not expose an unknown backend gift error as a successful response', () => {
    expect(localizeGiftError('unexpected internal detail', 'en')).toBe('Could not complete the gift command.');
  });
});
