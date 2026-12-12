import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';
import { splitIgnoredIdentifiers } from '../utils/ignoredIdentifiers.js';

export default function AdminIgnoreds() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [users, setUsers] = useState([]);
  const [ignoredUsers, setIgnoredUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [loadingIgnored, setLoadingIgnored] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [identifiersText, setIdentifiersText] = useState('');
  const [saving, setSaving] = useState(false);
  const [actionId, setActionId] = useState('');

  const loadUsers = async () => {
    setLoadingUsers(true);
    try {
      const result = await api.get('/api/admin/users');
      setUsers((result.users || []).filter((user) => user.role === 'banned'));
    } catch (error) {
      toastError(error.message || t('admin.ignoredLoadError'));
    } finally {
      setLoadingUsers(false);
    }
  };

  const loadIgnoredUsers = async () => {
    setLoadingIgnored(true);
    try {
      const result = await api.get('/api/admin/ignoreds');
      setIgnoredUsers(result.ignoredUsers || []);
    } catch (error) {
      toastError(error.message || t('admin.ignoredLoadError'));
    } finally {
      setLoadingIgnored(false);
    }
  };

  useEffect(() => {
    loadUsers();
    loadIgnoredUsers();
  }, []);

  const addIgnoredUsers = async (event) => {
    event.preventDefault();
    const identifiers = splitIgnoredIdentifiers(identifiersText);
    if (identifiers.length < 1 || identifiers.length > 10) {
      toastError(t('admin.ignoredLimitError'));
      return;
    }

    setSaving(true);
    try {
      const result = await api.post('/api/admin/ignoreds', { identifiers });
      success(t('admin.ignoredAdded', { count: result.added }));
      setIdentifiersText('');
      setShowForm(false);
      await loadIgnoredUsers();
    } catch (error) {
      toastError(error.message || t('admin.ignoredAddError'));
    } finally {
      setSaving(false);
    }
  };

  const removeIgnored = async (entry) => {
    setActionId(entry.id);
    try {
      await api.delete(`/api/admin/ignoreds/${encodeURIComponent(entry.id)}`);
      success(t('admin.ignoredRemoved'));
      await loadIgnoredUsers();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setActionId('');
    }
  };

  const unignoreBannedUser = async (user) => {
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

  const identifierType = (type) => ({
    telegram_username: t('admin.ignoredTelegramUsername'),
    email: t('admin.ignoredEmail'),
    telegram_id: t('admin.ignoredTelegramId'),
  }[type] || type);

  return (
    <div style={{ maxWidth: 1100 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
        <h1 style={{ color: '#f5eeee', margin: 0 }}>{t('admin.ignoredUsers')}</h1>
        <button type="button" className="btn btn-primary" onClick={() => setShowForm((open) => !open)}>
          <i className={`fa-solid ${showForm ? 'fa-xmark' : 'fa-plus'}`} /> {showForm ? t('common.cancel') : t('admin.addIgnoredData')}
        </button>
      </div>
      <p style={{ color: '#b9a6a2', lineHeight: 1.6 }}>{t('admin.ignoredUsersHint')}</p>

      {showForm && (
        <form onSubmit={addIgnoredUsers} style={{ maxWidth: 640, margin: '1rem 0 1.5rem', padding: '1rem', background: '#241411', border: '1px solid #48201a', borderRadius: 8 }}>
          <label htmlFor="ignored-identifiers" style={{ display: 'block', marginBottom: '0.5rem', color: '#f5eeee', fontWeight: 600 }}>
            {t('admin.ignoredInputLabel')}
          </label>
          <textarea
            id="ignored-identifiers"
            value={identifiersText}
            onChange={(event) => setIdentifiersText(event.target.value)}
            placeholder={'@telegram_user\nname@example.com\n6465879965'}
            rows={5}
            maxLength={1000}
            required
            style={{ boxSizing: 'border-box', width: '100%', padding: '0.75rem', resize: 'vertical', color: '#f5eeee', background: '#100b0a', border: '1px solid #48201a', borderRadius: 6 }}
          />
          <small style={{ display: 'block', color: '#b9a6a2', marginTop: '0.5rem' }}>{t('admin.ignoredInputHint')}</small>
          <button type="submit" className="btn btn-primary" disabled={saving} style={{ marginTop: '1rem' }}>
            {saving ? t('common.loading') : t('admin.addIgnoredData')}
          </button>
        </form>
      )}

      <section style={{ marginTop: '1.5rem' }}>
        <h2 style={{ color: '#f5eeee', fontSize: '1.15rem' }}>{t('admin.ignoredEntries')}</h2>
        {loadingIgnored ? (
          <p style={{ color: '#b9a6a2' }}>{t('common.loading')}</p>
        ) : ignoredUsers.length === 0 ? (
          <p style={{ color: '#b9a6a2' }}>{t('admin.noIgnoredEntries')}</p>
        ) : (
          <div style={{ overflowX: 'auto', background: '#241411', border: '1px solid #48201a', borderRadius: 8 }}>
            <table style={{ width: '100%', minWidth: 520, tableLayout: 'fixed', borderCollapse: 'collapse', textAlign: 'left', color: '#f5eeee' }}>
              <thead style={{ background: '#19100e', color: '#b9a6a2' }}>
                <tr>
                  <th style={{ width: '25%', padding: '0.7rem' }}>{t('admin.ignoredType')}</th>
                  <th style={{ width: '40%', padding: '0.7rem' }}>{t('admin.ignoredValue')}</th>
                  <th style={{ width: '20%', padding: '0.7rem' }}>{t('admin.ignoredCreated')}</th>
                  <th style={{ width: '15%', padding: '0.7rem' }}>{t('admin.action')}</th>
                </tr>
              </thead>
              <tbody>
                {ignoredUsers.map((entry) => (
                  <tr key={entry.id} style={{ borderTop: '1px solid #48201a' }}>
                    <td style={{ padding: '0.7rem', overflowWrap: 'anywhere' }}>{identifierType(entry.identifier_type)}</td>
                    <td style={{ padding: '0.7rem', overflowWrap: 'anywhere' }}>{entry.identifier_type === 'telegram_username' ? `@${entry.identifier_value}` : entry.identifier_value}</td>
                    <td style={{ padding: '0.7rem', fontSize: '0.85rem' }}>{new Date(entry.created_at).toLocaleDateString()}</td>
                    <td style={{ padding: '0.7rem' }}>
                      <button type="button" className="btn btn-secondary" disabled={Boolean(actionId)} onClick={() => removeIgnored(entry)}>
                        {actionId === entry.id ? t('common.loading') : t('admin.ignoredRemove')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={{ marginTop: '2rem' }}>
        <h2 style={{ color: '#f5eeee', fontSize: '1.15rem' }}>{t('admin.ignoredBlockedAccounts')}</h2>
        {loadingUsers ? (
          <p style={{ color: '#b9a6a2' }}>{t('common.loading')}</p>
        ) : users.length === 0 ? (
          <p style={{ color: '#b9a6a2' }}>{t('admin.noIgnoredUsers')}</p>
        ) : (
          <div style={{ overflowX: 'auto', background: '#241411', border: '1px solid #48201a', borderRadius: 8 }}>
            <table style={{ width: '100%', minWidth: 620, tableLayout: 'fixed', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead style={{ background: '#19100e', color: '#b9a6a2' }}>
                <tr>
                  <th style={{ width: '22%', padding: '0.7rem' }}>{t('admin.users')}</th>
                  <th style={{ width: '20%', padding: '0.7rem' }}>{t('admin.fuzzLogin')}</th>
                  <th style={{ width: '24%', padding: '0.7rem' }}>{t('admin.banReason')}</th>
                  <th style={{ width: '20%', padding: '0.7rem' }}>{t('admin.banExpiry')}</th>
                  <th style={{ width: '14%', padding: '0.7rem' }}>{t('admin.action')}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id} style={{ borderTop: '1px solid #48201a', color: '#f5eeee' }}>
                    <td style={{ padding: '0.7rem', overflowWrap: 'anywhere' }}>{user.username}</td>
                    <td style={{ padding: '0.7rem', overflowWrap: 'anywhere' }}>{user.fuzz_login || '—'}</td>
                    <td style={{ padding: '0.7rem', overflowWrap: 'anywhere' }}>{user.ban_reason || '—'}</td>
                    <td style={{ padding: '0.7rem', fontSize: '0.85rem' }}>
                      {user.ban_expires_at ? new Date(user.ban_expires_at).toLocaleString() : t('admin.permanentBan')}
                    </td>
                    <td style={{ padding: '0.7rem' }}>
                      <button type="button" className="btn btn-secondary" disabled={Boolean(actionId)} onClick={() => unignoreBannedUser(user)}>
                        {actionId === user.id ? t('common.loading') : t('admin.unbanUser')}
                      </button>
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
