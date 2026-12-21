import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../context/useTheme.js';
import { useLanguage } from '../context/useLanguage.js';
import useAuth from '../hooks/useAuth.js';
import { authService } from '../services/authService.js';
import { parseAssistantIntent } from '../utils/aiIntents.js';
import '../styles/ai.css';

const STORAGE_KEY = 'fuzz.ai.local-conversations.v1';

function createConversation() {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: 'Yangi suhbat',
    messages: [],
  };
}

function loadConversations() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (!saved) return [createConversation()];

    const conversations = JSON.parse(saved);
    if (
      Array.isArray(conversations)
      && conversations.length > 0
      && conversations.every((conversation) => (
        typeof conversation?.id === 'string'
        && typeof conversation?.title === 'string'
        && Array.isArray(conversation?.messages)
        && conversation.messages.every((message) => (
          typeof message?.id === 'string'
          && ['user', 'assistant'].includes(message?.role)
          && typeof message?.content === 'string'
        ))
      ))
    ) {
      return conversations;
    }

    console.warn('[AI] Saqlangan suhbatlar formati yaroqsiz.');
  } catch (error) {
    console.warn('[AI] Saqlangan suhbatlarni o‘qib bo‘lmadi.', error);
  }

  return [createConversation()];
}

export default function AiPage() {
  const { theme, toggleTheme } = useTheme();
  const { t } = useLanguage();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState(loadConversations);
  const [activeId, setActiveId] = useState(() => conversations[0].id);
  const [draft, setDraft] = useState('');
  const [pendingAction, setPendingAction] = useState(null);
  const [allowSafeActions, setAllowSafeActions] = useState(false);
  const messagesEndRef = useRef(null);
  const activeConversation = conversations.find(({ id }) => id === activeId);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
    } catch (error) {
      console.error('[AI] Suhbatlarni brauzerda saqlab bo‘lmadi.', error);
    }
  }, [conversations]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeConversation?.messages]);

  const appendMessage = (conversationId, role, content) => {
    const message = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role,
      content,
    };

    setConversations((current) => current.map((conversation) => {
      if (conversation.id !== conversationId) return conversation;
      const isFirstUserMessage = role === 'user'
        && !conversation.messages.some((item) => item.role === 'user');
      return {
        ...conversation,
        title: isFirstUserMessage
          ? (content.length > 32 ? `${content.slice(0, 32)}...` : content)
          : conversation.title,
        messages: [...conversation.messages, message],
      };
    }));
  };

  const startConversation = () => {
    const conversation = createConversation();
    setConversations((current) => [conversation, ...current]);
    setActiveId(conversation.id);
    setDraft('');
    setPendingAction(null);
  };

  useEffect(() => {
    const handleShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        startConversation();
      }
    };

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  const executeAction = async (action, conversationId) => {
    setPendingAction(null);
    if (action.type === 'navigate') {
      appendMessage(conversationId, 'assistant', t('header.aiNavigationDone'));
      window.setTimeout(() => navigate(action.path), 0);
      return;
    }

    if (action.type === 'read_balance') {
      if (!user) {
        appendMessage(conversationId, 'assistant', t('header.aiSignIn'));
        return;
      }

      try {
        const result = await authService.me();
        const balance = Number(result?.user?.balance);
        if (!Number.isFinite(balance)) throw new Error('Balance is unavailable.');
        appendMessage(conversationId, 'assistant', `${t('header.aiBalance')}: $${balance.toFixed(2)}`);
      } catch {
        appendMessage(conversationId, 'assistant', t('header.aiError'));
      }
      return;
    }

    if (action.type === 'prepare_top_up') {
      appendMessage(
        conversationId,
        'assistant',
        t('header.aiTopUpPrepared').replace('{amount}', action.amount.toFixed(2)),
      );
      window.setTimeout(() => (
        navigate(`/wallet/topup?usd=${encodeURIComponent(action.amount.toFixed(2))}`)
      ), 0);
    }
  };

  const sendMessage = async (value = draft) => {
    const prompt = value.trim();
    if (!prompt || !activeConversation || pendingAction) return;

    const conversationId = activeConversation.id;
    appendMessage(conversationId, 'user', prompt);
    setDraft('');

    const action = parseAssistantIntent(prompt);
    if (action.type === 'clarify_top_up') {
      appendMessage(conversationId, 'assistant', t('header.aiClarifyTopUp'));
      return;
    }
    if (action.type === 'unsupported') {
      appendMessage(conversationId, 'assistant', t('header.aiUnsupported'));
      return;
    }
    if (action.type !== 'prepare_top_up' && allowSafeActions) {
      await executeAction(action, conversationId);
      return;
    }

    setPendingAction({ action, conversationId });
  };

  const approveAction = async (allowAll = false) => {
    if (!pendingAction) return;
    const current = pendingAction;
    if (allowAll && current.action.type !== 'prepare_top_up') setAllowSafeActions(true);
    await executeAction(current.action, current.conversationId);
  };

  const actionDescription = pendingAction?.action.type === 'prepare_top_up'
    ? t('header.aiAskTopUp').replace('{amount}', pendingAction.action.amount.toFixed(2))
    : pendingAction?.action.type === 'read_balance'
      ? t('header.aiAskBalance')
      : t('header.aiAskNavigation');

  const handleComposerKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
    if (event.key === 'Escape') setPendingAction(null);
  };

  return (
    <section className="ai-app" aria-label={t('header.aiTitle')}>
      <aside className="ai-sidebar">
        <div className="ai-sidebar__brand">
          <span className="ai-brand-mark" aria-hidden="true">AI</span>
          <span>{t('header.aiTitle')}</span>
        </div>

        <button className="ai-new-chat" type="button" onClick={startConversation}>
          <i className="fa-solid fa-plus" aria-hidden="true" />
          <span>Yangi suhbat</span>
          <span className="ai-new-chat__shortcut">Ctrl K</span>
        </button>

        <div className="ai-history">
          <p className="ai-history__label">Suhbatlar</p>
          {conversations.map((conversation) => (
            <button
              className={`ai-history__item${conversation.id === activeId ? ' is-active' : ''}`}
              key={conversation.id}
              type="button"
              onClick={() => {
                setActiveId(conversation.id);
                setPendingAction(null);
              }}
              title={conversation.title}
            >
              <i className="fa-regular fa-message" aria-hidden="true" />
              <span>{conversation.title}</span>
            </button>
          ))}
        </div>

        <div className="ai-sidebar__footer">
          <span className="ai-status-dot" aria-hidden="true" />
          <span>Lokal Fuzz yordamchisi</span>
        </div>
      </aside>

      <main className="ai-main">
        <header className="ai-topbar">
          <div className="ai-topbar__model">
            <span className="ai-model-indicator" aria-hidden="true" />
            <span>{t('header.aiTitle')}</span>
            <span className="ai-model-badge">Lokal</span>
          </div>
          <button
            className="ai-theme-toggle"
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Yorug‘ rejimga o‘tish' : 'Qorong‘i rejimga o‘tish'}
            title={theme === 'dark' ? 'Yorug‘ rejim' : 'Qorong‘i rejim'}
          >
            <i className={`fa-solid ${theme === 'dark' ? 'fa-sun' : 'fa-moon'}`} aria-hidden="true" />
          </button>
        </header>

        <div className={`ai-conversation${activeConversation?.messages.length ? ' has-messages' : ''}`}>
          {activeConversation?.messages.length ? (
            <div className="ai-messages" aria-live="polite">
              {activeConversation.messages.map((message) => (
                <article className={`ai-message ai-message--${message.role}`} key={message.id}>
                  {message.role === 'assistant' && <span className="ai-message__avatar">AI</span>}
                  <p>{message.content}</p>
                </article>
              ))}
              <div ref={messagesEndRef} />
            </div>
          ) : (
            <div className="ai-welcome">
              <span className="ai-welcome__mark" aria-hidden="true">✳</span>
              <p className="ai-eyebrow">{t('header.aiTitle')}</p>
              <h1>{t('header.aiTitle')}</h1>
              <p className="ai-welcome__subtitle">{t('header.aiWelcome')}</p>
            </div>
          )}
        </div>

        {pendingAction && (
          <div className="ai-approval" role="group" aria-label={t('header.aiPermission')}>
            <p>{actionDescription}</p>
            {pendingAction.action.type === 'prepare_top_up' && (
              <small>{t('header.aiTopUpNotice')}</small>
            )}
            <div className="ai-approval__actions">
              <button type="button" onClick={() => approveAction()}>{t('header.aiAllowOnce')}</button>
              {pendingAction.action.type !== 'prepare_top_up' && (
                <button type="button" className="is-secondary" onClick={() => approveAction(true)}>
                  {t('header.aiAllowAll')}
                </button>
              )}
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  const conversationId = pendingAction.conversationId;
                  setPendingAction(null);
                  appendMessage(conversationId, 'assistant', t('header.aiDenied'));
                }}
              >
                {t('header.aiDeny')}
              </button>
            </div>
          </div>
        )}

        <div className="ai-composer-area">
          <form
            className="ai-composer"
            onSubmit={(event) => {
              event.preventDefault();
              sendMessage();
            }}
          >
            <textarea
              aria-label={t('header.aiPlaceholder')}
              placeholder={t('header.aiPlaceholder')}
              rows={1}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              disabled={Boolean(pendingAction)}
            />
            <div className="ai-composer__footer">
              <span className="ai-composer__hint">Shift + Enter — yangi qator</span>
              <button
                className="ai-send"
                type="submit"
                disabled={!draft.trim() || Boolean(pendingAction)}
                aria-label={t('header.aiSend')}
              >
                <i className="fa-solid fa-arrow-up" aria-hidden="true" />
              </button>
            </div>
          </form>
          {allowSafeActions && (
            <button
              type="button"
              className="ai-approval__reset"
              onClick={() => setAllowSafeActions(false)}
            >
              {t('header.aiAskEachTime')}
            </button>
          )}
          <p className="ai-disclaimer">{t('header.aiLocalNotice')}</p>
        </div>
      </main>
    </section>
  );
}
