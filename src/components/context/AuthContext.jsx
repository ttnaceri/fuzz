// src/components/context/AuthContext.jsx
import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authService } from '../services/authService.js';
import { realtimeClient } from '../services/realtimeClient.js';
import { storage, saveAccount, removeAccount, getSavedAccounts } from '../utils/storage.js';
import { STORAGE_KEYS } from '../utils/constants.js';

export const AuthContext = createContext(null);

function normalizeUser(rawUser) {
  if (!rawUser) return null;
  const balanceNum = rawUser.balance != null ? Number(rawUser.balance) : 0;
  return {
    ...rawUser,
    balance: isNaN(balanceNum) ? 0 : Math.round(balanceNum * 100) / 100,
  };
}

function getStoredAuth() {
  return storage.getAuth() || storage.getAuthSession();
}

function getAuthSource() {
  if (storage.getAuth()?.token) return 'local';
  if (storage.getAuthSession()?.token) return 'session';
  return null;
}

function getTokenExpiryMs(token) {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const claims = JSON.parse(window.atob(padded));
    return Number.isFinite(claims.exp) ? claims.exp * 1000 : null;
  } catch {
    return null;
  }
}

function isExpired(auth) {
  const expiresAt = getTokenExpiryMs(auth?.token || '');
  return expiresAt !== null && expiresAt <= Date.now();
}

function clearStoredAuth(source, auth) {
  if (source === 'session') {
    storage.clearAuthSession();
  } else {
    storage.clearAuth();
    if (!auth?.mode || auth.mode === 'my_device') {
      if (auth?.user?.id) removeAccount(auth.user.id);
    }
  }
  closeDesktopGameWindow();
}

function closeDesktopGameWindow() {
  if (!window.fuzzDesktop?.closeGameWindow) return;
  window.fuzzDesktop.closeGameWindow().catch((error) => {
    console.error('[desktop] Could not close the game after sign-out:', error);
  });
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const refreshRequestId = useRef(0);

  const refreshUser = useCallback(async () => {
    const requestId = ++refreshRequestId.current;
    const cached = getStoredAuth();
    const source = getAuthSource();
    if (!cached?.user?.id) return null;
    if (isExpired(cached)) {
      clearStoredAuth(source, cached);
      setUser(null);
      return null;
    }

    try {
      const res = await authService.me();
      const currentAuth = getStoredAuth();
      if (
        requestId !== refreshRequestId.current ||
        getAuthSource() !== source ||
        currentAuth?.token !== cached.token
      ) return null;
      if (!res?.user) return null;
      const normalized = normalizeUser(res.user);
      if (source === 'session') {
        storage.setAuthSession({ ...cached, user: normalized });
      } else {
        storage.setAuth({ ...cached, user: normalized });
        if (!cached.mode || cached.mode === 'my_device') saveAccount(normalized, cached.token);
      }
      setUser(normalized);
      return normalized;
    } catch (e) {
      const currentAuth = getStoredAuth();
      if (
        requestId === refreshRequestId.current &&
        getAuthSource() === source &&
        currentAuth?.token === cached.token &&
        (e?.status === 401 || e?.status === 403)
      ) {
        clearStoredAuth(source, cached);
        setUser(null);
      }
      return null;
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => { setIsOffline(false); refreshUser(); };
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [refreshUser]);

  useEffect(() => {
    const handleAuthStorage = (event) => {
      if (event.key !== STORAGE_KEYS.auth && event.key !== STORAGE_KEYS.authSession) return;
      const cached = getStoredAuth();
      if (!cached?.user) {
        refreshRequestId.current += 1;
        setUser(null);
        closeDesktopGameWindow();
        return;
      }
      setUser(normalizeUser(cached.user));
      refreshUser().catch(() => {});
    };
    window.addEventListener('storage', handleAuthStorage);
    return () => window.removeEventListener('storage', handleAuthStorage);
  }, [refreshUser]);

  const setSession = useCallback((sessionUser, sessionToken, mode = 'local') => {
    if (!sessionUser || !sessionToken) return;
    refreshRequestId.current += 1;
    const normalized = normalizeUser(sessionUser);
    const authMode = mode === 'session'
      ? 'fuzz_client'
      : mode === 'local' ? 'my_device' : mode;
    const sessionAuth = { user: normalized, token: sessionToken, mode: authMode };
    if (authMode === 'fuzz_client') {
      storage.clearAuth();
      storage.setAuthSession(sessionAuth);
    } else {
      storage.clearAuthSession();
      storage.setAuth(sessionAuth);
      if (authMode === 'my_device') saveAccount(normalized, sessionToken);
    }
    setUser(normalized);
  }, []);

  useEffect(() => {
    const cached = getStoredAuth();
    if (cached?.user) {
      if (isExpired(cached)) {
        clearStoredAuth(getAuthSource(), cached);
      } else {
        setUser(normalizeUser(cached.user));
        refreshUser().catch(() => {});
      }
    }
    setLoading(false);
  }, [refreshUser]);

  useEffect(() => {
    if (!user) return;
    const checkSession = () => {
      const cached = getStoredAuth();
      if (cached && isExpired(cached)) {
        clearStoredAuth(getAuthSource(), cached);
        setUser(null);
        return;
      }
      refreshUser().catch(() => {});
    };
    const cached = getStoredAuth();
    const expiresAt = getTokenExpiryMs(cached?.token || '');
    const expiryDelay = expiresAt === null ? null : expiresAt - Date.now();
    const timeout = expiryDelay === null || expiryDelay > 2147483647
      ? null
      : setTimeout(checkSession, Math.max(0, expiryDelay));
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') checkSession();
    };
    window.addEventListener('focus', checkSession);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (timeout !== null) clearTimeout(timeout);
      window.removeEventListener('focus', checkSession);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [user, refreshUser]);

  useEffect(() => {
    if (!user?.id) {
      realtimeClient.stop();
      return undefined;
    }

    realtimeClient.start(user.id);
    const unsubscribe = realtimeClient.subscribe('account.updated', () => {
      refreshUser().catch((error) => {
        console.error('[realtime] Could not refresh account data:', error);
      });
    });
    const unsubscribeReconnect = realtimeClient.subscribe('connection.restored', () => {
      refreshUser().catch((error) => {
        console.error('[realtime] Could not resync account data:', error);
      });
    });
    return () => {
      unsubscribe();
      unsubscribeReconnect();
      realtimeClient.stop(user.id);
    };
  }, [user?.id, refreshUser]);

  useEffect(() => {
    if (!user?.id) return undefined;
    const interval = setInterval(() => {
      if (!realtimeClient.isConnected() && document.visibilityState === 'visible' && navigator.onLine) {
        refreshUser().catch((error) => {
          console.error('[auth] Could not refresh the signed-in user:', error);
        });
      }
    }, 30_000);
    return () => clearInterval(interval);
  }, [user?.id, refreshUser]);

  useEffect(() => {
    if (!user?.id) return undefined;

    const updatePresence = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      authService.presence().catch((error) => {
        if (error?.code !== 'NETWORK_ERROR') {
          console.error('[presence] Faol holatni yangilab bo‘lmadi:', error);
        }
      });
    };

    updatePresence();
    const interval = setInterval(updatePresence, 60_000);
    document.addEventListener('visibilitychange', updatePresence);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', updatePresence);
    };
  }, [user?.id]);

  useEffect(() => {
    if (!window.fuzzDesktop || !user?.telegram_id) return;
    window.fuzzDesktop.ensureAccountData(user).catch((error) => {
      console.error('[desktop] Could not sync local account files:', error);
    });
  }, [user?.id, user?.telegram_id, user?.username, user?.email, user?.role, user?.balance]);

  const login = useCallback(async (credentials) => {
    return authService.login(credentials);
  }, []);

  // Faqat joriy sessiyani tozalaydi (logout tugmasi uchun emas — signOut ishlatiladi)
  const logout = useCallback(async () => {
    refreshRequestId.current += 1;
    try { await authService.logout(); } catch (e) {}
    closeDesktopGameWindow();
    const currentId = user?.id;
    setUser(null);
    storage.clearAuth();
    storage.clearAuthSession();
    if (currentId) removeAccount(currentId);
  }, [user]);

  const switchAccount = useCallback((accountUser, accountToken) => {
    refreshRequestId.current += 1;
    closeDesktopGameWindow();
    const normalized = normalizeUser(accountUser);
    setUser(normalized);
    storage.clearAuthSession();
    storage.setAuth({ user: normalized, token: accountToken, mode: 'my_device' });
    saveAccount(normalized, accountToken);
  }, []);

  /**
   * Sign Out:
   *  1) Serverdan joriy sessiyani bekor qiladi.
   *  2) Joriy akkauntni savedAccounts dan O'CHIRADI (phantom bo'lmasin).
   *  3) Agar boshqa saqlangan akkaunt bo'lsa — o'shanga o'tadi va userni qaytaradi.
   *  4) Aks holda null qaytaradi.
   * @returns {Promise<object|null>} nextUser yoki null
   */
  const signOut = useCallback(async () => {
    refreshRequestId.current += 1;
    const currentUserId = user?.id;

    try { await authService.logout(); } catch (e) {}
    closeDesktopGameWindow();

    // 1) Joriy akkauntni ro'yxatdan olib tashlaymiz
    if (currentUserId) {
      removeAccount(currentUserId);
    }

    // 2) Qolgan akkauntlarni tekshiramiz (endi joriy akkaunt yo'q)
    const remaining = (getSavedAccounts() || []).filter(a => a.user?.id !== currentUserId);

    if (remaining.length > 0) {
      // Eng oxirgi ishlatilganini tanlaymiz (saveAccount lastUsed bo'yicha sortlaydi)
      const nextAccount = remaining[0];
      const normalized = normalizeUser(nextAccount.user);
      setUser(normalized);
      storage.clearAuthSession();
      storage.setAuth({ user: normalized, token: nextAccount.token, mode: 'my_device' });
      saveAccount(normalized, nextAccount.token); // lastUsed yangilanadi
      return normalized;
    }

    // 3) Boshqa akkaunt yo'q — to'liq chiqamiz
    setUser(null);
    storage.clearAuth();
    storage.clearAuthSession();
    return null;
  }, [user]);

  const removeSavedAccount = useCallback((userId) => {
    removeAccount(userId);
  }, []);

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: !!user,
      isAdmin: !!user && (
        user.role === 'admin' ||
        user.role === 'super_admin' ||
        (Array.isArray(user.permissions) && user.permissions.length > 0)
      ),
      loading,
      isOffline,
      login,
      logout,
      signOut,
      switchAccount,
      removeSavedAccount,
      getSavedAccounts,
      refreshUser,
      setSession,
    }),
    [user, loading, isOffline, login, logout, signOut, switchAccount, removeSavedAccount, refreshUser, setSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}