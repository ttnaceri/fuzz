import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';

export default function AdminIgnoreds() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState('');

  const loadUsers = async () => {
    setLoading(true);
    try {
      const result = await api.get('/api/admin/users');
      setUsers((result.users || []).filter((user) => user.role === 'banned'));
    } catch (error) {
      toastError(error.message || t('admin.ignoredLoadError'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadUsers(); }, []);

  const unignore = async (user) => {
    setActionId(user.id);
    try {
      await api.post(`/api/admin/users/${user.id}/unban`, {});
      success(t('admin.ignoredRestored'));
      await loadUsers();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setActionId('');
    }
  };

  return (
    <div>
      <h1 style={{ color: '#f5eeee', marginBottom: '0.5rem' }}>{t('admin.ignoredUsers')}</h1>
      <p style={{ color: '#b9a6a2', lineHeight: 1.6 }}>{t('admin.ignoredUsersHint')}</p>
      {loading ? (
        <p style={{ color: '#b9a6a2' }}>{t('common.loading')}</p>
      ) : users.length === 0 ? (
        <p style={{ color: '#b9a6a2' }}>{t('admin.noIgnoredUsers')}</p>
      ) : (
        <div style={{ overflowX: 'auto', background: '#241411', border: '1px solid #48201a', borderRadius: 8 }}>
          <table style={{ width: '100%', minWidth: 650, borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead style={{ background: '#19100e', color: '#b9a6a2' }}>
              <tr>
                <th style={{ padding: '0.9rem' }}>{t('admin.users')}</th>
                <th style={{ padding: '0.9rem' }}>{t('admin.fuzzLogin')}</th>
                <th style={{ padding: '0.9rem' }}>{t('admin.banReason')}</th>
                <th style={{ padding: '0.9rem' }}>{t('admin.banExpiry')}</th>
                <th style={{ padding: '0.9rem' }}>{t('admin.action')}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} style={{ borderTop: '1px solid #48201a', color: '#f5eeee' }}>
                  <td style={{ padding: '0.9rem' }}>{user.username}</td>
                  <td style={{ padding: '0.9rem' }}>{user.fuzz_login || '—'}</td>
                  <td style={{ padding: '0.9rem' }}>{user.ban_reason || '—'}</td>
                  <td style={{ padding: '0.9rem' }}>
                    {user.ban_expires_at ? new Date(user.ban_expires_at).toLocaleString() : t('admin.permanentBan')}
                  </td>
                  <td style={{ padding: '0.9rem' }}>
                    <button type="button" className="btn btn-secondary" disabled={Boolean(actionId)} onClick={() => unignore(user)}>
                      {actionId === user.id ? t('common.loading') : t('admin.unbanUser')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
