import { describe, expect, it } from 'vitest';
import adminApp from '../src/adminIndex.js';

function createCompanyDb({ companies = [], games = [] } = {}) {
  const statements = [];
  const db = {
    prepare(sql) {
      let args = [];
      return {
        bind(...values) {
          args = values;
          return this;
        },
        async first() {
          if (sql === 'SELECT id FROM companies WHERE id = ?') {
            return companies.find((company) => company.id === args[0]) || null;
          }
          return null;
        },
        async run() {
          statements.push({ sql, args });
          return { meta: { changes: 1 } };
        },
        sql,
        get args() {
          return args;
        },
      };
    },
    async batch(batchStatements) {
      for (const statement of batchStatements) {
        statements.push({ sql: statement.sql, args: statement.args });
        if (statement.sql.startsWith('UPDATE games SET company_id = NULL')) {
          games.forEach((game) => {
            if (game.company_id === statement.args[0]) game.company_id = null;
          });
        }
        if (statement.sql.startsWith('DELETE FROM companies')) {
          const index = companies.findIndex((company) => company.id === statement.args[0]);
          if (index >= 0) companies.splice(index, 1);
        }
      }
      return [];
    },
  };
  return { db, statements, companies, games };
}

describe('admin company deletion', () => {
  it('deletes the company and clears its references from games', async () => {
    const companyId = 'company-1';
    const state = createCompanyDb({
      companies: [{ id: companyId, name: 'Studio' }],
      games: [{ id: 'game-1', company_id: companyId }, { id: 'game-2', company_id: 'other' }],
    });

    const response = await adminApp.request(`/admin/companies/${companyId}`, {
      method: 'DELETE',
    }, { DB: state.db });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true });
    expect(state.companies).toEqual([]);
    expect(state.games.map((game) => game.company_id)).toEqual([null, 'other']);
    expect(state.statements).toHaveLength(2);
  });

  it('returns not found without changing game references for a missing company', async () => {
    const state = createCompanyDb({
      games: [{ id: 'game-1', company_id: 'missing' }],
    });

    const response = await adminApp.request('/admin/companies/missing', {
      method: 'DELETE',
    }, { DB: state.db });

    expect(response.status).toBe(404);
    expect(state.games[0].company_id).toBe('missing');
    expect(state.statements).toHaveLength(0);
  });

  it('reports a server error instead of an empty list when loading companies fails', async () => {
    const db = {
      prepare() {
        return {
          async all() { throw new Error('database unavailable'); },
        };
      },
    };
    const response = await adminApp.request('/admin/companies', {}, { DB: db });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Kompaniyalarni yuklab bo‘lmadi' });
  });
});
