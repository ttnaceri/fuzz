import { useEffect, useState } from 'react';
import Sidebar from '../common/Sidebar.jsx';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';

const GIFT_CARD_AMOUNTS = [5, 10, 20, 30, 50, 70, 80, 100];

export default function GiftsPage() {
  const { user, refreshUser } = useAuth();
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [games, setGames] = useState([]);
  const [selectedGameId, setSelectedGameId] = useState('');
  const [gameRecipient, setGameRecipient] = useState('');
  const [cardRecipient, setCardRecipient] = useState('');
  const [amount, setAmount] = useState(String(GIFT_CARD_AMOUNTS[0]));
  const [loadingGames, setLoadingGames] = useState(true);
  const [loadingGameGift, setLoadingGameGift] = useState(false);
  const [loadingCardGift, setLoadingCardGift] = useState(false);
  const [gameLoadError, setGameLoadError] = useState('');

  useEffect(() => {
    if (!user?.id) {
      setLoadingGames(false);
      return undefined;
    }

    let active = true;
    setLoadingGames(true);
    setGameLoadError('');
    api.get(`/api/users/${user.id}/library`)
      .then((result) => {
        if (!active) return;
        const ownedGames = Array.isArray(result?.games) ? result.games : [];
        setGames(ownedGames);
        setSelectedGameId((current) => (
          ownedGames.some((game) => String(game.id) === current)
            ? current
            : String(ownedGames[0]?.id || '')
        ));
      })
      .catch((error) => {
        if (active) setGameLoadError(error.message || t('common.error'));
      })
      .finally(() => {
        if (active) setLoadingGames(false);
      });

    return () => { active = false; };
  }, [user?.id, t]);

  const handleGameGift = async (event) => {
    event.preventDefault();
    if (!selectedGameId || !gameRecipient.trim()) return;

    setLoadingGameGift(true);
    try {
      const result = await api.post('/api/gifts/game', {
        recipient: gameRecipient.trim(),
        gameId: selectedGameId,
      });
      const gameTitle = result.gameTitle
        || games.find((game) => String(game.id) === selectedGameId)?.title
        || '';
      success(t('gifts.gameGiftSuccess')
        .replace('{game}', gameTitle)
        .replace('{recipient}', result.recipientUsername || gameRecipient.trim()));
      setGames((current) => current.filter((game) => String(game.id) !== selectedGameId));
      setSelectedGameId('');
      setGameRecipient('');
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setLoadingGameGift(false);
    }
  };

  const handleCardGift = async (event) => {
    event.preventDefault();
    if (!cardRecipient.trim()) return;

    setLoadingCardGift(true);
    try {
      const result = await api.post('/api/gifts/card', {
        recipient: cardRecipient.trim(),
        amount: Number(amount),
      });
      success(t('gifts.cardGiftSuccess')
        .replace('{amount}', String(result.amount ?? amount))
        .replace('{recipient}', result.recipientUsername || cardRecipient.trim()));
      setCardRecipient('');
      await refreshUser();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setLoadingCardGift(false);
    }
  };

  const cardStyle = {
    backgroundColor: '#241411',
    padding: '1.5rem',
    borderRadius: '8px',
    border: '1px solid #48201a',
  };
  const inputStyle = {
    width: '100%',
    padding: '0.8rem',
    backgroundColor: '#100b0a',
    border: '1px solid #48201a',
    borderRadius: '4px',
    color: '#f5eeee',
    boxSizing: 'border-box',
  };

  return (
    <div className="with-sidebar">
      <Sidebar />
      <main style={{ flex: 1, minWidth: 0, padding: '1.5rem' }}>
        <h1 className="page-title">{t('gifts.title')}</h1>
        <p style={{ color: '#b9a6a2', marginBottom: '1.5rem' }}>{t('gifts.subtitle')}</p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: '1rem' }}>
          <section style={cardStyle}>
            <h2 style={{ color: '#f0b44d', marginTop: 0 }}>{t('gifts.gameTitle')}</h2>
            <p style={{ color: '#b9a6a2' }}>{t('gifts.gameDescription')}</p>
            {gameLoadError && <p role="alert" style={{ color: '#ed5555' }}>{gameLoadError}</p>}
            <form onSubmit={handleGameGift} style={{ display: 'grid', gap: '1rem' }}>
              <label style={{ color: '#d2c2bd' }}>
                {t('gifts.selectGame')}
                <select
                  required
                  value={selectedGameId}
                  onChange={(event) => setSelectedGameId(event.target.value)}
                  disabled={loadingGames || games.length === 0}
                  style={{ ...inputStyle, display: 'block', marginTop: '0.4rem' }}
                >
                  {games.length === 0
                    ? <option value="">{loadingGames ? t('common.loading') : t('gifts.noGames')}</option>
                    : games.map((game) => <option key={game.id} value={String(game.id)}>{game.title}</option>)}
                </select>
              </label>

              <label style={{ color: '#d2c2bd' }}>
                {t('gifts.recipient')}
                <input
                  required
                  type="text"
                  value={gameRecipient}
                  onChange={(event) => setGameRecipient(event.target.value)}
                  placeholder={t('gifts.recipientHint')}
                  style={{ ...inputStyle, display: 'block', marginTop: '0.4rem' }}
                />
              </label>

              <button className="btn btn-primary" type="submit" disabled={loadingGameGift || loadingGames || games.length === 0}>
                {loadingGameGift ? t('gifts.sending') : t('gifts.sendGame')}
              </button>
            </form>
          </section>

          <section style={cardStyle}>
            <h2 style={{ color: '#f0b44d', marginTop: 0 }}>{t('gifts.cardTitle')}</h2>
            <p style={{ color: '#b9a6a2' }}>{t('gifts.cardDescription')}</p>
            <p style={{ color: '#43b581', fontWeight: 700 }}>
              {t('gifts.currentBalance')}: ${Number(user?.balance || 0).toFixed(2)}
            </p>
            <form onSubmit={handleCardGift} style={{ display: 'grid', gap: '1rem' }}>
              <label style={{ color: '#d2c2bd' }}>
                {t('gifts.recipient')}
                <input
                  required
                  type="text"
                  value={cardRecipient}
                  onChange={(event) => setCardRecipient(event.target.value)}
                  placeholder={t('gifts.recipientHint')}
                  style={{ ...inputStyle, display: 'block', marginTop: '0.4rem' }}
                />
              </label>

              <label style={{ color: '#d2c2bd' }}>
                {t('gifts.amount')}
                <select value={amount} onChange={(event) => setAmount(event.target.value)} style={{ ...inputStyle, display: 'block', marginTop: '0.4rem' }}>
                  {GIFT_CARD_AMOUNTS.map((giftAmount) => (
                    <option key={giftAmount} value={giftAmount}>${giftAmount}</option>
                  ))}
                </select>
              </label>

              <button className="btn btn-primary" type="submit" disabled={loadingCardGift}>
                {loadingCardGift ? t('gifts.sending') : t('gifts.sendCard')}
              </button>
            </form>
          </section>
        </div>
      </main>
    </div>
  );
}
