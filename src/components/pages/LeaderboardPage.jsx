import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';

function formatPlaytime(seconds, t) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours} ${t('progress.hours')} ${minutes} ${t('progress.minutes')}`;
}

export default function LeaderboardPage() {
  const { t, lang } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const [seasons, setSeasons] = useState([]);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const seasonId = searchParams.get('seasonId') || '';

  useEffect(() => {
    let active = true;
    api.get('/api/seasons')
      .then((data) => {
        if (active) setSeasons(data.seasons || []);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || t('common.error'));
      });
    return () => { active = false; };
  }, [t]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const query = seasonId ? `?seasonId=${encodeURIComponent(seasonId)}` : '';
    api.get(`/api/leaderboard${query}`)
      .then((data) => {
        if (active) setRows(data.leaderboard || []);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || t('common.error'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [seasonId, t]);

  const getSeasonTitle = (season) => (
    lang === 'ru' ? season.title_ru || season.title_uz
      : lang === 'en' ? season.title_en || season.title_uz
        : season.title_uz
  );

  return (
    <div className="page">
      <div className="section__header">
        <h1 className="page-title">{t('progress.leaderboardTitle')}</h1>
        <Link className="btn btn-secondary" to="/events">{t('progress.eventsTitle')}</Link>
      </div>
      <label className="discover-filter">
        <span>{t('progress.leaderboardPeriod')}</span>
        <select
          className="form-input"
          value={seasonId}
          onChange={(event) => setSearchParams(event.target.value ? { seasonId: event.target.value } : {})}
        >
          <option value="">{t('progress.allTime')}</option>
          {seasons.map((season) => (
            <option key={season.id} value={season.id}>{getSeasonTitle(season)}</option>
          ))}
        </select>
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {loading ? <p>{t('common.loading')}</p> : rows.length ? (
        <div style={{ overflowX: 'auto' }}>
          <table className="admin-table">
            <thead><tr>
              <th>{t('progress.rank')}</th>
              <th>{t('progress.player')}</th>
              <th>{t('progress.playtime')}</th>
            </tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.userId}>
                  <td>{row.rank}</td>
                  <td>{row.username || t('progress.player')}</td>
                  <td>{formatPlaytime(row.playedSeconds, t)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="text-muted">{t('progress.leaderboardEmpty')}</p>}
      <p className="text-muted">{t('progress.playtimeNotice')}</p>
    </div>
  );
}
