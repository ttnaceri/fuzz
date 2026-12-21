import { config } from '../config/config.js';
import { parseFriendChatImageMessage } from '../utils/friendsChatMessage.js';

export default function FriendsChatMessageContent({ content, imageAlt }) {
  const attachment = parseFriendChatImageMessage(content);
  if (!attachment) return <p>{content}</p>;

  const imageUrl = `${config.apiBaseUrl.replace(/\/+$/, '')}${attachment.url}`;
  return (
    <div className="friends-chat__attachment">
      <a href={imageUrl} target="_blank" rel="noopener noreferrer">
        <img className="friends-chat__attachment-image" src={imageUrl} alt={imageAlt} loading="lazy" />
      </a>
      {attachment.caption && <p className="friends-chat__attachment-caption">{attachment.caption}</p>}
    </div>
  );
}
