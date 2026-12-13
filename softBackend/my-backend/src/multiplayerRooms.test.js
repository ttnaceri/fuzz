import { describe, expect, it } from 'vitest';
import { MultiplayerRooms } from './multiplayerRooms.js';

function createRoomService() {
  const values = new Map();
  const state = {
    storage: {
      get: async (key) => values.get(key),
      put: async (key, value) => values.set(key, value),
      delete: async (key) => values.delete(key),
      list: async ({ prefix = '' } = {}) => new Map(
        [...values.entries()].filter(([key]) => key.startsWith(prefix))
      ),
    },
    getWebSockets: () => [],
    acceptWebSocket: () => {},
  };
  return { service: new MultiplayerRooms(state), values };
}

async function post(service, path, body) {
  return service.fetch(new Request(`https://multiplayer.test${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
}

describe('MultiplayerRooms', () => {
  it('creates a room and lets players join by room code until it is full', async () => {
    const { service } = createRoomService();
    const createdResponse = await post(service, '/rooms/create', {
      gameId: '123456789',
      userId: 'player-one',
      username: 'One',
      maxPlayers: 2,
    });
    const created = await createdResponse.json();

    expect(createdResponse.status).toBe(201);
    expect(created.room.code).toHaveLength(6);

    const duplicateResponse = await post(service, '/rooms/create', {
      gameId: '123456789',
      userId: 'player-one',
      maxPlayers: 2,
    });
    const duplicate = await duplicateResponse.json();
    expect(duplicateResponse.status).toBe(200);
    expect(duplicate.reused).toBe(true);
    expect(duplicate.room.id).toBe(created.room.id);

    const joinedResponse = await post(service, '/rooms/join', {
      gameId: '123456789',
      userId: 'player-two',
      username: 'Two',
      code: created.room.code,
    });
    const joined = await joinedResponse.json();
    expect(joinedResponse.status).toBe(200);
    expect(joined.room.status).toBe('full');
    expect(joined.room.players).toHaveLength(2);

    const fullResponse = await post(service, '/rooms/join', {
      gameId: '123456789',
      userId: 'player-three',
      code: created.room.code,
    });
    expect(fullResponse.status).toBe(409);
  });

  it('matchmakes into an available room and creates one when none is available', async () => {
    const { service } = createRoomService();
    const firstResponse = await post(service, '/rooms/matchmaking', {
      gameId: '123456789',
      userId: 'player-one',
      maxPlayers: 2,
    });
    const first = await firstResponse.json();
    expect(first.matched).toBe(false);

    const secondResponse = await post(service, '/rooms/matchmaking', {
      gameId: '123456789',
      userId: 'player-two',
      maxPlayers: 2,
    });
    const second = await secondResponse.json();
    expect(second.matched).toBe(true);
    expect(second.room.players).toHaveLength(2);

    const repeatedResponse = await post(service, '/rooms/matchmaking', {
      gameId: '123456789',
      userId: 'player-two',
      maxPlayers: 2,
    });
    const repeated = await repeatedResponse.json();
    expect(repeated.reused).toBe(true);
    expect(repeated.room.id).toBe(second.room.id);
  });

  it('persists player positions and restricts room state to room members', async () => {
    const { service } = createRoomService();
    const createdResponse = await post(service, '/rooms/create', {
      gameId: '123456789',
      userId: 'player-one',
      maxPlayers: 2,
    });
    const { room } = await createdResponse.json();

    await service.webSocketMessage({
      deserializeAttachment: () => ({ roomId: room.id, playerId: 'player-one' }),
      send: () => {},
    }, JSON.stringify({ type: 'position', position: { x: 4, y: 7, z: 2 } }));

    const outsiderResponse = await service.fetch(new Request(
      `https://multiplayer.test/rooms/${room.id}/state?gameId=123456789&userId=outsider`
    ));
    expect(outsiderResponse.status).toBe(403);

    const memberResponse = await service.fetch(new Request(
      `https://multiplayer.test/rooms/${room.id}/state?gameId=123456789&userId=player-one`
    ));
    const state = await memberResponse.json();
    expect(memberResponse.status).toBe(200);
    expect(state.positions['player-one']).toMatchObject({ x: 4, y: 7, z: 2 });
  });

  it('lets a player leave and frees the room for matchmaking', async () => {
    const { service } = createRoomService();
    const createdResponse = await post(service, '/rooms/create', {
      gameId: '123456789',
      userId: 'player-one',
      maxPlayers: 2,
    });
    const { room } = await createdResponse.json();
    const leaveResponse = await post(service, '/rooms/leave', {
      gameId: '123456789',
      userId: 'player-one',
      roomId: room.id,
    });

    expect(leaveResponse.status).toBe(200);
    expect((await leaveResponse.json()).room.status).toBe('closed');

    const matchResponse = await post(service, '/rooms/matchmaking', {
      gameId: '123456789',
      userId: 'player-two',
      maxPlayers: 2,
    });
    const match = await matchResponse.json();
    expect(match.matched).toBe(false);
    expect(match.room.id).not.toBe(room.id);
  });

  it('limits WebSocket message bursts per connection', async () => {
    const { service } = createRoomService();
    const sent = [];
    const socket = {
      deserializeAttachment: () => ({ roomId: 'room-1', playerId: 'player-one' }),
      send: (message) => sent.push(JSON.parse(message)),
    };

    for (let index = 0; index < 21; index += 1) {
      await service.webSocketMessage(socket, JSON.stringify({ type: 'ping' }));
    }

    expect(sent).toHaveLength(21);
    expect(sent[20]).toMatchObject({ type: 'error' });
  });
});
