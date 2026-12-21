import { Hono } from 'hono';
import { requireAuth } from './middleware/auth.js';

const AI_MODEL = '@cf/meta/llama-3.2-3b-instruct';
const MAX_MESSAGES = 20;
const MAX_MESSAGE_LENGTH = 4_000;
const MAX_INPUT_LENGTH = 12_000;
const REQUESTS_PER_MINUTE = 10;
const SYSTEM_PROMPT = 'You are Mening AI’im, a helpful assistant for Fuzz users. Reply in the user’s language. Be accurate, clear, and concise.';

const app = new Hono();
const schemaPromises = new WeakMap();

export function normalizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    throw new Error(`Xabarlar soni 1 dan ${MAX_MESSAGES} tagacha bo‘lishi kerak.`);
  }

  let totalLength = 0;
  const normalized = messages.map((message) => {
    if (
      !message
      || !['user', 'assistant'].includes(message.role)
      || typeof message.content !== 'string'
    ) {
      throw new Error('Suhbat xabarlari formati noto‘g‘ri.');
    }

    const content = message.content.trim();
    if (!content || content.length > MAX_MESSAGE_LENGTH) {
      throw new Error(`Har bir xabar 1 dan ${MAX_MESSAGE_LENGTH} ta belgigacha bo‘lishi kerak.`);
    }
    totalLength += content.length;
    return { role: message.role, content };
  });

  if (normalized[normalized.length - 1].role !== 'user') {
    throw new Error('Suhbat oxiridagi xabar foydalanuvchidan bo‘lishi kerak.');
  }
  if (totalLength > MAX_INPUT_LENGTH) {
    throw new Error(`Suhbat matni ${MAX_INPUT_LENGTH} ta belgidan oshmasligi kerak.`);
  }

  return [{ role: 'system', content: SYSTEM_PROMPT }, ...normalized];
}

async function ensureRateLimitSchema(db) {
  let schema = schemaPromises.get(db);
  if (!schema) {
    schema = db.prepare(`
      CREATE TABLE IF NOT EXISTS ai_request_limits (
        user_id TEXT PRIMARY KEY,
        window_start INTEGER NOT NULL,
        request_count INTEGER NOT NULL DEFAULT 0
      )
    `).run();
    schemaPromises.set(db, schema);
  }

  try {
    await schema;
  } catch (error) {
    schemaPromises.delete(db);
    throw error;
  }
}

async function reserveRequest(db, userId) {
  await ensureRateLimitSchema(db);
  const windowStart = Math.floor(Date.now() / 60_000);
  await db.prepare(`
    INSERT INTO ai_request_limits (user_id, window_start, request_count)
    VALUES (?, ?, 1)
    ON CONFLICT(user_id) DO UPDATE SET
      request_count = CASE
        WHEN ai_request_limits.window_start = excluded.window_start
          THEN ai_request_limits.request_count + 1
        ELSE 1
      END,
      window_start = excluded.window_start
  `).bind(userId, windowStart).run();
  const usage = await db.prepare(
    'SELECT request_count FROM ai_request_limits WHERE user_id = ?'
  ).bind(userId).first();
  return Number(usage?.request_count || 0);
}

app.post('/chat', requireAuth, async (c) => {
  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'So‘rov JSON formatida bo‘lishi kerak.' }, 400);
  }

  let messages;
  try {
    messages = normalizeMessages(body?.messages);
  } catch (error) {
    return c.json({ error: error.message }, 400);
  }

  if (!c.env.AI) {
    return c.json({ error: 'Cloudflare Workers AI binding sozlanmagan.' }, 503);
  }

  const user = c.get('user');
  let requestCount;
  try {
    requestCount = await reserveRequest(c.env.DB, String(user.id));
  } catch (error) {
    console.error('[AI] So‘rov limitini tekshirib bo‘lmadi.', error);
    return c.json({ error: 'AI so‘rov limitini tekshirishda xatolik yuz berdi.' }, 500);
  }

  if (requestCount > REQUESTS_PER_MINUTE) {
    return c.json({ error: 'Bir daqiqada 10 ta AI so‘rovi yuborish mumkin. Biroz kutib qayta urinib ko‘ring.' }, 429);
  }

  let stream;
  try {
    stream = await c.env.AI.run(AI_MODEL, {
      messages,
      max_tokens: 1024,
      temperature: 0.7,
    }, { stream: true });
  } catch (error) {
    console.error('[AI] Workers AI so‘rovi bajarilmadi.', error);
    return c.json({ error: 'Cloudflare AI hozir javob bera olmadi. Keyinroq qayta urinib ko‘ring.' }, 502);
  }

  if (!stream || typeof stream.getReader !== 'function') {
    console.error('[AI] Workers AI kutilgan oqim formatini qaytarmadi.');
    return c.json({ error: 'Cloudflare AI javobi kutilgan formatda emas.' }, 502);
  }

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

export default app;
