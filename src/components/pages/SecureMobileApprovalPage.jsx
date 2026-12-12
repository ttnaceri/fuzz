import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';

const cardStyle = {
  width: 'min(100%, 480px)',
  boxSizing: 'border-box',
  padding: '1.5rem',
  border: '1px solid #593026',
  borderRadius: 10,
  background: '#1d110e',
  color: '#f5eeee',
};

export default function SecureMobileApprovalPage() {
  const { requestId } = useParams();
  const { t } = useLanguage();
  const [request, setRequest] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadRequest = useCallback(async () => {
    try {
      const result = await api.get(`/api/auth/secure/mobile-approvals/${requestId}`);
      setRequest(result);
      setError('');
    } catch (loadError) {
      setError(loadError?.message || t('auth.mobileApprovalFailed'));
    } finally {
      setLoading(false);
    }
  }, [requestId, t]);

  useEffect(() => {
    loadRequest();
  }, [loadRequest]);

  const decide = async (action) => {
    setSubmitting(true);
    setError('');
    try {
      const result = await api.post(`/api/auth/secure/mobile-approvals/${requestId}/${action}`, {});
      setRequest((current) => ({ ...current, status: result.status }));
    } catch (decisionError) {
      setError(decisionError?.message || t('auth.mobileApprovalFailed'));
      await loadRequest();
    } finally {
      setSubmitting(false);
    }
  };

  const statusText = {
    approved: t('auth.mobileApprovalApproved'),
    rejected: t('auth.mobileApprovalRejected'),
    expired: t('auth.mobileApprovalExpired'),
  }[request?.status];
  const isPending = request?.status === 'pending';

  return (
    <main style={{ minHeight: '65vh', display: 'grid', placeItems: 'center', padding: '1rem' }}>
      <section style={cardStyle} aria-labelledby="mobile-approval-title">
        <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <i className="fa-solid fa-shield-halved" aria-hidden="true" style={{ fontSize: '2.5rem', color: '#f0b44d' }} />
          <h1 id="mobile-approval-title" style={{ color: '#f0b44d', fontSize: '1.25rem' }}>
            {t('auth.mobileApprovalTitle')}
          </h1>
          <p style={{ color: '#b9a6a2', lineHeight: 1.5 }}>{t('auth.mobileApprovalInfo')}</p>
        </div>

        {loading && <p role="status">{t('common.loading')}</p>}
        {error && <p role="alert" style={{ color: '#ed5555' }}>{error}</p>}
        {request?.desktopInfo && (
          <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, auto) 1fr', gap: '0.65rem', overflowWrap: 'anywhere' }}>
            <dt style={{ color: '#b9a6a2' }}>{t('auth.mobileApprovalDevice')}</dt>
            <dd style={{ margin: 0 }}>{request.desktopInfo.name}</dd>
            {request.desktopInfo.platform && (
              <>
                <dt style={{ color: '#b9a6a2' }}>{t('auth.mobileApprovalPlatform')}</dt>
                <dd style={{ margin: 0 }}>{request.desktopInfo.platform}</dd>
              </>
            )}
            {request.desktopInfo.userAgent && (
              <>
                <dt style={{ color: '#b9a6a2' }}>{t('auth.mobileApprovalBrowser')}</dt>
                <dd style={{ margin: 0, fontSize: '0.85rem' }}>{request.desktopInfo.userAgent}</dd>
              </>
            )}
            <dt style={{ color: '#b9a6a2' }}>{t('auth.mobileApprovalRequested')}</dt>
            <dd style={{ margin: 0 }}>
              <time dateTime={new Date(request.createdAt).toISOString()}>
                {new Date(request.createdAt).toLocaleString()}
              </time>
            </dd>
          </dl>
        )}

        {statusText && <p role="status" style={{ color: request.status === 'approved' ? '#43b581' : '#ed5555', textAlign: 'center' }}>{statusText}</p>}
        {isPending && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginTop: '1.5rem' }}>
            <button type="button" disabled={submitting || loading} onClick={() => decide('approve')} style={{ padding: '0.8rem', border: 0, borderRadius: 6, background: '#287348', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
              {t('auth.mobileApprovalAllow')}
            </button>
            <button type="button" disabled={submitting || loading} onClick={() => decide('reject')} style={{ padding: '0.8rem', border: 0, borderRadius: 6, background: '#8a1200', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
              {t('auth.mobileApprovalDeny')}
            </button>
          </div>
        )}
        <div style={{ textAlign: 'center', marginTop: '1.25rem' }}>
          <Link to="/" style={{ color: '#f0b44d' }}>{t('auth.mobileApprovalBack')}</Link>
        </div>
      </section>
    </main>
  );
}
