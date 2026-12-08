import { Component, useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { CartProvider } from './context/CartContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { LanguageProvider } from './context/LanguageContext.jsx';
import { router } from './router.jsx';
import { ToastHost } from './common/Toast.jsx';
import useToast from './hooks/useToast.js';
import { useSound } from './hooks/useSound.js';
import OfflineBanner from './common/OfflineBanner.jsx';
import { isMobileDevice } from './utils/device.js';
import DesktopTitleBar from './common/DesktopTitleBar.jsx';

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '2rem', color: 'red', background: '#100b0a', minHeight: '100vh' }}>
          <h2>Kechirasiz, xatolik yuz berdi!</h2>
          <pre>{this.state.error.toString()}</pre>
          <button onClick={() => window.location.reload()}>Qayta yuklash</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function GlobalToastHost() {
  const { toasts, dismiss } = useToast();
  useSound();
  return <ToastHost toasts={toasts} dismiss={dismiss} />;
}

function DisableContextMenu() {
  useEffect(() => {
    const handleContextMenu = (event) => {
      const target = event.target;
      if (
        target instanceof Element
        && (target.isContentEditable || target.closest('input, textarea, select'))
      ) {
        return;
      }
      event.preventDefault();
    };

    document.addEventListener('contextmenu', handleContextMenu);
    return () => document.removeEventListener('contextmenu', handleContextMenu);
  }, []);

  return null;
}

export default function App() {
  const deviceClass = isMobileDevice() ? 'app-shell--mobile' : 'app-shell--desktop';

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <LanguageProvider>
          <AuthProvider>
            <CartProvider>
              <div className={`app-shell ${deviceClass}`}>
                <DesktopTitleBar />
                <RouterProvider router={router} />
                <DisableContextMenu />
                <GlobalToastHost />
                <OfflineBanner />
              </div>
            </CartProvider>
          </AuthProvider>
        </LanguageProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}