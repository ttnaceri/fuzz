import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import GameCard from './GameCard.jsx';
import EmptyState from './EmptyState.jsx';

export default function GameGrid({ games, onAddToCart, emptyMessage = 'No games found.' }) {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [ownedIds, setOwnedIds] = useState(null);
  const [ownershipError, setOwnershipError] = useState(false);

  useEffect(() => {
    let active = true;
    setOwnershipError(false);
    if (!user) {
      setOwnedIds(new Set());
      return () => { active = false; };
    }

    setOwnedIds(null);
    api.get(`/api/users/${user.id}/library`)
      .then((data) => {
        if (active) {
          setOwnedIds(new Set((data?.games || []).map((game) => String(game.id))));
        }
      })
      .catch(() => {
        if (active) setOwnershipError(true);
      });

    return () => { active = false; };
  }, [user]);

  if (!games || games.length === 0) {
    return <EmptyState icon="fa-gamepad" title="No games" message={emptyMessage} />;
  }
  return (
    <>
      {ownershipError && <p className="form-error" role="alert">{t('library.loadError')}</p>}
      <div className="game-grid">
        {games.map((g) => (
          <GameCard
            key={g.id}
            game={g}
            onAddToCart={onAddToCart}
            isOwned={ownedIds?.has(String(g.id)) ?? null}
          />
        ))}
      </div>
    </>
  );
}