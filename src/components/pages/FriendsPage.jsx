import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import { realtimeClient } from '../services/realtimeClient.js';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';

export default function FriendsPage() {
  const { t } = useLanguage();
  const { error: toastError, success } = useToast();
  const navigate = useNavigate();
  const [friends, setFriends] = useState([]);
  const [requests, setRequests] = useState({ incoming: [], outgoing: [] });
  const [friendLimit, setFriendLimit] = useState(20);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const [friendData, requestData] = await Promise.all([
        api.get('/api/friends'),
        api.get('/api/friends/requests'),
      ]);
      setFriends(friendData.friends || []);
      setFriendLimit(friendData.limit || 20);
      setRequests({ incoming: requestData.incoming || [], outgoing: requestData.outgoing || [] });
    } catch (error) {
      toastError(error.message || t('community.friendsLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t, toastError]);

  useEffect(() => {
    loadData();
    return realtimeClient.subscribeWithFallback(['friends.updated'], loadData, 30_000);
  }, [loadData]);

  const respond = async (requestId, action) => {
    try {
      await api.post(`/api/friends/requests/${encodeURIComponent(requestId)}/respond`, { action });
      success(t(action === 'accept' ? 'community.requestAccepted' : 'community.requestDeclined'));
      await loadData();
    } catch (error) {
      toastError(error.message || t('community.requestFailed'));
    }
  };

  const removeFriend = async (friend) => {
    if (!window.confirm(t('community.removeFriendConfirm').replace('{name}', friend.username))) return;
    try {
      await api.delete(`/api/friends/${encodeURIComponent(friend.id)}`);
      await loadData();
    } catch (error) {
      toastError(error.message || t('community.removeFriendFailed'));
    }
  };

  return (
    <div className="page friends-page">
      <header className="friends-page__heading">
        <div>
          <h1 className="page-title">{t('community.friends').replace('{count}', String(friends.filter((friend) => friend.online).length))}</h1>
          <p className="text-muted">{t('community.friendLimit').replace('{count}', String(friends.length)).replace('{limit}', String(friendLimit))}</p>
        </div>
        <div className="friends-page__actions">
          <Link className="btn btn-primary" to="/friends/add"><i className="fa-solid fa-user-plus" /> {t('community.addFriend')}</Link>
          <Link className="btn btn-secondary" to="/friends/new-chat"><i className="fa-solid fa-message" /> {t('community.newChat')}</Link>
        </div>
      </header>

      {loading ? <p className="text-muted">{t('common.loading')}</p> : (
        <>
          {requests.incoming.length > 0 && (
            <section className="friends-section">
              <h2>{t('community.incomingRequests')}</h2>
              <div className="friends-list">
                {requests.incoming.map((request) => (
                  <article className="friends-card friends-list__item" key={request.id}>
                    <span className="friends-list__avatar">{request.avatar_url ? <img src={request.avatar_url} alt="" /> : request.username?.[0]?.toUpperCase()}</span>
                    <span className="friends-list__identity"><strong>{request.username}</strong><small>{request.fuzz_login || request.fuzz_id || ''}</small></span>
                    <div className="friends-list__actions">
                      <button className="btn btn-primary btn-sm" onClick={() => respond(request.id, 'accept')}>{t('community.accept')}</button>
                      <button className="btn btn-secondary btn-sm" onClick={() => respond(request.id, 'decline')}>{t('community.decline')}</button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {friends.length ? (
            <section className="friends-section">
              <h2>{t('community.friends').replace('{count}', String(friends.filter((friend) => friend.online).length))}</h2>
              <div className="friends-list">
                {friends.map((friend) => (
                  <article className="friends-card friends-list__item" key={friend.id}>
                    <span className="friends-list__avatar">{friend.avatar_url ? <img src={friend.avatar_url} alt="" /> : friend.username?.[0]?.toUpperCase()}</span>
                    <span className="friends-list__identity"><strong>{friend.username}</strong><small>{friend.fuzz_login || friend.fuzz_id || ''}</small></span>
                    <span className={`friends-presence${friend.online ? ' is-online' : ''}`}>{friend.online ? t('community.online') : t('community.offline')}</span>
                    {friend.unread_count > 0 && <span className="friends-unread">{friend.unread_count}</span>}
                    <div className="friends-list__actions">
                      <button className="btn btn-primary btn-sm" onClick={() => navigate(`/friends/chat/${encodeURIComponent(friend.id)}`)}>{t('community.message')}</button>
                      <button className="btn btn-secondary btn-sm" onClick={() => removeFriend(friend)}>{t('community.removeFriend')}</button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ) : (
            <div className="friends-card friends-empty">{t('community.noFriends')} <Link to="/friends/add">{t('community.addFriend')}</Link></div>
          )}

          {requests.outgoing.length > 0 && (
            <section className="friends-section">
              <h2>{t('community.outgoingRequests')}</h2>
              <div className="friends-list">
                {requests.outgoing.map((request) => (
                  <div className="friends-card friends-list__item" key={request.id}>
                    <span className="friends-list__identity"><strong>{request.username}</strong><small>{request.fuzz_login || request.fuzz_id || ''}</small></span>
                    <span className="text-muted">{t('community.pending')}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
