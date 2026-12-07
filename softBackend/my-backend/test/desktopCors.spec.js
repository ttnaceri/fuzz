import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

describe('desktop client CORS origin', () => {
  it('allows the packaged desktop app to call the API', async () => {
    const response = await SELF.fetch('https://fuzz.test/fuzz/api/auth/me', {
      method: 'OPTIONS',
      headers: {
        Origin: 'fuzz://app',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization',
      },
    });

    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('fuzz://app');
  });

  it('does not grant CORS access to an unrelated origin', async () => {
    const response = await SELF.fetch('https://fuzz.test/fuzz/api/auth/me', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://untrusted.example',
        'Access-Control-Request-Method': 'GET',
      },
    });

    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
