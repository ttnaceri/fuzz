import { useCallback, useState, useEffect } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { Link } from 'react-router-dom';
import { getLastLoginDisplay } from '../utils/lastLoginDisplay.js';
import useAuth from '../hooks/useAuth.js';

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
  const { user: currentUser } = useAuth();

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
      .catch((requestError) => { toastError(requestError.message); setLoading(false); });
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

  const deleteUser = async (user) => {
    if (!window.confirm(t('admin.deleteUserConfirm', { username: user.username }))) return;
    setActionLoading(true);
    try {
      await api.delete(`/api/admin/users/${encodeURIComponent(user.id)}`);
      success(t('admin.deleteUserSuccess', { username: user.username }));
      setActivationCode((current) => current?.username === user.username ? null : current);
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
    <div className="admin-users">
      <h1 className="admin-users__title">{t('admin.users') || 'Foydalanuvchilar'}</h1>

      {activationCode && (
        <div role="status" style={{ backgroundColor: '#100b0a', border: '1px solid #43b581', borderRadius: '6px', padding: '1rem', marginBottom: '1rem', color: '#f5eeee' }}>
          <strong>{t('admin.activationCode')}: {activationCode.username}</strong>
          <code style={{ display: 'block', fontSize: '1.2rem', letterSpacing: '0.12em', marginTop: '0.5rem', userSelect: 'all' }}>{activationCode.code}</code>
          <small style={{ display: 'block', color: '#b9a6a2', marginTop: '0.5rem' }}>
            {t('admin.activationCodeExpires')}: {new Date(activationCode.expiresAt).toLocaleString()}
          </small>
        </div>
      )}

      {loading ? <p className="admin-users__loading" role="status">{t('common.loading')}</p> : (
        <div className="admin-users__table-wrap" role="region" aria-label={t('admin.users')} tabIndex={0}>
          <table className="admin-users__table">
            <thead>
              <tr>
                <th>Username</th>
                <th>{t('admin.fuzzLogin')}</th>
                <th>{t('admin.fuzzId')}</th>
                <th>Email</th>
                <th>Telegram ID</th>
                <th>{t('admin.lastSeen')}</th>
                <th>Role</th>
                <th>Balance</th>
                <th>{t('admin.fuzzSecure')}</th>
                <th>Amal</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const lastLogin = getLastLoginDisplay(u.last_login_at, u.last_seen_at, Date.now(), lang);
                return <tr key={u.id}>
                  <td className="admin-users__username">{u.username}</td>
                  <td className="admin-users__login">{u.fuzz_login || 'Fuzz Login tanlanmagan'}</td>
                  <td>{u.fuzz_id || '—'}</td>
                  <td className="admin-users__email">{u.email}</td>
                  <td>{u.telegram_id || '—'}</td>
                  <td
                    title={lastLogin.timestamp
                      ? new Date(lastLogin.timestamp).toLocaleString()
                      : undefined}
                    className={lastLogin.online ? 'is-online' : ''}
                  >
                    {lastLogin.label}
                  </td>
                  <td className="admin-users__role" style={{ color: u.role === 'banned' ? '#ed5555' : (u.role === 'admin' || u.role === 'super_admin' ? '#43b581' : undefined) }}>
                    {u.custom_role_name || u.role}
                    {u.role === 'banned' && (
                      <small>
                        {u.ban_reason || '—'}
                        <br />
                        {u.ban_expires_at ? new Date(u.ban_expires_at).toLocaleString() : t('admin.permanentBan')}
                      </small>
                    )}
                  </td>
                  <td className="admin-users__balance">${u.balance}</td>
                  <td className={`admin-users__secure${u.secure_enabled_at ? ' is-enabled' : ''}`}>
                    {u.secure_enabled_at ? t('admin.secureEnabled') : t('admin.secureNotEnabled')}
                    {u.secure_enabled_at && (
                      <button
                        type="button"
                        className="admin-users__action admin-users__action--warning"
                        disabled={actionLoading}
                        onClick={() => resetFuzzSecure(u)}
                      >
                        <i className="fa-solid fa-shield-halved" aria-hidden="true" /> {t('admin.resetFuzzSecure')}
                      </button>
                    )}
                  </td>
                  <td className="admin-users__actions">
                    <div className="admin-users__action-list">
                      <Link className="admin-users__action admin-users__action--warning" to="/admin/edit-user">
                        <i className="fa-solid fa-pen" aria-hidden="true" /> {t('admin.editUser')}
                      </Link>
                      {u.needs_activation ? (
                        <button
                          type="button"
                          className="admin-users__action admin-users__action--warning"
                          onClick={() => issueActivationCode(u)}
                        >
                          <i className="fa-solid fa-key" aria-hidden="true" /> {t('admin.regenerateActivationCode')}
                        </button>
                      ) : null}
                      {u.role === 'banned' ? (
                        <button type="button" className="admin-users__action admin-users__action--success" disabled={actionLoading} onClick={() => unbanUser(u)}>
                          <i className="fa-solid fa-unlock" aria-hidden="true" /> {t('admin.unbanUser')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="admin-users__action admin-users__action--danger"
                          disabled={actionLoading}
                          onClick={() => { setBanTarget(u); setBanReason(''); setBanExpiresAt(''); }}
                        >
                          <i className="fa-solid fa-ban" aria-hidden="true" /> {t('admin.banUser')}
                        </button>
                      )}
                      {currentUser?.id
                        && String(u.id) !== String(currentUser.id)
                        && (!['admin', 'super_admin'].includes(u.role) || currentUser?.role === 'super_admin')
                        && (
                          <button
                            type="button"
                            className="admin-users__action admin-users__action--danger"
                            disabled={actionLoading}
                            onClick={() => deleteUser(u)}
                          >
                            <i className="fa-solid fa-trash" aria-hidden="true" /> {t('admin.deleteUser')}
                          </button>
                        )}
                    </div>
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