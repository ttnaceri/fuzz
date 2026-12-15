import { useCallback, useEffect, useState } from 'react';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';
import Sidebar from '../common/Sidebar.jsx';

export default function ProStatusPage() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [data, setData] = useState({ balance: 0, plans: [], status: null });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api.get('/api/account/pro-status'));
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [t, toastError]);

  useEffect(() => {
    if (!user?.id) return;
    const timeout = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timeout);
  }, [load, user?.id]);

  const purchase = async (planId) => {
    setBusy(planId);
    try {
      const result = await api.post('/api/account/pro-status/purchase', { planId });
      setData((current) => ({ ...current, status: result.status }));
      success(t('proStatus.purchased'));
      await load();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setBusy('');
    }
  };

  const cancel = async () => {
    if (!window.confirm(t('proStatus.cancelConfirm'))) return;
    setBusy('cancel');
    try {
      const result = await api.post('/api/account/pro-status/cancel', {});
      success(t('proStatus.cancelled', { amount: Number(result.refundAmount || 0).toFixed(2) }));
      await load();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="with-sidebar">
      <Sidebar />
      <div style={{ flex: 1, padding: '1.5rem' }}>
        <h1 className="page-title">{t('proStatus.title')}</h1>
        <p className="text-muted">{t('proStatus.subtitle')}</p>

        {loading ? <p>{t('common.loading')}</p> : (
          <>
            {data.status && (
              <section className="card" style={{ padding: '1.25rem', marginBottom: '1.5rem', border: '1px solid #43b581' }}>
                <h2 style={{ marginTop: 0, color: '#43b581' }}>{data.status.name}</h2>
                <p>{t('proStatus.activeUntil')}: {data.status.expires_at
                  ? new Date(data.status.expires_at).toLocaleString()
                  : t('proStatus.lifetime')}</p>
                <button type="button" className="btn btn-danger" disabled={Boolean(busy)} onClick={cancel}>
                  {busy === 'cancel' ? t('common.loading') : t('proStatus.cancel')}
                </button>
              </section>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem' }}>
              {data.plans.map((plan) => {
                return (
                  <article key={plan.id} className="card" style={{ padding: '1.25rem', border: '1px solid #48201a' }}>
                    <h2 style={{ marginTop: 0, color: '#f0b44d' }}>{plan.name}</h2>
                    <p style={{ fontSize: '1.35rem', fontWeight: 'bold' }}>
                      ${Number(plan.priceUsd).toFixed(2)}
                      {plan.durationDays != null ? ` / ${plan.durationDays} ${t('admin.proStatusDays')}` : ''}
                    </p>
                    <ul style={{ color: '#d8cbc8', lineHeight: 1.7, paddingLeft: '1.25rem' }}>
                      <li>{t('proStatus.support')}</li>
                      {plan.id !== 'infinity' && <li>{t('proStatus.serverCreate')}</li>}
                      {plan.id === 'infinity' && <li>{t('proStatus.infinityServerCreate')}</li>}
                    </ul>
                    <p className="text-muted">{t(plan.id === 'infinity'
                      ? 'proStatus.infinityRefund'
                      : 'proStatus.proRefund')}</p>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={Boolean(data.status) || Boolean(busy)}
                      onClick={() => purchase(plan.id)}
                    >
                      {busy === plan.id ? t('common.loading') : t('proStatus.purchase')}
                    </button>
                  </article>
                );
              })}
            </div>

            <section className="card" style={{ padding: '1.25rem', marginTop: '1.5rem' }}>
              <h2>{t('proStatus.supportTitle')}</h2>
              <p className="text-muted">{t('proStatus.supportDescription')}</p>
              <a
                href="https://t.me/FuzzAppBot?text=%2Fhelp"
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary"
              >
                {t('proStatus.supportButton')}
              </a>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
