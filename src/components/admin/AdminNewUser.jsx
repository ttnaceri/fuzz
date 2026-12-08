import { useState } from 'react';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';

export default function AdminNewUser() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();

  const [form, setForm] = useState({
    username: '',
    email: '',
    telegramId: '',
    balance: '0',
  });
  const [activation, setActivation] = useState(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.username || !form.email) {
      return toastError(t('common.error') || 'Barcha maydonlarni to\'ldiring');
    }

    setLoading(true);
    try {
      const result = await api.post('/api/admin/users', {
        username: form.username,
        email: form.email,
        telegramId: form.telegramId.trim() || null,
        balance: Number(form.balance),
      });

      success(t('common.success') || 'Foydalanuvchi yaratildi!');
      setActivation({
        username: result.user.username,
        code: result.activationCode,
        expiresAt: result.expiresAt,
      });
      setForm({ username: '', email: '', telegramId: '', balance: '0' });
    } catch (err) {
      toastError(err.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  const inputStyle = {
    width: '100%',
    padding: '0.8rem',
    backgroundColor: '#100b0a',
    border: '1px solid #48201a',
    borderRadius: '4px',
    color: '#f5eeee',
    outline: 'none',
    fontSize: '1rem',
    boxSizing: 'border-box',
  };

  const labelStyle = {
    display: 'block',
    color: '#b9a6a2',
    fontSize: '0.85rem',
    marginBottom: '0.4rem',
  };

  return (
    <div>
      <h1 style={{ color: '#f5eeee', marginBottom: '1.5rem' }}>
        <i className="fa-solid fa-user-plus"></i> {t('admin.addUser') || 'Yangi foydalanuvchi qo\'shish'}
      </h1>

      <div style={{ backgroundColor: '#241411', padding: '2rem', borderRadius: '8px', border: '1px solid #48201a', maxWidth: '600px' }}>
        {activation && (
          <div role="status" style={{ backgroundColor: '#100b0a', border: '1px solid #43b581', borderRadius: '6px', padding: '1rem', marginBottom: '1rem', color: '#f5eeee' }}>
            <strong>{t('admin.activationCode')}: {activation.username}</strong>
            <p style={{ color: '#b9a6a2' }}>{t('admin.activationCodeHelp')}</p>
            <code style={{ display: 'block', fontSize: '1.2rem', letterSpacing: '0.12em', wordBreak: 'break-word', userSelect: 'all' }}>{activation.code}</code>
            <small style={{ display: 'block', color: '#b9a6a2', marginTop: '0.5rem' }}>
              {t('admin.activationCodeExpires')}: {new Date(activation.expiresAt).toLocaleString()}
            </small>
          </div>
        )}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          
          <div>
            <label style={labelStyle}>{t('profile.username') || 'Username'}</label>
            <input
              type="text"
              style={inputStyle}
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              required
            />
          </div>

          <div>
            <label style={labelStyle}>{t('profile.email') || 'Email'}</label>
            <input
              type="email"
              style={inputStyle}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              required
            />
          </div>

          {/* YANGI: Telegram ID */}
          <div>
            <label style={labelStyle}>{t('admin.telegramId') || 'Telegram ID'}</label>
            <input
              type="text"
              style={inputStyle}
              value={form.telegramId}
              onChange={(e) => setForm({ ...form, telegramId: e.target.value.replace(/\D/g, '').slice(0, 15) })}
              placeholder={t('admin.telegramIdHint') || '5801429782'}
            />
            <small style={{ color: '#6b524e', fontSize: '0.75rem', marginTop: '0.2rem', display: 'block' }}>
              {t('admin.telegramIdHint') || 'Faqat raqamlar (masalan: 5801429782)'}
            </small>
          </div>

          <div>
            <label style={labelStyle}>{t('wallet.balance') || 'Balans ($)'}</label>
            <input
              type="number"
              style={inputStyle}
              value={form.balance}
              onChange={(e) => setForm({ ...form, balance: e.target.value })}
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            style={{ marginTop: '1rem', padding: '0.8rem', backgroundColor: '#43b581', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}
          >
            {loading ? t('common.loading') : (t('admin.createUser') || 'Yaratish')}
          </button>
        </form>
      </div>
    </div>
  );
}