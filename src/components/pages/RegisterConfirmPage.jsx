import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';

export default function RegisterConfirmPage() {
  const { t } = useLanguage();
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [phase, setPhase] = useState('confirming');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let active = true;
    if (!token) {
      setErrorMessage(t('auth.registerConfirmInvalid'));
      setPhase('error');
      return () => { active = false; };
    }

    api.post('/api/auth/register/confirm', { token })
      .then(() => {
        if (active) setPhase('success');
      })
      .catch((error) => {
        if (!active) return;
        setErrorMessage(error?.message || t('auth.registerConfirmFailed'));
        setPhase('error');
      });

    return () => { active = false; };
  }, [token, t]);

  const message = phase === 'confirming'
    ? t('common.loading')
    : phase === 'success'
      ? t('auth.registerConfirmed')
      : errorMessage;
  return (
    <main style={{ minHeight: '100vh', backgroundColor: '#100b0a', display: 'grid', placeItems: 'center', padding: '2rem', color: '#f5eeee', textAlign: 'center' }}>
      <p role={phase === 'error' ? 'alert' : 'status'}>{message}</p>
    </main>
  );
}
