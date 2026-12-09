import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import useToast from '../hooks/useToast.js';
import { api } from '../services/api.js';

export default function ChangePasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const resetToken = params.get('token') || '';

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!resetToken) {
      toastError('Tiklash havolasi noto‘g‘ri yoki muddati tugagan');
      return;
    }
    if (password !== confirm) {
      toastError('Parollar mos kelmadi');
      return;
    }
    if (!/^(?=.*[a-z])(?=.*\d).{10,}$/i.test(password)) {
      toastError('Parol kamida 10 belgi bo‘lib, harf va raqamni o‘z ichiga olishi kerak');
      return;
    }

    setLoading(true);
    try {
      await api.post('/api/auth/reset/complete', { resetToken, newPassword: password });
      success('Parol yangilandi. Qaytadan tizimga kiring.');
      navigate('/login', { replace: true });
    } catch (requestError) {
      toastError(requestError?.message || 'Tiklash havolasi noto‘g‘ri, muddati tugagan yoki ishlatilgan');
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
        <h2 style={{ color: '#f5eeee', textAlign: 'center', marginBottom: '1rem' }}>Yangi parol</h2>
        <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1.5rem', textAlign: 'center' }}>
          Parol kamida 10 belgi bo‘lib, harf va raqamni o‘z ichiga olishi kerak.
        </p>
        <form onSubmit={handleSubmit}>
          <label htmlFor="reset-new-password" className="form-label">Yangi parol</label>
          <input
            id="reset-new-password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            style={{ ...inputStyle, marginBottom: '1rem' }}
            required
          />
          <label htmlFor="reset-confirm-password" className="form-label">Yangi parolni tasdiqlang</label>
          <input
            id="reset-confirm-password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            style={{ ...inputStyle, marginBottom: '1.5rem' }}
            required
          />
          <button type="submit" disabled={loading || !resetToken} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#8a1200', color: '#fff', border: 'none', borderRadius: '4px', cursor: loading ? 'wait' : 'pointer', fontWeight: 'bold' }}>
            {loading ? 'Yangilanmoqda...' : 'Parolni yangilash'}
          </button>
        </form>
      </div>
    </div>
  );
}
