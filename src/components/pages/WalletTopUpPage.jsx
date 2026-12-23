import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { config } from '../config/config.js';
import { useLanguage } from '../context/useLanguage.js';
import useAuth from '../hooks/useAuth.js';
import Sidebar from '../common/Sidebar.jsx';
import useToast from '../hooks/useToast.js';

export default function WalletTopUpPage() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const { info, success, error: toastError } = useToast();
  const [searchParams] = useSearchParams();

  const [paymentMethods, setPaymentMethods] = useState([]);
  const [selectedMethod, setSelectedMethod] = useState(null);
  const [rate, setRate] = useState(12500);
  const [amount, setAmount] = useState('');
  const [cardLast4, setCardLast4] = useState('');
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uzumCard, setUzumCard] = useState({ cardNumber: '', cardHolder: '', fee: 2500 });

  const [starsRates, setStarsRates] = useState([]);
  const [starsUsd, setStarsUsd] = useState('1');
  const [starsAmount, setStarsAmount] = useState(10);

  useEffect(() => {
    api.get('/api/rates/usd')
      .then(data => { if (data?.usd_uzs) setRate(Number(data.usd_uzs)); })
      .catch((requestError) => toastError(requestError.message));

    api.get('/api/payment-methods')
      .then(data => { setPaymentMethods(data.methods || []); setLoading(false); })
      .catch((requestError) => { setLoading(false); toastError(requestError.message); });

    api.get('/api/stars-rates')
      .then(data => setStarsRates(data.rates || []))
      .catch((requestError) => toastError(requestError.message));

    api.get('/api/payment/uzum-card')
      .then(data => setUzumCard(data))
      .catch((requestError) => toastError(requestError.message));
  }, [toastError]);

  useEffect(() => {
    const requestedUsd = Number(searchParams.get('usd'));
    if (!Number.isFinite(requestedUsd) || requestedUsd <= 0 || requestedUsd > 5000) return;
    const usd = Math.round(requestedUsd * 100) / 100;
    const exact = starsRates.find((item) => Number(item.amount_usd) === usd);
    setStarsUsd(String(usd));
    setStarsAmount(exact ? Number(exact.stars_amount) : Math.max(1, Math.round(usd * 10)));
  }, [searchParams, starsRates]);

  const handleUsdChange = (v) => {
    const clean = v.replace(/[^\d.]/g, '').replace(/^(\d*\.\d*)\..*/, '$1');
    setStarsUsd(clean);
    const usd = parseFloat(clean);
    if (!isNaN(usd) && usd > 0) {
      const exact = starsRates.find(r => Number(r.amount_usd) === usd);
      setStarsAmount(exact ? Number(exact.stars_amount) : Math.max(1, Math.round(usd * 10)));
    } else {
      setStarsAmount(0);
    }
  };

  const handleStarsChange = (v) => {
    const clean = v.replace(/\D/g, '');
    const stars = parseInt(clean, 10) || 0;
    setStarsAmount(stars);
    if (stars >= 1) {
      const exact = starsRates.find(r => Number(r.stars_amount) === stars);
      setStarsUsd(exact ? String(exact.amount_usd) : (stars / 10).toFixed(2).replace(/\.00$/, ''));
    } else {
      setStarsUsd('');
    }
  };

  const handleStarsPay = () => {
    const usd = parseFloat(starsUsd);
    if (!usd || usd <= 0) { info(t('wallet.amount')); return; }
    if (!starsAmount || starsAmount < 1) { info(t('wallet.amount')); return; }
    const url = `https://t.me/FuzzAppBot?start=pay_${usd}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    success(t('wallet.topUpInfo'));
  };

  const copyCardNumber = (number) => {
    const cleanNumber = number.replace(/\s/g, '');
    navigator.clipboard.writeText(cleanNumber);
    setCopied(true);
    info(t('wallet.copied') || 'Copied!');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCardPay = async (method = 'card') => {
    const cleanAmount = amount.replace(/\s/g, '');
    if (!cleanAmount || Number(cleanAmount) <= 0) {
      info(t('wallet.amount'));
      return;
    }
    if (!/^\d{4}$/.test(cardLast4)) {
      info(t('wallet.cardLast4Required'));
      return;
    }

    try {
      await api.post('/api/payment-request', {
        amount_uzs: Number(cleanAmount),
        method,
        card_last4: cardLast4,
      });
      success(t('wallet.requestSent') || 'Request sent!');
      setAmount('');
      setCardLast4('');
      setSelectedMethod(null);
    } catch (err) {
      info((t('common.error')) + ': ' + (err.message || t('common.error')));
    }
  };

  if (!user) {
    return (
      <div className="with-sidebar">
        <Sidebar />
        <div style={{ flex: 1, padding: '1.5rem' }}>
          <h1 className="page-title">{t('wallet.topUp')}</h1>
          <div className="unavailable-notice">{t('wallet.loginRequired')}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="with-sidebar">
      <Sidebar />
      <div style={{ flex: 1, padding: '1.5rem' }}>
        <h1 className="page-title">{t('wallet.topUp')}</h1>
        <p style={{ color: '#b9a6a2', marginBottom: '1.5rem' }}>{t('wallet.topUpInfo')}</p>

        {loading ? (
          <p style={{ color: '#b9a6a2' }}>{t('common.loading')}</p>
        ) : !selectedMethod ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '1rem' }}>
            {paymentMethods.map(m => (
              <div
                key={m.id}
                onClick={() => m.enabled ? setSelectedMethod(m) : null}
                style={{
                  backgroundColor: '#241411',
                  border: '1px solid #48201a',
                  borderRadius: '8px',
                  padding: '1.5rem',
                  textAlign: 'center',
                  cursor: m.enabled ? 'pointer' : 'not-allowed',
                  opacity: m.enabled ? 1 : 0.5,
                  position: 'relative',
                  transition: 'transform 0.2s',
                }}
                onMouseEnter={(e) => m.enabled && (e.currentTarget.style.transform = 'translateY(-3px)')}
                onMouseLeave={(e) => m.enabled && (e.currentTarget.style.transform = 'translateY(0)')}
              >
                {!m.enabled && (
                  <div style={{ position: 'absolute', top: 10, right: 10, backgroundColor: '#ed5555', color: '#fff', padding: '0.1rem 0.5rem', borderRadius: '4px', fontSize: '0.7rem', fontWeight: 'bold' }}>
                    {t('wallet.soon')}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '80px', marginBottom: '1rem' }}>
                  <img src={m.logo_url} alt={m.name} style={{ width: '80px', height: '80px', objectFit: 'contain', borderRadius: '8px' }} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                </div>
                <div style={{ color: '#f5eeee', fontWeight: 'bold' }}>{m.name}</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ backgroundColor: '#241411', padding: '2rem', borderRadius: '8px', border: '1px solid #48201a', maxWidth: '600px', margin: '0 auto' }}>
            <button onClick={() => { setSelectedMethod(null); setStarsUsd('1'); setStarsAmount(10); setCardLast4(''); }} style={{ background: 'none', border: 'none', color: '#b9a6a2', cursor: 'pointer', marginBottom: '1rem', padding: 0 }}>
              <i className="fa-solid fa-arrow-left"></i> {t('common.back')}
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem' }}>
              <div style={{ width: '60px', height: '60px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <img src={selectedMethod.logo_url} alt={selectedMethod.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} onError={(e) => e.currentTarget.style.display = 'none'} />
              </div>
              <h3 style={{ color: '#f5eeee', margin: 0 }}>{selectedMethod.name}</h3>
            </div>

            {/* STARS */}
            {selectedMethod.id === 'stars' && (
              <div>
                <p style={{ color: '#b9a6a2', fontSize: '0.85rem', marginBottom: '1rem' }}>{t('wallet.starsTopUp')}</p>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                  <div className="form-group">
                    <label className="form-label">{t('wallet.balance')} ($)</label>
                    <input type="text" className="form-input" value={starsUsd} onChange={(e) => handleUsdChange(e.target.value)} placeholder="1.00" />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Telegram Stars</label>
                    <input type="text" className="form-input" value={starsAmount} onChange={(e) => handleStarsChange(e.target.value)} placeholder="10" />
                  </div>
                </div>
                {starsRates.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
                    {starsRates.map(r => (
                      <button key={`${r.amount_usd}-${r.stars_amount}`} type="button" onClick={() => { setStarsUsd(String(r.amount_usd)); setStarsAmount(Number(r.stars_amount)); }}
                        style={{ background: Number(starsUsd) === Number(r.amount_usd) ? '#8a1200' : '#100b0a', border: '1px solid #48201a', color: '#f5eeee', padding: '0.4rem 0.8rem', borderRadius: '4px', cursor: 'pointer', fontSize: '0.8rem' }}>
                        ${r.amount_usd} = {r.stars_amount} ⭐
                      </button>
                    ))}
                  </div>
                )}
                <button className="btn btn-primary" onClick={handleStarsPay} style={{ width: '100%' }}>
                  <i className="fa-brands fa-telegram" style={{ marginRight: '0.5rem' }}></i> {t('wallet.submit')}
                </button>
              </div>
            )}

            {/* CARD */}
            {selectedMethod.id === 'card' && (
              <div>
                <div style={{ background: 'var(--color-bg-alt)', padding: '1rem', borderRadius: '8px', marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: '0.8rem', color: '#b9a6a2', marginBottom: '0.2rem' }}>{t('wallet.cardNumber')}:</div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 'bold', fontFamily: 'monospace', letterSpacing: '1px', color: '#f5eeee' }}>{config.payment.cardNumber}</div>
                    <div style={{ fontSize: '0.8rem', color: '#b9a6a2', marginTop: '0.2rem' }}>{config.payment.cardHolder}</div>
                  </div>
                  <button onClick={() => copyCardNumber(config.payment.cardNumber)} style={{ background: '#100b0a', border: '1px solid #48201a', color: copied ? '#43b581' : '#b9a6a2', padding: '0.5rem', borderRadius: '4px', cursor: 'pointer' }} title={t('wallet.copy') || 'Copy'}>
                    <i className={`fa-solid ${copied ? 'fa-check' : 'fa-copy'}`}></i>
                  </button>
                </div>
                <div className="form-group">
                  <label className="form-label">{t('wallet.amount')} (UZS)</label>
                  <input type="text" className="form-input" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ' '))} placeholder="50 000" />
                  <div style={{ textAlign: 'right', fontSize: '0.8rem', color: '#43b581', marginTop: '0.3rem' }}>
                    ≈ ${(Number(amount.replace(/\s/g, '')) / rate).toFixed(2)}
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="payer-card-last4">{t('wallet.payerCardLast4')}</label>
                  <input
                    id="payer-card-last4"
                    type="text"
                    className="form-input"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={4}
                    value={cardLast4}
                    onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="1234"
                    aria-required="true"
                    aria-describedby="payer-card-last4-help"
                  />
                  <small id="payer-card-last4-help" style={{ color: '#b9a6a2' }}>{t('wallet.cardLast4Hint')}</small>
                </div>
                <button className="btn btn-primary" onClick={() => handleCardPay('card')} style={{ width: '100%', marginTop: '1rem' }}>{t('wallet.submit')}</button>
              </div>
            )}

            {/* UZUM CARD */}
            {selectedMethod.id === 'uzum_card' && (
              <div>
                <div style={{ background: 'var(--color-bg-alt)', padding: '1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
                  <div style={{ fontSize: '0.8rem', color: '#b9a6a2', marginBottom: '0.2rem' }}>{t('wallet.uzumCardNumber') || 'UZUM Card number'}:</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ fontSize: '1.2rem', fontWeight: 'bold', fontFamily: 'monospace', letterSpacing: '1px', color: '#f5eeee' }}>
                      {uzumCard.cardNumber || t('common.loading')}
                    </div>
                    {uzumCard.cardNumber && (
                      <button onClick={() => copyCardNumber(uzumCard.cardNumber)} style={{ background: '#100b0a', border: '1px solid #48201a', color: copied ? '#43b581' : '#b9a6a2', padding: '0.5rem', borderRadius: '4px', cursor: 'pointer' }} title={t('wallet.copy')}>
                        <i className={`fa-solid ${copied ? 'fa-check' : 'fa-copy'}`}></i>
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: '#b9a6a2', marginTop: '0.2rem' }}>{uzumCard.cardHolder}</div>
                  <div style={{ fontSize: '0.75rem', color: '#f0b44d', marginTop: '0.5rem' }}>
                    <i className="fa-solid fa-info-circle"></i> {t('wallet.commission') || 'Commission'}: <strong>+{uzumCard.fee.toLocaleString()} UZS</strong>
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label">{t('wallet.amount')} (UZS)</label>
                  <input type="text" className="form-input" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ' '))} placeholder="50 000" />
                  <div style={{ textAlign: 'right', fontSize: '0.8rem', color: '#43b581', marginTop: '0.3rem' }}>
                    ≈ ${((Number(amount.replace(/\s/g, '')) + uzumCard.fee) / rate).toFixed(2)}
                    <span style={{ color: '#f0b44d', marginLeft: '0.5rem', fontSize: '0.7rem' }}>(+{uzumCard.fee.toLocaleString()} {t('wallet.commission')})</span>
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="payer-card-last4">{t('wallet.payerCardLast4')}</label>
                  <input
                    id="payer-card-last4"
                    type="text"
                    className="form-input"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={4}
                    value={cardLast4}
                    onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="1234"
                    aria-required="true"
                    aria-describedby="payer-card-last4-help"
                  />
                  <small id="payer-card-last4-help" style={{ color: '#b9a6a2' }}>{t('wallet.cardLast4Hint')}</small>
                </div>
                <button className="btn btn-primary" onClick={() => handleCardPay('uzum_card')} style={{ width: '100%', marginTop: '1rem' }}>{t('wallet.submit')}</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}