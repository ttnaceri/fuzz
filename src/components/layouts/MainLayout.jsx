// src/components/layouts/MainLayout.jsx
import { useState, useEffect } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import Header from '../common/Header.jsx';
import GameFilterBar from '../common/GameFilterBar.jsx';
import Footer from '../common/Footer.jsx';
import BottomNav from '../common/BottomNav.jsx';
import UserConsole from '../common/UserConsole.jsx';
import MobileApprovalNotice from '../common/MobileApprovalNotice.jsx';
import Loading from '../common/Loading.jsx';
import { api } from '../services/api.js';
import { realtimeClient } from '../services/realtimeClient.js';
import { isNotificationSoundEnabled } from '../utils/preferences.js';
import { playNotificationSound } from '../hooks/useSound.js';

export default function MainLayout() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [chatNotification, setChatNotification] = useState(null);
  const currentPath = location.pathname.replace(/\/+$/, '') || '/';
  const showGameFilterBar = currentPath === '/store' || currentPath === '/marketplace';
  const showFooter = currentPath !== '/friends/new-chat' && !currentPath.startsWith('/friends/chat/');

  useEffect(() => {
    if (!user?.id) {
      setChatNotification(null);
      return undefined;
    }

    let notificationsEnabled = false;
    let notificationSoundEnabled = true;
    api.get('/api/friends/settings')
      .then((settings) => {
        notificationsEnabled = settings.notificationsEnabled !== false;
        notificationSoundEnabled = settings.soundEnabled !== false;
      })
      .catch((error) => console.error('[friends] Could not load notification preferences:', error?.message || error));

    const unsubscribe = realtimeClient.subscribe('chat.message', (event) => {
      const senderId = event?.data?.senderId;
      if (!senderId || !notificationsEnabled || currentPath === `/friends/chat/${encodeURIComponent(senderId)}`) return;
      const senderName = event.data.senderName || 'Fuzz';
      const message = event.data.preview || '';
      if (notificationSoundEnabled && isNotificationSoundEnabled()) playNotificationSound();

      if (document.visibilityState === 'visible' && document.hasFocus()) {
        setChatNotification({ senderId, senderName, message });
      } else if ('Notification' in window && Notification.permission === 'granted') {
        try {
          const notification = new Notification(senderName, {
            body: message,
            icon: '/image/app.png',
            tag: `fuzz-chat-${senderId}`,
            silent: !notificationSoundEnabled,
          });
          notification.onclick = () => {
            window.focus();
            navigate(`/friends/chat/${encodeURIComponent(senderId)}`);
            notification.close();
          };
        } catch (error) {
          console.warn('[friends] Could not display desktop notification:', error?.message || error);
        }
      }
    });

    return () => {
      unsubscribe();
    };
  }, [user?.id, currentPath, navigate]);

  useEffect(() => {
    if (!chatNotification) return undefined;
    const timeout = setTimeout(() => setChatNotification(null), 7_000);
    return () => clearTimeout(timeout);
  }, [chatNotification]);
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
      {chatNotification && (
        <button
          type="button"
          onClick={() => {
            navigate(`/friends/chat/${encodeURIComponent(chatNotification.senderId)}`);
            setChatNotification(null);
          }}
          style={{
            position: 'fixed',
            right: '1rem',
            bottom: '1rem',
            zIndex: 5000,
            width: 'min(360px, calc(100vw - 2rem))',
            padding: '1rem',
            border: '1px solid #8a3d2c',
            borderRadius: '10px',
            color: '#f5eeee',
            background: '#241411',
            boxShadow: '0 8px 30px #0009',
            textAlign: 'left',
            cursor: 'pointer',
          }}
        >
          <strong>{chatNotification.senderName}</strong>
          <span style={{ display: 'block', marginTop: '0.35rem', color: '#d7cecb' }}>{chatNotification.message}</span>
        </button>
      )}
      {showFooter && <Footer />}
      
      {/* BottomNav o'zi App bo'lmasa ko'rinmaydi */}
      <BottomNav />
      <UserConsole />
    </div>
  );
}