import { useState, useEffect, useRef } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import { isMobileDevice } from '../utils/device.js';
import { config } from '../config/config.js';

const NETWORK_SAMPLE_INTERVAL_MS = 2000;
const NETWORK_HISTORY_SIZE = 30;

function readNetworkSample() {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  return {
    timestamp: Date.now(),
    downlink: Number.isFinite(connection?.downlink) ? connection.downlink : null,
    rtt: Number.isFinite(connection?.rtt) ? connection.rtt : null,
    effectiveType: connection?.effectiveType || null,
    online: navigator.onLine,
  };
}

function useNetworkSamples(enabled) {
  const [samples, setSamples] = useState(() => [readNetworkSample()]);

  useEffect(() => {
    if (!enabled) return undefined;

    const addSample = () => {
      setSamples((current) => [...current.slice(-(NETWORK_HISTORY_SIZE - 1)), readNetworkSample()]);
    };
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    const interval = setInterval(addSample, NETWORK_SAMPLE_INTERVAL_MS);

    connection?.addEventListener?.('change', addSample);
    window.addEventListener('online', addSample);
    window.addEventListener('offline', addSample);
    return () => {
      clearInterval(interval);
      connection?.removeEventListener?.('change', addSample);
      window.removeEventListener('online', addSample);
      window.removeEventListener('offline', addSample);
    };
  }, [enabled]);

  return samples;
}

function NetworkSpeedChart({ samples }) {
  const measuredSamples = samples.filter((sample) => Number.isFinite(sample.downlink));
  const maximum = Math.max(1, ...measuredSamples.map((sample) => sample.downlink));
  const denominator = Math.max(samples.length - 1, 1);
  const points = samples
    .map((sample, index) => {
      if (!Number.isFinite(sample.downlink)) return null;
      const x = 40 + ((index / denominator) * 320);
      const y = 95 - ((sample.downlink / maximum) * 80);
      return `${x},${y}`;
    })
    .filter(Boolean)
    .join(' ');

  return (
    <div>
      <div style={{ color: '#b9a6a2', fontSize: '0.75rem', marginBottom: '0.25rem' }}>Mbps · oxirgi 1 daqiqa · har 2 soniyada</div>
      <svg viewBox="0 0 360 100" role="img" aria-label="Internet taxminiy yuklash tezligi grafigi" style={{ width: '100%', height: 140, overflow: 'visible' }}>
        {[15, 42, 69, 96].map((y) => (
          <line key={y} x1="40" x2="360" y1={y} y2={y} stroke="#48201a" strokeWidth="1" />
        ))}
        <text x="0" y="16" fill="#b9a6a2" fontSize="10">{maximum.toFixed(1)}</text>
        <text x="24" y="98" fill="#b9a6a2" fontSize="10">0</text>
        {points && <polyline points={points} fill="none" stroke="#43b581" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />}
      </svg>
    </div>
  );
}

// ==========================================
// BREAK MENU KOMPONENTI
// ==========================================
function BreakMenu({ secondsPlayed, networkSamples, gameLoadMs, onReturn, onClose, t }) {
  const [time, setTime] = useState(new Date().toLocaleTimeString());
  const latestNetwork = networkSamples[networkSamples.length - 1] || readNetworkSample();
  const [telegramSending, setTelegramSending] = useState(false);
  const [telegramStatus, setTelegramStatus] = useState('');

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
          <button
            type="button"
            disabled={telegramSending || !notes.trim()}
            onClick={async () => {
              if (!window.confirm(t('breakMenu.telegramConfirm'))) return;
              setTelegramSending(true);
              setTelegramStatus('');
              try {
                await api.post('/api/notepad/telegram', { text: notes });
                setTelegramStatus(t('breakMenu.telegramSent'));
              } catch (sendError) {
                setTelegramStatus(sendError.message || t('breakMenu.telegramFailed'));
              } finally {
                setTelegramSending(false);
              }
            }}
            style={{ marginTop: '0.75rem', backgroundColor: '#43b581', color: '#102018', border: 'none', borderRadius: '4px', padding: '0.65rem 0.9rem', fontWeight: 'bold', cursor: 'pointer' }}
          >
            {telegramSending ? t('breakMenu.telegramSending') : t('breakMenu.telegramSend')}
          </button>
          {telegramStatus && <div role="status" style={{ marginTop: '0.5rem', color: telegramStatus.includes('yuborildi') ? '#43b581' : '#ed5555', fontSize: '0.82rem' }}>{telegramStatus}</div>}
        </div>

        <div style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '8px', border: '1px solid #48201a', display: 'flex', flexDirection: 'column', gridColumn: '1 / -1' }}>
          <h3 style={{ margin: '0 0 1rem 0', color: '#b9a6a2', fontSize: '1rem', textTransform: 'uppercase' }}><i className="fa-solid fa-globe"></i> Internet Browser</h3>
          <iframe src="https://www.google.com/search?igu=1" title="Mini Browser" style={{ flex: 1, minHeight: '400px', border: '1px solid #48201a', borderRadius: '4px', backgroundColor: '#fff' }} />
        </div>

        <div style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '8px', border: '1px solid #48201a' }}>
          <h3 style={{ margin: '0 0 1rem 0', color: '#b9a6a2', fontSize: '1rem', textTransform: 'uppercase' }}><i className="fa-solid fa-wifi"></i> Tarmoq tahlili · real vaqt</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
            <div>
              <div style={{ color: '#b9a6a2', fontSize: '0.8rem' }}>Taxminiy yuklash tezligi</div>
              <strong style={{ color: '#43b581' }}>{latestNetwork.downlink == null ? 'Mavjud emas' : `${latestNetwork.downlink.toFixed(1)} Mbps`}</strong>
            </div>
            <div>
              <div style={{ color: '#b9a6a2', fontSize: '0.8rem' }}>RTT</div>
              <strong style={{ color: '#43b581' }}>{latestNetwork.rtt > 0 ? `${latestNetwork.rtt} ms` : 'Mavjud emas'}</strong>
            </div>
            <div>
              <div style={{ color: '#b9a6a2', fontSize: '0.8rem' }}>Ulanish turi</div>
              <strong style={{ color: latestNetwork.online ? '#43b581' : '#ed5555' }}>
                {latestNetwork.online ? (latestNetwork.effectiveType || 'Ulangan') : 'Internet yo‘q'}
              </strong>
            </div>
            <div>
              <div style={{ color: '#b9a6a2', fontSize: '0.8rem' }}>O‘yin yuklanishi</div>
              <strong style={{ color: '#43b581' }}>{gameLoadMs == null ? 'Kutilmoqda' : `${(gameLoadMs / 1000).toFixed(2)} s`}</strong>
            </div>
          </div>
          <NetworkSpeedChart samples={networkSamples} />
          <p style={{ color: '#b9a6a2', fontSize: '0.75rem', margin: '0.5rem 0 0' }}>
            Tezlik brauzer tarmoq bahosidir; boshqa domen ichidagi trafikni bevosita o‘lchamaydi.
          </p>
        </div>
      </div>
      <div style={{ textAlign: 'center', marginTop: '2rem', color: '#b9a6a2', fontSize: '0.8rem' }}>
        Break Menuni yopish uchun <strong>Shift + Tab</strong> yoki <strong>Escape</strong> tugmasini bosing.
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
  const userId = user?.id;
  const translateRef = useRef(t);
  useEffect(() => {
    translateRef.current = t;
  }, [t]);
  const navigate = useNavigate();
  const isDesktopApp = Boolean(window.fuzzDesktop);
  const isMobileWeb = !isDesktopApp && isMobileDevice();
  const isStandaloneGameWindow = new URLSearchParams(window.location.search).get('standalone') === '1';
  const networkSamples = useNetworkSamples(isDesktopApp || isMobileWeb);

  const [gameUrl, setGameUrl] = useState('');
  const [gameTitle, setGameTitle] = useState('');
  const [gameLoadMs, setGameLoadMs] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [secondsPlayed, setSecondsPlayed] = useState(0);
  const [isBreakMenuOpen, setIsBreakMenuOpen] = useState(false);

  const iframeRef = useRef(null);
  const loadedGameRef = useRef({ id: null, userId: null, url: '' });
  const playedSecondsRef = useRef(0);
  const gameLoadStartedAtRef = useRef(null);
  const reportedSecondsRef = useRef(0);
  const playTimeReportInFlightRef = useRef(false);

  const handleGameLoaded = () => {
    if (gameLoadStartedAtRef.current !== null) {
      setGameLoadMs(Math.round(performance.now() - gameLoadStartedAtRef.current));
      gameLoadStartedAtRef.current = null;
    }
    try {
      const target = iframeRef.current?.contentWindow;
      const origin = new URL(gameUrl).origin;
      target?.postMessage({
        type: 'fuzz:identity',
        profile: { id: user?.id || null, nickname: user?.username || null },
      }, origin);
    } catch (identityError) {
      console.error('[GamePlayer] Could not send public game identity:', identityError);
    }
    if (isDesktopApp) {
      window.fuzzDesktop.recordRecentGame({ id, title: gameTitle || id }).catch((error) => {
        console.error('[GamePlayer] Could not update taskbar recent games:', error);
      });
    }
  };

  useEffect(() => {
    if (!userId) { navigate('/login'); return; }
    if (!isDesktopApp && !isMobileWeb) return;
    let active = true;

    if (isDesktopApp && !isStandaloneGameWindow) {
      if (loadedGameRef.current.id !== id || loadedGameRef.current.userId !== userId) {
        setLoading(true);
      }
      window.fuzzDesktop.openGameWindow(id)
        .then(() => {
          if (active) navigate('/library', { replace: true });
        })
        .catch((launchError) => {
          if (active) setError(launchError.message || translateRef.current('common.error'));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => { active = false; };
    }

    const isNewGame = loadedGameRef.current.id !== id || loadedGameRef.current.userId !== userId;
    if (isNewGame) {
      setLoading(true);
      setError('');
    }
    Promise.resolve()
      .then(async () => {
        if (isDesktopApp) {
          const installMode = await window.fuzzDesktop.getInstalledGameMode(id);
          if (installMode === 'local') {
            await window.fuzzDesktop.launchInstalledGame(id);
            await window.fuzzDesktop.closeGameWindow();
            return null;
          }
        }
        return api.get(`/api/games/${id}/play`);
      })
      .then(async (game) => {
        if (!game) return;
        const { game_url: url, title } = game;
        if (isDesktopApp) {
          const installed = await window.fuzzDesktop.isGameInstalled(id, title);
          if (!installed) throw new Error(translateRef.current('library.notInstalled'));
        }
        if (!url) throw new Error(translateRef.current('common.error'));
        if (active) {
          setGameTitle(title || id);
          const sourceChanged = loadedGameRef.current.url !== url;
          const noCurrentSource = !loadedGameRef.current.url;
          loadedGameRef.current = { id, userId, url };
          if (sourceChanged || noCurrentSource) {
            gameLoadStartedAtRef.current = performance.now();
            setGameUrl(url);
          }
        }
      })
      .catch((launchError) => {
        if (active && (loadedGameRef.current.id !== id || loadedGameRef.current.userId !== userId || !loadedGameRef.current.url)) {
          setError(launchError.message || translateRef.current('common.error'));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [id, userId, navigate, isDesktopApp, isMobileWeb, isStandaloneGameWindow]);

  useEffect(() => {
    if (!isDesktopApp || !gameUrl) return undefined;
    const unsubscribeToggle = window.fuzzDesktop.onBreakMenuToggle(() => {
      setIsBreakMenuOpen((previous) => {
        const next = !previous;
        if (!next) setTimeout(() => iframeRef.current?.focus(), 50);
        return next;
      });
    });
    const unsubscribeError = window.fuzzDesktop.onBreakMenuShortcutError(() => {
      console.error('[GamePlayer] Break Menu shortcut is already used by another application.');
    });

    window.fuzzDesktop.setGamePlayerActive(true)
      .then(() => {})
      .catch((shortcutErrorResult) => {
        console.error('[GamePlayer] Could not activate Break Menu shortcut:', shortcutErrorResult);
      });

    return () => {
      unsubscribeToggle();
      unsubscribeError();
      window.fuzzDesktop.setGamePlayerActive(false).catch((shortcutErrorResult) => {
        console.error('[GamePlayer] Could not release Shift+Tab shortcut:', shortcutErrorResult);
      });
    };
  }, [gameUrl, isDesktopApp]);

  useEffect(() => {
    if (!isDesktopApp) return undefined;
    window.fuzzDesktop.setBreakMenuWindowMode(isBreakMenuOpen).catch((error) => {
      console.error('[GamePlayer] Could not resize Break Menu window:', error);
    });
    return undefined;
  }, [isBreakMenuOpen, isDesktopApp]);

  useEffect(() => {
    if (!gameUrl || !iframeRef.current) return undefined;
    let gameOrigin;
    try {
      gameOrigin = new URL(gameUrl).origin;
    } catch (error) {
      console.error('[GamePlayer] Multiplayer bridge could not validate the game URL:', error);
      return undefined;
    }

    const handleMultiplayerRequest = async (event) => {
      if (event.source !== iframeRef.current?.contentWindow || event.origin !== gameOrigin) return;
      const request = event.data;
      if (
        request?.type !== 'fuzz:multiplayer:request' ||
        typeof request.requestId !== 'string' ||
        request.requestId.length > 128
      ) return;

      const basePath = `/api/games/${encodeURIComponent(id)}/multiplayer`;
      const roomId = typeof request.roomId === 'string' ? request.roomId.trim() : '';
      try {
        let data;
        switch (request.action) {
          case 'backend:url':
            data = await api.get(`${basePath}/backend-url`);
            break;
          case 'inventory:skins':
            data = await api.get(`${basePath}/inventory/skins`);
            break;
          case 'rooms:list':
            data = await api.get(`${basePath}/rooms`);
            break;
          case 'rooms:create':
            data = await api.post(`${basePath}/rooms`);
            break;
          case 'rooms:matchmake':
            data = await api.post(`${basePath}/matchmaking`);
            break;
          case 'rooms:join':
            if (!roomId || roomId.length > 128) throw new Error('Room ID noto‘g‘ri');
            data = await api.post(`${basePath}/rooms/${encodeURIComponent(roomId)}/join`);
            break;
          case 'rooms:leave':
            if (!roomId || roomId.length > 128) throw new Error('Room ID noto‘g‘ri');
            data = await api.delete(`${basePath}/rooms/${encodeURIComponent(roomId)}/leave`);
            break;
          case 'rooms:ticket':
            if (!roomId || roomId.length > 128) throw new Error('Room ID noto‘g‘ri');
            data = await api.post(`${basePath}/rooms/${encodeURIComponent(roomId)}/ticket`);
            {
              const apiOrigin = config.apiBaseUrl.replace(/\/+$/, '').replace(/\/fuzz$/i, '');
              const wsOrigin = apiOrigin.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
              data.websocketUrl = `${wsOrigin}/fuzz/api/games/${encodeURIComponent(id)}/multiplayer/connect?ticket=${encodeURIComponent(data.ticket)}`;
            }
            break;
          case 'rooms:state':
            if (!roomId || roomId.length > 128) throw new Error('Room ID noto‘g‘ri');
            data = await api.get(`${basePath}/rooms/${encodeURIComponent(roomId)}/state`);
            break;
          case 'fuzz:session:start':
            data = await api.post('/api/games/sessions/start', {
              gameId: id,
              sessionId: request.sessionId,
              mode: request.mode,
              version: request.version,
            });
            break;
          case 'fuzz:session:heartbeat':
            data = await api.post('/api/games/sessions/heartbeat', {
              sessionId: request.sessionId,
              secondsDelta: request.secondsDelta,
            });
            break;
          case 'fuzz:session:end':
            data = await api.post('/api/games/sessions/end', {
              sessionId: request.sessionId,
              result: request.result,
              score: request.score,
              secondsDelta: request.secondsDelta,
            });
            break;
          default:
            return;
        }
        event.source.postMessage({
          type: 'fuzz:multiplayer:response',
          requestId: request.requestId,
          success: true,
          data,
        }, gameOrigin);
      } catch (requestError) {
        event.source.postMessage({
          type: 'fuzz:multiplayer:response',
          requestId: request.requestId,
          success: false,
          error: requestError.message || t('common.error'),
        }, gameOrigin);
      }
    };

    window.addEventListener('message', handleMultiplayerRequest);
    return () => window.removeEventListener('message', handleMultiplayerRequest);
  }, [gameUrl, id, t]);

  useEffect(() => {
    if (!gameUrl || !iframeRef.current) return;
    try {
      const origin = new URL(gameUrl).origin;
      iframeRef.current.contentWindow?.postMessage({
        type: 'fuzz:break-menu',
        paused: isBreakMenuOpen,
      }, origin);
    } catch (pauseError) {
      console.error('[GamePlayer] Could not synchronize game pause state:', pauseError);
    }
  }, [gameUrl, isBreakMenuOpen]);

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
    if (!gameUrl || isBreakMenuOpen) return;
    const interval = setInterval(() => {
      playedSecondsRef.current += 1;
      setSecondsPlayed(playedSecondsRef.current);
    }, 1000);
    return () => clearInterval(interval);
  }, [gameUrl, isBreakMenuOpen]);

  useEffect(() => {
    const reportPlayTime = async (keepalive = false) => {
      const seconds = playedSecondsRef.current - reportedSecondsRef.current;
      if (playTimeReportInFlightRef.current || seconds <= 5) return;

      playTimeReportInFlightRef.current = true;
      try {
        await api.post('/api/games/track-time', { gameId: id, seconds }, { keepalive });
        reportedSecondsRef.current += seconds;
      } catch (reportError) {
        console.error('[GamePlayer] Could not report play time:', reportError);
      } finally {
        playTimeReportInFlightRef.current = false;
      }
    };

    const handlePageHide = () => { void reportPlayTime(true); };
    const interval = setInterval(() => { void reportPlayTime(); }, 60_000);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      clearInterval(interval);
      window.removeEventListener('pagehide', handlePageHide);
      void reportPlayTime(true);
    };
  }, [id]);

  const handleReturn = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    if (isDesktopApp && isStandaloneGameWindow) {
      window.fuzzDesktop.closeGameWindow().catch((closeError) => {
        console.error('[GamePlayer] Could not close game player window:', closeError);
        setError(closeError.message || t('common.error'));
      });
      return;
    }
    navigate('/library');
  };

  if (!isDesktopApp && !isMobileWeb) {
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
    <div style={{ position: 'fixed', inset: 0, backgroundColor: '#000', overflow: 'hidden', zIndex: 9999 }}>
      <div style={{ width: '100%', height: '100%' }}>
        <iframe
          ref={iframeRef}
          src={gameUrl}
          title="Fuzz Game"
          onLoad={handleGameLoaded}
          style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
          allowFullScreen
        />
      </div>

      {/* Break Menu Overlay */}
      {isBreakMenuOpen && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(16, 11, 10, 0.98)', zIndex: 99999, overflowY: 'auto', padding: '2rem' }}>
          <BreakMenu
            secondsPlayed={secondsPlayed}
            networkSamples={networkSamples}
            gameLoadMs={gameLoadMs}
            t={t}
            onReturn={handleReturn}
            onClose={() => {
              setIsBreakMenuOpen(false);
              setTimeout(() => iframeRef.current?.focus(), 50);
            }}
          />
        </div>
      )}

    </div>
  );
}