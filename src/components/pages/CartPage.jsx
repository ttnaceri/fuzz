import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCart } from '../context/useCart.js';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';
import { formatPrice } from '../utils/formatters.js';
import { PENDING_PROMO_CODE_KEY } from '../utils/promoCodeStorage.js';
import GameActionContextMenu from '../common/GameActionContextMenu.jsx';

export default function CartPage() {
  const { items, removeItem, clear } = useCart();
  const { user, refreshUser } = useAuth();
  const { success, error: toastError } = useToast();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [bundleGamesMap, setBundleGamesMap] = useState({});
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [promoError, setPromoError] = useState('');
  const [promoLoading, setPromoLoading] = useState(false);
  const [wishlistIds, setWishlistIds] = useState(new Set());
  const pendingPromoProcessed = useRef(false);
  const gameItems = items.filter((item) => !item.isBundle);
  const hasBundleItems = gameItems.length !== items.length;
  const gameSubtotal = gameItems.reduce((sum, item) => sum + (Number(item.finalPrice ?? item.price) || 0), 0);
  const promoTargetGame = appliedPromo
    ? gameItems.find((item) => String(item.id) === String(appliedPromo.gameId))
    : null;
  const promoBase = appliedPromo?.discountScope === 'specific_game'
    ? Number(promoTargetGame?.finalPrice ?? promoTargetGame?.price) || 0
    : gameSubtotal;
  const promoDiscount = appliedPromo
    ? Math.round(promoBase * appliedPromo.discountPercent) / 100
    : 0;
  const checkoutTotal = Math.max(0, Math.round((gameSubtotal - promoDiscount) * 100) / 100);

  useEffect(() => {
    if (!appliedPromo) return;
    const targetGameStillEligible = appliedPromo.discountScope === 'specific_game'
      ? gameItems.some((item) => String(item.id) === String(appliedPromo.gameId))
      : gameItems.length > 0;
    if (targetGameStillEligible) return;

    setAppliedPromo(null);
    setPromoInput(appliedPromo.code);
    sessionStorage.setItem(PENDING_PROMO_CODE_KEY, appliedPromo.code);
    setPromoError(appliedPromo.discountScope === 'specific_game'
      ? t('promoPage.targetGameRequired', { game: appliedPromo.gameTitle || appliedPromo.gameId })
      : t('promoPage.addGameRequired'));
  }, [items, appliedPromo, t]);

  useEffect(() => {
    const loadBundleGames = async () => {
      const map = {};
      for (const item of items) {
        if (item.isBundle) {
          try {
            const res = await api.get(`/api/bundles/${item.id}/games`);
            map[item.id] = res.games || [];
          } catch (requestError) {
            toastError(requestError.message || t('common.error'));
          }
        }
      }
      setBundleGamesMap(map);
    };
    if (items.length > 0) loadBundleGames();
  }, [items]);

  useEffect(() => {
    if (!user) {
      setWishlistIds(new Set());
      return undefined;
    }

    let active = true;
    api.get(`/api/users/${user.id}/wishlist`)
      .then((data) => {
        if (active) setWishlistIds(new Set((data.games || []).map((game) => String(game.id))));
      })
      .catch((error) => {
        if (active) toastError(error.message || t('library.wishlistLoadError'));
      });

    return () => {
      active = false;
    };
  }, [user, t, toastError]);

  const handleToggleFavorite = async (game) => {
    if (!user) {
      toastError(t('wishlist.loginRequired'));
      navigate('/login', { state: { from: '/cart' } });
      return;
    }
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

  const handleCheckout = async () => {
    if (!user) {
      toastError(t('wallet.loginRequired'));
      navigate('/login', { state: { from: '/cart' } });
      return;
    }
    if (items.length === 0) return;
    if (hasBundleItems) {
      toastError(t('cart.bundleCheckoutUnsupported'));
      return;
    }

    setLoading(true);
    try {
      await api.post('/api/store/checkout', {
        gameIds: gameItems.map((item) => item.id),
        promoCode: appliedPromo?.code,
      });
      sessionStorage.removeItem(PENDING_PROMO_CODE_KEY);
      await refreshUser();
      success(t('cart.checkoutSuccess'));
      clear();
      navigate('/library');
    } catch (err) {
      toastError(err.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  const applyPromoCode = async (code) => {
    if (!user) {
      toastError(t('wallet.loginRequired'));
      navigate('/login', { state: { from: '/cart' } });
      return;
    }
    if (!code.trim()) return;

    setPromoLoading(true);
    setPromoError('');
    try {
      let result = await api.post('/api/promocodes/validate', { code });
      if (Number(result.credit_amount) > 0 && !result.wallet_redeemed) {
        result = await api.post('/api/promocodes/redeem', { code });
      }

      const creditGranted = Number(result.credit_granted) || 0;
      if (creditGranted > 0) await refreshUser();

      const noEligibleGame = result.discount_scope === 'specific_game'
        ? !gameItems.some((item) => !item.isBundle && String(item.id) === String(result.game_id))
        : gameItems.length === 0;
      if (result.discount_percent != null && noEligibleGame) {
        sessionStorage.setItem(PENDING_PROMO_CODE_KEY, result.code);
        setPromoInput(result.code);
        setAppliedPromo(null);
        setPromoError(
          result.discount_scope === 'specific_game'
            ? t('promoPage.targetGameRequired', { game: result.game_title || result.code })
            : t('promoPage.addGameRequired')
        );
        if (creditGranted > 0) {
          success(t('promoPage.balanceAdded', { amount: creditGranted.toFixed(2) }));
        }
        return;
      }

      if (result.discount_percent == null) {
        setAppliedPromo(null);
        setPromoInput('');
        sessionStorage.removeItem(PENDING_PROMO_CODE_KEY);
        success(creditGranted > 0
          ? t('promoPage.balanceAdded', { amount: creditGranted.toFixed(2) })
          : t('promoPage.balanceRewardUsed'));
        return;
      }

      setAppliedPromo({
        code: result.code,
        discountPercent: Number(result.discount_percent),
        discountScope: result.discount_scope,
        gameId: result.game_id,
        gameTitle: result.game_title,
      });
      setPromoInput(result.code);
      if (creditGranted > 0) {
        success(t('promoPage.balanceAdded', { amount: creditGranted.toFixed(2) }));
      }
      sessionStorage.setItem(PENDING_PROMO_CODE_KEY, result.code);
    } catch (err) {
      setAppliedPromo(null);
      setPromoError(err.message || t('common.error'));
    } finally {
      setPromoLoading(false);
    }
  };

  const handleApplyPromo = () => applyPromoCode(promoInput);

  useEffect(() => {
    if (pendingPromoProcessed.current) return;
    pendingPromoProcessed.current = true;
    const pendingCode = sessionStorage.getItem(PENDING_PROMO_CODE_KEY);
    if (pendingCode && gameItems.length > 0) {
      setPromoInput(pendingCode);
      applyPromoCode(pendingCode);
    }
  }, []);

  const handleRemovePromo = () => {
    setAppliedPromo(null);
    setPromoInput('');
    setPromoError('');
    sessionStorage.removeItem(PENDING_PROMO_CODE_KEY);
  };

  if (items.length === 0) {
    return (
      <div className="page" style={{ padding: '2rem', textAlign: 'center' }}>
        <h1 className="page-title" style={{ color: '#f5eeee' }}>{t('cart.title')}</h1>
        <p style={{ color: '#b9a6a2' }}>{t('cart.empty')}</p>
        <p style={{ color: '#b9a6a2', marginBottom: '1rem' }}>{t('cart.emptySub')}</p>
        <Link to="/store" className="btn btn-primary mt-2">{t('nav.store')}</Link>
      </div>
    );
  }

  return (
    <div className="page" style={{ padding: '2rem' }}>
      <h1 className="page-title" style={{ color: '#f5eeee' }}>{t('cart.title')}</h1>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', maxWidth: '800px', margin: '0 auto' }}>
        {items.map((item) => {
          const games = bundleGamesMap[item.id] || [];
          const menuActions = [];
          if (!item.isBundle) {
            const isFavorite = wishlistIds.has(String(item.id));
            menuActions.push({
              key: 'favorite',
              label: t(isFavorite ? 'library.removeFavorite' : 'library.addFavorite'),
              icon: isFavorite ? 'fa-heart-crack' : 'fa-heart',
              onSelect: () => handleToggleFavorite(item),
            });
            menuActions.push({ key: 'separator-cart', separator: true });
          }
          menuActions.push({
            key: 'remove-from-cart',
            label: t('cart.remove'),
            icon: 'fa-cart-arrow-down',
            danger: true,
            onSelect: () => removeItem(item.id),
          });
          
          // Narxlarni hisoblash (savatda saqlangan finalPrice va price dan foydalanamiz)
          const discount = Number(item.discount) || 0;
          const originalPrice = Number(item.price) || 0;
          const finalPrice = item.finalPrice != null ? Number(item.finalPrice) : (discount > 0 ? originalPrice - (originalPrice * discount / 100) : originalPrice);
          const hasDiscount = discount > 0;

          return (
            <GameActionContextMenu
              as="div"
              className="cart-game-card game-action-menu__host"
              key={item.id}
              label={t('library.moreActions')}
              actions={menuActions}
            >
            <div className="cart-game-card__content" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', backgroundColor: '#241411', padding: '1rem', borderRadius: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                {item.image ? (
                  <img src={item.image} alt={item.title} style={{ width: 100, height: 56, objectFit: 'cover', borderRadius: 4 }} />
                ) : (
                  <div style={{ width: 100, height: 56, backgroundColor: '#100b0a', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <i className={item.isBundle ? 'fa-solid fa-box-open' : 'fa-solid fa-gamepad'} style={{ color: '#8a1200', fontSize: '1.5rem' }}></i>
                  </div>
                )}

                <div style={{ flex: 1 }}>
                  <Link to={item.isBundle ? `/bundle/${item.id}` : `/game/${item.id}`} style={{ color: '#f5eeee', textDecoration: 'none', fontWeight: 'bold' }}>{item.title}</Link>
                  
                  {/* Narx va chegirma */}
                  {hasDiscount ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.2rem' }}>
                      <span style={{ color: '#43b581', fontWeight: 'bold', fontSize: '0.95rem' }}>
                        {formatPrice(finalPrice, item.currency)}
                      </span>
                      <span style={{ textDecoration: 'line-through', color: '#b9a6a2', fontSize: '0.8rem' }}>
                        {formatPrice(originalPrice, item.currency)}
                      </span>
                      <span style={{ backgroundColor: '#f0b44d', color: '#000', padding: '0.1rem 0.3rem', borderRadius: '4px', fontSize: '0.7rem', fontWeight: 'bold' }}>
                        -{discount}%
                      </span>
                    </div>
                  ) : (
                    <div style={{ color: '#43b581', fontWeight: 'bold', marginTop: '0.2rem' }}>
                      {finalPrice === 0 ? t('game.free') : formatPrice(finalPrice, item.currency)}
                    </div>
                  )}
                </div>

                <button onClick={() => removeItem(item.id)} style={{ background: 'none', border: 'none', color: '#ed5555', cursor: 'pointer' }} title={t('cart.remove')}>
                  <i className="fa-solid fa-trash"></i>
                </button>
              </div>

              {item.isBundle && games.length > 0 && (
                <div style={{ paddingLeft: 'calc(100px + 1rem)', borderTop: '1px solid #48201a', paddingTop: '0.5rem' }}>
                  <div style={{ color: '#b9a6a2', fontSize: '0.75rem', marginBottom: '0.5rem' }}>{t('cart.bundleGames')}</div>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {games.map(g => (
                      <Link key={g.id} to={`/game/${g.id}`} title={g.title}>
                        <div style={{ width: '40px', height: '40px', borderRadius: '4px', overflow: 'hidden', border: '1px solid #48201a' }}>
                          {g.image ? (
                            <img src={g.image} alt={g.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            <div style={{ width: '100%', height: '100%', backgroundColor: '#100b0a', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <i className="fa-solid fa-gamepad" style={{ color: '#48201a', fontSize: '0.8rem' }}></i>
                            </div>
                          )}
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
            </GameActionContextMenu>
          );
        })}

        <div style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '8px', border: '1px solid #48201a', marginTop: '1rem' }}>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '1rem' }}>
            <label style={{ flex: '1 1 220px', color: '#b9a6a2' }}>
              <span style={{ display: 'block', marginBottom: '0.4rem' }}>{t('cart.promoCode')}</span>
              <input
                type="text"
                value={promoInput}
                onChange={(event) => {
                  setPromoInput(event.target.value.toUpperCase());
                  setAppliedPromo(null);
                  setPromoError('');
                  sessionStorage.removeItem(PENDING_PROMO_CODE_KEY);
                }}
                maxLength={32}
                autoComplete="off"
                style={{ width: '100%', padding: '0.7rem', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px', boxSizing: 'border-box' }}
              />
            </label>
            {appliedPromo ? (
              <button onClick={handleRemovePromo} type="button" className="btn btn-secondary">
                {t('cart.removePromo')}
              </button>
            ) : (
              <button onClick={handleApplyPromo} type="button" className="btn btn-secondary" disabled={promoLoading || !promoInput.trim()}>
                {promoLoading ? t('common.loading') : t('cart.applyPromo')}
              </button>
            )}
          </div>
          {appliedPromo && <p style={{ color: '#43b581', margin: '0 0 0.75rem' }}>{t('cart.promoApplied')}: {appliedPromo.code} (-{appliedPromo.discountPercent}%{appliedPromo.discountScope === 'specific_game' && appliedPromo.gameTitle ? ` — ${appliedPromo.gameTitle}` : ''})</p>}
          {promoError && <p role="alert" style={{ color: '#ed5555', margin: '0 0 0.75rem' }}>{promoError}</p>}
          {hasBundleItems && <p style={{ color: '#f0b44d', margin: '0 0 0.75rem' }}>{t('cart.bundleCheckoutUnsupported')}</p>}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
            <div style={{ color: '#f5eeee', fontSize: '1rem' }}>
              <div>{t('cart.gameSubtotal')}: <span>{formatPrice(gameSubtotal)}</span></div>
              {appliedPromo && <div style={{ color: '#43b581' }}>{t('cart.promoDiscount')}: -{formatPrice(promoDiscount)}</div>}
              <strong style={{ display: 'block', marginTop: '0.25rem', fontSize: '1.2rem' }}>{t('cart.total')}: <span style={{ color: '#43b581' }}>{formatPrice(checkoutTotal)}</span></strong>
            </div>
            <button
              onClick={handleCheckout}
              disabled={loading || hasBundleItems}
              style={{ backgroundColor: '#8a1200', color: '#fff', padding: '0.8rem 2rem', border: 'none', borderRadius: '4px', cursor: loading || hasBundleItems ? 'not-allowed' : 'pointer', fontWeight: 'bold', fontSize: '1rem', opacity: hasBundleItems ? 0.6 : 1 }}
            >
              {loading ? t('common.loading') : t('cart.checkout')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}