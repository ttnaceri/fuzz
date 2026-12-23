import { useEffect, useState } from 'react';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';
import { api } from '../services/api.js';
import { realtimeClient } from '../services/realtimeClient.js';

export default function NotificationsPage() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [notices, setNotices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [markingAllRead, setMarkingAllRead] = useState(false);

  useEffect(() => {
    let active = true;
    const loadNotices = () => {
      api.get('/api/creator/notices')
        .then((data) => {
          if (active) setNotices(data.notices || []);
        })
        .catch((error) => {
          if (active) toastError(error.message || t('common.error'));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    loadNotices();
    const unsubscribe = realtimeClient.subscribeWithFallback(['creator.notice.created'], loadNotices);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [t, toastError]);

  const markRead = async (notice) => {
    try {
      await api.patch(`/api/creator/notices/${notice.id}/read`, {});
      setNotices((current) => current.map((item) => (
        item.id === notice.id ? { ...item, read_at: new Date().toISOString() } : item
      )));
    } catch (error) {
      toastError(error.message || t('common.error'));
    }
  };

  const markAllRead = async () => {
    setMarkingAllRead(true);
    try {
      await api.patch('/api/creator/notices/read-all', {});
      const readAt = new Date().toISOString();
      setNotices((current) => current.map((notice) => (
        notice.read_at ? notice : { ...notice, read_at: readAt }
      )));
      success(t('discover.markAllReadSuccess'));
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setMarkingAllRead(false);
    }
  };

  const unreadCount = notices.filter((notice) => !notice.read_at).length;
  const visibleNotices = notices.filter((notice) => (
    filter === 'all'
    || (filter === 'unread' && !notice.read_at)
    || (filter === 'read' && notice.read_at)
  ));

  return (
    <div className="page discover-page">
      <div className="section__header">
        <h1 className="page-title">{t('discover.notifications')}</h1>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={markAllRead}
          disabled={loading || markingAllRead || unreadCount === 0}
        >
          {markingAllRead ? t('common.loading') : t('discover.markAllRead')}
        </button>
      </div>
      <div role="group" aria-label={t('discover.notifications')} style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
        {[
          ['all', t('discover.allNotices')],
          ['unread', `${t('discover.unreadNotices')} (${unreadCount})`],
          ['read', t('discover.readNotices')],
        ].map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={filter === value ? 'btn btn-primary' : 'btn btn-secondary'}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {loading ? <p>{t('common.loading')}</p> : notices.length === 0 ? (
        <p className="text-muted">{t('discover.noNotices')}</p>
      ) : visibleNotices.length === 0 ? (
        <p className="text-muted">{t(filter === 'unread' ? 'discover.noUnreadNotices' : 'discover.noReadNotices')}</p>
      ) : (
        <div className="creator-review-list">
          {visibleNotices.map((notice) => (
            <article className={`creator-notice${notice.read_at ? '' : ' is-unread'}`} key={notice.id}>
              <div>
                <p>{notice.message}</p>
                <small>{new Date(notice.created_at).toLocaleString()}</small>
              </div>
              {!notice.read_at && (
                <button type="button" className="btn btn-secondary" onClick={() => markRead(notice)}>
                  {t('discover.markRead')}
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
