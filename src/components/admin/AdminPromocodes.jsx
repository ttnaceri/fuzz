import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';

function localDateTimeAfterDays(days) {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  date.setSeconds(0, 0);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export default function AdminPromocodes() {
  const { t } = useLanguage();
  const [promocodes, setPromocodes] = useState([]);
  const [games, setGames] = useState([]);
  const [form, setForm] = useState(() => ({
    code: '',
    discount_percent: '',
    credit_amount: '',
    discount_scope: 'all_games',
    game_id: '',
    expires_at: '',
    max_redemptions: '',
  }));
  const [loading, setLoading] = useState(false);
  const { success, error: toastError } = useToast();

  const loadPromocodes = async () => {
    try {
      const result = await api.get('/api/admin/promocodes');
      setPromocodes(result.promocodes || []);
    } catch (err) {
      toastError(err.message || t('admin.promoLoadError'));
    }
  };

  const loadGames = async () => {
    try {
      const result = await api.get('/api/admin/all-games');
      setGames(result.games || []);
    } catch (err) {
      toastError(err.message || t('admin.promoGamesLoadError'));
    }
  };

  useEffect(() => {
    loadPromocodes();
    loadGames();
  }, []);

  const handleCreate = async (event) => {
    event.preventDefault();
    if (!form.expires_at && !form.max_redemptions) {
      toastError(t('admin.promoExpiryRequired'));
      return;
    }
    if (form.discount_percent === '' && (!form.credit_amount || Number(form.credit_amount) <= 0)) {
      toastError(t('admin.promoRewardRequired'));
      return;
    }
    setLoading(true);
    try {
      await api.post('/api/admin/promocodes', {
        ...form,
        code: form.code.trim().toUpperCase(),
        discount_percent: form.discount_percent === '' ? null : Number(form.discount_percent),
        credit_amount: form.credit_amount === '' ? 0 : Number(form.credit_amount),
        game_id: form.discount_scope === 'specific_game' ? form.game_id : null,
        expires_at: form.expires_at ? new Date(form.expires_at).toISOString() : null,
        max_redemptions: form.max_redemptions === '' ? null : Number(form.max_redemptions),
      });
      success(t('admin.promoCreated'));
      setForm({
        code: '',
        discount_percent: '',
        credit_amount: '',
        discount_scope: 'all_games',
        game_id: '',
        expires_at: '',
        max_redemptions: '',
      });
      await loadPromocodes();
    } catch (err) {
      toastError(err.message || t('admin.promoCreateError'));
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (promo) => {
    if (!window.confirm(`${promo.code}: ${t('admin.promoDeleteConfirm')}`)) return;
    try {
      await api.delete(`/api/admin/promocodes/${promo.id}`);
      setPromocodes((current) => current.filter((item) => item.id !== promo.id));
      success(t('admin.promoDeleted'));
    } catch (err) {
      toastError(err.message || t('admin.promoDeleteError'));
    }
  };

  const inputStyle = {
    width: '100%',
    padding: '0.75rem',
    backgroundColor: '#100b0a',
    border: '1px solid #48201a',
    color: '#fff',
    borderRadius: '6px',
    boxSizing: 'border-box',
  };

  return (
    <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
      <header style={{ marginBottom: '1.5rem' }}>
        <h1 style={{ color: '#f5eeee', margin: 0 }}>{t('admin.promocodes')}</h1>
        <p style={{ color: '#b9a6a2', lineHeight: 1.6 }}>
          {t('admin.promoIntro')}
        </p>
      </header>

      <section style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '10px', border: '1px solid #48201a', marginBottom: '1.5rem' }}>
        <h2 style={{ color: '#f5eeee', fontSize: '1.1rem', marginTop: 0 }}>{t('admin.newPromocode')}</h2>
        <form onSubmit={handleCreate} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '1rem', alignItems: 'end' }}>
          <label style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>
            {t('admin.promoCode')}
            <input
              required
              minLength={3}
              maxLength={32}
              pattern="[A-Za-z0-9](?:[A-Za-z0-9_]|-){2,31}"
              value={form.code}
              onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })}
              placeholder={t('admin.promoCodePlaceholder')}
              autoComplete="off"
              style={{ ...inputStyle, marginTop: '0.4rem', textTransform: 'uppercase' }}
            />
          </label>
          <label style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>
            {t('admin.discountPercent')} ({t('admin.optional')})
            <input
              type="number"
              min="1"
              max="100"
              step="1"
              value={form.discount_percent}
              onChange={(event) => setForm({ ...form, discount_percent: event.target.value })}
              style={{ ...inputStyle, marginTop: '0.4rem' }}
            />
          </label>
          <label style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>
            {t('admin.promoWalletCredit')} ($)
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.credit_amount}
              onChange={(event) => setForm({ ...form, credit_amount: event.target.value })}
              placeholder="0.00"
              style={{ ...inputStyle, marginTop: '0.4rem' }}
            />
          </label>
          {form.discount_percent !== '' && (
            <label style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>
              {t('admin.promoDiscountScope')}
              <select
                value={form.discount_scope}
                onChange={(event) => setForm({ ...form, discount_scope: event.target.value, game_id: '' })}
                style={{ ...inputStyle, marginTop: '0.4rem' }}
              >
                <option value="all_games">{t('admin.promoAllGames')}</option>
                <option value="specific_game">{t('admin.promoSpecificGame')}</option>
              </select>
            </label>
          )}
          {form.discount_percent !== '' && form.discount_scope === 'specific_game' && (
            <label style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>
              {t('admin.promoTargetGame')}
              <select
                required
                value={form.game_id}
                onChange={(event) => setForm({ ...form, game_id: event.target.value })}
                style={{ ...inputStyle, marginTop: '0.4rem' }}
              >
                <option value="">{t('admin.promoSelectGame')}</option>
                {games.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}
              </select>
            </label>
          )}
          <label style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>
            {t('admin.expirationDate')} ({form.max_redemptions ? t('admin.optional') : t('admin.required')})
            <input
              type="datetime-local"
              required={!form.max_redemptions}
              min={localDateTimeAfterDays(0)}
              value={form.expires_at}
              onChange={(event) => setForm({ ...form, expires_at: event.target.value })}
              style={{ ...inputStyle, marginTop: '0.4rem' }}
            />
          </label>
          <label style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>
            {t('admin.promoMaxRedemptions')} ({form.expires_at ? t('admin.optional') : t('admin.required')})
            <input
              type="number"
              min="1"
              step="1"
              required={!form.expires_at}
              value={form.max_redemptions}
              onChange={(event) => setForm({ ...form, max_redemptions: event.target.value })}
              placeholder={t('admin.promoNoUsageLimit')}
              style={{ ...inputStyle, marginTop: '0.4rem' }}
            />
          </label>
          <p style={{ gridColumn: '1 / -1', color: '#b9a6a2', margin: 0, fontSize: '0.85rem' }}>
            {t('admin.promoExpiryRule')}
          </p>
          <button type="submit" className="btn btn-primary" disabled={loading} style={{ minHeight: '44px' }}>
            {loading ? t('admin.saving') : t('admin.createPromocode')}
          </button>
        </form>
      </section>

      <section style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '10px', border: '1px solid #48201a' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}>
          <h2 style={{ color: '#f5eeee', fontSize: '1.1rem', margin: 0 }}>{t('admin.activePromocodes')}</h2>
          <button type="button" className="btn btn-secondary" onClick={loadPromocodes}>{t('admin.refresh')}</button>
        </div>
        {promocodes.length === 0 ? (
          <p style={{ color: '#b9a6a2', margin: 0 }}>{t('admin.noPromocodes')}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '750px' }}>
              <thead>
                <tr style={{ color: '#b9a6a2', textAlign: 'left', borderBottom: '1px solid #48201a' }}>
                  <th style={{ padding: '0.8rem' }}>{t('admin.promoCode')}</th>
                  <th style={{ padding: '0.8rem' }}>{t('admin.promoRewards')}</th>
                  <th style={{ padding: '0.8rem' }}>{t('admin.redemptions')}</th>
                  <th style={{ padding: '0.8rem' }}>{t('admin.expirationDate')}</th>
                  <th style={{ padding: '0.8rem' }}>{t('admin.action')}</th>
                </tr>
              </thead>
              <tbody>
                {promocodes.map((promo) => (
                  <tr key={promo.id} style={{ color: '#f5eeee', borderBottom: '1px solid #48201a' }}>
                    <td style={{ padding: '0.8rem' }}><code style={{ color: '#f0b44d' }}>{promo.code}</code></td>
                    <td style={{ padding: '0.8rem' }}>
                      {Number(promo.credit_amount) > 0 && <div>${Number(promo.credit_amount).toFixed(2)} {t('admin.promoWalletCredit')}</div>}
                      {promo.discount_percent != null && (
                        <div>
                          {promo.discount_percent}% — {promo.discount_scope === 'specific_game' ? promo.game_title : t('admin.promoAllGames')}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '0.8rem' }}>
                      {promo.redemption_count}{promo.max_redemptions != null && ` / ${promo.max_redemptions}`}
                      {promo.max_redemptions != null && Number(promo.redemption_count) >= Number(promo.max_redemptions) && (
                        <div style={{ color: '#ed5555', fontSize: '0.75rem' }}>{t('admin.promoLimitReached')}</div>
                      )}
                    </td>
                    <td style={{ padding: '0.8rem', color: '#b9a6a2' }}>
                      {promo.expires_at ? formatDate(promo.expires_at) : t('admin.promoNoDateExpiry')}
                    </td>
                    <td style={{ padding: '0.8rem' }}>
                      <button type="button" className="btn btn-secondary" onClick={() => handleDelete(promo)} style={{ color: '#ed5555' }}>{t('admin.delete')}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
