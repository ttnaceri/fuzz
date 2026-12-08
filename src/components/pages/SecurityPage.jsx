import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../common/Sidebar.jsx';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { authService } from '../services/authService.js';

function PasswordChangeCard() {
  const { t } = useLanguage();
  const { success, error } = useToast();
  const [form, setForm] = useState({ oldPassword: '', newPassword: '', confirmPassword: '' });
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (form.newPassword.length < 6) {
      error(t('security.passwordMin'));
      return;
    }
    if (form.newPassword !== form.confirmPassword) {
      error(t('security.passwordMismatch'));
      return;
    }

    setLoading(true);
    try {
      await authService.changePassword({
        oldPassword: form.oldPassword,
        newPassword: form.newPassword,
      });
      setForm({ oldPassword: '', newPassword: '', confirmPassword: '' });
      success(t('security.passwordChanged'));
    } catch (requestError) {
      error(requestError.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
      <h2 style={{ color: '#f5eeee', fontSize: '1.1rem', marginBottom: '0.5rem' }}>
        <i className="fa-solid fa-key" aria-hidden="true" /> {t('security.passwordTitle')}
      </h2>
      <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1rem' }}>
        {t('security.passwordDescription')}
      </p>
      <form onSubmit={handleSubmit} style={{ maxWidth: '520px' }}>
        <label className="form-label" htmlFor="security-current-password">{t('security.currentPassword')}</label>
        <input
          id="security-current-password"
          className="form-input"
          type="password"
          autoComplete="current-password"
          required
          value={form.oldPassword}
          onChange={(event) => setForm({ ...form, oldPassword: event.target.value })}
          style={{ marginBottom: '1rem' }}
        />
        <label className="form-label" htmlFor="security-new-password">{t('security.newPassword')}</label>
        <input
          id="security-new-password"
          className="form-input"
          type="password"
          autoComplete="new-password"
          minLength={6}
          required
          value={form.newPassword}
          onChange={(event) => setForm({ ...form, newPassword: event.target.value })}
          style={{ marginBottom: '1rem' }}
        />
        <label className="form-label" htmlFor="security-confirm-password">{t('security.confirmPassword')}</label>
        <input
          id="security-confirm-password"
          className="form-input"
          type="password"
          autoComplete="new-password"
          minLength={6}
          required
          value={form.confirmPassword}
          onChange={(event) => setForm({ ...form, confirmPassword: event.target.value })}
          style={{ marginBottom: '1rem' }}
        />
        <button type="submit" className="btn btn-primary" disabled={loading}>
          {loading ? t('common.loading') : t('security.changePassword')}
        </button>
      </form>
    </section>
  );
}

function SavedAccountsCard() {
  const { t } = useLanguage();
  const { user, getSavedAccounts, removeSavedAccount, switchAccount } = useAuth();
  const { success } = useToast();
  const navigate = useNavigate();
  const [savedAccounts, setSavedAccounts] = useState(() => getSavedAccounts() || []);
  const validAccounts = savedAccounts.filter((account) => account?.user?.id);
  const hasCurrentAccount = validAccounts.some((account) => account.user.id === user?.id);
  const accounts = hasCurrentAccount || !user
    ? validAccounts
    : [{ user, token: null }];

  const handleForget = (accountUserId) => {
    if (!accountUserId || accountUserId === user?.id) return;
    removeSavedAccount(accountUserId);
    setSavedAccounts(getSavedAccounts() || []);
    success(t('security.accountForgotten'));
  };

  const handleSwitch = (account) => {
    if (!account.user?.id || !account.token) return;
    switchAccount(account.user, account.token);
    navigate('/account');
  };

  return (
    <section className="card" style={{ padding: '1.5rem' }}>
      <h2 style={{ color: '#f5eeee', fontSize: '1.1rem', marginBottom: '0.5rem' }}>
        <i className="fa-solid fa-laptop" aria-hidden="true" /> {t('security.accountsTitle')}
      </h2>
      <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1rem' }}>
        {t('security.accountsDescription')}
      </p>
      {accounts.length === 0 ? (
        <p style={{ color: '#b9a6a2' }}>{t('security.noSavedAccounts')}</p>
      ) : (
        <div style={{ display: 'grid', gap: '0.75rem' }}>
          {accounts.map((account) => {
            const savedUser = account.user;
            if (!savedUser?.id) return null;
            const isCurrent = savedUser.id === user?.id;
            return (
              <div
                key={savedUser.id}
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  padding: '0.85rem',
                  border: '1px solid #48201a',
                  borderRadius: '8px',
                }}
              >
                <div>
                  <strong>{savedUser.username}</strong>
                  <span style={{ display: 'block', color: '#b9a6a2', fontSize: '0.85rem' }}>
                    {savedUser.email || savedUser.id}
                  </span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                  {isCurrent ? (
                    <span className="badge badge-success">{t('security.currentAccount')}</span>
                  ) : (
                    <>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleSwitch(account)}>
                        {t('security.switchAccount')}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleForget(savedUser.id)}>
                        {t('security.forgetAccount')}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default function SecurityPage() {
  const { t } = useLanguage();

  return (
    <div className="with-sidebar">
      <Sidebar />
      <main style={{ flex: 1, minWidth: 0, padding: '1.5rem' }}>
        <h1 className="page-title">{t('security.title')}</h1>
        <PasswordChangeCard />
        <SavedAccountsCard />
      </main>
    </div>
  );
}
