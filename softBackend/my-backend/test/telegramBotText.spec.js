import { describe, expect, it } from 'vitest';
import {
  formatTelegramCurrency,
  resolveTelegramLanguage,
  telegramBotText,
} from '../src/utils/telegramBotText.js';

describe('Telegram bot text helpers', () => {
  it('prefers the saved Fuzz language and falls back to Telegram language', () => {
    expect(resolveTelegramLanguage('ru', 'en-US')).toBe('ru');
    expect(resolveTelegramLanguage(null, 'en-US')).toBe('en');
    expect(resolveTelegramLanguage(null, 'fr')).toBe('uz');
  });

  it('formats localized command text and currency amounts', () => {
    expect(telegramBotText('en', 'topupReady', { stars: 50, amount: '5.00' }))
      .toContain('50⭐');
    expect(formatTelegramCurrency(5, 'USD', 'en')).toContain('5.00');
  });
});
