import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';

const fieldStyle = {
  width: '100%',
  padding: '0.75rem',
  backgroundColor: '#100b0a',
  border: '1px solid #48201a',
  color: '#fff',
  borderRadius: '4px',
};

const cardStyle = {
  backgroundColor: '#241411',
  padding: '1.25rem',
  borderRadius: '8px',
  border: '1px solid #48201a',
  marginBottom: '1rem',
  color: '#f5eeee',
};

export default function AdminMultiplayerBackends() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [games, setGames] = useState([]);
  const [backends, setBackends] = useState([]);
  const [gameId, setGameId] = useState('');
  const [backendUrl, setBackendUrl] = useState('');
  const [urlDrafts, setUrlDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [savingId, setSavingId] = useState('');

  const gamesWithoutBackend = useMemo(() => {
    const configuredIds = new Set(backends.map((backend) => String(backend.game_id)));
    return games.filter((game) => !configuredIds.has(String(game.id)));
  }, [backends, games]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [gamesData, backendsData] = await Promise.all([
        api.get('/api/admin/multiplayer-backends/games'),
        api.get('/api/admin/multiplayer-backends'),
      ]);
      setGames(gamesData.games || []);
      setBackends(backendsData.backends || []);
    } catch (error) {
      toastError(error.message || t('admin.multiplayerLoadError'));
    } finally {
      setLoading(false);
    }
  }, [t, toastError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreate = async (event) => {
    event.preventDefault();
    if (!gameId) {
      toastError(t('admin.multiplayerSelectGame'));
      return;
    }
    setCreating(true);
    try {
      await api.post('/api/admin/multiplayer-backends', {
        game_id: gameId,
        backend_url: backendUrl,
      });
      success(t('admin.multiplayerCreated'));
      setGameId('');
      setBackendUrl('');
      await loadData();
    } catch (error) {
      toastError(error.message || t('admin.multiplayerCreateError'));
    } finally {
      setCreating(false);
    }
  };

  const handleSaveUrl = async (backend) => {
    const backendUrlValue = urlDrafts[backend.id] ?? backend.backend_url ?? '';
    setSavingId(backend.id);
    try {
      const result = await api.put(`/api/admin/multiplayer-backends/${encodeURIComponent(backend.id)}`, {
        backend_url: backendUrlValue,
      });
      setUrlDrafts((current) => ({ ...current, [backend.id]: result.backend_url }));
      success(t('admin.multiplayerUrlSaved'));
      await loadData();
    } catch (error) {
      toastError(error.message || t('admin.multiplayerCreateError'));
    } finally {
      setSavingId('');
    }
  };

  return (
    <div>
      <h1 style={{ color: '#f5eeee', marginBottom: '0.75rem' }}>{t('admin.multiplayerBackends')}</h1>
      <p style={{ color: '#b9a6a2', marginBottom: '1.5rem' }}>{t('admin.multiplayerIntro')}</p>

      <form onSubmit={handleCreate} style={{ ...cardStyle, display: 'flex', gap: '1rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div style={{ flex: '2 1 260px' }}>
          <label htmlFor="multiplayer-game" style={{ color: '#b9a6a2', fontSize: '0.85rem', display: 'block', marginBottom: '0.4rem' }}>
            {t('admin.multiplayerGame')}
          </label>
          <select
            id="multiplayer-game"
            value={gameId}
            onChange={(event) => setGameId(event.target.value)}
            style={fieldStyle}
            disabled={loading || creating || gamesWithoutBackend.length === 0}
          >
            <option value="">{t('admin.multiplayerSelectGame')}</option>
            {gamesWithoutBackend.map((game) => (
              <option key={game.id} value={game.id}>{game.title} — ID {game.id}</option>
            ))}
          </select>
        </div>
        <div style={{ flex: '3 1 320px' }}>
          <label htmlFor="multiplayer-backend-url" style={{ color: '#b9a6a2', fontSize: '0.85rem', display: 'block', marginBottom: '0.4rem' }}>
            {t('admin.multiplayerBackendUrl')}
          </label>
          <input
            id="multiplayer-backend-url"
            type="url"
            required
            maxLength={2048}
            placeholder="https://game.example/api"
            value={backendUrl}
            onChange={(event) => setBackendUrl(event.target.value)}
            style={fieldStyle}
            disabled={creating}
          />
          <small style={{ color: '#b9a6a2' }}>{t('admin.multiplayerBackendUrlHint')}</small>
        </div>
        <button
          type="submit"
          disabled={loading || creating || gamesWithoutBackend.length === 0}
          style={{ padding: '0.8rem 1.25rem', backgroundColor: '#8a1200', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}
        >
          {creating ? t('admin.multiplayerCreating') : t('admin.multiplayerCreate')}
        </button>
      </form>

      {games.length > 0 && gamesWithoutBackend.length === 0 && (
        <p role="status" style={{ color: '#b9a6a2' }}>{t('admin.multiplayerAllConfigured')}</p>
      )}

      {loading ? (
        <p style={{ color: '#b9a6a2' }}>{t('admin.multiplayerLoading')}</p>
      ) : backends.length === 0 ? (
        <p style={{ color: '#b9a6a2' }}>{t('admin.multiplayerNone')}</p>
      ) : backends.map((backend) => (
        <section key={backend.id} style={cardStyle}>
          <h2 style={{ margin: '0 0 0.75rem', fontSize: '1.1rem' }}>{backend.title}</h2>
          <p style={{ color: '#b9a6a2', margin: '0.4rem 0' }}>
            {t('admin.multiplayerGameId')}: <code>{backend.game_id}</code>
          </p>
          <p style={{ color: '#b9a6a2', margin: '0.4rem 0' }}>
            {t('admin.multiplayerBackendId')}: <code>{backend.id}</code>
          </p>
          <p style={{ color: '#b9a6a2', margin: '0.4rem 0' }}>
            {t('admin.multiplayerStatus')}: {backend.status}
          </p>
          <label style={{ display: 'block', marginTop: '0.7rem', color: '#b9a6a2' }}>
            {t('admin.multiplayerBackendUrl')}
            <input
              type="url"
              maxLength={2048}
              value={urlDrafts[backend.id] ?? backend.backend_url ?? ''}
              onChange={(event) => setUrlDrafts((current) => ({ ...current, [backend.id]: event.target.value }))}
              style={{ ...fieldStyle, marginTop: '0.3rem' }}
            />
          </label>
          <button
            type="button"
            onClick={() => handleSaveUrl(backend)}
            disabled={Boolean(savingId)}
            style={{ marginTop: '0.6rem', padding: '0.65rem 1rem', backgroundColor: '#8a1200', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}
          >
            {savingId === backend.id ? t('common.loading') : t('admin.multiplayerSaveUrl')}
          </button>
        </section>
      ))}

      <section style={{ ...cardStyle, marginTop: '1.5rem' }}>
        <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>{t('admin.multiplayerProtocol')}</h2>
        <p style={{ color: '#b9a6a2' }}>{t('admin.multiplayerProtocolHint')}</p>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: '#f5eeee', backgroundColor: '#100b0a', padding: '1rem', borderRadius: '6px' }}>
{`// Fuzz faqat URL beradi; game o'z backendidagi CRUD va game state'ni boshqaradi.
const fuzzOrigin = new URL(document.referrer).origin;
const requestId = crypto.randomUUID();
window.addEventListener('message', (event) => {
  if (event.origin !== fuzzOrigin || event.data?.requestId !== requestId) return;
  if (!event.data.success) return console.error(event.data.error);
  const backendUrl = event.data.data.backendUrl;
  // Game shu URL bilan o'z backend API'lariga murojaat qiladi.
});
window.parent.postMessage({
  type: 'fuzz:multiplayer:request',
  action: 'backend:url',
  requestId,
}, fuzzOrigin);

// Server CRUD, authentication, matchmaking va real-time protokolini o'yin belgilaydi.
// Fuzz foydalanuvchining sessiyasi yoki tokenini tashqi backendka uzatmaydi.
// O'yin Fuzz skin inventarini alohida 'inventory:skins' action bilan so'rashi mumkin.`}
        </pre>
      </section>
    </div>
  );
}
