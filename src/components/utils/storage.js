/**
 * Safe localStorage + sessionStorage wrapper.
 */
import { STORAGE_KEYS } from './constants.js';

const isBrowser = typeof window !== 'undefined';
const hasLocal = isBrowser && !!window.localStorage;
const hasSession = isBrowser && !!window.sessionStorage;
let cachedDesktopSessionId = '';

function getDesktopSessionId() {
  if (!isBrowser || !window.fuzzDesktop?.getSessionId) return '';
  if (!cachedDesktopSessionId) cachedDesktopSessionId = window.fuzzDesktop.getSessionId();
  return cachedDesktopSessionId;
}

// ==========================================
// localStorage (doimiy — brauzer yopilsa ham qoladi)
// ==========================================
export function getItem(key, fallback = null) {
  if (!hasLocal) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function setItem(key, value) {
  if (!hasLocal) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch { /* ignore */ }
}

export function removeItem(key) {
  if (!hasLocal) return;
  try {
    window.localStorage.removeItem(key);
  } catch { /* ignore */ }
}

// ==========================================
// sessionStorage (vaqtinchalik — brauzer yopilganda o'chadi)
// ==========================================
export function getSessionItem(key, fallback = null) {
  if (!hasSession) return fallback;
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function setSessionItem(key, value) {
  if (!hasSession) return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch { /* ignore */ }
}

export function removeSessionItem(key) {
  if (!hasSession) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch { /* ignore */ }
}

// ==========================================
// storage (asosiy API)
// ==========================================
export const storage = {
  // Auth — doimiy (localStorage)
  getAuth: () => getItem(STORAGE_KEYS.auth, null),
  setAuth: (v) => setItem(STORAGE_KEYS.auth, v),
  clearAuth: () => removeItem(STORAGE_KEYS.auth),

  // Auth — vaqtinchalik (sessionStorage) — Fuzz Client uchun
  getAuthSession: () => {
    if (!isBrowser || !window.fuzzDesktop) return getSessionItem(STORAGE_KEYS.auth, null);
    const auth = getItem(STORAGE_KEYS.authSession, null);
    if (!auth) return null;
    if (auth.desktopSessionId !== getDesktopSessionId()) {
      removeItem(STORAGE_KEYS.authSession);
      return null;
    }
    return auth;
  },
  setAuthSession: (value) => {
    if (!isBrowser || !window.fuzzDesktop) {
      setSessionItem(STORAGE_KEYS.auth, value);
      return;
    }
    setItem(STORAGE_KEYS.authSession, {
      ...value,
      desktopSessionId: getDesktopSessionId(),
    });
  },
  clearAuthSession: () => {
    removeSessionItem(STORAGE_KEYS.auth);
    removeItem(STORAGE_KEYS.authSession);
  },

  // Cart
  getCart: () => getItem(STORAGE_KEYS.cart, []),
  setCart: (v) => setItem(STORAGE_KEYS.cart, v),
  clearCart: () => removeItem(STORAGE_KEYS.cart),

  // Theme
  getTheme: () => getItem(STORAGE_KEYS.theme, 'dark'),
  setTheme: (v) => setItem(STORAGE_KEYS.theme, v),

  // Preferences
  getPrefs: () => getItem(STORAGE_KEYS.preferences, {}),
  setPrefs: (v) => setItem(STORAGE_KEYS.preferences, v),
};

// ==========================================
// YANGI: Ko'p akkauntlarni boshqarish
// ==========================================
const ACCOUNTS_KEY = 'fuzz_accounts';

function hasAccountOrder(account) {
  return Number.isSafeInteger(account?.accountOrder) && account.accountOrder > 0;
}

function ensureAccountOrder(accounts) {
  let nextOrder = Math.max(0, ...accounts.map((account) => (
    hasAccountOrder(account) ? account.accountOrder : 0
  )));
  const legacyOrder = new Map();
  const legacyAccounts = accounts
    .map((account, index) => ({ account, index }))
    .filter(({ account }) => !hasAccountOrder(account))
    .sort((left, right) => (
      (Number(left.account.lastUsed) || 0) - (Number(right.account.lastUsed) || 0) ||
      left.index - right.index
    ));

  legacyAccounts.forEach(({ account }) => legacyOrder.set(account, ++nextOrder));
  if (legacyAccounts.length > 0) {
    setItem(ACCOUNTS_KEY, accounts.map((account) => ({
      ...account,
      accountOrder: hasAccountOrder(account) ? account.accountOrder : legacyOrder.get(account),
    })));
  }

  return accounts.map((account) => ({
    ...account,
    accountOrder: hasAccountOrder(account) ? account.accountOrder : legacyOrder.get(account),
  }));
}

// Barcha saqlangan akkauntlarni olish
export function getSavedAccounts() {
  try {
    const data = localStorage.getItem(ACCOUNTS_KEY);
    return data ? ensureAccountOrder(JSON.parse(data)) : [];
  } catch {
    return [];
  }
}

// Yangi akkauntni ro'yxatga qo'shish (yoki yangilash)
export function saveAccount(user, token) {
  if (!user || !token) return;
  try {
    const accounts = getSavedAccounts();
    const existingIndex = accounts.findIndex(a => a.user.id === user.id);
    const accountOrder = existingIndex >= 0
      ? accounts[existingIndex].accountOrder
      : Math.max(0, ...accounts.map((account) => account.accountOrder)) + 1;
    const newAccount = { user, token, lastUsed: Date.now(), accountOrder };
    
    if (existingIndex >= 0) {
      accounts[existingIndex] = newAccount;
    } else {
      accounts.push(newAccount);
    }
    
    // Eng oxirgi ishlatilganini birinchi qilib saqlaymiz (maksimal 5 ta)
    accounts.sort((a, b) => b.lastUsed - a.lastUsed);
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts.slice(0, 5)));
  } catch { /* ignore */ }
}

// Akkauntni ro'yxatdan o'chirish
export function removeAccount(userId) {
  try {
    const accounts = getSavedAccounts().filter(a => a.user.id !== userId);
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch { /* ignore */ }
}

// Barcha akkauntlarni tozalash
export function clearAllAccounts() {
  localStorage.removeItem(ACCOUNTS_KEY);
}