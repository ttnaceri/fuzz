const schemaPromises = new WeakMap();

export async function ensureTelegramSubscriptionsSchema(db) {
  let migration = schemaPromises.get(db);
  if (!migration) {
    migration = (async () => {
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS telegram_subscriptions (
          id TEXT PRIMARY KEY,
          chat_id TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          invite_url TEXT NOT NULL,
          subscription_type TEXT NOT NULL CHECK (subscription_type IN ('optional', 'mandatory')),
          created_by TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();
    })();
    schemaPromises.set(db, migration);
  }
  try {
    await migration;
  } catch (error) {
    schemaPromises.delete(db);
    throw error;
  }
}

export function normalizeTelegramSubscription(body) {
  const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 120) : '';
  const chatId = typeof body?.chatId === 'string' ? body.chatId.trim() : '';
  const inviteUrl = typeof body?.inviteUrl === 'string' ? body.inviteUrl.trim() : '';
  const subscriptionType = body?.subscriptionType;
  let parsedUrl;
  try {
    parsedUrl = new URL(inviteUrl);
  } catch {
    parsedUrl = null;
  }

  if (!title) return { error: 'Nomni kiriting.' };
  if (!/^(?:-?\d{5,20}|@[A-Za-z0-9_]{5,32})$/.test(chatId) || chatId === '0') {
    return { error: 'Telegram kanal/guruh ID yoki @username noto‘g‘ri.' };
  }
  if (!parsedUrl || parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 't.me'
    || parsedUrl.pathname === '/') {
    return { error: 'Havola https://t.me/ bilan boshlanishi kerak.' };
  }
  if (!['optional', 'mandatory'].includes(subscriptionType)) {
    return { error: 'Obuna turi optional yoki mandatory bo‘lishi kerak.' };
  }

  return { value: { title, chatId, inviteUrl, subscriptionType } };
}
