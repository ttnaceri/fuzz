import { describe, expect, it } from 'vitest';
import adminApp from '../src/adminIndex.js';
import { getAdminPermission } from '../src/middleware/auth.js';

function createDb(changes = 1, failure = null) {
  const calls = [];
  const db = {
    prepare(sql) {
      let args = [];
      return {
        bind(...values) {
          args = values;
          return this;
        },
        async run() {
          calls.push({ sql, args });
          if (failure) throw failure;
          return { meta: { changes } };
        },
        async all() {
          if (sql === 'PRAGMA table_info(multiplayer_backends)') {
            return { results: [{ name: 'backend_url' }] };
          }
          return { results: [] };
        },
      };
    },
  };
  return { db, calls };
}

describe('admin multiplayer backend management', () => {
  it('updates a backend URL after normalizing it', async () => {
    const { db, calls } = createDb();
    const response = await adminApp.request('/admin/multiplayer-backends/backend-1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backend_url: 'https://game.example/api/' }),
    }, { DB: db });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      backend_url: 'https://game.example/api',
    });
    expect(calls.at(-1).sql.replace(/\s+/g, ' ').trim())
      .toBe('UPDATE multiplayer_backends SET backend_url = ? WHERE id = ?');
    expect(calls.at(-1).args).toEqual(['https://game.example/api', 'backend-1']);
  });

  it('deletes the selected backend configuration', async () => {
    const { db, calls } = createDb();
    const response = await adminApp.request('/admin/multiplayer-backends/backend-1', {
      method: 'DELETE',
    }, { DB: db });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(calls.at(-1)).toEqual({
      sql: 'DELETE FROM multiplayer_backends WHERE id = ?',
      args: ['backend-1'],
    });
  });

  it('returns not found when the requested backend does not exist', async () => {
    const { db } = createDb(0);
    const response = await adminApp.request('/admin/multiplayer-backends/missing', {
      method: 'DELETE',
    }, { DB: db });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Multiplayer backend topilmadi' });
  });

  it('requires manage_backend permission for update and delete routes', () => {
    expect(getAdminPermission('/fuzz/api/admin/multiplayer-backends/backend-1', 'PUT'))
      .toEqual(['manage_backend']);
    expect(getAdminPermission('/fuzz/api/admin/multiplayer-backends/backend-1', 'DELETE'))
      .toEqual(['manage_backend']);
  });
});
