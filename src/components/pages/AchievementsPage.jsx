import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';

export default function AchievementsPage() {
  const { t } = useLanguage();
  const [achievements, setAchievements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get('/api/achievements')
      .then((data) => {
        if (active) setAchievements(data.achievements || []);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || t('common.error'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [t]);

  return (
    <div className="page">
      <h1 className="page-title">{t('progress.achievementsTitle')}</h1>
      <p className="text-muted">{t('progress.achievementsDescription')}</p>
      {loading ? <p>{t('common.loading')}</p> : error ? (
        <p className="form-error" role="alert">{error}</p>
      ) : (
        <div className="game-grid">
          {achievements.map((achievement) => {
            const percentage = Math.min(100, Math.round((achievement.progress / achievement.target) * 100));
            return (
              <article className="card" key={achievement.id} style={{ padding: '1.25rem', opacity: achievement.unlocked ? 1 : 0.75 }}>
                <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
                  <span aria-hidden="true" style={{ fontSize: '1.8rem' }}>{achievement.unlocked ? '🏆' : '🔒'}</span>
                  <div style={{ flex: 1 }}>
                    <h2 style={{ margin: '0 0 0.4rem', fontSize: '1.05rem' }}>{t(`progress.${achievement.key}Title`)}</h2>
                    <p className="text-muted" style={{ margin: '0 0 0.8rem' }}>{t(`progress.${achievement.key}Description`)}</p>
                    <progress max={achievement.target} value={Math.min(achievement.progress, achievement.target)} style={{ width: '100%' }} />
                    <small className="text-muted">
                      {achievement.kind === 'seconds'
                        ? `${(achievement.progress / 3600).toFixed(1)} / ${(achievement.target / 3600).toFixed(0)} ${t('progress.hours')}`
                        : `${achievement.progress} / ${achievement.target}`}
                    </small>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
