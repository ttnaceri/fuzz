import { useEffect, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import jsQR from 'jsqr';
import useToast from '../hooks/useToast.js';
import useAuth from '../hooks/useAuth.js';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';
import { isMobileDevice } from '../utils/device.js';
import { generateSecureCode } from '../utils/fuzzSecureCode.js';
import '../styles/qr-scanner.css';

const TOKEN_RE = /^[a-f0-9]{64}$/;
const QR_AUTH_PATH = '/qr-auth';
const ALLOWED_ORIGINS = new Set([
  'fuzz-tau.vercel.app',
  'localhost',
]);

function parseFuzzQrPayload(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol === 'otpauth:' && url.hostname === 'totp') {
    const secret = (url.searchParams.get('secret') || '').replace(/\s/g, '').toUpperCase();
    const issuer = url.searchParams.get('issuer') || url.pathname.slice(1).split(':')[0] || '';
    if (issuer.toLowerCase() !== 'fuzz' || !/^[A-Z2-7]{16,64}$/.test(secret)) return null;
    return { type: 'secure', secret, account: url.pathname.slice(1).split(':').pop() || '' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!ALLOWED_ORIGINS.has(url.hostname.toLowerCase())) return null;
  // Production'da faqat https
  if (url.hostname !== 'localhost' && url.protocol !== 'https:') return null;
  if (url.pathname.replace(/\/+$/, '') !== QR_AUTH_PATH) return null;
  const token = url.searchParams.get('token') || '';
  if (!TOKEN_RE.test(token)) return null;
  return { type: 'login', token };
}

export default function QrScannerPage() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(null);
  const scanningRef = useRef(true);
  const lastInvalidQrRef = useRef({ data: '', at: 0 });
  const [error, setError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const navigate = useNavigate();
  const { error: toastError, success: toastSuccess } = useToast();
  const { t } = useLanguage();
  const { user, getSavedAccounts, switchAccount } = useAuth();
  const savedAccounts = getSavedAccounts().filter((account) => account?.user?.id && account?.token);
  const accountOptions = user?.id && !savedAccounts.some((account) => account.user.id === user.id)
    ? [{ user, token: null }, ...savedAccounts]
    : savedAccounts;
  const isPhone = isMobileDevice();
  const [secureSeed, setSecureSeed] = useState(null);
  const [localSecureCode, setLocalSecureCode] = useState('');
  const [accountSecureCode, setAccountSecureCode] = useState(null);
  const [accountSecureError, setAccountSecureError] = useState('');
  const [accountSecureSetupRequired, setAccountSecureSetupRequired] = useState(false);
  const [showAccountCode, setShowAccountCode] = useState(true);
  const [cameraRequested, setCameraRequested] = useState(false);

  useEffect(() => {
    const timeout = setTimeout(() => setShowAccountCode(true), 0);
    return () => clearTimeout(timeout);
  }, [user?.id]);

  useEffect(() => {
    if (!isPhone || !cameraRequested) return undefined;
    scanningRef.current = true;
    let cancelled = false;

    const cleanup = () => {
      cancelled = true;
      scanningRef.current = false;
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => {
          try { track.stop(); } catch (stopError) {
            console.error('[qr-scanner] Could not stop camera track:', stopError);
          }
        });
        streamRef.current = null;
      }
    };

    let barcodeDetector = null;
    if ('BarcodeDetector' in window) {
      try {
        barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch (detectorError) {
        console.warn('[qr-scanner] Native QR detection is unavailable:', detectorError);
      }
    }

    const scanCanvas = document.createElement('canvas');
    const scanContext = scanCanvas.getContext('2d', { willReadFrequently: true });
    const frameContext = canvasRef.current?.getContext('2d', { willReadFrequently: true });
    let lastScanAt = 0;

    const handleDecoded = (raw) => {
      const payload = parseFuzzQrPayload(raw);
      if (!payload) {
        const now = Date.now();
        if (lastInvalidQrRef.current.data !== raw || now - lastInvalidQrRef.current.at >= 3000) {
          lastInvalidQrRef.current = { data: raw, at: now };
          toastError(t('auth.qrInvalid'));
        }
        return false; // continue scanning
      }
      // Muvaffaqiyat — skanni to'xtatamiz
      scanningRef.current = false;
      cleanup();
      setCameraRequested(false);
      setCameraReady(false);
      if (payload.type === 'secure') {
        setSecureSeed(payload);
      } else {
        navigate(`/qr-auth?token=${payload.token}`, { replace: false });
      }
      return true;
    };

    const tick = async () => {
      if (!scanningRef.current || cancelled) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0) {
        if (Date.now() - lastScanAt >= 120) {
          lastScanAt = Date.now();
          let decoded = '';

          if (barcodeDetector) {
            try {
              const results = await barcodeDetector.detect(video);
              decoded = results.find((result) => result.format === 'qr_code')?.rawValue || '';
            } catch (detectorError) {
              console.warn('[qr-scanner] Native detection failed; switching to jsQR:', detectorError);
              barcodeDetector = null;
            }
          }

          if (!decoded && scanningRef.current && !cancelled && frameContext && scanContext) {
            if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
            if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;
            frameContext.drawImage(video, 0, 0, canvas.width, canvas.height);

            let code = null;
            const fullFrame = frameContext.getImageData(0, 0, canvas.width, canvas.height);
            code = jsQR(fullFrame.data, fullFrame.width, fullFrame.height, {
              inversionAttempts: 'attemptBoth',
            });

            if (!code) {
              const cropSize = Math.floor(Math.min(canvas.width, canvas.height) * 0.78);
              const cropX = Math.floor((canvas.width - cropSize) / 2);
              const cropY = Math.floor((canvas.height - cropSize) / 2);
              for (const scale of [2, 3]) {
                scanCanvas.width = cropSize * scale;
                scanCanvas.height = cropSize * scale;
                scanContext.drawImage(
                  video,
                  cropX,
                  cropY,
                  cropSize,
                  cropSize,
                  0,
                  0,
                  scanCanvas.width,
                  scanCanvas.height,
                );
                const focusedFrame = scanContext.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
                code = jsQR(focusedFrame.data, focusedFrame.width, focusedFrame.height, {
                  inversionAttempts: 'attemptBoth',
                });
                if (code) break;
              }
            }

            decoded = code?.data || '';
          }

          if (decoded && scanningRef.current && !cancelled && handleDecoded(decoded)) return;
        }
      }
      if (scanningRef.current && !cancelled) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    const startCamera = async () => {
      if (!window.isSecureContext) {
        setError("Kamera faqat HTTPS orqali ishlaydi. Iltimos, saytni https:// orqali oching.");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("Brauzeringiz kamerani qo'llab-quvvatlamaydi.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) { stream.getTracks().forEach(t => t.stop()); return; }
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        video.muted = true;
        await video.play().catch((playError) => {
          console.error('[qr-scanner] Could not start camera preview:', playError);
        });
        setCameraReady(true);
        rafRef.current = requestAnimationFrame(tick);
      } catch (err) {
        if (cancelled) return;
        const name = err?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setError("Kameraga ruxsat berilmadi. Brauzer sozlamalarida kamera ruxsatini bering va sahifani yangilang.");
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setError("Kamera topilmadi. Qurilmada kamera borligini tekshiring.");
        } else if (name === 'NotReadableError') {
          setError("Kamera boshqa dastur tomonidan band. Boshqa ilovalarni yoping va qayta urinib ko'ring.");
        } else {
          setError(err?.message || "Kamerani ochishda xato.");
        }
      }
    };

    startCamera();

    return cleanup;
  }, [cameraRequested, isPhone, navigate, toastError, t]);

  useEffect(() => {
    if (!secureSeed) return undefined;
    let active = true;
    const updateCode = async () => {
      try {
        const code = await generateSecureCode(secureSeed.secret, Date.now());
        if (active) setLocalSecureCode(code);
      } catch (codeError) {
        if (active) setError(codeError?.message || 'Fuzz Secure kodini yaratib bo‘lmadi.');
      }
    };
    updateCode();
    const interval = setInterval(updateCode, 1000);
    return () => { active = false; clearInterval(interval); };
  }, [secureSeed]);

  useEffect(() => {
    if (!showAccountCode || !user?.id || secureSeed) return undefined;
    let active = true;
    let timer;
    const refresh = async () => {
      try {
        const result = await api.get('/api/auth/secure/code');
        if (!active) return;
        setAccountSecureCode(result);
        setAccountSecureError('');
        setAccountSecureSetupRequired(false);
        timer = setTimeout(refresh, Math.max(1000, result.expiresAt - Date.now() + 100));
      } catch (codeError) {
        if (!active) return;
        const setupRequired = codeError?.status === 409;
        setAccountSecureSetupRequired(setupRequired);
        setAccountSecureError(setupRequired
          ? t('auth.secureCodeSetupRequired')
          : codeError?.message || t('auth.secureCodeUnavailable'));
        timer = setTimeout(refresh, 5000);
      }
    };
    refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [showAccountCode, user?.id, secureSeed, t]);

  const copySecureCode = async (code) => {
    if (!code) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API is unavailable');
      await navigator.clipboard.writeText(code);
      toastSuccess(t('auth.secureCodeCopied'));
    } catch {
      toastError(t('auth.secureCodeCopyFailed'));
    }
  };

  const toggleCamera = () => {
    setError('');
    setCameraReady(false);
    setCameraRequested((requested) => !requested);
  };

  const handleAccountChange = (event) => {
    const account = accountOptions.find((entry) => entry.user.id === event.target.value);
    if (!account?.token || account.user.id === user?.id) return;
    switchAccount(account.user, account.token);
    setSecureSeed(null);
    setLocalSecureCode('');
    setAccountSecureCode(null);
    setAccountSecureError('');
    setAccountSecureSetupRequired(false);
    setShowAccountCode(true);
  };

  if (!isPhone) {
    return (
      <div style={{ minHeight: '70vh', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: '1rem', padding: '2rem', color: '#f5eeee', textAlign: 'center' }}>
        <i className="fa-solid fa-mobile-screen-button" style={{ fontSize: '3rem', color: '#f0b44d' }} />
        <h1>{t('auth.phoneScannerOnly')}</h1>
        <Link to="/login" style={{ padding: '0.8rem 2rem', backgroundColor: '#48201a', color: '#fff', textDecoration: 'none', borderRadius: '4px', fontWeight: 'bold' }}>
          {t('auth.backToLogin')}
        </Link>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#100b0a', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '2rem 1rem' }}>
      <h2 style={{ color: '#f5eeee', marginBottom: '1rem' }}>QR Skaner</h2>
      <p style={{ color: '#b9a6a2', marginBottom: '2rem', textAlign: 'center', maxWidth: '300px' }}>
        QR kodni ramka ichidagi chiziqqa to‘g‘rilang. Kichik kodlar uchun kamerani yaqinroq tuting.
      </p>

      {accountOptions.length > 0 && (
        <div style={{ width: '100%', maxWidth: '400px', marginBottom: '1.25rem' }}>
          <label htmlFor="qr-scanner-account" style={{ display: 'block', color: '#f5eeee', marginBottom: '0.5rem' }}>
            {t('auth.qrScannerAccountLabel')}
          </label>
          <select
            id="qr-scanner-account"
            className="form-input"
            value={user?.id || ''}
            onChange={handleAccountChange}
            disabled={accountOptions.length < 2}
          >
            {!user?.id && <option value="" disabled>{t('auth.qrScannerChooseAccount')}</option>}
            {accountOptions.map((account) => (
              <option key={account.user.id} value={account.user.id}>
                {account.user.username || account.user.fuzz_login || account.user.fuzz_id || account.user.id}
                {account.user.id === user?.id ? ` — ${t('security.currentAccount')}` : ''}
              </option>
            ))}
          </select>
        </div>
      )}

      {!cameraRequested ? (
        <button
          type="button"
          onClick={toggleCamera}
          style={{
            width: '100%',
            maxWidth: '400px',
            minHeight: '220px',
            border: '2px solid #f0b44d',
            borderRadius: '16px',
            background: '#241411',
            color: '#f5eeee',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '1rem',
            padding: '2rem',
          }}
        >
          <i className="fa-solid fa-camera" style={{ fontSize: '3.5rem', color: '#f0b44d' }} />
          <strong style={{ fontSize: '1.35rem', textAlign: 'center' }}>{t('auth.qrScannerPrompt')}</strong>
          <span style={{ color: '#b9a6a2' }}>{t('auth.qrScannerStart')}</span>
        </button>
      ) : error ? (
        <div style={{ color: '#ed5555', backgroundColor: 'rgba(237,85,85,0.1)', padding: '1rem', borderRadius: '8px', border: '1px solid #ed5555', maxWidth: '360px', textAlign: 'center' }}>
          <i className="fa-solid fa-camera-slash" style={{ fontSize: '2rem', display: 'block', marginBottom: '0.5rem' }} />
          {error}
          <button type="button" onClick={toggleCamera} style={{ display: 'block', margin: '1rem auto 0', padding: '0.6rem 1rem', background: '#48201a', border: 0, borderRadius: 6, color: '#f5eeee', cursor: 'pointer' }}>
            Kamerani yopish
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={toggleCamera}
          aria-label="Kamerani to‘xtatish"
          title="Kamerani to‘xtatish"
          style={{ position: 'relative', display: 'block', width: '100%', maxWidth: '400px', aspectRatio: '1', borderRadius: '12px', overflow: 'hidden', border: '2px solid #48201a', backgroundColor: '#000', padding: 0, cursor: 'pointer' }}
        >
          <video
            ref={videoRef}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: cameraReady ? 'block' : 'none' }}
            playsInline
            muted
          />
          <canvas ref={canvasRef} style={{ display: 'none' }} />
          {!cameraReady && (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#b9a6a2' }}>
              <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: '2rem' }} />
            </div>
          )}
          <div className="qr-scan-frame" aria-hidden="true">
            <span className="qr-scan-line" />
          </div>
          <span style={{ position: 'absolute', bottom: '0.75rem', left: 0, right: 0, color: '#fff', fontSize: '0.85rem', textShadow: '0 1px 4px #000', pointerEvents: 'none' }}>
            O‘chirish uchun kamerani bosing
          </span>
        </button>
      )}

      {secureSeed && (
        <div style={{ width: '100%', maxWidth: '400px', marginTop: '1rem', padding: '1.25rem', border: '1px solid #43b581', borderRadius: '12px', background: '#1d110e', textAlign: 'center', color: '#f5eeee' }}>
          <strong>{t('auth.secureSetupTitle')}: {secureSeed.account}</strong>
          <button type="button" onClick={() => copySecureCode(localSecureCode)} disabled={!localSecureCode} aria-label={t('auth.secureCodeTapToCopy')} title={t('auth.secureCodeTapToCopy')} aria-live="polite" style={{ border: 0, padding: 0, background: 'transparent', cursor: localSecureCode ? 'pointer' : 'default', fontSize: '2.5rem', letterSpacing: '0.35em', color: '#f0b44d', margin: '0.8rem 0', fontVariantNumeric: 'tabular-nums' }}>{localSecureCode || '------'}</button>
          <p style={{ color: '#b9a6a2', margin: 0 }}>{t('auth.secureCodePhoneHint')}</p>
          <p style={{ color: '#92746d', margin: '0.5rem 0 0' }}>{t('auth.secureCodeTapToCopy')}</p>
        </div>
      )}

      {!secureSeed && (
        <div style={{ width: '100%', maxWidth: '400px', marginTop: '1rem', padding: '1rem', border: '1px solid #48201a', borderRadius: '12px', background: '#1d110e', color: '#f5eeee' }}>
          <button type="button" onClick={() => setShowAccountCode((shown) => !shown)} style={{ width: '100%', padding: '0.8rem', background: '#48201a', border: 0, borderRadius: 6, color: '#f5eeee', fontWeight: 700, cursor: 'pointer' }}>
            {showAccountCode ? t('auth.secureHideCode') : t('auth.secureShowCode')}
          </button>
          {showAccountCode && (
            <div aria-live="polite" style={{ textAlign: 'center', marginTop: '0.8rem' }}>
              {!user ? (
                <>
                  <p style={{ color: '#b9a6a2' }}>{t('auth.secureCodeLoginRequired')}</p>
                  <Link to="/login" state={{ from: '/qr-scanner' }} style={{ color: '#f0b44d' }}>{t('auth.secureCodeLoginAction')}</Link>
                </>
              ) : accountSecureError ? (
                <>
                  <p style={{ color: accountSecureSetupRequired ? '#b9a6a2' : '#ed5555' }}>{accountSecureError}</p>
                  {accountSecureSetupRequired && (
                    <Link to="/login" state={{ from: '/qr-scanner' }} style={{ color: '#f0b44d' }}>{t('auth.secureCodeSetupAction')}</Link>
                  )}
                </>
              ) : (
                <button type="button" onClick={() => copySecureCode(accountSecureCode?.code)} disabled={!accountSecureCode?.code} aria-label={t('auth.secureCodeTapToCopy')} title={t('auth.secureCodeTapToCopy')} style={{ border: 0, padding: 0, background: 'transparent', cursor: accountSecureCode?.code ? 'pointer' : 'default', fontSize: '2rem', letterSpacing: '0.3em', color: '#f0b44d', fontVariantNumeric: 'tabular-nums' }}>
                  {accountSecureCode?.code || '------'}
                </button>
              )}
              {user && !accountSecureError && <p style={{ color: '#92746d', margin: '0.5rem 0 0' }}>{t('auth.secureCodeTapToCopy')}</p>}
            </div>
          )}
        </div>
      )}

      <Link
        to="/login"
        style={{ marginTop: '2rem', padding: '0.8rem 2rem', backgroundColor: '#48201a', color: '#fff', textDecoration: 'none', borderRadius: '4px', fontWeight: 'bold' }}
      >
        Orqaga qaytish
      </Link>
    </div>
  );
}