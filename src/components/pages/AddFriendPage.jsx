import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';

export default function AddFriendPage() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [identifier, setIdentifier] = useState('');
  const [sending, setSending] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setSending(true);
    try {
      await api.post('/api/friends/requests', { identifier });
      setIdentifier('');
      success(t('community.requestSent'));
    } catch (error) {
      toastError(error.message || t('community.requestFailed'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="page friends-page">
      <Link to="/friends" className="text-muted">{t('community.backToFriends')}</Link>
      <h1 className="page-title">{t('community.addFriend')}</h1>
      <form className="friends-card friends-add-form" onSubmit={submit}>
        <label className="form-label" htmlFor="friend-identifier">{t('community.identifierLabel')}</label>
        <input
          id="friend-identifier"
          className="form-input"
          value={identifier}
          onChange={(event) => setIdentifier(event.target.value)}
          placeholder={t('community.identifierPlaceholder')}
          maxLength={255}
          required
          autoComplete="off"
        />
        <p className="text-muted">{t('community.identifierHint')}</p>
        <button className="btn btn-primary" type="submit" disabled={sending || !identifier.trim()}>
          {sending ? t('common.loading') : t('community.sendRequest')}
        </button>
      </form>
    </div>
  );
}
