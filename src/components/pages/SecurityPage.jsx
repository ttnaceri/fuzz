import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../common/Sidebar.jsx';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { authService } from '../services/authService.js';
import { api } from '../services/api.js';

function PasswordChangeCard() {
  const { t } = useLanguage();
  const { success, error } = useToast();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ oldPassword: '', newPassword: '', confirmPassword: '' });
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!/^(?=.*[a-z])(?=.*\d).{10,}$/i.test(form.newPassword)) {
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
      await logout();
      navigate('/login', { replace: true });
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
          minLength={10}
          pattern="(?=.*[a-z])(?=.*\d).{10,}"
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
          minLength={10}
          pattern="(?=.*[a-z])(?=.*\d).{10,}"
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

function RecoveryCodesCard() {
  const { t } = useLanguage();
  const { success, error } = useToast();
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [loading, setLoading] = useState(false);

  const handleRegenerate = async (event) => {
    event.preventDefault();
    setLoading(true);
    try {
      const result = await api.post('/api/auth/secure/recovery-codes', { code });
      setRecoveryCodes(result.recoveryCodes || []);
      setCode('');
      success(t('security.recoveryCodesGenerated'));
    } catch (requestError) {
      error(requestError?.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
      <h2 style={{ color: '#f5eeee', fontSize: '1.1rem', marginBottom: '0.5rem' }}>
        <i className="fa-solid fa-shield-halved" aria-hidden="true" /> {t('security.recoveryCodesTitle')}
      </h2>
      <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1rem' }}>
        {t('security.recoveryCodesDescription')}
      </p>
      <form onSubmit={handleRegenerate} style={{ maxWidth: '420px' }}>
        <label className="form-label" htmlFor="recovery-codes-totp">{t('auth.secureCode')}</label>
        <input
          id="recovery-codes-totp"
          className="form-input"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          style={{ marginBottom: '1rem' }}
        />
        <button type="submit" className="btn btn-primary" disabled={loading || code.length !== 6}>
          {loading ? t('common.loading') : t('security.regenerateRecoveryCodes')}
        </button>
      </form>
      {recoveryCodes.length > 0 && (
        <div role="status" style={{ marginTop: '1rem', maxWidth: '520px' }}>
          <p style={{ color: '#f0b44d' }}>{t('security.recoveryCodesOneTimeNotice')}</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.5rem', padding: '1rem', background: '#100b0a', borderRadius: 6 }}>
            {recoveryCodes.map((recoveryCode) => <code key={recoveryCode} style={{ color: '#f0b44d' }}>{recoveryCode}</code>)}
          </div>
        </div>
      )}
    </section>
  );
}

function SecurityHistoryCard() {
  const { t } = useLanguage();
  const { error } = useToast();
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api.get('/api/auth/security-events')
      .then((result) => {
        if (active) setEvents(result.events || []);
      })
      .catch((requestError) => {
        if (active) error(requestError?.message || t('common.error'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [error, t]);

  const eventLabels = {
    account_registered: 'security.eventAccountRegistered',
    fuzz_secure_enabled: 'security.eventSecureEnabled',
    fuzz_secure_reset: 'security.eventSecureReset',
    login_authenticator: 'security.eventLoginAuthenticator',
    login_recovery_code: 'security.eventLoginRecoveryCode',
    login_telegram: 'security.eventLoginTelegram',
    password_changed: 'security.eventPasswordChanged',
    password_recovered: 'security.eventPasswordRecovered',
    username_recovered: 'security.eventUsernameRecovered',
    email_changed: 'security.eventEmailChanged',
    telegram_id_changed: 'security.eventTelegramIdChanged',
    sessions_revoked: 'security.eventSessionsRevoked',
    recovery_codes_regenerated: 'security.eventRecoveryCodesRegenerated',
  };

  return (
    <section className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
      <h2 style={{ color: '#f5eeee', fontSize: '1.1rem', marginBottom: '0.5rem' }}>
        <i className="fa-solid fa-clock-rotate-left" aria-hidden="true" /> {t('security.historyTitle')}
      </h2>
      {loading ? <p style={{ color: '#b9a6a2' }}>{t('common.loading')}</p> : events.length === 0 ? (
        <p style={{ color: '#b9a6a2' }}>{t('security.noSecurityEvents')}</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '0.65rem' }}>
          {events.map((event) => (
            <li key={event.id} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '0.5rem', color: '#d2c2bd', borderBottom: '1px solid #48201a', paddingBottom: '0.65rem' }}>
              <span>{t(eventLabels[event.event_type] || 'security.eventOther')}</span>
              <time dateTime={new Date(Number(event.created_at)).toISOString()} style={{ color: '#92746d', fontSize: '0.85rem' }}>
                {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(Number(event.created_at))}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RevokeSessionsCard() {
  const { t } = useLanguage();
  const { error, success } = useToast();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ password: '', code: '' });
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setLoading(true);
    try {
      await api.post('/api/auth/sessions/revoke-all', form);
      success(t('security.sessionsRevoked'));
      await logout();
      navigate('/login', { replace: true });
    } catch (requestError) {
      error(requestError?.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
      <h2 style={{ color: '#f5eeee', fontSize: '1.1rem', marginBottom: '0.5rem' }}>
        <i className="fa-solid fa-right-from-bracket" aria-hidden="true" /> {t('security.sessionsTitle')}
      </h2>
      <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1rem' }}>
        {t('security.sessionsDescription')}
      </p>
      <form onSubmit={handleSubmit} style={{ maxWidth: '420px' }}>
        <label className="form-label" htmlFor="revoke-sessions-password">{t('security.currentPassword')}</label>
        <input
          id="revoke-sessions-password"
          className="form-input"
          type="password"
          autoComplete="current-password"
          required
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
          style={{ marginBottom: '1rem' }}
        />
        <label className="form-label" htmlFor="revoke-sessions-totp">{t('auth.secureCode')}</label>
        <input
          id="revoke-sessions-totp"
          className="form-input"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          value={form.code}
          onChange={(event) => setForm({ ...form, code: event.target.value.replace(/\D/g, '').slice(0, 6) })}
          style={{ marginBottom: '1rem' }}
        />
        <button type="submit" className="btn btn-secondary" disabled={loading || form.code.length !== 6}>
          {loading ? t('common.loading') : t('security.revokeAllSessions')}
        </button>
      </form>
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
        <RecoveryCodesCard />
        <RevokeSessionsCard />
        <SecurityHistoryCard />
        <SavedAccountsCard />
      </main>
    </div>
  );
}
