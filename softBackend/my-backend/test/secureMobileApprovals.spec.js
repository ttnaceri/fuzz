import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import worker from '../src/index.js';
import secureMobileApprovals from '../src/secureMobileApprovals.js';
import { createToken } from '../src/utils/jwt.js';
import { hashOpaqueToken } from '../src/utils/oneTimeTokens.js';

const JWT_SECRET = 'secure-mobile-approval-test-secret';
const USER_ID = 'mobile-approval-user';
const CHALLENGE_ID = 'mobile-approval-challenge';

function createDb() {
  const statements = [];
  const challenge = {
    id: CHALLENGE_ID,
    user_id: USER_ID,
    purpose: 'enroll',
    pending_secret: 'encrypted-pending-secret',
    used_at: null,
    expires_at: Date.now() + 60_000,
  };
  const user = { role: 'user', secure_secret: null };
  let approval;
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
          statements.push({ sql, args: this.args });
          if (sql.includes('INSERT INTO fuzz_secure_mobile_approvals')) {
            approval = {
              id: this.args[0],
              status: 'pending',
              request_token_hash: this.args[3],
              desktop_info: this.args[4],
              created_at: this.args[5],
              expires_at: this.args[6],
            };
          }
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes('FROM fuzz_secure_challenges')) return challenge;
          if (sql.includes('SELECT role, secure_secret FROM users')) return user;
          if (sql.includes('FROM fuzz_secure_mobile_approvals')) {
            if (sql.includes('challenge_id')) return null;
            if (sql.includes('request_token_hash')) {
              return approval?.request_token_hash === this.args[0] ? approval : null;
            }
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
      };
      return statement;
    },
  };
  return { db, statements, challenge, user, getApproval: () => approval };
}

async function post(path, body, env) {
  return secureMobileApprovals.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, env);
}

describe('Fuzz Secure mobile approval requests', () => {
  it('creates a short-lived request tied to the pending enrollment and exposes status only by its secret token', async () => {
    const state = createDb();
    const setupToken = await createToken({
      sub: USER_ID,
      purpose: 'fuzz_secure_setup',
      challengeId: CHALLENGE_ID,
    }, { JWT_SECRET }, 60);
    const env = { DB: state.db, JWT_SECRET };

    const response = await post('/start', {
      setupToken,
      desktopInfo: {
        name: 'Fuzz Desktop',
        platform: 'Windows',
        userAgent: 'Desktop browser',
      },
    }, env);
    const request = await response.json();

    expect(response.status).toBe(200);
    expect(request).toMatchObject({
      requestId: expect.any(String),
      requestToken: expect.any(String),
      pushNotification: { status: 'not_configured' },
    });
    expect(state.getApproval().request_token_hash).toBe(await hashOpaqueToken(request.requestToken));
    expect(JSON.parse(state.getApproval().desktop_info)).toMatchObject({
      name: 'Fuzz Desktop',
      platform: 'Windows',
    });

    const status = await post('/status', { requestToken: request.requestToken }, env);
    expect(await status.json()).toMatchObject({ status: 'pending' });

    const wrongToken = await post('/status', { requestToken: 'not-the-request-token' }, env);
    expect(await wrongToken.json()).toMatchObject({ status: 'expired' });
  });

  it('rejects setup tokens that do not identify a live enrollment challenge', async () => {
    const state = createDb();
    const response = await post('/start', {
      setupToken: 'invalid',
      desktopInfo: { name: 'Fuzz Desktop' },
    }, { DB: state.db, JWT_SECRET });

    expect(response.status).toBe(410);
    expect(state.statements.some(({ sql }) => sql.includes('INSERT INTO fuzz_secure_mobile_approvals'))).toBe(false);
  });

  it('requires an authenticated mobile session to retrieve approval requests', async () => {
    const state = createDb();
    const response = await secureMobileApprovals.request('/pending', {
      method: 'GET',
    }, { DB: state.db, JWT_SECRET });

    expect(response.status).toBe(401);
  });

  it('mounts the protected mobile approval API under the public backend route', async () => {
    const context = createExecutionContext();
    const response = await worker.fetch(new Request(
      'https://fuzz.test/fuzz/api/auth/secure/mobile-approvals/pending',
    ), { JWT_SECRET }, context);
    await waitOnExecutionContext(context);

    expect(response.status).toBe(401);
  });
});
