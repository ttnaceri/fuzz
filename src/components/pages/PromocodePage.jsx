import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCart } from '../context/useCart.js';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';
import { PENDING_PROMO_CODE_KEY } from '../utils/promoCodeStorage.js';

export default function PromocodePage() {
  const { items } = useCart();
  const { refreshUser } = useAuth();
  const { success, error: toastError } = useToast();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [validatedPromo, setValidatedPromo] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const eligibleGameInCart = validatedPromo?.discountScope !== 'specific_game'
    || items.some((item) => !item.isBundle && String(item.id) === String(validatedPromo.gameId));

  const handleValidate = async (event) => {
    event.preventDefault();
    const normalizedCode = code.trim().toUpperCase();
    if (!normalizedCode) return;

    setLoading(true);
    setError('');
    setValidatedPromo(null);
    try {
      sessionStorage.removeItem(PENDING_PROMO_CODE_KEY);
      let result = await api.post('/api/promocodes/validate', { code: normalizedCode });
      if (Number(result.credit_amount) > 0 && !result.wallet_redeemed) {
        result = await api.post('/api/promocodes/redeem', { code: normalizedCode });
      }

      const creditGranted = Number(result.credit_granted) || 0;
      if (creditGranted > 0) await refreshUser();
      const discountAvailable = result.discount_percent != null && result.discount_available;
      if (discountAvailable) {
        sessionStorage.setItem(PENDING_PROMO_CODE_KEY, result.code);
      } else {
        sessionStorage.removeItem(PENDING_PROMO_CODE_KEY);
      }
      setCode(result.code);
      setValidatedPromo({
        code: result.code,
        discountPercent: result.discount_percent == null ? null : Number(result.discount_percent),
        discountScope: result.discount_scope,
        gameId: result.game_id,
        gameTitle: result.game_title,
        creditAmount: Number(result.credit_amount) || 0,
        creditGranted,
        walletRedeemed: result.wallet_redeemed,
        discountAvailable,
      });
      success(t('promoPage.validatedToast'));
    } catch (err) {
      setError(err.message || t('common.error'));
      toastError(err.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page" style={{ maxWidth: '760px', margin: '0 auto', padding: '2rem 1rem' }}>
      <header style={{ textAlign: 'center', marginBottom: '2rem' }}>
        <div style={{ color: '#f0b44d', fontSize: '2.5rem', marginBottom: '0.5rem' }}>
          <i className="fa-solid fa-ticket" aria-hidden="true" />
        </div>
        <h1 className="page-title" style={{ color: '#f5eeee', marginBottom: '0.75rem' }}>{t('promoPage.title')}</h1>
        <p style={{ color: '#b9a6a2', lineHeight: 1.65, maxWidth: '600px', margin: '0 auto' }}>{t('promoPage.intro')}</p>
      </header>

      <section style={{ backgroundColor: '#241411', padding: 'clamp(1rem, 4vw, 2rem)', borderRadius: '12px', border: '1px solid #48201a' }}>
        <form onSubmit={handleValidate}>
          <label htmlFor="promo-code" style={{ display: 'block', color: '#f5eeee', marginBottom: '0.5rem', fontWeight: 600 }}>
            {t('promoPage.enterCode')}
          </label>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <input
              id="promo-code"
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              maxLength={32}
              value={code}
              onChange={(event) => {
                setCode(event.target.value.toUpperCase());
                setValidatedPromo(null);
                setError('');
                sessionStorage.removeItem(PENDING_PROMO_CODE_KEY);
              }}
              placeholder={t('promoPage.placeholder')}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'promo-error' : undefined}
              style={{
                flex: '1 1 220px',
                minWidth: 0,
                padding: '0.9rem 1rem',
                border: '1px solid #613027',
                borderRadius: '7px',
                backgroundColor: '#100b0a',
                color: '#f5eeee',
                fontSize: '1rem',
                letterSpacing: '0.08em',
              }}
            />
            <button type="submit" className="btn btn-primary" disabled={loading || !code.trim()}>
              {loading ? t('promoPage.checking') : t('promoPage.checkCode')}
            </button>
          </div>
        </form>

        {error && <p id="promo-error" role="alert" style={{ color: '#ed5555', marginBottom: 0 }}>{error}</p>}

        {validatedPromo && (
          <div role="status" style={{ marginTop: '1.25rem', padding: '1rem', border: '1px solid #43b581', borderRadius: '8px', backgroundColor: 'rgba(67,181,129,0.08)' }}>
            <strong style={{ display: 'block', color: '#43b581', fontSize: '1.05rem', marginBottom: '0.35rem' }}>
              {t('promoPage.validCode')}
            </strong>
            <p style={{ color: '#f5eeee', margin: '0 0 0.5rem' }}><code>{validatedPromo.code}</code></p>
            {validatedPromo.creditGranted > 0 && (
              <p style={{ color: '#43b581', margin: '0 0 0.5rem' }}>
                {t('promoPage.balanceAdded', { amount: validatedPromo.creditGranted.toFixed(2) })}
              </p>
            )}
            {validatedPromo.creditAmount > 0 && validatedPromo.walletRedeemed && validatedPromo.creditGranted === 0 && (
              <p style={{ color: '#43b581', margin: '0 0 0.5rem' }}>
                {t('promoPage.balancePreviouslyCredited', { amount: validatedPromo.creditAmount.toFixed(2) })}
              </p>
            )}
            {validatedPromo.discountPercent != null && (
              <p style={{ color: '#f5eeee', margin: '0 0 0.5rem' }}>
                {validatedPromo.discountPercent}% {t('promoPage.discount')}
                {validatedPromo.discountScope === 'specific_game' && ` — ${validatedPromo.gameTitle || validatedPromo.gameId}`}
              </p>
            )}
            {validatedPromo.discountAvailable && (
              <p style={{ color: '#b9a6a2', margin: '0 0 1rem', lineHeight: 1.5 }}>{t('promoPage.checkoutNote')}</p>
            )}
            {validatedPromo.discountAvailable && eligibleGameInCart ? (
              <button type="button" className="btn btn-primary" onClick={() => navigate('/cart')}>
                {t('promoPage.goToCart')}
              </button>
            ) : validatedPromo.discountAvailable && validatedPromo.discountScope === 'specific_game' && validatedPromo.gameId ? (
              <Link to={`/game/${validatedPromo.gameId}`} className="btn btn-primary">
                {t('promoPage.openTargetGame', { game: validatedPromo.gameTitle || validatedPromo.gameId })}
              </Link>
            ) : validatedPromo.discountAvailable ? (
              <Link to="/store" className="btn btn-primary">{t('promoPage.browseGames')}</Link>
            ) : (
              <Link to="/account" className="btn btn-primary">{t('promoPage.viewBalance')}</Link>
            )}
          </div>
        )}
      </section>

      <aside style={{ marginTop: '1rem', padding: '1rem 1.25rem', borderRadius: '8px', backgroundColor: '#19100e', border: '1px solid #48201a', color: '#b9a6a2', lineHeight: 1.65 }}>
        <i className="fa-solid fa-circle-info" aria-hidden="true" style={{ color: '#f0b44d', marginRight: '0.5rem' }} />
        {t('promoPage.terms')}
      </aside>
      <div style={{ textAlign: 'center', marginTop: '1.25rem' }}>
        <Link to="/cart" style={{ color: '#f0b44d' }}>{t('cart.title')}</Link>
      </div>
    </div>
  );
}
