import { describe, expect, it } from 'vitest';
import { isSecurityCooldownActive } from '../src/utils/securityCooldown.js';
import { requireSecurityCooldown } from '../src/userIndex.js';

describe('security cooldown', () => {
  const now = 1_000_000;

  it('does not restrict super admins', () => {
    expect(isSecurityCooldownActive({
      role: 'super_admin',
      security_restricted_until: now + 60_000,
    }, now)).toBe(false);
  });

  it('lets super admins through the purchase cooldown without querying restriction state', async () => {
    let queried = false;
    let continued = false;
    const context = {
      get: () => ({ id: 'admin-1', role: 'super_admin' }),
      env: {
        DB: {
          prepare() {
            queried = true;
            throw new Error('Super admin cooldown should not query the database');
          },
        },
      },
    };

    await requireSecurityCooldown(context, async () => {
      continued = true;
    });

    expect(continued).toBe(true);
    expect(queried).toBe(false);
  });

  it('continues restricting regular users and admins until expiry', () => {
    for (const role of ['user', 'admin']) {
      expect(isSecurityCooldownActive({
        role,
        security_restricted_until: now + 60_000,
      }, now)).toBe(true);
    }
  });

  it('allows users after the cooldown expires', () => {
    expect(isSecurityCooldownActive({
      role: 'user',
      security_restricted_until: now,
    }, now)).toBe(false);
  });
});
