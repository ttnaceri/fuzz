import { verifyPassword } from './password.js';
import { ensureAuthStateSchema } from './authState.js';
import { decryptFuzzSecureSecret, verifyFuzzSecureCode } from './fuzzSecure.js';
import { createSixDigitCode } from './oneTimeTokens.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CHANGE_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const SECURITY_CHANGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

async function hashChangeCode(env, challengeId, code, accountSide) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.JWT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${challengeId}:${accountSide}:${code}`),
  );
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sendTelegramCode(env, telegramId, code, side, fetchImpl) {
  try {
    const response = await fetchImpl(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: telegramId,
        text: `Fuzz akkauntining Telegram ID sini almashtirish kodi (${side} akkaunt): <code>${code}</code>. Kod bir marta ishlaydi va 5 daqiqa amal qiladi.`,
        parse_mode: 'HTML',
      }),
    });
    const result = await response.json();
    return response.ok && result.ok === true
      ? { ok: true }
      : { ok: false, error: result.description || `Telegram yuborish xatosi (${response.status})` };
  } catch (error) {
    return { ok: false, error: error?.message || 'Telegram kodini yuborib bo‘lmadi' };
  }
}

async function sendTelegramNotice(env, telegramId, text, fetchImpl) {
  const response = await fetchImpl(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: telegramId, text }),
  });
  const result = await response.json();
  return response.ok && result.ok === true
    ? { ok: true }
    : { ok: false, error: result.description || `Telegram yuborish xatosi (${response.status})` };
}

async function verifyAccountProof(db, env, userId, password, code) {
  if (typeof password !== 'string' || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    return { error: 'Parol va 6 xonali Fuzz Secure kodi kerak', status: 400 };
  }
  const user = await db.prepare('SELECT password, secure_secret, telegram_id, email FROM users WHERE id = ?')
    .bind(userId).first();
  if (!user || !(await verifyPassword(password, user.password)).ok) {
    return { error: 'Parol yoki Fuzz Secure kodi noto‘g‘ri', status: 401 };
  }
  if (!user.secure_secret) return { error: 'Fuzz Secure hali sozlanmagan', status: 409 };
  const secret = await decryptFuzzSecureSecret(user.secure_secret, env);
  if (!(await verifyFuzzSecureCode(secret, code))) {
    return { error: 'Parol yoki Fuzz Secure kodi noto‘g‘ri', status: 401 };
  }
  return { user };
}

export async function changeProfileEmail({ db, env, userId, email, confirmEmail, password, code, fetchImpl = fetch }) {
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!EMAIL_PATTERN.test(normalizedEmail) || normalizedEmail.length > 254) {
    return { status: 400, error: 'Email formati noto‘g‘ri' };
  }
  if (normalizedEmail !== String(confirmEmail || '').trim().toLowerCase()) {
    return { status: 400, error: 'Email manzillar mos kelmadi' };
  }
  const proof = await verifyAccountProof(db, env, userId, password, code);
  if (proof.error) return { status: proof.status, error: proof.error };
  if (proof.user.email?.toLowerCase() === normalizedEmail) {
    return { status: 200, email: normalizedEmail, changed: false };
  }

  await ensureAuthStateSchema(db);
  const now = Date.now();
  const result = await db.batch([
    db.prepare(`
      UPDATE users SET email = ?, auth_version = COALESCE(auth_version, 0) + 1,
        security_restricted_until = ?
      WHERE id = ? AND NOT EXISTS (
        SELECT 1 FROM users WHERE lower(email) = lower(?) AND id != ?
      )
    `).bind(normalizedEmail, now + SECURITY_CHANGE_COOLDOWN_MS, userId, normalizedEmail, userId),
    db.prepare(`
      INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
      SELECT ?, ?, 'email_changed', NULL, ?
      WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND lower(email) = lower(?))
    `).bind(crypto.randomUUID(), userId, now, userId, normalizedEmail),
  ]);
  if (result?.[0]?.meta?.changes !== 1) {
    return { status: 409, error: 'Bu email boshqa akkauntda ishlatilgan' };
  }
  if (result?.[1]?.meta?.changes !== 1) {
    throw new Error('Email security event was not recorded');
  }

  if (proof.user.telegram_id && env.BOT_TOKEN) {
    try {
      const notice = await sendTelegramNotice(
        env,
        proof.user.telegram_id,
        'Fuzz akkauntingizdagi email profili o‘zgartirildi. Email tizimga kirish yoki parol tiklash uchun ishlatilmaydi.',
        fetchImpl,
      );
      if (!notice.ok) console.error('[account-email] Telegram notification failed:', notice.error);
    } catch (error) {
      console.error('[account-email] Telegram notification failed:', error?.message || error);
    }
  }
  return { status: 200, email: normalizedEmail, changed: true };
}

export async function ensureTelegramChangeTable(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS user_telegram_change_challenges (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE,
      old_telegram_id TEXT NOT NULL,
      new_telegram_id TEXT NOT NULL,
      old_code_hash TEXT NOT NULL,
      new_code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      used_at TEXT
    )
  `).run();
}

export async function startTelegramIdChange({
  db,
  env,
  userId,
  newTelegramId,
  password,
  code,
  fetchImpl = fetch,
}) {
  const newId = String(newTelegramId || '').trim();
  if (!/^\d{6,15}$/.test(newId)) return { status: 400, error: 'Noto‘g‘ri Telegram ID' };
  if (!env.BOT_TOKEN) return { status: 503, error: 'Telegram bot hozir mavjud emas' };
  const proof = await verifyAccountProof(db, env, userId, password, code);
  if (proof.error) return { status: proof.status, error: proof.error };
  const oldId = String(proof.user.telegram_id || '');
  if (!/^\d{6,15}$/.test(oldId)) {
    return { status: 409, error: 'Eski Telegram akkaunt tasdiqlanmagan. Fuzz Support bilan bog‘laning.' };
  }
  if (oldId === newId) return { status: 400, error: 'Yangi Telegram ID joriy ID bilan bir xil' };
  const existing = await db.prepare('SELECT id FROM users WHERE telegram_id = ? AND id != ?')
    .bind(newId, userId).first();
  if (existing) return { status: 409, error: 'Bu Telegram ID boshqa akkauntga biriktirilgan' };

  await ensureTelegramChangeTable(db);
  const now = Date.now();
  const pending = await db.prepare(`
    SELECT created_at FROM user_telegram_change_challenges WHERE user_id = ?
  `).bind(userId).first();
  if (pending && Number(pending.created_at) > now - 60_000) {
    return { status: 429, error: 'Yangi kodni bir daqiqadan so‘ng so‘rang' };
  }

  const id = crypto.randomUUID();
  const oldCode = createSixDigitCode();
  let newCode = createSixDigitCode();
  while (newCode === oldCode) newCode = createSixDigitCode();
  const [oldCodeHash, newCodeHash] = await Promise.all([
    hashChangeCode(env, id, oldCode, 'old'),
    hashChangeCode(env, id, newCode, 'new'),
  ]);
  await db.prepare(`
    INSERT INTO user_telegram_change_challenges
      (id, user_id, old_telegram_id, new_telegram_id, old_code_hash, new_code_hash, expires_at, attempts, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      id = excluded.id, old_telegram_id = excluded.old_telegram_id,
      new_telegram_id = excluded.new_telegram_id, old_code_hash = excluded.old_code_hash,
      new_code_hash = excluded.new_code_hash, expires_at = excluded.expires_at,
      attempts = 0, created_at = excluded.created_at, used_at = NULL
  `).bind(id, userId, oldId, newId, oldCodeHash, newCodeHash, now + CHANGE_TTL_MS, now).run();

  const [oldDelivery, newDelivery] = await Promise.all([
    sendTelegramCode(env, oldId, oldCode, 'eski', fetchImpl),
    sendTelegramCode(env, newId, newCode, 'yangi', fetchImpl),
  ]);
  if (!oldDelivery.ok || !newDelivery.ok) {
    await db.prepare('DELETE FROM user_telegram_change_challenges WHERE id = ?').bind(id).run();
    console.error('[account-telegram] Code delivery failed:', oldDelivery.error || newDelivery.error);
    return { status: 502, error: 'Kodlar ikkala Telegram akkauntga yuborilmadi. Har ikkala akkaunt botni ishga tushirganini tekshiring.' };
  }
  return { status: 200, expiresAt: now + CHANGE_TTL_MS };
}

export async function completeTelegramIdChange({ db, env, userId, oldCode, newCode, fetchImpl = fetch }) {
  if (!/^\d{6}$/.test(String(oldCode || '')) || !/^\d{6}$/.test(String(newCode || ''))) {
    return { status: 400, error: 'Har ikkala Telegram kodini kiriting' };
  }
  await ensureTelegramChangeTable(db);
  const now = Date.now();
  const challenge = await db.prepare(`
    SELECT * FROM user_telegram_change_challenges WHERE user_id = ?
  `).bind(userId).first();
  if (!challenge || challenge.used_at || Number(challenge.expires_at) <= now || Number(challenge.attempts) >= MAX_ATTEMPTS) {
    return { status: 410, error: 'Telegram tasdiqlash so‘rovi eskirgan. Qaytadan boshlang.' };
  }
  const [oldHash, newHash] = await Promise.all([
    hashChangeCode(env, challenge.id, String(oldCode), 'old'),
    hashChangeCode(env, challenge.id, String(newCode), 'new'),
  ]);
  if (oldHash !== challenge.old_code_hash || newHash !== challenge.new_code_hash) {
    const attempt = await db.prepare(`
      UPDATE user_telegram_change_challenges SET attempts = attempts + 1
      WHERE id = ? AND attempts < ? AND used_at IS NULL AND expires_at > ?
    `).bind(challenge.id, MAX_ATTEMPTS, now).run();
    if (attempt?.meta?.changes === 1 && Number(challenge.attempts) + 1 >= MAX_ATTEMPTS) {
      await db.prepare('DELETE FROM user_telegram_change_challenges WHERE id = ?').bind(challenge.id).run();
    }
    return { status: 401, error: 'Tasdiqlash kodlari noto‘g‘ri yoki so‘rov eskirgan' };
  }

  await ensureAuthStateSchema(db);
  const claimId = crypto.randomUUID();
  const result = await db.batch([
    db.prepare(`
      UPDATE user_telegram_change_challenges SET used_at = ?
      WHERE id = ? AND user_id = ? AND old_code_hash = ? AND new_code_hash = ?
        AND expires_at > ? AND attempts < ? AND used_at IS NULL
    `).bind(claimId, challenge.id, userId, oldHash, newHash, now, MAX_ATTEMPTS),
    db.prepare(`
      UPDATE users SET telegram_id = ?, auth_version = COALESCE(auth_version, 0) + 1,
        security_restricted_until = ?
      WHERE id = ? AND telegram_id = ?
        AND NOT EXISTS (SELECT 1 FROM users WHERE telegram_id = ? AND id != ?)
        AND EXISTS (
          SELECT 1 FROM user_telegram_change_challenges
          WHERE id = ? AND used_at = ?
        )
    `).bind(
      challenge.new_telegram_id,
      now + SECURITY_CHANGE_COOLDOWN_MS,
      userId,
      challenge.old_telegram_id,
      challenge.new_telegram_id,
      userId,
      challenge.id,
      claimId,
    ),
    db.prepare(`
      INSERT INTO auth_security_events (id, user_id, event_type, details, created_at)
      SELECT ?, ?, 'telegram_id_changed', NULL, ?
      WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND telegram_id = ?)
    `).bind(crypto.randomUUID(), userId, now, userId, challenge.new_telegram_id),
    db.prepare('DELETE FROM user_telegram_change_challenges WHERE id = ? AND used_at = ?')
      .bind(challenge.id, claimId),
  ]);
  if (result?.[0]?.meta?.changes !== 1
    || result?.[1]?.meta?.changes !== 1
    || result?.[2]?.meta?.changes !== 1) {
    if (result?.[0]?.meta?.changes === 1) {
      await db.prepare('DELETE FROM user_telegram_change_challenges WHERE id = ? AND used_at = ?')
        .bind(challenge.id, claimId).run();
    }
    return { status: 409, error: 'Telegram ID o‘zgarmadi. ID band bo‘lishi yoki akkaunt ma’lumoti yangilangani mumkin.' };
  }

  for (const telegramId of [challenge.old_telegram_id, challenge.new_telegram_id]) {
    try {
      const response = await sendTelegramNotice(
        env,
        telegramId,
        'Fuzz akkauntingizga bog‘langan Telegram ID o‘zgartirildi. Agar bu siz bo‘lmasangiz, Fuzz Support bilan darhol bog‘laning.',
        fetchImpl,
      );
      if (!response.ok) console.error('[account-telegram] Change notification failed:', response.error);
    } catch (error) {
      console.error('[account-telegram] Change notification failed:', error?.message || error);
    }
  }
  return { status: 200, telegramId: challenge.new_telegram_id };
}
