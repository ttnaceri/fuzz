import { useState, useEffect, useRef, useCallback, Component } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import useToast from '../hooks/useToast.js';
import useAuth from '../hooks/useAuth.js';
import { api } from '../services/api.js';
import { config } from '../config/config.js';
import { useLanguage } from '../context/useLanguage.js';
import { isMobileDevice } from '../utils/device.js';
import { generateSecureCode } from '../utils/fuzzSecureCode.js';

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
  if (window.location.protocol === 'https:' && window.location.hostname === 'fuzz-tau.vercel.app') {
    return window.location.origin;
  }
  if (window.location.hostname === 'localhost') return window.location.origin;
  return 'https://fuzz-tau.vercel.app';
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
  const { login, setSession, getSavedAccounts, switchAccount, isAuthenticated, loading: authLoading } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const sessionEstablishedHere = useRef(false);

  const isChangingAccount = location.state?.changingAccount === true;
  const previousUserId = location.state?.previousUserId || null;
  const returnFrom = location.state?.from || '/account';

  const [form, setForm] = useState({ username: '', password: '' });
  const [rememberMe, setRememberMe] = useState(true);
  const [isSettingInitialPassword, setIsSettingInitialPassword] = useState(false);
  const [initialPasswordForm, setInitialPasswordForm] = useState({
    activationCode: '',
    fuzzLogin: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState(null);
  const [secureChallenge, setSecureChallenge] = useState(null);
  const [secureSetupInfo, setSecureSetupInfo] = useState(null);
  const [mobileApproval, setMobileApproval] = useState(null);
  const [mobileApprovalLoading, setMobileApprovalLoading] = useState(false);
  const [secureCode, setSecureCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [useTelegramCode, setUseTelegramCode] = useState(false);
  const [telegramCodeSending, setTelegramCodeSending] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const isDesktopApp = Boolean(window.fuzzDesktop);
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' && window.innerWidth <= 680);
  const [isCompact, setIsCompact] = useState(typeof window !== 'undefined' && window.innerHeight <= 600);
  const isPhone = isMobileDevice();

  const [qrToken, setQrToken] = useState('');
  const [qrError, setQrError] = useState('');
  const [qrStatus, setQrStatus] = useState('initializing');
  const [qrUser, setQrUser] = useState(null);
  const [successPhase, setSuccessPhase] = useState(null);
  const pollRef = useRef(null);
  const isMountedRef = useRef(true);
  const navigatedRef = useRef(false);

  useEffect(() => {
    if (authLoading || !isAuthenticated || isChangingAccount || sessionEstablishedHere.current) return;
    navigate(returnFrom, { replace: true });
  }, [authLoading, isAuthenticated, isChangingAccount, navigate, returnFrom]);

  const getLocalizedLoginError = (error, isSecureStep = false) => {
    if (error?.status === 401) {
      return t(isSecureStep ? 'auth.secureCodeInvalid' : 'auth.loginInvalidCredentials');
    }
    if (error?.status === 410) return t('auth.secureCodeExpired');
    if (error?.status === 429) return t('auth.secureAttemptsExceeded');
    return error?.message || t('common.error');
  };

  useEffect(() => {
    const updateViewport = () => {
      setIsMobile(window.innerWidth <= 680);
      setIsCompact(window.innerHeight <= 600);
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  }, []);

  const createQrChallenge = useCallback(async () => {
    setQrStatus('initializing');
    setQrError('');
    setSuccessPhase(null);
    setQrUser(null);
    navigatedRef.current = false;
    try {
      const res = await api.post('/api/auth/qr/create', {}, { retryOnNetworkError: true });
      if (!isMountedRef.current) return;
      if (!res?.token) { setQrStatus('error'); setQrError('QR xatosi'); return; }
      setQrToken(res.token);
      setQrStatus('pending');
    } catch (err) {
      if (!isMountedRef.current) return;
      setQrStatus('error');
      setQrError(
        err?.code === 'NETWORK_ERROR'
          ? t('common.networkError')
          : err?.code === 'TIMEOUT'
            ? t('common.requestTimeout')
            : err?.message || 'QR xatosi'
      );
    }
  }, [t]);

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
          sessionEstablishedHere.current = true;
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
    if (isPhone) return;
    if (!qrToken) { createQrChallenge(); return; }
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(() => pollStatus(qrToken), POLL_INTERVAL_MS);
    return () => {
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    };
  }, [qrToken, createQrChallenge, pollStatus, isPhone]);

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

  const handleCloseLogin = () => {
    if (!isDesktopApp) {
      navigate('/');
      return;
    }
    window.fuzzDesktop.controlWindow('close').catch((error) => {
      console.error('[desktop] Could not close login window:', error);
    });
  };

  const beginSecureChallenge = async (result) => {
    if (!result?.secureRequired || !result.challengeToken) {
      throw new Error(t('auth.secureChallengeError'));
    }
    let setupInfo = null;
    if (result.secureSetupRequired) {
      setupInfo = await api.post('/api/auth/secure/setup-info', { setupToken: result.setupToken });
    }
    setSecureChallenge(result);
    setSecureSetupInfo(setupInfo);
    setSecureCode('');
    setUseRecoveryCode(false);
    setUseTelegramCode(false);
    setApiError(null);
    setMobileApproval(null);
  };

  const requestMobileApproval = async () => {
    if (!secureChallenge?.secureSetupRequired || !secureSetupInfo?.secret) return;
    setMobileApprovalLoading(true);
    setApiError(null);
    try {
      const request = await api.post('/api/auth/secure/mobile-approvals/start', {
        setupToken: secureChallenge.setupToken,
        desktopInfo: {
          name: isDesktopApp ? 'Fuzz Desktop' : 'Desktop browser',
          platform: navigator.platform || '',
          userAgent: navigator.userAgent || '',
        },
      });
      setMobileApproval({
        requestId: request.requestId,
        requestToken: request.requestToken,
        status: 'pending',
        pushStatus: request.pushNotification?.status || 'failed',
      });
    } catch (error) {
      setApiError({ message: error?.message || t('auth.mobileApprovalFailed') });
    } finally {
      setMobileApprovalLoading(false);
    }
  };

  useEffect(() => {
    if (!mobileApproval?.requestToken || mobileApproval.status !== 'pending') return undefined;
    let active = true;
    let timer;
    const poll = async () => {
      try {
        const result = await api.post('/api/auth/secure/mobile-approvals/status', {
          requestToken: mobileApproval.requestToken,
        });
        if (!active) return;
        if (result.status === 'approved') {
          setMobileApproval((current) => ({ ...current, status: 'completing' }));
          setLoading(true);
          try {
            const code = await generateSecureCode(secureSetupInfo.secret);
            const enrollment = await api.post('/api/auth/secure/enroll', {
              setupToken: secureChallenge.setupToken,
              code,
            });
            if (!enrollment?.token || !enrollment?.user) throw new Error(t('auth.secureChallengeError'));
            sessionEstablishedHere.current = true;
            setSession(enrollment.user, enrollment.token, enrollment.mode || 'my_device');
            success(t('common.success'));
            if (enrollment.recoveryCodes?.length) {
              setRecoveryCodes(enrollment.recoveryCodes);
            } else {
              navigate(returnFrom, { replace: true });
            }
          } catch (error) {
            setApiError({ message: error?.message || t('auth.mobileApprovalFailed') });
            setMobileApproval((current) => ({ ...current, status: 'error' }));
          } finally {
            setLoading(false);
          }
          return;
        }
        if (result.status === 'rejected' || result.status === 'expired') {
          setMobileApproval((current) => ({ ...current, status: result.status }));
          return;
        }
        timer = setTimeout(poll, 2000);
      } catch (error) {
        if (!active) return;
        setMobileApproval((current) => ({ ...current, error: error?.message || t('auth.mobileApprovalFailed') }));
        timer = setTimeout(poll, 3000);
      }
    };
    poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [mobileApproval?.requestToken, mobileApproval?.status, secureSetupInfo, secureChallenge, setSession, success, navigate, returnFrom, t]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setApiError(null);
    if (secureChallenge) {
      if (secureChallenge.secureSetupRequired && !/^\d{6}$/.test(secureCode)) {
        setApiError({ message: t('auth.secureCodeLength') });
        return;
      }
      if (!secureChallenge.secureSetupRequired && useRecoveryCode && !/^[A-Z0-9-]{12,64}$/i.test(secureCode)) {
        setApiError({ message: t('auth.recoveryCodeInvalid') });
        return;
      }
      if (!secureChallenge.secureSetupRequired && !useRecoveryCode
        && !new RegExp(`^\\d{${useTelegramCode ? 7 : 6}}$`).test(secureCode)) {
        setApiError({ message: useTelegramCode ? t('auth.telegramCodeLength') : t('auth.secureCodeLength') });
        return;
      }
      if (!secureCode.trim()) {
        setApiError({ message: secureChallenge.secureSetupRequired ? t('auth.secureCodeLength') : t('auth.secureCodeRequired') });
        return;
      }
      setLoading(true);
      try {
        const result = secureChallenge.secureSetupRequired
          ? await api.post('/api/auth/secure/enroll', {
            setupToken: secureChallenge.setupToken,
            code: secureCode,
          })
          : await api.post('/api/auth/secure/verify', {
            challengeToken: secureChallenge.challengeToken,
            code: secureCode,
          });
        if (!result?.token || !result?.user) throw new Error(t('auth.secureChallengeError'));
        sessionEstablishedHere.current = true;
        setSession(result.user, result.token, result.mode || 'my_device');
        success(t('common.success'));
        if (result.recoveryCodes?.length) {
          setRecoveryCodes(result.recoveryCodes);
        } else {
          navigate(useTelegramCode ? '/' : returnFrom, { replace: true });
        }
      } catch (err) {
        setApiError({ message: getLocalizedLoginError(err, true) });
        if (err?.status === 410 || err?.status === 429) {
          setSecureChallenge(null);
          setSecureSetupInfo(null);
          setSecureCode('');
        }
      } finally {
        setLoading(false);
      }
      return;
    }
    if (!form.username) {
      setApiError({ message: t('auth.fillAll') });
      return;
    }
    setLoading(true);
    try {
      if (isSettingInitialPassword) {
        if (!initialPasswordForm.activationCode || !initialPasswordForm.newPassword || !initialPasswordForm.confirmPassword) {
          setApiError({ message: t('auth.fillAll') });
          return;
        }
        if (initialPasswordForm.newPassword.length < 6) {
          setApiError({ message: t('auth.minimumPassword') });
          return;
        }
        if (initialPasswordForm.newPassword !== initialPasswordForm.confirmPassword) {
          setApiError({ message: t('auth.passwordMismatch') });
          return;
        }
        const result = await api.post('/api/auth/first-password', {
          activationCode: initialPasswordForm.activationCode,
          fuzzLogin: initialPasswordForm.fuzzLogin,
          newPassword: initialPasswordForm.newPassword,
          mode: rememberMe ? 'my_device' : 'fuzz_client',
        });
        await beginSecureChallenge(result);
        return;
      }

      if (!form.password) {
        const result = await api.post('/api/auth/login', { fuzzLogin: form.username });
        if (result?.setupRequired) {
          setIsSettingInitialPassword(true);
          setApiError(null);
          return;
        }
        setApiError({ message: t('auth.fillAll') });
        return;
      }

      const result = await login({ fuzzLogin: form.username, password: form.password, mode: rememberMe ? 'my_device' : 'fuzz_client' });
      if (result?.secureRequired) {
        await beginSecureChallenge(result);
      } else if (result?.token && result?.user) {
        sessionEstablishedHere.current = true;
        setSession(result.user, result.token, result.mode || (rememberMe ? 'my_device' : 'fuzz_client'));
        success(t('common.success'));
        navigate(returnFrom, { replace: true });
      } else {
        throw new Error(t('auth.secureChallengeError'));
      }
    } catch (err) {
      const message = err?.code === 'NETWORK_ERROR' || err?.code === 'TIMEOUT'
        ? err.message
        : getLocalizedLoginError(err);
      setApiError({ code: err?.code, message });
      if (err?.code !== 'NETWORK_ERROR' && err?.code !== 'TIMEOUT') {
        toastError?.(message);
      }
    } finally {
      setLoading(false);
    }
  };

  const qrUrl = qrToken ? `${getQrOrigin()}${config.qrLogin.path}?token=${qrToken}` : '';
  const showSuccessOverlay = successPhase !== null;
  const apiErrorMessage = apiError?.code === 'NETWORK_ERROR'
    ? t('common.networkError')
    : apiError?.code === 'TIMEOUT'
      ? t('common.requestTimeout')
      : apiError?.message;

  const styles = {
    wrapper: { width: '100%', minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', padding: isDesktopApp ? 0 : isMobile ? '0.5rem' : '0.75rem' },
    box: { backgroundColor: '#1d110e', border: '1px solid #593026', borderRadius: '12px', width: '100%', maxWidth: '705px', minHeight: isDesktopApp ? '100vh' : undefined, height: isDesktopApp ? '100vh' : 'auto', maxHeight: isDesktopApp ? '100vh' : undefined, display: 'flex', flexDirection: 'column', boxShadow: isDesktopApp ? 'none' : '0 10px 28px rgba(0,0,0,0.22)', position: 'relative', overflow: 'auto' },
    header: { minHeight: isCompact ? '44px' : '48px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 1rem', borderBottom: '1px solid #48201a', backgroundColor: '#160d0b', WebkitAppRegion: isDesktopApp ? 'drag' : undefined },
    body: { flex: 1, display: 'flex', flexDirection: isMobile ? 'column' : 'row', padding: isCompact ? (isMobile ? '0.65rem' : '0.65rem 1.25rem') : isDesktopApp ? '1rem 1.25rem' : isMobile ? '1rem' : '1.5rem 1.75rem', gap: isMobile ? (isCompact ? '0.75rem' : '1.25rem') : '1.5rem' },
    formSide: { flex: isMobile ? '1 1 auto' : '1 1 0', display: 'flex', flexDirection: 'column', minWidth: 0 },
    qrSide: { flex: isMobile ? '1 1 auto' : isDesktopApp ? '0 0 200px' : '0 0 250px', borderLeft: isMobile ? 'none' : '1px solid #593026', borderTop: isMobile ? '1px solid #593026' : 'none', paddingLeft: isMobile ? '0' : isDesktopApp ? '1rem' : '1.5rem', paddingTop: isMobile ? '1.5rem' : '0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minWidth: 0 },
    title: { color: '#f0b44d', fontSize: '1rem', textTransform: 'uppercase', letterSpacing: '0.1em', margin: '0 0 1rem', fontWeight: '800' },
    input: { width: '100%', padding: isCompact ? '0.6rem 0.75rem' : '0.7rem 0.85rem', backgroundColor: '#100b0a', border: '1px solid #593026', borderRadius: '6px', color: '#f5eeee', outline: 'none', fontSize: '0.95rem', boxSizing: 'border-box' },
    errorBox: { backgroundColor: 'rgba(237, 85, 85, 0.1)', border: '1px solid #ed5555', padding: '0.9rem 1rem', borderRadius: '8px', color: '#ed5555', marginBottom: '1rem', fontSize: '0.95rem' },
    btnPrimary: { width: '100%', padding: isCompact ? '0.65rem' : '0.75rem', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: '700', fontSize: '1rem', cursor: 'pointer', background: '#8a1200' },
    footer: { backgroundColor: '#160d0b', padding: isCompact ? '0.55rem 1rem' : '0.8rem 1.5rem', display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', borderTop: '1px solid #48201a', fontSize: '0.85rem', color: '#b9a6a2', textAlign: 'center' },
    qrBox: { backgroundColor: '#fff', padding: isDesktopApp ? '0.5rem' : '0.65rem', borderRadius: '8px', margin: '0.5rem 0', position: 'relative', width: isCompact || isDesktopApp || isMobile ? 180 : 224, height: isCompact || isDesktopApp || isMobile ? 180 : 224, maxWidth: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box' },
  };

  return (
    <div style={styles.wrapper}>
      <div style={styles.box}>
        <div style={styles.header}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', WebkitAppRegion: isDesktopApp ? 'no-drag' : undefined }}>
            {isChangingAccount && (
              <button
                type="button"
                onClick={handleBack}
                aria-label={t('common.back')}
                title={t('common.back')}
                style={{ display: 'grid', width: 30, height: 30, placeItems: 'center', color: '#d2c2bd', background: 'transparent', border: 0, borderRadius: 5, cursor: 'pointer' }}
              >
                <i className="fa-solid fa-chevron-left" aria-hidden="true" />
              </button>
            )}
            <span style={{ color: '#f5eeee', fontSize: '0.9rem', fontWeight: 700, letterSpacing: '0.04em' }}>Fuzz</span>
          </div>
          <button
            type="button"
            onClick={handleCloseLogin}
            aria-label="Close login"
            title="Close"
            style={{ display: 'grid', width: 34, height: 34, placeItems: 'center', color: '#d7cecb', background: 'transparent', border: 0, borderRadius: 5, cursor: 'pointer', WebkitAppRegion: 'no-drag' }}
          >
            <i className="fa-solid fa-xmark" aria-hidden="true" />
          </button>
        </div>

        <div style={styles.body}>

          <div style={styles.formSide}>
            <h3 style={styles.title}>
              {secureChallenge
                ? (secureChallenge.secureSetupRequired ? t('auth.secureSetupTitle') : t('auth.secureVerifyTitle'))
                : isSettingInitialPassword ? t('auth.setupPasswordTitle') : t('auth.loginTitle')}
            </h3>
            {apiErrorMessage && <div style={styles.errorBox}>{apiErrorMessage}</div>}

            <form onSubmit={handleLogin}>
              {!secureChallenge && <div style={{ marginBottom: '1.2rem' }}>
                <label htmlFor="login-username" style={{ display: 'block', color: '#d2c2bd', marginBottom: '0.45rem', fontSize: '0.95rem' }}>{t('auth.loginIdentifier')}</label>
                <input id="login-username" type="text" style={styles.input} placeholder={t('auth.loginIdentifier')} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="username" readOnly={isSettingInitialPassword} />
              </div>}
              {secureChallenge ? (
                <>
                  {secureChallenge.secureSetupRequired ? (
                    <>
                      <p style={{ color: '#c4b1ac', lineHeight: 1.5 }}>{t('auth.secureSetupInfo')}</p>
                      {secureSetupInfo && (
                        <div style={{ display: 'grid', justifyItems: 'center', gap: '0.75rem', margin: '1rem 0' }}>
                          <div style={{ padding: '0.75rem', background: '#fff', borderRadius: 8 }}>
                            <QRCodeSVG value={`otpauth://totp/Fuzz:${encodeURIComponent(secureSetupInfo.username)}?secret=${secureSetupInfo.secret}&issuer=Fuzz&algorithm=SHA1&digits=6&period=30`} size={180} />
                          </div>
                          <code style={{ color: '#f0b44d', wordBreak: 'break-all', textAlign: 'center' }}>{secureSetupInfo.secret}</code>
                        </div>
                      )}
                    </>
                  ) : (
                    <p style={{ color: '#c4b1ac', lineHeight: 1.5 }}>{t('auth.secureVerifyInfo')}</p>
                  )}
                  <div style={{ marginBottom: '1.2rem' }}>
                    <label htmlFor="secure-code" style={{ display: 'block', color: '#d2c2bd', marginBottom: '0.45rem', fontSize: '0.95rem' }}>
                      {useRecoveryCode
                        ? t('auth.recoveryCodeLabel')
                        : useTelegramCode ? t('auth.telegramCodeLabel') : t('auth.secureCode')}
                    </label>
                    <input
                      id="secure-code"
                      type="text"
                      inputMode={useRecoveryCode ? 'text' : 'numeric'}
                      autoComplete={useRecoveryCode ? 'off' : 'one-time-code'}
                      maxLength={useRecoveryCode ? 64 : useTelegramCode ? 7 : 6}
                      style={{ ...styles.input, letterSpacing: useRecoveryCode ? '0.08em' : '0.35em', textAlign: 'center' }}
                      value={secureCode}
                      onChange={(event) => setSecureCode(useRecoveryCode
                        ? event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 64)
                        : event.target.value.replace(/\D/g, '').slice(0, useTelegramCode ? 7 : 6))}
                    />
                  </div>
                  {!secureChallenge.secureSetupRequired && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', margin: '-0.5rem 0 1rem' }}>
                      <button
                        type="button"
                        onClick={() => { setUseRecoveryCode(!useRecoveryCode); setUseTelegramCode(false); setSecureCode(''); }}
                        style={{ padding: 0, background: 'none', border: 0, color: '#f0b44d', textDecoration: 'underline', cursor: 'pointer' }}
                      >
                        {useRecoveryCode ? t('auth.useAuthenticatorCode') : t('auth.useRecoveryCode')}
                      </button>
                      {!useRecoveryCode && (
                        <button
                          type="button"
                          disabled={telegramCodeSending}
                          onClick={async () => {
                            if (useTelegramCode) {
                              setUseTelegramCode(false);
                              setSecureCode('');
                              return;
                            }
                            setTelegramCodeSending(true);
                            setApiError(null);
                            try {
                              await api.post('/api/auth/secure/telegram-send', {
                                challengeToken: secureChallenge.challengeToken,
                              });
                              setUseTelegramCode(true);
                              setSecureCode('');
                            } catch (requestError) {
                              setApiError({ message: requestError?.message || t('auth.secureChallengeError') });
                            } finally {
                              setTelegramCodeSending(false);
                            }
                          }}
                          style={{ padding: 0, background: 'none', border: 0, color: '#f0b44d', textDecoration: 'underline', cursor: 'pointer' }}
                        >
                          {useTelegramCode
                            ? t('auth.useAuthenticatorCode')
                            : telegramCodeSending ? t('auth.telegramCodeSending') : t('auth.useTelegramCode')}
                        </button>
                      )}
                    </div>
                  )}
                  {!secureChallenge.secureSetupRequired && !useTelegramCode && (
                    <p style={{ color: '#b9a6a2', fontSize: '0.85rem', margin: '-0.25rem 0 1rem' }}>
                      {t('auth.telegramSecureFallback')}
                    </p>
                  )}
                </>
              ) : isSettingInitialPassword ? (
                <>
                  <div style={{ marginBottom: '1.2rem' }}>
                    <label htmlFor="initial-fuzz-login" style={{ display: 'block', color: '#d2c2bd', marginBottom: '0.45rem', fontSize: '0.95rem' }}>{t('auth.fuzzLoginLabel')}</label>
                    <input id="initial-fuzz-login" type="text" style={styles.input} value={initialPasswordForm.fuzzLogin} onChange={(e) => setInitialPasswordForm({ ...initialPasswordForm, fuzzLogin: e.target.value })} autoComplete="username" minLength={3} maxLength={24} pattern="[A-Za-z0-9_]{3,24}" />
                  </div>
                  <div style={{ marginBottom: '1.2rem' }}>
                    <label htmlFor="activation-code" style={{ display: 'block', color: '#d2c2bd', marginBottom: '0.45rem', fontSize: '0.95rem' }}>{t('auth.activationCode')}</label>
                    <input id="activation-code" type="text" style={styles.input} value={initialPasswordForm.activationCode} onChange={(e) => setInitialPasswordForm({ ...initialPasswordForm, activationCode: e.target.value })} autoComplete="one-time-code" />
                  </div>
                  <div style={{ marginBottom: '1.2rem' }}>
                    <label htmlFor="initial-password" style={{ display: 'block', color: '#d2c2bd', marginBottom: '0.45rem', fontSize: '0.95rem' }}>{t('auth.newPassword')}</label>
                    <input id="initial-password" type="password" style={styles.input} value={initialPasswordForm.newPassword} onChange={(e) => setInitialPasswordForm({ ...initialPasswordForm, newPassword: e.target.value })} autoComplete="new-password" />
                  </div>
                  <div style={{ marginBottom: '1.2rem' }}>
                    <label htmlFor="confirm-initial-password" style={{ display: 'block', color: '#d2c2bd', marginBottom: '0.45rem', fontSize: '0.95rem' }}>{t('auth.confirmPassword')}</label>
                    <input id="confirm-initial-password" type="password" style={styles.input} value={initialPasswordForm.confirmPassword} onChange={(e) => setInitialPasswordForm({ ...initialPasswordForm, confirmPassword: e.target.value })} autoComplete="new-password" />
                  </div>
                </>
              ) : (
                <div style={{ marginBottom: '1.2rem' }}>
                  <label htmlFor="login-password" style={{ display: 'block', color: '#d2c2bd', marginBottom: '0.45rem', fontSize: '0.95rem' }}>{t('auth.passwordPlaceholder')}</label>
                  <input id="login-password" type="password" style={styles.input} placeholder={t('auth.passwordPlaceholder')} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" />
                  <label htmlFor="remember-me" style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', marginTop: '0.8rem', color: '#c4b1ac', fontSize: '0.9rem', cursor: 'pointer' }}>
                    <input id="remember-me" type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} />
                    {t('auth.rememberMe')}
                  </label>
                </div>
              )}
              <button type="submit" style={styles.btnPrimary} disabled={loading}>
                {loading
                  ? t('auth.signingIn')
                  : secureChallenge
                    ? (secureChallenge.secureSetupRequired ? t('auth.secureEnable') : t('auth.secureVerify'))
                    : isSettingInitialPassword ? t('auth.setupPassword') : t('auth.signIn')}
              </button>
            </form>

            {secureChallenge ? (
              <>
                {secureChallenge.secureSetupRequired && !isPhone && (
                  <div style={{ marginTop: '0.9rem' }}>
                    <button
                      type="button"
                      onClick={requestMobileApproval}
                      disabled={mobileApprovalLoading || mobileApproval?.status === 'pending' || mobileApproval?.status === 'completing' || loading}
                      style={{ ...styles.btnPrimary, background: '#48201a', border: '1px solid #8a4c38' }}
                    >
                      {mobileApprovalLoading
                        ? t('common.loading')
                        : mobileApproval?.status === 'pending' || mobileApproval?.status === 'completing'
                          ? t('auth.mobileApprovalWaiting')
                          : t('auth.mobileApprovalButton')}
                    </button>
                    {mobileApproval?.status === 'pending' && (
                      <>
                        <p role="status" style={{ color: '#b9a6a2', textAlign: 'center', fontSize: '0.85rem' }}>
                          {t('auth.mobileApprovalWaiting')}
                          {mobileApproval.error ? `: ${mobileApproval.error}` : ''}
                        </p>
                        {mobileApproval.pushStatus !== 'sent' && (
                          <p role="status" style={{ color: '#f0b44d', textAlign: 'center', fontSize: '0.85rem' }}>
                            {t({
                              not_configured: 'auth.mobileApprovalPushNotConfigured',
                              not_subscribed: 'auth.mobileApprovalPushNotSubscribed',
                              failed: 'auth.mobileApprovalPushFailed',
                            }[mobileApproval.pushStatus] || 'auth.mobileApprovalPushFailed')}
                          </p>
                        )}
                      </>
                    )}
                    {['approved', 'completing'].includes(mobileApproval?.status) && (
                      <p role="status" style={{ color: '#43b581', textAlign: 'center', fontSize: '0.85rem' }}>
                        {t('auth.mobileApprovalApproved')}
                      </p>
                    )}
                    {mobileApproval?.status === 'rejected' && (
                      <p role="alert" style={{ color: '#ed5555', textAlign: 'center', fontSize: '0.85rem' }}>
                        {t('auth.mobileApprovalRejected')}
                      </p>
                    )}
                    {mobileApproval?.status === 'expired' && (
                      <p role="alert" style={{ color: '#ed5555', textAlign: 'center', fontSize: '0.85rem' }}>
                        {t('auth.mobileApprovalExpired')}
                      </p>
                    )}
                  </div>
                )}
                {isPhone && (
                  <Link to="/qr-scanner" style={{ display: 'block', marginTop: '1rem', color: '#f0b44d', textDecoration: 'underline', fontSize: '0.95rem' }}>
                    {t('auth.securePhoneScanner')}
                  </Link>
                )}
                <button type="button" onClick={() => { setSecureChallenge(null); setSecureSetupInfo(null); setSecureCode(''); }} style={{ marginTop: '1rem', padding: 0, background: 'none', border: 0, color: '#b9a6a2', textDecoration: 'underline', cursor: 'pointer' }}>
                  {t('auth.backToLogin')}
                </button>
              </>
            ) : isSettingInitialPassword ? (
              <button type="button" onClick={() => { setIsSettingInitialPassword(false); setInitialPasswordForm({ activationCode: '', fuzzLogin: '', newPassword: '', confirmPassword: '' }); setApiError(null); }} style={{ marginTop: '1rem', padding: 0, background: 'none', border: 0, color: '#b9a6a2', textDecoration: 'underline', cursor: 'pointer' }}>
                {t('auth.backToLogin')}
              </button>
            ) : <div style={{ marginTop: '1rem', fontSize: '0.85rem' }}>
            <Link to="/login-help" style={{ color: '#b9a6a2', textDecoration: 'underline' }}>{t('auth.loginHelp')}</Link>
            </div>}
            {isPhone && (
              <Link to="/qr-scanner" style={{ marginTop: '1rem', color: '#f0b44d', textDecoration: 'underline', fontSize: '0.95rem' }}>
                {t('auth.qrScannerLink')}
              </Link>
            )}
          </div>

          {!isPhone && <div style={styles.qrSide}>
              <h3 style={styles.title}>{t('auth.qrTitle')}</h3>
              <QRBoundary>
                <div style={styles.qrBox}>
                  {qrStatus === 'pending' && qrUrl && !showSuccessOverlay && (
                    <QRCodeSVG value={qrUrl} size={isDesktopApp ? 160 : 200} />
                  )}
                  {qrStatus === 'initializing' && !showSuccessOverlay && (
                    <div style={{ width: isDesktopApp ? 160 : 200, height: isDesktopApp ? 160 : 200, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#241411' }}>
                      <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: '2rem' }} />
                    </div>
                  )}
                  {(qrStatus === 'error' || qrStatus === 'expired' || qrStatus === 'rejected') && !showSuccessOverlay && (
                    <div style={{ width: isDesktopApp ? 160 : 200, height: isDesktopApp ? 160 : 200, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8a1200', fontSize: '0.95rem', textAlign: 'center', padding: '1rem', boxSizing: 'border-box' }}>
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
          </div>}

        </div>

        <div style={styles.footer}>
          <span>{t('auth.noAccount')}</span>
          <Link to="/register" style={{ color: '#d66b55', fontWeight: '600', textDecoration: 'underline' }}>{t('auth.createAccount')}</Link>
        </div>
      </div>
      {recoveryCodes.length > 0 && (
        <div role="dialog" aria-modal="true" aria-labelledby="recovery-codes-title" style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.72)', display: 'grid', placeItems: 'center', padding: '1rem' }}>
          <section style={{ width: 'min(100%, 440px)', background: '#1d110e', border: '1px solid #593026', borderRadius: 10, padding: '1.5rem', color: '#f5eeee' }}>
            <h2 id="recovery-codes-title" style={{ color: '#f0b44d', fontSize: '1.1rem' }}>{t('auth.recoveryCodesTitle')}</h2>
            <p style={{ color: '#b9a6a2' }}>{t('auth.recoveryCodesDescription')}</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.5rem', padding: '1rem', background: '#100b0a', borderRadius: 6 }}>
              {recoveryCodes.map((code) => <code key={code} style={{ textAlign: 'center', color: '#f0b44d' }}>{code}</code>)}
            </div>
            <button type="button" onClick={() => { setRecoveryCodes([]); navigate(returnFrom, { replace: true }); }} style={{ ...styles.btnPrimary, marginTop: '1rem' }}>
              {t('auth.recoveryCodesSaved')}
            </button>
          </section>
        </div>
      )}
    </div>
  );
}