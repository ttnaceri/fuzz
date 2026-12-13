import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';

export default function AdminIgnoreds() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [users, setUsers] = useState([]);
  const [rules, setRules] = useState([]);
  const [ruleBlockedUsers, setRuleBlockedUsers] = useState([]);
  const [values, setValues] = useState('');
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState('');

  const loadUsers = async () => {
    setLoading(true);
    try {
      const [userResult, ruleResult] = await Promise.all([
        api.get('/api/admin/users'),
        api.get('/api/admin/ignoreds'),
      ]);
      setUsers((userResult.users || []).filter((user) => user.role === 'banned'));
      setRules(ruleResult.rules || []);
      setRuleBlockedUsers(ruleResult.blockedUsers || []);
    } catch (error) {
      toastError(error.message || t('admin.ignoredLoadError'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadUsers(); }, []);

  const addRules = async (event) => {
    event.preventDefault();
    setActionId('add');
    try {
      await api.post('/api/admin/ignoreds', { values });
      setValues('');
      success(t('admin.ignoredAdded'));
      await loadUsers();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setActionId('');
    }
  };

  const deleteRule = async (rule) => {
    setActionId(rule.id);
    try {
      await api.delete(`/api/admin/ignoreds/${encodeURIComponent(rule.id)}`);
      await loadUsers();
      success(t('admin.ignoredRuleRemoved'));
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setActionId('');
    }
  };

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
      <form
        onSubmit={addRules}
        style={{ maxWidth: 700, padding: '1rem', margin: '1.25rem 0', background: '#241411', border: '1px solid #48201a', borderRadius: 8 }}
      >
        <label htmlFor="ignored-user-values" style={{ display: 'block', marginBottom: '0.6rem', color: '#f5eeee', fontWeight: 600 }}>
          {t('admin.ignoredInputLabel')}
        </label>
        <textarea
          id="ignored-user-values"
          value={values}
          onChange={(event) => setValues(event.target.value)}
          placeholder={'@telegram_username\nname@example.com'}
          rows={4}
          maxLength={1000}
          required
          style={{ width: '100%', resize: 'vertical', padding: '0.8rem', color: '#f5eeee', background: '#100b0a', border: '1px solid #48201a', borderRadius: 6 }}
        />
        <p style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>{t('admin.ignoredInputHint')}</p>
        <button type="submit" className="btn btn-primary" disabled={Boolean(actionId)}>
          {actionId === 'add' ? t('common.loading') : t('admin.ignoredAdd')}
        </button>
      </form>

      <section style={{ marginBottom: '2rem' }}>
        <h2 style={{ color: '#f5eeee' }}>{t('admin.ignoredRules')}</h2>
        {rules.length === 0 ? (
          <p style={{ color: '#b9a6a2' }}>{t('admin.noIgnoredRules')}</p>
        ) : (
          <div style={{ display: 'grid', gap: '0.5rem', maxWidth: 700 }}>
            {rules.map((rule) => (
              <div key={rule.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', padding: '0.75rem', background: '#241411', border: '1px solid #48201a', borderRadius: 6, color: '#f5eeee' }}>
                <span>{rule.identifier_value}</span>
                <button type="button" className="btn btn-secondary" disabled={Boolean(actionId)} onClick={() => deleteRule(rule)}>
                  {actionId === rule.id ? t('common.loading') : t('common.delete')}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section style={{ marginBottom: '2rem' }}>
        <h2 style={{ color: '#f5eeee' }}>{t('admin.ignoredBlockedAccounts')}</h2>
        {ruleBlockedUsers.length === 0 ? (
          <p style={{ color: '#b9a6a2' }}>{t('admin.noIgnoredBlockedAccounts')}</p>
        ) : (
          <div style={{ display: 'grid', gap: '0.5rem', maxWidth: 700 }}>
            {ruleBlockedUsers.map((user) => (
              <div key={user.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', padding: '0.75rem', background: '#241411', border: '1px solid #48201a', borderRadius: 6, color: '#f5eeee' }}>
                <span>{user.username} {user.fuzz_login ? `(${user.fuzz_login})` : ''}</span>
                <small style={{ color: '#b9a6a2' }}>{user.matched_identifier}</small>
              </div>
            ))}
          </div>
        )}
      </section>

      <h2 style={{ color: '#f5eeee' }}>{t('admin.ignoredBannedAccounts')}</h2>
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
