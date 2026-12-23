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

describe('QR scanner account selector translations', () => {
  it('provides an account label and selection prompt in every supported language', () => {
    for (const language of ['uz', 'ru', 'en']) {
      assert.ok(translations[language].auth.qrScannerAccountLabel, `${language}.auth.qrScannerAccountLabel should be translated`);
      assert.ok(translations[language].auth.qrScannerChooseAccount, `${language}.auth.qrScannerChooseAccount should be translated`);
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

describe('Image upload translations', () => {
  it('provides all image upload instructions and profile labels in every language', () => {
    const uploadKeys = ['drop', 'paste', 'choose', 'uploading', 'remove', 'invalidType', 'tooLarge', 'uploadFailed', 'success'];

    for (const language of ['uz', 'ru', 'en']) {
      for (const key of uploadKeys) {
        assert.ok(translations[language].imageUpload[key], `${language}.imageUpload.${key} should be translated`);
      }
      assert.ok(translations[language].profile.avatar, `${language}.profile.avatar should be translated`);
    }
  });
});

describe('Image crop translations', () => {
  it('provides square crop controls in every supported language', () => {
    for (const language of ['uz', 'ru', 'en']) {
      for (const key of ['title', 'instruction', 'zoom', 'cancel', 'confirm', 'failed']) {
        assert.ok(translations[language].imageCrop[key], `${language}.imageCrop.${key} should be translated`);
      }
    }
  });
});

describe('Friends chat translations', () => {
  it('provides keyboard and image attachment labels in every supported language', () => {
    for (const language of ['uz', 'ru', 'en']) {
      for (const key of ['messageKeyboardHint', 'chooseImage', 'removeSelectedImage', 'imageAttachment', 'imageCaptionTooLong']) {
        assert.ok(translations[language].community[key], `${language}.community.${key} should be translated`);
      }
    }
  });
});

describe('Recommendations and notification translations', () => {
  it('provides recommendation and notification controls in every supported language', () => {
    for (const language of ['uz', 'ru', 'en']) {
      for (const key of ['title', 'description', 'empty', 'addGames', 'loadError']) {
        assert.ok(translations[language].recommendations[key], `${language}.recommendations.${key} should be translated`);
      }
      for (const key of ['allNotices', 'unreadNotices', 'readNotices', 'markAllRead', 'markAllReadSuccess']) {
        assert.ok(translations[language].discover[key], `${language}.discover.${key} should be translated`);
      }
    }
  });
});

describe('Admin user deletion translations', () => {
  it('provides clear delete labels and irreversible-action confirmations in every language', () => {
    for (const language of ['uz', 'ru', 'en']) {
      for (const key of ['deleteUser', 'deleteUserConfirm', 'deleteUserSuccess']) {
        assert.ok(translations[language].admin[key], `${language}.admin.${key} should be translated`);
      }
    }
  });
});

describe('Multiplayer backend management translations', () => {
  it('provides edit, delete, confirmation, and result messages in every language', () => {
    const keys = [
      'multiplayerEdit',
      'multiplayerCancel',
      'multiplayerUpdateError',
      'multiplayerDelete',
      'multiplayerDeleteConfirm',
      'multiplayerDeleted',
      'multiplayerDeleteError',
    ];

    for (const language of ['uz', 'ru', 'en']) {
      for (const key of keys) {
        assert.ok(translations[language].admin[key], `${language}.admin.${key} should be translated`);
      }
    }
  });
});

describe('Fuzz AI translations', () => {
  it('provides all assistant interface messages in every supported language', () => {
    const keys = [
      'title',
      'description',
      'checkingAccess',
      'loginRequired',
      'permissionRequired',
      'welcome',
      'welcomeLimited',
      'walletSuperAdminOnly',
      'usersFound',
      'randomUser',
      'walletConfirmed',
      'gameNotInstalled',
      'requestFailed',
      'messageLabel',
      'placeholder',
      'send',
      'thinking',
      'safetyNote',
      'walletProposalTitle',
      'walletProposalDetails',
      'adminActionTitle',
      'adminActionConfirmed',
      'adminActionWarning',
      'adminActionTitle',
      'adminActionConfirmed',
      'processing',
      'confirm',
      'cancel',
      'actionCompleted',
      'actionCancelled',
      'gameCandidates',
      'noGamesFound',
      'uninstall',
      'desktopOnly',
      'desktopOnlyShort',
    ];

    for (const language of ['uz', 'ru', 'en']) {
      for (const key of keys) {
        assert.ok(
          translations[language].header.aiAssistant[key],
          `${language}.header.aiAssistant.${key} should be translated`,
        );
      }
    }
  });
});

describe('AI role permission translation', () => {
  it('provides the permission label in every supported language', () => {
    for (const language of ['uz', 'ru', 'en']) {
      assert.ok(translations[language].admin.useAiPermission);
    }
  });
});
