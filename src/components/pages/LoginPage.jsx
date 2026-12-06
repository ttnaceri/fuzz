import { useState, useEffect, useRef, useCallback, Component } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import useToast from '../hooks/useToast.js';
import useAuth from '../hooks/useAuth.js';
import { api } from '../services/api.js';
import { config } from '../config/config.js';
import { useLanguage } from '../context/useLanguage.js';

class QRBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false }; }
  static getDerivedStateFromError() { return { hasError: true }; }
  render() {
    if (this.state.hasError) return <div style={{ color: '#ed5555', padding: '1rem' }}>QR xatosi</div>;
    return this.props.children;
  }
}

const getQrOrigin = () => {
  if (typeof window === 'undefined') return 'https://fuzz-tau.vercel.app';
  return window.location.origin;
};

const POLL_INTERVAL_MS = 2000;

const SUCCESS_ANIM_ID = 'fuzz-qr-success-anim';
if (typeof document !== 'undefined' && !document.getElementById(SUCCESS_ANIM_ID)) {
  const style = document.createElement('style');
  style.id = SUCCESS_ANIM_ID;
  style.textContent = `
    @keyframes fuzzSpinIn { 0% { transform: rotate(0deg) scale(0.4); opacity: 0; } 60% { transform: rotate(360deg) scale(1.05); opacity: 1; } 100% { transform: rotate(360deg) scale(1); opacity: 1; } }
    @keyframes fuzzCheckDraw { 0% { stroke-dashoffset: 100; } 100% { stroke-dashoffset: 0; } }
    @keyframes fuzzRingPulse { 0% { box-shadow: 0 0 0 0 rgba(76, 175, 80, 0.5); } 70% { box-shadow: 0 0 0 24px rgba(76, 175, 80, 0); } 100% { box-shadow: 0 0 0 0 rgba(76, 175, 80, 0); } }
    @keyframes fuzzFadeIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes spin { to { transform: rotate(360deg); } }
    .fuzz-qr-success-overlay { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; background: rgba(16, 11, 10, 0.92); border-radius: 8px; animation: fuzzFadeIn 200ms ease-out; z-index: 10; }
    .fuzz-qr-spinner { width: 64px; height: 64px; border-radius: 50%; border: 4px solid rgba(138, 18, 0, 0.2); border-top-color: #8a1200; animation: fuzzSpinIn 700ms ease-out, spin 900ms linear infinite; }
    .fuzz-qr-check-circle { width: 72px; height: 72px; border-radius: 50%; background: #4caf50; display: flex; align-items: center; justify-content: center; animation: fuzzSpinIn 500ms ease-out, fuzzRingPulse 1200ms ease-out; }
    .fuzz-qr-check-circle svg { width: 40px; height: 40px; }
    .fuzz-qr-check-circle path { stroke: #fff; stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; fill: none; stroke-dasharray: 100; stroke-dashoffset: 100; animation: fuzzCheckDraw 400ms 300ms ease-out forwards; }
    .fuzz-qr-success-text { margin-top: 1rem; color: #f5eeee; font-size: 0.95rem; font-weight: 600; letter-spacing: 0.3px; }
    .fuzz-qr-success-sub { margin-top: 0.25rem; color: #b9a6a2; font-size: 0.8rem; }
  `;
  document.head.appendChild(style);
}

function QrSuccessOverlay({ phase, username, t }) {
  return (
    <div className="fuzz-qr-success-overlay">
      {phase === 'verifying' && (
        <>
          <div className="fuzz-qr-spinner" />
          <div className="fuzz-qr-success-text">{t('common.loading')}</div>
        </>
      )}
      {phase === 'success' && (
        <>
          <div className="fuzz-qr-check-circle">
            <svg viewBox="0 0 40 40"><path d="M10 20 L17 27 L30 14" /></svg>
          </div>
          <div className="fuzz-qr-success-text">{t('common.success')}</div>
          <div className="fuzz-qr-success-sub">
            {username ? `${username} ${t('game.success')}` : t('game.success')}
          </div>
        </>
      )}
    </div>
  );
}

export default function LoginPage() {
  const { success, error: toastError } = useToast();
  const { login, setSession, getSavedAccounts, switchAccount } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();

  const isChangingAccount = location.state?.changingAccount === true;
  const previousUserId = location.state?.previousUserId || null;
  const returnFrom = location.state?.from || '/account';

  const [form, setForm] = useState({ username: '', password: '' });
  const [sessionMode, setSessionMode] = useState('my_device');
  const [guestHours, setGuestHours] = useState(1);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState('');
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' && window.innerWidth <= 1024);

  const [qrToken, setQrToken] = useState('');
  const [qrError, setQrError] = useState('');
  const [qrStatus, setQrStatus] = useState('initializing');
  const [qrUser, setQrUser] = useState(null);
  const [successPhase, setSuccessPhase] = useState(null);
  const pollRef = useRef(null);
  const isMountedRef = useRef(true);
  const navigatedRef = useRef(false);

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth <= 1024);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  const createQrChallenge = useCallback(async () => {
    setQrStatus('initializing');
    setQrError('');
    setSuccessPhase(null);
    setQrUser(null);
    navigatedRef.current = false;
    try {
      const res = await api.post('/api/auth/qr/create', {});
      if (!isMountedRef.current) return;
      if (!res?.token) { setQrStatus('error'); setQrError('QR xatosi'); return; }
      setQrToken(res.token);
      setQrStatus('pending');
    } catch (err) {
      if (!isMountedRef.current) return;
      setQrStatus('error');
      setQrError(err?.message || 'QR xatosi');
    }
  }, []);

  const pollStatus = useCallback(async (token) => {
    try {
      const res = await api.get('/api/auth/qr/status', { params: { token } });
      if (!isMountedRef.current) return;

      if (res?.status === 'approved' && res?.token && res?.user) {
        if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
        setQrUser(res.user);
        setSuccessPhase('verifying');

        const mode = res.mode || 'my_device';

        setTimeout(() => {
          if (!isMountedRef.current) return;
          setSession(res.user, res.token, mode);
          setSuccessPhase('success');
          success(t('common.success'));

          setTimeout(() => {
            if (!isMountedRef.current || navigatedRef.current) return;
            navigatedRef.current = true;
            navigate(returnFrom, { replace: true });
          }, 1500);
        }, 200);
        return;
      }

      if (res?.status === 'expired' || res?.status === 'consumed') {
        setQrStatus('expired');
        if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
        setTimeout(() => { if (isMountedRef.current) createQrChallenge(); }, 1500);
        return;
      }

      if (res?.status === 'rejected') {
        setQrStatus('rejected');
        if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
        return;
      }

      setQrStatus('pending');
    } catch (err) {
      if (!isMountedRef.current) return;
      if (err?.status === 400) {
        setQrStatus('error');
        setQrError(err.message || 'QR xatosi');
        return;
      }
    }
  }, [setSession, success, navigate, returnFrom, createQrChallenge, t]);

  useEffect(() => {
    isMountedRef.current = true;
    if (!qrToken) { createQrChallenge(); return; }
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(() => pollStatus(qrToken), POLL_INTERVAL_MS);
    return () => {
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    };
  }, [qrToken, createQrChallenge, pollStatus]);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    };
  }, []);

  /**
   * Back (add-account flow):
   *  - Agar previousUserId berilgan bo'lsa va u savedAccounts da mavjud bo'lsa —
   *    o'sha akkauntni QAYTA TIKLAYMIZ (switchAccount) va orqaga qaytamiz.
   *  - Aks holda — oddiy /account (yoki from) ga qaytamiz.
   */
  const handleBack = () => {
    if (isChangingAccount && previousUserId) {
      const accounts = getSavedAccounts() || [];
      const prev = accounts.find(a => a.user?.id === previousUserId);
      if (prev) {
        switchAccount(prev.user, prev.token);
        navigate(returnFrom, { replace: true });
        return;
      }
    }
    navigate(returnFrom || '/account', { replace: true });
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setApiError('');
    if (!form.username || !form.password) {
      setApiError(t('auth.fillAll'));
      return;
    }
    setLoading(true);
    try {
      await login({ ...form, mode: sessionMode, guestHours });
      success(t('common.success'));
      navigate(returnFrom, { replace: true });
    } catch (err) {
      setApiError(err.message || t('common.error'));
      toastError?.(err.message);
    } finally {
      setLoading(false);
    }
  };

  const qrUrl = qrToken ? `${getQrOrigin()}${config.qrLogin.path}?token=${qrToken}` : '';
  const showSuccessOverlay = successPhase !== null;

  const styles = {
    wrapper: { minHeight: 'calc(100vh - 64px)', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'radial-gradient(circle at 15% 15%, rgba(138,18,0,0.2), transparent 34%), #100b0a', padding: 'clamp(1rem, 4vw, 3rem)' },
    box: { backgroundColor: '#1d110e', border: '1px solid #593026', borderRadius: '18px', width: '100%', maxWidth: '1080px', boxShadow: '0 24px 80px rgba(0,0,0,0.55)', position: 'relative', overflow: 'hidden' },
    body: { display: 'flex', flexDirection: isMobile ? 'column' : 'row', padding: 'clamp(1.25rem, 4vw, 3.25rem)', gap: 'clamp(1.5rem, 4vw, 3.5rem)' },
    formSide: { flex: '1 1 480px', display: 'flex', flexDirection: 'column', minWidth: 0 },
    qrSide: { flex: '0 1 380px', borderLeft: isMobile ? 'none' : '1px solid #593026', borderTop: isMobile ? '1px solid #593026' : 'none', paddingLeft: isMobile ? '0' : 'clamp(1.5rem, 4vw, 3rem)', paddingTop: isMobile ? '2rem' : '0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' },
    title: { color: '#f0b44d', fontSize: '1.2rem', textTransform: 'uppercase', letterSpacing: '0.12em', margin: '0 0 1.5rem', fontWeight: '800' },
    input: { width: '100%', padding: '1rem 1.1rem', backgroundColor: '#100b0a', border: '1px solid #593026', borderRadius: '8px', color: '#f5eeee', outline: 'none', fontSize: '1.08rem', boxSizing: 'border-box' },
    errorBox: { backgroundColor: 'rgba(237, 85, 85, 0.1)', border: '1px solid #ed5555', padding: '0.9rem 1rem', borderRadius: '8px', color: '#ed5555', marginBottom: '1rem', fontSize: '0.95rem' },
    btnPrimary: { width: '100%', padding: '1rem', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: '700', fontSize: '1.05rem', cursor: 'pointer', background: 'linear-gradient(90deg, #9e1b06 0%, #560a02 100%)' },
    footer: { backgroundColor: '#160d0b', padding: '1.25rem clamp(1.25rem, 4vw, 3.25rem)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', borderTop: '1px solid #48201a', fontSize: '1rem', color: '#b9a6a2' },
    qrBox: { backgroundColor: '#fff', padding: '1rem', borderRadius: '14px', margin: '1rem 0', position: 'relative', width: 276, height: 276, maxWidth: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box', boxShadow: '0 12px 35px rgba(0,0,0,0.28)' },
    sessionFieldset: { border: '1px solid #48201a', borderRadius: '10px', padding: '0.85rem 1rem 1rem', margin: '0 0 1.25rem', color: '#b9a6a2' },
    sessionOption: { display: 'flex', alignItems: 'flex-start', gap: '0.7rem', padding: '0.55rem 0', cursor: 'pointer' },
  };

  return (
    <div style={styles.wrapper}>
      <div style={styles.box}>
        
        {isChangingAccount && (
          <button
            onClick={handleBack}
            aria-label={t('common.back')}
            title={t('common.back')}
            style={{
              position: 'absolute', top: '1rem', left: '1rem',
              background: 'transparent', border: '1px solid #48201a', color: '#f5eeee',
              padding: '0.4rem 0.8rem', borderRadius: '4px', cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: '0.5rem',
              fontSize: '0.85rem', zIndex: 10
            }}
          >
            <i className="fa-solid fa-arrow-left"></i>
          </button>
        )}

        <div style={styles.body}>

          <div style={styles.formSide}>
            <div style={{ color: '#b9a6a2', fontSize: '0.95rem', marginBottom: '0.6rem', letterSpacing: '0.08em', textTransform: 'uppercase' }}>FUZZ</div>
            <h3 style={styles.title}>{t('auth.loginTitle')}</h3>
            {apiError && <div style={styles.errorBox}>{apiError}</div>}

            <form onSubmit={handleLogin}>
              <div style={{ marginBottom: '1.2rem' }}>
                <label htmlFor="login-username" style={{ display: 'block', color: '#d2c2bd', marginBottom: '0.45rem', fontSize: '0.95rem' }}>{t('auth.usernamePlaceholder')}</label>
                <input id="login-username" type="text" style={styles.input} placeholder={t('auth.usernamePlaceholder')} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="username" />
              </div>
              <div style={{ marginBottom: '1.2rem' }}>
                <label htmlFor="login-password" style={{ display: 'block', color: '#d2c2bd', marginBottom: '0.45rem', fontSize: '0.95rem' }}>{t('auth.passwordPlaceholder')}</label>
                <input id="login-password" type="password" style={styles.input} placeholder={t('auth.passwordPlaceholder')} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" />
              </div>
              <fieldset style={styles.sessionFieldset}>
                <legend style={{ padding: '0 0.4rem', color: '#f5eeee', fontWeight: 700 }}>{t('auth.sessionType')}</legend>
                {['my_device', 'fuzz_client', 'guest', 'single_use'].map((mode) => (
                  <label key={mode} style={styles.sessionOption}>
                    <input
                      type="radio"
                      name="login-session-mode"
                      value={mode}
                      checked={sessionMode === mode}
                      onChange={() => setSessionMode(mode)}
                      style={{ marginTop: '0.25rem', accentColor: '#f0b44d' }}
                    />
                    <span>
                      <strong style={{ display: 'block', color: '#f5eeee', fontSize: '0.95rem' }}>{t(`auth.sessionModes.${mode}.title`)}</strong>
                      <span style={{ display: 'block', fontSize: '0.82rem', lineHeight: 1.45 }}>{t(`auth.sessionModes.${mode}.description`)}</span>
                    </span>
                  </label>
                ))}
                {sessionMode === 'guest' && (
                  <label style={{ display: 'block', paddingTop: '0.8rem', color: '#f5eeee', fontSize: '0.9rem' }}>
                    {t('auth.sessionDuration')}: <strong style={{ color: '#f0b44d' }}>{guestHours} {t('auth.hours')}</strong>
                    <input
                      type="range"
                      min="1"
                      max="72"
                      value={guestHours}
                      onChange={(event) => setGuestHours(Number(event.target.value))}
                      aria-label={t('auth.sessionDuration')}
                      style={{ display: 'block', width: '100%', marginTop: '0.65rem', accentColor: '#f0b44d' }}
                    />
                  </label>
                )}
              </fieldset>
              <button type="submit" style={styles.btnPrimary} disabled={loading}>
                {loading ? t('auth.signingIn') : t('auth.signIn')}
              </button>
            </form>

            <div style={{ marginTop: '1rem', fontSize: '0.85rem' }}>
              <Link to="/reset-password" style={{ color: '#b9a6a2', textDecoration: 'underline' }}>{t('auth.forgotPassword')}</Link>
            </div>
          </div>

          <div style={styles.qrSide}>
              <h3 style={styles.title}>{t('auth.qrTitle')}</h3>
              <QRBoundary>
                <div style={styles.qrBox}>
                  {qrStatus === 'pending' && qrUrl && !showSuccessOverlay && (
                    <QRCodeSVG value={qrUrl} size={240} />
                  )}
                  {qrStatus === 'initializing' && !showSuccessOverlay && (
                    <div style={{ width: 240, height: 240, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#241411' }}>
                      <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: '2rem' }} />
                    </div>
                  )}
                  {(qrStatus === 'error' || qrStatus === 'expired' || qrStatus === 'rejected') && !showSuccessOverlay && (
                    <div style={{ width: 240, height: 240, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8a1200', fontSize: '0.95rem', textAlign: 'center', padding: '1rem', boxSizing: 'border-box' }}>
                      {qrStatus === 'expired'
                        ? t('auth.qrExpired')
                        : qrStatus === 'rejected' ? t('auth.qrRejected') : (qrError || t('common.error'))}
                    </div>
                  )}
                  {showSuccessOverlay && (
                    <QrSuccessOverlay phase={successPhase} username={qrUser?.username} t={t} />
                  )}
                </div>
              </QRBoundary>
              <p style={{ fontSize: '0.95rem', color: '#c4b1ac', textAlign: 'center', lineHeight: 1.55, maxWidth: '320px' }}>
                {t('auth.qrInfo')}
              </p>
              {qrStatus === 'pending' && !showSuccessOverlay && (
                <p style={{ fontSize: '0.85rem', color: '#92746d', marginTop: '0.4rem' }}>{t('auth.qrTtl')}</p>
              )}
              {(qrStatus === 'error' || qrStatus === 'rejected') && !showSuccessOverlay && (
                <button type="button" onClick={createQrChallenge} style={{ marginTop: '0.5rem', background: 'transparent', color: '#b9a6a2', border: '1px solid #48201a', padding: '0.65rem 1rem', borderRadius: 6, cursor: 'pointer', fontSize: '0.95rem' }}>
                  {t('common.retry')}
                </button>
              )}
          </div>

        </div>

        <div style={styles.footer}>
          <span>{t('auth.noAccount')}</span>
          <Link to="/register" style={{ color: '#8a1200', fontWeight: '600', textDecoration: 'underline' }}>{t('auth.createAccount')}</Link>
        </div>
      </div>
    </div>
  );
}