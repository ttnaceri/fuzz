import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import { config } from '../config/config.js';
import { useLanguage } from '../context/useLanguage.js';

const apiBaseUrl = `${config.apiBaseUrl.replace(/\/+$/, '')}/api/v1`;

function localDateTimeAfterDays(days) {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  date.setSeconds(0, 0);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export default function AdminApi() {
  const { t } = useLanguage();
  const [keys, setKeys] = useState([]);
  const [form, setForm] = useState(() => ({
    description: '',
    permissions: ['catalog:read'],
    expires_at: localDateTimeAfterDays(90),
  }));
  const [newKey, setNewKey] = useState('');
  const [loading, setLoading] = useState(false);
  const { success, error: toastError } = useToast();

  const loadKeys = async () => {
    try {
      const data = await api.get('/api/admin/api-keys');
      setKeys(data.keys || []);
    } catch (err) {
      toastError(err.message || t('admin.apiKeyLoadError'));
    }
  };

  useEffect(() => { loadKeys(); }, []);

  const toggleScope = (scope) => {
    setForm((current) => ({
      ...current,
      permissions: current.permissions.includes(scope)
        ? current.permissions.filter((permission) => permission !== scope)
        : [...current.permissions, scope],
    }));
  };

  const handleCreate = async (event) => {
    event.preventDefault();
    setLoading(true);
    setNewKey('');
    try {
      const result = await api.post('/api/admin/api-keys', {
        ...form,
        expires_at: new Date(form.expires_at).toISOString(),
      });
      setNewKey(result.key);
      setForm({
        description: '',
        permissions: ['catalog:read'],
        expires_at: localDateTimeAfterDays(90),
      });
      await loadKeys();
      success(t('admin.apiKeyCreated'));
    } catch (err) {
      toastError(err.message || t('admin.apiKeyCreateError'));
    } finally {
      setLoading(false);
    }
  };

  const handleCopyKey = async () => {
    try {
      await navigator.clipboard.writeText(newKey);
      success(t('admin.apiKeyCopied'));
    } catch (err) {
      toastError(err.message || t('admin.apiKeyCopyError'));
    }
  };

  const handleDelete = async (key) => {
    if (!window.confirm(`${key.description}: ${t('admin.apiKeyRevokeConfirm')}`)) return;
    try {
      await api.delete(`/api/admin/api-keys/${key.id}`);
      setKeys((current) => current.filter((item) => item.id !== key.id));
      success(t('admin.apiKeyRevoked'));
    } catch (err) {
      toastError(err.message || t('admin.apiKeyRevokeError'));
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
    <div style={{ maxWidth: '1100px', margin: '0 auto' }}>
      <header style={{ marginBottom: '1.5rem' }}>
        <h1 style={{ color: '#f5eeee', margin: 0 }}>{t('admin.apiKeys')}</h1>
        <p style={{ color: '#b9a6a2', lineHeight: 1.6 }}>
          {t('admin.apiKeyIntro')}
        </p>
      </header>

      <section style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '10px', border: '1px solid #48201a', marginBottom: '1.5rem' }}>
        <h2 style={{ color: '#f5eeee', fontSize: '1.1rem', marginTop: 0 }}>{t('admin.newApiKey')}</h2>
        <form onSubmit={handleCreate} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', alignItems: 'end' }}>
          <label style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>
            {t('admin.apiKeyDescription')}
            <input
              required
              maxLength={100}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              placeholder={t('admin.apiKeyDescriptionPlaceholder')}
              style={{ ...inputStyle, marginTop: '0.4rem' }}
            />
          </label>
          <label style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>
            {t('admin.expirationDate')}
            <input
              required
              type="datetime-local"
              min={localDateTimeAfterDays(0)}
              value={form.expires_at}
              onChange={(event) => setForm({ ...form, expires_at: event.target.value })}
              style={{ ...inputStyle, marginTop: '0.4rem' }}
            />
          </label>
          <button type="submit" disabled={loading} className="btn btn-primary" style={{ minHeight: '44px' }}>
            {loading ? t('admin.creating') : t('admin.createApiKey')}
          </button>
          <fieldset style={{ gridColumn: '1 / -1', border: '1px solid #48201a', borderRadius: '6px', padding: '1rem' }}>
            <legend style={{ color: '#f5eeee', padding: '0 0.4rem' }}>{t('admin.permissions')}</legend>
            <label style={{ display: 'flex', gap: '0.6rem', color: '#b9a6a2', marginBottom: '0.75rem' }}>
              <input type="checkbox" checked={form.permissions.includes('catalog:read')} onChange={() => toggleScope('catalog:read')} />
              {t('admin.apiCatalogScope')}
            </label>
            <label style={{ display: 'flex', gap: '0.6rem', color: '#b9a6a2' }}>
              <input type="checkbox" checked={form.permissions.includes('promocodes:validate')} onChange={() => toggleScope('promocodes:validate')} />
              {t('admin.apiPromoScope')}
            </label>
          </fieldset>
        </form>

        {newKey && (
          <div role="status" style={{ marginTop: '1rem', padding: '1rem', border: '1px solid #43b581', borderRadius: '8px', backgroundColor: 'rgba(67,181,129,0.08)' }}>
            <strong style={{ display: 'block', color: '#43b581', marginBottom: '0.5rem' }}>{t('admin.apiKeyCreatedNotice')}</strong>
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <code style={{ color: '#f5eeee', overflowWrap: 'anywhere' }}>{newKey}</code>
              <button type="button" onClick={handleCopyKey} className="btn btn-secondary">{t('admin.copy')}</button>
            </div>
            <p style={{ color: '#b9a6a2', margin: '0.6rem 0 0', fontSize: '0.8rem' }}>{t('admin.apiKeyOneTimeHint')}</p>
          </div>
        )}
      </section>

      <section style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '10px', border: '1px solid #48201a', marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}>
          <h2 style={{ color: '#f5eeee', fontSize: '1.1rem', margin: 0 }}>{t('admin.activeApiKeys')}</h2>
          <button type="button" onClick={loadKeys} className="btn btn-secondary">{t('admin.refresh')}</button>
        </div>
        {keys.length === 0 ? (
          <p style={{ color: '#b9a6a2', margin: 0 }}>{t('admin.noApiKeys')}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '700px' }}>
              <thead>
                <tr style={{ color: '#b9a6a2', textAlign: 'left', borderBottom: '1px solid #48201a' }}>
                  <th style={{ padding: '0.8rem' }}>{t('admin.apiKey')}</th>
                  <th style={{ padding: '0.8rem' }}>{t('admin.apiKeyDescription')}</th>
                  <th style={{ padding: '0.8rem' }}>{t('admin.permissions')}</th>
                  <th style={{ padding: '0.8rem' }}>{t('admin.expirationDate')}</th>
                  <th style={{ padding: '0.8rem' }}>{t('admin.action')}</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((key) => {
                  const expired = key.expires_at && new Date(key.expires_at).getTime() <= Date.now();
                  return (
                    <tr key={key.id} style={{ color: '#f5eeee', borderBottom: '1px solid #48201a' }}>
                      <td style={{ padding: '0.8rem' }}><code>{key.key_prefix}••••</code></td>
                      <td style={{ padding: '0.8rem' }}>{key.description}</td>
                      <td style={{ padding: '0.8rem' }}>{key.permissions.join(', ') || '—'}</td>
                      <td style={{ padding: '0.8rem', color: expired ? '#ed5555' : '#b9a6a2' }}>{expired ? t('admin.expired') : formatDate(key.expires_at)}</td>
                      <td style={{ padding: '0.8rem' }}>
                        <button type="button" onClick={() => handleDelete(key)} className="btn btn-secondary" style={{ color: '#ed5555' }}>{t('admin.revoke')}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={{ backgroundColor: '#19100e', padding: '1.5rem', borderRadius: '10px', border: '1px solid #48201a' }}>
        <h2 style={{ color: '#f5eeee', fontSize: '1.1rem', marginTop: 0 }}>{t('admin.integrationGuide')}</h2>
        <p style={{ color: '#b9a6a2', lineHeight: 1.6 }}>
          {t('admin.apiKeyServerOnly')} <code>X-API-Key</code> {t('admin.apiKeyHeaderHint')}
        </p>
        <pre style={{ overflowX: 'auto', padding: '1rem', borderRadius: '6px', backgroundColor: '#100b0a', color: '#f0b44d' }}>{`curl -H "X-API-Key: YOUR_API_KEY" "${apiBaseUrl}/games?limit=50"`}</pre>
        <div style={{ display: 'grid', gap: '0.6rem', color: '#b9a6a2' }}>
          <div><code>GET {apiBaseUrl}/games</code> — {t('admin.apiGamesHint')} <code>limit</code> (1–100), <code>offset</code></div>
          <div><code>GET {apiBaseUrl}/games/:id</code> — {t('admin.apiGameHint')}</div>
          <div><code>GET {apiBaseUrl}/companies</code> — {t('admin.apiCompaniesHint')}</div>
          <div><code>POST {apiBaseUrl}/promocodes/validate</code> — {t('admin.apiPromoHint')} <code>{'{ "code": "WELCOME10" }'}</code></div>
        </div>
        <p style={{ color: '#b9a6a2', fontSize: '0.85rem', marginBottom: 0 }}>
          {t('admin.apiPrivacyHint')}
        </p>
      </section>
    </div>
  );
}
