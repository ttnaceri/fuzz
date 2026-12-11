import { describe, expect, it, vi } from 'vitest';
import { authorizeApiKey, hashApiKey } from '../src/utils/apiKeys.js';

const validKey = 'fz_live_0123456789abcdef0123456789abcdef';

function createDb(record) {
  const prepare = vi.fn((sql) => {
    if (sql.trimStart().startsWith('CREATE TABLE')) {
      return { run: vi.fn().mockResolvedValue({}) };
    }
    if (sql.trimStart().startsWith('ALTER TABLE')) {
      return { run: vi.fn().mockResolvedValue({}) };
    }
    if (sql === 'PRAGMA table_info(api_keys)') {
      return { all: vi.fn().mockResolvedValue({ results: [{ name: 'key_prefix' }] }) };
    }
    return {
      bind: vi.fn(() => ({ first: vi.fn().mockResolvedValue(record) })),
    };
  });
  return { prepare };
}

describe('authorizeApiKey', () => {
  it('rejects malformed keys without querying the database', async () => {
    const db = createDb(null);

    await expect(authorizeApiKey(db, 'not-a-key', 'catalog:read')).resolves.toMatchObject({
      ok: false,
      status: 401,
    });
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it('accepts a hashed, unexpired key with the required scope', async () => {
    const db = createDb({
      id: 'key-1',
      permissions: '["catalog:read"]',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    });
    const hash = await hashApiKey(validKey);

    await expect(authorizeApiKey(db, validKey, 'catalog:read')).resolves.toEqual({
      ok: true,
      keyId: 'key-1',
      ownerUserId: null,
    });
    const selectIndex = db.prepare.mock.calls.findIndex(([sql]) => sql.includes('key_value = ?'));
    expect(db.prepare.mock.results[selectIndex].value.bind).toHaveBeenCalledWith(hash);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('denies missing scopes and expired keys', async () => {
    const missingScopeDb = createDb({
      id: 'key-1',
      permissions: '["catalog:read"]',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    });
    const expiredKeyDb = createDb({
      id: 'key-2',
      permissions: '["catalog:read"]',
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    });

    await expect(authorizeApiKey(missingScopeDb, validKey, 'promocodes:validate')).resolves.toMatchObject({
      ok: false,
      status: 403,
    });
    await expect(authorizeApiKey(expiredKeyDb, validKey, 'catalog:read')).resolves.toMatchObject({
      ok: false,
      status: 401,
    });
  });
});
