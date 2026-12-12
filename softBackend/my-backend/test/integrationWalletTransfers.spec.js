import { describe, expect, it } from 'vitest';
import integrationApp from '../src/integrationIndex.js';
import { API_RESALE_CONTRACT_VERSION } from '../src/utils/apiResale.js';

const apiKey = `fz_live_${'a'.repeat(32)}`;
const owner = {
  id: 'sender-1',
  role: 'user',
  ban_reason: null,
  ban_expires_at: null,
  ban_previous_role: null,
  ban_previous_role_id: null,
  security_restricted_until: 0,
};
const recipient = {
  id: 'recipient-1',
  fuzz_login: 'receiver',
  role: 'user',
  ban_reason: null,
  ban_expires_at: null,
  ban_previous_role: null,
  ban_previous_role_id: null,
};

function createDb({ batchChanges = [1, 1, 1], replay = null, account = owner } = {}) {
  const state = { batchCalls: 0 };
  const db = {
    prepare(sql) {
      const statement = {
        sql,
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async run() {
          return { meta: { changes: 1 } };
        },
        async all() {
          if (sql.includes('PRAGMA table_info(api_keys)')) {
            return { results: [{ name: 'key_prefix' }, { name: 'owner_user_id' }] };
          }
          if (sql.includes('PRAGMA table_info(users)')) {
            return { results: [
              'id', 'auth_version', 'secure_secret', 'secure_enabled_at', 'ban_reason',
              'ban_expires_at', 'ban_previous_role', 'ban_previous_role_id',
            ].map((name) => ({ name })) };
          }
          return { results: [] };
        },
        async first() {
          if (sql.includes('FROM api_keys WHERE key_value = ?')) {
            return {
              id: 'api-key-1',
              permissions: '["wallet:transfer"]',
              expires_at: null,
              owner_user_id: account.id,
            };
          }
          if (sql.includes('FROM api_resale_contracts')) {
            return { contract_version: API_RESALE_CONTRACT_VERSION };
          }
          if (sql.includes('FROM api_resale_subscriptions')) {
            return { expires_at: new Date(Date.now() + 60_000).toISOString() };
          }
          if (sql.includes('FROM users WHERE id = ?')) return account;
          if (sql.includes('FROM users WHERE fuzz_login = ?')) return recipient;
          if (sql.includes('FROM api_wallet_transfers AS transfers')) return replay;
          return null;
        },
      };
      return statement;
    },
    async batch(statements) {
      state.batchCalls += 1;
      return statements.map((_, index) => ({ meta: { changes: batchChanges[index] ?? 0 } }));
    },
  };
  return { db, state };
}

async function postTransfer(db, body = { recipient: 'receiver', amount: 5 }) {
  return integrationApp.request('/wallet/transfers', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
      'X-Idempotency-Key': 'request-unique-001',
    },
    body: JSON.stringify(body),
  }, { DB: db });
}

describe('wallet resale API transfers', () => {
  it('debits and credits through one atomic batch for a valid transfer', async () => {
    const { db, state } = createDb();
    const response = await postTransfer(db);

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      recipient: 'receiver',
      amount: 5,
      idempotent_replay: false,
    });
    expect(state.batchCalls).toBe(1);
  });

  it('returns a previous result for an idempotent retry without moving funds again', async () => {
    const { db, state } = createDb({
      replay: { id: 'transfer-1', amount_usd: 5, fuzz_login: 'receiver' },
    });
    const response = await postTransfer(db);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      transfer_id: 'transfer-1',
      amount: 5,
      idempotent_replay: true,
    });
    expect(state.batchCalls).toBe(0);
  });

  it('rejects insufficient funds without creating a transfer', async () => {
    const { db, state } = createDb({ batchChanges: [0, 0, 0] });
    const response = await postTransfer(db);

    expect(response.status).toBe(402);
    expect(state.batchCalls).toBe(1);
  });

  it('rejects blocked API owners before processing a transfer', async () => {
    const { db, state } = createDb({ account: { ...owner, role: 'banned' } });
    const response = await postTransfer(db);

    expect(response.status).toBe(403);
    expect(state.batchCalls).toBe(0);
  });

  it('keeps cooldown restrictions for regular users', async () => {
    const { db, state } = createDb({
      account: { ...owner, security_restricted_until: Date.now() + 60_000 },
    });
    const response = await postTransfer(db);

    expect(response.status).toBe(423);
    expect(state.batchCalls).toBe(0);
  });

  it('allows super admins to transfer during the security cooldown', async () => {
    const { db, state } = createDb({
      account: {
        ...owner,
        role: 'super_admin',
        security_restricted_until: Date.now() + 60_000,
      },
    });
    const response = await postTransfer(db);

    expect(response.status).toBe(201);
    expect(state.batchCalls).toBe(1);
  });

  it('rejects amounts with more than two decimal places', async () => {
    const { db, state } = createDb();
    const response = await postTransfer(db, { recipient: 'receiver', amount: 1.001 });

    expect(response.status).toBe(400);
    expect(state.batchCalls).toBe(0);
  });
});
