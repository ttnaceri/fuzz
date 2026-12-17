import { Component, useCallback, useEffect, useRef, useState } from 'react';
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
import CalculatorModal from './common/CalculatorModal.jsx';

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

function DisablePageSelectAll() {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'a') return;
      const target = event.target;
      if (
        target instanceof HTMLElement
        && target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
      ) {
        return;
      }
      event.preventDefault();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  return null;
}

export default function App() {
  const deviceClass = isMobileDevice() ? 'app-shell--mobile' : 'app-shell--desktop';
  const [isFuzzVisionMode, setIsFuzzVisionMode] = useState(false);
  const [isVisionIntroVisible, setIsVisionIntroVisible] = useState(false);
  const [visionPlaybackError, setVisionPlaybackError] = useState('');
  const [visionVideoReady, setVisionVideoReady] = useState(false);
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
  const visionVideoRef = useRef(null);
  const visionVideoStartTimeoutRef = useRef(null);
  const visionModeRef = useRef(false);
  const visionModeChangedRef = useRef(false);
  const visionIntroRef = useRef(false);
  const visionVideoPositionRef = useRef(0);

  useEffect(() => {
    const handleCalculatorShortcut = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setIsCalculatorOpen((open) => !open);
    };
    window.addEventListener('keydown', handleCalculatorShortcut, true);
    return () => window.removeEventListener('keydown', handleCalculatorShortcut, true);
  }, []);

  const stopVisionIntro = useCallback(() => {
    visionIntroRef.current = false;
    clearTimeout(visionVideoStartTimeoutRef.current);
    visionVideoStartTimeoutRef.current = null;
    setIsVisionIntroVisible(false);
    setVisionPlaybackError('');
    setVisionVideoReady(false);
    if (visionVideoRef.current) {
      visionVideoRef.current.pause();
      visionVideoRef.current.currentTime = 0;
    }
  }, []);

  const requestFuzzVisionMode = useCallback(async (enabled) => {
    if (!window.fuzzDesktop) {
      return { success: false, error: 'Fuzz Vision is available in the desktop app only.' };
    }

    if (enabled && visionModeRef.current) return { success: true, enabled: true };
    if (!enabled && !visionModeRef.current) return { success: true, enabled: false };

    if (enabled) {
      visionModeChangedRef.current = true;
      visionModeRef.current = true;
      visionIntroRef.current = true;
      visionVideoPositionRef.current = 0;
      setIsFuzzVisionMode(true);
      setIsVisionIntroVisible(true);
      setVisionPlaybackError('');
      setVisionVideoReady(false);
    }

    try {
      if (enabled) {
        const video = visionVideoRef.current;
        if (!video) {
          setVisionPlaybackError('Fuzz Vision video could not be loaded.');
        } else {
          video.currentTime = 0;
          video.muted = false;
          video.volume = 1;
          clearTimeout(visionVideoStartTimeoutRef.current);
          visionVideoStartTimeoutRef.current = setTimeout(() => {
            if (visionIntroRef.current && video.readyState < 2) {
              setVisionPlaybackError('Fuzz Vision intro is taking too long to load.');
            }
          }, 5000);
          video.play().catch((error) => {
            if (visionIntroRef.current) {
              setVisionPlaybackError(error.message || 'Fuzz Vision video could not be played.');
            }
          });
        }
      }
      const result = await window.fuzzDesktop.setFuzzVisionMode(enabled);
      if (Boolean(result?.enabled) !== enabled) {
        throw new Error('Fuzz Vision mode could not be changed.');
      }
      visionModeRef.current = Boolean(result?.enabled);
      setIsFuzzVisionMode(visionModeRef.current);
      if (!enabled) stopVisionIntro();
      return { success: true, enabled: visionModeRef.current };
    } catch (error) {
      if (
        enabled
        && error?.name === 'AbortError'
        && (!visionIntroRef.current || !visionModeRef.current)
      ) {
        return { success: true, enabled: false };
      }
      if (enabled) {
        visionModeRef.current = false;
        stopVisionIntro();
        setIsFuzzVisionMode(false);
      }
      return { success: false, error: error.message || 'Could not change Fuzz Vision mode.' };
    }
  }, [stopVisionIntro]);

  useEffect(() => {
    if (!window.fuzzDesktop) return undefined;
    let active = true;
    window.fuzzDesktop.getFuzzVisionMode()
      .then((state) => {
        if (!active || visionModeChangedRef.current) return;
        visionModeRef.current = Boolean(state?.enabled);
        setIsFuzzVisionMode(visionModeRef.current);
      })
      .catch((error) => console.error('[desktop] Could not read Fuzz Vision mode:', error));

    const unsubscribe = window.fuzzDesktop.onFuzzVisionMode((state) => {
      visionModeChangedRef.current = true;
      visionModeRef.current = Boolean(state?.enabled);
      setIsFuzzVisionMode(visionModeRef.current);
      if (!visionModeRef.current) stopVisionIntro();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [stopVisionIntro]);

  useEffect(() => {
    const handleVisionRequest = (event) => {
      const { enabled, resolve } = event.detail || {};
      if (typeof resolve !== 'function') return;
      requestFuzzVisionMode(Boolean(enabled)).then(resolve);
    };
    window.addEventListener('fuzz:request-vision-mode', handleVisionRequest);
    return () => window.removeEventListener('fuzz:request-vision-mode', handleVisionRequest);
  }, [requestFuzzVisionMode]);

  const retryVisionVideo = () => {
    const video = visionVideoRef.current;
    if (!video) return;
    video.muted = false;
    video.volume = 1;
    setVisionPlaybackError('');
    setVisionVideoReady(false);
    video.currentTime = 0;
    video.load();
    video.play().catch((error) => {
      setVisionPlaybackError(error.message || 'Video playback failed. Retry to continue.');
    });
  };

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <LanguageProvider>
          <AuthProvider>
            <CartProvider>
              <div className={`app-shell ${deviceClass}${isFuzzVisionMode ? ' app-shell--fuzz-vision' : ''}`}>
                <DesktopTitleBar
                  isFuzzVisionMode={isFuzzVisionMode}
                  onEnterFuzzVision={() => requestFuzzVisionMode(true)}
                />
                <RouterProvider router={router} />
                <CalculatorModal open={isCalculatorOpen} onClose={() => setIsCalculatorOpen(false)} />
                <DisableContextMenu />
                <DisablePageSelectAll />
                <GlobalToastHost />
                <OfflineBanner />
                <div
                  aria-hidden={!isVisionIntroVisible}
                  onKeyDownCapture={(event) => {
                    if ([' ', 'Spacebar', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'MediaPlayPause'].includes(event.key)) {
                      event.preventDefault();
                    }
                  }}
                  onContextMenu={(event) => event.preventDefault()}
                  style={{
                    display: isVisionIntroVisible ? 'grid' : 'none',
                    position: 'fixed',
                    inset: 0,
                    zIndex: 30000,
                    placeItems: 'center',
                    overflow: 'hidden',
                    background: '#000',
                  }}
                >
                  <video
                    ref={visionVideoRef}
                    aria-label="Fuzz Vision intro"
                    autoPlay={false}
                    controls={false}
                    disablePictureInPicture
                    disableRemotePlayback
                    playsInline
                    preload="auto"
                    onContextMenu={(event) => event.preventDefault()}
                    onTimeUpdate={(event) => {
                      visionVideoPositionRef.current = event.currentTarget.currentTime;
                    }}
                    onLoadedData={() => {
                      clearTimeout(visionVideoStartTimeoutRef.current);
                      visionVideoStartTimeoutRef.current = null;
                      setVisionVideoReady(true);
                      setVisionPlaybackError('');
                    }}
                    onPlaying={() => {
                      clearTimeout(visionVideoStartTimeoutRef.current);
                      visionVideoStartTimeoutRef.current = null;
                      setVisionVideoReady(true);
                      setVisionPlaybackError('');
                    }}
                    onSeeking={(event) => {
                      if (visionIntroRef.current) {
                        event.currentTarget.currentTime = visionVideoPositionRef.current;
                      }
                    }}
                    onPause={(event) => {
                      if (!visionIntroRef.current || event.currentTarget.ended) return;
                      event.currentTarget.play().catch((error) => {
                        setVisionPlaybackError(error.message || 'Video playback failed. Retry to continue.');
                      });
                    }}
                    onEnded={() => {
                      visionIntroRef.current = false;
                      setIsVisionIntroVisible(false);
                      setVisionPlaybackError('');
                    }}
                    onError={() => {
                      clearTimeout(visionVideoStartTimeoutRef.current);
                      visionVideoStartTimeoutRef.current = null;
                      setVisionVideoReady(false);
                      setVisionPlaybackError('Fuzz Vision video could not be loaded.');
                    }}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  >
                    <source src="/image/fuzzVision.mp4" type="video/mp4" />
                  </video>
                  {!visionVideoReady && !visionPlaybackError && (
                    <div role="status" style={{
                      position: 'absolute',
                      left: '50%',
                      bottom: '2rem',
                      transform: 'translateX(-50%)',
                      color: '#fff',
                      background: 'rgba(16, 11, 10, 0.8)',
                      padding: '0.6rem 1rem',
                      borderRadius: 8,
                    }}>
                      Loading Fuzz Vision intro…
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label="Exit Fuzz Vision"
                    onClick={() => requestFuzzVisionMode(false)}
                    style={{
                      position: 'absolute',
                      top: '1rem',
                      right: '1rem',
                      zIndex: 1,
                      padding: '0.6rem 0.9rem',
                      color: '#fff',
                      background: 'rgba(16, 11, 10, 0.8)',
                      border: '1px solid #6a3428',
                      borderRadius: 8,
                      cursor: 'pointer',
                    }}
                  >
                    Exit Fuzz Vision
                  </button>
                  {visionPlaybackError && (
                    <div role="alert" style={{
                      position: 'absolute',
                      display: 'grid',
                      gap: '0.75rem',
                      justifyItems: 'center',
                      maxWidth: 'min(90vw, 520px)',
                      padding: '1.5rem',
                      color: '#fff',
                      textAlign: 'center',
                      background: 'rgba(16, 11, 10, 0.94)',
                      border: '1px solid #6a3428',
                      borderRadius: 10,
                    }}>
                      <p style={{ margin: 0 }}>{visionPlaybackError}</p>
                      <button type="button" onClick={retryVisionVideo}>Retry video</button>
                      <small>Exit Fuzz Vision with Ctrl+F1 or Ctrl+Alt+F1.</small>
                    </div>
                  )}
                </div>
              </div>
            </CartProvider>
          </AuthProvider>
        </LanguageProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}