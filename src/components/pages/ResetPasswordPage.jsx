import { useState } from 'react';
import { Link } from 'react-router-dom';
import useToast from '../hooks/useToast.js';
import { api } from '../services/api.js';

export default function ResetPasswordPage() {
  const [identifier, setIdentifier] = useState('');
  const [loading, setLoading] = useState(false);
  const [requested, setRequested] = useState(false);
  const { success, error: toastError } = useToast();

  const handleSubmit = async (event) => {
    event.preventDefault();
    setLoading(true);
    try {
      await api.post('/api/auth/reset/start', { identifier: identifier.trim() });
      setRequested(true);
      success('Agar akkaunt topilsa, Telegram bot orqali tiklash havolasi yuboriladi.');
    } catch (requestError) {
      toastError(requestError?.message || 'Xato');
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
        <h2 style={{ color: '#f5eeee', textAlign: 'center', marginBottom: '1rem' }}>Parolni tiklash</h2>
        <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1.5rem', textAlign: 'center' }}>
          Fuzz ID yoki username kiriting. Tiklash havolasi akkauntga bog‘langan Telegram botga yuboriladi.
        </p>
        {requested ? (
          <p role="status" style={{ color: '#b9a6a2', textAlign: 'center' }}>
            Agar ma’lumotlar akkauntga mos kelsa, Telegram orqali havola yuboriladi. Havola 5 daqiqa amal qiladi.
          </p>
        ) : (
          <form onSubmit={handleSubmit}>
            <label htmlFor="recovery-identifier" className="form-label">Fuzz ID yoki username</label>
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
              {loading ? 'Yuborilmoqda...' : 'Tiklash havolasini yuborish'}
            </button>
          </form>
        )}
        <div style={{ textAlign: 'center', marginTop: '1.5rem', fontSize: '0.85rem' }}>
          <Link to="/login" style={{ color: '#b9a6a2', textDecoration: 'underline' }}>Kirish sahifasiga qaytish</Link>
        </div>
      </div>
    </div>
  );
}
