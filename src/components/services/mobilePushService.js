import { api } from './api.js';

const SUBSCRIPTION_URL = '/api/auth/secure/mobile-approvals/push/subscriptions';

function decodeApplicationServerKey(encodedKey) {
  const normalized = encodedKey.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function isInstalledPwa() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

export async function getMobilePushStatus() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { supported: false, enabled: false };
  }
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = registration ? await registration.pushManager.getSubscription() : null;
  return {
    supported: isInstalledPwa(),
    enabled: Boolean(subscription),
    permission: Notification.permission,
  };
}

export async function enableMobilePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    throw new Error('Bu qurilmada push notification qo‘llab-quvvatlanmaydi.');
  }
  if (!isInstalledPwa()) {
    throw new Error('Davom etish uchun Fuzz’ni telefon bosh ekraniga o‘rnating va ilovani shu yerdan oching.');
  }
  if (Notification.permission === 'denied') {
    throw new Error('Brauzer sozlamalarida Fuzz notification ruxsatini yoqing.');
  }

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Push notification uchun ruxsat berilmadi.');

  const { publicKey } = await api.get('/api/auth/secure/mobile-approvals/push/public-key');
  if (!publicKey) throw new Error('Push notification uchun server kaliti sozlanmagan.');
  const registration = await navigator.serviceWorker.ready;
  const applicationServerKey = decodeApplicationServerKey(publicKey);
  let subscription = await registration.pushManager.getSubscription();

  if (subscription) {
    const currentKey = subscription.options.applicationServerKey;
    const currentEncodedKey = currentKey
      ? Array.from(new Uint8Array(currentKey), (byte) => String.fromCharCode(byte)).join('')
      : '';
    const expectedEncodedKey = Array.from(applicationServerKey, (byte) => String.fromCharCode(byte)).join('');
    if (currentEncodedKey !== expectedEncodedKey) {
      await api.post('/api/auth/secure/mobile-approvals/push/unsubscribe', {
        endpoint: subscription.endpoint,
      });
      await subscription.unsubscribe();
      subscription = null;
    }
  }

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
  }

  await api.post(SUBSCRIPTION_URL, { subscription: subscription.toJSON() });
  return true;
}

export async function disableMobilePush() {
  if (!('serviceWorker' in navigator)) return false;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = registration ? await registration.pushManager.getSubscription() : null;
  if (!subscription) return false;

  await api.post('/api/auth/secure/mobile-approvals/push/unsubscribe', {
    endpoint: subscription.endpoint,
  });
  const unsubscribed = await subscription.unsubscribe();
  if (!unsubscribed) throw new Error('Brauzer push obunasini bekor qila olmadi.');
  return true;
}
