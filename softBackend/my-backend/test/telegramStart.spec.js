import { createExecutionContext } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Telegram /start message', () => {
  it('welcomes the Telegram nickname and displays a copyable ID without an app button', async () => {
    const sendMessage = vi.fn(async () => ({ json: async () => ({ ok: true }) }));
    vi.stubGlobal('fetch', sendMessage);

    const response = await worker.fetch(
      new Request('https://fuzz.test/fuzz/telegram/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'test-webhook-secret',
        },
        body: JSON.stringify({
          message: {
            chat: { id: 123456789 },
            from: { first_name: 'Alice', username: 'alice<&' },
            text: '/start',
          },
        }),
      }),
      { BOT_TOKEN: 'test-bot-token', TELEGRAM_WEBHOOK_SECRET: 'test-webhook-secret' },
      createExecutionContext(),
    );

    expect(response.status).toBe(200);
    const telegramRequest = JSON.parse(sendMessage.mock.calls[0][1].body);
    expect(telegramRequest.parse_mode).toBe('HTML');
    expect(telegramRequest.text).toContain('Salom, @alice&lt;&amp;!');
    expect(telegramRequest.text).toContain('Fuzz App botiga xush kelibsiz.');
    expect(telegramRequest.text).toContain('Sizning ID: <code>123456789</code>');
    expect(telegramRequest.text).toContain('Bizni tanlaganingiz uchun rahmat.');
    expect(telegramRequest.reply_markup).toBeUndefined();
  });
});
