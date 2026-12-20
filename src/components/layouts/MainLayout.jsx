// src/components/layouts/MainLayout.jsx
import { useState, useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import Header from '../common/Header.jsx';
import GameFilterBar from '../common/GameFilterBar.jsx';
import Footer from '../common/Footer.jsx';
import BottomNav from '../common/BottomNav.jsx';
import UserConsole from '../common/UserConsole.jsx';
import MobileApprovalNotice from '../common/MobileApprovalNotice.jsx';
import Loading from '../common/Loading.jsx';

export default function MainLayout() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const currentPath = location.pathname.replace(/\/+$/, '') || '/';
  const showGameFilterBar = currentPath === '/store' || currentPath === '/marketplace';
  useEffect(() => {
    if (!window.fuzzDesktop) return;
    window.fuzzDesktop.setWindowMode('main').catch((error) => {
      console.error('[desktop] Could not change window mode:', error);
    });
  }, []);

  if (loading) return <Loading />;
  if (user && !user.fuzz_login) {
    return <Navigate to="/choose-fuzz-login" replace state={{ from: location.pathname + location.search }} />;
  }

  return (
    <div className="layout">
      <MobileApprovalNotice />
      <Header />
      {showGameFilterBar && <GameFilterBar />}
      {/* Ortiqcha paddinglar olib tashlandi */}
      <main className="layout__main">
        <div className="container">
          <Outlet />
        </div>
      </main>
      <Footer />
      
      {/* BottomNav o'zi App bo'lmasa ko'rinmaydi */}
      <BottomNav />
      <UserConsole />
    </div>
  );
}