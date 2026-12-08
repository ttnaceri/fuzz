// src/components/layouts/MainLayout.jsx
import { useState, useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import Header from '../common/Header.jsx';
import Footer from '../common/Footer.jsx';
import BottomNav from '../common/BottomNav.jsx';
import UserConsole from '../common/UserConsole.jsx';

export default function MainLayout() {
  useEffect(() => {
    if (!window.fuzzDesktop) return;
    window.fuzzDesktop.setWindowMode('main').catch((error) => {
      console.error('[desktop] Could not change window mode:', error);
    });
  }, []);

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