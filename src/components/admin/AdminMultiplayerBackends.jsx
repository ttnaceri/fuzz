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
  const [maxPlayers, setMaxPlayers] = useState(8);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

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
        max_players: Number(maxPlayers),
      });
      success(t('admin.multiplayerCreated'));
      setGameId('');
      await loadData();
    } catch (error) {
      toastError(error.message || t('admin.multiplayerCreateError'));
    } finally {
      setCreating(false);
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
        <div style={{ flex: '0 1 170px' }}>
          <label htmlFor="multiplayer-max-players" style={{ color: '#b9a6a2', fontSize: '0.85rem', display: 'block', marginBottom: '0.4rem' }}>
            {t('admin.multiplayerMaxPlayers')}
          </label>
          <input
            id="multiplayer-max-players"
            type="number"
            min="2"
            max="32"
            value={maxPlayers}
            onChange={(event) => setMaxPlayers(event.target.value)}
            style={fieldStyle}
            disabled={creating}
          />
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
            {t('admin.multiplayerMaxPlayers')}: {backend.max_players} · {backend.status}
          </p>
          <p style={{ color: '#b9a6a2', margin: '0.7rem 0 0.25rem' }}>{t('admin.multiplayerHttpEndpoint')}</p>
          <code style={{ display: 'block', overflowWrap: 'anywhere', color: '#f5eeee' }}>{backend.http_url}</code>
          <p style={{ color: '#b9a6a2', margin: '0.7rem 0 0.25rem' }}>{t('admin.multiplayerWsEndpoint')}</p>
          <code style={{ display: 'block', overflowWrap: 'anywhere', color: '#f5eeee' }}>{backend.websocket_url}</code>
        </section>
      ))}

      <section style={{ ...cardStyle, marginTop: '1.5rem' }}>
        <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>{t('admin.multiplayerProtocol')}</h2>
        <p style={{ color: '#b9a6a2' }}>{t('admin.multiplayerProtocolHint')}</p>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: '#f5eeee', backgroundColor: '#100b0a', padding: '1rem', borderRadius: '6px' }}>
{`// Game iframe Fuzz ilovasiga so'rov yuboradi; auth token iframe'ga berilmaydi.
const fuzzOrigin = new URL(document.referrer).origin;
const requestId = crypto.randomUUID();
window.addEventListener('message', (event) => {
  if (event.origin !== fuzzOrigin || event.data?.requestId !== requestId) return;
  console.log(event.data);
});
window.parent.postMessage({
  type: 'fuzz:multiplayer:request',
  action: 'rooms:matchmake',
  requestId,
}, fuzzOrigin);

// Qo'llab-quvvatlanadigan action: rooms:list, rooms:create, rooms:matchmake,
// rooms:join, rooms:leave, rooms:ticket va rooms:state.
// Javob: event.data.data.room; rooms:ticket action bilan bir martalik ticket oling.
// WebSocket: {backend.websocket_url}?ticket={ticket}

WebSocket messages:
{"type":"position","position":{"x":1,"y":2,"z":0}}
{"type":"state","payload":{"yourGameState":"..."}}
{"type":"ping"}`}
        </pre>
      </section>
    </div>
  );
}
