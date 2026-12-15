import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';

const EMPTY_FORM = { title: '', product: '', currency: 'USD', repeatCount: 1 };

export default function AdminSpecialOrders() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [orders, setOrders] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.get('/api/admin/special-orders');
      setOrders(data.orders || []);
    } catch (error) {
      toastError(error.message || t('common.error'));
    }
  }, [t, toastError]);

  useEffect(() => {
    if (user?.role !== 'super_admin') return undefined;
    const timeout = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timeout);
  }, [load, user?.role]);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.post('/api/admin/special-orders', form);
      setForm(EMPTY_FORM);
      success(t('admin.specialOrderCreated'));
      await load();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (order) => {
    if (!window.confirm(t('admin.specialOrderDeleteConfirm').replace('{title}', order.title))) return;
    try {
      await api.delete(`/api/admin/special-orders/${order.id}`);
      success(t('admin.specialOrderDeleted'));
      await load();
    } catch (error) {
      toastError(error.message || t('common.error'));
    }
  };

  if (user?.role !== 'super_admin') {
    return <p role="alert" style={{ color: '#ed5555' }}>{t('admin.superAdminOnly')}</p>;
  }

  return (
    <div>
      <h1 className="page-title">{t('admin.specialOrders')}</h1>
      <p className="text-muted">{t('admin.specialOrdersHint')}</p>
      <form className="creator-panel creator-form" onSubmit={submit}>
        <div className="form-group">
          <label className="form-label" htmlFor="special-title">{t('admin.specialOrderTitle')}</label>
          <input id="special-title" className="form-input" required value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="special-product">{t('admin.specialOrderProduct')}</label>
          <input id="special-product" className="form-input" required value={form.product} onChange={(event) => setForm((current) => ({ ...current, product: event.target.value }))} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="special-currency">{t('admin.specialOrderCurrency')}</label>
          <input id="special-currency" className="form-input" required value={form.currency} onChange={(event) => setForm((current) => ({ ...current, currency: event.target.value }))} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="special-repeat">{t('admin.specialOrderRepeat')}</label>
          <input id="special-repeat" className="form-input" type="number" min="1" max="100" required value={form.repeatCount} onChange={(event) => setForm((current) => ({ ...current, repeatCount: event.target.value }))} />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('common.loading') : t('admin.specialOrderCreate')}</button>
      </form>

      <section className="creator-review-list">
        {orders.map((order) => (
          <article className="creator-review-card" key={order.id}>
            <div>
              <strong>{order.title}</strong>
              <p>{order.product} · {order.currency} · x{order.repeat_count}</p>
            </div>
            <button type="button" className="btn btn-danger" onClick={() => remove(order)}>{t('common.delete')}</button>
          </article>
        ))}
      </section>
    </div>
  );
}
