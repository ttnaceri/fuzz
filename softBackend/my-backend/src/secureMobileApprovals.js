import { Hono } from 'hono';
import { requireAuth } from './middleware/auth.js';
import { createOpaqueToken, hashOpaqueToken } from './utils/oneTimeTokens.js';
import { ensureFuzzSecureSchema, findFuzzSecureChallenge } from './utils/fuzzSecure.js';
import { isAllowedPushEndpoint, sendWebPush } from './utils/webPush.js';

const app = new Hono();
const APPROVAL_TTL_MS = 5 * 60 * 1000;
const REQUEST_ID_RE = /^[0-9a-f-]{36}$/i;

async function ensureApprovalTable(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS fuzz_secure_mobile_approvals (
      id TEXT PRIMARY KEY,
      challenge_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      request_token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending',
      desktop_info TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      decided_at INTEGER
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_fuzz_secure_mobile_approvals_user
    ON fuzz_secure_mobile_approvals (user_id, status, expires_at)
  `).run();
}

async function ensurePushSubscriptionTable(db) {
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

async function sendApprovalNotification(db, env, request) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) {
    return { status: 'not_configured' };
  }
  await ensurePushSubscriptionTable(db);
  const subscriptions = await db.prepare(`
    SELECT endpoint, p256dh, auth, app_origin
    FROM fuzz_push_subscriptions WHERE user_id = ?
  `).bind(request.userId).all();
  const targets = subscriptions.results || [];
  if (!targets.length) return { status: 'not_subscribed' };

  let delivered = 0;
  for (const subscription of targets) {
    try {
      const response = await sendWebPush(subscription, {
        title: 'Fuzz — Kirish so‘rovi',
        body: `${request.desktopInfo.name} qurilmasidan kirish tasdig‘ini so‘rayapti.`,
        url: `${subscription.app_origin}/secure-approval/${request.id}`,
        tag: `fuzz-secure-approval-${request.id}`,
      }, env);
      if (response.status === 404 || response.status === 410) {
        await db.prepare('DELETE FROM fuzz_push_subscriptions WHERE endpoint = ?')
          .bind(subscription.endpoint).run();
        continue;
      }
      if (!response.ok) {
        throw new Error(`Push service returned HTTP ${response.status}`);
      }
      delivered += 1;
    } catch (error) {
      console.error('[secure-mobile-approval] Push delivery failed:', error?.message || error);
    }
  }
  return { status: delivered ? 'sent' : 'failed' };
}

app.get('/push/public-key', (c) => {
  const publicKey = typeof c.env.VAPID_PUBLIC_KEY === 'string' ? c.env.VAPID_PUBLIC_KEY.trim() : '';
  if (!publicKey) return c.json({ error: 'Telefon push notification xizmati sozlanmagan' }, 503);
  return c.json({ publicKey });
});

app.post('/push/subscriptions', requireAuth, async (c) => {
  try {
    const body = await c.req.json();
    const subscription = body?.subscription;
    const endpoint = typeof subscription?.endpoint === 'string' ? subscription.endpoint : '';
    const p256dh = typeof subscription?.keys?.p256dh === 'string' ? subscription.keys.p256dh : '';
    const auth = typeof subscription?.keys?.auth === 'string' ? subscription.keys.auth : '';
    const appOrigin = c.req.header('Origin') || '';
    let normalizedOrigin;
    try {
      normalizedOrigin = new URL(appOrigin);
    } catch {
      return c.json({ error: 'Fuzz ilova manzili noto‘g‘ri' }, 400);
    }
    if (normalizedOrigin.protocol !== 'https:' || !isAllowedPushEndpoint(endpoint)
      || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh)
      || !/^[A-Za-z0-9_-]{16,64}$/.test(auth)) {
      return c.json({ error: 'Push notification obunasi noto‘g‘ri' }, 400);
    }

    await ensurePushSubscriptionTable(c.env.DB);
    const now = Date.now();
    await c.env.DB.prepare(`
      INSERT INTO fuzz_push_subscriptions
        (id, user_id, endpoint, p256dh, auth, app_origin, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET
        user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        app_origin = excluded.app_origin,
        updated_at = excluded.updated_at
    `).bind(
      crypto.randomUUID(),
      c.get('user').id,
      endpoint,
      p256dh,
      auth,
      normalizedOrigin.origin,
      now,
      now,
    ).run();
    return c.json({ success: true });
  } catch (error) {
    console.error('[secure-mobile-approval] Push subscription could not be saved:', error?.message || error);
    return c.json({ error: 'Telefon notification obunasini saqlab bo‘lmadi' }, 500);
  }
});

app.post('/push/unsubscribe', requireAuth, async (c) => {
  try {
    const body = await c.req.json();
    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint : '';
    if (!endpoint) return c.json({ error: 'Push obunasi topilmadi' }, 400);
    await ensurePushSubscriptionTable(c.env.DB);
    await c.env.DB.prepare('DELETE FROM fuzz_push_subscriptions WHERE user_id = ? AND endpoint = ?')
      .bind(c.get('user').id, endpoint).run();
    return c.json({ success: true });
  } catch (error) {
    console.error('[secure-mobile-approval] Push subscription could not be removed:', error?.message || error);
    return c.json({ error: 'Telefon notification obunasini o‘chirib bo‘lmadi' }, 500);
  }
});

app.post('/start', async (c) => {
  try {
    const body = await c.req.json();
    const challenge = await findFuzzSecureChallenge(c.env.DB, c.env, body.setupToken, 'enroll');
    if (!challenge?.challenge.pending_secret) {
      return c.json({ error: 'Fuzz Secure sozlash so‘rovi eskirgan', code: 'SETUP_EXPIRED' }, 410);
    }

    await ensureFuzzSecureSchema(c.env.DB);
    const user = await c.env.DB.prepare('SELECT role, secure_secret FROM users WHERE id = ?')
      .bind(challenge.payload.sub).first();
    if (!user || user.role === 'banned' || user.secure_secret) {
      return c.json({ error: 'Fuzz Secure mobil orqali tasdiqlanmadi', code: 'SETUP_UNAVAILABLE' }, 409);
    }

    await ensureApprovalTable(c.env.DB);
    const now = Date.now();
    await c.env.DB.prepare('DELETE FROM fuzz_secure_mobile_approvals WHERE expires_at <= ?')
      .bind(now).run();
    const activeRequest = await c.env.DB.prepare(`
      SELECT id FROM fuzz_secure_mobile_approvals
      WHERE challenge_id = ? AND status = 'pending' AND expires_at > ? LIMIT 1
    `).bind(challenge.challenge.id, now).first();
    if (activeRequest) {
      return c.json({ error: 'Ushbu qurilmaga yuborilgan so‘rovga javob kutilmoqda' }, 409);
    }
    const id = crypto.randomUUID();
    const requestToken = createOpaqueToken();
    const rawInfo = body.desktopInfo && typeof body.desktopInfo === 'object' ? body.desktopInfo : {};
    const desktopInfo = {
      name: typeof rawInfo.name === 'string' ? rawInfo.name.trim().slice(0, 80) : 'Desktop',
      platform: typeof rawInfo.platform === 'string' ? rawInfo.platform.trim().slice(0, 80) : '',
      userAgent: typeof rawInfo.userAgent === 'string' ? rawInfo.userAgent.trim().slice(0, 240) : '',
    };
    const expiresAt = Math.min(now + APPROVAL_TTL_MS, Number(challenge.challenge.expires_at));
    await c.env.DB.prepare(`
      INSERT INTO fuzz_secure_mobile_approvals
        (id, challenge_id, user_id, request_token_hash, status, desktop_info, created_at, expires_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)
    `).bind(
      id,
      challenge.challenge.id,
      challenge.payload.sub,
      await hashOpaqueToken(requestToken),
      JSON.stringify(desktopInfo),
      now,
      expiresAt,
    ).run();

    let pushNotification = { status: 'failed' };
    try {
      pushNotification = await sendApprovalNotification(c.env.DB, c.env, {
        id,
        userId: challenge.payload.sub,
        desktopInfo,
      });
    } catch (error) {
      console.error('[secure-mobile-approval] Push notification setup failed:', error?.message || error);
    }
    return c.json({ requestId: id, requestToken, expiresAt, pushNotification });
  } catch (error) {
    console.error('[secure-mobile-approval] Request creation failed:', error?.message || error);
    return c.json({ error: 'Mobil tasdiqlash so‘rovini yuborib bo‘lmadi' }, 500);
  }
});

app.post('/status', async (c) => {
  try {
    const body = await c.req.json();
    const requestToken = typeof body.requestToken === 'string' ? body.requestToken : '';
    if (!requestToken) return c.json({ error: 'Tasdiqlash so‘rovi topilmadi' }, 400);
    await ensureApprovalTable(c.env.DB);
    const request = await c.env.DB.prepare(`
      SELECT status, expires_at FROM fuzz_secure_mobile_approvals WHERE request_token_hash = ?
    `).bind(await hashOpaqueToken(requestToken)).first();
    if (!request || Number(request.expires_at) <= Date.now()) {
      return c.json({ status: 'expired' });
    }
    return c.json({ status: request.status, expiresAt: Number(request.expires_at) });
  } catch (error) {
    console.error('[secure-mobile-approval] Status lookup failed:', error?.message || error);
    return c.json({ error: 'Mobil tasdiqlash holatini tekshirib bo‘lmadi' }, 500);
  }
});

app.get('/pending', requireAuth, async (c) => {
  try {
    await ensureApprovalTable(c.env.DB);
    const now = Date.now();
    const rows = await c.env.DB.prepare(`
      SELECT id, desktop_info, created_at, expires_at
      FROM fuzz_secure_mobile_approvals
      WHERE user_id = ? AND status = 'pending' AND expires_at > ?
      ORDER BY created_at DESC LIMIT 10
    `).bind(c.get('user').id, now).all();
    return c.json({
      requests: (rows.results || []).map((request) => ({
        id: request.id,
        desktopInfo: JSON.parse(request.desktop_info),
        createdAt: Number(request.created_at),
        expiresAt: Number(request.expires_at),
      })),
    });
  } catch (error) {
    console.error('[secure-mobile-approval] Pending requests lookup failed:', error?.message || error);
    return c.json({ error: 'Mobil tasdiqlash so‘rovlarini olib bo‘lmadi' }, 500);
  }
});

app.get('/:id', requireAuth, async (c) => {
  try {
    const id = c.req.param('id');
    if (!REQUEST_ID_RE.test(id)) return c.json({ error: 'Tasdiqlash so‘rovi topilmadi' }, 404);
    await ensureApprovalTable(c.env.DB);
    const request = await c.env.DB.prepare(`
      SELECT id, status, desktop_info, created_at, expires_at
      FROM fuzz_secure_mobile_approvals WHERE id = ? AND user_id = ?
    `).bind(id, c.get('user').id).first();
    if (!request) return c.json({ error: 'Tasdiqlash so‘rovi topilmadi' }, 404);
    const status = Number(request.expires_at) <= Date.now() && request.status === 'pending'
      ? 'expired'
      : request.status;
    return c.json({
      id: request.id,
      status,
      desktopInfo: JSON.parse(request.desktop_info),
      createdAt: Number(request.created_at),
      expiresAt: Number(request.expires_at),
    });
  } catch (error) {
    console.error('[secure-mobile-approval] Request lookup failed:', error?.message || error);
    return c.json({ error: 'Tasdiqlash so‘rovini olib bo‘lmadi' }, 500);
  }
});

async function decideRequest(c, status) {
  const id = c.req.param('id');
  if (!REQUEST_ID_RE.test(id)) return c.json({ error: 'Tasdiqlash so‘rovi topilmadi' }, 404);
  await ensureApprovalTable(c.env.DB);
  const result = await c.env.DB.prepare(`
    UPDATE fuzz_secure_mobile_approvals SET status = ?, decided_at = ?
    WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at > ?
      AND EXISTS (
        SELECT 1 FROM fuzz_secure_challenges
        WHERE id = fuzz_secure_mobile_approvals.challenge_id
          AND user_id = ? AND purpose = 'enroll' AND used_at IS NULL AND expires_at > ?
      )
  `).bind(status, Date.now(), id, c.get('user').id, Date.now(), c.get('user').id, Date.now()).run();
  if (result?.meta?.changes !== 1) {
    return c.json({ error: 'So‘rov muddati tugagan yoki avval javob berilgan', code: 'APPROVAL_EXPIRED' }, 410);
  }
  return c.json({ status });
}

app.post('/:id/approve', requireAuth, async (c) => {
  try {
    return await decideRequest(c, 'approved');
  } catch (error) {
    console.error('[secure-mobile-approval] Approval failed:', error?.message || error);
    return c.json({ error: 'Kirishga ruxsat berib bo‘lmadi' }, 500);
  }
});

app.post('/:id/reject', requireAuth, async (c) => {
  try {
    return await decideRequest(c, 'rejected');
  } catch (error) {
    console.error('[secure-mobile-approval] Rejection failed:', error?.message || error);
    return c.json({ error: 'So‘rovni rad etib bo‘lmadi' }, 500);
  }
});

export default app;
