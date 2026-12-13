import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';
import { formatPrice } from '../utils/formatters.js';

function formatPlayTime(seconds) {
  const minutes = Math.floor(Number(seconds || 0) / 60);
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
}

export default function CreatorAnalyticsPage() {
  const { t } = useLanguage();
  const [analytics, setAnalytics] = useState({ products: [], games: [], pendingApplications: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get('/api/creator/analytics')
      .then((data) => {
        if (active) {
          setAnalytics({
            products: data.products || [],
            games: data.games || [],
            pendingApplications: data.pendingApplications || [],
          });
          setError('');
        }
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || t('common.error'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [t]);

  if (loading) return <div className="page">{t('common.loading')}</div>;

  return (
    <div className="page discover-page">
      <h1 className="page-title">{t('discover.creatorAnalytics')}</h1>
      <p className="discover-page__intro">{t('discover.creatorAnalyticsIntro')}</p>
      {error && <p className="form-error" role="alert">{error}</p>}

      {analytics.pendingApplications.length > 0 && (
        <section className="creator-review-list">
          <h2>{t('discover.pendingApplications')}</h2>
          {analytics.pendingApplications.map((application) => (
            <article className="creator-review-card" key={`${application.application_type}:${application.title}`}>
              <span>{application.title}</span>
              <span>{t('discover.pendingTitle')}</span>
            </article>
          ))}
        </section>
      )}

      <section className="creator-review-list">
        <h2>{t('discover.products')}</h2>
        {analytics.products.length === 0 ? (
          <p className="text-muted">{t('discover.analyticsEmpty')}</p>
        ) : analytics.products.map((product) => (
          <article className="creator-review-card creator-review-card--stacked" key={product.id}>
            <div className="creator-review-card__heading">
              <div>
                <h3>{product.title}</h3>
                <small>{t('discover.itemId')}: <code>{product.id}</code></small>
              </div>
              <span>{t(product.status === 'active' ? 'discover.active' : 'discover.hidden')}</span>
            </div>
            <div className="creator-analytics__metrics">
              <span>{t('discover.sales')}: <strong>{Number(product.sales || 0)}</strong></span>
              <span>{t('discover.buyers')}: <strong>{Number(product.buyers || 0)}</strong></span>
              <span>{t('discover.revenue')}: <strong>{formatPrice(product.revenue || 0)}</strong></span>
            </div>
          </article>
        ))}
      </section>

      <section className="creator-review-list">
        <h2>{t('discover.publishedGames')}</h2>
        {analytics.games.length === 0 ? (
          <p className="text-muted">{t('discover.analyticsEmpty')}</p>
        ) : analytics.games.map((game) => (
          <article className="creator-review-card creator-review-card--stacked" key={game.id}>
            <div className="creator-review-card__heading">
              <div>
                <h3>{game.title}</h3>
                <small>{t('discover.gameId')}: <code>{game.id}</code></small>
              </div>
              <Link to={`/game/${encodeURIComponent(game.id)}`}>{t('discover.openGame')}</Link>
            </div>
            <div className="creator-analytics__metrics">
              <span>{t('discover.owners')}: <strong>{Number(game.owners || 0)}</strong></span>
              <span>{t('discover.players')}: <strong>{Number(game.players || 0)}</strong></span>
              <span>{t('discover.totalPlayTime')}: <strong>{formatPlayTime(game.play_seconds)}</strong></span>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
