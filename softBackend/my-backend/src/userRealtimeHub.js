import { verifyToken } from './utils/jwt.js';

const CONNECTION_TICKET_TTL_MS = 60_000;
const MAX_CONNECTIONS_PER_USER = 5;
const MAX_TICKETS_PER_MINUTE = 10;
const MAX_MESSAGE_LENGTH = 1024;
const MAX_MESSAGES_PER_SECOND = 12;
const ALLOWED_EVENTS = new Set([
  'account.updated',
  'creator.notice.created',
  'library.updated',
  'reseller.updated',
  'friends.updated',
  'chat.message',
]);

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function getMessageText(message) {
  if (typeof message === 'string') return message;
  if (message instanceof ArrayBuffer) return new TextDecoder().decode(message);
  if (ArrayBuffer.isView(message)) {
    return new TextDecoder().decode(new Uint8Array(message.buffer, message.byteOffset, message.byteLength));
  }
  return '';
}

export class UserRealtimeHub {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.messageTimes = new WeakMap();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/ticket') {
      return this.reserveTicket(request);
    }
    if (request.method === 'GET' && url.pathname.endsWith('/connect')) {
      return this.connect(request, url);
    }
    if (request.method === 'POST' && url.pathname === '/publish') {
      return this.publish(request);
    }
    return jsonResponse({ error: 'Route topilmadi' }, 404);
  }

  async reserveTicket(request) {
    let ticket;
    try {
      ticket = await request.json();
    } catch {
      return jsonResponse({ error: 'JSON xabar noto‘g‘ri' }, 400);
    }
    const ticketId = typeof ticket?.jti === 'string' ? ticket.jti : '';
    const expiresAt = Number(ticket?.expiresAt);
    if (
      !/^[0-9a-f-]{36}$/i.test(ticketId)
      || !Number.isSafeInteger(expiresAt)
      || expiresAt <= Date.now()
      || expiresAt > Date.now() + CONNECTION_TICKET_TTL_MS + 1000
    ) {
      return jsonResponse({ error: 'Ulanish ruxsati noto‘g‘ri' }, 400);
    }

    const existing = await this.state.storage.list({ prefix: 'ticket:' });
    const now = Date.now();
    const previousAttempts = await this.state.storage.get('ticket-attempts') || [];
    const recentAttempts = previousAttempts.filter((timestamp) => now - timestamp < 60_000);
    if (recentAttempts.length >= MAX_TICKETS_PER_MINUTE) {
      return jsonResponse({ error: 'Ulanish ruxsatlari tez-tez so‘raldi' }, 429);
    }
    recentAttempts.push(now);
    await this.state.storage.put('ticket-attempts', recentAttempts);

    let activeCount = 0;
    for (const [key, ticket] of existing) {
      if (ticket.expiresAt <= now) {
        await this.state.storage.delete(key);
      } else {
        activeCount += 1;
      }
    }
    if (activeCount >= MAX_CONNECTIONS_PER_USER) {
      return jsonResponse({ error: 'Ulanishlar soni chegaradan oshdi' }, 429);
    }

    await this.state.storage.put(`ticket:${ticketId}`, { expiresAt });
    await this.state.storage.setAlarm(expiresAt);
    return jsonResponse({ success: true });
  }

  async connect(request, url) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return jsonResponse({ error: 'WebSocket upgrade talab qilinadi' }, 426);
    }
    const token = url.searchParams.get('ticket') || '';
    if (!token || token.length > 2048) {
      return jsonResponse({ error: 'Ulanish ruxsati noto‘g‘ri yoki muddati tugagan' }, 401);
    }
    let claims;
    try {
      claims = await verifyToken(token, this.env);
    } catch {
      return jsonResponse({ error: 'Ulanish ruxsati noto‘g‘ri yoki muddati tugagan' }, 401);
    }
    if (
      claims?.purpose !== 'user-realtime'
      || typeof claims.user_id !== 'string'
      || !/^[0-9a-f-]{36}$/i.test(String(claims.jti || ''))
      || !Number.isSafeInteger(claims.exp)
      || claims.exp * 1000 <= Date.now()
    ) {
      return jsonResponse({ error: 'Ulanish ruxsati noto‘g‘ri yoki muddati tugagan' }, 401);
    }
    const ticketKey = `ticket:${claims.jti}`;
    const ticketRecord = await this.state.storage.get(ticketKey);
    if (!ticketRecord || ticketRecord.expiresAt !== claims.exp * 1000 || ticketRecord.expiresAt <= Date.now()) {
      if (ticketRecord) await this.state.storage.delete(ticketKey);
      return jsonResponse({ error: 'Ulanish ruxsati noto‘g‘ri yoki muddati tugagan' }, 401);
    }
    await this.state.storage.delete(ticketKey);

    if (this.state.getWebSockets().length >= MAX_CONNECTIONS_PER_USER) {
      return jsonResponse({ error: 'Ulanishlar soni chegaradan oshdi' }, 429);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server);
    server.send(JSON.stringify({ type: 'connected', heartbeatInterval: 25_000 }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async publish(request) {
    let event;
    try {
      event = await request.json();
    } catch {
      return jsonResponse({ error: 'JSON xabar noto‘g‘ri' }, 400);
    }
    if (!event || !ALLOWED_EVENTS.has(event.type)) {
      return jsonResponse({ error: 'Qo‘llab-quvvatlanmagan event turi' }, 400);
    }

    const data = event.type === 'chat.message' && event.data && typeof event.data === 'object'
      ? {
        senderId: typeof event.data.senderId === 'string' ? event.data.senderId.slice(0, 64) : '',
        senderName: typeof event.data.senderName === 'string' ? event.data.senderName.slice(0, 80) : '',
        preview: typeof event.data.preview === 'string' ? event.data.preview.slice(0, 80) : '',
      }
      : undefined;
    const message = JSON.stringify({ type: event.type, data });
    if (new TextEncoder().encode(message).byteLength > MAX_MESSAGE_LENGTH) {
      return jsonResponse({ error: 'Real-time xabar hajmi chegaradan oshdi' }, 413);
    }
    let delivered = 0;
    for (const socket of this.state.getWebSockets()) {
      try {
        socket.send(message);
        delivered += 1;
      } catch (error) {
        console.error('[realtime] Event delivery failed:', error?.message || error);
        try {
          socket.close(1011, 'Event delivery failed');
        } catch (closeError) {
          console.error('[realtime] Could not close an inactive connection:', closeError?.message || closeError);
        }
      }
    }
    return jsonResponse({ delivered });
  }

  async webSocketMessage(socket, message) {
    const text = getMessageText(message);
    if (!text || new TextEncoder().encode(text).byteLength > MAX_MESSAGE_LENGTH) {
      socket.close(1009, 'Invalid message size');
      return;
    }
    const now = Date.now();
    const recent = (this.messageTimes.get(socket) || []).filter((time) => now - time < 1000);
    if (recent.length >= MAX_MESSAGES_PER_SECOND) {
      socket.close(1008, 'Message rate exceeded');
      return;
    }
    recent.push(now);
    this.messageTimes.set(socket, recent);

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      socket.close(1008, 'Invalid message');
      return;
    }
    if (data?.type !== 'ping') {
      socket.close(1008, 'Unsupported message');
      return;
    }
    socket.send(JSON.stringify({ type: 'pong', timestamp: now }));
  }

  async webSocketError(socket) {
    try {
      socket.close(1011, 'Connection error');
    } catch (error) {
      console.error('[realtime] Could not close failed connection:', error?.message || error);
    }
  }

  async alarm() {
    const tickets = await this.state.storage.list({ prefix: 'ticket:' });
    const now = Date.now();
    let nextExpiry = Infinity;
    for (const [key, ticket] of tickets) {
      if (ticket.expiresAt <= now) {
        await this.state.storage.delete(key);
      } else {
        nextExpiry = Math.min(nextExpiry, ticket.expiresAt);
      }
    }
    if (Number.isFinite(nextExpiry)) await this.state.storage.setAlarm(nextExpiry);
  }
}
