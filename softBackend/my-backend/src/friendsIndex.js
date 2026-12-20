import { Hono } from 'hono';
import { requireAuth } from './middleware/auth.js';
import { getActiveProStatus } from './utils/proStatus.js';
import { publishRealtimeEvent } from './utils/realtimeEvents.js';
import { isAllowedPushEndpoint, sendWebPush } from './utils/webPush.js';

const app = new Hono();
const ONLINE_WINDOW_MS = 120_000;
const MESSAGE_MAX_LENGTH = 2_000;
const MESSAGE_RATE_LIMIT = 30;

app.use('/friends/*', requireAuth);
app.use('/friends', requireAuth);

async function ensureFriendsSchema(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS friend_requests (
      id TEXT PRIMARY KEY,
      requester_id TEXT NOT NULL,
      addressee_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'declined', 'removed')),
      created_at INTEGER NOT NULL,
      responded_at INTEGER,
      CHECK (requester_id != addressee_id)
    )
  `).run();
  await db.prepare(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_requests_pending_pair
    ON friend_requests (
      MIN(requester_id, addressee_id),
      MAX(requester_id, addressee_id)
    ) WHERE status IN ('pending', 'accepted')
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_friend_requests_addressee_status
    ON friend_requests (addressee_id, status, created_at DESC)
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_friend_requests_requester_status
    ON friend_requests (requester_id, status, created_at DESC)
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS friend_messages (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL,
      recipient_id TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      read_at INTEGER,
      CHECK (sender_id != recipient_id),
      CHECK (length(message) BETWEEN 1 AND 2000)
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_friend_messages_conversation
    ON friend_messages (sender_id, recipient_id, created_at DESC)
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_friend_messages_unread
    ON friend_messages (recipient_id, sender_id, read_at, created_at DESC)
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS friend_notification_settings (
      user_id TEXT PRIMARY KEY,
      notifications_enabled INTEGER NOT NULL DEFAULT 1,
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS fuzz_push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      app_origin TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_fuzz_push_subscriptions_user
    ON fuzz_push_subscriptions (user_id)
  `).run();
}

async function getFriendLimit(db, userId) {
  const status = await getActiveProStatus(db, userId);
  if (status?.plan_id === 'infinity') return 200;
  if (status?.plan_id?.startsWith('pro_')) return 50;
  return 20;
}

async function getAcceptedFriendCount(db, userId) {
  const row = await db.prepare(`
    SELECT COUNT(*) AS count FROM friend_requests
    WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)
  `).bind(userId, userId).first();
  return Number(row?.count || 0);
}

async function isFriend(db, userId, friendId) {
  const friendship = await db.prepare(`
    SELECT id FROM friend_requests
    WHERE status = 'accepted'
      AND ((requester_id = ? AND addressee_id = ?)
        OR (requester_id = ? AND addressee_id = ?))
    LIMIT 1
  `).bind(userId, friendId, friendId, userId).first();
  return Boolean(friendship);
}

async function publishFriendEvent(env, userId, type) {
  return publishRealtimeEvent(env, userId, type);
}

async function sendOfflineMessagePush(db, env, recipientId, sender, message) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) return;
  const preferences = await db.prepare(`
    SELECT notifications_enabled, sound_enabled
    FROM friend_notification_settings WHERE user_id = ?
  `).bind(recipientId).first();
  if (preferences?.notifications_enabled === 0) return;

  const subscriptions = await db.prepare(`
    SELECT endpoint, p256dh, auth, app_origin
    FROM fuzz_push_subscriptions WHERE user_id = ?
  `).bind(recipientId).all();
  for (const subscription of subscriptions.results || []) {
    if (!isAllowedPushEndpoint(subscription.endpoint)) {
      await db.prepare('DELETE FROM fuzz_push_subscriptions WHERE endpoint = ?')
        .bind(subscription.endpoint).run();
      continue;
    }
    try {
      const response = await sendWebPush(subscription, {
        title: sender.username || 'Fuzz',
        body: message.slice(0, 120),
        url: `${subscription.app_origin}/friends/chat/${encodeURIComponent(sender.id)}`,
        tag: `fuzz-chat-${sender.id}`,
        silent: preferences?.sound_enabled === 0,
      }, env);
      if (response.status === 404 || response.status === 410) {
        await db.prepare('DELETE FROM fuzz_push_subscriptions WHERE endpoint = ?')
          .bind(subscription.endpoint).run();
      } else if (!response.ok) {
        console.error('[friends] Push service rejected a chat notification:', response.status);
      }
    } catch (error) {
      console.error('[friends] Could not send chat notification:', error?.message || error);
    }
  }
}

app.get('/friends', async (c) => {
  try {
    await ensureFriendsSchema(c.env.DB);
    const user = c.get('user');
    const result = await c.env.DB.prepare(`
      SELECT users.id, users.fuzz_id, users.fuzz_login, users.username,
        users.avatar_url, users.last_seen_at,
        (SELECT COUNT(*) FROM friend_messages AS messages
          WHERE messages.sender_id = users.id AND messages.recipient_id = ? AND messages.read_at IS NULL
        ) AS unread_count
      FROM friend_requests AS friendships
      JOIN users ON users.id = CASE
        WHEN friendships.requester_id = ? THEN friendships.addressee_id
        ELSE friendships.requester_id
      END
      WHERE friendships.status = 'accepted'
        AND (friendships.requester_id = ? OR friendships.addressee_id = ?)
      ORDER BY lower(users.username)
    `).bind(user.id, user.id, user.id, user.id).all();
    const now = Date.now();
    return c.json({
      friends: (result.results || []).map((friend) => ({
        ...friend,
        online: Number(friend.last_seen_at || 0) >= now - ONLINE_WINDOW_MS,
        unread_count: Number(friend.unread_count || 0),
      })),
      limit: await getFriendLimit(c.env.DB, user.id),
    });
  } catch (error) {
    console.error('[friends] Could not load friends:', error?.message || error);
    return c.json({ error: 'Do‘stlar ro‘yxatini yuklab bo‘lmadi' }, 500);
  }
});

app.get('/friends/requests', async (c) => {
  try {
    await ensureFriendsSchema(c.env.DB);
    const user = c.get('user');
    const [incoming, outgoing] = await Promise.all([
      c.env.DB.prepare(`
        SELECT requests.id, requests.created_at, users.id AS user_id,
          users.fuzz_id, users.fuzz_login, users.username, users.avatar_url
        FROM friend_requests AS requests
        JOIN users ON users.id = requests.requester_id
        WHERE requests.addressee_id = ? AND requests.status = 'pending'
        ORDER BY requests.created_at DESC LIMIT 100
      `).bind(user.id).all(),
      c.env.DB.prepare(`
        SELECT requests.id, requests.created_at, users.id AS user_id,
          users.fuzz_id, users.fuzz_login, users.username, users.avatar_url
        FROM friend_requests AS requests
        JOIN users ON users.id = requests.addressee_id
        WHERE requests.requester_id = ? AND requests.status = 'pending'
        ORDER BY requests.created_at DESC LIMIT 100
      `).bind(user.id).all(),
    ]);
    return c.json({ incoming: incoming.results || [], outgoing: outgoing.results || [] });
  } catch (error) {
    console.error('[friends] Could not load friend requests:', error?.message || error);
    return c.json({ error: 'Do‘stlik so‘rovlarini yuklab bo‘lmadi' }, 500);
  }
});

app.post('/friends/requests', async (c) => {
  try {
    await ensureFriendsSchema(c.env.DB);
    const user = c.get('user');
    const body = await c.req.json();
    const identifier = typeof body?.identifier === 'string' ? body.identifier.trim() : '';
    if (!identifier || identifier.length > 255) {
      return c.json({ error: 'Do‘st qidirish uchun ID, login, username yoki email kiriting' }, 400);
    }
    const matches = await c.env.DB.prepare(`
      SELECT id, telegram_id, fuzz_id, fuzz_login, username, email
      FROM users
      WHERE telegram_id = ?
        OR fuzz_id = ?
        OR lower(fuzz_login) = lower(?)
        OR lower(username) = lower(?)
        OR lower(email) = lower(?)
      LIMIT 3
    `).bind(identifier, identifier, identifier, identifier, identifier).all();
    const candidates = (matches.results || []).filter((candidate) => candidate.id !== user.id);
    if (!candidates.length) return c.json({ error: 'Bunday foydalanuvchi topilmadi' }, 404);
    if (candidates.length > 1) {
      return c.json({ error: 'Username bir nechta foydalanuvchiga mos. Fuzz ID yoki Fuzz Login orqali qidiring.' }, 409);
    }
    const recipient = candidates[0];
    if (await isFriend(c.env.DB, user.id, recipient.id)) {
      return c.json({ error: 'Bu foydalanuvchi allaqachon do‘stlaringizda bor' }, 409);
    }
    const previous = await c.env.DB.prepare(`
      SELECT id, requester_id, addressee_id, status FROM friend_requests
      WHERE (requester_id = ? AND addressee_id = ?)
        OR (requester_id = ? AND addressee_id = ?)
      ORDER BY created_at DESC LIMIT 1
    `).bind(user.id, recipient.id, recipient.id, user.id).first();
    if (previous?.status === 'pending') {
      return c.json({ error: 'Bu foydalanuvchi bilan kutilayotgan so‘rov mavjud' }, 409);
    }

    const [senderLimit, senderCount, pendingCount] = await Promise.all([
      getFriendLimit(c.env.DB, user.id),
      getAcceptedFriendCount(c.env.DB, user.id),
      c.env.DB.prepare(`
        SELECT COUNT(*) AS count FROM friend_requests
        WHERE requester_id = ? AND status = 'pending'
      `).bind(user.id).first(),
    ]);
    if (senderCount + Number(pendingCount?.count || 0) >= senderLimit) {
      return c.json({ error: `Do‘stlar va kutilayotgan so‘rovlar chegarasi: ${senderLimit}` }, 409);
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    await c.env.DB.prepare(`
      INSERT INTO friend_requests (id, requester_id, addressee_id, status, created_at)
      VALUES (?, ?, ?, 'pending', ?)
      ON CONFLICT DO NOTHING
    `).bind(id, user.id, recipient.id, now).run();
    const saved = await c.env.DB.prepare('SELECT status FROM friend_requests WHERE id = ?').bind(id).first();
    if (!saved) return c.json({ error: 'So‘rov yuborilmadi. U bilan avvalgi so‘rovlarni tekshiring.' }, 409);
    await publishFriendEvent(c.env, recipient.id, 'friends.updated');
    return c.json({ success: true, requestId: id }, 201);
  } catch (error) {
    console.error('[friends] Could not create friend request:', error?.message || error);
    return c.json({ error: 'Do‘stlik so‘rovini yuborib bo‘lmadi' }, 500);
  }
});

app.post('/friends/requests/:requestId/respond', async (c) => {
  try {
    await ensureFriendsSchema(c.env.DB);
    const user = c.get('user');
    const requestId = c.req.param('requestId');
    const { action } = await c.req.json();
    if (!['accept', 'decline'].includes(action)) {
      return c.json({ error: 'So‘rov javobi noto‘g‘ri' }, 400);
    }
    const request = await c.env.DB.prepare(`
      SELECT id, requester_id, addressee_id FROM friend_requests
      WHERE id = ? AND addressee_id = ? AND status = 'pending'
    `).bind(requestId, user.id).first();
    if (!request) return c.json({ error: 'Kutilayotgan so‘rov topilmadi' }, 404);

    if (action === 'accept') {
      const [recipientCount, recipientLimit, requesterCount, requesterLimit] = await Promise.all([
        getAcceptedFriendCount(c.env.DB, user.id),
        getFriendLimit(c.env.DB, user.id),
        getAcceptedFriendCount(c.env.DB, request.requester_id),
        getFriendLimit(c.env.DB, request.requester_id),
      ]);
      if (recipientCount >= recipientLimit || requesterCount >= requesterLimit) {
        return c.json({ error: 'Siz yoki so‘rov yuborgan foydalanuvchi do‘stlar soni chegarasiga yetgan' }, 409);
      }
    }
    const status = action === 'accept' ? 'accepted' : 'declined';
    const updated = await c.env.DB.prepare(`
      UPDATE friend_requests SET status = ?, responded_at = ?
      WHERE id = ? AND addressee_id = ? AND status = 'pending'
    `).bind(status, Date.now(), requestId, user.id).run();
    if (updated?.meta?.changes !== 1) return c.json({ error: 'So‘rov avval javoblangan' }, 409);

    await Promise.all([
      publishFriendEvent(c.env, user.id, 'friends.updated'),
      publishFriendEvent(c.env, request.requester_id, 'friends.updated'),
    ]);
    return c.json({ success: true, status });
  } catch (error) {
    console.error('[friends] Could not respond to friend request:', error?.message || error);
    return c.json({ error: 'So‘rovga javob berib bo‘lmadi' }, 500);
  }
});

app.delete('/friends/:friendId', async (c) => {
  try {
    await ensureFriendsSchema(c.env.DB);
    const user = c.get('user');
    const friendId = c.req.param('friendId');
    const friendship = await c.env.DB.prepare(`
      UPDATE friend_requests SET status = 'removed', responded_at = ?
      WHERE status = 'accepted'
        AND ((requester_id = ? AND addressee_id = ?)
          OR (requester_id = ? AND addressee_id = ?))
    `).bind(Date.now(), user.id, friendId, friendId, user.id).run();
    if (friendship?.meta?.changes !== 1) return c.json({ error: 'Do‘st topilmadi' }, 404);
    await Promise.all([
      publishFriendEvent(c.env, user.id, 'friends.updated'),
      publishFriendEvent(c.env, friendId, 'friends.updated'),
    ]);
    return c.json({ success: true });
  } catch (error) {
    console.error('[friends] Could not remove friend:', error?.message || error);
    return c.json({ error: 'Do‘stni olib tashlab bo‘lmadi' }, 500);
  }
});

app.get('/friends/:friendId/messages', async (c) => {
  try {
    await ensureFriendsSchema(c.env.DB);
    const user = c.get('user');
    const friendId = c.req.param('friendId');
    if (!(await isFriend(c.env.DB, user.id, friendId))) {
      return c.json({ error: 'Xabar yozish uchun avval do‘stlik tasdiqlanishi kerak' }, 403);
    }
    const result = await c.env.DB.prepare(`
      SELECT messages.id, messages.sender_id, messages.recipient_id,
        messages.message, messages.created_at, messages.read_at,
        users.username AS sender_username
      FROM friend_messages AS messages
      JOIN users ON users.id = messages.sender_id
      WHERE (messages.sender_id = ? AND messages.recipient_id = ?)
        OR (messages.sender_id = ? AND messages.recipient_id = ?)
      ORDER BY messages.created_at DESC LIMIT 100
    `).bind(user.id, friendId, friendId, user.id).all();
    return c.json({ messages: (result.results || []).reverse() });
  } catch (error) {
    console.error('[friends] Could not load chat messages:', error?.message || error);
    return c.json({ error: 'Xabarlarni yuklab bo‘lmadi' }, 500);
  }
});

app.post('/friends/:friendId/messages', async (c) => {
  try {
    await ensureFriendsSchema(c.env.DB);
    const user = c.get('user');
    const friendId = c.req.param('friendId');
    if (!(await isFriend(c.env.DB, user.id, friendId))) {
      return c.json({ error: 'Xabar yuborish uchun avval do‘stlik tasdiqlanishi kerak' }, 403);
    }
    const body = await c.req.json();
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!message || message.length > MESSAGE_MAX_LENGTH) {
      return c.json({ error: `Xabar 1–${MESSAGE_MAX_LENGTH} belgi bo‘lishi kerak` }, 400);
    }
    const since = Date.now() - 60_000;
    const recent = await c.env.DB.prepare(`
      SELECT COUNT(*) AS count FROM friend_messages
      WHERE sender_id = ? AND created_at >= ?
    `).bind(user.id, since).first();
    if (Number(recent?.count || 0) >= MESSAGE_RATE_LIMIT) {
      return c.json({ error: 'Juda tez-tez xabar yuboryapsiz. Bir daqiqadan so‘ng urinib ko‘ring.' }, 429);
    }

    const id = crypto.randomUUID();
    const createdAt = Date.now();
    await c.env.DB.prepare(`
      INSERT INTO friend_messages (id, sender_id, recipient_id, message, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).bind(id, user.id, friendId, message, createdAt).run();
    const sender = {
      id: user.id,
      username: user.username,
    };
    const delivered = await publishRealtimeEvent(c.env, friendId, 'chat.message', {
      senderId: user.id,
      senderName: user.username,
      preview: message.slice(0, 160),
    });
    if (!delivered) {
      await sendOfflineMessagePush(c.env.DB, c.env, friendId, sender, message);
    }
    return c.json({
      message: {
        id,
        sender_id: user.id,
        recipient_id: friendId,
        sender_username: user.username,
        message,
        created_at: createdAt,
        read_at: null,
      },
    }, 201);
  } catch (error) {
    console.error('[friends] Could not send chat message:', error?.message || error);
    return c.json({ error: 'Xabar yuborilmadi' }, 500);
  }
});

app.post('/friends/:friendId/read', async (c) => {
  try {
    await ensureFriendsSchema(c.env.DB);
    const user = c.get('user');
    const friendId = c.req.param('friendId');
    if (!(await isFriend(c.env.DB, user.id, friendId))) {
      return c.json({ error: 'Suhbat topilmadi' }, 403);
    }
    await c.env.DB.prepare(`
      UPDATE friend_messages SET read_at = ?
      WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL
    `).bind(Date.now(), friendId, user.id).run();
    return c.json({ success: true });
  } catch (error) {
    console.error('[friends] Could not mark messages read:', error?.message || error);
    return c.json({ error: 'Xabarlarni o‘qilgan deb belgilab bo‘lmadi' }, 500);
  }
});

app.get('/friends/settings', async (c) => {
  try {
    await ensureFriendsSchema(c.env.DB);
    const user = c.get('user');
    const settings = await c.env.DB.prepare(`
      SELECT notifications_enabled, sound_enabled
      FROM friend_notification_settings WHERE user_id = ?
    `).bind(user.id).first();
    return c.json({
      notificationsEnabled: settings?.notifications_enabled !== 0,
      soundEnabled: settings?.sound_enabled !== 0,
    });
  } catch (error) {
    console.error('[friends] Could not load chat notification settings:', error?.message || error);
    return c.json({ error: 'Bildirishnoma sozlamalari yuklanmadi' }, 500);
  }
});

app.put('/friends/settings', async (c) => {
  try {
    await ensureFriendsSchema(c.env.DB);
    const user = c.get('user');
    const settings = await c.req.json();
    if (typeof settings?.notificationsEnabled !== 'boolean' || typeof settings?.soundEnabled !== 'boolean') {
      return c.json({ error: 'Bildirishnoma sozlamalari noto‘g‘ri' }, 400);
    }
    await c.env.DB.prepare(`
      INSERT INTO friend_notification_settings
        (user_id, notifications_enabled, sound_enabled, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        notifications_enabled = excluded.notifications_enabled,
        sound_enabled = excluded.sound_enabled,
        updated_at = excluded.updated_at
    `).bind(user.id, Number(settings.notificationsEnabled), Number(settings.soundEnabled), Date.now()).run();
    return c.json({ success: true });
  } catch (error) {
    console.error('[friends] Could not save chat notification settings:', error?.message || error);
    return c.json({ error: 'Bildirishnoma sozlamalari saqlanmadi' }, 500);
  }
});

export default app;
