import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';

const FUZZ_LOGIN_PATTERN = /^[a-zA-Z0-9_]{3,24}$/;

export default function ChooseFuzzLoginPage() {
  const { user, refreshUser } = useAuth();
  const { success, error: toastError } = useToast();
  const { t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const [fuzzLogin, setFuzzLogin] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const value = fuzzLogin.trim();
    if (!FUZZ_LOGIN_PATTERN.test(value)) {
      toastError(t('auth.fuzzLoginFormat'));
      return;
    }

    setLoading(true);
    try {
      await api.post('/api/auth/fuzz-login', { fuzzLogin: value });
      await refreshUser();
      success(t('auth.fuzzLoginSaved'));
      navigate(location.state?.from || '/', { replace: true });
    } catch (submitError) {
      if (submitError?.status === 401) {
        toastError(t('auth.fuzzLoginSessionExpired'));
        navigate('/login', { replace: true, state: { from: '/choose-fuzz-login' } });
        return;
      }
      toastError(submitError?.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '0.75rem 1rem', boxSizing: 'border-box' }}>
      <section style={{ width: '100%', maxWidth: 440, padding: '1.25rem', background: '#241411', border: '1px solid #48201a', borderRadius: 8, boxSizing: 'border-box' }}>
        <h1 style={{ color: '#f0b44d', textAlign: 'center' }}>{t('auth.chooseFuzzLoginTitle')}</h1>
        <p style={{ color: '#b9a6a2', lineHeight: 1.6 }}>{t('auth.chooseFuzzLoginDescription')}</p>
        <form onSubmit={submit}>
          <label htmlFor="fuzz-login-choice" className="form-label">{t('auth.fuzzLoginLabel')}</label>
          <input
            id="fuzz-login-choice"
            value={fuzzLogin}
            onChange={(event) => setFuzzLogin(event.target.value)}
            autoComplete="username"
            minLength={3}
            maxLength={24}
            pattern="[A-Za-z0-9_]{3,24}"
            required
            style={{ width: '100%', boxSizing: 'border-box', padding: '0.8rem', color: '#fff', background: '#100b0a', border: '1px solid #48201a', borderRadius: 4 }}
          />
          <small style={{ display: 'block', margin: '0.6rem 0 1rem', color: '#b9a6a2' }}>{t('auth.fuzzLoginFormat')}</small>
          <button type="submit" disabled={loading} style={{ width: '100%', padding: '0.8rem', color: '#fff', background: '#8a1200', border: 0, borderRadius: 4, fontWeight: 'bold' }}>
            {loading ? t('common.loading') : t('auth.saveFuzzLogin')}
          </button>
        </form>
      </section>
    </div>
  );
}
