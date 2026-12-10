import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';

export default function ResetPasswordPage() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [requested, setRequested] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleRequestCode = async (event) => {
    event.preventDefault();
    setLoading(true);
    try {
      await api.post('/api/auth/reset/start', { identifier: identifier.trim() });
      setRequested(true);
    } catch (requestError) {
      toastError(requestError?.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (event) => {
    event.preventDefault();
    if (password !== confirmPassword) {
      toastError(t('auth.passwordMismatch'));
      return;
    }
    if (!/^(?=.*[a-z])(?=.*\d).{10,}$/i.test(password)) {
      toastError(t('security.passwordMin'));
      return;
    }

    setLoading(true);
    try {
      await api.post('/api/auth/reset/code/complete', {
        identifier: identifier.trim(),
        code,
        newPassword: password,
      });
      success(t('auth.passwordResetSuccess'));
      navigate('/login', { replace: true });
    } catch (requestError) {
      toastError(requestError?.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  const inputStyle = {
    width: '100%',
    padding: '0.8rem',
    backgroundColor: '#100b0a',
    border: '1px solid #48201a',
    color: '#fff',
    borderRadius: '4px',
    boxSizing: 'border-box',
  };

  return (
    <div style={{ minHeight: 'calc(100vh - 64px)', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#100b0a', padding: '2rem 1rem' }}>
      <div style={{ backgroundColor: '#241411', padding: '2rem', borderRadius: '8px', width: '100%', maxWidth: '420px', border: '1px solid #48201a' }}>
        <h2 style={{ color: '#f5eeee', textAlign: 'center', marginBottom: '1rem' }}>{t('auth.passwordRecoveryTitle')}</h2>
        <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1.5rem', textAlign: 'center' }}>
          {t('auth.passwordRecoveryDescription')}
        </p>
        {!requested ? (
          <form onSubmit={handleRequestCode}>
            <label htmlFor="recovery-identifier" className="form-label">{t('auth.recoveryIdentifier')}</label>
            <input
              id="recovery-identifier"
              type="text"
              autoComplete="username"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              style={{ ...inputStyle, marginBottom: '1rem' }}
              maxLength={254}
              required
            />
            <button type="submit" disabled={loading} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#8a1200', color: '#fff', border: 'none', borderRadius: '4px', cursor: loading ? 'wait' : 'pointer', fontWeight: 'bold' }}>
              {loading ? t('common.loading') : t('auth.sendRecoveryCode')}
            </button>
          </form>
        ) : (
          <>
            <p role="status" style={{ color: '#b9a6a2', textAlign: 'center' }}>{t('auth.codeSentGeneric')}</p>
            <form onSubmit={handleResetPassword}>
              <label htmlFor="recovery-code" className="form-label">{t('auth.recoveryCode')}</label>
              <input
                id="recovery-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 5))}
                style={{ ...inputStyle, marginBottom: '1rem', textAlign: 'center', letterSpacing: '0.4rem' }}
                maxLength={5}
                required
              />
              <label htmlFor="recovery-new-password" className="form-label">{t('auth.newPassword')}</label>
              <input
                id="recovery-new-password"
                type="password"
                autoComplete="new-password"
                minLength={10}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                style={{ ...inputStyle, marginBottom: '1rem' }}
                required
              />
              <label htmlFor="recovery-confirm-password" className="form-label">{t('auth.confirmPassword')}</label>
              <input
                id="recovery-confirm-password"
                type="password"
                autoComplete="new-password"
                minLength={10}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                style={{ ...inputStyle, marginBottom: '1rem' }}
                required
              />
              <button type="submit" disabled={loading || code.length !== 5} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#8a1200', color: '#fff', border: 'none', borderRadius: '4px', cursor: loading ? 'wait' : 'pointer', fontWeight: 'bold' }}>
                {loading ? t('common.loading') : t('auth.resetPassword')}
              </button>
            </form>
          </>
        )}
        <div style={{ textAlign: 'center', marginTop: '1.5rem', fontSize: '0.85rem' }}>
          <Link to="/login" style={{ color: '#b9a6a2', textDecoration: 'underline' }}>{t('auth.backToLogin')}</Link>
        </div>
      </div>
    </div>
  );
}
