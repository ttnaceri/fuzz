// src/components/layouts/MainLayout.jsx
import { useState, useEffect } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import Header from '../common/Header.jsx';
import Footer from '../common/Footer.jsx';
import BottomNav from '../common/BottomNav.jsx';
import UserConsole from '../common/UserConsole.jsx';
import Loading from '../common/Loading.jsx';
import { useLanguage } from '../context/useLanguage.js';

export default function MainLayout() {
  const { user, loading } = useAuth();
  const { t } = useLanguage();
  const location = useLocation();
  useEffect(() => {
    if (!window.fuzzDesktop) return;
    window.fuzzDesktop.setWindowMode('main').catch((error) => {
      console.error('[desktop] Could not change window mode:', error);
    });
  }, []);

  if (loading) return <Loading />;
  if (user && !user.fuzz_login && !user.recovery_restricted) {
    return <Navigate to="/choose-fuzz-login" replace state={{ from: location.pathname + location.search }} />;
  }

  return (
    <div className="layout">
      <Header />
      {/* Ortiqcha paddinglar olib tashlandi */}
      <main className="layout__main">
        <div className="container">
          {user?.recovery_restricted && (
            <div role="status" style={{ margin: '1rem 0', padding: '1rem', border: '1px solid #a56a18', borderRadius: 8, background: '#241a0e', color: '#f0b44d' }}>
              <p style={{ margin: '0 0 0.75rem' }}>{t('auth.secureRecoveryLimited')}</p>
              <Link to="/login" style={{ color: '#fff', textDecoration: 'underline' }}>{t('auth.secureRecoveryContinue')}</Link>
            </div>
          )}
          <Outlet />
        </div>
      </main>
      <Footer />
      
      {/* BottomNav o'zi App bo'lmasa ko'rinmaydi */}
      <BottomNav />

      {!user?.recovery_restricted && <UserConsole />}
    </div>
  );
}