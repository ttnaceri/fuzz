import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';

export default function RegisterConfirmPage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [phase, setPhase] = useState('confirming');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let active = true;
    if (!token) {
      setErrorMessage('Tasdiqlash havolasi noto‘g‘ri');
      setPhase('error');
      return () => { active = false; };
    }

    api.post('/api/auth/register/confirm', { token })
      .then(() => {
        if (active) setPhase('success');
      })
      .catch((error) => {
        if (!active) return;
        setErrorMessage(error?.message || 'Havola eskirgan yoki ishlatilgan');
        setPhase('error');
      });

    return () => { active = false; };
  }, [token]);

  return (
    <main style={{ minHeight: '100vh', backgroundColor: '#100b0a', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem', color: '#f5eeee', textAlign: 'center' }}>
      {phase === 'confirming' && (
        <>
          <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: '2.5rem', color: '#f0b44d' }} aria-hidden="true" />
          <p style={{ marginTop: '1rem', color: '#b9a6a2' }}>Telegram akkaunti tasdiqlanmoqda…</p>
        </>
      )}
      {phase === 'success' && (
        <>
          <i className="fa-solid fa-circle-check" style={{ fontSize: '3rem', color: '#43b581' }} aria-hidden="true" />
          <h1>Tasdiqlandi</h1>
          <p style={{ color: '#b9a6a2', maxWidth: 360 }}>Ro‘yxatdan o‘tish sahifasiga qayting. Davom etish uchun Fuzz Secure sozlamasini yakunlang.</p>
          <Link to="/register" className="btn btn-primary" style={{ marginTop: '1rem' }}>Ro‘yxatdan o‘tishni davom ettirish</Link>
        </>
      )}
      {phase === 'error' && (
        <>
          <i className="fa-solid fa-triangle-exclamation" style={{ fontSize: '3rem', color: '#ed5555' }} aria-hidden="true" />
          <h1>Tasdiqlash amalga oshmadi</h1>
          <p role="alert" style={{ color: '#b9a6a2', maxWidth: 360 }}>{errorMessage}</p>
          <Link to="/register" className="btn btn-secondary" style={{ marginTop: '1rem' }}>Qaytadan boshlash</Link>
        </>
      )}
    </main>
  );
}
