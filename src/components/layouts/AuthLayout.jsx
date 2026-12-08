import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Header from '../common/Header.jsx';
import UserConsole from '../common/UserConsole.jsx';
import { isMobileDevice } from '../utils/device.js';

export default function AuthLayout() {
  const location = useLocation();
  const hideMobileScannerHeader = location.pathname === '/qr-scanner' && isMobileDevice();
  const isDesktopLogin = Boolean(window.fuzzDesktop) && location.pathname === '/login';

  useEffect(() => {
    if (!window.fuzzDesktop) return;
    const mode = location.pathname === '/login' ? 'login' : 'main';
    window.fuzzDesktop.setWindowMode(mode).catch((error) => {
      console.error('[desktop] Could not change window mode:', error);
    });
  }, [location.pathname]);

  return (
    <div
      className="layout"
      style={isDesktopLogin ? { minHeight: 'calc(100vh - 36px)' } : undefined}
    >
      {!hideMobileScannerHeader && !isDesktopLogin && <Header />}
      
      <main
        className="auth-page"
        style={isDesktopLogin ? { minHeight: 'calc(100vh - 36px)', padding: '0.5rem' } : undefined}
      >
        <Outlet />
      </main>
      {!isDesktopLogin && <UserConsole />}
    </div>
  );
}