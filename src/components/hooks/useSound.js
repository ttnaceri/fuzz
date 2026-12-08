import { useEffect, useRef } from 'react';
import { isNotificationSoundEnabled } from '../utils/preferences.js';

let isUnlocked = false;
let notificationAudio = null;

function getNotificationAudio() {
  if (!notificationAudio && typeof Audio !== 'undefined') {
    notificationAudio = new Audio('/sound/notification.mp3');
  }
  return notificationAudio;
}

export function playNotificationSound() {
  if (!isUnlocked || !isNotificationSoundEnabled()) return;

  const audio = getNotificationAudio();
  if (!audio) return;

  audio.currentTime = 0;
  audio.volume = 0.5;
  audio.play().catch((error) => console.warn('Notification audio failed:', error));
}

export function stopNotificationSound() {
  if (!notificationAudio) return;
  notificationAudio.pause();
  notificationAudio.currentTime = 0;
}

export function useSound() {
  const audioRef = useRef(null);

  useEffect(() => {
    audioRef.current = getNotificationAudio();

    const unlockAudio = () => {
      isUnlocked = true;
      if (audioRef.current) {
        audioRef.current.volume = 0;
        audioRef.current.play().then(() => {
          audioRef.current.pause();
          audioRef.current.currentTime = 0;
          audioRef.current.volume = 0.5;
        }).catch(() => {});
      }
      document.removeEventListener('pointerdown', unlockAudio);
      document.removeEventListener('keydown', unlockAudio);
    };

    document.addEventListener('pointerdown', unlockAudio, { once: true });
    document.addEventListener('keydown', unlockAudio, { once: true });

    return () => {
      document.removeEventListener('pointerdown', unlockAudio);
      document.removeEventListener('keydown', unlockAudio);
    };
  }, []);

  return { playNotification: playNotificationSound };
}