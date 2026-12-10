import { createContext, useState, useEffect } from 'react';
import { translations } from '../locales/translations.js';
import { storage } from '../utils/storage.js';

export const LanguageContext = createContext(null);

function getInitialLanguage() {
  const savedLanguage = localStorage.getItem('fuzz_lang');
  return ['en', 'uz', 'ru'].includes(savedLanguage) ? savedLanguage : 'en';
}

export function LanguageProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    return getInitialLanguage();
  });

  useEffect(() => {
    // Har safar til o'zgarganda localStorage ga saqlash
    localStorage.setItem('fuzz_lang', lang);
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = (newLang) => {
    const hasSignedIn = Boolean(storage.getAuth()?.token || storage.getAuthSession()?.token);
    const isSetupPage = window.location.pathname === '/setup';
    if (['en', 'uz', 'ru'].includes(newLang) && (hasSignedIn || isSetupPage)) {
      setLangState(newLang);
    }
  };

  const t = (key) => {
    const keys = key.split('.');
    let value = translations[lang];
    for (const k of keys) {
      if (value && value[k]) value = value[k];
      else {
        let fallback = translations['en'];
        for (const fk of keys) {
          if (fallback && fallback[fk]) fallback = fallback[fk];
          else return key;
        }
        return fallback;
      }
    }
    return value;
  };

  return (
    <LanguageContext.Provider value={{ lang, setLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
}