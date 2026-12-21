import { useEffect, useState } from 'react';
import { router } from '../router.jsx';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import CommunityMenu from './CommunityMenu.jsx';
import './DesktopTitleBar.css';

function CommonBarAssistant({ onNavigate }) {
  const { t } = useLanguage();
  return (
    <div className="commonbar__assistant">
      <button
        type="button"
        className="commonbar__link commonbar__ai-button"
        aria-label={t('header.aiTitle')}
        onClick={() => onNavigate('/ai')}
      >
        <i className="fa-solid fa-wand-magic-sparkles" aria-hidden="true" />
        <span>AI</span>
      </button>
    </div>
  );
}

export default function DesktopTitleBar({ isFuzzVisionMode = false, onEnterFuzzVision }) {
  const { t } = useLanguage();
  const { user } = useAuth();
  const [isMaximized, setIsMaximized] = useState(false);
  const [visionError, setVisionError] = useState('');
  const [aboutOpen, setAboutOpen] = useState(false);

  useEffect(() => {
    if (!window.fuzzDesktop) return undefined;
    let active = true;
    window.fuzzDesktop.isWindowMaximized()
      .then((maximized) => {
        if (active) setIsMaximized(maximized);
      })
      .catch((error) => console.error('[desktop] Could not read window state:', error));
    const unsubscribe = window.fuzzDesktop.onWindowState((state) => {
      setIsMaximized(Boolean(state?.maximized));
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  if (!window.fuzzDesktop || isFuzzVisionMode) return null;

  const controlWindow = (action) => {
    window.fuzzDesktop.controlWindow(action).catch((error) => {
      console.error(`[desktop] Window action "${action}" failed:`, error);
    });
  };

  const enterFuzzVision = async () => {
    const result = await onEnterFuzzVision?.();
    if (!result?.success) {
      const message = result?.error || 'Unknown error.';
      setVisionError(message);
      console.error('[desktop] Could not enable Fuzz Vision:', message);
      return;
    }
    setVisionError('');
  };

  return (
    <header className="commonbar" aria-label="Fuzz Common Bar">
      <div className="commonbar__brand-and-links">
        <button type="button" className="commonbar__brand" onClick={() => router.navigate('/')}>
          <img src="/image/logo.png" alt="" />
          <span>Fuzz</span>
        </button>
        <a className="commonbar__link" href="https://t.me/updateIncChat" target="_blank" rel="noopener noreferrer">
          {t('header.chat')}
        </a>
        <a className="commonbar__link" href="https://t.me/FuzzAppBot?text=%2Fhelp" target="_blank" rel="noopener noreferrer">
          {t('header.supportBot')}
        </a>
        <div className="commonbar__about">
          <button type="button" className="commonbar__link" aria-expanded={aboutOpen} onClick={() => setAboutOpen((open) => !open)}>
            {t('header.about')}
          </button>
          {aboutOpen && (
            <div className="commonbar__about-menu">
              <a href="https://github.com/ttnaceri/" target="_blank" rel="noopener noreferrer">GitHub</a>
              <a href="https://t.me/updateDevNews" target="_blank" rel="noopener noreferrer">Telegram</a>
              <a href="https://www.instagram.com/update.dev26/" target="_blank" rel="noopener noreferrer">Instagram</a>
            </div>
          )}
        </div>
        <CommonBarAssistant onNavigate={(path) => router.navigate(path)} />
        <CommunityMenu isAuthenticated={Boolean(user)} onNavigate={(path) => router.navigate(path)} />
      </div>
      <div className="commonbar__controls">
        {visionError && <span className="commonbar__error" role="alert">{visionError}</span>}
        <button
          type="button"
          className="commonbar__button commonbar__button--vision"
          aria-label="Enter Fuzz Vision"
          title="Fuzz Vision"
          onClick={enterFuzzVision}
        >
          <i className="fa-solid fa-vr-cardboard" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="commonbar__button"
          aria-label="Minimize"
          title="Minimize"
          onClick={() => controlWindow('minimize')}
        >
          <i className="fa-solid fa-minus" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="commonbar__button"
          aria-label={isMaximized ? 'Restore' : 'Maximize'}
          title={isMaximized ? 'Restore' : 'Maximize'}
          onClick={() => controlWindow('toggle-maximize')}
        >
          <i className={`fa-regular ${isMaximized ? 'fa-window-restore' : 'fa-square'}`} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="commonbar__button commonbar__button--close"
          aria-label="Close"
          title="Close"
          onClick={() => controlWindow('close')}
        >
          <i className="fa-solid fa-xmark" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
