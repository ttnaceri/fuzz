import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

describe('API route mounting', () => {
  it.each([
    ['GET', '/fuzz/api/admin/promocodes'],
    ['POST', '/fuzz/api/admin/promocodes'],
    ['POST', '/fuzz/api/auth/presence'],
    ['POST', '/fuzz/api/promocodes/validate'],
    ['GET', '/fuzz/api/console/users/suggestions?q=abc'],
    ['GET', '/fuzz/api/games/123456789/multiplayer/inventory/skins'],
    ['GET', '/fuzz/api/friends/requests'],
    ['POST', '/fuzz/api/friends/requests'],
    ['GET', '/fuzz/api/achievements'],
    ['GET', '/fuzz/api/addons/wishlist'],
    ['GET', '/fuzz/api/admin/seasons'],
    ['POST', '/fuzz/api/admin/ai/chat'],
    ['POST', '/fuzz/api/admin/ai/actions/example-action/confirm'],
    ['POST', '/fuzz/api/admin/ai/actions/example-action/cancel'],
    ['DELETE', '/fuzz/api/admin/multiplayer-backends/example-backend'],
    ['DELETE', '/fuzz/api/admin/bundles/example-bundle/games/example-game'],
    ['DELETE', '/fuzz/api/admin/users/example-user'],
    ['PATCH', '/fuzz/api/creator/notices/read-all'],
  ])('recognizes %s %s and enforces authentication', async (method, path) => {
    const response = await SELF.fetch(`https://fuzz.test${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });

    expect(response.status).toBe(401);
  });

  it('returns the public seasonal events list', async () => {
    const response = await SELF.fetch('https://fuzz.test/fuzz/api/seasons');

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ seasons: expect.any(Array) });
  });

  it('allows the reseller idempotency header in browser preflight requests', async () => {
    const response = await SELF.fetch('https://fuzz.test/fuzz/api/reseller/fund', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://fuzz-tau.vercel.app',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type,x-idempotency-key',
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://fuzz-tau.vercel.app');
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('X-Idempotency-Key');
  });
});
