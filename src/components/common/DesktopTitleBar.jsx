import { useEffect, useState } from 'react';
import { router } from '../router.jsx';
import { authService } from '../services/authService.js';
import { parseAssistantIntent } from '../utils/aiIntents.js';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import CommunityMenu from './CommunityMenu.jsx';
import './DesktopTitleBar.css';

function CommonBarAssistant({ onNavigate }) {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [allowSafeActions, setAllowSafeActions] = useState(false);
  const [draft, setDraft] = useState('');
  const [pendingAction, setPendingAction] = useState(null);
  const [messages, setMessages] = useState([
    { role: 'assistant', text: t('header.aiWelcome') },
  ]);

  const addMessage = (role, text) => {
    setMessages((current) => [...current, { role, text }]);
  };

  const executeAction = async (action) => {
    setPendingAction(null);
    if (action.type === 'navigate') {
      onNavigate(action.path);
      addMessage('assistant', t('header.aiNavigationDone'));
      return;
    }

    if (action.type === 'read_balance') {
      if (!user) {
        addMessage('assistant', t('header.aiSignIn'));
        return;
      }
      try {
        const result = await authService.me();
        const balance = Number(result?.user?.balance);
        if (!Number.isFinite(balance)) throw new Error('Balance is unavailable.');
        addMessage('assistant', `${t('header.aiBalance')}: $${balance.toFixed(2)}`);
      } catch {
        addMessage('assistant', t('header.aiError'));
      }
      return;
    }

    if (action.type === 'prepare_top_up') {
      onNavigate(`/wallet/topup?usd=${encodeURIComponent(action.amount.toFixed(2))}`);
      addMessage('assistant', t('header.aiTopUpPrepared').replace('{amount}', action.amount.toFixed(2)));
    }
  };

  const submitPrompt = async (event) => {
    event.preventDefault();
    const prompt = draft.trim();
    if (!prompt) return;
    setDraft('');
    addMessage('user', prompt);

    const action = parseAssistantIntent(prompt);
    if (action.type === 'clarify_top_up') {
      addMessage('assistant', t('header.aiClarifyTopUp'));
      return;
    }
    if (action.type === 'unsupported') {
      addMessage('assistant', t('header.aiUnsupported'));
      return;
    }
    if (action.type !== 'prepare_top_up' && allowSafeActions) {
      await executeAction(action);
      return;
    }
    setPendingAction(action);
  };

  const approveAction = async (allowAll = false) => {
    if (!pendingAction) return;
    const action = pendingAction;
    if (allowAll && action.type !== 'prepare_top_up') setAllowSafeActions(true);
    await executeAction(action);
  };

  const actionDescription = pendingAction?.type === 'prepare_top_up'
    ? t('header.aiAskTopUp').replace('{amount}', pendingAction.amount.toFixed(2))
    : pendingAction?.type === 'read_balance'
      ? t('header.aiAskBalance')
      : t('header.aiAskNavigation');

  return (
    <div className="commonbar__assistant">
      <button
        type="button"
        className="commonbar__link commonbar__ai-button"
        aria-expanded={isOpen}
        aria-controls="commonbar-ai-panel"
        onClick={() => setIsOpen((open) => !open)}
      >
        <i className="fa-solid fa-wand-magic-sparkles" aria-hidden="true" />
        <span>AI</span>
      </button>
      {isOpen && (
        <section id="commonbar-ai-panel" className="commonbar-ai" aria-label={t('header.aiTitle')}>
          <div className="commonbar-ai__heading">
            <div>
              <strong>{t('header.aiTitle')}</strong>
              <p>{t('header.aiLocalNotice')}</p>
            </div>
            <button type="button" className="commonbar-ai__close" aria-label={t('header.aiClose')} onClick={() => setIsOpen(false)}>
              <i className="fa-solid fa-xmark" aria-hidden="true" />
            </button>
          </div>
          <div className="commonbar-ai__messages" aria-live="polite">
            {messages.map((message, index) => (
              <p key={`${index}-${message.role}`} className={`commonbar-ai__message commonbar-ai__message--${message.role}`}>
                {message.text}
              </p>
            ))}
          </div>
          {pendingAction && (
            <div className="commonbar-ai__approval" role="group" aria-label={t('header.aiPermission')}>
              <p>{actionDescription}</p>
              {pendingAction.type === 'prepare_top_up' && (
                <small>{t('header.aiTopUpNotice')}</small>
              )}
              <div className="commonbar-ai__approval-actions">
                <button type="button" onClick={() => approveAction()}>{t('header.aiAllowOnce')}</button>
                {pendingAction.type !== 'prepare_top_up' && (
                  <button type="button" className="commonbar-ai__allow-all" onClick={() => approveAction(true)}>
                    {t('header.aiAllowAll')}
                  </button>
                )}
                <button type="button" className="commonbar-ai__deny" onClick={() => {
                  setPendingAction(null);
                  addMessage('assistant', t('header.aiDenied'));
                }}>
                  {t('header.aiDeny')}
                </button>
              </div>
            </div>
          )}
          {allowSafeActions && <p className="commonbar-ai__allow-status">{t('header.aiAllowAllEnabled')}</p>}
          <form className="commonbar-ai__form" onSubmit={submitPrompt}>
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t('header.aiPlaceholder')}
              maxLength={240}
              aria-label={t('header.aiPlaceholder')}
            />
            <button type="submit" aria-label={t('header.aiSend')}>
              <i className="fa-solid fa-arrow-up" aria-hidden="true" />
            </button>
          </form>
          {allowSafeActions && (
            <button type="button" className="commonbar-ai__reset" onClick={() => setAllowSafeActions(false)}>
              {t('header.aiAskEachTime')}
            </button>
          )}
        </section>
      )}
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
