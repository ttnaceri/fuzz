import { storage } from './storage.js';

export function getPreferences() {
  const preferences = storage.getPrefs();
  return preferences && typeof preferences === 'object' && !Array.isArray(preferences)
    ? preferences
    : {};
}

export function updatePreferences(updates) {
  storage.setPrefs({ ...getPreferences(), ...updates });
}

export function isNotificationSoundEnabled() {
  return getPreferences().notificationSound !== false;
}

export function isConsoleButtonEnabled() {
  return getPreferences().consoleButton !== false;
}

export function getNotificationVolume() {
  const savedVolume = getPreferences().notificationVolume;
  if (savedVolume == null || !Number.isFinite(Number(savedVolume))) return 50;
  return Math.min(100, Math.max(0, Number(savedVolume)));
}

export function applyReducedMotionPreference(enabled = getPreferences().reduceMotion === true) {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.reduceMotion = enabled ? 'true' : 'false';
  }
}
