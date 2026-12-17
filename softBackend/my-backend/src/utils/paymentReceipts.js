const PAYMENT_RECEIPT_COLUMNS = {
  amount_uzs: 'REAL',
  payment_method: 'TEXT',
  card_last4: 'TEXT',
  payment_request_id: 'TEXT',
  receipt_number: 'TEXT',
};

export async function ensurePaymentReceiptSchema(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      amount_usd REAL,
      stars_paid INTEGER,
      charge_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  const columns = await db.prepare('PRAGMA table_info(payments)').all();
  const existingColumns = new Set((columns.results || []).map(({ name }) => name));
  for (const [name, definition] of Object.entries(PAYMENT_RECEIPT_COLUMNS)) {
    if (existingColumns.has(name)) continue;
    await db.prepare(`ALTER TABLE payments ADD COLUMN ${name} ${definition}`).run();
    existingColumns.add(name);
  }
}
