import { useEffect, useRef, useState } from 'react';
import aiConfig from '../config/ai.config.json';
import { useTheme } from '../context/useTheme.js';
import { api } from '../services/api.js';
import '../styles/ai.css';

const CONVERSATIONS_STORAGE_KEY = 'fuzz.ai.conversations.v1';

function createConversation() {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: 'Yangi suhbat',
    messages: [],
  };
}

function loadConversations() {
  try {
    const saved = window.localStorage.getItem(CONVERSATIONS_STORAGE_KEY);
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
  const [conversations, setConversations] = useState(loadConversations);
  const [activeId, setActiveId] = useState(() => conversations[0].id);
  const [draft, setDraft] = useState('');
  const [generatingId, setGeneratingId] = useState(null);
  const generatingRef = useRef(false);
  const messagesEndRef = useRef(null);
  const activeConversation = conversations.find(({ id }) => id === activeId);

  useEffect(() => {
    try {
      window.localStorage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(conversations));
    } catch (error) {
      console.error('[AI] Suhbatlarni brauzerda saqlab bo‘lmadi.', error);
    }
  }, [conversations]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeConversation?.messages, generatingId]);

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

  const startConversation = () => {
    const conversation = createConversation();
    setConversations((current) => [conversation, ...current]);
    setActiveId(conversation.id);
    setDraft('');
  };

  const sendMessage = async (value = draft) => {
    const text = value.trim();
    if (!text || !activeConversation || generatingRef.current) return;

    const conversationId = activeConversation.id;
    const userMessage = { id: `${Date.now()}-user`, role: 'user', content: text };
    const assistantMessage = {
      id: `${Date.now()}-assistant`,
      role: 'assistant',
      content: '',
    };
    const requestMessages = [...activeConversation.messages, userMessage]
      .slice(-20)
      .map(({ role, content }) => ({ role, content }));

    generatingRef.current = true;
    setGeneratingId(conversationId);
    setConversations((current) => current.map((conversation) => {
      if (conversation.id !== conversationId) return conversation;
      const isFirstMessage = conversation.messages.length === 0;
      return {
        ...conversation,
        title: isFirstMessage
          ? (text.length > 32 ? `${text.slice(0, 32)}...` : text)
          : conversation.title,
        messages: [...conversation.messages, userMessage, assistantMessage],
      };
    }));
    setDraft('');

    try {
      await api.postStream('/ai/chat', { messages: requestMessages }, (chunk) => {
        setConversations((current) => current.map((conversation) => (
          conversation.id !== conversationId
            ? conversation
            : {
              ...conversation,
              messages: conversation.messages.map((message) => (
                message.id === assistantMessage.id
                  ? { ...message, content: message.content + chunk }
                  : message
              )),
            }
        )));
      });
    } catch (error) {
      const message = error?.message || 'AI javobini olishda xatolik yuz berdi.';
      setConversations((current) => current.map((conversation) => (
        conversation.id !== conversationId
          ? conversation
          : {
            ...conversation,
            messages: conversation.messages.map((item) => (
              item.id === assistantMessage.id
                ? {
                  ...item,
                  content: item.content
                    ? `${item.content}\n\nXatolik: ${message}`
                    : `Xatolik: ${message}`,
                  isError: true,
                }
                : item
            )),
          }
      )));
    } finally {
      generatingRef.current = false;
      setGeneratingId(null);
    }
  };

  const handleComposerKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  };

  return (
    <section className="ai-app" aria-label="AI yordamchi">
      <aside className="ai-sidebar">
        <div className="ai-sidebar__brand">
          <span className="ai-brand-mark" aria-hidden="true">AI</span>
          <span>{aiConfig.assistant.name}</span>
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
              onClick={() => setActiveId(conversation.id)}
              title={conversation.title}
            >
              <i className="fa-regular fa-message" aria-hidden="true" />
              <span>{conversation.title}</span>
            </button>
          ))}
        </div>

        <div className="ai-sidebar__footer">
          <span className="ai-status-dot" aria-hidden="true" />
          <span>{aiConfig.provider.name}</span>
        </div>
      </aside>

      <main className="ai-main">
        <header className="ai-topbar">
          <div className="ai-topbar__model">
            <span className="ai-model-indicator" aria-hidden="true" />
            <span>{aiConfig.assistant.name}</span>
            <span className="ai-model-badge">Workers AI</span>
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
                <article
                  className={`ai-message ai-message--${message.role}${message.isError ? ' ai-message--error' : ''}`}
                  key={message.id}
                >
                  {message.role === 'assistant' && <span className="ai-message__avatar">AI</span>}
                  <p>{message.content}</p>
                </article>
              ))}
              {generatingId === activeId && (
                <div className="ai-generating" role="status">AI javob yozmoqda...</div>
              )}
              <div ref={messagesEndRef} />
            </div>
          ) : (
            <div className="ai-welcome">
              <span className="ai-welcome__mark" aria-hidden="true">✳</span>
              <p className="ai-eyebrow">YANGI SUHBAT</p>
              <h1>{aiConfig.ui.welcomeTitle}</h1>
              <p className="ai-welcome__subtitle">{aiConfig.ui.welcomeSubtitle}</p>
              <div className="ai-suggestions">
                {aiConfig.ui.suggestions.map((suggestion) => (
                  <button
                    className="ai-suggestion"
                    key={suggestion}
                    type="button"
                    onClick={() => sendMessage(suggestion)}
                  >
                    <span>{suggestion}</span>
                    <i className="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="ai-composer-area">
          <form
            className="ai-composer"
            onSubmit={(event) => {
              event.preventDefault();
              sendMessage();
            }}
          >
            <textarea
              aria-label="Xabar yozing"
              placeholder="Xabaringizni yozing..."
              rows={1}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              disabled={generatingId !== null}
            />
            <div className="ai-composer__footer">
              <span className="ai-composer__hint">Shift + Enter — yangi qator</span>
              <button
                className="ai-send"
                type="submit"
                disabled={!draft.trim() || generatingId !== null}
                aria-label="Xabarni yuborish"
              >
                <i className="fa-solid fa-arrow-up" aria-hidden="true" />
              </button>
            </div>
          </form>
          <p className="ai-disclaimer">Suhbatlar ushbu brauzerda saqlanadi. Javoblar Cloudflare Workers AI orqali yaratiladi.</p>
        </div>
      </main>
    </section>
  );
}
