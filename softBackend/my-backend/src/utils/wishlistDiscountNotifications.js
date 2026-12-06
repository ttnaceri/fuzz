const messages = {
  uz: {
    text: (title, discount) => `🎮 Wishlist'ingizdagi "${title}" o'yiniga ${discount}% chegirma boshlandi!`,
    button: "O'yinni ko'rish",
  },
  ru: {
    text: (title, discount) => `🎮 Скидка ${discount}% на игру «${title}» из вашего списка желаемого!`,
    button: "Посмотреть игру",
  },
  en: {
    text: (title, discount) => `🎮 ${discount}% off ${title} from your wishlist!`,
    button: "View game",
  },
};

export async function notifyWishlistDiscount(env, game) {
  const recipients = await env.DB.prepare(`
    SELECT u.telegram_id, MIN(u.language) AS language
    FROM user_wishlist uw
    JOIN users u ON u.id = uw.user_id
    WHERE uw.game_id = ?
      AND u.telegram_id IS NOT NULL
      AND TRIM(u.telegram_id) != ''
    GROUP BY u.telegram_id
  `).bind(game.id).all();

  const users = recipients.results || [];
  if (!users.length) return { sent: 0, failed: 0 };
  if (!env.BOT_TOKEN) {
    console.warn(`[wishlist-discount] BOT_TOKEN missing; skipped ${users.length} recipient(s) for game ${game.id}`);
    return { sent: 0, failed: users.length };
  }

  let sent = 0;
  let failed = 0;
  const url = `https://fuzz-tau.vercel.app/game/${encodeURIComponent(game.id)}`;

  for (let index = 0; index < users.length; index += 5) {
    const batch = users.slice(index, index + 5);
    const results = await Promise.all(batch.map(async (user) => {
      const language = messages[user.language] ? user.language : 'uz';
      const message = messages[language];
      try {
        const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: user.telegram_id,
            text: message.text(game.title, game.discount),
            reply_markup: {
              inline_keyboard: [[{ text: message.button, url }]],
            },
          }),
        });
        const result = await response.json();
        if (!response.ok || !result.ok) {
          console.error(`[wishlist-discount] Telegram rejected notification for game ${game.id}: ${result.description || response.status}`);
          return false;
        }
        return true;
      } catch (error) {
        console.error(`[wishlist-discount] Could not notify Telegram user for game ${game.id}:`, error);
        return false;
      }
    }));

    sent += results.filter(Boolean).length;
    failed += results.filter((result) => !result).length;
  }

  return { sent, failed };
}
