import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import Sidebar from '../common/Sidebar.jsx';

export default function WishlistPage() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [games, setGames] = useState([]);
  const [addons, setAddons] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!user) { setLoading(false); return; }

    Promise.all([
      api.get(`/api/users/${user.id}/wishlist`),
      api.get('/api/addons/wishlist'),
    ])
      .then(([gameData, addonData]) => {
        const gameList = gameData.games || [];
        setGames(gameList);
        setAddons(addonData.addons || []);

        const discounted = gameList.filter(g => g.discount > 0);
        if (discounted.length > 0 && 'Notification' in window && Notification.permission === 'granted') {
          discounted.forEach(g => {
            new Notification(`${t('wishlist.priceDrop')}: ${g.title}`, {
              body: `-${g.discount}%`,
              icon: g.image || '/image/logo.png',
            });
          });
        }
      })
      .catch((loadError) => setError(loadError.message || t('common.error')))
      .finally(() => setLoading(false));
  }, [user, t]);

  const removeAddon = async (addonId) => {
    try {
      await api.delete(`/api/addons/wishlist/${encodeURIComponent(addonId)}`);
      setAddons((current) => current.filter((addon) => String(addon.id) !== String(addonId)));
    } catch (removeError) {
      setError(removeError.message || t('common.error'));
    }
  };

  if (!user) {
    return (
      <div className="with-sidebar">
        <Sidebar />
        <div style={{ flex: 1, padding: '1.5rem' }}>
          <h1 className="page-title">{t('wishlist.title')}</h1>
          <div className="unavailable-notice">
            <Link to="/login">{t('auth.login')}</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="with-sidebar">
      <Sidebar />
      <div style={{ flex: 1, padding: '1.5rem' }}>
        <h1 className="page-title">{t('wishlist.title')}</h1>

        {loading ? (
          <p style={{ color: '#b9a6a2' }}>{t('common.loading')}</p>
        ) : error ? (
          <p style={{ color: '#ed5555' }}>{error}</p>
        ) : games.length === 0 && addons.length === 0 ? (
          <div style={{ textAlign: 'center', marginTop: '3rem' }}>
            <i className="fa-solid fa-heart" style={{ fontSize: '3rem', color: '#48201a', marginBottom: '1rem' }}></i>
            <h3 style={{ color: '#f5eeee' }}>{t('wishlist.empty')}</h3>
            <p style={{ color: '#b9a6a2', marginBottom: '1rem' }}>{t('wishlist.emptySub')}</p>
            <Link to="/store" className="btn btn-primary mt-2">{t('nav.store')}</Link>
          </div>
        ) : (
          <>
            {games.length > 0 && (
              <section className="section">
                <h2 className="section__title">{t('wishlist.games')}</h2>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '1rem' }}>
                  {games.map(g => (
                    <div key={g.id} style={{ backgroundColor: '#241411', borderRadius: '8px', border: '1px solid #48201a', overflow: 'hidden' }}>
                      {g.image && <img src={g.image} alt={g.title} style={{ width: '100%', height: '150px', objectFit: 'cover' }} />}
                      <div style={{ padding: '1rem' }}>
                        <h3 style={{ color: '#f5eeee', margin: '0 0 0.5rem 0' }}>{g.title}</h3>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          {g.discount > 0 ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <span style={{ color: '#43b581', fontWeight: 'bold' }}>${(g.price - g.price * (g.discount / 100)).toFixed(2)}</span>
                              <span style={{ textDecoration: 'line-through', color: '#b9a6a2', fontSize: '0.8rem' }}>${g.price}</span>
                              <span style={{ backgroundColor: '#f0b44d', color: '#000', padding: '0.1rem 0.3rem', borderRadius: '4px', fontSize: '0.7rem', fontWeight: 'bold' }}>-{g.discount}%</span>
                            </div>
                          ) : (
                            <span style={{ color: '#43b581', fontWeight: 'bold' }}>{g.price === 0 ? t('game.free') : `$${g.price}`}</span>
                          )}
                        </div>
                        <Link to={`/game/${g.id}`} className="btn btn-primary" style={{ display: 'block', textAlign: 'center', marginTop: '1rem', textDecoration: 'none' }}>
                          {t('game.details')}
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {addons.length > 0 && (
              <section className="section">
                <h2 className="section__title">{t('wishlist.addons')}</h2>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '1rem' }}>
                  {addons.map((addon) => (
                    <article key={addon.id} style={{ backgroundColor: '#241411', borderRadius: '8px', border: '1px solid #48201a', overflow: 'hidden' }}>
                      {addon.image_url && <img src={addon.image_url} alt="" style={{ width: '100%', height: '150px', objectFit: 'cover' }} />}
                      <div style={{ padding: '1rem' }}>
                        <small className="text-muted">{addon.game_title}</small>
                        <h3 style={{ color: '#f5eeee' }}>{addon.title}</h3>
                        <p className="text-muted">{addon.description}</p>
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                          <Link to="/addons" className="btn btn-primary">{t('discover.addons')}</Link>
                          <button type="button" className="btn btn-secondary" onClick={() => removeAddon(addon.id)}>
                            {t('wishlist.removeAddon')}
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}