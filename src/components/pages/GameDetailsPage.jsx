import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import { gameService } from '../services/gameService.js';
import Loading from '../common/Loading.jsx';
import ErrorState from '../common/ErrorState.jsx';
import { formatPrice, formatDate } from '../utils/formatters.js';
import { useCart } from '../context/useCart.js';
import { useLanguage } from '../context/useLanguage.js';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { installOwnedGame } from '../services/desktopGameService.js';

export default function GameDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t } = useLanguage();
  const isDesktopApp = Boolean(window.fuzzDesktop);

  const [game, setGame] = useState(null);
  const [bundles, setBundles] = useState([]);
  const [inWishlist, setInWishlist] = useState(false);
  const [inLibrary, setInLibrary] = useState(false); // Sotib olinganmi?
  const [isInstalled, setIsInstalled] = useState(false);
  const [installing, setInstalling] = useState('');
  const [ownershipLoading, setOwnershipLoading] = useState(Boolean(user));
  const [ownershipError, setOwnershipError] = useState('');
  const [installStatusError, setInstallStatusError] = useState('');
  const [installError, setInstallError] = useState('');
  const [wishlistLoading, setWishlistLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const { addItem } = useCart();
  const { success, error: toastError } = useToast();

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);
    setInLibrary(false);
    setOwnershipLoading(Boolean(user));
    setOwnershipError('');
    setInstallStatusError('');
    setInstallError('');
    setIsInstalled(false);

    gameService
      .getGameById(id, { signal: controller.signal })
      .then((g) => {
        setGame(g);
        if (g) {
          // Bundle larni yuklash
          api.get('/api/bundles')
            .then(async (res) => {
              const allBundles = res.bundles || [];
              const relatedBundles = [];
              for (const b of allBundles) {
                try {
                  const bGames = await api.get(`/api/bundles/${b.id}/games`);
                  if (bGames.games?.some(bg => bg.id === g.id)) {
                    relatedBundles.push(b);
                  }
                } catch (requestError) {
                  if (active) toastError(requestError.message || t('common.error'));
                }
              }
              setBundles(relatedBundles);
            })
            .catch((requestError) => {
              if (active) toastError(requestError.message || t('common.error'));
            });

          if (user) {
            api.get(`/api/users/${user.id}/owns/${g.id}`)
              .then(async (res) => {
                if (!active) return;
                const owned = Boolean(res.owned);
                setInLibrary(owned);
                if (owned && isDesktopApp) {
                  try {
                    setIsInstalled(await window.fuzzDesktop.isGameInstalled(g.id, g.title));
                  } catch (statusError) {
                    setInstallStatusError(statusError.message || t('common.error'));
                  }
                }
              })
              .catch((ownershipRequestError) => {
                if (active) setOwnershipError(ownershipRequestError.message || t('common.error'));
              })
              .finally(() => {
                if (active) setOwnershipLoading(false);
              });
          } else {
            setInLibrary(false);
            setOwnershipLoading(false);
          }
        } else {
          setInLibrary(false);
          setOwnershipLoading(false);
        }
      })
      .catch((err) => {
        if (err.name !== 'AbortError' && active) setError(err);
      })
      .finally(() => setLoading(false));

    return () => {
      active = false;
      controller.abort();
    };
  }, [id, user, isDesktopApp, t, toastError]);

  useEffect(() => {
    if (user && game) {
      api.get(`/api/users/${user.id}/wishlist`)
        .then(res => {
          const found = res.games?.some(g => g.id === game.id);
          setInWishlist(found);
        })
        .catch((requestError) => toastError(requestError.message || t('common.error')));
    }
  }, [user, game, t, toastError]);

  if (loading) return <Loading />;
  if (error) return <ErrorState message={error.message} />;
  if (!game) return <ErrorState title={t('game.notFound')} message={t('game.notFoundSub')} />;

  const cover = game.cover || game.image;
  const unavailable = game.available === false || game.availability === 'unavailable';

  const discount = Number(game.discount) || 0;
  const originalPrice = Number(game.price) || 0;
  const finalPrice = discount > 0 ? originalPrice - (originalPrice * discount / 100) : originalPrice;
  const hasDiscount = discount > 0;
  const installOptions = [
    ...(game.has_local_install ? ['local'] : []),
    ...(game.has_web_install ? ['web'] : []),
  ];

  const handleAdd = () => {
    if (inLibrary) return; // Sotib olingan bo'lsa savatga qo'shmaymiz
    addItem({ ...game, finalPrice }); // finalPrice ni saqlaymiz (savatda to'g'ri ko'rsatish uchun)
    success(`"${game.title}" ${t('game.addedToCart')}`);
  };

  const handleInstall = async (mode) => {
    setInstalling(mode);
    setInstallError('');
    try {
      await installOwnedGame(game, mode);
      setIsInstalled(true);
      success(`${game.title}: ${t('library.installed')}`);
    } catch (installError) {
      setInstallError(installError.message || t('common.error'));
      toastError(installError.message || t('common.error'));
    } finally {
      setInstalling(false);
    }
  };

  const toggleWishlist = async () => {
    if (!user) {
      toastError(t('wishlist.loginRequired'));
      navigate('/login');
      return;
    }
    setWishlistLoading(true);
    try {
      if (inWishlist) {
        await api.delete(`/api/wishlist/${user.id}/${game.id}`);
        setInWishlist(false);
        success(t('wishlist.removed'));
      } else {
        await api.post('/api/wishlist', { gameId: game.id });
        setInWishlist(true);
        success(t('wishlist.added'));
      }
    } catch (err) {
      toastError(err.message || t('common.error'));
    } finally {
      setWishlistLoading(false);
    }
  };

  return (
    <div className="page">
      <Link to="/store" className="text-muted">← {t('game.backToStore')}</Link>

      <div className="game-details">
        <div>
          <div className="game-details__hero">
            <img src={cover} alt={game.title} />
          </div>
          <h1 style={{ marginTop: '1rem' }}>{game.title}</h1>
          <p className="text-muted">{game.description}</p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '1rem' }}>
            {(game.genres || [game.genre]).filter(Boolean).map((g) => (
              <span
                key={g}
                className="badge badge-warning"
                style={{
                  backgroundColor: 'rgba(240, 180, 77, 0.15)',
                  color: '#f0b44d',
                  padding: '0.2rem 0.6rem',
                  borderRadius: '12px',
                  border: '1px solid rgba(240, 180, 77, 0.3)',
                }}
              >
                {g}
              </span>
            ))}
          </div>
        </div>

        <aside className="game-details__side">
          {/* Narx qismi */}
          {inLibrary ? (
            <div style={{ backgroundColor: '#19100e', padding: '1rem', borderRadius: '8px', marginBottom: '1rem', border: '1px solid #43b581', textAlign: 'center' }}>
              <p style={{ color: '#43b581', margin: 0, fontWeight: 'bold' }}>
                <i className="fa-solid fa-check-circle"></i> {t('game.alreadyOwned')}
              </p>
            </div>
          ) : hasDiscount ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
              <div className="game-details__price" style={{ color: '#43b581', margin: 0 }}>
                {formatPrice(finalPrice, game.currency)}
              </div>
              <div style={{ textDecoration: 'line-through', color: '#b9a6a2', fontSize: '1rem' }}>
                {formatPrice(originalPrice, game.currency)}
              </div>
              <div
                style={{
                  backgroundColor: '#f0b44d',
                  color: '#000',
                  padding: '0.2rem 0.5rem',
                  borderRadius: '4px',
                  fontSize: '0.85rem',
                  fontWeight: 'bold',
                }}
              >
                -{discount}%
              </div>
            </div>
          ) : (
            <div className="game-details__price" style={{ marginBottom: '1rem' }}>
              {originalPrice === 0 ? t('game.free') : formatPrice(originalPrice, game.currency)}
            </div>
          )}

          {unavailable && (
            <div className="unavailable-notice">
              <i className="fa-solid fa-triangle-exclamation" /> {t('game.unavailable')}
            </div>
          )}

          <div className="game-details__actions" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {inLibrary ? (
              isDesktopApp ? (
                installStatusError ? (
                  <p className="form-error" role="alert">{installStatusError}</p>
                ) : isInstalled ? (
                  <Link to={`/game/${game.id}/play`} className="btn btn-primary btn-block">
                    <i className="fa-solid fa-play" /> {t('library.play')}
                  </Link>
                ) : (
                  <>
                    {installOptions.map((mode) => (
                      <button
                        key={mode}
                        className="btn btn-primary btn-block"
                        type="button"
                        onClick={() => handleInstall(mode)}
                        disabled={Boolean(installing) || unavailable || Boolean(installStatusError)}
                      >
                        <i className={`fa-solid ${installing === mode ? 'fa-spinner fa-spin' : 'fa-download'}`} />
                        {installing === mode
                          ? t('library.installing')
                          : t(mode === 'local' ? 'library.installLocal' : 'library.installWeb')}
                      </button>
                    ))}
                    {installError && <p className="form-error" role="alert">{installError}</p>}
                  </>
                )
              ) : (
                <span className="btn btn-secondary btn-block" aria-label={t('library.inLibrary')}>
                  <i className="fa-solid fa-check" /> {t('library.inLibrary')}
                </span>
              )
            ) : ownershipLoading ? (
              <button className="btn btn-secondary btn-block" type="button" disabled>
                <i className="fa-solid fa-spinner fa-spin" /> {t('common.loading')}
              </button>
            ) : ownershipError ? (
              <p className="form-error" role="alert">{ownershipError}</p>
            ) : (
              <button
                className="btn btn-primary btn-block"
                onClick={handleAdd}
                disabled={unavailable}
                style={{ opacity: unavailable ? 0.5 : 1 }}
              >
                <i className="fa-solid fa-cart-plus" /> {t('game.addToCart')}
              </button>
            )}

            <button
              className="btn btn-secondary btn-block"
              onClick={toggleWishlist}
              disabled={wishlistLoading}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
            >
              <i
                className={`fa-${inWishlist ? 'solid' : 'regular'} fa-heart`}
                style={{ color: inWishlist ? '#ed5555' : 'inherit' }}
              />
              {wishlistLoading
                ? t('common.loading')
                : inWishlist
                  ? t('wishlist.remove')
                  : t('wishlist.add')}
            </button>

            {game.officialStore && (
              <a
                className="btn btn-secondary btn-block"
                href={game.officialStore}
                target="_blank"
                rel="noreferrer noopener"
              >
                <i className="fa-solid fa-arrow-up-right-from-square" /> {t('game.officialStore')}
              </a>
            )}
          </div>

          <div className="game-details__meta">
            <div><span>{t('game.gameId')}</span><strong>{game.id}</strong></div>
            {game.developer && <div><span>{t('game.developer')}</span><strong>{game.developer}</strong></div>}
            {game.publisher && <div><span>{t('game.publisher')}</span><strong>{game.publisher}</strong></div>}
            <div><span>{t('game.company')}</span><strong>{game.company_name || '—'}</strong></div>
            <div><span>{t('game.releaseDate')}</span><strong>{formatDate(game.release_date || game.releaseDate)}</strong></div>
            <div><span>{t('game.genre')}</span><strong>{game.genre || '—'}</strong></div>
          </div>
        </aside>
      </div>

      {bundles.length > 0 && (
        <section className="section" style={{ marginTop: '3rem' }}>
          <div className="section__header">
            <h2 className="section__title">{t('game.inBundles')}</h2>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '1rem' }}>
            {bundles.map(b => (
              <Link key={b.id} to={`/bundle/${b.id}`} style={{ textDecoration: 'none' }}>
                <div className="card" style={{ padding: '1rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                  <div
                    style={{
                      width: '50px',
                      height: '50px',
                      backgroundColor: '#100b0a',
                      borderRadius: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <i className="fa-solid fa-box-open" style={{ color: '#8a1200', fontSize: '1.5rem' }}></i>
                  </div>
                  <div>
                    <h3 style={{ margin: 0, color: '#f5eeee' }}>{b.name}</h3>
                    <p style={{ margin: 0, color: '#b9a6a2', fontSize: '0.85rem' }}>{formatPrice(b.price)}</p>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}