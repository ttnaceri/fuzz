import { describe, expect, it } from 'vitest';
import {
  ensureFuzzIdSchema,
  canUpdateFuzzId,
  generateNumericFuzzId,
  generateUniqueFuzzId,
} from '../src/utils/fuzzId.js';

function createDb(users) {
  const columns = ['id', 'username'];
  const statements = [];
  const db = {
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async run() {
          statements.push({ sql, args: this.args });
          if (sql.includes('ALTER TABLE users ADD COLUMN fuzz_id')) columns.push('fuzz_id');
          if (sql.includes('UPDATE users SET fuzz_id')) {
            const [fuzzId, id] = this.args;
            const user = users.find((row) => row.id === id);
            if (user) user.fuzz_id = fuzzId;
          }
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes('SELECT id FROM users WHERE fuzz_id')) {
            return users.find((user) => user.fuzz_id === this.args[0]) || null;
          }
          return null;
        },
        async all() {
          if (sql.includes('PRAGMA table_info(users)')) {
            return { results: columns.map((name) => ({ name })) };
          }
          if (sql.includes('SELECT id, fuzz_id FROM users')) {
            return { results: users.map((user) => ({ ...user })) };
          }
          return { results: [] };
        },
      };
      return statement;
    },
  };
  return { db, statements };
}

describe('numeric public Fuzz IDs', () => {
  it('creates exactly nine-digit numeric IDs', () => {
    expect(generateNumericFuzzId()).toMatch(/^\d{9}$/);
  });

  it('replaces legacy IDs and duplicate numeric IDs with unique numeric IDs', async () => {
    const users = [
      { id: 'one', fuzz_id: 'old-abc' },
      { id: 'two', fuzz_id: '123456789' },
      { id: 'three', fuzz_id: '123456789' },
      { id: 'four', fuzz_id: null },
    ];
    const { db, statements } = createDb(users);

    await ensureFuzzIdSchema(db);

    const ids = users.map((user) => user.fuzz_id);
    expect(ids.every((id) => /^\d{9}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(users.length);
    expect(statements.some(({ sql }) => sql.includes('CREATE UNIQUE INDEX'))).toBe(true);
  });

  it('allocates an unused numeric ID', async () => {
    const users = [{ id: 'one', fuzz_id: '123456789' }];
    const { db } = createDb(users);

    const id = await generateUniqueFuzzId(db);

    expect(id).toMatch(/^\d{9}$/);
    expect(id).not.toBe(users[0].fuzz_id);
  });

  it('only lets a super admin change an existing Fuzz ID', () => {
    expect(canUpdateFuzzId('admin', '123456789', '987654321')).toBe(false);
    expect(canUpdateFuzzId('admin', '123456789', '123456789')).toBe(true);
    expect(canUpdateFuzzId('super_admin', '123456789', '987654321')).toBe(true);
  });
});
