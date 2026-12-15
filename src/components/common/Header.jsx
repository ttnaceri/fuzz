import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import { useCart } from '../context/useCart.js';
import { useLanguage } from '../context/useLanguage.js';
import Navigation from './Navigation.jsx';
import SearchBar from './SearchBar.jsx';
import useToast from '../hooks/useToast.js';
import UrlBar from './UrlBar.jsx';
import { isMobileDevice, isMobileOrTabletDevice } from '../utils/device.js';

export default function Header() {
  const { user, isAuthenticated, isAdmin, switchAccount, signOut, getSavedAccounts } = useAuth();
  const { count } = useCart();
  const { t } = useLanguage();
  const { info, error } = useToast();
  const navigate = useNavigate();

  const [isMobile] = useState(isMobileDevice);
  const [isMobileOrTablet] = useState(isMobileOrTabletDevice);
  const isDesktopApp = Boolean(window.fuzzDesktop);
  const isWebAppInstalled = window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [savedAccounts, setSavedAccounts] = useState([]);
  const menuRef = useRef(null);

  useEffect(() => {
    if (isDesktopApp || !isMobileOrTablet || isWebAppInstalled) return undefined;

    const handleInstallPrompt = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    window.addEventListener('beforeinstallprompt', handleInstallPrompt);
    return () => window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
  }, [isDesktopApp, isMobileOrTablet, isWebAppInstalled]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  // Menyu ochilganda YOKI user o'zgarganda ro'yxatni yangilaymiz
  useEffect(() => {
    if (isMenuOpen || user?.id) {
      const timeout = setTimeout(() => {
        setSavedAccounts(getSavedAccounts() || []);
      }, 0);
      return () => clearTimeout(timeout);
    }
    return undefined;
  }, [isMenuOpen, user?.id, getSavedAccounts]);

  const handleSwitchAccount = (account) => {
    switchAccount(account.user, account.token);
    setIsMenuOpen(false);
    navigate(
      account.user.role === 'admin' ||
      account.user.role === 'super_admin' ||
      (Array.isArray(account.user.permissions) && account.user.permissions.length > 0)
        ? '/admin'
        : '/account'
    );
  };

  /**
   * Add Account:
   *  - Joriy akkauntni O'CHIRMAYMIZ (logout chaqirmaymiz).
   *  - LoginPage'ga previousUserId ni uzatamiz, Back bosilganda tiklash uchun.
   */
  const handleAddAccount = () => {
    setIsMenuOpen(false);
    navigate('/login', {
      state: {
        changingAccount: true,
        previousUserId: user?.id,
        from: window.location.pathname + window.location.search,
      },
    });
  };

  /**
   * Sign Out:
   *  - signOut() joriy akkauntni savedAccounts dan o'chiradi va keyingi akkauntga o'tadi.
   *  - nextUser qaytsa — navigate qilmaymiz (allaqachon user state yangilangan).
   *  - null qaytsa — /login ga o'tamiz.
   */
  const handleSignOut = async () => {
    setIsMenuOpen(false);
    const nextUser = await signOut();
    if (!nextUser) {
      navigate('/login', { replace: true });
    }
    // nextUser bo'lsa — Header avtomatik yangilanadi (user state o'zgargan)
  };

  const handleInstallWebApp = async () => {
    if (!installPrompt) {
      info(t('header.installHint'));
      return;
    }

    try {
      await installPrompt.prompt();
      setInstallPrompt(null);
    } catch (installError) {
      console.error('[pwa] Install prompt failed:', installError);
      error(t('header.installFailed'));
    }
  };

  const otherAccounts = savedAccounts.filter(a => a.user?.id !== user?.id);

  return (
    <header className="header">
      <div className="container header__inner" style={{ gap: '1rem' }}>
        
        <Link to="/" className="header__brand" style={{ flexShrink: 0 }}>
          <img src="/image/logo.png" alt="Fuzz logo" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <span>Fuzz</span>
        </Link>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexShrink: 0 }}>
          <a href="https://t.me/updateIncChat" target="_blank" rel="noopener noreferrer" style={{ color: '#f5eeee', textDecoration: 'none', fontSize: '0.85rem' }}>
            {t('header.chat')}
          </a>
          <a href="https://t.me/FuzzAppBot?text=%2Fhelp" target="_blank" rel="noopener noreferrer" style={{ color: '#f5eeee', textDecoration: 'none', fontSize: '0.85rem' }}>
            {t('header.supportBot')}
          </a>
          <div
            style={{ position: 'relative' }}
            onMouseEnter={() => setIsAboutOpen(true)}
            onMouseLeave={() => setIsAboutOpen(false)}
          >
            <button type="button" style={{ background: 'transparent', border: 0, color: '#f5eeee', cursor: 'pointer', fontSize: '0.85rem', padding: '0.25rem' }}>
              {t('header.about')}
            </button>
            {isAboutOpen && (
              <div style={{ position: 'absolute', top: '100%', left: 0, minWidth: '190px', padding: '0.5rem', background: '#241411', border: '1px solid #48201a', borderRadius: '6px', zIndex: 1001 }}>
                <a href="https://github.com/ttnaceri/" target="_blank" rel="noopener noreferrer" style={{ display: 'block', padding: '0.55rem', color: '#f5eeee', textDecoration: 'none' }}>GitHub</a>
                <a href="https://t.me/updateDevNews" target="_blank" rel="noopener noreferrer" style={{ display: 'block', padding: '0.55rem', color: '#f5eeee', textDecoration: 'none' }}>Telegram</a>
                <a href="https://www.instagram.com/update.dev26/" target="_blank" rel="noopener noreferrer" style={{ display: 'block', padding: '0.55rem', color: '#f5eeee', textDecoration: 'none' }}>Instagram</a>
              </div>
            )}
          </div>
        </div>

        {!isMobile && <Navigation />}
        <div style={{ flex: 1 }}></div>
        {!isMobile && <SearchBar />}

        <div className="header__actions" style={{ marginLeft: '1rem', flexShrink: 0 }}>
          {!isDesktopApp && !isMobileOrTablet && (
            <a
              href="https://github.com/ttnaceri/fuzz/releases/latest/download/FuzzSetup.exe"
              className="btn btn-primary btn-sm"
              download
            >
              <i className="fa-solid fa-download" style={{ marginRight: '0.4rem' }} />
              {t('header.download')}
            </a>
          )}
          {!isDesktopApp && isMobileOrTablet && !isWebAppInstalled && (
            <button
              type="button"
              onClick={handleInstallWebApp}
              className="btn btn-primary btn-sm"
              aria-label={t('header.webApp')}
              title={t('header.webApp')}
            >
              <i className="fa-solid fa-download" aria-hidden="true" />
            </button>
          )}
          <Link to="/cart" className="header__icon-btn">
            <i className="fa-solid fa-cart-shopping" />
            {count > 0 && <span className="header__badge">{count}</span>}
          </Link>

          {isAuthenticated ? (
            <div style={{ position: 'relative' }} ref={menuRef}>
              <button onClick={() => setIsMenuOpen(!isMenuOpen)} className="btn btn-ghost btn-sm" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <i className={isAdmin ? 'fa-solid fa-shield' : 'fa-solid fa-user'} />
                <span className="d-none d-md-inline">{user?.username || t('auth.account')}</span>
                <i className="fa-solid fa-caret-down" style={{ fontSize: '0.7rem' }}></i>
              </button>

              {isMenuOpen && (
                <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: '0.5rem', backgroundColor: '#241411', border: '1px solid #48201a', borderRadius: '6px', boxShadow: '0 10px 25px rgba(0,0,0,0.5)', minWidth: '240px', zIndex: 1000, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                  
                  {isAdmin && (
                    <Link to="/admin" onClick={() => setIsMenuOpen(false)} style={{ padding: '0.8rem 1rem', color: '#43b581', textDecoration: 'none', borderBottom: '1px solid #48201a', display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 'bold' }}>
                      <i className="fa-solid fa-shield-halved" style={{ width: '16px' }}></i> {t('admin.dashboard')}
                    </Link>
                  )}

                  <Link to={isAdmin ? '/admin' : '/account'} onClick={() => setIsMenuOpen(false)} style={{ padding: '0.8rem 1rem', color: '#f5eeee', textDecoration: 'none', borderBottom: '1px solid #48201a', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <i className="fa-solid fa-id-card" style={{ width: '16px' }}></i> {t('profile.title')}
                  </Link>

                  {otherAccounts.length > 0 && (
                    <div style={{ borderBottom: '1px solid #48201a', padding: '0.5rem 0' }}>
                      <div style={{ padding: '0 1rem 0.5rem', fontSize: '0.75rem', color: '#6b524e' }}>{t('header.otherAccounts')}</div>
                      {otherAccounts.map(acc => (
                        <button key={acc.user.id} onClick={() => handleSwitchAccount(acc)} style={{ padding: '0.6rem 1rem', background: 'transparent', border: 'none', color: '#b9a6a2', textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', width: '100%' }}>
                          <i className="fa-solid fa-user-circle" style={{ width: '16px' }}></i>
                          {acc.user.username}
                        </button>
                      ))}
                    </div>
                  )}

                  <button onClick={handleAddAccount} style={{ padding: '0.8rem 1rem', background: 'transparent', border: 'none', borderBottom: '1px solid #48201a', color: '#43b581', textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <i className="fa-solid fa-plus" style={{ width: '16px' }}></i> {otherAccounts.length > 0 ? t('header.addAccount') : t('header.changeAccount')}
                  </button>

                  <button onClick={handleSignOut} style={{ padding: '0.8rem 1rem', background: 'transparent', border: 'none', color: '#ed5555', textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <i className="fa-solid fa-right-from-bracket" style={{ width: '16px' }}></i> {t('auth.logout')}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <Link to="/login" className="btn btn-ghost btn-sm">{t('auth.login')}</Link>
          )}
        </div>
      </div>
      {window.fuzzDesktop && <UrlBar />}
    </header>
  );
}