const encoder = new TextEncoder();
const MAX_VAPID_TOKEN_AGE_SECONDS = 12 * 60 * 60;

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function encodeBase64Url(value) {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function concatenate(...parts) {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

async function hmacSha256(keyBytes, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
}

async function hkdfExpand(pseudorandomKey, info, length) {
  const output = new Uint8Array(length);
  let previous = new Uint8Array();
  let offset = 0;
  let counter = 1;
  while (offset < length) {
    previous = await hmacSha256(pseudorandomKey, concatenate(previous, info, Uint8Array.of(counter)));
    const count = Math.min(previous.length, length - offset);
    output.set(previous.subarray(0, count), offset);
    offset += count;
    counter += 1;
  }
  return output;
}

function getVapidPublicKey(env) {
  const publicKey = typeof env.VAPID_PUBLIC_KEY === 'string' ? env.VAPID_PUBLIC_KEY.trim() : '';
  if (!publicKey) throw new Error('VAPID_PUBLIC_KEY is not configured.');
  const decoded = decodeBase64Url(publicKey);
  if (decoded.length !== 65 || decoded[0] !== 4) {
    throw new Error('VAPID_PUBLIC_KEY must be an uncompressed P-256 public key.');
  }
  return { encoded: publicKey, decoded };
}

async function createVapidAuthorization(endpoint, env, publicKey) {
  const privateKey = typeof env.VAPID_PRIVATE_KEY === 'string' ? env.VAPID_PRIVATE_KEY.trim() : '';
  if (!privateKey) throw new Error('VAPID_PRIVATE_KEY is not configured.');
  const subject = typeof env.VAPID_SUBJECT === 'string' ? env.VAPID_SUBJECT.trim() : '';
  if (!subject) throw new Error('VAPID_SUBJECT is not configured.');
  if (!/^(mailto:|https:\/\/)/i.test(subject)) {
    throw new Error('VAPID_SUBJECT must be a mailto: or HTTPS URL.');
  }

  const header = encodeBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = encodeBase64Url(encoder.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + MAX_VAPID_TOKEN_AGE_SECONDS,
    sub: subject,
  })));
  const unsignedToken = `${header}.${payload}`;
  const signingKey = await crypto.subtle.importKey('jwk', {
    kty: 'EC',
    crv: 'P-256',
    x: encodeBase64Url(publicKey.decoded.subarray(1, 33)),
    y: encodeBase64Url(publicKey.decoded.subarray(33, 65)),
    d: privateKey,
    ext: true,
    key_ops: ['sign'],
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    encoder.encode(unsignedToken),
  ));
  return `vapid t=${unsignedToken}.${encodeBase64Url(signature)}, k=${publicKey.encoded}`;
}

export async function encryptWebPush(subscription, payload) {
  const userPublicKey = decodeBase64Url(subscription.keys.p256dh);
  const authSecret = decodeBase64Url(subscription.keys.auth);
  if (userPublicKey.length !== 65 || userPublicKey[0] !== 4 || authSecret.length < 16) {
    throw new Error('Push subscription encryption keys are invalid.');
  }

  const userKey = await crypto.subtle.importKey(
    'raw',
    userPublicKey,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const serverKeys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const serverPublicKey = new Uint8Array(await crypto.subtle.exportKey('raw', serverKeys.publicKey));
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: userKey },
    serverKeys.privateKey,
    256,
  ));
  const keyInfo = concatenate(
    encoder.encode('WebPush: info\0'),
    userPublicKey,
    serverPublicKey,
  );
  const inputKeyMaterial = await hkdfExpand(await hmacSha256(authSecret, sharedSecret), keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const pseudorandomKey = await hmacSha256(salt, inputKeyMaterial);
  const contentEncryptionKey = await hkdfExpand(
    pseudorandomKey,
    encoder.encode('Content-Encoding: aes128gcm\0'),
    16,
  );
  const nonce = await hkdfExpand(
    pseudorandomKey,
    encoder.encode('Content-Encoding: nonce\0'),
    12,
  );
  const plaintext = concatenate(encoder.encode(JSON.stringify(payload)), Uint8Array.of(2));
  const aesKey = await crypto.subtle.importKey('raw', contentEncryptionKey, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, tagLength: 128 },
    aesKey,
    plaintext,
  ));
  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096);
  return concatenate(salt, recordSize, Uint8Array.of(serverPublicKey.length), serverPublicKey, ciphertext);
}

export async function sendWebPush(subscription, payload, env, fetcher = fetch) {
  const endpoint = new URL(subscription.endpoint);
  if (endpoint.protocol !== 'https:') throw new Error('Push endpoints must use HTTPS.');
  const publicKey = getVapidPublicKey(env);
  const authorization = await createVapidAuthorization(subscription.endpoint, env, publicKey);
  const body = await encryptWebPush(subscription, payload);
  const response = await fetcher(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '300',
      Urgency: 'high',
    },
    body,
  });
  return response;
}

export function isAllowedPushEndpoint(rawEndpoint) {
  try {
    const endpoint = new URL(rawEndpoint);
    const hostname = endpoint.hostname.toLowerCase();
    return endpoint.protocol === 'https:'
      && !endpoint.username
      && !endpoint.password
      && (hostname === 'fcm.googleapis.com'
        || hostname.endsWith('.push.services.mozilla.com')
        || hostname.endsWith('.push.apple.com'));
  } catch {
    return false;
  }
}
