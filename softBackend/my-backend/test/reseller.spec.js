import { describe, expect, it } from 'vitest';
import {
  centsToUsd,
  createResellerApiKey,
  hashResellerApiKey,
  ResellerProviderAdapter,
  ResellerProviderUnavailableError,
  toUsdCents,
} from '../src/utils/reseller.js';

describe('reseller financial helpers', () => {
  it('converts only finite USD amounts with cent precision inside the configured limits', () => {
    expect(toUsdCents('1.25')).toBe(125);
    expect(toUsdCents(1.001)).toBeNull();
    expect(toUsdCents(-1)).toBeNull();
    expect(toUsdCents(100_001)).toBeNull();
    expect(centsToUsd(125)).toBe(1.25);
  });

  it('creates opaque API keys and stores only a deterministic hash', async () => {
    const key = createResellerApiKey();
    expect(key).toMatch(/^fz_reseller_live_[0-9a-f]{64}$/);
    expect(await hashResellerApiKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashResellerApiKey(key)).toBe(await hashResellerApiKey(key));
  });

  it('does not simulate successful orders while the real provider is unavailable', async () => {
    const provider = new ResellerProviderAdapter({});
    expect(provider.isConfigured()).toBe(false);
    await expect(provider.submitOrder({ id: 'order-1' })).rejects.toBeInstanceOf(ResellerProviderUnavailableError);
  });
});
