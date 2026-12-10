import { useState } from 'react';
import { Link } from 'react-router-dom';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';

export default function UsernameRecoveryPage() {
  const { t } = useLanguage();
  const { error: toastError } = useToast();
  const [telegramId, setTelegramId] = useState('');
  const [code, setCode] = useState('');
  const [requested, setRequested] = useState(false);
  const [username, setUsername] = useState('');
  const [loading, setLoading] = useState(false);

  const handleRequestCode = async (event) => {
    event.preventDefault();
    setLoading(true);
    try {
      await api.post('/api/auth/username-recovery/start', { telegramId });
      setRequested(true);
    } catch (requestError) {
      toastError(requestError?.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async (event) => {
    event.preventDefault();
    setLoading(true);
    try {
      const result = await api.post('/api/auth/username-recovery/verify', { telegramId, code });
      setUsername(result.username);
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
        <h2 style={{ color: '#f5eeee', textAlign: 'center', marginBottom: '1rem' }}>{t('auth.usernameRecoveryTitle')}</h2>
        <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1.5rem', textAlign: 'center' }}>
          {t('auth.usernameRecoveryDescription')}
        </p>
        {username ? (
          <div role="status" style={{ textAlign: 'center', color: '#b9a6a2' }}>
            <p>{t('auth.recoveredUsername')}</p>
            <strong style={{ color: '#f0b44d', fontSize: '1.2rem' }}>{username}</strong>
          </div>
        ) : !requested ? (
          <form onSubmit={handleRequestCode}>
            <label htmlFor="username-recovery-telegram" className="form-label">{t('auth.telegramIdLabel')}</label>
            <input
              id="username-recovery-telegram"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={telegramId}
              onChange={(event) => setTelegramId(event.target.value.replace(/\D/g, '').slice(0, 15))}
              style={{ ...inputStyle, marginBottom: '1rem' }}
              maxLength={15}
              required
            />
            <button type="submit" disabled={loading || telegramId.length < 6} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#8a1200', color: '#fff', border: 'none', borderRadius: '4px', cursor: loading ? 'wait' : 'pointer', fontWeight: 'bold' }}>
              {loading ? t('common.loading') : t('auth.sendVerificationCode')}
            </button>
          </form>
        ) : (
          <>
            <p role="status" style={{ color: '#b9a6a2', textAlign: 'center' }}>{t('auth.codeSentGeneric')}</p>
            <form onSubmit={handleVerifyCode}>
              <label htmlFor="username-recovery-code" className="form-label">{t('auth.verificationCode')}</label>
              <input
                id="username-recovery-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 7))}
                style={{ ...inputStyle, marginBottom: '1rem', textAlign: 'center', letterSpacing: '0.4rem' }}
                maxLength={7}
                required
              />
              <button type="submit" disabled={loading || code.length !== 7} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#8a1200', color: '#fff', border: 'none', borderRadius: '4px', cursor: loading ? 'wait' : 'pointer', fontWeight: 'bold' }}>
                {loading ? t('common.loading') : t('auth.verifyCode')}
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
