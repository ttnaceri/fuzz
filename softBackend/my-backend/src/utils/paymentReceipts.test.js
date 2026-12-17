import { describe, expect, it } from 'vitest';
import { ensurePaymentReceiptSchema } from './paymentReceipts.js';

function createDb(initialColumns) {
  const columns = new Set(initialColumns);
  const alterations = [];
  return {
    alterations,
    prepare(sql) {
      return {
        async run() {
          const match = sql.match(/ALTER TABLE payments ADD COLUMN (\w+)/);
          if (match) {
            alterations.push(match[1]);
            columns.add(match[1]);
          }
          return {};
        },
        async all() {
          if (sql === 'PRAGMA table_info(payments)') {
            return { results: [...columns].map((name) => ({ name })) };
          }
          return { results: [] };
        },
      };
    },
  };
}

describe('payment receipt schema migration', () => {
  it('adds receipt columns to an existing payments table', async () => {
    const db = createDb(['id', 'user_id', 'amount_usd', 'stars_paid', 'created_at']);

    await ensurePaymentReceiptSchema(db);

    expect(db.alterations).toEqual([
      'amount_uzs',
      'payment_method',
      'card_last4',
      'payment_request_id',
      'receipt_number',
    ]);
  });

  it('does not add already-present receipt columns again', async () => {
    const db = createDb([
      'id', 'user_id', 'amount_usd', 'stars_paid', 'created_at',
      'amount_uzs', 'payment_method', 'card_last4', 'payment_request_id', 'receipt_number',
    ]);

    await ensurePaymentReceiptSchema(db);

    expect(db.alterations).toEqual([]);
  });
});
