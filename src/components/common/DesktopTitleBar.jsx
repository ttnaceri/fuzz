import { useEffect, useState } from 'react';
import './DesktopTitleBar.css';

export default function DesktopTitleBar({ isFuzzVisionMode = false, onEnterFuzzVision }) {
  const [isMaximized, setIsMaximized] = useState(false);
  const [visionError, setVisionError] = useState('');

  useEffect(() => {
    if (!window.fuzzDesktop) return undefined;
    let active = true;
    window.fuzzDesktop.isWindowMaximized()
      .then((maximized) => {
        if (active) setIsMaximized(maximized);
      })
      .catch((error) => console.error('[desktop] Could not read window state:', error));
    const unsubscribe = window.fuzzDesktop.onWindowState((state) => {
      setIsMaximized(Boolean(state?.maximized));
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  if (!window.fuzzDesktop || isFuzzVisionMode) return null;

  const controlWindow = (action) => {
    window.fuzzDesktop.controlWindow(action).catch((error) => {
      console.error(`[desktop] Window action "${action}" failed:`, error);
    });
  };

  const enterFuzzVision = async () => {
    const result = await onEnterFuzzVision?.();
    if (!result?.success) {
      const message = result?.error || 'Unknown error.';
      setVisionError(message);
      console.error('[desktop] Could not enable Fuzz Vision:', message);
      return;
    }
    setVisionError('');
  };

  return (
    <header className="desktop-titlebar">
      <div
        className="desktop-titlebar__brand"
        onDoubleClick={() => controlWindow('toggle-maximize')}
      >
        <img src="/image/logo.png" alt="" />
        <span>Fuzz</span>
      </div>
      <div className="desktop-titlebar__controls">
        {visionError && <span className="desktop-titlebar__error" role="alert">{visionError}</span>}
        <button
          type="button"
          className="desktop-titlebar__button desktop-titlebar__button--vision"
          aria-label="Enter Fuzz Vision"
          title="Fuzz Vision"
          onClick={enterFuzzVision}
        >
          <i className="fa-solid fa-vr-cardboard" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="desktop-titlebar__button"
          aria-label="Minimize"
          title="Minimize"
          onClick={() => controlWindow('minimize')}
        >
          <i className="fa-solid fa-minus" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="desktop-titlebar__button"
          aria-label={isMaximized ? 'Restore' : 'Maximize'}
          title={isMaximized ? 'Restore' : 'Maximize'}
          onClick={() => controlWindow('toggle-maximize')}
        >
          <i className={`fa-regular ${isMaximized ? 'fa-window-restore' : 'fa-square'}`} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="desktop-titlebar__button desktop-titlebar__button--close"
          aria-label="Close"
          title="Close"
          onClick={() => controlWindow('close')}
        >
          <i className="fa-solid fa-xmark" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
