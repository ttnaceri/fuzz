import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';

function formatPlaytime(seconds, t) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours} ${t('progress.hours')} ${minutes} ${t('progress.minutes')}`;
}

export default function EventsPage() {
  const { t, lang } = useLanguage();
  const [seasons, setSeasons] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get('/api/seasons')
      .then((data) => {
        if (active) setSeasons(data.seasons || []);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || t('common.error'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [t]);

  const getSeasonTitle = (season) => (
    lang === 'ru' ? season.title_ru || season.title_uz
      : lang === 'en' ? season.title_en || season.title_uz
        : season.title_uz
  );

  return (
    <div className="page">
      <div className="section__header">
        <div>
          <h1 className="page-title">{t('progress.eventsTitle')}</h1>
          <p className="text-muted">{t('progress.eventsDescription')}</p>
        </div>
        <Link className="btn btn-secondary" to="/leaderboard">{t('progress.leaderboardTitle')}</Link>
      </div>
      {loading ? <p>{t('common.loading')}</p> : error ? (
        <p className="form-error" role="alert">{error}</p>
      ) : seasons.length === 0 ? (
        <p className="text-muted">{t('progress.eventsEmpty')}</p>
      ) : (
        <div className="game-grid">
          {seasons.map((season) => {
            const now = Date.now();
            const started = now >= Number(season.starts_at);
            const ended = now > Number(season.ends_at);
            const progress = Math.min(Number(season.progress_seconds || 0), Number(season.goal_seconds));
            const percentage = Math.min(100, Math.round((progress / Number(season.goal_seconds)) * 100));
            return (
              <article className="card" key={season.id} style={{ padding: '1.25rem' }}>
                <h2 style={{ marginTop: 0 }}>{getSeasonTitle(season)}</h2>
                <p className="text-muted">
                  {new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }).format(new Date(season.starts_at))}
                  {' — '}
                  {new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }).format(new Date(season.ends_at))}
                </p>
                <p>{t('progress.challengeGoal')}: {formatPlaytime(Number(season.goal_seconds), t)}</p>
                <p>{ended ? t('progress.eventEnded') : started ? t('progress.eventActive') : t('progress.eventUpcoming')}</p>
                <progress max={Number(season.goal_seconds)} value={progress} style={{ width: '100%' }} />
                <small className="text-muted">
                  {formatPlaytime(Number(season.progress_seconds || 0), t)} ({percentage}%)
                </small>
                <div style={{ marginTop: '1rem' }}>
                  <Link className="btn btn-primary" to={`/leaderboard?seasonId=${encodeURIComponent(season.id)}`}>
                    {t('progress.viewLeaderboard')}
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
