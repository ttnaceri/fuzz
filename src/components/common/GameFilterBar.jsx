import { NavLink } from 'react-router-dom';
import { useLanguage } from '../context/useLanguage.js';
import SearchBar from './SearchBar.jsx';

export default function GameFilterBar() {
  const { t } = useLanguage();
  const filters = [
    { to: '/store', key: 'allGames', icon: 'fa-gamepad' },
    { to: '/free-games', key: 'freeGames', icon: 'fa-gift' },
    { to: '/top-sellers', key: 'popular', icon: 'fa-fire' },
    { to: '/new-releases', key: 'newReleases', icon: 'fa-star' },
    { to: '/special-offers', key: 'specialOffers', icon: 'fa-tags' },
    { to: '/categories', key: 'categories', icon: 'fa-layer-group' },
  ];

  return (
    <section className="game-filter-bar" aria-label={t('gameFilter.title')}>
      <div className="container game-filter-bar__inner">
        <SearchBar placeholder={t('gameFilter.search')} />
        <nav className="game-filter-bar__filters" aria-label={t('gameFilter.title')}>
          {filters.map((filter) => (
            <NavLink
              key={filter.to}
              to={filter.to}
              className={({ isActive }) => `game-filter-bar__link${isActive ? ' is-active' : ''}`}
              end={filter.to === '/store'}
            >
              <i className={`fa-solid ${filter.icon}`} aria-hidden="true" />
              <span>{t(`gameFilter.${filter.key}`)}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </section>
  );
}