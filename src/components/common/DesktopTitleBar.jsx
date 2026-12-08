import { useEffect, useState } from 'react';
import './DesktopTitleBar.css';

export default function DesktopTitleBar() {
  const [isMaximized, setIsMaximized] = useState(false);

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

  if (!window.fuzzDesktop) return null;

  const controlWindow = (action) => {
    window.fuzzDesktop.controlWindow(action).catch((error) => {
      console.error(`[desktop] Window action "${action}" failed:`, error);
    });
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
