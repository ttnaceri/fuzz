import { describe, expect, it } from 'vitest';
import { getTargetUserManageError } from '../adminIndex.js';
import {
  banUser,
  decryptFuzzSecureSecret,
  encryptFuzzSecureSecret,
  generateFuzzSecureCode,
  generateFuzzSecureSecret,
  restoreExpiredUserBan,
  unbanUser,
  verifyFuzzSecureCode,
} from './fuzzSecure.js';

describe('Fuzz Secure', () => {
  it('generates the RFC 6238 SHA-1 TOTP vector and accepts only six digits', async () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const code = await generateFuzzSecureCode(secret, 59_000);

    expect(code).toBe('287082');
    expect(await verifyFuzzSecureCode(secret, code, 59_000)).toBe(true);
    expect(await verifyFuzzSecureCode(secret, '94287082', 59_000)).toBe(false);
  });

  it('generates a base32 secret and encrypts it with authenticated encryption', async () => {
    const secret = generateFuzzSecureSecret();
    const env = { JWT_SECRET: 'test-secret-with-enough-entropy-for-unit-tests' };
    const encrypted = await encryptFuzzSecureSecret(secret, env);

    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(encrypted).not.toContain(secret);
    expect(await decryptFuzzSecureSecret(encrypted, env)).toBe(secret);
    const [iv, ciphertext] = encrypted.split('.');
    const replacement = ciphertext[0] === 'A' ? 'B' : 'A';
    await expect(decryptFuzzSecureSecret(`${iv}.${replacement}${ciphertext.slice(1)}`, env)).rejects.toThrow();
  });

  it('restores a custom role when a temporary ban expires', async () => {
    let updates;
    const user = {
      id: 'target',
      role: 'banned',
      role_id: null,
      ban_previous_role: 'user',
      ban_previous_role_id: 'custom-role',
      ban_expires_at: 100,
    };
    const db = {
      prepare(sql) {
        return {
          bind(...values) {
            return { sql, values };
          },
        };
      },
      async batch(statements) {
        updates = statements;
        return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
      },
    };

    const restored = await restoreExpiredUserBan(db, user);

    expect(restored.role).toBe('user');
    expect(restored.role_id).toBe('custom-role');
    expect(updates[0].values).toEqual(['target', expect.any(Number)]);
    expect(updates[0].sql).toContain('role_id = ban_previous_role_id');
    expect(updates[1].sql).toContain('UPDATE user_ban_history SET unbanned_at');
  });

  it('preserves the original custom role when banning a user', async () => {
    let updates;
    const db = {
      prepare(sql) {
        return {
          bind(...values) {
            return {
              first: async () => ({ role: 'user', role_id: 'custom-role' }),
              sql,
              values,
            };
          },
        };
      },
      async batch(statements) {
        updates = statements;
        return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
      },
    };

    expect(await banUser(db, 'target', { reason: 'Policy violation', expiresAt: null })).toBe(true);
    expect(updates[0].values).toEqual(['user', 'custom-role', 'Policy violation', null, 'target']);
    expect(updates[1].sql).toContain('INSERT INTO user_ban_history');
  });

  it('records when a manually removed ban ends', async () => {
    let updates;
    const db = {
      prepare(sql) {
        return {
          bind(...values) {
            return {
              first: async () => ({ role: 'banned' }),
              sql,
              values,
            };
          },
        };
      },
      async batch(statements) {
        updates = statements;
        return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
      },
    };

    expect(await unbanUser(db, 'target')).toBe(true);
    expect(updates[1].sql).toContain('UPDATE user_ban_history SET unbanned_at');
    expect(updates[1].values).toEqual([expect.any(Number), 'target']);
  });

  it('does not let admins manage a banned account whose previous role was super admin', async () => {
    const error = await getTargetUserManageError(
      {},
      { id: 'admin', role: 'admin', permissions: [] },
      { id: 'target', role: 'banned', ban_previous_role: 'super_admin' },
    );

    expect(error).toContain('super admin');
  });

  it('checks a banned user’s previous custom-role permissions', async () => {
    const db = {
      prepare() {
        return {
          bind() {
            return {
              first: async () => ({ permissions: '["manage_users","manage_roles"]' }),
            };
          },
        };
      },
    };
    const error = await getTargetUserManageError(
      db,
      { id: 'operator', role: 'user', permissions: ['manage_users'] },
      {
        id: 'target',
        role: 'banned',
        ban_previous_role: 'user',
        ban_previous_role_id: 'privileged-role',
      },
    );

    expect(error).toContain('Ruxsatlari');
  });
});
