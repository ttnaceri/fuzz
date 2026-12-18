import { useCallback, useState, useEffect } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { Link } from 'react-router-dom';
import { getLastLoginDisplay } from '../utils/lastLoginDisplay.js';

export default function AdminUsers() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activationCode, setActivationCode] = useState(null);
  const [banTarget, setBanTarget] = useState(null);
  const [banReason, setBanReason] = useState('');
  const [banExpiresAt, setBanExpiresAt] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const { success, error: toastError } = useToast();
  const { t, lang } = useLanguage();

  const issueActivationCode = async (user) => {
    try {
      const result = await api.post(`/api/admin/users/${user.id}/activation-code`, {});
      setActivationCode({ username: user.username, code: result.activationCode, expiresAt: result.expiresAt });
    } catch (error) {
      toastError(error.message || t('common.error'));
    }
  };

  const loadUsers = useCallback(() => {
    setLoading(true);
    api.get('/api/admin/users')
      .then(data => { setUsers(data.users || []); setLoading(false); })
      .catch(() => { toastError("Foydalanuvchilarni yuklashda xato"); setLoading(false); });
  }, [toastError]);

  const banUser = async (event) => {
    event.preventDefault();
    if (!banTarget) return;
    setActionLoading(true);
    try {
      await api.post(`/api/admin/users/${banTarget.id}/ban`, {
        reason: banReason.trim(),
        expiresAt: banExpiresAt ? new Date(banExpiresAt).getTime() : null,
      });
      success(t('admin.banSuccess'));
      setBanTarget(null);
      setBanReason('');
      setBanExpiresAt('');
      loadUsers();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setActionLoading(false);
    }
  };

  const unbanUser = async (user) => {
    setActionLoading(true);
    try {
      await api.post(`/api/admin/users/${user.id}/unban`, {});
      success(t('admin.unbanSuccess'));
      loadUsers();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setActionLoading(false);
    }
  };

  const resetFuzzSecure = async (user) => {
    if (!window.confirm(t('admin.resetFuzzSecureConfirm', { username: user.username }))) return;
    setActionLoading(true);
    try {
      await api.post(`/api/admin/users/${user.id}/fuzz-secure/reset`, {});
      success(t('admin.fuzzSecureReset'));
      loadUsers();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setActionLoading(false);
    }
  };

  useEffect(() => {
    const timeout = setTimeout(() => { void loadUsers(); }, 0);
    return () => clearTimeout(timeout);
  }, [loadUsers]);

  return (
    <div style={{ maxWidth: 1400 }}>
      <h1 style={{ color: '#f5eeee', marginBottom: '1.5rem' }}>{t('admin.users') || 'Foydalanuvchilar'}</h1>

      {activationCode && (
        <div role="status" style={{ backgroundColor: '#100b0a', border: '1px solid #43b581', borderRadius: '6px', padding: '1rem', marginBottom: '1rem', color: '#f5eeee' }}>
          <strong>{t('admin.activationCode')}: {activationCode.username}</strong>
          <code style={{ display: 'block', fontSize: '1.2rem', letterSpacing: '0.12em', marginTop: '0.5rem', userSelect: 'all' }}>{activationCode.code}</code>
          <small style={{ display: 'block', color: '#b9a6a2', marginTop: '0.5rem' }}>
            {t('admin.activationCodeExpires')}: {new Date(activationCode.expiresAt).toLocaleString()}
          </small>
        </div>
      )}

      {loading ? <p style={{ color: '#b9a6a2' }}>Yuklanmoqda...</p> : (
        <div style={{ backgroundColor: '#241411', borderRadius: '8px', border: '1px solid #48201a', overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.82rem' }}>
            <thead style={{ backgroundColor: '#19100e', color: '#b9a6a2' }}>
              <tr>
                <th style={{ padding: '0.65rem 0.75rem' }}>Username</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>{t('admin.fuzzLogin')}</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>{t('admin.fuzzId')}</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Email</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Telegram ID</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>{t('admin.lastSeen')}</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Role</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Balance</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>{t('admin.fuzzSecure')}</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Amal</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const lastLogin = getLastLoginDisplay(u.last_login_at, u.last_seen_at, Date.now(), lang);
                return <tr key={u.id} style={{ borderTop: '1px solid #48201a', color: '#f5eeee' }}>
                  <td style={{ padding: '0.65rem 0.75rem' }}>{u.username}</td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>{u.fuzz_login || 'Fuzz Login tanlanmagan'}</td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>{u.fuzz_id || '—'}</td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>{u.email}</td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>{u.telegram_id || '—'}</td>
                  <td
                    title={lastLogin.timestamp
                      ? new Date(lastLogin.timestamp).toLocaleString()
                      : undefined}
                    style={{
                      padding: '0.65rem 0.75rem',
                      color: lastLogin.online ? '#43b581' : '#f5eeee',
                    }}
                  >
                    {lastLogin.label}
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', color: u.role === 'banned' ? '#ed5555' : (u.role === 'admin' || u.role === 'super_admin' ? '#43b581' : '#f5eeee') }}>
                    {u.custom_role_name || u.role}
                    {u.role === 'banned' && (
                      <small style={{ display: 'block', marginTop: '0.35rem', color: '#b9a6a2' }}>
                        {u.ban_reason || '—'}
                        <br />
                        {u.ban_expires_at ? new Date(u.ban_expires_at).toLocaleString() : t('admin.permanentBan')}
                      </small>
                    )}
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', color: '#43b581' }}>${u.balance}</td>
                  <td style={{ padding: '0.65rem 0.75rem', color: u.secure_enabled_at ? '#43b581' : '#f0b44d' }}>
                    {u.secure_enabled_at ? t('admin.secureEnabled') : t('admin.secureNotEnabled')}
                    {u.secure_enabled_at && (
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={() => resetFuzzSecure(u)}
                        style={{ display: 'block', marginTop: '0.5rem', color: '#f0b44d', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}
                      >
                        {t('admin.resetFuzzSecure')}
                      </button>
                    )}
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <Link to="/admin/edit-user" style={{ color: '#f0b44d', textDecoration: 'none' }}>
                      <i className="fa-solid fa-pen"></i> Tahrirlash
                    </Link>
                    {u.needs_activation ? (
                      <button
                        type="button"
                        onClick={() => issueActivationCode(u)}
                        style={{ display: 'block', marginTop: '0.5rem', color: '#f0b44d', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}
                      >
                        {t('admin.regenerateActivationCode')}
                      </button>
                    ) : null}
                    {u.role === 'banned' ? (
                      <button type="button" disabled={actionLoading} onClick={() => unbanUser(u)} style={{ display: 'block', marginTop: '0.5rem', color: '#43b581', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}>
                        {t('admin.unbanUser')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={() => { setBanTarget(u); setBanReason(''); setBanExpiresAt(''); }}
                        style={{ display: 'block', marginTop: '0.5rem', color: '#ed5555', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}
                      >
                        {t('admin.banUser')}
                      </button>
                    )}
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      )}

      {banTarget && (
        <div role="dialog" aria-modal="true" aria-labelledby="ban-user-title" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.75)', display: 'grid', placeItems: 'center', padding: '1rem' }}>
          <form onSubmit={banUser} style={{ width: '100%', maxWidth: 480, padding: '1.5rem', background: '#241411', border: '1px solid #48201a', borderRadius: 8, color: '#f5eeee' }}>
            <h2 id="ban-user-title" style={{ marginTop: 0 }}>{t('admin.banUserTitle', { username: banTarget.username })}</h2>
            <label htmlFor="ban-reason" style={{ display: 'block', marginBottom: '0.4rem' }}>{t('admin.banReason')}</label>
            <textarea id="ban-reason" required maxLength={500} value={banReason} onChange={(event) => setBanReason(event.target.value)} style={{ width: '100%', minHeight: 90, boxSizing: 'border-box', padding: '0.7rem', background: '#100b0a', border: '1px solid #48201a', borderRadius: 4, color: '#f5eeee' }} />
            <label htmlFor="ban-expires" style={{ display: 'block', margin: '1rem 0 0.4rem' }}>{t('admin.banExpiry')}</label>
            <input id="ban-expires" type="datetime-local" value={banExpiresAt} onChange={(event) => setBanExpiresAt(event.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: '0.7rem', background: '#100b0a', border: '1px solid #48201a', borderRadius: 4, color: '#f5eeee' }} />
            <small style={{ display: 'block', color: '#b9a6a2', marginTop: '0.4rem' }}>{t('admin.banExpiryHint')}</small>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.2rem' }}>
              <button type="button" onClick={() => setBanTarget(null)} disabled={actionLoading} style={{ padding: '0.65rem 1rem', color: '#f5eeee', background: '#48201a', border: 0, borderRadius: 4, cursor: 'pointer' }}>{t('common.cancel')}</button>
              <button type="submit" disabled={actionLoading || !banReason.trim()} style={{ padding: '0.65rem 1rem', color: '#fff', background: '#9e1b06', border: 0, borderRadius: 4, cursor: 'pointer' }}>{t('admin.banUser')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}