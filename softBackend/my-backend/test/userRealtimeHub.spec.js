import { describe, expect, it } from 'vitest';
import { UserRealtimeHub } from '../src/userRealtimeHub.js';
import { createToken, verifyToken } from '../src/utils/jwt.js';

function createHub() {
  const values = new Map();
  const sockets = [];
  const state = {
    storage: {
      async get(key) {
        return values.get(key);
      },
      async put(key, value) {
        values.set(key, value);
      },
      async delete(key) {
        return values.delete(key);
      },
      async list({ prefix }) {
        return new Map([...values].filter(([key]) => key.startsWith(prefix)));
      },
      async setAlarm() {},
    },
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => {
      socket.accept();
      sockets.push(socket);
    },
  };
  const env = { JWT_SECRET: 'test-realtime-secret' };
  return { hub: new UserRealtimeHub(state, env), sockets, values, env };
}

async function reserveTicket(hub, env) {
  const jti = crypto.randomUUID();
  const ticket = await createToken({
    purpose: 'user-realtime',
    user_id: 'user-123',
    jti,
  }, env, 60);
  const claims = await verifyToken(ticket, env);
  const response = await hub.fetch(new Request('https://realtime.internal/ticket', {
    method: 'POST',
    body: JSON.stringify({ jti, expiresAt: claims.exp * 1000 }),
  }));
  return { response, ticket };
}

describe('user realtime hub', () => {
  it('issues short-lived opaque connection tickets and caps pending tickets', async () => {
    const { hub, values, env } = createHub();
    const { response, ticket } = await reserveTicket(hub, env);
    const { jti } = await verifyToken(ticket, env);

    expect(response.status).toBe(200);
    expect(ticket).toMatch(/^[^.]+\.[^.]+\.[^.]+$/);
    expect(values.has(`ticket:${jti}`)).toBe(true);

    for (let index = 1; index < 5; index += 1) {
      await reserveTicket(hub, env);
    }
    const { response: limited } = await reserveTicket(hub, env);
    expect(limited.status).toBe(429);
  });

  it('consumes signed connection tickets exactly once', async () => {
    const { hub, env } = createHub();
    const { ticket } = await reserveTicket(hub, env);
    const request = () => new Request(`https://realtime.internal/connect?ticket=${encodeURIComponent(ticket)}`, {
      headers: { Upgrade: 'websocket' },
    });

    const connection = await hub.fetch(request());
    const replay = await hub.fetch(request());

    expect(connection.status).toBe(101);
    expect(replay.status).toBe(401);
  });

  it('only accepts server-defined event types and strips payloads before delivery', async () => {
    const { hub, sockets } = createHub();
    const sent = [];
    sockets.push({ send: (message) => sent.push(JSON.parse(message)) });

    const rejected = await hub.fetch(new Request('https://realtime.internal/publish', {
      method: 'POST',
      body: JSON.stringify({ type: 'balance.changed', balance: 100 }),
    }));
    expect(rejected.status).toBe(400);

    const accepted = await hub.fetch(new Request('https://realtime.internal/publish', {
      method: 'POST',
      body: JSON.stringify({ type: 'account.updated', balance: 100 }),
    }));
    expect(accepted.status).toBe(200);
    expect(sent).toEqual([{ type: 'account.updated' }]);
  });

  it('answers heartbeat messages and rejects client-published events', async () => {
    const { hub } = createHub();
    const sent = [];
    const socket = {
      send: (message) => sent.push(JSON.parse(message)),
      close: (...args) => sent.push({ close: args }),
    };

    await hub.webSocketMessage(socket, JSON.stringify({ type: 'ping' }));
    await hub.webSocketMessage(socket, JSON.stringify({ type: 'account.updated' }));

    expect(sent[0].type).toBe('pong');
    expect(sent[1].close[0]).toBe(1008);
  });
});
