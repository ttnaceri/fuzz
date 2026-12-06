import { describe, expect, it } from 'vitest';
import { getSessionTtlSeconds, SESSION_MODES } from '../src/qrAuth.js';

describe('authentication session modes', () => {
  it('supports all four explicit session modes', () => {
    expect(SESSION_MODES).toEqual(['my_device', 'fuzz_client', 'guest', 'single_use']);
  });

  it('keeps My Device and Fuzz Client sessions long-lived', () => {
    const tenYears = 60 * 60 * 24 * 365 * 10;

    expect(getSessionTtlSeconds('my_device')).toBe(tenYears);
    expect(getSessionTtlSeconds('fuzz_client')).toBe(tenYears);
  });

  it('limits Guest sessions to whole hours and at most 72 hours', () => {
    expect(getSessionTtlSeconds('guest', 12)).toBe(12 * 60 * 60);
    expect(getSessionTtlSeconds('guest', 100)).toBe(72 * 60 * 60);
    expect(getSessionTtlSeconds('guest', 0)).toBe(60 * 60);
    expect(getSessionTtlSeconds('guest', 1.8)).toBe(60 * 60);
  });

  it('automatically expires Single sessions after five minutes', () => {
    expect(getSessionTtlSeconds('single_use')).toBe(5 * 60);
  });
});
