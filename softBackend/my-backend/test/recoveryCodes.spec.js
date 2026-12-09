import { describe, expect, it } from 'vitest';
import { createRecoveryCodes, hashRecoveryCode } from '../src/utils/recoveryCodes.js';

describe('Fuzz Secure recovery codes', () => {
  it('creates ten fixed-format codes and hashes normalized input', async () => {
    const codes = createRecoveryCodes();

    expect(codes).toHaveLength(10);
    expect(codes.every((code) => /^[A-Z2-7]{6}(?:-[A-Z2-7]{6}){3}$/.test(code))).toBe(true);
    expect(new Set(codes).size).toBe(codes.length);
    await expect(hashRecoveryCode(codes[0])).resolves.toBe(
      await hashRecoveryCode(codes[0].replace(/-/g, '').toLowerCase()),
    );
  });
});
