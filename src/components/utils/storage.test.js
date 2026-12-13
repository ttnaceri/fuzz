import assert from 'node:assert/strict';
import test from 'node:test';

function createStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test('desktop Fuzz Client sessions are shared across windows and expire with the app session', async () => {
  const localStorage = createStorage();
  const sessionStorage = createStorage();
  let desktopSessionId = 'app-session-1';
  globalThis.window = {
    localStorage,
    sessionStorage,
    fuzzDesktop: { getSessionId: () => desktopSessionId },
  };

  const { storage: firstWindowStorage } = await import('./storage.js?desktop-session-first');
  const auth = { user: { id: 'user-1' }, token: 'token-1', mode: 'fuzz_client' };
  firstWindowStorage.setAuthSession(auth);
  assert.deepEqual(firstWindowStorage.getAuthSession(), {
    ...auth,
    desktopSessionId: 'app-session-1',
  });
  assert.equal(sessionStorage.getItem('fuzz.auth'), null);

  desktopSessionId = 'app-session-2';
  const { storage: nextAppStorage } = await import('./storage.js?desktop-session-next');
  assert.equal(nextAppStorage.getAuthSession(), null);
  assert.equal(localStorage.getItem('fuzz.auth.session'), null);
});

test('web Fuzz Client sessions remain scoped to browser session storage', async () => {
  const localStorage = createStorage();
  const sessionStorage = createStorage();
  globalThis.window = { localStorage, sessionStorage };

  const { storage } = await import('./storage.js?web-session');
  const auth = { user: { id: 'user-2' }, token: 'token-2', mode: 'fuzz_client' };
  storage.setAuthSession(auth);

  assert.deepEqual(storage.getAuthSession(), auth);
  assert.equal(localStorage.getItem('fuzz.auth.session'), null);
});
