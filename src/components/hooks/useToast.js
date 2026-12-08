import { useCallback, useSyncExternalStore } from 'react';
import { playNotificationSound } from './useSound.js';

let idCounter = 0;
let toasts = [];
const listeners = new Set();

function emitToasts() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getToastsSnapshot() {
  return toasts;
}

export function useToast() {
  const currentToasts = useSyncExternalStore(subscribe, getToastsSnapshot, getToastsSnapshot);

  const dismiss = useCallback((id) => {
    toasts = toasts.filter((toast) => toast.id !== id);
    emitToasts();
  }, []);

  const push = useCallback(
    (message, type = 'info', timeout = 4000) => {
      const id = ++idCounter;
      toasts = [...toasts, { id, message, type }];
      emitToasts();
      playNotificationSound();

      if (timeout > 0) {
        setTimeout(() => dismiss(id), timeout);
      }
      return id;
    },
    [dismiss]
  );

  const success = useCallback((message, timeout) => push(message, 'success', timeout), [push]);
  const error = useCallback((message, timeout) => push(message, 'error', timeout), [push]);
  const info = useCallback((message, timeout) => push(message, 'info', timeout), [push]);
  const warning = useCallback((message, timeout) => push(message, 'warning', timeout), [push]);

  return {
    toasts: currentToasts,
    push,
    success,
    error,
    info,
    warning,
    dismiss,
  };
}

export default useToast;