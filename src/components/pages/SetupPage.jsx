import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../context/useLanguage.js';

export default function SetupPage() {
  const navigate = useNavigate();
  const { lang, setLang, t } = useLanguage();
  const isAndroid = /Android/i.test(window.navigator.userAgent || '');
  const isIos = /iPhone|iPad|iPod/i.test(window.navigator.userAgent || '');
  
  return (
    <div style={{ minHeight: 'calc(100vh - 64px)', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#100b0a', padding: '2rem' }}>
      <div style={{ backgroundColor: '#241411', padding: '2rem', borderRadius: '8px', border: '1px solid #48201a', maxWidth: '500px', width: '100%', textAlign: 'center' }}>
        <i className="fa-solid fa-desktop" style={{ fontSize: '3rem', color: '#8a1200', marginBottom: '1rem' }}></i>
        <h1 style={{ color: '#f5eeee', marginBottom: '1rem' }}>Fuzz Setup</h1>
        <p style={{ color: '#b9a6a2', marginBottom: '2rem', lineHeight: '1.6' }}>
          {t('header.setupDescription')}
        </p>
        <div style={{ margin: '0 auto 1.5rem', maxWidth: '260px', textAlign: 'left' }}>
          <label htmlFor="setup-language" className="form-label">{t('settings.language')}</label>
          <select
            id="setup-language"
            className="form-input"
            value={lang}
            onChange={(event) => setLang(event.target.value)}
          >
            <option value="uz">O‘zbekcha</option>
            <option value="ru">Русский</option>
            <option value="en">English</option>
          </select>
        </div>
        {isAndroid ? (
          <a
            href="https://github.com/ttnaceri/fuzz/releases/latest/download/Fuzz.apk"
            className="btn btn-primary"
            style={{ display: 'inline-block', marginBottom: '1rem' }}
            download
          >
            <i className="fa-solid fa-download" style={{ marginRight: '0.5rem' }} />
            {t('header.androidApp')}
          </a>
        ) : isIos ? (
          <p style={{ color: '#b9a6a2', marginBottom: '1rem', lineHeight: 1.6 }}>
            {t('header.iosPwaHint')}
          </p>
        ) : (
          <a
            href="https://github.com/ttnaceri/fuzz/releases/latest/download/FuzzSetup.exe"
            className="btn btn-primary"
            style={{ display: 'inline-block', marginBottom: '1rem' }}
            download
          >
            <i className="fa-solid fa-download" style={{ marginRight: '0.5rem' }} />
            {t('header.download')}
          </a>
        )}
        <br />
        <button onClick={() => navigate('/library')} className="btn btn-primary">
          {t('header.setupLibrary')}
        </button>
      </div>
    </div>
  );
}