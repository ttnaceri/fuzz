import { describe, expect, it } from 'vitest';
import { normalizeTelegramSubscription } from '../src/utils/telegramSubscriptions.js';

describe('Telegram subscription validation', () => {
  it('accepts a Telegram chat ID, HTTPS invite link, and subscription type', () => {
    expect(normalizeTelegramSubscription({
      title: 'Fuzz News',
      chatId: '-1001234567890',
      inviteUrl: 'https://t.me/fuzz_news',
      subscriptionType: 'mandatory',
    })).toEqual({
      value: {
        title: 'Fuzz News',
        chatId: '-1001234567890',
        inviteUrl: 'https://t.me/fuzz_news',
        subscriptionType: 'mandatory',
      },
    });
  });

  it('rejects non-Telegram invite links and unsupported subscription types', () => {
    expect(normalizeTelegramSubscription({
      title: 'Fuzz News',
      chatId: '@fuzz_news',
      inviteUrl: 'https://example.com/fuzz',
      subscriptionType: 'mandatory',
    }).error).toContain('https://t.me/');
    expect(normalizeTelegramSubscription({
      title: 'Fuzz News',
      chatId: '@fuzz_news',
      inviteUrl: 'https://t.me/fuzz_news',
      subscriptionType: 'forced',
    }).error).toContain('optional');
  });
});