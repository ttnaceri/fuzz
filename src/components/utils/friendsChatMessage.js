const CHAT_IMAGE_PREFIX = 'fuzz-image:';
const CHAT_IMAGE_PATH_PATTERN = /^\/api\/images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAT_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

export const MAX_CHAT_IMAGE_BYTES = 1024 * 1024;

export function getChatImageValidationError(file) {
  if (!file || !CHAT_IMAGE_TYPES.has(file.type)) return 'invalidType';
  if (file.size > MAX_CHAT_IMAGE_BYTES) return 'tooLarge';
  return null;
}

export function createFriendChatImageMessage(url, caption = '') {
  if (typeof url !== 'string' || !CHAT_IMAGE_PATH_PATTERN.test(url)) return null;
  return `${CHAT_IMAGE_PREFIX}${JSON.stringify({
    url,
    caption: typeof caption === 'string' ? caption : '',
  })}`;
}

export function parseFriendChatImageMessage(message) {
  if (typeof message !== 'string' || !message.startsWith(CHAT_IMAGE_PREFIX)) return null;

  try {
    const attachment = JSON.parse(message.slice(CHAT_IMAGE_PREFIX.length));
    if (
      typeof attachment?.url !== 'string'
      || !CHAT_IMAGE_PATH_PATTERN.test(attachment.url)
      || (attachment.caption !== undefined && typeof attachment.caption !== 'string')
    ) {
      return null;
    }
    return { url: attachment.url, caption: attachment.caption || '' };
  } catch {
    return null;
  }
}
