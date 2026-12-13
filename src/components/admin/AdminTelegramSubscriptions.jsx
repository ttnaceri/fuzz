import { useCallback, useEffect, useState } from 'react';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';
import { api } from '../services/api.js';

const EMPTY_FORM = {
  title: '',
  chatId: '',
  inviteUrl: '',
  subscriptionType: 'mandatory',
};

export default function AdminTelegramSubscriptions() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [subscriptions, setSubscriptions] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadSubscriptions = useCallback(async () => {
    try {
      const data = await api.get('/api/admin/telegram/subscriptions');
      setSubscriptions(data.subscriptions || []);
      setError('');
    } catch (loadError) {
      setError(loadError.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadSubscriptions();
  }, [loadSubscriptions]);

  const updateForm = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
  };

  const addSubscription = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.post('/api/admin/telegram/subscriptions', form);
      setForm(EMPTY_FORM);
      success(t('telegramSubscriptions.added'));
      await loadSubscriptions();
    } catch (requestError) {
      toastError(requestError.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const removeSubscription = async (subscription) => {
    if (!window.confirm(t('telegramSubscriptions.deleteConfirm').replace('{title}', subscription.title))) return;
    setBusy(true);
    try {
      await api.delete(`/api/admin/telegram/subscriptions/${encodeURIComponent(subscription.id)}`);
      setSubscriptions((current) => current.filter((item) => item.id !== subscription.id));
      success(t('telegramSubscriptions.deleted'));
    } catch (requestError) {
      toastError(requestError.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <h1 className="page-title">{t('telegramSubscriptions.title')}</h1>
      <p className="text-muted">{t('telegramSubscriptions.description')}</p>
      <p className="text-muted">{t('telegramSubscriptions.botAdminHint')}</p>

      <form className="creator-panel" onSubmit={addSubscription}>
        <div className="form-group">
          <label className="form-label" htmlFor="subscription-title">{t('telegramSubscriptions.name')}</label>
          <input
            id="subscription-title"
            className="form-input"
            value={form.title}
            onChange={updateForm('title')}
            maxLength={120}
            required
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="subscription-chat-id">{t('telegramSubscriptions.chatId')}</label>
          <input
            id="subscription-chat-id"
            className="form-input"
            value={form.chatId}
            onChange={updateForm('chatId')}
            placeholder="-1001234567890 or @channel"
            maxLength={40}
            required
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="subscription-invite">{t('telegramSubscriptions.inviteUrl')}</label>
          <input
            id="subscription-invite"
            className="form-input"
            type="url"
            value={form.inviteUrl}
            onChange={updateForm('inviteUrl')}
            placeholder="https://t.me/..."
            maxLength={300}
            required
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="subscription-type">{t('telegramSubscriptions.type')}</label>
          <select
            id="subscription-type"
            className="form-input"
            value={form.subscriptionType}
            onChange={updateForm('subscriptionType')}
          >
            <option value="mandatory">{t('telegramSubscriptions.mandatory')}</option>
            <option value="optional">{t('telegramSubscriptions.optional')}</option>
          </select>
        </div>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? t('common.loading') : t('telegramSubscriptions.add')}
        </button>
      </form>

      {error && <p className="form-error" role="alert">{error}</p>}
      <section className="creator-review-list">
        <h2>{t('telegramSubscriptions.listTitle')}</h2>
        {loading ? <p>{t('common.loading')}</p> : subscriptions.length === 0 ? (
          <p className="text-muted">{t('telegramSubscriptions.empty')}</p>
        ) : subscriptions.map((subscription) => (
          <article className="creator-review-card" key={subscription.id}>
            <div>
              <strong>{subscription.title}</strong>
              <p>{subscription.chat_id}</p>
              <a href={subscription.invite_url} target="_blank" rel="noreferrer">{subscription.invite_url}</a>
            </div>
            <div className="creator-review-card__actions">
              <span className="badge badge-warning">
                {t(subscription.subscription_type === 'mandatory'
                  ? 'telegramSubscriptions.mandatory'
                  : 'telegramSubscriptions.optional')}
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => removeSubscription(subscription)}
              >
                {t('common.delete')}
              </button>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
