import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import useAuth from '../hooks/useAuth.js';
import useGames from '../hooks/useGames.js';
import { useCart } from '../context/useCart.js';
import { useLanguage } from '../context/useLanguage.js';
import GameGrid from '../common/GameGrid.jsx';
import Loading from '../common/Loading.jsx';
import ErrorState from '../common/ErrorState.jsx';
import { getGameRecommendations } from '../utils/gameRecommendations.js';

export default function RecommendationsPage() {
  const { user } = useAuth();
  const { games, loading: gamesLoading, error: gamesError, reload } = useGames();
  const { addItem } = useCart();
  const { t } = useLanguage();
  const [library, setLibrary] = useState([]);
  const [wishlist, setWishlist] = useState([]);
  const [popularGames, setPopularGames] = useState([]);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState(null);
  const [profileReloadKey, setProfileReloadKey] = useState(0);

  useEffect(() => {
    if (!user?.id) {
      setProfileLoading(false);
      return undefined;
    }

    let active = true;
    setProfileLoading(true);
    setProfileError(null);
    Promise.all([
      api.get(`/api/users/${encodeURIComponent(user.id)}/library`),
      api.get(`/api/users/${encodeURIComponent(user.id)}/wishlist`),
      api.get('/api/games', { params: { filter: 'popular' } }),
    ])
      .then(([libraryData, wishlistData, popularData]) => {
        if (!active) return;
        setLibrary(libraryData.games || []);
        setWishlist(wishlistData.games || []);
        setPopularGames(popularData.games || []);
      })
      .catch((error) => {
        if (active) setProfileError(error);
      })
      .finally(() => {
        if (active) setProfileLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user?.id, profileReloadKey]);

  const recommendations = useMemo(() => getGameRecommendations({
    games,
    library,
    wishlist,
    popularGames,
  }), [games, library, wishlist, popularGames]);

  if (gamesLoading || profileLoading) return <Loading />;
  if (gamesError || profileError) {
    const error = profileError || gamesError;
    return (
      <ErrorState
        title={t('common.error')}
        message={error.message || t('recommendations.loadError')}
        onRetry={() => {
          if (profileError) {
            setProfileLoading(true);
            setProfileError(null);
            setProfileReloadKey((key) => key + 1);
          }
          reload();
        }}
      />
    );
  }

  return (
    <div className="page">
      <div className="section__header">
        <div>
          <h1 className="page-title">{t('recommendations.title')}</h1>
          <p className="text-muted">{t('recommendations.description')}</p>
        </div>
        <Link to="/wishlist" className="btn btn-secondary">{t('nav.wishlist')}</Link>
      </div>
      {recommendations.length > 0 ? (
        <GameGrid games={recommendations} onAddToCart={addItem} />
      ) : (
        <div className="state" style={{ textAlign: 'center', padding: '2rem', color: '#b9a6a2' }}>
          <i className="fa-solid fa-wand-magic-sparkles" aria-hidden="true" style={{ fontSize: '2rem' }} />
          <p>{t(library.length || wishlist.length ? 'recommendations.empty' : 'recommendations.addGames')}</p>
          <Link to={library.length || wishlist.length ? '/store' : '/wishlist'} className="btn btn-primary">
            {library.length || wishlist.length ? t('nav.store') : t('nav.wishlist')}
          </Link>
        </div>
      )}
    </div>
  );
}
