import { useState } from 'react';
import { useTheme } from '../context/useTheme.js';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../context/useLanguage.js';
import { authService } from '../services/authService.js';
import Sidebar from '../common/Sidebar.jsx';
import { applyReducedMotionPreference, getNotificationVolume, getPreferences, updatePreferences } from '../utils/preferences.js';
import { storage } from '../utils/storage.js';
import { stopNotificationSound } from '../hooks/useSound.js';

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const { user, refreshUser, logout } = useAuth();
  const { success, error: toastError } = useToast();
  const { lang, setLang, t } = useLanguage();
  const navigate = useNavigate();

  const [notificationSound, setNotificationSound] = useState(
    () => getPreferences().notificationSound !== false,
  );
  const [notificationVolume, setNotificationVolume] = useState(getNotificationVolume);
  const [reduceMotion, setReduceMotion] = useState(
    () => getPreferences().reduceMotion === true,
  );
  const [tgStep, setTgStep] = useState(1);
  const [newTgId, setNewTgId] = useState('');
  const [tgCode, setTgCode] = useState('');
  const [tgLoading, setTgLoading] = useState(false);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);

  const handleNotificationSoundChange = (event) => {
    const enabled = event.target.checked;
    setNotificationSound(enabled);
    updatePreferences({ notificationSound: enabled });
    if (!enabled) stopNotificationSound();
  };

  const handleReduceMotionChange = (event) => {
    const enabled = event.target.checked;
    setReduceMotion(enabled);
    updatePreferences({ reduceMotion: enabled });
    applyReducedMotionPreference(enabled);
  };

  const handleNotificationVolumeChange = (event) => {
    const volume = Number(event.target.value);
    setNotificationVolume(volume);
    updatePreferences({ notificationVolume: volume });
  };

  const handleExportData = () => {
    try {
      const exportData = {
        exportedAt: new Date().toISOString(),
        account: user ? {
          id: user.id,
          fuzzId: user.fuzz_id,
          username: user.username,
          email: user.email,
          role: user.role,
          telegramId: user.telegram_id,
          balance: user.balance,
        } : null,
        preferences: getPreferences(),
        cart: storage.getCart(),
      };
      const objectUrl = URL.createObjectURL(new Blob(
        [JSON.stringify(exportData, null, 2)],
        { type: 'application/json' },
      ));
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `fuzz-data-${Date.now()}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      success(t('settings.dataExportSuccess'));
    } catch (exportError) {
      toastError(exportError.message || t('common.error'));
    }
  };

  const handleRequestTelegram = async (e) => {
    e.preventDefault();
    if (!user) return;
    const clean = newTgId.replace(/\D/g, '');
    if (!/^\d{6,15}$/.test(clean)) return toastError(t('common.error'));

    setTgLoading(true);
    try {
      await authService.requestTelegramChange(user.id, clean);
      success(t('settings.codeSent'));
      setTgStep(2);
    } catch (err) {
      toastError(err.message || t('common.error'));
    } finally {
      setTgLoading(false);
    }
  };

  const handleVerifyTelegram = async (e) => {
    e.preventDefault();
    if (!user) return;
    if (tgCode.length !== 5) return toastError(t('common.error'));

    setTgLoading(true);
    try {
      await authService.verifyTelegramChange(user.id, tgCode);
      success(t('settings.codeVerified'));
      if (refreshUser) refreshUser();
      setTgStep(1);
      setNewTgId('');
      setTgCode('');
    } catch (err) {
      toastError(err.message || t('common.error'));
    } finally {
      setTgLoading(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!user) return;
    if (deleteConfirmText !== user.username) {
      return toastError(t('settings.confirmDelete'));
    }

    setDeleteLoading(true);
    try {
      await authService.deleteAccount(user.id);
      success(t('common.success'));
      await logout();
      navigate('/login');
    } catch (err) {
      toastError(err.message || t('common.error'));
    } finally {
      setDeleteLoading(false);
    }
  };

  return (
    <div className="with-sidebar">
      <Sidebar />
      <div style={{ flex: 1, padding: '1.5rem' }}>
        <h1 className="page-title">{t('settings.title')}</h1>

        <div className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
          <h3 style={{ color: '#f5eeee', marginBottom: '0.5rem' }}>{t('settings.appearance')}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
            <div>
              <label htmlFor="settings-theme" className="form-label">{t('settings.theme')}</label>
              <select id="settings-theme" className="form-input" value={theme} onChange={(event) => setTheme(event.target.value)}>
                <option value="dark">{t('settings.themeDark')}</option>
                <option value="light">{t('settings.themeLight')}</option>
              </select>
            </div>
            <div>
              <label htmlFor="settings-language" className="form-label">{t('settings.language')}</label>
              <select id="settings-language" className="form-input" value={lang} onChange={(event) => setLang(event.target.value)}>
                <option value="uz">O‘zbekcha</option>
                <option value="ru">Русский</option>
                <option value="en">English</option>
              </select>
            </div>
          </div>
        </div>

        <div className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
          <h3 style={{ color: '#f5eeee', marginBottom: '1rem' }}>{t('settings.preferences')}</h3>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '1rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={notificationSound}
              onChange={handleNotificationSoundChange}
              style={{ width: '1.1rem', height: '1.1rem', marginTop: '0.15rem', accentColor: '#8a1200' }}
            />
            <span>
              <strong>{t('settings.notificationSound')}</strong>
              <span style={{ display: 'block', color: '#b9a6a2', fontSize: '0.9rem' }}>{t('settings.notificationSoundDescription')}</span>
            </span>
          </label>
          <label style={{ display: 'block', margin: '0 0 1rem 1.85rem', opacity: notificationSound ? 1 : 0.55 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', color: '#b9a6a2', fontSize: '0.9rem' }}>
              <span>{t('settings.notificationVolume')}</span>
              <span>{notificationVolume}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={notificationVolume}
              disabled={!notificationSound}
              onChange={handleNotificationVolumeChange}
              aria-label={t('settings.notificationVolume')}
              style={{ width: '100%', accentColor: '#8a1200' }}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={reduceMotion}
              onChange={handleReduceMotionChange}
              style={{ width: '1.1rem', height: '1.1rem', marginTop: '0.15rem', accentColor: '#8a1200' }}
            />
            <span>
              <strong>{t('settings.reduceMotion')}</strong>
              <span style={{ display: 'block', color: '#b9a6a2', fontSize: '0.9rem' }}>{t('settings.reduceMotionDescription')}</span>
            </span>
          </label>
        </div>

        <div className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
          <h3 style={{ color: '#f5eeee', marginBottom: '0.5rem' }}>{t('settings.dataPrivacy')}</h3>
          <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1rem' }}>
            {t('settings.dataExportDescription')}
          </p>
          <button type="button" className="btn btn-secondary" onClick={handleExportData}>
            <i className="fa-solid fa-file-arrow-down" aria-hidden="true" />
            {t('settings.exportData')}
          </button>
        </div>

        {/* Telegram ID */}
        <div className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
          <h3 style={{ color: '#f5eeee', marginBottom: '0.5rem' }}>
            <i className="fa-brands fa-telegram"></i> {t('settings.telegramId')}
          </h3>
          <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1rem' }}>
            {t('settings.currentTelegramId')}: <strong>{user?.telegram_id || '—'}</strong>
          </p>

          {tgStep === 1 && (
            <form onSubmit={handleRequestTelegram}>
              <div style={{ marginBottom: '1rem' }}>
                <label className="form-label">{t('settings.newTelegramId')}</label>
                <input
                  type="text"
                  className="form-input"
                  value={newTgId}
                  onChange={(e) => setNewTgId(e.target.value.replace(/\D/g, '').slice(0, 15))}
                  placeholder={t('settings.newTelegramId')}
                />
              </div>
              <button type="submit" disabled={tgLoading} className="btn btn-primary">
                {tgLoading ? t('common.loading') : t('settings.sendCode')}
              </button>
            </form>
          )}

          {tgStep === 2 && (
            <form onSubmit={handleVerifyTelegram}>
              <p style={{ color: '#43b581', marginBottom: '1rem' }}>
                {t('settings.codeSent')} ({t('settings.codeExpires')})
              </p>
              <div style={{ marginBottom: '1rem' }}>
                <label className="form-label">{t('settings.verifyCode')}</label>
                <input
                  type="text"
                  className="form-input"
                  value={tgCode}
                  onChange={(e) => setTgCode(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  placeholder="00000"
                  maxLength={5}
                  style={{ textAlign: 'center', fontSize: '1.5rem', letterSpacing: '0.5rem' }}
                />
              </div>
              <button type="submit" disabled={tgLoading} className="btn btn-primary">
                {tgLoading ? t('common.loading') : t('settings.verifyCode')}
              </button>
              <button
                type="button"
                onClick={() => { setTgStep(1); setTgCode(''); }}
                className="btn btn-secondary"
                style={{ marginLeft: '0.5rem' }}
              >
                {t('common.cancel')}
              </button>
            </form>
          )}
        </div>

        {/* Danger Zone */}
        <div style={{ backgroundColor: '#241411', border: '1px solid #ed5555', borderRadius: '8px', padding: '1.5rem' }}>
          <h3 style={{ color: '#ed5555', marginBottom: '0.5rem' }}>
            <i className="fa-solid fa-triangle-exclamation"></i> {t('settings.dangerZone')}
          </h3>
          <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1rem' }}>
            {t('settings.deleteWarning')}
          </p>
          {!showDeleteConfirm ? (
            <button
              className="btn"
              style={{ backgroundColor: '#ed5555', color: '#fff', border: 'none' }}
              onClick={() => setShowDeleteConfirm(true)}
            >
              {t('settings.deleteAccount')}
            </button>
          ) : (
            <div style={{ backgroundColor: 'rgba(237, 85, 85, 0.1)', padding: '1rem', borderRadius: '4px' }}>
              <p style={{ color: '#ed5555', marginBottom: '0.5rem' }}>
                {t('settings.confirmDelete')}: <strong>{user?.username}</strong>
              </p>
              <input
                type="text"
                className="form-input"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder={user?.username || 'username'}
                style={{ marginBottom: '0.5rem' }}
              />
              <button
                onClick={handleDeleteAccount}
                disabled={deleteLoading || deleteConfirmText !== user?.username}
                style={{ backgroundColor: '#ed5555', color: '#fff', border: 'none', padding: '0.5rem 1rem', borderRadius: '4px', cursor: 'pointer', marginRight: '0.5rem' }}
              >
                {deleteLoading ? t('common.loading') : t('settings.deleteConfirm')}
              </button>
              <button
                onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(''); }}
                className="btn btn-secondary"
              >
                {t('common.cancel')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}