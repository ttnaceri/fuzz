import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import { isMobileDevice } from '../utils/device.js';

function getGameGenres(game) {
  const values = Array.isArray(game.genres)
    ? game.genres
    : typeof game.genre === 'string'
      ? game.genre.split(',')
      : [];

  return values.map((genre) => String(genre).trim()).filter(Boolean);
}

function isGameUnavailable(game) {
  return game.available === false
    || game.available === 0
    || game.available === '0'
    || game.availability === 'unavailable';
}

export default function LibraryPage() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const isDesktopApp = Boolean(window.fuzzDesktop);
  const isMobile = isMobileDevice();
  const [games, setGames] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('');
  const [availability, setAvailability] = useState('all');

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return undefined;
    }

    let active = true;
    setLoading(true);
    setLoadError(false);

    api.get(`/api/users/${user.id}/library`)
      .then((data) => {
        if (active) setGames(Array.isArray(data?.games) ? data.games : []);
      })
      .catch(() => {
        if (active) setLoadError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user, reloadKey]);

  const genres = useMemo(
    () => [...new Set(games.flatMap(getGameGenres))].sort((a, b) => a.localeCompare(b)),
    [games]
  );

  const filteredGames = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();

    return games.filter((game) => {
      const gameGenres = getGameGenres(game);
      const matchesSearch = !query
        || String(game.title || '').toLocaleLowerCase().includes(query)
        || gameGenres.some((genre) => genre.toLocaleLowerCase().includes(query));
      const matchesGenre = !selectedGenre || gameGenres.includes(selectedGenre);
      const unavailable = isGameUnavailable(game);
      const matchesAvailability = availability === 'all'
        || (availability === 'available' && !unavailable)
        || (availability === 'unavailable' && unavailable);

      return matchesSearch && matchesGenre && matchesAvailability;
    });
  }, [games, search, selectedGenre, availability]);

  if (loading) {
    return <div className="library-page library-page__message">{t('common.loading')}</div>;
  }

  if (loadError) {
    return (
      <div className="library-page library-page__message" role="alert">
        <p>{t('library.loadError')}</p>
        <button className="btn btn-primary" type="button" onClick={() => setReloadKey((key) => key + 1)}>
          {t('common.retry')}
        </button>
      </div>
    );
  }

  return (
    <div className="page library-page">
      <h1 className="page-title">{t('library.title')}</h1>

      {games.length === 0 ? (
        <div className="library-empty">
          <i className="fa-solid fa-box-open" aria-hidden="true" />
          <h3>{t('library.empty')}</h3>
          <p>{t('library.emptySub')}</p>
          <Link to="/store" className="btn btn-primary mt-2">{t('nav.store')}</Link>
        </div>
      ) : (
        <>
          <div className="library__controls">
            <label className="library__field library__search">
              <span>{t('library.search')}</span>
              <div className="library__input-wrap">
                <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t('library.searchPlaceholder')}
                />
              </div>
            </label>

            <label className="library__field">
              <span>{t('library.genreFilter')}</span>
              <select value={selectedGenre} onChange={(event) => setSelectedGenre(event.target.value)}>
                <option value="">{t('library.allGenres')}</option>
                {genres.map((genre) => <option key={genre} value={genre}>{genre}</option>)}
              </select>
            </label>

            <label className="library__field">
              <span>{t('library.availabilityFilter')}</span>
              <select value={availability} onChange={(event) => setAvailability(event.target.value)}>
                <option value="all">{t('library.allGames')}</option>
                <option value="available">{t('library.available')}</option>
                <option value="unavailable">{t('library.unavailable')}</option>
              </select>
            </label>
          </div>

          <p className="library__results" aria-live="polite">
            {t('library.results')}: {filteredGames.length} / {games.length}
          </p>

          {filteredGames.length === 0 ? (
            <div className="library-empty library-empty--filtered">
              <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
              <h3>{t('library.noResults')}</h3>
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => {
                  setSearch('');
                  setSelectedGenre('');
                  setAvailability('all');
                }}
              >
                {t('library.clearFilters')}
              </button>
            </div>
          ) : (
            <div className="library-grid">
              {filteredGames.map((game) => {
                const gameGenres = getGameGenres(game);

                return (
                  <article className="library-card" key={game.id}>
                    {game.image ? (
                      <img className="library-card__image" src={game.image} alt={game.title} loading="lazy" />
                    ) : (
                      <div className="library-card__placeholder" aria-hidden="true">
                        <i className="fa-solid fa-gamepad" />
                      </div>
                    )}
                    <div className="library-card__body">
                      <div className="library-card__heading">
                        <h2 title={game.title}>{game.title}</h2>
                        <span className={`library-card__status${isGameUnavailable(game) ? ' is-unavailable' : ''}`}>
                          <i className={`fa-solid ${isGameUnavailable(game) ? 'fa-circle-exclamation' : 'fa-circle-check'}`} aria-hidden="true" />
                          {isGameUnavailable(game) ? t('library.unavailable') : t('library.available')}
                        </span>
                      </div>
                      {gameGenres.length > 0 && (
                        <div className="library-card__genres">
                          {gameGenres.map((genre) => (
                            <span className="badge badge-warning library-card__genre-tag" key={`${game.id}-${genre}`}>
                              {genre}
                            </span>
                          ))}
                        </div>
                      )}
                      {isDesktopApp ? (
                        <Link to={`/game/${game.id}/play`} className="library-card__play">
                          <i className="fa-solid fa-play" aria-hidden="true" />
                          {t('library.play')}
                        </Link>
                      ) : isMobile ? (
                        <p className="text-muted">{t('game.desktopOnly')}</p>
                      ) : (
                        <a
                          href="https://github.com/ttnaceri/fuzz/releases/latest/download/FuzzSetup.exe"
                          className="library-card__play"
                          download
                        >
                          <i className="fa-solid fa-download" aria-hidden="true" />
                          {t('header.setupDownload')}
                        </a>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
