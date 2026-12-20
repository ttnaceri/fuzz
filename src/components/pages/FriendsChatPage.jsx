import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { realtimeClient } from '../services/realtimeClient.js';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';

export default function FriendsChatPage() {
  const { friendId } = useParams();
  const { t, lang } = useLanguage();
  const { error: toastError } = useToast();
  const navigate = useNavigate();
  const [friends, setFriends] = useState([]);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const listRef = useRef(null);
  const activeFriend = friends.find((friend) => friend.id === friendId);

  const loadFriends = useCallback(async () => {
    try {
      const result = await api.get('/api/friends');
      setFriends(result.friends || []);
    } catch (error) {
      toastError(error.message || t('community.friendsLoadFailed'));
    }
  }, [t, toastError]);

  const loadMessages = useCallback(async () => {
    if (!friendId) return;
    try {
      const result = await api.get(`/api/friends/${encodeURIComponent(friendId)}/messages`);
      setMessages(result.messages || []);
      await api.post(`/api/friends/${encodeURIComponent(friendId)}/read`, {});
    } catch (error) {
      toastError(error.message || t('community.messagesLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [friendId, t, toastError]);

  useEffect(() => { loadFriends(); }, [loadFriends]);

  useEffect(() => {
    if (!friendId) return undefined;
    setLoading(true);
    loadMessages();
    const unsubscribeMessages = realtimeClient.subscribeWithFallback(
      ['chat.message'],
      (event) => {
        if (!event || event.data?.senderId === friendId) loadMessages();
      },
      20_000,
    );
    const unsubscribeFriends = realtimeClient.subscribe('friends.updated', loadFriends);
    return () => {
      unsubscribeMessages();
      unsubscribeFriends();
    };
  }, [friendId, loadFriends, loadMessages]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages]);

  const sendMessage = async (event) => {
    event.preventDefault();
    const message = draft.trim();
    if (!message || !friendId || sending) return;
    setSending(true);
    try {
      const result = await api.post(`/api/friends/${encodeURIComponent(friendId)}/messages`, { message });
      setMessages((current) => [...current, result.message]);
      setDraft('');
    } catch (error) {
      toastError(error.message || t('community.messageSendFailed'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="page friends-page friends-chat-page">
      <header className="friends-page__heading">
        <div>
          <Link to="/friends" className="text-muted">{t('community.backToFriends')}</Link>
          <h1 className="page-title">{friendId ? activeFriend?.username || t('community.chatTitle') : t('community.newChat')}</h1>
        </div>
        <Link className="btn btn-secondary" to="/friends">
          {t('community.friends').replace('{count}', String(friends.filter((friend) => friend.online).length))}
        </Link>
      </header>

      {!friendId ? (
        friends.length ? (
          <div className="friends-list">
            {friends.map((friend) => (
              <button className="friends-card friends-list__item" key={friend.id} onClick={() => navigate(`/friends/chat/${encodeURIComponent(friend.id)}`)}>
                <span className="friends-list__avatar">{friend.avatar_url ? <img src={friend.avatar_url} alt="" /> : friend.username?.[0]?.toUpperCase()}</span>
                <span className="friends-list__identity"><strong>{friend.username}</strong><small>{friend.fuzz_login || friend.fuzz_id || ''}</small></span>
                <span className={`friends-presence${friend.online ? ' is-online' : ''}`}>{friend.online ? t('community.online') : t('community.offline')}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="friends-card friends-empty">{t('community.noFriendsForChat')} <Link to="/friends/add">{t('community.addFriend')}</Link></div>
        )
      ) : (
        <section className="friends-chat friends-card" aria-label={t('community.chatTitle')}>
          <div className="friends-chat__messages" ref={listRef} aria-live="polite">
            {loading ? <p className="text-muted">{t('common.loading')}</p> : messages.length ? messages.map((message) => (
              <article className={`friends-chat__message${message.sender_id === friendId ? '' : ' is-own'}`} key={message.id}>
                <p>{message.message}</p>
                <time dateTime={new Date(message.created_at).toISOString()}>
                  {new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(new Date(message.created_at))}
                </time>
              </article>
            )) : <p className="friends-empty">{t('community.noMessages')}</p>}
          </div>
          <form className="friends-chat__form" onSubmit={sendMessage}>
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t('community.messagePlaceholder')}
              maxLength={2000}
              rows={2}
              aria-label={t('community.messagePlaceholder')}
            />
            <button type="submit" className="btn btn-primary" disabled={sending || !draft.trim()}>
              {sending ? t('common.loading') : t('community.send')}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
