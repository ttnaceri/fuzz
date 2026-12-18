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

describe('Marketplace skin and mod translations', () => {
  it('explains skin ownership, folder IDs, and mod installation in every language', () => {
    const keys = ['marketplaceIntro', 'skinFolderId', 'skinFolderIdHint', 'addonsIntro'];

    for (const language of ['uz', 'ru', 'en']) {
      for (const key of keys) {
        assert.ok(translations[language].discover[key], `${language}.discover.${key} should be translated`);
      }
    }
  });

  it('provides case creation, purchase, and opening messages in every language', () => {
    const keys = [
      'case',
      'caseContents',
      'caseRewardSkin',
      'caseProbability',
      'casePurchaseConfirm',
      'casePurchaseSuccess',
      'caseOpenSuccess',
      'buyCase',
      'openCase',
      'caseSellerPaymentNote',
    ];

    for (const language of ['uz', 'ru', 'en']) {
      for (const key of keys) {
        assert.ok(translations[language].discover[key], `${language}.discover.${key} should be translated`);
      }
    }
  });
});

describe('Game filter and public user ID translations', () => {
  it('provides filter labels and account ID labels in every supported language', () => {
    for (const language of ['uz', 'ru', 'en']) {
      for (const key of ['title', 'search', 'allGames', 'freeGames', 'popular', 'newReleases', 'specialOffers', 'categories']) {
        assert.ok(translations[language].gameFilter[key], `${language}.gameFilter.${key} should be translated`);
      }
      assert.ok(translations[language].account.fuzzId, `${language}.account.fuzzId should be translated`);
      assert.ok(translations[language].admin.fuzzId, `${language}.admin.fuzzId should be translated`);
    }
  });
});
