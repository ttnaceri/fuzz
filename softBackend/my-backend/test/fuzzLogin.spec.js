import { describe, expect, it } from 'vitest';
import {
  ensureFuzzLoginSchema,
  isValidFuzzLogin,
} from '../src/utils/fuzzLogin.js';

function createDb(initialColumns) {
  const columns = [...initialColumns];
  const statements = [];
  const db = {
    prepare(sql) {
      const statement = {
        async run() {
          statements.push(sql);
          if (sql.includes('ALTER TABLE users ADD COLUMN fuzz_login')) columns.push('fuzz_login');
          return { meta: { changes: 1 } };
        },
        async all() {
          if (sql.includes('PRAGMA table_info(users)')) {
            return { results: columns.map((name) => ({ name })) };
          }
          return { results: [] };
        },
      };
      return statement;
    },
  };
  return { db, statements, columns };
}

describe('Fuzz Login schema and validation', () => {
  it('adds the Fuzz Login column, removes the old ID and username index, and creates a case-insensitive unique index', async () => {
    const { db, statements, columns } = createDb(['id', 'username', 'fuzz_id']);

    await ensureFuzzLoginSchema(db);

    expect(columns).toContain('fuzz_login');
    expect(statements).toContain('DROP INDEX IF EXISTS idx_users_username_lower');
    expect(statements).toContain('DROP INDEX IF EXISTS idx_users_fuzz_id');
    expect(statements).toContain('ALTER TABLE users DROP COLUMN fuzz_id');
    expect(statements.some((sql) => sql.includes('CREATE UNIQUE INDEX') && sql.includes('lower(fuzz_login)'))).toBe(true);
  });

  it('leaves the removed numeric ID column alone when it is already absent', async () => {
    const { db, statements } = createDb(['id', 'username', 'fuzz_login']);

    await ensureFuzzLoginSchema(db);

    expect(statements.some((sql) => sql.includes('DROP COLUMN fuzz_id'))).toBe(false);
    expect(statements.some((sql) => sql.includes('ALTER TABLE users ADD COLUMN fuzz_login'))).toBe(false);
  });

  it('accepts case-insensitive alphanumeric logins with underscores within the size limits', () => {
    expect(isValidFuzzLogin('Player_01')).toBe(true);
    expect(isValidFuzzLogin('abc')).toBe(true);
    expect(isValidFuzzLogin('a'.repeat(24))).toBe(true);
    expect(isValidFuzzLogin('ab')).toBe(false);
    expect(isValidFuzzLogin('a'.repeat(25))).toBe(false);
    expect(isValidFuzzLogin('name with spaces')).toBe(false);
    expect(isValidFuzzLogin('login.')).toBe(false);
  });
});
