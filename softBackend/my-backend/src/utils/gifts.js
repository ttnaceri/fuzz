import { resolveGameId } from './gameIds.js';

export const GIFT_CARD_AMOUNTS = [5, 10, 20, 30, 50, 70, 80, 100];

export class GiftTransferError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'GiftTransferError';
    this.status = status;
  }
}

async function findRecipient(db, senderId, recipientInput) {
  const identifier = String(recipientInput || '').trim();
  if (!identifier) throw new GiftTransferError('Username yoki Fuzz ID kiriting');

  const isFuzzId = /^\d{9}$/.test(identifier);
  const column = isFuzzId ? 'fuzz_id' : 'username';
  const recipient = await db.prepare(`
    SELECT id, username, fuzz_id, role
    FROM users
    WHERE ${column} = ? COLLATE NOCASE
  `).bind(identifier).first();

  if (!recipient) throw new GiftTransferError('Qabul qiluvchi topilmadi', 404);
  if (recipient.id === senderId) throw new GiftTransferError('O‘zingizga sovg‘a yubora olmaysiz');
  if (recipient.role === 'banned') throw new GiftTransferError('Bloklangan foydalanuvchiga sovg‘a yuborib bo‘lmaydi', 403);
  return recipient;
}

export async function transferGame(db, senderId, recipientInput, gameSelector) {
  const selector = String(gameSelector || '').trim();
  if (!selector) throw new GiftTransferError('Sovg‘a qilinadigan o‘yinni tanlang');

  const recipient = await findRecipient(db, senderId, recipientInput);
  const gameId = await resolveGameId(db, selector);
  let game = await db.prepare(`
    SELECT games.id, games.title
    FROM user_library
    JOIN games ON games.id = user_library.game_id
    WHERE user_library.user_id = ? AND games.id = ?
  `).bind(senderId, gameId).first();

  if (!game) {
    const matches = await db.prepare(`
      SELECT games.id, games.title
      FROM user_library
      JOIN games ON games.id = user_library.game_id
      WHERE user_library.user_id = ? AND LOWER(games.title) = LOWER(?)
      LIMIT 2
    `).bind(senderId, selector).all();
    if ((matches.results || []).length > 1) {
      throw new GiftTransferError('Bu nomdagi bir nechta o‘yin bor; sovg‘a sahifasidan o‘yinni tanlang', 409);
    }
    game = matches.results?.[0] || null;
  }

  if (!game) throw new GiftTransferError('Bu o‘yin inventaringizda topilmadi', 404);

  const alreadyOwned = await db.prepare(
    'SELECT id FROM user_library WHERE user_id = ? AND game_id = ?'
  ).bind(recipient.id, game.id).first();
  if (alreadyOwned) throw new GiftTransferError('Qabul qiluvchi bu o‘yinni allaqachon egallagan', 409);

  const newLibraryEntryId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(`
      INSERT INTO user_library (id, user_id, game_id)
      SELECT ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM user_library WHERE user_id = ? AND game_id = ?
      )
      AND EXISTS (
        SELECT 1 FROM users WHERE id = ? AND role != 'banned'
      )
      AND NOT EXISTS (
        SELECT 1 FROM user_library WHERE user_id = ? AND game_id = ?
      )
    `).bind(
      newLibraryEntryId,
      recipient.id,
      game.id,
      senderId,
      game.id,
      recipient.id,
      recipient.id,
      game.id,
    ),
    db.prepare(`
      DELETE FROM user_library
      WHERE user_id = ? AND game_id = ?
        AND EXISTS (
          SELECT 1 FROM user_library WHERE id = ? AND user_id = ? AND game_id = ?
        )
    `).bind(senderId, game.id, newLibraryEntryId, recipient.id, game.id),
  ]);

  if (results?.[0]?.meta?.changes !== 1 || !(results?.[1]?.meta?.changes > 0)) {
    throw new GiftTransferError('O‘yin egaligi o‘zgardi. Inventarni yangilab qayta urinib ko‘ring', 409);
  }
  return { gameTitle: game.title, recipientUsername: recipient.username };
}

export async function transferGiftCard(db, senderId, recipientInput, amountInput) {
  const amount = Number(amountInput);
  if (!GIFT_CARD_AMOUNTS.includes(amount)) {
    throw new GiftTransferError(`Miqdor quyidagilardan biri bo‘lishi kerak: $${GIFT_CARD_AMOUNTS.join(', $')}`);
  }

  const recipient = await findRecipient(db, senderId, recipientInput);
  const sender = await db.prepare('SELECT balance FROM users WHERE id = ?').bind(senderId).first();
  if (!sender) throw new GiftTransferError('Yuboruvchi topilmadi', 404);
  if (Number(sender.balance || 0) < amount) {
    throw new GiftTransferError('Balansingizda mablag‘ yetarli emas', 400);
  }

  const result = await db.prepare(`
    WITH eligible AS MATERIALIZED (
      SELECT sender.id AS sender_id, recipient.id AS recipient_id
      FROM users AS sender
      JOIN users AS recipient ON recipient.id = ?
      WHERE sender.id = ?
        AND sender.id != recipient.id
        AND sender.role != 'banned'
        AND recipient.role != 'banned'
        AND COALESCE(sender.balance, 0) >= ?
    )
    UPDATE users
    SET balance = CASE
      WHEN id = (SELECT sender_id FROM eligible) THEN ROUND(COALESCE(balance, 0) - ?, 2)
      WHEN id = (SELECT recipient_id FROM eligible) THEN ROUND(COALESCE(balance, 0) + ?, 2)
      ELSE balance
    END
    WHERE id IN (
      SELECT sender_id FROM eligible
      UNION ALL
      SELECT recipient_id FROM eligible
    )
  `).bind(recipient.id, senderId, amount, amount, amount).run();

  if (result?.meta?.changes !== 2) {
    throw new GiftTransferError('Balans o‘zgargan. Qayta tekshirib urinib ko‘ring', 409);
  }
  return { amount, recipientUsername: recipient.username };
}
