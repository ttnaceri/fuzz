import { useEffect, useState } from 'react';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';
import { api } from '../services/api.js';
import { realtimeClient } from '../services/realtimeClient.js';

export default function NotificationsPage() {
  const { t } = useLanguage();
  const { error: toastError } = useToast();
  const [notices, setNotices] = useState([]);
  const [loading, setLoading] = useState(true);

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

  return (
    <div className="page discover-page">
      <h1 className="page-title">{t('discover.notifications')}</h1>
      {loading ? <p>{t('common.loading')}</p> : notices.length === 0 ? (
        <p className="text-muted">{t('discover.noNotices')}</p>
      ) : (
        <div className="creator-review-list">
          {notices.map((notice) => (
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
