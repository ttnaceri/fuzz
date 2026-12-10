import { useEffect, useState } from 'react';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';

export default function AdminRecoveryReports() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const { error: toastError } = useToast();
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/api/admin/support/account-reports')
      .then((result) => setReports(result.reports || []))
      .catch((error) => toastError(error?.message || t('common.error')))
      .finally(() => setLoading(false));
  }, [t, toastError]);

  if (user?.role !== 'super_admin') {
    return <p role="alert" style={{ color: '#b9a6a2' }}>{t('admin.superAdminOnly')}</p>;
  }

  return (
    <section>
      <h1 style={{ color: '#f5eeee', marginBottom: '1.25rem' }}>{t('admin.accountHelpReports')}</h1>
      {loading && <p style={{ color: '#b9a6a2' }}>{t('common.loading')}</p>}
      {!loading && reports.length === 0 && <p style={{ color: '#b9a6a2' }}>{t('admin.noAccountHelpReports')}</p>}
      <div style={{ display: 'grid', gap: '0.75rem' }}>
        {reports.map((report) => (
          <article key={report.id} style={{ padding: '1rem', border: '1px solid #48201a', borderRadius: 8, background: '#1d110e' }}>
            <div style={{ color: '#f0b44d', fontWeight: 700 }}>{report.identifier}</div>
            <div style={{ color: '#d2c2bd', marginTop: '0.35rem' }}>{report.telegram_contact}</div>
            <div style={{ color: '#8f7a75', fontSize: '0.8rem', marginTop: '0.5rem' }}>
              {new Date(report.created_at).toLocaleString()} · {report.status}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
