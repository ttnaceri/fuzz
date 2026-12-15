export function isMobileDevice() {
  if (typeof navigator === 'undefined') return false;

  if (typeof navigator.userAgentData?.mobile === 'boolean') {
    return navigator.userAgentData.mobile;
  }

  const userAgent = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|IEMobile|Windows Phone|BlackBerry|Opera Mini/i.test(userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isMobileOrTabletDevice() {
  if (typeof navigator === 'undefined') return false;
  if (navigator.userAgentData?.mobile === true) return true;

  const userAgent = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|IEMobile|Windows Phone|BlackBerry|Opera Mini|Tablet|PlayBook|Silk/i.test(userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isFuzzMobileApp() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches
    || navigator.standalone === true;
  const userAgent = navigator.userAgent || '';
  const isAndroidWebView = /Android/i.test(userAgent) && /;\s*wv\b/i.test(userAgent);
  return Boolean((standalone && isMobileDevice()) || isAndroidWebView || window.fuzzMobile);
}
