import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';

const EMPTY_FORM = {
  id: '',
  name: '',
  priceUsd: '',
  durationDays: '',
  refundWindowHours: '',
  refundAfterWindowUsd: '',
  active: true,
};

export default function AdminProStatus() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [plans, setPlans] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.get('/api/admin/pro-status');
      setPlans(data.plans || []);
    } catch (error) {
      toastError(error.message || t('common.error'));
    }
  }, [t, toastError]);

  useEffect(() => {
    const timeout = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timeout);
  }, [load]);

  const updateForm = (field) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((current) => ({ ...current, [field]: value }));
  };

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const payload = {
        ...form,
        priceUsd: Number(form.priceUsd),
        durationDays: form.durationDays === '' ? null : Number(form.durationDays),
        refundWindowHours: Number(form.refundWindowHours),
        refundAfterWindowUsd: Number(form.refundAfterWindowUsd),
      };
      if (editingId) {
        await api.put(`/api/admin/pro-status/${editingId}`, payload);
        success(t('admin.proStatusUpdated'));
      } else {
        await api.post('/api/admin/pro-status', payload);
        success(t('admin.proStatusCreated'));
      }
      setEditingId('');
      setForm(EMPTY_FORM);
      await load();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const edit = (plan) => {
    setEditingId(plan.id);
    setForm({
      id: plan.id,
      name: plan.name,
      priceUsd: String(plan.priceUsd),
      durationDays: plan.durationDays == null ? '' : String(plan.durationDays),
      refundWindowHours: String(Number(plan.refundWindowMs) / (60 * 60 * 1000)),
      refundAfterWindowUsd: String(plan.refundAfterWindowUsd),
      active: plan.active,
    });
  };

  const remove = async (plan) => {
    if (!window.confirm(t('admin.proStatusDeleteConfirm').replace('{name}', plan.name))) return;
    setBusy(true);
    try {
      await api.delete(`/api/admin/pro-status/${encodeURIComponent(plan.id)}`);
      success(t('admin.proStatusDeleted'));
      await load();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h1 className="page-title">{t('admin.proStatus')}</h1>
      <p className="text-muted">{t('admin.proStatusHint')}</p>

      <form className="creator-panel creator-form" onSubmit={submit}>
        <div className="form-group">
          <label className="form-label" htmlFor="pro-status-id">{t('admin.proStatusId')}</label>
          <input id="pro-status-id" className="form-input" required disabled={Boolean(editingId)} pattern="[a-z0-9_-]{3,80}" value={form.id} onChange={updateForm('id')} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pro-status-name">{t('admin.proStatusName')}</label>
          <input id="pro-status-name" className="form-input" required maxLength={80} value={form.name} onChange={updateForm('name')} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pro-status-price">{t('admin.proStatusPrice')}</label>
          <input id="pro-status-price" className="form-input" type="number" min="0" max="100000" step="0.01" required value={form.priceUsd} onChange={updateForm('priceUsd')} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pro-status-duration">{t('admin.proStatusDuration')}</label>
          <input id="pro-status-duration" className="form-input" type="number" min="1" max="3650" value={form.durationDays} onChange={updateForm('durationDays')} />
          <small className="text-muted">{t('admin.proStatusLifetimeHint')}</small>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pro-status-refund-window">{t('admin.proStatusRefundWindow')}</label>
          <input id="pro-status-refund-window" className="form-input" type="number" min="0" step="0.25" required value={form.refundWindowHours} onChange={updateForm('refundWindowHours')} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pro-status-refund-after">{t('admin.proStatusRefundAfter')}</label>
          <input id="pro-status-refund-after" className="form-input" type="number" min="0" max="100000" step="0.01" required value={form.refundAfterWindowUsd} onChange={updateForm('refundAfterWindowUsd')} />
        </div>
        <label className="creator-check">
          <input type="checkbox" checked={form.active} onChange={updateForm('active')} />
          <span>{t('admin.proStatusActive')}</span>
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? t('common.loading') : t(editingId ? 'admin.proStatusSave' : 'admin.proStatusCreate')}
        </button>
        {editingId && (
          <button type="button" className="btn btn-secondary" onClick={() => {
            setEditingId('');
            setForm(EMPTY_FORM);
          }}>
            {t('common.cancel')}
          </button>
        )}
      </form>

      <section className="creator-review-list">
        {plans.map((plan) => (
          <article className="creator-review-card" key={plan.id}>
            <div>
              <strong>{plan.name}</strong>
              <p>{plan.id} · ${Number(plan.priceUsd).toFixed(2)} · {plan.durationDays == null
                ? t('admin.proStatusLifetime')
                : `${plan.durationDays} ${t('admin.proStatusDays')}`}</p>
              <small>{t('admin.proStatusRefundWindow')}: {Number(plan.refundWindowMs) / (60 * 60 * 1000)}h · {t('admin.proStatusRefundAfter')}: ${Number(plan.refundAfterWindowUsd).toFixed(2)}</small>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button type="button" className="btn btn-secondary" onClick={() => edit(plan)}>{t('admin.proStatusEdit')}</button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => remove(plan)}>{t('admin.proStatusDelete')}</button>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
