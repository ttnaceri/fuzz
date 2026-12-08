import { useState, useEffect, useRef } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import { config } from '../config/config.js';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import { playNotificationSound } from '../hooks/useSound.js';

// ==========================================
// BREAK MENU KOMPONENTI
// ==========================================
function BreakMenu({ secondsPlayed, onReturn, onClose }) {
  const [time, setTime] = useState(new Date().toLocaleTimeString());
  useEffect(() => {
    const interval = setInterval(() => setTime(new Date().toLocaleTimeString()), 1000);
    return () => clearInterval(interval);
  }, []);

  const [notes, setNotes] = useState(localStorage.getItem('fuzz_notes') || '');
  const handleNoteChange = (e) => {
    setNotes(e.target.value);
    localStorage.setItem('fuzz_notes', e.target.value);
  };

  const [timerSeconds, setTimerSeconds] = useState(0);
  const [isTimerRunning, setIsTimerRunning] = useState(false);

  useEffect(() => {
    let interval;
    if (isTimerRunning) {
      interval = setInterval(() => setTimerSeconds(prev => prev + 1), 1000);
    }
    return () => clearInterval(interval);
  }, [isTimerRunning]);

  const formatTimer = (total) => {
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div style={{ color: '#f5eeee' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem', borderBottom: '1px solid #48201a', paddingBottom: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <h1 style={{ margin: 0, fontSize: '1.5rem', color: '#8a1200' }}>Fuzz Break Menu</h1>
          <span style={{ color: '#43b581', fontSize: '1.2rem', fontFamily: 'monospace' }}>
            <i className="fa-solid fa-clock"></i> {Math.floor(secondsPlayed / 60)}m {secondsPlayed % 60}s
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <span style={{ color: '#f0b44d', fontSize: '1.2rem', fontWeight: 'bold' }}>{time}</span>
          <button onClick={onReturn} style={{ backgroundColor: '#8a1200', color: '#fff', padding: '0.5rem 1rem', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>
            <i className="fa-solid fa-arrow-left"></i> Fuzz ga qaytish
          </button>
          <button onClick={onClose} style={{ backgroundColor: '#48201a', color: '#fff', padding: '0.5rem 1rem', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>
            <i className="fa-solid fa-play"></i> Davom Ettirish
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(350px, 1fr))', gap: '1.5rem' }}>
        <div style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '8px', border: '1px solid #48201a' }}>
          <h3 style={{ margin: '0 0 1rem 0', color: '#b9a6a2', fontSize: '1rem', textTransform: 'uppercase' }}><i className="fa-solid fa-chart-simple"></i> O'yin Statistikasi</h3>
          <div style={{ fontSize: '1.2rem', marginBottom: '0.5rem' }}>Joriy o'yin vaqti: <strong style={{ color: '#43b581' }}>{Math.floor(secondsPlayed / 60)} daqiqa {secondsPlayed % 60} soniya</strong></div>
        </div>

        <div style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '8px', border: '1px solid #48201a' }}>
          <h3 style={{ margin: '0 0 1rem 0', color: '#b9a6a2', fontSize: '1rem', textTransform: 'uppercase' }}><i className="fa-solid fa-stopwatch"></i> Timer</h3>
          <div style={{ fontSize: '2.5rem', fontWeight: 'bold', fontFamily: 'monospace', textAlign: 'center', color: '#f5eeee', margin: '1rem 0' }}>{formatTimer(timerSeconds)}</div>
          <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center' }}>
            <button onClick={() => setIsTimerRunning(!isTimerRunning)} style={{ backgroundColor: isTimerRunning ? '#f0b44d' : '#43b581', color: '#000', border: 'none', padding: '0.5rem 1.5rem', borderRadius: '4px', fontWeight: 'bold', cursor: 'pointer' }}>
              {isTimerRunning ? 'Pauza' : 'Boshlash'}
            </button>
            <button onClick={() => { setTimerSeconds(0); setIsTimerRunning(false); }} style={{ backgroundColor: '#48201a', color: '#fff', border: 'none', padding: '0.5rem 1rem', borderRadius: '4px', cursor: 'pointer' }}>Reset</button>
          </div>
        </div>

        <div style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '8px', border: '1px solid #48201a', display: 'flex', flexDirection: 'column' }}>
          <h3 style={{ margin: '0 0 1rem 0', color: '#b9a6a2', fontSize: '1rem', textTransform: 'uppercase' }}><i className="fa-solid fa-pen"></i> Notepad</h3>
          <textarea value={notes} onChange={handleNoteChange} placeholder="Bu yerga eslatma yozing..." style={{ flex: 1, minHeight: '150px', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px', padding: '0.5rem', resize: 'vertical', fontFamily: 'monospace' }} />
        </div>

        <div style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '8px', border: '1px solid #48201a', display: 'flex', flexDirection: 'column', gridColumn: 'span 2' }}>
          <h3 style={{ margin: '0 0 1rem 0', color: '#b9a6a2', fontSize: '1rem', textTransform: 'uppercase' }}><i className="fa-solid fa-globe"></i> Internet Browser</h3>
          <iframe src="https://www.google.com/search?igu=1" title="Mini Browser" style={{ flex: 1, minHeight: '400px', border: '1px solid #48201a', borderRadius: '4px', backgroundColor: '#fff' }} />
        </div>

        <div style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '8px', border: '1px solid #48201a' }}>
          <h3 style={{ margin: '0 0 1rem 0', color: '#b9a6a2', fontSize: '1rem', textTransform: 'uppercase' }}><i className="fa-solid fa-wifi"></i> Tizim Resurslari</h3>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}><span>FPS:</span> <strong style={{ color: '#43b581' }}>60 FPS</strong></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}><span>Ping:</span> <strong style={{ color: '#43b581' }}>24 ms</strong></div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Internet:</span> <strong style={{ color: '#43b581' }}>50 Mbps</strong></div>
        </div>
      </div>
      <div style={{ textAlign: 'center', marginTop: '2rem', color: '#b9a6a2', fontSize: '0.8rem' }}>
        Break Menuni yopish uchun <strong>Shift + Tab</strong> yoki <strong>Escape</strong> tugmasini bosing.
      </div>
    </div>
  );
}

// ==========================================
// VIRTUAL CONSOLE (ON-SCREEN GAMEPAD)
// ==========================================
const DEFAULT_CONSOLE_SETTINGS = {
  enabled: true,
  scale: 1,
  opacity: 0.7,
  showDpad: true,
  showActions: true,
  showShoulders: true,
  showMenuButtons: true,
  portraitLayout: false, // Portrait rejimi (pastga joylashadi)
};

function VirtualConsole({ settings, onInput }) {
  if (!settings.enabled) return null;

  const base = 60 * settings.scale;
  const isPortrait = settings.portraitLayout;

  // Uslublar
  const dpadStyle = { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gridTemplateRows: 'repeat(3, 1fr)', gap: '4px', width: base * 3, height: base * 3, userSelect: 'none' };
  const btnStyle = (bg) => ({ width: base, height: base, backgroundColor: bg, borderRadius: '50%', display: 'flex', justifyContent: 'center', alignItems: 'center', color: '#fff', fontWeight: 'bold', fontSize: `${base * 0.4}px`, userSelect: 'none', opacity: settings.opacity, touchAction: 'none' });
  
  const actionBtn = (label, color) => <button style={btnStyle(color)} onPointerDown={(e) => { e.preventDefault(); onInput(label, true); }} onPointerUp={() => onInput(label, false)} onPointerLeave={() => onInput(label, false)}>{label}</button>;
  const shoulderBtn = (label) => <button style={{ width: base * 2, height: base * 0.6, backgroundColor: '#555', borderRadius: '8px', color: '#fff', display: 'flex', justifyContent: 'center', alignItems: 'center', fontWeight: 'bold', opacity: settings.opacity, touchAction: 'none' }} onPointerDown={(e) => { e.preventDefault(); onInput(label, true); }} onPointerUp={() => onInput(label, false)} onPointerLeave={() => onInput(label, false)}>{label}</button>;

  // Joylashuv uslublari
  const containerStyle = isPortrait 
    ? { position: 'absolute', bottom: 0, left: 0, right: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', padding: '10px 20px', pointerEvents: 'none', zIndex: 50 }
    : { position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 50 };

  const dpadContainerStyle = isPortrait
    ? { display: 'flex', flexDirection: 'column', gap: '10px', pointerEvents: 'auto' }
    : { position: 'absolute', bottom: '20px', left: '20px', display: 'flex', flexDirection: 'column', gap: '10px', pointerEvents: 'auto' };

  const actionContainerStyle = isPortrait
    ? { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '10px', pointerEvents: 'auto' }
    : { position: 'absolute', bottom: '20px', right: '20px', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '10px', pointerEvents: 'auto' };

  return (
    <div style={containerStyle}>
      {/* Chap tomon (D-Pad) */}
      <div style={dpadContainerStyle}>
        {settings.showShoulders && !isPortrait && <div style={{ display: 'flex', gap: '10px' }}>{shoulderBtn('L1')}{shoulderBtn('L2')}</div>}
        {settings.showDpad && (
          <div style={dpadStyle}>
             <div />
             <button style={{ ...btnStyle('#333'), borderRadius: '8px 8px 0 0' }} onPointerDown={(e) => { e.preventDefault(); onInput('Up', true); }} onPointerUp={() => onInput('Up', false)} onPointerLeave={() => onInput('Up', false)}>↑</button>
             <div />
             <button style={{ ...btnStyle('#333'), borderRadius: '8px 0 0 8px' }} onPointerDown={(e) => { e.preventDefault(); onInput('Left', true); }} onPointerUp={() => onInput('Left', false)} onPointerLeave={() => onInput('Left', false)}>←</button>
             <div style={{ ...btnStyle('#222'), borderRadius: '8px' }} />
             <button style={{ ...btnStyle('#333'), borderRadius: '0 8px 8px 0' }} onPointerDown={(e) => { e.preventDefault(); onInput('Right', true); }} onPointerUp={() => onInput('Right', false)} onPointerLeave={() => onInput('Right', false)}>→</button>
             <div />
             <button style={{ ...btnStyle('#333'), borderRadius: '0 0 8px 8px' }} onPointerDown={(e) => { e.preventDefault(); onInput('Down', true); }} onPointerUp={() => onInput('Down', false)} onPointerLeave={() => onInput('Down', false)}>↓</button>
             <div />
          </div>
        )}
      </div>

      {/* O'ng tomon (A/B/X/Y va Start/Select) */}
      <div style={actionContainerStyle}>
        {settings.showShoulders && isPortrait && <div style={{ display: 'flex', gap: '10px', marginBottom: '10px' }}>{shoulderBtn('R1')}{shoulderBtn('R2')}</div>}
        {settings.showActions && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px', transform: 'rotate(-45deg)', margin: isPortrait ? '10px 10px 10px 0' : '10px 20px 20px 0' }}>
             <div style={{ transform: 'rotate(45deg)' }}>{actionBtn('Y', '#f0b44d')}</div>
             <div style={{ transform: 'rotate(45deg)' }}>{actionBtn('B', '#ed5555')}</div>
             <div style={{ transform: 'rotate(45deg)' }}>{actionBtn('X', '#4a90e2')}</div>
             <div style={{ transform: 'rotate(45deg)' }}>{actionBtn('A', '#43b581')}</div>
          </div>
        )}
        {settings.showMenuButtons && (
          <div style={{ display: 'flex', gap: '10px' }}>
             <button style={{ ...btnStyle('#444'), borderRadius: '20px', width: base * 1.5, height: base * 0.6, fontSize: '12px' }} onPointerDown={(e) => { e.preventDefault(); onInput('Select', true); }} onPointerUp={() => onInput('Select', false)} onPointerLeave={() => onInput('Select', false)}>Select</button>
             <button style={{ ...btnStyle('#444'), borderRadius: '20px', width: base * 1.5, height: base * 0.6, fontSize: '12px' }} onPointerDown={(e) => { e.preventDefault(); onInput('Start', true); }} onPointerUp={() => onInput('Start', false)} onPointerLeave={() => onInput('Start', false)}>Start</button>
          </div>
        )}
      </div>
    </div>
  );
}

// ==========================================
// SOZLAMALAR MENYUSI
// ==========================================
function ConsoleSettingsModal({ settings, setSettings, onClose }) {
  const update = (key, value) => {
    const newSettings = { ...settings, [key]: value };
    setSettings(newSettings);
    localStorage.setItem('fuzz_console_settings', JSON.stringify(newSettings));
  };

  return (
    <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 999999, display: 'flex', justifyContent: 'center', alignItems: 'center', backdropFilter: 'blur(5px)' }}>
      <div style={{ backgroundColor: '#241411', padding: '2rem', borderRadius: '12px', border: '1px solid #48201a', width: '90%', maxWidth: '500px', color: '#f5eeee' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
          <h2 style={{ margin: 0, color: '#f0b44d' }}><i className="fa-solid fa-gamepad"></i> Konsol Sozlamalari</h2>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: '#b9a6a2', fontSize: '1.5rem', cursor: 'pointer' }}><i className="fa-solid fa-xmark"></i></button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Konsolni yoqish</span>
            <input type="checkbox" checked={settings.enabled} onChange={(e) => update('enabled', e.target.checked)} style={{ width: '20px', height: '20px', accentColor: '#8a1200' }} />
          </label>

          <div>
            <label style={{ display: 'block', marginBottom: '0.5rem' }}>Tugmalar hajmi ({settings.scale.toFixed(1)}x)</label>
            <input type="range" min="0.5" max="2.5" step="0.1" value={settings.scale} onChange={(e) => update('scale', parseFloat(e.target.value))} style={{ width: '100%', accentColor: '#8a1200' }} />
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '0.5rem' }}>Shaffoflik ({Math.round(settings.opacity * 100)}%)</label>
            <input type="range" min="0.1" max="1" step="0.1" value={settings.opacity} onChange={(e) => update('opacity', parseFloat(e.target.value))} style={{ width: '100%', accentColor: '#8a1200' }} />
          </div>

          <div style={{ borderTop: '1px solid #48201a', paddingTop: '1rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Portrait (Tik) joylashuv</span>
              <input type="checkbox" checked={settings.portraitLayout} onChange={(e) => update('portraitLayout', e.target.checked)} style={{ width: '20px', height: '20px', accentColor: '#8a1200' }} />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Yo'nalish (D-Pad)</span>
              <input type="checkbox" checked={settings.showDpad} onChange={(e) => update('showDpad', e.target.checked)} style={{ width: '20px', height: '20px', accentColor: '#8a1200' }} />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Harakat tugmalari (A/B/X/Y)</span>
              <input type="checkbox" checked={settings.showActions} onChange={(e) => update('showActions', e.target.checked)} style={{ width: '20px', height: '20px', accentColor: '#8a1200' }} />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Yelka tugmalari (L1/R1)</span>
              <input type="checkbox" checked={settings.showShoulders} onChange={(e) => update('showShoulders', e.target.checked)} style={{ width: '20px', height: '20px', accentColor: '#8a1200' }} />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Menyu tugmalari (Start/Select)</span>
              <input type="checkbox" checked={settings.showMenuButtons} onChange={(e) => update('showMenuButtons', e.target.checked)} style={{ width: '20px', height: '20px', accentColor: '#8a1200' }} />
            </label>
          </div>
        </div>

        <button onClick={onClose} style={{ width: '100%', marginTop: '2rem', padding: '0.8rem', backgroundColor: '#8a1200', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>
          Saqlash va Yopish
        </button>
      </div>
    </div>
  );
}

// ==========================================
// ASOSIY GAME PLAYER PAGE
// ==========================================
export default function GamePlayerPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const isDesktopApp = Boolean(window.fuzzDesktop);

  const [gameUrl, setGameUrl] = useState('');
  const [gameTitle, setGameTitle] = useState('');
  const [showOverlayNotice, setShowOverlayNotice] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [shortcutError, setShortcutError] = useState('');
  const [secondsPlayed, setSecondsPlayed] = useState(0);
  const [isBreakMenuOpen, setIsBreakMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [consoleSettings, setConsoleSettings] = useState(() => {
    try {
      const saved = localStorage.getItem('fuzz_console_settings');
      return saved ? { ...DEFAULT_CONSOLE_SETTINGS, ...JSON.parse(saved) } : DEFAULT_CONSOLE_SETTINGS;
    } catch { return DEFAULT_CONSOLE_SETTINGS; }
  });

  const iframeRef = useRef(null);
  const gameContainerRef = useRef(null);
  const fullscreenContainerRef = useRef(null);
  const playedSecondsRef = useRef(0);
  const overlayNoticeShownRef = useRef(null);
  const overlayNoticeTimeoutRef = useRef(null);

  useEffect(() => () => {
    if (overlayNoticeTimeoutRef.current) {
      clearTimeout(overlayNoticeTimeoutRef.current);
    }
  }, []);

  const handleGameLoaded = () => {
    if (overlayNoticeShownRef.current === id) return;
    overlayNoticeShownRef.current = id;
    if (overlayNoticeTimeoutRef.current) {
      clearTimeout(overlayNoticeTimeoutRef.current);
    }
    setShowOverlayNotice(true);
    playNotificationSound({ allowBeforeInteraction: true });
    overlayNoticeTimeoutRef.current = setTimeout(() => {
      setShowOverlayNotice(false);
      overlayNoticeTimeoutRef.current = null;
    }, 5000);
  };

  useEffect(() => {
    if (!user) { navigate('/login'); return; }
    if (!isDesktopApp) return;

    let active = true;
    setLoading(true);
    Promise.resolve()
      .then(() => api.get(`/api/games/${id}/play`))
      .then(async ({ game_url: url, title }) => {
        if (!url) throw new Error(t('common.error'));
        const installed = await window.fuzzDesktop.isGameInstalled(id, title);
        if (!installed) throw new Error(t('library.notInstalled'));
        if (active) {
          setGameTitle(title || id);
          setGameUrl(url);
        }
      })
      .catch((launchError) => {
        if (active) setError(launchError.message || t('common.error'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [id, user, navigate, isDesktopApp, t]);

  useEffect(() => {
    if (!isDesktopApp || !gameUrl) return undefined;
    let active = true;
    const unsubscribeToggle = window.fuzzDesktop.onBreakMenuToggle(() => {
      setIsBreakMenuOpen((previous) => {
        const next = !previous;
        if (!next) setTimeout(() => iframeRef.current?.focus(), 50);
        return next;
      });
    });
    const unsubscribeError = window.fuzzDesktop.onBreakMenuShortcutError(() => {
      if (active) setShortcutError('Shift+Tab boshqa dastur tomonidan ishlatilmoqda.');
    });

    window.fuzzDesktop.setGamePlayerActive(true)
      .then((available) => {
        if (active && !available) {
          setShortcutError('Shift+Tab boshqa dastur tomonidan ishlatilmoqda.');
        }
      })
      .catch((shortcutErrorResult) => {
        if (active) setShortcutError(shortcutErrorResult.message || t('common.error'));
      });

    return () => {
      active = false;
      unsubscribeToggle();
      unsubscribeError();
      window.fuzzDesktop.setGamePlayerActive(false).catch((shortcutErrorResult) => {
        console.error('[GamePlayer] Could not release Shift+Tab shortcut:', shortcutErrorResult);
      });
    };
  }, [gameUrl, isDesktopApp, t]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isBreakMenuOpen) {
        setIsBreakMenuOpen(false);
        setTimeout(() => iframeRef.current?.focus(), 50);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isBreakMenuOpen]);

  useEffect(() => {
    const updateFullscreenState = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', updateFullscreenState);
    return () => document.removeEventListener('fullscreenchange', updateFullscreenState);
  }, []);

  useEffect(() => {
    if (!gameUrl || isBreakMenuOpen) return;
    const interval = setInterval(() => {
      playedSecondsRef.current += 1;
      setSecondsPlayed(playedSecondsRef.current);
    }, 1000);
    return () => clearInterval(interval);
  }, [gameUrl, isBreakMenuOpen]);

  useEffect(() => {
    let reported = false;
    const reportPlayTime = () => {
      if (reported || playedSecondsRef.current <= 5) return;
      reported = true;
      const data = new Blob([JSON.stringify({ gameId: id, seconds: playedSecondsRef.current })], { type: 'application/json' });
      navigator.sendBeacon(`${config.apiBaseUrl}/api/games/track-time`, data);
    };
    window.addEventListener('beforeunload', reportPlayTime);
    return () => {
      window.removeEventListener('beforeunload', reportPlayTime);
      reportPlayTime();
    };
  }, [id]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      fullscreenContainerRef.current?.requestFullscreen();
    } else {
      document.exitFullscreen();
    }
  };

  const reloadGame = () => {
    if (iframeRef.current) {
      iframeRef.current.src = iframeRef.current.src;
    }
  };

  const handleReturn = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    navigate('/library');
  };

  const handleConsoleInput = (key, isPressed) => {
    // Bu joyda iframe ga postMessage yuborish mumkin:
    // if (iframeRef.current && iframeRef.current.contentWindow) {
    //   iframeRef.current.contentWindow.postMessage({ type: 'gamepad', key, isPressed }, '*');
    // }
    console.log(`[Console] ${key}: ${isPressed ? 'Pressed' : 'Released'}`);
  };

  if (!isDesktopApp) {
    return (
      <div className="page" role="status">
        <p>{t('game.desktopOnly')}</p>
        <Link to={`/game/${id}`} className="btn btn-primary">{t('game.backToStore')}</Link>
      </div>
    );
  }

  if (loading) return <div style={{ color: '#fff', textAlign: 'center', marginTop: '20vh', backgroundColor: '#000', height: '100vh' }}>{t('game.launching')}</div>;
  if (error) return <div style={{ color: '#ed5555', textAlign: 'center', marginTop: '20vh', backgroundColor: '#000', height: '100vh' }}>{error}</div>;

  return (
    <div ref={fullscreenContainerRef} style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', backgroundColor: '#000', overflow: 'hidden', zIndex: 9999, display: 'flex', flexDirection: 'column' }}>
      
      {/* Tepa panel */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.8rem 1rem', backgroundColor: 'rgba(16, 11, 10, 0.75)', backdropFilter: 'blur(4px)', zIndex: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <button onClick={handleReturn} style={{ background: 'transparent', color: '#f5eeee', border: '1px solid #48201a', padding: '0.4rem 0.8rem', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <i className="fa-solid fa-arrow-left"></i> Orqaga
          </button>
          <span style={{ color: '#8a1200', fontWeight: 'bold' }}>{gameTitle || id}</span>
          <span style={{ color: '#43b581', fontSize: '0.9rem' }}><i className="fa-solid fa-clock"></i> {Math.floor(secondsPlayed / 60)}m {secondsPlayed % 60}s</span>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button onClick={() => setIsSettingsOpen(true)} title="Konsol Sozlamalari" style={{ background: 'transparent', color: '#f5eeee', border: '1px solid #48201a', padding: '0.4rem 0.8rem', borderRadius: '4px', cursor: 'pointer' }}>
            <i className="fa-solid fa-gear"></i>
          </button>

          <button onClick={reloadGame} style={{ background: 'transparent', color: '#f5eeee', border: '1px solid #48201a', padding: '0.4rem 0.8rem', borderRadius: '4px', cursor: 'pointer' }}>
            <i className="fa-solid fa-rotate-right"></i>
          </button>
          <button onClick={toggleFullscreen} style={{ background: 'transparent', color: '#f5eeee', border: '1px solid #48201a', padding: '0.4rem 0.8rem', borderRadius: '4px', cursor: 'pointer' }}>
            <i className={`fa-solid ${isFullscreen ? 'fa-compress' : 'fa-expand'}`}></i>
          </button>
          <button onClick={() => setIsBreakMenuOpen(true)} style={{ background: '#8a1200', color: '#fff', border: 'none', padding: '0.4rem 0.8rem', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>
            <i className="fa-solid fa-pause"></i> Break Menu
          </button>
        </div>
      </div>
      {shortcutError && (
        <p role="alert" style={{ position: 'absolute', top: 64, right: 16, zIndex: 20, color: '#f0b44d', background: '#100b0a', padding: '0.5rem 0.75rem', borderRadius: 4 }}>
          {shortcutError}
        </p>
      )}
      {showOverlayNotice && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'absolute',
            top: '5rem',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 30,
            display: 'flex',
            alignItems: 'center',
            gap: '0.85rem',
            width: 'min(440px, calc(100vw - 2rem))',
            boxSizing: 'border-box',
            padding: '0.9rem 1.1rem',
            color: '#f5eeee',
            background: 'rgba(24, 15, 12, 0.94)',
            border: '1px solid #6a3428',
            borderRadius: '10px',
            boxShadow: '0 12px 36px rgba(0, 0, 0, 0.55)',
          }}
        >
          <img
            src="/image/logo.png"
            alt="Fuzz"
            style={{ width: 42, height: 42, objectFit: 'contain', flex: '0 0 auto' }}
          />
          <span style={{ fontSize: '0.95rem', lineHeight: 1.45 }}>
            Access Fuzz Overlay while playing.
            <br />
            Press <strong style={{ color: '#f0b44d' }}>Shift + Tab</strong>.
          </span>
        </div>
      )}

      {/* O'yin maydoni */}
      <div ref={gameContainerRef} style={{ flex: 1, width: '100%', height: '100%', position: 'relative' }}>
        <iframe
          ref={iframeRef}
          src={gameUrl}
          title="Fuzz Game"
          onLoad={handleGameLoaded}
          style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
          allowFullScreen
        />
        
        {/* Virtual Konsol */}
        <VirtualConsole settings={consoleSettings} onInput={handleConsoleInput} />
      </div>

      {/* Break Menu Overlay */}
      {isBreakMenuOpen && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(16, 11, 10, 0.98)', zIndex: 99999, overflowY: 'auto', padding: '2rem' }}>
          <BreakMenu
            secondsPlayed={secondsPlayed}
            onReturn={handleReturn}
            onClose={() => {
              setIsBreakMenuOpen(false);
              setTimeout(() => iframeRef.current?.focus(), 50);
            }}
          />
        </div>
      )}

      {/* Sozlamalar Oynasi */}
      {isSettingsOpen && (
        <ConsoleSettingsModal 
          settings={consoleSettings} 
          setSettings={setConsoleSettings} 
          onClose={() => setIsSettingsOpen(false)} 
        />
      )}
    </div>
  );
}