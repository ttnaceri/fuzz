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
  ])('recognizes %s %s and enforces authentication', async (method, path) => {
    const response = await SELF.fetch(`https://fuzz.test${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });

    expect(response.status).toBe(401);
  });
});
