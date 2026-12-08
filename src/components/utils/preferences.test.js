import assert from 'node:assert/strict';
import test from 'node:test';

const storedValues = new Map();
const mockStorage = {
  getItem(key) {
    return storedValues.get(key) || null;
  },
  setItem(key, value) {
    storedValues.set(key, String(value));
  },
  removeItem(key) {
    storedValues.delete(key);
  },
};

globalThis.window = { localStorage: mockStorage, sessionStorage: mockStorage };
globalThis.document = { documentElement: { dataset: {} } };

const {
  applyReducedMotionPreference,
  getPreferences,
  isNotificationSoundEnabled,
  updatePreferences,
} = await import('./preferences.js');

test('preferences have working defaults and persist changes without replacing other values', () => {
  assert.deepEqual(getPreferences(), {});
  assert.equal(isNotificationSoundEnabled(), true);

  updatePreferences({ notificationSound: false });
  updatePreferences({ reduceMotion: true });

  assert.deepEqual(getPreferences(), { notificationSound: false, reduceMotion: true });
  assert.equal(isNotificationSoundEnabled(), false);
});

test('reduced-motion preference updates the document and is restored from storage', () => {
  applyReducedMotionPreference();
  assert.equal(document.documentElement.dataset.reduceMotion, 'true');

  applyReducedMotionPreference(false);
  assert.equal(document.documentElement.dataset.reduceMotion, 'false');
});
