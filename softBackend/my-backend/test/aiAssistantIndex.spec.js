import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import assistantApp from '../src/aiAssistantIndex.js';

function createAuthorizedApp(user, env) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('user', user);
    await next();
  });
  app.route('/', assistantApp);
  app.testEnv = env;
  return app;
}

function makeToolCallingAi(toolName, argumentsValue) {
  let sentToolCall = false;
  return {
    requests: [],
    async run(model, input) {
      this.requests.push({ model, input });
      if (!sentToolCall) {
        sentToolCall = true;
        return {
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                id: 'call-1',
                type: 'function',
                function: { name: toolName, arguments: JSON.stringify(argumentsValue) },
              }],
            },
          }],
        };
      }
      return {
        choices: [{
          message: { role: 'assistant', content: 'Taklif tayyor. Tasdiqlashni kutmoqda.' },
        }],
      };
    },
  };
}

function createDb(users = [], action = null, batchChanges = [1, 2, 1], dailyUsage = { requests: 1 }) {
  const calls = [];
  const db = {
    prepare(sql) {
      let args = [];
      const statement = {
        sql,
        args,
        bind(...values) {
          args = values;
          this.args = values;
          return this;
        },
        async run() {
          calls.push({ sql, args });
          return { meta: { changes: 1 } };
        },
        async all() {
          calls.push({ sql, args });
          if (/lower\(trim\(COALESCE\(username/i.test(sql)) {
            return {
              results: users
                .filter(({ username }) => String(username || '').trim().toLowerCase() === args[0])
                .slice(0, 2),
            };
          }
          if (/lower\(COALESCE\(fuzz_login/i.test(sql) && /LIKE \?/i.test(sql)) {
            return {
              results: users
                .filter(({ fuzz_login }) => String(fuzz_login || '').toLowerCase().startsWith(args[0].slice(0, -1)))
                .slice(0, args[1]),
            };
          }
          return { results: users };
        },
        async first() {
          calls.push({ sql, args });
          if (/admin_ai_daily_usage/i.test(sql)) return dailyUsage;
          if (/FROM users/i.test(sql) && /lower\(trim\(COALESCE\(fuzz_login/i.test(sql)) {
            return users.find(
              ({ fuzz_login }) => String(fuzz_login || '').trim().toLowerCase() === args[0],
            ) || null;
          }
          return action;
        },
      };
      return statement;
    },
    async batch(statements) {
      calls.push(...statements.map(({ sql, args }) => ({ sql, args })));
      return statements.map((_, index) => ({
        meta: { changes: batchChanges[index] ?? 0 },
      }));
    },
  };
  return { db, calls };
}

const admin = { id: 'admin-1', role: 'super_admin' };

describe('Fuzz AI admin actions', () => {
  it('stops at the server-side daily request cap before calling Workers AI', async () => {
    const { db, calls } = createDb([], null, undefined, null);
    const ai = { run: async () => { throw new Error('AI should not run'); } };
    const app = createAuthorizedApp(admin, { DB: db, AI: ai });
    const response = await app.request('/admin/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Salom' }] }),
    }, app.testEnv);

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: 'AI_DAILY_LIMIT', limit: 10_000 });
    expect(calls.find(({ sql }) => /INSERT INTO admin_ai_daily_usage/i.test(sql)).args).toContain(10_000);
  });

  it('rejects users without AI permission before calling Workers AI', async () => {
    const ai = { run: async () => { throw new Error('AI should not run'); } };
    const app = createAuthorizedApp({ id: 'user-1', role: 'user', permissions: [] }, { AI: ai });
    const response = await app.request('/admin/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Show users' }] }),
    }, app.testEnv);

    expect(response.status).toBe(403);
  });

  it('allows custom roles with use_ai while withholding wallet tools', async () => {
    const { db } = createDb();
    const ai = {
      requests: [],
      async run(_model, input) {
        this.requests.push(input);
        return {
          choices: [{
            message: { role: 'assistant', content: 'Salom, qanday yordam bera olaman?' },
          }],
        };
      },
    };
    const app = createAuthorizedApp(
      { id: 'user-2', role: 'user', permissions: ['use_ai'] },
      { DB: db, AI: ai },
    );
    const response = await app.request('/admin/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Salom' }] }),
    }, app.testEnv);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      message: 'Salom, qanday yordam bera olaman?',
    });
    expect(ai.requests[0].tools.map((tool) => tool.function.name)).not.toContain('prepare_wallet_credit');
  });

  it('allows built-in admins to use AI without granting wallet tools', async () => {
    const { db } = createDb();
    const ai = {
      requests: [],
      async run(_model, input) {
        this.requests.push(input);
        return {
          choices: [{
            message: { role: 'assistant', content: 'Salom, qanday yordam bera olaman?' },
          }],
        };
      },
    };
    const app = createAuthorizedApp({ id: 'admin-2', role: 'admin' }, { DB: db, AI: ai });
    const response = await app.request('/admin/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Salom' }] }),
    }, app.testEnv);

    expect(response.status).toBe(200);
    expect(ai.requests[0].tools.map((tool) => tool.function.name)).not.toContain('prepare_wallet_credit');
  });

  it('keeps wallet confirmation restricted to super admins', async () => {
    const { db } = createDb([], {
      id: 'action-1',
      actor_user_id: 'user-2',
      action_type: 'wallet_credit',
      payload_json: '{}',
      status: 'pending',
      expires_at: Date.now() + 60_000,
    });
    const app = createAuthorizedApp(
      { id: 'user-2', role: 'user', permissions: ['use_ai'] },
      { DB: db },
    );
    const response = await app.request('/admin/ai/actions/action-1/confirm', {
      method: 'POST',
    }, app.testEnv);

    expect(response.status).toBe(403);
  });

  it('creates a $2-per-user proposal without changing any balances', async () => {
    const { db, calls } = createDb([
      { id: 'user-1', fuzz_login: 'racer', username: 'Racer' },
      { id: 'user-2', fuzz_login: 'raven', username: 'Raven' },
    ]);
    const ai = makeToolCallingAi(
      'prepare_wallet_credit',
      { prefix: 'R', limit: 100 },
    );
    const app = createAuthorizedApp(admin, { DB: db, AI: ai });
    const response = await app.request('/admin/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Ularga 2$ bering' }] }),
    }, app.testEnv);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.pendingAction).toMatchObject({
      type: 'wallet_credit',
      amountPerUser: 2,
      count: 2,
      totalAmount: 4,
      nicknames: ['racer', 'raven'],
    });
    expect(calls.some(({ sql }) => /UPDATE users SET balance/i.test(sql))).toBe(false);
    expect(ai.requests[0].model).toBe('@cf/zai-org/glm-4.7-flash');
    expect(ai.requests[0].input.tools[0]).toMatchObject({
      type: 'function',
      function: {
        name: 'list_users_by_login_prefix',
        parameters: { type: 'object' },
      },
    });
    expect(ai.requests[1].input.messages).toContainEqual({
      role: 'assistant',
      content: null,
      tool_calls: [{
        id: 'call-1',
        type: 'function',
        function: {
          name: 'prepare_wallet_credit',
          arguments: JSON.stringify({ prefix: 'R', limit: 100 }),
        },
      }],
    });
    expect(ai.requests[1].input.messages).toContainEqual({
      role: 'tool',
      tool_call_id: 'call-1',
      content: JSON.stringify({
        status: 'confirmation_required',
        amountPerUser: 2,
        recipientCount: 2,
        totalAmount: 4,
        nicknames: ['racer', 'raven'],
      }),
    });
  });

  it('prepares a $2 proposal for one exact Fuzz login', async () => {
    const { db, calls } = createDb([
      { id: 'user-casper', fuzz_login: 'CASPERRR', username: 'Casper' },
      { id: 'user-cassie', fuzz_login: 'cassie', username: 'Cassie' },
    ]);
    const ai = makeToolCallingAi('prepare_wallet_credit', { user: 'CASPERRR' });
    const app = createAuthorizedApp(admin, { DB: db, AI: ai });
    const response = await app.request('/admin/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'CASPERRR balansiga 2 dollar qo‘sh' }] }),
    }, app.testEnv);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.pendingAction).toMatchObject({
      amountPerUser: 2,
      count: 1,
      totalAmount: 2,
      nicknames: ['CASPERRR'],
    });
    expect(calls.some(({ sql }) => /UPDATE users SET balance/i.test(sql))).toBe(false);
    expect(ai.requests[0].input).toMatchObject({
      max_completion_tokens: 512,
      chat_template_kwargs: { enable_thinking: false },
    });
    expect(ai.requests[0].input.tools.find(({ function: definition }) => (
      definition.name === 'prepare_wallet_credit'
    )).function.parameters.properties.user).toBeDefined();
  });

  it('confirms an exact-user proposal only for its single matching account', async () => {
    const action = {
      id: 'action-exact',
      actor_user_id: admin.id,
      action_type: 'wallet_credit',
      payload_json: JSON.stringify({
        amountPerUser: 2,
        userIdentifier: 'casperrr',
        userIds: ['user-casper'],
      }),
      status: 'pending',
      expires_at: Date.now() + 60_000,
    };
    const { db, calls } = createDb([], action, [1, 1, 1]);
    const app = createAuthorizedApp(admin, { DB: db });
    const response = await app.request('/admin/ai/actions/action-exact/confirm', {
      method: 'POST',
    }, app.testEnv);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      creditedUsers: 1,
      amountPerUser: 2,
      totalAmount: 2,
    });
    const creditQuery = calls.find(({ sql }) => /UPDATE users\s+SET balance/i.test(sql));
    expect(creditQuery.sql).toContain("lower(trim(COALESCE(username, ''))) = ?");
    expect(creditQuery.sql).not.toContain(' LIKE ?');
    expect(creditQuery.args).toContain('casperrr');
  });

  it('confirms a 100-user credit without exceeding D1 binding limits', async () => {
    const userIds = Array.from({ length: 100 }, (_, index) => `user-${index}`);
    const action = {
      id: 'action-1',
      actor_user_id: admin.id,
      action_type: 'wallet_credit',
      payload_json: JSON.stringify({
        amountPerUser: 2,
        prefix: 'r',
        userIds,
      }),
      status: 'pending',
      expires_at: Date.now() + 60_000,
    };
    const { db, calls } = createDb([], action, [1, 100, 1]);
    const app = createAuthorizedApp(admin, { DB: db });
    const response = await app.request('/admin/ai/actions/action-1/confirm', {
      method: 'POST',
    }, app.testEnv);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      creditedUsers: 100,
      amountPerUser: 2,
      totalAmount: 200,
    });
    const creditQuery = calls.find(({ sql }) => /UPDATE users\s+SET balance/i.test(sql));
    expect(creditQuery.sql).toMatch(/json_each\(\?\)/i);
    expect(creditQuery.args.length).toBeLessThanOrEqual(100);
    expect(calls.filter(({ sql }) => /UPDATE users\s+SET balance/i.test(sql))).toHaveLength(1);
  });
});
