import { describe, expect, it } from 'vitest';
import adminApp from '../src/adminIndex.js';

function createPromoDb({ insertError = null } = {}) {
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
          if (sql.includes('INSERT INTO promo_codes_v2') && insertError) throw insertError;
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes('SELECT migration_key')) return null;
          if (sql.includes('SELECT id FROM promo_codes_v2')) return null;
          return null;
        },
        async all() {
          if (sql.includes('PRAGMA table_info(promo_codes_v2)')) {
            return { results: [{ name: 'has_date_expiry' }, { name: 'max_redemptions' }] };
          }
          return { results: [] };
        },
      };
      return statement;
    },
  };
  return { db, statements };
}

async function createPromo(db, payload) {
  return adminApp.request('/admin/promocodes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, { DB: db });
}

describe('admin promo code creation', () => {
  it('creates a wallet promo with a usage limit and no expiration date', async () => {
    const { db, statements } = createPromoDb();

    const response = await createPromo(db, {
      code: 'WALLET10',
      credit_amount: 10,
      discount_percent: null,
      expires_at: null,
      max_redemptions: 20,
    });

    expect(response.status).toBe(201);
    const insert = statements.find(({ sql }) => sql.includes('INSERT INTO promo_codes_v2'));
    expect(insert.args.slice(1, 6)).toEqual(['WALLET10', null, 10, 'all_games', null]);
    expect(insert.args[7]).toBe(0);
    expect(insert.args[8]).toBe(20);
  });

  it('accepts valid two-decimal wallet amounts despite floating-point representation', async () => {
    const { db, statements } = createPromoDb();

    const response = await createPromo(db, {
      code: 'ODDPRICE',
      credit_amount: 0.29,
      expires_at: null,
      max_redemptions: 1,
    });

    expect(response.status).toBe(201);
    const insert = statements.find(({ sql }) => sql.includes('INSERT INTO promo_codes_v2'));
    expect(insert.args[3]).toBe(0.29);
  });

  it('rejects wallet amounts with more than two decimal places', async () => {
    const { db, statements } = createPromoDb();

    const response = await createPromo(db, {
      code: 'BADPRICE',
      credit_amount: 0.291,
      expires_at: null,
      max_redemptions: 1,
    });

    expect(response.status).toBe(400);
    expect(statements.some(({ sql }) => sql.includes('INSERT INTO promo_codes_v2'))).toBe(false);
  });

  it('returns a conflict when concurrent requests create the same promo code', async () => {
    const { db } = createPromoDb({ insertError: new Error('UNIQUE constraint failed: promo_codes_v2.code') });

    const response = await createPromo(db, {
      code: 'DUPLICATE',
      credit_amount: 10,
      expires_at: null,
      max_redemptions: 20,
    });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: 'Bu promokod allaqachon mavjud' });
  });
});
