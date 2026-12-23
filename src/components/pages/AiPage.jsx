import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import useAuth from '../hooks/useAuth.js';
import { useLanguage } from '../context/useLanguage.js';
import '../styles/ai.css';

export default function AiPage() {
  const { user, isAuthenticated, loading: authLoading } = useAuth();
  const { t } = useLanguage();
  const text = (key) => t(`header.aiAssistant.${key}`);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [workingActionId, setWorkingActionId] = useState('');
  const [notice, setNotice] = useState('');
  const inputRef = useRef(null);
  const endRef = useRef(null);
  const isSuperAdmin = user?.role === 'super_admin';
  const canUseAi = user?.role === 'admin'
    || isSuperAdmin
    || user?.permissions?.includes('use_ai');

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages, sending]);

  const sendMessage = async (event) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content || sending) return;

    const userMessage = { role: 'user', content };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setDraft('');
    setNotice('');
    setSending(true);
    try {
      const result = await api.post('/api/admin/ai/chat', {
        messages: nextMessages.slice(-12).map(({ role, content: text }) => ({
          role,
          content: text,
        })),
      }, { timeoutMs: 60_000 });
      setMessages((current) => [...current, {
        role: 'assistant',
        content: result.message,
        users: result.users,
        randomUser: result.randomUser,
        gameCandidates: result.gameCandidates,
        pendingAction: result.pendingAction,
        actionStatus: result.pendingAction ? 'pending' : '',
      }]);
    } catch (error) {
      setNotice(error.message || text('requestFailed'));
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const confirmWalletAction = async (messageIndex, action) => {
    setWorkingActionId(action.id);
    setNotice('');
    try {
      const result = await api.post(
        `/api/admin/ai/actions/${encodeURIComponent(action.id)}/confirm`,
        {},
      );
      setMessages((current) => current.map((message, index) => (
        index === messageIndex
          ? {
            ...message,
            actionStatus: 'completed',
            actionResult: result.data ?? result,
          }
          : message
      )));
      setNotice(action.type === 'wallet_credit'
        ? text('walletConfirmed')
          .replace('{count}', String(result.creditedUsers))
          .replace('{total}', Number(result.totalAmount).toFixed(2))
        : text('adminActionConfirmed')
          .replace('{method}', action.method)
          .replace('{path}', action.path));
    } catch (error) {
      setNotice(error.message || text('requestFailed'));
    } finally {
      setWorkingActionId('');
    }
  };

  const cancelWalletAction = async (messageIndex, action) => {
    setWorkingActionId(action.id);
    setNotice('');
    try {
      await api.post(`/api/admin/ai/actions/${encodeURIComponent(action.id)}/cancel`, {});
      setMessages((current) => current.map((message, index) => (
        index === messageIndex
          ? { ...message, actionStatus: 'cancelled' }
          : message
      )));
    } catch (error) {
      setNotice(error.message || text('requestFailed'));
    } finally {
      setWorkingActionId('');
    }
  };

  const uninstallGame = async (messageIndex, game) => {
    const desktop = window.fuzzDesktop;
    if (!desktop?.isGameInstalled || !desktop?.removeInstalledGame) {
      setNotice(text('desktopOnly'));
      return;
    }

    try {
      const installed = await desktop.isGameInstalled(game.id, game.title);
      if (!installed) {
        setNotice(text('gameNotInstalled').replace('{title}', game.title));
        return;
      }
      if (!window.confirm(`${t('library.deleteInstalledConfirm')}\n\n${game.title}`)) return;

      await desktop.removeInstalledGame(game.id);
      setMessages((current) => current.map((message, index) => (
        index === messageIndex
          ? {
            ...message,
            gameCandidates: message.gameCandidates.filter((item) => item.id !== game.id),
          }
          : message
      )));
      setNotice(t('library.deleteInstalledSuccess'));
    } catch (error) {
      setNotice(error.message || text('requestFailed'));
    }
  };

  if (authLoading) {
    return <section className="fuzz-ai"><p>{text('checkingAccess')}</p></section>;
  }

  if (!isAuthenticated) {
    return (
      <section className="fuzz-ai">
        <h1>{text('title')}</h1>
        <p>{text('loginRequired')}</p>
      </section>
    );
  }

  if (!canUseAi) {
    return (
      <section className="fuzz-ai">
        <h1>{text('title')}</h1>
        <p>{text('permissionRequired')}</p>
      </section>
    );
  }

  return (
    <section className="fuzz-ai" aria-label={text('title')}>
      <header className="fuzz-ai__header">
        <div>
          <h1>{text('title')}</h1>
          <p>{text('description')}</p>
        </div>
      </header>

      <div className="fuzz-ai__messages" role="log" aria-live="polite">
        {messages.length === 0 && (
          <p className="fuzz-ai__welcome">
            {text(isSuperAdmin ? 'welcome' : 'welcomeLimited')}
          </p>
        )}
        {messages.map((message, messageIndex) => (
          <article
            className={`fuzz-ai__message fuzz-ai__message--${message.role}`}
            key={`${messageIndex}-${message.role}`}
          >
            <p className="fuzz-ai__message-text">{message.content}</p>

            {message.users && (
              <div className="fuzz-ai__results">
                <strong>{text('usersFound').replace('{count}', String(message.users.length))}</strong>
                <ul>
                  {message.users.map((item, index) => (
                    <li key={`${item.login || item.nickname}-${index}`}>
                      {item.login || item.nickname}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {message.randomUser && (
              <p className="fuzz-ai__result">
                {text('randomUser')}: <strong>{message.randomUser.login || message.randomUser.nickname}</strong>
              </p>
            )}

            {message.pendingAction && (
              <div className="fuzz-ai__approval">
                <strong>{message.pendingAction.type === 'wallet_credit'
                  ? text('walletProposalTitle')
                  : text('adminActionTitle')}</strong>
                <p>
                  {message.pendingAction.type === 'wallet_credit'
                    ? text('walletProposalDetails')
                      .replace('{count}', String(message.pendingAction.count))
                      .replace('{amount}', Number(message.pendingAction.totalAmount).toFixed(2))
                    : [
                      `${message.pendingAction.method} ${message.pendingAction.path}`,
                      message.pendingAction.summary,
                    ].filter(Boolean).join('\n')}
                </p>
                {['DELETE', 'GET'].includes(message.pendingAction.method) && (
                  <p>{text('adminActionWarning')}</p>
                )}
                {message.pendingAction.type === 'admin_api' && message.pendingAction.body && (
                  <pre className="fuzz-ai__action-payload">
                    {JSON.stringify(message.pendingAction.body, null, 2)}
                  </pre>
                )}
                {message.actionStatus === 'pending'
                  && (isSuperAdmin || message.pendingAction.type === 'admin_api') ? (
                  <div className="fuzz-ai__actions">
                    <button
                      type="button"
                      disabled={workingActionId === message.pendingAction.id}
                      onClick={() => void confirmWalletAction(messageIndex, message.pendingAction)}
                    >
                      {workingActionId === message.pendingAction.id
                        ? text('processing')
                        : text('confirm')}
                    </button>
                    <button
                      className="fuzz-ai__cancel"
                      type="button"
                      disabled={workingActionId === message.pendingAction.id}
                      onClick={() => void cancelWalletAction(messageIndex, message.pendingAction)}
                    >
                      {text('cancel')}
                    </button>
                  </div>
                ) : message.actionStatus === 'pending' && !isSuperAdmin
                  && message.pendingAction.type === 'wallet_credit' ? (
                  <p>{text('walletSuperAdminOnly')}</p>
                ) : message.actionStatus !== 'pending' ? (
                  <span className="fuzz-ai__action-status">
                    {message.actionStatus === 'completed'
                      ? text('actionCompleted')
                      : text('actionCancelled')}
                  </span>
                ) : null}
                {message.pendingAction.type === 'wallet_credit' && (
                  <ul className="fuzz-ai__recipients">
                    {message.pendingAction.nicknames.map((nickname, index) => (
                      <li key={`${nickname}-${index}`}>{nickname}</li>
                    ))}
                  </ul>
                )}
                {message.actionResult && (
                  <pre className="fuzz-ai__action-payload">
                    {JSON.stringify(message.actionResult, null, 2)}
                  </pre>
                )}
              </div>
            )}

            {message.gameCandidates && (
              <div className="fuzz-ai__results">
                <strong>{text('gameCandidates')}</strong>
                {message.gameCandidates.length ? (
                  <ul>
                    {message.gameCandidates.map((game) => (
                      <li key={game.id} className="fuzz-ai__game">
                        <span>{game.title}</span>
                        <button
                          type="button"
                          disabled={!window.fuzzDesktop?.removeInstalledGame}
                          onClick={() => void uninstallGame(messageIndex, game)}
                        >
                          {window.fuzzDesktop?.removeInstalledGame
                            ? text('uninstall')
                            : text('desktopOnlyShort')}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{text('noGamesFound')}</p>
                )}
              </div>
            )}
          </article>
        ))}
        {sending && <p className="fuzz-ai__thinking">{text('thinking')}</p>}
        <div ref={endRef} />
      </div>

      {notice && <p className="fuzz-ai__notice" role="status">{notice}</p>}
      <form className="fuzz-ai__composer" onSubmit={sendMessage}>
        <textarea
          ref={inputRef}
          aria-label={text('messageLabel')}
          placeholder={text('placeholder')}
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          disabled={sending}
        />
        <button type="submit" disabled={sending || !draft.trim()}>
          {sending ? text('thinking') : text('send')}
        </button>
      </form>
      <p className="fuzz-ai__footnote">{text('safetyNote')}</p>
    </section>
  );
}
