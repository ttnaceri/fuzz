import { useEffect, useState } from 'react';
import { useTheme } from '../context/useTheme.js';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../context/useLanguage.js';
import { authService } from '../services/authService.js';
import { api } from '../services/api.js';
import Sidebar from '../common/Sidebar.jsx';
import { applyReducedMotionPreference, getNotificationVolume, getPreferences, updatePreferences } from '../utils/preferences.js';
import { storage } from '../utils/storage.js';
import { stopNotificationSound } from '../hooks/useSound.js';
import { disableMobilePush, enableMobilePush, getMobilePushStatus } from '../services/mobilePushService.js';

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const { user, logout } = useAuth();
  const { success, error: toastError } = useToast();
  const { lang, setLang, t } = useLanguage();
  const navigate = useNavigate();

  const [notificationSound, setNotificationSound] = useState(
    () => getPreferences().notificationSound !== false,
  );
  const [chatNotificationsEnabled, setChatNotificationsEnabled] = useState(true);
  const [notificationVolume, setNotificationVolume] = useState(getNotificationVolume);
  const [reduceMotion, setReduceMotion] = useState(
    () => getPreferences().reduceMotion === true,
  );
  const [desktopStartup, setDesktopStartup] = useState({
    loading: Boolean(window.fuzzDesktop),
    supported: Boolean(window.fuzzDesktop),
    enabled: false,
    error: false,
  });
  const [desktopStartupBusy, setDesktopStartupBusy] = useState(false);
  const [mobilePush, setMobilePush] = useState({ loading: true, supported: false, enabled: false });
  const [mobilePushBusy, setMobilePushBusy] = useState(false);
  const [tgStep, setTgStep] = useState(1);
  const [newTgId, setNewTgId] = useState('');
  const [tgOldCode, setTgOldCode] = useState('');
  const [tgNewCode, setTgNewCode] = useState('');
  const [tgPassword, setTgPassword] = useState('');
  const [tgAuthenticatorCode, setTgAuthenticatorCode] = useState('');
  const [tgLoading, setTgLoading] = useState(false);
  const [emailLoading, setEmailLoading] = useState(false);
  const [emailForm, setEmailForm] = useState({
    email: '',
    confirmEmail: '',
    password: '',
    authenticatorCode: '',
  });

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);

  useEffect(() => {
    if (!window.fuzzDesktop) return undefined;
    let active = true;
    window.fuzzDesktop.getStartupSetting()
      .then((setting) => {
        if (active) setDesktopStartup({ ...setting, loading: false, error: false });
      })
      .catch((startupError) => {
        console.error('[desktop] Could not read startup setting:', startupError);
        if (active) setDesktopStartup({ loading: false, supported: false, enabled: false, error: true });
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    getMobilePushStatus()
      .then((status) => {
        if (active) setMobilePush({ ...status, loading: false });
      })
      .catch((statusError) => {
        console.error('[push] Could not read notification subscription:', statusError);
        if (active) setMobilePush({ loading: false, supported: false, enabled: false });
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    api.get('/api/friends/settings')
      .then((settings) => {
        if (!active) return;
        setChatNotificationsEnabled(settings.notificationsEnabled !== false);
        setNotificationSound(settings.soundEnabled !== false);
        updatePreferences({ notificationSound: settings.soundEnabled !== false });
      })
      .catch((error) => {
        console.error('[settings] Could not load chat notifications:', error?.message || error);
        if (active) toastError(error.message || t('common.error'));
      });
    return () => { active = false; };
  }, [user?.id, t, toastError]);

  const handleChatNotificationsChange = async (event) => {
    const enabled = event.target.checked;
    const previous = chatNotificationsEnabled;
    setChatNotificationsEnabled(enabled);
    try {
      await api.put('/api/friends/settings', {
        notificationsEnabled: enabled,
        soundEnabled: notificationSound,
      });
    } catch (error) {
      setChatNotificationsEnabled(previous);
      toastError(error.message || t('common.error'));
    }
  };

  const handleNotificationSoundChange = async (event) => {
    const enabled = event.target.checked;
    const previous = notificationSound;
    setNotificationSound(enabled);
    updatePreferences({ notificationSound: enabled });
    if (!enabled) stopNotificationSound();
    try {
      await api.put('/api/friends/settings', {
        notificationsEnabled: chatNotificationsEnabled,
        soundEnabled: enabled,
      });
    } catch (error) {
      setNotificationSound(previous);
      updatePreferences({ notificationSound: previous });
      toastError(error.message || t('common.error'));
    }
  };

  const handleReduceMotionChange = (event) => {
    const enabled = event.target.checked;
    setReduceMotion(enabled);
    updatePreferences({ reduceMotion: enabled });
    applyReducedMotionPreference(enabled);
  };

  const handleDesktopStartupChange = async (event) => {
    const enabled = event.target.checked;
    setDesktopStartupBusy(true);
    try {
      const savedEnabled = await window.fuzzDesktop.setStartupSetting(enabled);
      setDesktopStartup((current) => ({ ...current, enabled: savedEnabled }));
      success(t(savedEnabled ? 'settings.startupEnabled' : 'settings.startupDisabled'));
    } catch (startupError) {
      toastError(startupError.message || t('common.error'));
    } finally {
      setDesktopStartupBusy(false);
    }
  };

  const handleNotificationVolumeChange = (event) => {
    const volume = Number(event.target.value);
    setNotificationVolume(volume);
    updatePreferences({ notificationVolume: volume });
  };

  const handleMobilePushChange = async () => {
    setMobilePushBusy(true);
    try {
      if (mobilePush.enabled) {
        await disableMobilePush();
        setMobilePush((current) => ({ ...current, enabled: false }));
      } else {
        await enableMobilePush();
        setMobilePush((current) => ({ ...current, enabled: true, permission: 'granted' }));
      }
      success(t(mobilePush.enabled ? 'settings.mobilePushDisabled' : 'settings.mobilePushEnabled'));
    } catch (pushError) {
      toastError(pushError.message || t('common.error'));
    } finally {
      setMobilePushBusy(false);
    }
  };

  const handleExportData = () => {
    try {
      const exportData = {
        exportedAt: new Date().toISOString(),
        account: user ? {
          id: user.id,
          fuzzLogin: user.fuzz_login,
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
      await authService.requestTelegramChange(user.id, clean, {
        password: tgPassword,
        authenticatorCode: tgAuthenticatorCode,
      });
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
    if (tgOldCode.length !== 6 || tgNewCode.length !== 6) return toastError(t('common.error'));

    setTgLoading(true);
    try {
      await authService.verifyTelegramChange(user.id, tgOldCode, tgNewCode);
      success(t('settings.codeVerified'));
      await logout();
      navigate('/login', { replace: true });
    } catch (err) {
      toastError(err.message || t('common.error'));
    } finally {
      setTgLoading(false);
    }
  };

  const handleChangeEmail = async (event) => {
    event.preventDefault();
    if (!user) return;
    if (emailForm.email.trim().toLowerCase() !== emailForm.confirmEmail.trim().toLowerCase()) {
      toastError(t('settings.emailMismatch'));
      return;
    }
    if (!/^\d{6}$/.test(emailForm.authenticatorCode)) {
      toastError(t('settings.authenticatorCodeRequired'));
      return;
    }

    setEmailLoading(true);
    try {
      await authService.changeEmail(user.id, {
        email: emailForm.email,
        confirmEmail: emailForm.confirmEmail,
        password: emailForm.password,
        code: emailForm.authenticatorCode,
      });
      success(t('settings.emailChanged'));
      await logout();
      navigate('/login', { replace: true });
    } catch (err) {
      toastError(err.message || t('common.error'));
    } finally {
      setEmailLoading(false);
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
          <h3 style={{ color: '#f5eeee', marginBottom: '0.5rem' }}>{t('settings.mobilePushTitle')}</h3>
          <p style={{ color: '#b9a6a2', lineHeight: 1.5 }}>{t('settings.mobilePushDescription')}</p>
          {!mobilePush.loading && !mobilePush.supported && (
            <p role="status" style={{ color: '#f0b44d' }}>{t('settings.mobilePushInstallHint')}</p>
          )}
          {!mobilePush.loading && mobilePush.supported && mobilePush.enabled && (
            <p role="status" style={{ color: '#43b581' }}>{t('settings.mobilePushEnabled')}</p>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleMobilePushChange}
            disabled={mobilePush.loading || mobilePushBusy || !mobilePush.supported}
          >
            {mobilePush.loading || mobilePushBusy
              ? t('common.loading')
              : t(mobilePush.enabled ? 'settings.mobilePushDisable' : 'settings.mobilePushEnable')}
          </button>
        </div>

        {window.fuzzDesktop && (
          <div className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
            <h3 style={{ color: '#f5eeee', marginBottom: '0.5rem' }}>{t('settings.startupTitle')}</h3>
            <p style={{ color: '#b9a6a2', lineHeight: 1.5 }}>{t('settings.startupDescription')}</p>
            {desktopStartup.error ? (
              <p role="alert" style={{ color: '#ed5555' }}>{t('settings.startupLoadError')}</p>
            ) : desktopStartup.supported ? (
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', cursor: desktopStartupBusy ? 'wait' : 'pointer' }}>
                <input
                  type="checkbox"
                  checked={desktopStartup.enabled}
                  onChange={handleDesktopStartupChange}
                  disabled={desktopStartup.loading || desktopStartupBusy}
                  style={{ width: '1.1rem', height: '1.1rem', marginTop: '0.15rem', accentColor: '#8a1200' }}
                />
                <span>{t('settings.startupEnable')}</span>
              </label>
            ) : (
              <p role="status" style={{ color: '#f0b44d' }}>{t('settings.startupUnsupported')}</p>
            )}
          </div>
        )}

        <div className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
          <h3 style={{ color: '#f5eeee', marginBottom: '1rem' }}>{t('settings.preferences')}</h3>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '1rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={chatNotificationsEnabled}
              onChange={handleChatNotificationsChange}
              style={{ width: '1.1rem', height: '1.1rem', marginTop: '0.15rem', accentColor: '#8a1200' }}
            />
            <span>
              <strong>{t('settings.chatNotifications')}</strong>
              <span style={{ display: 'block', color: '#b9a6a2', fontSize: '0.9rem' }}>{t('settings.chatNotificationsDescription')}</span>
            </span>
          </label>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '1rem', cursor: 'pointer', opacity: chatNotificationsEnabled ? 1 : 0.55 }}>
            <input
              type="checkbox"
              checked={notificationSound}
              onChange={handleNotificationSoundChange}
              disabled={!chatNotificationsEnabled}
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

        <div className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
          <h3 style={{ color: '#f5eeee', marginBottom: '0.5rem' }}>{t('settings.emailProfile')}</h3>
          <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1rem' }}>
            {t('settings.emailProfileDescription')} <strong>{user?.email || '—'}</strong>
          </p>
          <form onSubmit={handleChangeEmail} style={{ maxWidth: '520px' }}>
            {[
              { name: 'email', type: 'email', label: t('settings.newEmail') },
              { name: 'confirmEmail', type: 'email', label: t('settings.confirmEmail') },
              { name: 'password', type: 'password', label: t('security.currentPassword') },
            ].map((field) => (
              <div key={field.name} style={{ marginBottom: '1rem' }}>
                <label htmlFor={`settings-${field.name}`} className="form-label">{field.label}</label>
                <input
                  id={`settings-${field.name}`}
                  type={field.type}
                  className="form-input"
                  autoComplete={field.type === 'password' ? 'current-password' : 'email'}
                  maxLength={field.type === 'email' ? 254 : undefined}
                  required
                  value={emailForm[field.name]}
                  onChange={(event) => setEmailForm({ ...emailForm, [field.name]: event.target.value })}
                />
              </div>
            ))}
            <label htmlFor="settings-email-totp" className="form-label">{t('auth.secureCode')}</label>
            <input
              id="settings-email-totp"
              type="text"
              className="form-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={emailForm.authenticatorCode}
              onChange={(event) => setEmailForm({ ...emailForm, authenticatorCode: event.target.value.replace(/\D/g, '').slice(0, 6) })}
              style={{ marginBottom: '1rem' }}
            />
            <button type="submit" className="btn btn-primary" disabled={emailLoading}>
              {emailLoading ? t('common.loading') : t('settings.changeEmail')}
            </button>
          </form>
        </div>

        {/* Telegram ID */}
        <div className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
          <h3 style={{ color: '#f5eeee', marginBottom: '0.5rem' }}>
            <i className="fa-brands fa-telegram"></i> {t('settings.telegramId')}
          </h3>
          <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1rem' }}>
            {t('settings.currentTelegramId')}: <strong>{user?.telegram_id || '—'}</strong>
          </p>
          <p style={{ color: '#b9a6a2', fontSize: '0.9rem', marginBottom: '1rem' }}>
            {t('settings.telegramChangeWarning')} <a href="/support" style={{ color: '#f0b44d' }}>{t('settings.contactSupport')}</a>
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
                  required
                />
              </div>
              <div style={{ marginBottom: '1rem' }}>
                <label htmlFor="settings-telegram-password" className="form-label">{t('security.currentPassword')}</label>
                <input
                  id="settings-telegram-password"
                  type="password"
                  className="form-input"
                  autoComplete="current-password"
                  value={tgPassword}
                  onChange={(event) => setTgPassword(event.target.value)}
                  required
                />
              </div>
              <div style={{ marginBottom: '1rem' }}>
                <label htmlFor="settings-telegram-totp" className="form-label">{t('auth.secureCode')}</label>
                <input
                  id="settings-telegram-totp"
                  type="text"
                  className="form-input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={tgAuthenticatorCode}
                  onChange={(event) => setTgAuthenticatorCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  required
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
                <label htmlFor="settings-old-telegram-code" className="form-label">{t('settings.oldTelegramCode')}</label>
                <input
                  id="settings-old-telegram-code"
                  type="text"
                  className="form-input"
                  value={tgOldCode}
                  onChange={(event) => setTgOldCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  maxLength={6}
                  required
                  style={{ textAlign: 'center', fontSize: '1.5rem', letterSpacing: '0.5rem' }}
                />
              </div>
              <div style={{ marginBottom: '1rem' }}>
                <label htmlFor="settings-new-telegram-code" className="form-label">{t('settings.newTelegramCode')}</label>
                <input
                  id="settings-new-telegram-code"
                  type="text"
                  className="form-input"
                  value={tgNewCode}
                  onChange={(event) => setTgNewCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  maxLength={6}
                  required
                  style={{ textAlign: 'center', fontSize: '1.5rem', letterSpacing: '0.5rem' }}
                />
              </div>
              <button type="submit" disabled={tgLoading} className="btn btn-primary">
                {tgLoading ? t('common.loading') : t('settings.verifyCode')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTgStep(1);
                  setTgOldCode('');
                  setTgNewCode('');
                  setTgPassword('');
                  setTgAuthenticatorCode('');
                }}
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