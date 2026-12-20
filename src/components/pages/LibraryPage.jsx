import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import { installOwnedGame } from '../services/desktopGameService.js';
import useToast from '../hooks/useToast.js';
import GameActionContextMenu from '../common/GameActionContextMenu.jsx';
import { realtimeClient } from '../services/realtimeClient.js';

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
  const navigate = useNavigate();
  const isDesktopApp = Boolean(window.fuzzDesktop);
  const [games, setGames] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('');
  const [availability, setAvailability] = useState('all');
  const [installedIds, setInstalledIds] = useState(new Set());
  const [installStatusLoading, setInstallStatusLoading] = useState(isDesktopApp);
  const [installStatusError, setInstallStatusError] = useState('');
  const [installingGameId, setInstallingGameId] = useState('');
  const [activeGameId, setActiveGameId] = useState('');
  const [installError, setInstallError] = useState('');
  const [wishlistIds, setWishlistIds] = useState(new Set());
  const [wishlistError, setWishlistError] = useState('');
  const { success, error: toastError } = useToast();

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return undefined;
    }

    let active = true;
    setLoading(true);
    setLoadError(false);
    setInstallError('');
    setInstallStatusError('');
    setInstallStatusLoading(isDesktopApp);

    api.get(`/api/users/${user.id}/library`)
      .then((data) => {
        if (!active) return;
        const libraryGames = Array.isArray(data?.games) ? data.games : [];
        setGames(libraryGames);
        if (isDesktopApp) {
          Promise.all(libraryGames.map(async (game) => (
            [String(game.id), await window.fuzzDesktop.isGameInstalled(game.id, game.title)]
          )))
            .then((statuses) => {
              if (active) setInstalledIds(new Set(statuses.filter(([, installed]) => installed).map(([id]) => id)));
            })
            .catch((statusError) => {
              if (active) setInstallStatusError(statusError.message || t('common.error'));
            })
            .finally(() => {
              if (active) setInstallStatusLoading(false);
            });
        } else {
          setInstalledIds(new Set());
          setInstallStatusLoading(false);
        }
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
  }, [user, reloadKey, isDesktopApp, t]);

  useEffect(() => {
    if (!user) return undefined;
    const reloadLibrary = () => {
      setReloadKey((key) => key + 1);
    };
    return realtimeClient.subscribeWithFallback(['library.updated'], reloadLibrary);
  }, [user?.id]);

  useEffect(() => {
    if (!isDesktopApp) return undefined;
    let active = true;
    const updateActiveGame = (state) => {
      if (active) setActiveGameId(state?.gameId ? String(state.gameId) : '');
    };
    const unsubscribe = window.fuzzDesktop.onGameWindowState(updateActiveGame);
    window.fuzzDesktop.getGameWindowState()
      .then(updateActiveGame)
      .catch((stateError) => {
        if (active) setInstallStatusError(stateError.message || t('common.error'));
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [isDesktopApp, t]);

  useEffect(() => {
    if (!user) {
      setWishlistIds(new Set());
      setWishlistError('');
      return undefined;
    }

    let active = true;
    setWishlistError('');
    api.get(`/api/users/${user.id}/wishlist`)
      .then((data) => {
        if (active) setWishlistIds(new Set((data.games || []).map((game) => String(game.id))));
      })
      .catch((error) => {
        if (active) setWishlistError(error.message || t('library.wishlistLoadError'));
      });

    return () => {
      active = false;
    };
  }, [user, t]);

  const handleInstall = async (game, mode) => {
    const gameId = String(game.id);
    setInstallingGameId(gameId);
    setInstallError('');
    try {
      await installOwnedGame(game, mode);
      setInstalledIds((ids) => new Set([...ids, gameId]));
      success(`${game.title}: ${t('library.installed')}`);
    } catch (error) {
      setInstallError(error.message || t('common.error'));
      toastError(error.message || t('common.error'));
    } finally {
      setInstallingGameId('');
    }
  };

  const handleToggleFavorite = async (game) => {
    const gameId = String(game.id);
    try {
      if (wishlistIds.has(gameId)) {
        await api.delete(`/api/wishlist/${user.id}/${game.id}`);
        setWishlistIds((ids) => new Set([...ids].filter((id) => id !== gameId)));
        success(t('wishlist.removed'));
      } else {
        await api.post('/api/wishlist', { gameId: game.id });
        setWishlistIds((ids) => new Set([...ids, gameId]));
        success(t('wishlist.added'));
      }
    } catch (error) {
      toastError(error.message || t('common.error'));
    }
  };

  const handleRemoveFromAccount = async (game) => {
    if (!window.confirm(`${t('library.removeFromAccountConfirm')}\n\n${game.title}`)) return;
    try {
      await api.delete(`/api/users/${user.id}/library/${game.id}`);
      setGames((currentGames) => currentGames.filter((item) => String(item.id) !== String(game.id)));
      setInstalledIds((ids) => new Set([...ids].filter((id) => id !== String(game.id))));
      success(t('library.removeFromAccountSuccess'));
    } catch (error) {
      toastError(error.message || t('common.error'));
    }
  };

  const handleDeleteInstalled = async (game) => {
    if (!window.confirm(`${t('library.deleteInstalledConfirm')}\n\n${game.title}`)) return;
    try {
      await window.fuzzDesktop.removeInstalledGame(game.id);
      setInstalledIds((ids) => new Set([...ids].filter((id) => id !== String(game.id))));
      success(t('library.deleteInstalledSuccess'));
    } catch (error) {
      toastError(error.message || t('common.error'));
    }
  };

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
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
        <h1 className="page-title">{t('library.title')}</h1>
        {activeGameId && (
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => window.fuzzDesktop.closeGameWindow().catch((closeError) => {
              setInstallStatusError(closeError.message || t('common.error'));
            })}
          >
            <i className="fa-solid fa-stop" aria-hidden="true" />
            {' '}{t('library.finish')}
          </button>
        )}
      </div>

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
                {genres.map((genre) => <option key={genre} value={genre}>{genre.toLocaleUpperCase()}</option>)}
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

          {installStatusError && <p className="form-error" role="alert">{installStatusError}</p>}
          {installError && <p className="form-error" role="alert">{installError}</p>}
          {wishlistError && <p className="form-error" role="alert">{wishlistError}</p>}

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
                const gameId = String(game.id);
                const isInstalled = installedIds.has(gameId);
                const installModes = [
                  ...(game.has_local_install ? ['local'] : []),
                  ...(game.has_web_install ? ['web'] : []),
                ];
                const menuActions = [];

                if ((isDesktopApp && isInstalled) || (!isDesktopApp && game.has_web_install)) {
                  menuActions.push({
                    key: 'play',
                    label: t('library.play'),
                    icon: 'fa-play',
                    onSelect: () => navigate(`/game/${game.id}/play`),
                  });
                }
                if (isDesktopApp && !isInstalled) {
                  installModes.forEach((mode) => {
                    menuActions.push({
                      key: `install-${mode}`,
                      label: installModes.length === 1
                        ? t('library.install')
                        : t(mode === 'local' ? 'library.installLocal' : 'library.installWeb'),
                      icon: 'fa-download',
                      disabled: installingGameId === gameId || isGameUnavailable(game),
                      onSelect: () => handleInstall(game, mode),
                    });
                  });
                }
                if (menuActions.length) menuActions.push({ key: 'separator-actions', separator: true });
                menuActions.push({
                  key: 'favorite',
                  label: t(wishlistIds.has(gameId) ? 'library.removeFavorite' : 'library.addFavorite'),
                  icon: wishlistIds.has(gameId) ? 'fa-heart-crack' : 'fa-heart',
                  onSelect: () => handleToggleFavorite(game),
                });
                menuActions.push({ key: 'separator-account', separator: true });
                menuActions.push({
                  key: 'remove-account',
                  label: t('library.removeFromAccount'),
                  icon: 'fa-user-minus',
                  danger: true,
                  onSelect: () => handleRemoveFromAccount(game),
                });
                if (isDesktopApp && isInstalled) {
                  menuActions.push({ key: 'separator-delete', separator: true });
                  menuActions.push({
                    key: 'delete-installed',
                    label: t('library.deleteInstalled'),
                    icon: 'fa-trash',
                    danger: true,
                    onSelect: () => handleDeleteInstalled(game),
                  });
                }

                return (
                  <GameActionContextMenu
                    as="article"
                    className="library-card"
                    key={game.id}
                    label={t('library.moreActions')}
                    actions={menuActions}
                  >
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
                      {isDesktopApp ? installStatusLoading ? (
                        <button className="library-card__play" type="button" disabled>
                          <i className="fa-solid fa-spinner fa-spin" aria-hidden="true" />
                          {t('common.loading')}
                        </button>
                      ) : installStatusError ? (
                        <span className="text-muted">{t('library.notInstalled')}</span>
                      ) : isInstalled ? (
                        <Link to={`/game/${game.id}/play`} className="library-card__play">
                          <i className="fa-solid fa-play" aria-hidden="true" />
                          {t('library.play')}
                        </Link>
                      ) : (
                        <div style={{ display: 'grid', gap: '0.5rem' }}>
                          {installModes.map((mode) => (
                            <button
                              className="library-card__play"
                              type="button"
                              key={mode}
                              onClick={() => handleInstall(game, mode)}
                              disabled={installingGameId === String(game.id) || isGameUnavailable(game)}
                            >
                              <i className={`fa-solid ${installingGameId === String(game.id) ? 'fa-spinner fa-spin' : 'fa-download'}`} aria-hidden="true" />
                              {installingGameId === String(game.id)
                                ? t('library.installing')
                                : t(mode === 'local' ? 'library.installLocal' : 'library.installWeb')}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span className="library-card__play" aria-label={t('library.inLibrary')}>
                          <i className="fa-solid fa-check" aria-hidden="true" />
                          {t('library.inLibrary')}
                        </span>
                      )}
                    </div>
                  </GameActionContextMenu>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
