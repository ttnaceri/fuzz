import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import MobileApprovalNotice from '../common/MobileApprovalNotice.jsx';

export default function AuthLayout() {
  const location = useLocation();
  const { user, loading } = useAuth();
  const isDesktopLogin = Boolean(window.fuzzDesktop) && location.pathname === '/login';
  const isChoosingFuzzLogin = location.pathname === '/choose-fuzz-login';

  useEffect(() => {
    if (!window.fuzzDesktop) return;
    window.fuzzDesktop.setWindowMode('login').catch((error) => {
      console.error('[desktop] Could not change window mode:', error);
    });
  }, []);

  if (!loading && user && !user.fuzz_login && !isChoosingFuzzLogin) {
    return <Navigate to="/choose-fuzz-login" replace state={{ from: location.pathname + location.search }} />;
  }

  return (
    <div
      className={`layout auth-layout${isDesktopLogin ? ' auth-layout--desktop-login' : ''}`}
      style={{ minHeight: '100vh', paddingBottom: 0 }}
    >
      <MobileApprovalNotice />
      <main
        className="auth-page"
        style={{ minHeight: '100vh', padding: 0 }}
      >
        <Outlet />
      </main>
    </div>
  );
}