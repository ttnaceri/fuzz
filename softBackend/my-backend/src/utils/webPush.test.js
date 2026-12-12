import { describe, expect, it } from 'vitest';
import { isAllowedPushEndpoint, sendWebPush } from './webPush.js';

function encodeBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

describe('Web Push delivery', () => {
  it('only accepts HTTPS push endpoints from supported push services', () => {
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/subscription')).toBe(true);
    expect(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/subscription')).toBe(true);
    expect(isAllowedPushEndpoint('https://web.push.apple.com/subscription')).toBe(true);
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/fcm/send/subscription')).toBe(false);
    expect(isAllowedPushEndpoint('https://127.0.0.1/admin')).toBe(false);
    expect(isAllowedPushEndpoint('https://attacker.example/push')).toBe(false);
  });

  it('creates an encrypted aes128gcm request with VAPID authorization', async () => {
    const vapidKeys = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    );
    const vapidPublic = await crypto.subtle.exportKey('jwk', vapidKeys.publicKey);
    const vapidPrivate = await crypto.subtle.exportKey('jwk', vapidKeys.privateKey);
    const userKeys = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    );
    const userPublicKey = new Uint8Array(await crypto.subtle.exportKey('raw', userKeys.publicKey));
    const vapidPublicKey = new Uint8Array(65);
    vapidPublicKey[0] = 4;
    vapidPublicKey.set(decodeBase64Url(vapidPublic.x), 1);
    vapidPublicKey.set(decodeBase64Url(vapidPublic.y), 33);
    const subscription = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/test-subscription',
      keys: {
        p256dh: encodeBase64Url(userPublicKey),
        auth: encodeBase64Url(crypto.getRandomValues(new Uint8Array(16))),
      },
    };
    const env = {
      VAPID_PUBLIC_KEY: encodeBase64Url(vapidPublicKey),
      VAPID_PRIVATE_KEY: vapidPrivate.d,
      VAPID_SUBJECT: 'mailto:security@example.com',
    };
    let request;
    const response = await sendWebPush(subscription, { title: 'Fuzz', body: 'Approval request' }, env, async (_url, options) => {
      request = options;
      return new Response(null, { status: 201 });
    });

    expect(response.status).toBe(201);
    expect(request.headers.Authorization).toMatch(/^vapid t=.*?, k=/);
    expect(request.headers['Content-Encoding']).toBe('aes128gcm');
    expect(request.body).toBeInstanceOf(Uint8Array);
    expect(request.body.length).toBeGreaterThan(100);
  });
});
