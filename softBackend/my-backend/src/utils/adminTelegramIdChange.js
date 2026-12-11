const CODE_TTL_MS = 5 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;

async function ensureAdminTelegramIdChangeTable(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS admin_telegram_id_changes (
      user_id TEXT PRIMARY KEY,
      old_telegram_id TEXT NOT NULL,
      new_telegram_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )
  `).run();
}

async function hashCode(code) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function requestAdminTelegramIdChange({
  db,
  botToken,
  oldTelegramId,
  newTelegramId,
  fetchImpl = fetch,
}) {
  if (!botToken) return { status: 500, error: 'BOT_TOKEN sozlanmagan' };
  if (oldTelegramId === newTelegramId) {
    return { status: 400, error: 'Eski va yangi Telegram ID bir xil' };
  }

  const user = await db.prepare('SELECT id, username FROM users WHERE telegram_id = ?')
    .bind(oldTelegramId).first();
  if (!user) return { status: 404, error: 'Eski Telegram ID bilan foydalanuvchi topilmadi' };

  const existing = await db.prepare('SELECT id FROM users WHERE telegram_id = ? AND id != ?')
    .bind(newTelegramId, user.id).first();
  if (existing) return { status: 409, error: 'Yangi Telegram ID boshqa foydalanuvchiga biriktirilgan' };

  const code = String(100 + (crypto.getRandomValues(new Uint16Array(1))[0] % 900));
  const codeHash = await hashCode(code);
  const now = Date.now();
  await ensureAdminTelegramIdChangeTable(db);
  await db.prepare(`
    INSERT INTO admin_telegram_id_changes (
      user_id, old_telegram_id, new_telegram_id, code_hash, expires_at, attempts, created_at
    ) VALUES (?, ?, ?, ?, ?, 0, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      old_telegram_id = excluded.old_telegram_id,
      new_telegram_id = excluded.new_telegram_id,
      code_hash = excluded.code_hash,
      expires_at = excluded.expires_at,
      attempts = 0,
      created_at = excluded.created_at
  `).bind(user.id, oldTelegramId, newTelegramId, codeHash, now + CODE_TTL_MS, now).run();

  try {
    const response = await fetchImpl(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: newTelegramId,
        text: `Fuzz Telegram ID o'zgartirish kodi: <code>${code}</code>\nKod 5 daqiqa amal qiladi. Agar bu so'rov sizniki bo'lmasa, xabarni e'tiborsiz qoldiring.`,
        parse_mode: 'HTML',
      }),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) {
      console.error('[edittgid] Telegram code delivery failed:', result.description || response.status);
      await db.prepare('DELETE FROM admin_telegram_id_changes WHERE user_id = ? AND code_hash = ?')
        .bind(user.id, codeHash).run();
      return {
        status: 502,
        error: result.description || 'Kod Telegram orqali yuborilmadi. Yangi ID botni ishga tushirganini tekshiring.',
      };
    }
  } catch (error) {
    console.error('[edittgid] Telegram code delivery failed:', error);
    await db.prepare('DELETE FROM admin_telegram_id_changes WHERE user_id = ? AND code_hash = ?')
      .bind(user.id, codeHash).run();
    return { status: 502, error: 'Kod Telegram orqali yuborilmadi. Keyinroq qayta urinib ko‘ring.' };
  }

  return {
    status: 200,
    message: `Tasdiqlash kodi ${newTelegramId} raqamiga yuborildi. Kod 5 daqiqa amal qiladi. O‘zgartirish uchun: edittgid verify ${oldTelegramId} <3_xonali_kod>`,
  };
}

export async function verifyAdminTelegramIdChange({ db, oldTelegramId, code }) {
  if (!/^\d{3}$/.test(code || '')) {
    return { status: 400, error: 'Foydalanish: edittgid verify <eski_id> <3_xonali_kod>' };
  }

  const pending = await db.prepare(`
    SELECT user_id, old_telegram_id, new_telegram_id, code_hash, expires_at, attempts
    FROM admin_telegram_id_changes WHERE old_telegram_id = ?
  `).bind(oldTelegramId).first();
  if (!pending) return { status: 404, error: 'Bu Telegram ID uchun faol tasdiqlash kodi topilmadi' };

  if (Number(pending.expires_at) <= Date.now()) {
    await db.prepare('DELETE FROM admin_telegram_id_changes WHERE user_id = ?')
      .bind(pending.user_id).run();
    return { status: 400, error: 'Tasdiqlash kodi muddati tugagan. Yangi kod so‘rang.' };
  }

  if (await hashCode(code) !== pending.code_hash) {
    const attempts = Number(pending.attempts) + 1;
    await db.prepare('UPDATE admin_telegram_id_changes SET attempts = ? WHERE user_id = ?')
      .bind(attempts, pending.user_id).run();
    if (attempts >= MAX_CODE_ATTEMPTS) {
      await db.prepare('DELETE FROM admin_telegram_id_changes WHERE user_id = ?')
        .bind(pending.user_id).run();
      return { status: 400, error: 'Kod 5 marta noto‘g‘ri kiritildi. Yangi kod so‘rang.' };
    }
    return { status: 400, error: `Kod noto‘g‘ri. Qolgan urinishlar: ${MAX_CODE_ATTEMPTS - attempts}` };
  }

  const update = await db.prepare(`
    UPDATE users SET telegram_id = ?
    WHERE id = ? AND telegram_id = ?
      AND NOT EXISTS (SELECT 1 FROM users WHERE telegram_id = ? AND id != ?)
  `).bind(
    pending.new_telegram_id,
    pending.user_id,
    pending.old_telegram_id,
    pending.new_telegram_id,
    pending.user_id,
  ).run();

  await db.prepare('DELETE FROM admin_telegram_id_changes WHERE user_id = ?')
    .bind(pending.user_id).run();

  if (!update.meta?.changes) {
    return { status: 409, error: 'Telegram ID o‘zgarmadi: eski ID biriktirilmagan yoki yangi ID band.' };
  }
  return { status: 200, message: `Telegram ID ${pending.new_telegram_id} ga muvaffaqiyatli o‘zgartirildi.` };
}
