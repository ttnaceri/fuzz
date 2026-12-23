import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';
import { saveBlobAsFile } from '../utils/downloadFile.js';

export default function AddonsPage() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { error: toastError } = useToast();
  const navigate = useNavigate();
  const [addons, setAddons] = useState([]);
  const [games, setGames] = useState([]);
  const [gameId, setGameId] = useState('');
  const [modType, setModType] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [wishlistIds, setWishlistIds] = useState(new Set());
  const [error, setError] = useState('');
  const { success } = useToast();

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get('/api/addons'),
      user ? api.get('/api/addons/wishlist') : Promise.resolve({ addons: [] }),
    ])
      .then(([data, wishlist]) => {
        if (!active) return;
        setAddons(data.addons || []);
        setGames(data.games || []);
        setWishlistIds(new Set((wishlist.addons || []).map((addon) => String(addon.id))));
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || t('common.error'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [t, user?.id]);

  const handleToggleWishlist = async (addon) => {
    if (!user) {
      navigate('/login', { state: { from: '/addons' } });
      return;
    }
    setBusyId(addon.id);
    try {
      if (wishlistIds.has(String(addon.id))) {
        await api.delete(`/api/addons/wishlist/${encodeURIComponent(addon.id)}`);
        setWishlistIds((current) => new Set([...current].filter((id) => id !== String(addon.id))));
        success(t('wishlist.removed'));
      } else {
        await api.post('/api/addons/wishlist', { addonId: addon.id });
        setWishlistIds((current) => new Set([...current, String(addon.id)]));
        success(t('wishlist.added'));
      }
    } catch (wishlistError) {
      toastError(wishlistError.message || t('common.error'));
    } finally {
      setBusyId('');
    }
  };

  const handleDownload = async (addon) => {
    if (!user) {
      navigate('/login', { state: { from: '/addons' } });
      return;
    }
    setBusyId(addon.id);
    try {
      const file = await api.download(`/api/marketplace/assets/${addon.asset_key}`);
      saveBlobAsFile(file.blob, file.fileName || `${addon.title}.zip`);
    } catch (downloadError) {
      toastError(downloadError.message || t('common.error'));
    } finally {
      setBusyId('');
    }
  };

  const visibleAddons = addons.filter((addon) => (
    (!gameId || String(addon.game_id) === gameId)
    && (!modType || addon.mod_type === modType)
  ));

  return (
    <div className="page discover-page">
      <h1 className="page-title">{t('discover.addons')}</h1>
      <p className="discover-page__intro">{t('discover.addonsIntro')}</p>
      <label className="discover-filter">
        <span>{t('discover.filterGame')}</span>
        <select className="form-input" value={gameId} onChange={(event) => setGameId(event.target.value)}>
          <option value="">{t('discover.allSupportedGames')}</option>
          {games.map((game) => <option key={game.id} value={String(game.id)}>{game.title}</option>)}
        </select>
      </label>
      <label className="discover-filter">
        <span>{t('discover.modType')}</span>
        <select className="form-input" value={modType} onChange={(event) => setModType(event.target.value)}>
          <option value="">{t('discover.allModTypes')}</option>
          <option value="hud">HUD</option>
          <option value="vehicle">{t('discover.vehicle')}</option>
          <option value="weapon">{t('discover.weapon')}</option>
          <option value="other">{t('discover.other')}</option>
        </select>
      </label>

      {loading ? <p>{t('common.loading')}</p> : error ? (
        <p className="form-error" role="alert">{error}</p>
      ) : visibleAddons.length === 0 ? (
        <p className="text-muted">{games.length ? t('discover.addonsEmpty') : t('discover.noModGames')}</p>
      ) : (
        <div className="discover-grid">
          {visibleAddons.map((addon) => (
            <article className="discover-card" key={addon.id}>
              {addon.image_url ? (
                <img src={addon.image_url} alt="" className="discover-card__image" loading="lazy" />
              ) : (
                <div className="discover-card__placeholder"><i className="fa-solid fa-puzzle-piece" aria-hidden="true" /></div>
              )}
              <div className="discover-card__body">
                <div className="discover-card__meta"><span>{addon.game_title}</span><span>{t('discover.free')}</span></div>
                <h3>{addon.title}</h3>
                <p>{addon.description}</p>
                <small>{t('discover.modType')}: {addon.mod_type || 'other'}{addon.weapon_type ? ` · ${addon.weapon_type}` : ''}</small>
                <small>{t('discover.itemId')}: <code>{addon.id}</code></small>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busyId === addon.id}
                    onClick={() => handleToggleWishlist(addon)}
                    aria-label={t(wishlistIds.has(String(addon.id)) ? 'wishlist.removeAddon' : 'wishlist.addAddon')}
                  >
                    <i className={`fa-${wishlistIds.has(String(addon.id)) ? 'solid' : 'regular'} fa-heart`} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busyId === addon.id}
                    onClick={() => handleDownload(addon)}
                  >
                    {busyId === addon.id ? t('common.loading') : t('discover.download')}
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
