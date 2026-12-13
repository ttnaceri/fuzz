const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const ROOM_CODE_CHARACTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_STATE_LENGTH = 8_192;
const MAX_MESSAGE_LENGTH = 12_288;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function roomKey(roomId) {
  return `room:${roomId}`;
}

function sanitizePosition(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const position = {};
  for (const axis of ['x', 'y', 'z']) {
    if (typeof value[axis] !== 'number' || !Number.isFinite(value[axis])) continue;
    position[axis] = value[axis];
  }
  return Number.isFinite(position.x) && Number.isFinite(position.y) ? position : null;
}

function publicRoom(room) {
  return {
    id: room.id,
    code: room.code,
    status: room.status,
    maxPlayers: room.maxPlayers,
    players: room.players.map(({ id, name, online }) => ({ id, name, online })),
    createdAt: room.createdAt,
  };
}

export class MultiplayerRooms {
  constructor(state) {
    this.state = state;
    this.messageTimes = new WeakMap();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/connect') && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      return this.connect(url);
    }

    if (request.method === 'GET' && url.pathname.endsWith('/rooms')) {
      const gameId = url.searchParams.get('gameId');
      if (!gameId) return jsonResponse({ error: 'Game ID kerak' }, 400);
      const error = await this.ensureGame(gameId);
      if (error) return jsonResponse({ error }, 409);
      return jsonResponse({
        rooms: (await this.listActiveRooms())
          .filter((room) => room.status === 'waiting')
          .map(publicRoom),
      });
    }

    const stateMatch = url.pathname.match(/\/rooms\/([^/]+)\/state$/);
    if (request.method === 'GET' && stateMatch) {
      const gameId = url.searchParams.get('gameId');
      if (!gameId) return jsonResponse({ error: 'Game ID kerak' }, 400);
      const error = await this.ensureGame(gameId);
      if (error) return jsonResponse({ error }, 409);
      return this.getRoomState(stateMatch[1], url.searchParams.get('userId'));
    }

    if (request.method !== 'POST') return jsonResponse({ error: 'Route topilmadi' }, 404);
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'JSON body noto‘g‘ri' }, 400);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body) || !body.gameId) {
      return jsonResponse({ error: 'Game ID kerak' }, 400);
    }
    const gameError = await this.ensureGame(body.gameId);
    if (gameError) return jsonResponse({ error: gameError }, 409);

    if (url.pathname.endsWith('/rooms/create')) return this.createRoom(body);
    if (url.pathname.endsWith('/rooms/join')) return this.joinRoom(body);
    if (url.pathname.endsWith('/rooms/leave')) return this.leaveRoom(body);
    if (url.pathname.endsWith('/rooms/matchmaking')) return this.matchmake(body);
    if (url.pathname.endsWith('/rooms/ticket')) return this.createTicket(body);
    return jsonResponse({ error: 'Route topilmadi' }, 404);
  }

  async ensureGame(gameId) {
    const storedGameId = await this.state.storage.get('gameId');
    if (storedGameId && storedGameId !== String(gameId)) return 'Backend game ID mos emas';
    if (!storedGameId) await this.state.storage.put('gameId', String(gameId));
    return null;
  }

  async getRoom(roomId) {
    const room = await this.state.storage.get(roomKey(roomId));
    return room || null;
  }

  async listActiveRooms() {
    const storedRooms = await this.state.storage.list({ prefix: 'room:' });
    const now = Date.now();
    const activeRooms = [];
    for (const [key, room] of storedRooms) {
      if (now - room.updatedAt >= ROOM_TTL_MS) {
        await this.state.storage.delete(key);
        await this.state.storage.delete(`code:${room.code}`);
      } else {
        activeRooms.push(room);
      }
    }
    return activeRooms;
  }

  async saveRoom(room) {
    room.updatedAt = Date.now();
    await this.state.storage.put(roomKey(room.id), room);
  }

  async createRoom(body) {
    const player = this.validatePlayer(body);
    if (player.error) return jsonResponse({ error: player.error }, 400);
    const maxPlayers = Number(body.maxPlayers);
    if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 32) {
      return jsonResponse({ error: 'O‘yinchilar soni 2-32 oralig‘ida bo‘lishi kerak' }, 400);
    }
    const existingRoom = (await this.listActiveRooms()).find((room) =>
      room.status === 'waiting' && room.players.some((item) => item.id === player.id)
    );
    if (existingRoom) return jsonResponse({ room: publicRoom(existingRoom), reused: true });

    const roomId = crypto.randomUUID();
    let code = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const bytes = crypto.getRandomValues(new Uint8Array(6));
      code = [...bytes].map((byte) => ROOM_CODE_CHARACTERS[byte % ROOM_CODE_CHARACTERS.length]).join('');
      const existing = await this.state.storage.get(`code:${code}`);
      if (!existing) break;
      code = '';
    }
    if (!code) return jsonResponse({ error: 'Xona kodi yaratilmadi' }, 503);

    const now = Date.now();
    const room = {
      id: roomId,
      code,
      gameId: String(body.gameId),
      status: 'waiting',
      maxPlayers,
      players: [{ ...player, joinedAt: now, online: false }],
      positions: {},
      createdAt: now,
      updatedAt: now,
    };
    await this.saveRoom(room);
    await this.state.storage.put(`code:${code}`, roomId);
    return jsonResponse({ room: publicRoom(room) }, 201);
  }

  async joinRoom(body) {
    const player = this.validatePlayer(body);
    if (player.error) return jsonResponse({ error: player.error }, 400);
    const room = await this.findRoom(body.roomId || body.code);
    if (!room || room.status === 'closed' || Date.now() - room.updatedAt >= ROOM_TTL_MS) {
      return jsonResponse({ error: 'Xona topilmadi yoki muddati tugagan' }, 404);
    }
    const currentPlayer = room.players.find((item) => item.id === player.id);
    if (!currentPlayer && room.players.length >= room.maxPlayers) {
      return jsonResponse({ error: 'Xona to‘la' }, 409);
    }
    if (!currentPlayer) room.players.push({ ...player, joinedAt: Date.now(), online: false });
    room.status = room.players.length >= room.maxPlayers ? 'full' : 'waiting';
    await this.saveRoom(room);
    return jsonResponse({ room: publicRoom(room) });
  }

  async leaveRoom(body) {
    const player = this.validatePlayer(body);
    if (player.error) return jsonResponse({ error: player.error }, 400);
    const room = await this.findRoom(body.roomId || body.code);
    if (!room || !room.players.some((item) => item.id === player.id)) {
      return jsonResponse({ error: 'Foydalanuvchi xona a’zosi emas' }, 403);
    }

    room.players = room.players.filter((item) => item.id !== player.id);
    delete room.positions[player.id];
    if (room.players.length === 0) {
      room.status = 'closed';
      await this.state.storage.delete(`code:${room.code}`);
    } else {
      room.status = room.players.length >= room.maxPlayers ? 'full' : 'waiting';
    }
    await this.saveRoom(room);
    this.broadcast(room.id, {
      type: 'player_left',
      player: { id: player.id, name: player.name, online: false },
    });
    for (const socket of this.state.getWebSockets(room.id)) {
      if (socket.deserializeAttachment()?.playerId === player.id) socket.close(1000, 'Player left room');
    }
    return jsonResponse({ room: publicRoom(room) });
  }

  async matchmake(body) {
    const player = this.validatePlayer(body);
    if (player.error) return jsonResponse({ error: player.error }, 400);
    const rooms = await this.listActiveRooms();
    const existingRoom = rooms.find((candidate) =>
      candidate.status !== 'closed' && candidate.players.some((item) => item.id === player.id)
    );
    if (existingRoom) return jsonResponse({ room: publicRoom(existingRoom), matched: false, reused: true });

    const room = rooms.find((candidate) =>
      candidate.status === 'waiting' &&
      candidate.players.length < candidate.maxPlayers &&
      Date.now() - candidate.updatedAt < ROOM_TTL_MS &&
      candidate.players.every((item) => item.id !== player.id)
    );
    if (room) {
      room.players.push({ ...player, joinedAt: Date.now(), online: false });
      room.status = room.players.length >= room.maxPlayers ? 'full' : 'waiting';
      await this.saveRoom(room);
      return jsonResponse({ room: publicRoom(room), matched: true });
    }

    const result = await this.createRoom({ ...body, maxPlayers: body.maxPlayers || 8 });
    const data = await result.json();
    return jsonResponse({ ...data, matched: false }, result.status);
  }

  async findRoom(roomIdOrCode) {
    if (!roomIdOrCode || typeof roomIdOrCode !== 'string') return null;
    const normalized = roomIdOrCode.trim().toUpperCase();
    const roomId = await this.state.storage.get(`code:${normalized}`) || roomIdOrCode;
    return this.getRoom(roomId);
  }

  validatePlayer(body) {
    const id = typeof body.userId === 'string' ? body.userId.trim() : '';
    if (!id || id.length > 128) return { error: 'O‘yinchi ID noto‘g‘ri' };
    const name = typeof body.username === 'string' ? body.username.trim().slice(0, 40) : '';
    return { id, name: name || `Player ${id.slice(0, 8)}` };
  }

  async createTicket(body) {
    const player = this.validatePlayer(body);
    if (player.error) return jsonResponse({ error: player.error }, 400);
    const room = await this.findRoom(body.roomId || body.code);
    if (
      !room ||
      Date.now() - room.updatedAt >= ROOM_TTL_MS ||
      !room.players.some((item) => item.id === player.id)
    ) {
      return jsonResponse({ error: 'O‘yinchi bu xonaga qo‘shilmagan' }, 403);
    }
    const ticket = [...crypto.getRandomValues(new Uint8Array(32))]
      .map((byte) => byte.toString(16).padStart(2, '0')).join('');
    await this.state.storage.put(`ticket:${ticket}`, {
      roomId: room.id,
      playerId: player.id,
      expiresAt: Date.now() + 60_000,
    });
    return jsonResponse({ ticket, expiresInSeconds: 60 });
  }

  async getRoomState(roomId, userId) {
    const room = await this.getRoom(roomId);
    if (!room) return jsonResponse({ error: 'Xona topilmadi' }, 404);
    if (!userId || !room.players.some((player) => player.id === userId)) {
      return jsonResponse({ error: 'Foydalanuvchi xona a’zosi emas' }, 403);
    }
    return jsonResponse({ room: publicRoom(room), positions: room.positions });
  }

  async connect(url) {
    const ticket = url.searchParams.get('ticket');
    if (!ticket) return jsonResponse({ error: 'WebSocket ticket хэрэгтэй' }, 401);
    const ticketKey = `ticket:${ticket}`;
    const credentials = await this.state.storage.get(ticketKey);
    if (!credentials || credentials.expiresAt < Date.now()) {
      if (credentials) await this.state.storage.delete(ticketKey);
      return jsonResponse({ error: 'WebSocket ticket хүчингүй эсвэл хугацаа дууссан' }, 401);
    }
    await this.state.storage.delete(ticketKey);
    const room = await this.getRoom(credentials.roomId);
    if (
      !room ||
      Date.now() - room.updatedAt >= ROOM_TTL_MS ||
      !room.players.some((item) => item.id === credentials.playerId)
    ) {
      return jsonResponse({ error: 'Xona topilmadi' }, 404);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.serializeAttachment({ roomId: room.id, playerId: credentials.playerId });
    this.state.acceptWebSocket(server, [room.id]);
    const player = room.players.find((item) => item.id === credentials.playerId);
    player.online = true;
    await this.saveRoom(room);
    server.send(JSON.stringify({
      type: 'snapshot',
      room: publicRoom(room),
      positions: room.positions,
    }));
    this.broadcast(room.id, {
      type: 'player_joined',
      player: { id: player.id, name: player.name, online: true },
    }, server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, message) {
    const attachment = socket.deserializeAttachment();
    if (!attachment) return socket.close(1011, 'Invalid connection');
    const now = Date.now();
    const messageTimes = this.messageTimes.get(socket) || [];
    const recentMessages = messageTimes.filter((timestamp) => now - timestamp < 1000);
    if (recentMessages.length >= 20) {
      socket.send(JSON.stringify({ type: 'error', error: 'Xabar yuborish tezligi chegaradan oshdi' }));
      return;
    }
    recentMessages.push(now);
    this.messageTimes.set(socket, recentMessages);
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    if (text.length > MAX_MESSAGE_LENGTH) {
      socket.send(JSON.stringify({ type: 'error', error: 'Xabar hajmi chegaradan oshdi' }));
      return;
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      socket.send(JSON.stringify({ type: 'error', error: 'JSON xabar noto‘g‘ri' }));
      return;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      socket.send(JSON.stringify({ type: 'error', error: 'JSON xabar obyekti kerak' }));
      return;
    }
    if (data.type === 'ping') {
      socket.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
      return;
    }

    const room = await this.getRoom(attachment.roomId);
    if (!room || !room.players.some((item) => item.id === attachment.playerId)) {
      socket.send(JSON.stringify({ type: 'error', error: 'Foydalanuvchi xona a’zosi emas' }));
      return;
    }
    if (data.type === 'position') {
      const position = sanitizePosition(data.position);
      if (!position) {
        socket.send(JSON.stringify({ type: 'error', error: 'Position uchun x va y son bo‘lishi kerak' }));
        return;
      }
      room.positions[attachment.playerId] = { ...position, updatedAt: Date.now() };
      await this.saveRoom(room);
      this.broadcast(room.id, { type: 'position', playerId: attachment.playerId, position });
      return;
    }
    if (data.type === 'state') {
      const serialized = JSON.stringify(data.payload);
      if (typeof serialized !== 'string' || serialized.length > MAX_STATE_LENGTH) {
        socket.send(JSON.stringify({ type: 'error', error: 'State hajmi chegaradan oshdi' }));
        return;
      }
      this.broadcast(room.id, { type: 'state', playerId: attachment.playerId, payload: data.payload });
      return;
    }
    socket.send(JSON.stringify({ type: 'error', error: 'Qo‘llab-quvvatlanmagan message turi' }));
  }

  async webSocketClose(socket) {
    const attachment = socket.deserializeAttachment();
    if (!attachment) return;
    const room = await this.getRoom(attachment.roomId);
    if (!room) return;
    const player = room.players.find((item) => item.id === attachment.playerId);
    if (!player) return;
    player.online = false;
    await this.saveRoom(room);
    this.broadcast(room.id, {
      type: 'player_left',
      player: { id: player.id, name: player.name, online: false },
    }, socket);
  }

  webSocketError(socket) {
    socket.close(1011, 'WebSocket error');
  }

  broadcast(roomId, data, exceptSocket = null) {
    const message = JSON.stringify(data);
    for (const socket of this.state.getWebSockets(roomId)) {
      if (socket !== exceptSocket && socket.readyState === WebSocket.OPEN) socket.send(message);
    }
  }
}
