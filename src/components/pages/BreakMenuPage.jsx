import { useEffect } from 'react';
import { useLanguage } from '../context/useLanguage.js';

export default function BreakMenuPage() {
  const { t } = useLanguage();

  useEffect(() => {
    document.documentElement.classList.add('fuzz-break-menu-open');
    return () => document.documentElement.classList.remove('fuzz-break-menu-open');
  }, []);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') window.fuzzDesktop?.closeBreakMenu();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <main
      className="break-menu-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) window.fuzzDesktop?.closeBreakMenu();
      }}
    >
      <section className="break-menu-card" aria-labelledby="break-menu-title">
        <img src="/image/logo.png" alt="Fuzz" className="break-menu-card__logo" />
        <p className="break-menu-card__eyebrow">FUZZ</p>
        <h1 id="break-menu-title">{t('breakMenu.title')}</h1>
        <p className="break-menu-card__subtitle">{t('breakMenu.subtitle')}</p>
        <button
          className="btn btn-primary break-menu-card__resume"
          type="button"
          onClick={() => window.fuzzDesktop?.closeBreakMenu()}
          autoFocus
        >
          <i className="fa-solid fa-play" aria-hidden="true" />
          {t('breakMenu.resume')}
        </button>
        <p className="break-menu-card__hint">{t('breakMenu.hint')}</p>
      </section>
    </main>
  );
}
