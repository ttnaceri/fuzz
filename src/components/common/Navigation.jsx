import { useState, useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useLanguage } from '../context/useLanguage.js';
import useAuth from '../hooks/useAuth.js';

export default function Navigation() {
  const { t } = useLanguage();
  const { user, isAuthenticated, refreshUser } = useAuth();
  const { pathname } = useLocation();
  const [openDropdown, setOpenDropdown] = useState(null);
  const walletRef = useRef(null);

  const balanceNum = user?.balance != null ? Number(user.balance) : null;
  const balance = (balanceNum != null && !isNaN(balanceNum)) ? `$${balanceNum.toFixed(2)}` : null;

  // Tashqariga bosilganda menyuni yopish
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (walletRef.current && !walletRef.current.contains(e.target)) {
        setOpenDropdown((current) => current === 'wallet' ? null : current);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setOpenDropdown(null);
  }, [pathname]);

  return (
    <nav
      className="header__nav"
      style={{ display: 'flex', alignItems: 'center', whiteSpace: 'nowrap', gap: '0.5rem' }}
      onMouseLeave={() => setOpenDropdown(null)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpenDropdown(null);
      }}
    >
      
      {/* HOME + DROPDOWN MENU */}
      <div className={`nav-dropdown${openDropdown === 'home' ? ' is-open' : ''}`} onMouseEnter={() => setOpenDropdown('home')} onFocus={() => setOpenDropdown('home')}>
        <NavLink to="/" end className="nav-dropdown-btn" style={{ whiteSpace: 'nowrap' }} onClick={() => setOpenDropdown(null)}>
          {t('nav.home')}
        </NavLink>

        {isAuthenticated && (
          <div className="nav-dropdown-content">
            <NavLink to="/profile">{t('nav.profile')}</NavLink>
            <NavLink to="/settings">{t('nav.editProfile')}</NavLink>
            <NavLink to="/security">{t('nav.security')}</NavLink>
            <NavLink to="/notifications">{t('discover.notifications')}</NavLink>
          </div>
        )}
      </div>

      {user?.role === 'super_admin' && (
        <NavLink
          to="/ai"
          className="nav-dropdown-btn"
          style={{ whiteSpace: 'nowrap' }}
          onClick={() => setOpenDropdown(null)}
        >
          {t('header.aiTitle')}
        </NavLink>
      )}

      <div className={`nav-dropdown${openDropdown === 'store' ? ' is-open' : ''}`} onMouseEnter={() => setOpenDropdown('store')} onFocus={() => setOpenDropdown('store')}>
        <NavLink to="/store" className="nav-dropdown-btn" style={{ whiteSpace: 'nowrap' }} onClick={() => setOpenDropdown(null)}>
          {t('nav.store')}
        </NavLink>
        <div className="nav-dropdown-content">
          <NavLink to="/store">{t('store.title')}</NavLink>
          <NavLink to="/new-releases">{t('home.newReleases')}</NavLink>
          <NavLink to="/top-sellers">{t('home.topSellers')}</NavLink>
          {isAuthenticated && <NavLink to="/recommendations">{t('recommendations.title')}</NavLink>}
          <NavLink to="/promocodes">{t('nav.promocodes')}</NavLink>
        </div>
      </div>

      <div className={`nav-dropdown${openDropdown === 'library' ? ' is-open' : ''}`} onMouseEnter={() => setOpenDropdown('library')} onFocus={() => setOpenDropdown('library')}>
        <NavLink to="/library" className="nav-dropdown-btn" style={{ whiteSpace: 'nowrap' }} onClick={() => setOpenDropdown(null)}>
          {t('nav.library')}
        </NavLink>
        <div className="nav-dropdown-content">
          <NavLink to="/library">{t('nav.library')}</NavLink>
          <NavLink to="/gifts">{t('gifts.title')}</NavLink>
          <NavLink to="/downloads">{t('common.downloads')}</NavLink>
        </div>
      </div>

      <div className={`nav-dropdown nav-dropdown--discover${openDropdown === 'discover' ? ' is-open' : ''}`} onMouseEnter={() => setOpenDropdown('discover')} onFocus={() => setOpenDropdown('discover')}>
        <NavLink to="/marketplace" className="nav-dropdown-btn" style={{ whiteSpace: 'nowrap' }} onClick={() => setOpenDropdown(null)}>
          {t('nav.discover')}
        </NavLink>
        <div className="nav-dropdown-content">
          <NavLink to="/marketplace">{t('discover.marketplace')}</NavLink>
          <NavLink to="/merchants">{t('discover.merchants')}</NavLink>
          <NavLink to="/addons">{t('discover.addons')}</NavLink>
          <NavLink to="/developer">{t('discover.developer')}</NavLink>
          <NavLink to="/creator/analytics">{t('discover.creatorAnalytics')}</NavLink>
        </div>
      </div>

      {/* WALLET + BALANCE */}
      <div className={`nav-dropdown${openDropdown === 'wallet' ? ' is-open' : ''}`} ref={walletRef} style={{ position: 'relative' }} onMouseEnter={() => setOpenDropdown((current) => current === 'wallet' ? current : null)}>
        <div
          className="nav-dropdown-btn"
          style={{ cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
          onClick={() => {
            if (isAuthenticated) refreshUser();
            setOpenDropdown((current) => current === 'wallet' ? null : 'wallet');
          }}
        >
          <i className="fa-solid fa-wallet" style={{ fontSize: '0.9rem' }}></i>
          <span>
            {t('nav.wallet')}
            {isAuthenticated && balance && ` (${balance})`}
          </span>
        </div>

        {/* Menyu ochilganda ko'rinadigan qism */}
        {openDropdown === 'wallet' && (
          <div className="nav-dropdown-content" style={{ display: 'flex', flexDirection: 'column' }}>
            <NavLink to="/wallet/topup" onClick={() => setOpenDropdown(null)}>{t('wallet.topUp')}</NavLink>
            <NavLink to="/purchases" onClick={() => setOpenDropdown(null)}>{t('common.purchases')}</NavLink>
            <NavLink to="/wallet/refund" onClick={() => setOpenDropdown(null)}>{t('wallet.refund')}</NavLink>
          </div>
        )}
      </div>
    </nav>
  );
}