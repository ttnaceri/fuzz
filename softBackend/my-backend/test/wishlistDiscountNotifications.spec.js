import { afterEach, describe, expect, it, vi } from 'vitest';
import { notifyWishlistDiscount } from '../src/utils/wishlistDiscountNotifications.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function createEnv(users, token = 'test-token') {
  const all = vi.fn().mockResolvedValue({ results: users });
  const bind = vi.fn(() => ({ all }));
  const prepare = vi.fn(() => ({ bind }));
  return {
    env: { BOT_TOKEN: token, DB: { prepare } },
    prepare,
    bind,
  };
}

describe('wishlist discount notifications', () => {
  it('sends a localized Telegram message with a game link to each wishlist recipient', async () => {
    const { env, prepare, bind } = createEnv([
      { telegram_id: '12345', language: 'en' },
      { telegram_id: '67890', language: 'uz' },
    ]);
    const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    const result = await notifyWishlistDiscount(env, { id: 'game-1', title: 'Test Game', discount: 25 });

    expect(result).toEqual({ sent: 2, failed: 0 });
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining('FROM user_wishlist'));
    expect(bind).toHaveBeenCalledWith('game-1');
    expect(fetch).toHaveBeenCalledTimes(2);
    const message = JSON.parse(fetch.mock.calls[0][1].body);
    expect(message.text).toContain('25% off Test Game');
    expect(message.reply_markup.inline_keyboard[0][0].url).toBe('https://fuzz-tau.vercel.app/game/game-1');
  });

  it('reports Telegram delivery failures without throwing', async () => {
    const { env } = createEnv([{ telegram_id: '12345', language: 'ru' }]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ok: false,
      description: 'blocked by user',
    }), { status: 403 })));

    await expect(notifyWishlistDiscount(env, { id: 'game-1', title: 'Test Game', discount: 25 }))
      .resolves.toEqual({ sent: 0, failed: 1 });
  });
});
