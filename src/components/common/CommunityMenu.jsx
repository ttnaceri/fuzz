import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { realtimeClient } from '../services/realtimeClient.js';
import { useLanguage } from '../context/useLanguage.js';

export default function CommunityMenu({ isAuthenticated, onNavigate }) {
  const { t } = useLanguage();
  const [onlineFriends, setOnlineFriends] = useState(0);

  useEffect(() => {
    if (!isAuthenticated) {
      setOnlineFriends(0);
      return undefined;
    }

    let active = true;
    const loadFriends = () => {
      api.get('/api/friends')
        .then((result) => {
          if (active) setOnlineFriends((result.friends || []).filter((friend) => friend.online).length);
        })
        .catch((error) => console.error('[community] Could not load online friends:', error?.message || error));
    };
    loadFriends();
    const unsubscribe = realtimeClient.subscribe('friends.updated', loadFriends);
    const interval = setInterval(loadFriends, 60_000);
    return () => {
      active = false;
      unsubscribe();
      clearInterval(interval);
    };
  }, [isAuthenticated]);

  return (
    <div className="commonbar__community">
      <button type="button" className="commonbar__link" aria-haspopup="true">
        {t('community.menu')}
      </button>
      <div className="commonbar__community-menu">
        <button type="button" onClick={() => onNavigate('/friends/add')}>
          <i className="fa-solid fa-user-plus" aria-hidden="true" />
          {t('community.addFriend')}
        </button>
        <button type="button" onClick={() => onNavigate('/friends')}>
          <i className="fa-solid fa-user-group" aria-hidden="true" />
          {t('community.friends').replace('{count}', String(onlineFriends))}
        </button>
        <button type="button" onClick={() => onNavigate('/friends/new-chat')}>
          <i className="fa-solid fa-message" aria-hidden="true" />
          {t('community.newChat')}
        </button>
      </div>
    </div>
  );
}
