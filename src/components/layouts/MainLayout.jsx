// src/components/layouts/MainLayout.jsx
import { useState, useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import Header from '../common/Header.jsx';
import Footer from '../common/Footer.jsx';
import BottomNav from '../common/BottomNav.jsx';
import UserConsole from '../common/UserConsole.jsx';
import Loading from '../common/Loading.jsx';

export default function MainLayout() {
  const { user, loading } = useAuth();
  const location = useLocation();
  useEffect(() => {
    if (!window.fuzzDesktop) return;
    window.fuzzDesktop.setWindowMode('main').catch((error) => {
      console.error('[desktop] Could not change window mode:', error);
    });
  }, []);

  if (loading) return <Loading />;
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (!user.fuzz_login) {
    return <Navigate to="/choose-fuzz-login" replace state={{ from: location.pathname + location.search }} />;
  }

  return (
    <div className="layout">
      <Header />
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