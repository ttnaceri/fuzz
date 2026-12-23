import useGames from '../hooks/useGames.js';
import GameGrid from '../common/GameGrid.jsx';
import Loading from '../common/Loading.jsx';
import ErrorState from '../common/ErrorState.jsx';
import { useCart } from '../context/useCart.js';
import { useLanguage } from '../context/useLanguage.js';

export default function TopSellersPage() {
  const { games, loading, error, reload } = useGames({ filter: 'popular' });
  const { addItem } = useCart();
  const { t } = useLanguage();

  return (
    <div className="page">
      <h1 className="page-title">{t('home.topSellers') || 'Top Sellers'}</h1>
      {loading ? <Loading /> : error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : <GameGrid games={games} onAddToCart={addItem} />}
    </div>
  );
}