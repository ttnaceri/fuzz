import { useState, useEffect } from 'react';
import { api } from '../services/api.js';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import Sidebar from '../common/Sidebar.jsx';
import Loading from '../common/Loading.jsx';
import EmptyState from '../common/EmptyState.jsx';

export default function PurchasesPage() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [selectedReceipt, setSelectedReceipt] = useState(null);

  useEffect(() => {
    if (!user?.id) return;

    Promise.all([
      api.get(`/api/users/${user.id}/payments`),
      api.get('/api/marketplace/purchases'),
    ])
      .then(([paymentData, purchaseData]) => {
        setPayments([
          ...(paymentData.payments || []).map((payment) => ({ ...payment, direction: 'income' })),
          ...(purchaseData.purchases || []).map((purchase) => ({
            id: purchase.purchase_id,
            created_at: purchase.created_at,
            amount_usd: purchase.price,
            amount_uzs: null,
            direction: 'outcome',
            title: purchase.title,
          })),
        ]);
      })
      .catch(err => setError(err))
      .finally(() => setLoading(false));
  }, [user]);

  const exportToExcel = () => {
    if (payments.length === 0) return;
    const headers = [t('purchases.date'), t('purchases.amount'), t('purchases.value'), t('purchases.total')];
    const rows = payments.map(p => [
      new Date(p.created_at).toLocaleString(),
      p.direction === 'income' ? `$${Number(p.amount_usd).toFixed(2)}` : `-$${Number(p.amount_usd).toFixed(2)}`,
      p.direction === 'income' ? (p.amount_uzs ? `${Number(p.amount_uzs).toLocaleString()} UZS` : '—') : (p.title || '—'),
      `$${Number(p.amount_usd).toFixed(2)}`,
    ].join(','));
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `fuzz_purchases_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
  };

  const visiblePayments = payments.filter((payment) => (
    filter === 'all' || payment.direction === filter
  ));

  return (
    <div className="with-sidebar">
      <Sidebar />
      <div style={{ flex: 1, padding: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
          <h1 className="page-title" style={{ margin: 0 }}>{t('purchases.title')}</h1>
          {visiblePayments.length > 0 && (
            <button onClick={exportToExcel} style={{ padding: '0.6rem 1.2rem', backgroundColor: '#241411', color: '#43b581', border: '1px solid #43b581', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <i className="fa-solid fa-file-excel"></i> {t('purchases.exportExcel')}
            </button>
          )}
        </div>

        {loading && <Loading />}
        {error && <p style={{ color: '#ed5555' }}>{error.message}</p>}
        {!loading && !error && payments.length === 0 && (
          <EmptyState
            icon="fa-receipt"
            title={t('purchases.empty')}
            message={t('purchases.emptySub')}
          />
        )}
        {!loading && payments.length > 0 && (
          <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1rem' }}>
            {[
              ['all', t('purchases.all')],
              ['income', t('purchases.income')],
              ['outcome', t('purchases.outcome')],
            ].map(([key, label]) => (
              <button key={key} type="button" onClick={() => setFilter(key)} style={{ padding: '0.55rem 1rem', borderRadius: '6px', border: `1px solid ${filter === key ? '#f0b44d' : '#48201a'}`, background: filter === key ? '#48201a' : '#241411', color: '#f5eeee', cursor: 'pointer' }}>
                {label}
              </button>
            ))}
          </div>
        )}
        {!loading && visiblePayments.length > 0 && (
          <div style={{ backgroundColor: '#241411', borderRadius: '8px', border: '1px solid #48201a', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead style={{ backgroundColor: '#19100e', color: '#b9a6a2', fontSize: '0.85rem', textTransform: 'uppercase' }}>
                <tr>
                  <th style={{ padding: '1rem' }}>{t('purchases.date')}</th>
                  <th style={{ padding: '1rem' }}>{t('purchases.amount')}</th>
                  <th style={{ padding: '1rem' }}>{t('purchases.value')}</th>
                  <th style={{ padding: '1rem' }}>{t('purchases.total')}</th>
                </tr>
              </thead>
              <tbody>
                {visiblePayments.map((p, i) => (
                  <tr key={i} onClick={() => p.direction === 'income' && setSelectedReceipt(p)} style={{ borderTop: '1px solid #48201a', color: '#f5eeee', cursor: p.direction === 'income' ? 'pointer' : 'default' }}>
                    <td style={{ padding: '1rem' }}>{new Date(p.created_at).toLocaleString()}</td>
                    <td style={{ padding: '1rem', color: p.direction === 'income' ? '#43b581' : '#ed5555', fontWeight: 'bold' }}>
                      {p.direction === 'income' ? '+' : '-'}${Number(p.amount_usd).toFixed(2)}
                    </td>
                    <td style={{ padding: '1rem', color: '#b9a6a2' }}>
                      {p.direction === 'income'
                        ? (p.amount_uzs ? `${Number(p.amount_uzs).toLocaleString()} UZS` : '—')
                        : (p.title || '—')}
                    </td>
                    <td style={{ padding: '1rem', color: '#f5eeee', fontWeight: 'bold' }}>${Number(p.amount_usd).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {selectedReceipt && (
          <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.8)', display: 'grid', placeItems: 'center', padding: '1rem' }}>
            <div style={{ width: 'min(520px, 100%)', background: '#241411', border: '1px solid #48201a', borderRadius: '10px', padding: '1.5rem', color: '#f5eeee' }}>
              <h2>{t('purchases.receipt')}</h2>
              <p>{t('purchases.receiptNumber')}: {selectedReceipt.receipt_number || selectedReceipt.id}</p>
              <p>{t('purchases.date')}: {new Date(selectedReceipt.created_at).toLocaleString()}</p>
              <p>{t('purchases.amount')}: ${Number(selectedReceipt.amount_usd).toFixed(2)}</p>
              <p>{t('purchases.value')}: {selectedReceipt.amount_uzs ? `${Number(selectedReceipt.amount_uzs).toLocaleString()} UZS` : '—'}</p>
              <p>{t('purchases.paymentMethod')}: {selectedReceipt.payment_method || 'card'}</p>
              <button type="button" onClick={() => window.print()} className="btn btn-primary">{t('purchases.printReceipt')}</button>
              <button type="button" onClick={() => setSelectedReceipt(null)} className="btn btn-secondary" style={{ marginLeft: '0.75rem' }}>{t('common.close')}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}