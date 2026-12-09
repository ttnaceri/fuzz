import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import useToast from '../hooks/useToast.js';
import useAuth from '../hooks/useAuth.js';
import { api } from '../services/api.js';

const SESSION_STORAGE_KEY = 'fuzz_registration_session';

export default function RegisterTelegramPage() {
  const { success, error: toastError } = useToast();
  const { setSession } = useAuth();
  const [sessionToken, setSessionToken] = useState(() => sessionStorage.getItem(SESSION_STORAGE_KEY) || '');
  const [step, setStep] = useState(() => (sessionStorage.getItem(SESSION_STORAGE_KEY) ? 2 : 1));
  const [telegramId, setTelegramId] = useState('');
  const [startBotUrl, setStartBotUrl] = useState('');
  const [telegramMessageSent, setTelegramMessageSent] = useState(false);
  const [secureSecret, setSecureSecret] = useState('');
  const [form, setForm] = useState({
    username: '',
    email: '',
    confirmEmail: '',
    password: '',
    confirmPassword: '',
    secureCode: '',
  });
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadSecureSetup = useCallback(async (token) => {
    try {
      const result = await api.post('/api/auth/register/secure-info', { sessionToken: token });
      setSecureSecret(result.secret);
    } catch (error) {
      setErrorMsg(error?.message || 'Fuzz Secure ma’lumotini olib bo‘lmadi');
    }
  }, []);

  useEffect(() => {
    if (!sessionToken || step !== 2) return undefined;
    let active = true;
    const checkStatus = async () => {
      try {
        const status = await api.get('/api/auth/register/status', { params: { sessionToken } });
        if (!active || !status.verified) return;
        setStep(3);
        setErrorMsg('');
        await loadSecureSetup(sessionToken);
      } catch (error) {
        if (!active) return;
        if (error?.status === 410) {
          sessionStorage.removeItem(SESSION_STORAGE_KEY);
          setSessionToken('');
          setStep(1);
          setErrorMsg('Tasdiqlash sessiyasi tugadi. Qaytadan boshlang.');
        }
      }
    };
    checkStatus();
    const timer = window.setInterval(checkStatus, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sessionToken, step, loadSecureSetup]);

  const handleSendLink = async (event) => {
    event.preventDefault();
    setErrorMsg('');
    const cleanTelegramId = telegramId.replace(/\D/g, '');
    if (!/^\d{6,15}$/.test(cleanTelegramId)) {
      toastError('Telegram ID formati noto‘g‘ri');
      return;
    }
    setLoading(true);
    try {
      const result = await api.post('/api/auth/register/start', { telegramId: cleanTelegramId });
      sessionStorage.setItem(SESSION_STORAGE_KEY, result.sessionToken);
      setSessionToken(result.sessionToken);
      setStartBotUrl(result.startBotUrl);
      setTelegramMessageSent(result.telegramMessageSent);
      setStep(2);
      success('Tasdiqlash havolasi yaratildi');
    } catch (error) {
      setErrorMsg(error?.message || 'Tasdiqlash havolasini yaratib bo‘lmadi');
    } finally {
      setLoading(false);
    }
  };

  const handleComplete = async (event) => {
    event.preventDefault();
    setErrorMsg('');
    if (form.email.trim().toLowerCase() !== form.confirmEmail.trim().toLowerCase()) {
      toastError('Email manzillar mos kelmadi');
      return;
    }
    if (form.password !== form.confirmPassword) {
      toastError('Parollar mos kelmadi');
      return;
    }
    if (!/^(?=.*[a-z])(?=.*\d).{10,}$/i.test(form.password)) {
      toastError('Parol kamida 10 belgi bo‘lib, harf va raqamni o‘z ichiga olishi kerak');
      return;
    }
    setLoading(true);
    try {
      const result = await api.post('/api/auth/register/complete', {
        sessionToken,
        username: form.username,
        email: form.email,
        confirmEmail: form.confirmEmail,
        password: form.password,
        confirmPassword: form.confirmPassword,
        secureCode: form.secureCode,
      });
      setSession(result.user, result.token, result.mode);
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      setRecoveryCodes(result.recoveryCodes || []);
      setStep(4);
      success('Akkaunt yaratildi va Fuzz Secure yoqildi');
    } catch (error) {
      setErrorMsg(error?.message || 'Ro‘yxatdan o‘tish yakunlanmadi');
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

  const card = { backgroundColor: '#241411', padding: '2rem', borderRadius: '8px', width: '100%', maxWidth: '480px', border: '1px solid #48201a' };
  const button = { width: '100%', padding: '0.8rem', backgroundColor: '#8a1200', color: '#fff', border: 'none', borderRadius: '4px', cursor: loading ? 'wait' : 'pointer', fontWeight: 'bold' };

  return (
    <div style={{ minHeight: 'calc(100vh - 64px)', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#100b0a', padding: '2rem 1rem' }}>
      <div style={card}>
        <h1 style={{ color: '#f0b44d', textAlign: 'center', marginBottom: '0.5rem', fontSize: '1.4rem' }}>
          {step === 4 ? 'Fuzz Secure recovery codes' : 'Fuzz akkaunt yaratish'}
        </h1>
        {errorMsg && <p role="alert" style={{ background: 'rgba(237,85,85,0.1)', border: '1px solid #ed5555', color: '#ed5555', borderRadius: 4, padding: '0.75rem' }}>{errorMsg}</p>}

        {step === 1 && (
          <>
            <p style={{ color: '#b9a6a2', lineHeight: 1.6 }}>
              Telegram akkauntingizni bot orqali tasdiqlang. Bot sizga 5 daqiqa amal qiladigan bir martalik havolani yuboradi.
            </p>
            <form onSubmit={handleSendLink}>
              <label htmlFor="register-telegram-id" className="form-label">Telegram ID</label>
              <input
                id="register-telegram-id"
                inputMode="numeric"
                autoComplete="off"
                value={telegramId}
                onChange={(event) => setTelegramId(event.target.value.replace(/\D/g, '').slice(0, 15))}
                style={{ ...inputStyle, marginBottom: '1rem' }}
                required
              />
              <button type="submit" disabled={loading} style={button}>
                {loading ? 'Yuborilmoqda...' : 'Telegram orqali tasdiqlash'}
              </button>
            </form>
          </>
        )}

        {step === 2 && (
          <div style={{ textAlign: 'center' }}>
            <p role="status" style={{ color: '#b9a6a2', lineHeight: 1.6 }}>
              {telegramMessageSent
                ? 'Telegram botga yuborilgan tasdiqlash havolasini oching.'
                : 'Bot sizga yozishi uchun uni avval ishga tushiring, so‘ng tasdiqlash havolasiga bosing.'}
            </p>
            {startBotUrl && (
              <a href={startBotUrl} target="_blank" rel="noreferrer" className="btn btn-primary" style={{ display: 'inline-flex', margin: '0.5rem 0 1rem' }}>
                Fuzz Telegram botni ochish
              </a>
            )}
            <p style={{ color: '#6b524e', fontSize: '0.85rem' }}>Tasdiqlashni kutyapmiz…</p>
            <button type="button" onClick={() => { sessionStorage.removeItem(SESSION_STORAGE_KEY); setSessionToken(''); setStep(1); }} className="btn btn-ghost">
              Qaytadan boshlash
            </button>
          </div>
        )}

        {step === 3 && (
          <form onSubmit={handleComplete}>
            <p style={{ color: '#b9a6a2', lineHeight: 1.5 }}>
              Email aloqa ma’lumoti sifatida saqlanadi; tasdiqlash yoki parol tiklash uchun ishlatilmaydi.
            </p>
            {[
              { name: 'username', label: 'Fuzz Nickname', type: 'text', autoComplete: 'username' },
              { name: 'email', label: 'Email', type: 'email', autoComplete: 'email' },
              { name: 'confirmEmail', label: 'Emailni tasdiqlang', type: 'email', autoComplete: 'email' },
              { name: 'password', label: 'Parol', type: 'password', autoComplete: 'new-password' },
              { name: 'confirmPassword', label: 'Parolni tasdiqlang', type: 'password', autoComplete: 'new-password' },
            ].map((field) => (
              <div key={field.name} style={{ marginBottom: '0.8rem' }}>
                <label htmlFor={`register-${field.name}`} className="form-label">{field.label}</label>
                <input
                  id={`register-${field.name}`}
                  type={field.type}
                  autoComplete={field.autoComplete}
                  value={form[field.name]}
                  onChange={(event) => setForm({ ...form, [field.name]: event.target.value })}
                  style={inputStyle}
                  required
                />
              </div>
            ))}

            <section style={{ borderTop: '1px solid #48201a', marginTop: '1.25rem', paddingTop: '1.25rem' }}>
              <h2 style={{ color: '#f0b44d', fontSize: '1rem' }}>Fuzz Secure — majburiy</h2>
              <p style={{ color: '#b9a6a2', fontSize: '0.9rem', lineHeight: 1.5 }}>
                Authenticator ilovasida QR kodni skanerlang va 6 xonali kodni kiriting. Akkaunt bu tasdiqsiz yaratilmaydi.
              </p>
              {secureSecret ? (
                <div style={{ display: 'grid', justifyItems: 'center', gap: '0.75rem', margin: '1rem 0' }}>
                  <div style={{ padding: '0.65rem', background: '#fff', borderRadius: 6 }}>
                    <QRCodeSVG value={`otpauth://totp/Fuzz:Registration?secret=${secureSecret}&issuer=Fuzz&algorithm=SHA1&digits=6&period=30`} size={196} />
                  </div>
                  <code style={{ color: '#f0b44d', wordBreak: 'break-all', textAlign: 'center' }}>{secureSecret}</code>
                </div>
              ) : (
                <button type="button" onClick={() => loadSecureSetup(sessionToken)} className="btn btn-secondary" style={{ margin: '0.5rem 0 1rem' }}>
                  Fuzz Secure QR kodini yuklash
                </button>
              )}
              <label htmlFor="register-secure-code" className="form-label">6 xonali authenticator kodi</label>
              <input
                id="register-secure-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={form.secureCode}
                onChange={(event) => setForm({ ...form, secureCode: event.target.value.replace(/\D/g, '').slice(0, 6) })}
                style={{ ...inputStyle, textAlign: 'center', letterSpacing: '0.3em' }}
                required
              />
            </section>
            <button type="submit" disabled={loading || !secureSecret} style={{ ...button, marginTop: '1rem', opacity: loading || !secureSecret ? 0.6 : 1 }}>
              {loading ? 'Yaratilmoqda...' : 'Xavfsiz akkaunt yaratish'}
            </button>
          </form>
        )}

        {step === 4 && (
          <div>
            <p style={{ color: '#b9a6a2', lineHeight: 1.6 }}>
              Bu recovery kodlarni xavfsiz joyda saqlang. Har biri bir marta ishlaydi; sahifani yopgach qayta ko‘rsatilmaydi.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.5rem', padding: '1rem', background: '#100b0a', borderRadius: 6 }}>
              {recoveryCodes.map((code) => <code key={code} style={{ color: '#f0b44d', textAlign: 'center' }}>{code}</code>)}
            </div>
            <button type="button" onClick={() => window.print()} className="btn btn-secondary" style={{ margin: '1rem 0' }}>Recovery kodlarni chop etish</button>
            <Link to="/account" className="btn btn-primary" style={{ display: 'flex', justifyContent: 'center', textDecoration: 'none' }}>Fuzz’ga davom etish</Link>
          </div>
        )}

        {step !== 4 && (
          <div style={{ textAlign: 'center', marginTop: '1.5rem', fontSize: '0.85rem' }}>
            <Link to="/login" style={{ color: '#b9a6a2', textDecoration: 'underline' }}>Kirish sahifasiga qaytish</Link>
          </div>
        )}
      </div>
    </div>
  );
}
