import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFriendChatImageMessage,
  getChatImageValidationError,
  MAX_CHAT_IMAGE_BYTES,
  parseFriendChatImageMessage,
} from './friendsChatMessage.js';

const imagePath = '/api/images/123e4567-e89b-12d3-a456-426614174000';

test('validates chat images by supported format and 1 MB limit', () => {
  assert.equal(getChatImageValidationError({ type: 'image/png', size: MAX_CHAT_IMAGE_BYTES }), null);
  assert.equal(getChatImageValidationError({ type: 'application/pdf', size: 10 }), 'invalidType');
  assert.equal(getChatImageValidationError({ type: 'image/jpeg', size: MAX_CHAT_IMAGE_BYTES + 1 }), 'tooLarge');
});

test('round-trips an image attachment and optional caption without accepting external URLs', () => {
  const message = createFriendChatImageMessage(imagePath, 'Salom');
  assert.deepEqual(parseFriendChatImageMessage(message), { url: imagePath, caption: 'Salom' });
  assert.equal(createFriendChatImageMessage('https://example.com/image.png'), null);
  assert.equal(parseFriendChatImageMessage('Oddiy xabar'), null);
});
