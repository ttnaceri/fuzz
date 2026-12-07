import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';
import { isMobileDevice } from '../utils/device.js';

function getHistoryIndex() {
  const index = window.history.state?.idx;
  return Number.isInteger(index) ? index : 0;
}

export default function UrlBar() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const { t } = useLanguage();
  const { info, error } = useToast();
  const initialIndex = useRef(getHistoryIndex());
  const addressUrl = useMemo(() => {
    const origin = window.fuzzDesktop ? 'https://fuzz-tau.vercel.app' : window.location.origin;
    return new URL(`${location.pathname}${location.search}${location.hash}`, origin).href;
  }, [location.pathname, location.search, location.hash]);
  const [historyPosition, setHistoryPosition] = useState({
    current: initialIndex.current,
    max: initialIndex.current,
  });

  useEffect(() => {
    const current = getHistoryIndex();
    setHistoryPosition((previous) => ({
      current,
      max: navigationType === 'PUSH' ? current : Math.max(previous.max, current),
    }));
  }, [location.pathname, location.search, location.hash, location.key, navigationType]);

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(addressUrl);
      info(t('common.urlCopied'));
    } catch {
      error(t('common.urlCopyFailed'));
    }
  };

  return (
    <div className={`urlbar${isMobileDevice() ? ' urlbar--mobile' : ''}`}>
      <div className="container urlbar__inner">
        <button
          type="button"
          className="urlbar__button"
          aria-label={t('common.back')}
          title={t('common.back')}
          disabled={historyPosition.current <= 0}
          onClick={() => navigate(-1)}
        >
          <i className="fa-solid fa-arrow-left" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="urlbar__button"
          aria-label={t('common.forward')}
          title={t('common.forward')}
          disabled={historyPosition.current >= historyPosition.max}
          onClick={() => navigate(1)}
        >
          <i className="fa-solid fa-arrow-right" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="urlbar__address urlbar__address-button"
          aria-label={t('common.copyUrl')}
          title={t('common.copyUrl')}
          onClick={copyUrl}
        >
          <i className="fa-solid fa-globe urlbar__globe" aria-hidden="true" />
          <span className="urlbar__text">{addressUrl}</span>
        </button>

        <button
          type="button"
          className="urlbar__button urlbar__copy"
          aria-label={t('common.copyUrl')}
          title={t('common.copyUrl')}
          onClick={copyUrl}
        >
          <i className="fa-regular fa-copy" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
