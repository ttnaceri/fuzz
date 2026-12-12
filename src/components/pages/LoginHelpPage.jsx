import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';

const cardStyle = {
  width: '100%',
  maxWidth: 440,
  padding: '1.2rem',
  border: '1px solid #48201a',
  borderRadius: 8,
  background: '#1d110e',
  boxSizing: 'border-box',
};

const inputStyle = {
  width: '100%',
  padding: '0.75rem',
  background: '#100b0a',
  border: '1px solid #593026',
  borderRadius: 5,
  color: '#f5eeee',
  boxSizing: 'border-box',
};

const primaryButtonStyle = {
  width: '100%',
  padding: '0.75rem',
  border: 0,
  borderRadius: 5,
  background: '#8a1200',
  color: '#fff',
  fontWeight: 700,
  cursor: 'pointer',
};

const FUZZ_LOGIN_PATTERN = /^[a-zA-Z0-9_]{3,24}$/;

export default function LoginHelpPage() {
  const { t } = useLanguage();
  const { setSession } = useAuth();
  const { success, error: toastError } = useToast();
  const navigate = useNavigate();
  const [step, setStep] = useState('options');
  const [purpose, setPurpose] = useState('username');
  const [details, setDetails] = useState(['']);
  const [knownPassword, setKnownPassword] = useState('');
  const [requestToken, setRequestToken] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fuzzLogin, setFuzzLogin] = useState('');
  const [telegramId, setTelegramId] = useState('');
  const [secureSetup, setSecureSetup] = useState(null);
  const [secureSetupInfo, setSecureSetupInfo] = useState(null);
  const [newFuzzLogin, setNewFuzzLogin] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [hackedIdentifier, setHackedIdentifier] = useState('');
  const [telegramContact, setTelegramContact] = useState('');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');

  const showError = (error) => {
    let message = error?.message || t('common.error');
    if (error?.status === 401 && ['secure-code', 'secure-setup'].includes(step)) message = t('auth.secureCodeInvalid');
    else if (error?.status === 429 && step === 'secure-telegram') message = t('auth.secureResetRateLimited');
    else if (error?.status === 503 && step === 'secure-telegram') message = t('auth.secureResetDeliveryError');
    else if (error?.status === 410) message = t('auth.secureCodeExpired');
    toastError(message);
  };

  const requestAccountHelp = async (event) => {
    event.preventDefault();
    setLoading(true);
    setStatus('');
    try {
      const result = await api.post('/api/auth/account-help/start', {
        purpose,
        details: details.map((value) => value.trim()).filter(Boolean),
        knownPassword,
      });
      if (result.needsMoreDetails) {
        setStatus(t('auth.loginHelpMoreDetails'));
        if (details.filter((value) => value.trim()).length === details.length && details.length < 5) {
          setDetails([...details, '']);
        }
        return;
      }
      setRequestToken(result.requestToken || '');
      setStatus(t('auth.codeSentGeneric'));
      setCode('');
      setStep('account-code');
    } catch (error) {
      showError(error);
    } finally {
      setLoading(false);
    }
  };

  const completeAccountHelp = async (event) => {
    event.preventDefault();
    if (purpose === 'password') {
      if (newPassword !== confirmPassword) {
        showError(new Error(t('auth.passwordMismatch')));
        return;
      }
      if (!/^(?=.*[a-z])(?=.*\d).{10,}$/i.test(newPassword)) {
        showError(new Error(t('security.passwordMin')));
        return;
      }
    }
    setLoading(true);
    try {
      const result = await api.post('/api/auth/account-help/complete', {
        requestToken,
        code,
        ...(purpose === 'password' ? { newPassword } : {}),
      });
      if (purpose === 'password') {
        setStatus(t('auth.passwordResetSuccess'));
        setStep('done');
      } else {
        setFuzzLogin(result.fuzzLogin || '');
        setStep('username-result');
      }
    } catch (error) {
      showError(error);
    } finally {
      setLoading(false);
    }
  };

  const requestSecureReset = async (event) => {
    event.preventDefault();
    setLoading(true);
    setStatus('');
    try {
      const result = await api.post('/api/auth/secure-reset/start', { telegramId });
      setRequestToken(result.requestToken || '');
      setStatus(t('auth.codeSentGeneric'));
      setCode('');
      setStep('secure-code');
    } catch (error) {
      showError(error);
    } finally {
      setLoading(false);
    }
  };

  const verifySecureReset = async (event) => {
    event.preventDefault();
    setLoading(true);
    try {
      const result = await api.post('/api/auth/secure-reset/verify', { requestToken, code });
      if (!result?.secureSetupRequired || !result?.setupToken || !result?.user) {
        throw new Error(t('auth.secureChallengeError'));
      }
      const setupInfo = await api.post('/api/auth/secure/setup-info', { setupToken: result.setupToken });
      setSecureSetup(result);
      setSecureSetupInfo(setupInfo);
      setNewFuzzLogin(result.user.fuzz_login || '');
      setCode('');
      setStep('secure-setup');
    } catch (error) {
      showError(error);
    } finally {
      setLoading(false);
    }
  };

  const completeSecureReset = async (event) => {
    event.preventDefault();
    if (!secureSetup?.user?.fuzz_login && !FUZZ_LOGIN_PATTERN.test(newFuzzLogin.trim())) {
      showError(new Error(t('auth.fuzzLoginFormat')));
      return;
    }
    setLoading(true);
    try {
      const result = await api.post('/api/auth/secure/enroll', {
        setupToken: secureSetup.setupToken,
        code,
        ...(!secureSetup.user.fuzz_login ? { fuzzLogin: newFuzzLogin.trim() } : {}),
      });
      if (!result?.token || !result?.user) throw new Error(t('auth.secureChallengeError'));
      setSession(result.user, result.token, result.mode || 'my_device');
      success(t('auth.loginSuccess'));
      if (result.recoveryCodes?.length) {
        setRecoveryCodes(result.recoveryCodes);
      } else {
        navigate('/', { replace: true });
      }
    } catch (error) {
      showError(error);
    } finally {
      setLoading(false);
    }
  };

  const submitHackedReport = async (event) => {
    event.preventDefault();
    setLoading(true);
    try {
      const result = await api.post('/api/auth/account-help/report', {
        identifier: hackedIdentifier.trim(),
        telegramContact: telegramContact.trim(),
      });
      setStatus(t('auth.loginHelpHackedSent'));
      setStep('done');
    } catch (error) {
      showError(error);
    } finally {
      setLoading(false);
    }
  };

  const renderAccountForm = () => (
    <form onSubmit={requestAccountHelp}>
      <p style={{ color: '#b9a6a2', lineHeight: 1.5 }}>{t('auth.loginHelpAccountDetails')}</p>
      {status && <p role="status" style={{ color: '#f0b44d' }}>{status}</p>}
      <p style={{ color: '#d2c2bd', marginBottom: '0.5rem' }}>{t('auth.loginHelpPurpose')}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', marginBottom: '1rem' }}>
        <label><input type="radio" checked={purpose === 'username'} onChange={() => setPurpose('username')} /> {t('auth.loginHelpUsername')}</label>
        <label><input type="radio" checked={purpose === 'password'} onChange={() => setPurpose('password')} /> {t('auth.loginHelpPassword')}</label>
      </div>
      {details.map((value, index) => (
        <div key={index} style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.65rem' }}>
          <input
            aria-label={`${t('auth.loginHelpAccountDetails')} ${index + 1}`}
            style={inputStyle}
            value={value}
            maxLength={254}
            onChange={(event) => setDetails(details.map((item, itemIndex) => itemIndex === index ? event.target.value : item))}
            required={index === 0}
          />
          {details.length > 1 && (
            <button type="button" onClick={() => setDetails(details.filter((_, itemIndex) => itemIndex !== index))} aria-label={t('common.delete')}>
              ×
            </button>
          )}
        </div>
      ))}
      {details.length < 5 && (
        <button type="button" onClick={() => setDetails([...details, ''])} style={{ margin: '0 0 1rem', padding: 0, border: 0, background: 'none', color: '#f0b44d', cursor: 'pointer' }}>
          + {t('auth.loginHelpAddDetail')}
        </button>
      )}
      <label htmlFor="known-password" className="form-label">{t('auth.loginHelpKnownPassword')}</label>
      <input id="known-password" type="password" autoComplete="current-password" value={knownPassword} onChange={(event) => setKnownPassword(event.target.value)} style={{ ...inputStyle, marginBottom: '1rem' }} />
      <button type="submit" disabled={loading} style={primaryButtonStyle}>
        {loading ? t('common.loading') : t('auth.loginHelpSend')}
      </button>
    </form>
  );

  const renderCodeForm = (onSubmit, secure = false) => (
    <form onSubmit={onSubmit}>
      <p role="status" style={{ color: '#b9a6a2', lineHeight: 1.5 }}>{status}</p>
      {purpose === 'password' && !secure && (
        <>
          <label htmlFor="help-new-password" className="form-label">{t('auth.loginHelpPasswordNew')}</label>
          <input id="help-new-password" type="password" autoComplete="new-password" minLength={10} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} style={{ ...inputStyle, marginBottom: '0.75rem' }} required />
          <label htmlFor="help-confirm-password" className="form-label">{t('auth.confirmPassword')}</label>
          <input id="help-confirm-password" type="password" autoComplete="new-password" minLength={10} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} style={{ ...inputStyle, marginBottom: '0.75rem' }} required />
        </>
      )}
      <label htmlFor={secure ? 'secure-reset-code' : 'account-help-code'} className="form-label">
        {t('auth.loginHelpCode')}
      </label>
      <input
        id={secure ? 'secure-reset-code' : 'account-help-code'}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={5}
        value={code}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 5))}
        style={{ ...inputStyle, marginBottom: '1rem', textAlign: 'center', letterSpacing: '0.4rem' }}
        required
      />
      <button type="submit" disabled={loading || code.length !== 5} style={primaryButtonStyle}>
        {loading ? t('common.loading') : t('auth.verifyCode')}
      </button>
    </form>
  );

  return (
    <div style={{ minHeight: '100vh', display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '0.75rem 1rem', boxSizing: 'border-box' }}>
      <section style={cardStyle}>
        <h2 style={{ color: '#f0b44d', textAlign: 'center', marginTop: 0 }}>{t('auth.loginHelpTitle')}</h2>
        {step === 'options' && (
          <div style={{ display: 'grid', gap: '0.75rem' }}>
            <button type="button" style={primaryButtonStyle} onClick={() => setStep('account')}>{t('auth.loginHelpForgotAccount')}</button>
            <button type="button" style={primaryButtonStyle} onClick={() => setStep('secure-telegram')}>{t('auth.loginHelpResetSecure')}</button>
            <button type="button" style={primaryButtonStyle} onClick={() => setStep('hacked')}>{t('auth.loginHelpHacked')}</button>
          </div>
        )}
        {step === 'account' && renderAccountForm()}
        {step === 'account-code' && renderCodeForm(completeAccountHelp)}
        {step === 'username-result' && (
          <div role="status" style={{ textAlign: 'center', color: '#d2c2bd' }}>
            <p>{t('auth.recoveredUsername')}</p>
            <strong style={{ color: '#f0b44d', fontSize: '1rem' }}>{fuzzLogin || t('auth.loginHelpNoFuzzLogin')}</strong>
          </div>
        )}
        {step === 'secure-telegram' && (
          <form onSubmit={requestSecureReset}>
            <p style={{ color: '#b9a6a2', lineHeight: 1.5 }}>{t('auth.loginHelpSecureResetInfo')}</p>
            <label htmlFor="secure-reset-telegram" className="form-label">{t('auth.loginHelpTelegramId')}</label>
            <input id="secure-reset-telegram" inputMode="numeric" value={telegramId} onChange={(event) => setTelegramId(event.target.value.replace(/\D/g, '').slice(0, 15))} style={{ ...inputStyle, marginBottom: '1rem' }} required />
            <button type="submit" disabled={loading || telegramId.length < 6} style={primaryButtonStyle}>{loading ? t('common.loading') : t('auth.loginHelpSend')}</button>
          </form>
        )}
        {step === 'secure-code' && renderCodeForm(verifySecureReset, true)}
        {step === 'secure-setup' && secureSetup && (
          <form onSubmit={completeSecureReset}>
            <p style={{ color: '#b9a6a2', lineHeight: 1.5 }}>{t('auth.secureSetupInfo')}</p>
            {secureSetupInfo && (
              <div style={{ display: 'grid', justifyItems: 'center', gap: '0.75rem', margin: '1rem 0' }}>
                <div style={{ padding: '0.75rem', background: '#fff', borderRadius: 8 }}>
                  <QRCodeSVG
                    value={`otpauth://totp/Fuzz:${encodeURIComponent(secureSetupInfo.username)}?secret=${secureSetupInfo.secret}&issuer=Fuzz&algorithm=SHA1&digits=6&period=30`}
                    size={180}
                  />
                </div>
                <code style={{ color: '#f0b44d', wordBreak: 'break-all', textAlign: 'center' }}>{secureSetupInfo.secret}</code>
              </div>
            )}
            {!secureSetup.user.fuzz_login && (
              <>
                <label htmlFor="secure-reset-fuzz-login" className="form-label">{t('auth.fuzzLoginLabel')}</label>
                <input
                  id="secure-reset-fuzz-login"
                  value={newFuzzLogin}
                  onChange={(event) => setNewFuzzLogin(event.target.value)}
                  autoComplete="username"
                  minLength={3}
                  maxLength={24}
                  pattern="[A-Za-z0-9_]{3,24}"
                  required
                  style={{ ...inputStyle, marginBottom: '0.5rem' }}
                />
                <small style={{ display: 'block', marginBottom: '1rem', color: '#b9a6a2' }}>{t('auth.fuzzLoginFormat')}</small>
              </>
            )}
            <label htmlFor="secure-reset-new-code" className="form-label">{t('auth.secureCode')}</label>
            <input
              id="secure-reset-new-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              style={{ ...inputStyle, marginBottom: '1rem', textAlign: 'center', letterSpacing: '0.4rem' }}
              required
            />
            <button type="submit" disabled={loading || code.length !== 6} style={primaryButtonStyle}>
              {loading ? t('common.loading') : t('auth.secureEnable')}
            </button>
          </form>
        )}
        {step === 'hacked' && (
          <form onSubmit={submitHackedReport}>
            <label htmlFor="hacked-identifier" className="form-label">{t('auth.loginHelpHackedContact')}</label>
            <input id="hacked-identifier" value={hackedIdentifier} onChange={(event) => setHackedIdentifier(event.target.value)} maxLength={254} style={{ ...inputStyle, marginBottom: '1rem' }} required />
            <label htmlFor="hacked-telegram" className="form-label">{t('auth.loginHelpTelegramContact')}</label>
            <input id="hacked-telegram" value={telegramContact} onChange={(event) => setTelegramContact(event.target.value)} maxLength={33} style={{ ...inputStyle, marginBottom: '1rem' }} required />
            <button type="submit" disabled={loading} style={primaryButtonStyle}>{loading ? t('common.loading') : t('auth.loginHelpSend')}</button>
          </form>
        )}
        {step === 'done' && <p role="status" style={{ color: '#b9a6a2', textAlign: 'center' }}>{status}</p>}
        {step !== 'options' && (
          <button type="button" onClick={() => { setStep('options'); setStatus(''); }} style={{ marginTop: '1rem', padding: 0, border: 0, background: 'none', color: '#b9a6a2', textDecoration: 'underline', cursor: 'pointer' }}>{t('common.back')}</button>
        )}
        <div style={{ textAlign: 'center', marginTop: '1.5rem', fontSize: '0.85rem' }}>
          <Link to="/login" style={{ color: '#b9a6a2', textDecoration: 'underline' }}>{t('auth.backToLogin')}</Link>
        </div>
      </section>
      {recoveryCodes.length > 0 && (
        <div role="dialog" aria-modal="true" aria-labelledby="secure-reset-recovery-codes-title" style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.72)', display: 'grid', placeItems: 'center', padding: '1rem' }}>
          <section style={{ width: 'min(100%, 440px)', background: '#1d110e', border: '1px solid #593026', borderRadius: 10, padding: '1.5rem', color: '#f5eeee' }}>
            <h2 id="secure-reset-recovery-codes-title" style={{ color: '#f0b44d', fontSize: '1.1rem' }}>{t('auth.recoveryCodesTitle')}</h2>
            <p style={{ color: '#b9a6a2' }}>{t('auth.recoveryCodesDescription')}</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.5rem', padding: '1rem', background: '#100b0a', borderRadius: 6 }}>
              {recoveryCodes.map((recoveryCode) => <code key={recoveryCode} style={{ textAlign: 'center', color: '#f0b44d' }}>{recoveryCode}</code>)}
            </div>
            <button type="button" onClick={() => { setRecoveryCodes([]); navigate('/', { replace: true }); }} style={{ ...primaryButtonStyle, marginTop: '1rem' }}>
              {t('auth.recoveryCodesSaved')}
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
