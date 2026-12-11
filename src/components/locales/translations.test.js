import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { translations } from './translations.js';

describe('Choose Fuzz Login translations', () => {
  it('provides every page and session message in all supported languages', () => {
    const keys = [
      'chooseFuzzLoginTitle',
      'chooseFuzzLoginDescription',
      'fuzzLoginFormat',
      'saveFuzzLogin',
      'fuzzLoginSaved',
      'fuzzLoginSessionExpired',
    ];

    for (const language of ['uz', 'ru', 'en']) {
      for (const key of keys) {
        assert.ok(translations[language].auth[key], `${language}.${key} should be translated`);
      }
    }
  });
});
