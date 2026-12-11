import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';

export default function AdminApiPlans() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');

  const loadPlans = async () => {
    setLoading(true);
    try {
      const result = await api.get('/api/admin/api-plans');
      setPlans((result.plans || []).map((plan) => ({ ...plan, price_usd: String(plan.price_usd) })));
    } catch (error) {
      toastError(error.message || t('admin.apiPlansLoadError'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadPlans(); }, []);

  const updatePlan = async (event, plan) => {
    event.preventDefault();
    setSavingId(plan.id);
    try {
      const result = await api.put(`/api/admin/api-plans/${plan.id}`, {
        price_usd: Number(plan.price_usd),
        active: plan.active,
      });
      setPlans((current) => current.map((item) => item.id === plan.id
        ? { ...result.plan, price_usd: String(result.plan.price_usd) }
        : item));
      success(t('admin.apiPlanSaved'));
    } catch (error) {
      toastError(error.message || t('admin.apiPlanSaveError'));
    } finally {
      setSavingId('');
    }
  };

  return (
    <div style={{ maxWidth: 850, margin: '0 auto' }}>
      <h1 style={{ color: '#f5eeee' }}>{t('admin.apiPlans')}</h1>
      <p style={{ color: '#b9a6a2', lineHeight: 1.6 }}>{t('admin.apiPlansHint')}</p>
      {loading ? <p style={{ color: '#b9a6a2' }}>{t('common.loading')}</p> : (
        <div style={{ display: 'grid', gap: '0.8rem' }}>
          {plans.map((plan) => (
            <form key={plan.id} onSubmit={(event) => updatePlan(event, plan)} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', alignItems: 'center', gap: '1rem', padding: '1rem', background: '#241411', border: '1px solid #48201a', borderRadius: 8 }}>
              <div>
                <strong style={{ display: 'block', color: '#f5eeee' }}>{plan.name}</strong>
                <small style={{ color: '#b9a6a2' }}>{plan.duration_days} {t('admin.days')}</small>
              </div>
              <label style={{ color: '#b9a6a2' }}>
                {t('admin.apiPlanPrice')}
                <input
                  type="number"
                  min="0"
                  max="10000"
                  step="0.01"
                  required
                  value={plan.price_usd}
                  onChange={(event) => setPlans((current) => current.map((item) => item.id === plan.id ? { ...item, price_usd: event.target.value } : item))}
                  style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '0.3rem', padding: '0.6rem', background: '#100b0a', border: '1px solid #48201a', borderRadius: 4, color: '#f5eeee' }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', color: '#b9a6a2' }}>
                <input type="checkbox" checked={Boolean(plan.active)} onChange={(event) => setPlans((current) => current.map((item) => item.id === plan.id ? { ...item, active: event.target.checked } : item))} />
                {t('admin.active')}
              </label>
              <button type="submit" className="btn btn-primary" disabled={savingId === plan.id}>
                {savingId === plan.id ? t('admin.saving') : t('common.save')}
              </button>
            </form>
          ))}
        </div>
      )}
    </div>
  );
}
