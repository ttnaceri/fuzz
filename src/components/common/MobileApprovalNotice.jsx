import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';
import { isMobileDevice } from '../utils/device.js';

export default function MobileApprovalNotice() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const location = useLocation();
  const [request, setRequest] = useState(null);

  useEffect(() => {
    if (!user?.id || !isMobileDevice()) {
      setRequest(null);
      return undefined;
    }
    let active = true;
    let timer;
    const poll = async () => {
      try {
        const result = await api.get('/api/auth/secure/mobile-approvals/pending');
        if (active) setRequest(result.requests?.[0] || null);
      } catch (error) {
        if (active) console.error('[secure-mobile-approval] Could not check pending requests:', error);
      } finally {
        if (active) timer = setTimeout(poll, 5000);
      }
    };
    poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [user?.id]);

  if (!request || location.pathname.startsWith('/secure-approval/')) return null;

  return (
    <aside role="status" style={{ position: 'sticky', top: 0, zIndex: 1000, padding: '0.8rem 1rem', background: '#3a241c', borderBottom: '1px solid #8a4c38', color: '#f5eeee', textAlign: 'center' }}>
      <span>{t('auth.mobileApprovalNotification')}: <strong>{request.desktopInfo?.name || t('auth.mobileApprovalDevice')}</strong></span>
      {' '}
      <Link to={`/secure-approval/${request.id}`} style={{ color: '#f0b44d', fontWeight: 700 }}>
        {t('auth.mobileApprovalOpen')}
      </Link>
    </aside>
  );
}
