const ALLOWED_REALTIME_EVENTS = new Set([
  'account.updated',
  'creator.notice.created',
  'library.updated',
  'reseller.updated',
]);

export async function publishRealtimeEvent(env, userId, type) {
  if (!userId || !ALLOWED_REALTIME_EVENTS.has(type)) {
    console.error('[realtime] Event was not published because its recipient or type is invalid.');
    return;
  }
  if (!env?.USER_REALTIME_HUB) {
    console.error('[realtime] USER_REALTIME_HUB binding is not configured.');
    return;
  }

  try {
    const id = env.USER_REALTIME_HUB.idFromName(String(userId));
    const response = await env.USER_REALTIME_HUB.get(id).fetch('https://user-realtime.internal/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type }),
    });
    if (!response.ok) {
      console.error(`[realtime] Could not publish ${type}:`, response.status);
    }
  } catch (error) {
    console.error(`[realtime] Could not publish ${type}:`, error?.message || error);
  }
}

export async function publishRealtimeEvents(env, userId, types) {
  await Promise.all(types.map((type) => publishRealtimeEvent(env, userId, type)));
}
