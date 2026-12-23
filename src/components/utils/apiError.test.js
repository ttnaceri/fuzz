import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiError, getApiErrorMessage } from './apiError.js';

describe('API error messages', () => {
  it('uses the backend error or message and preserves plain-text errors', () => {
    assert.equal(getApiErrorMessage({ error: 'Ruxsat yo‘q' }, 403), 'Ruxsat yo‘q');
    assert.equal(getApiErrorMessage({ message: 'Topilmadi' }, 404), 'Topilmadi');
    assert.equal(getApiErrorMessage('Worker vaqtincha ishlamayapti', 503), 'Worker vaqtincha ishlamayapti');
  });

  it('uses the HTTP status when the backend did not provide a message', () => {
    assert.equal(getApiErrorMessage(null, 502), 'HTTP xato: 502');
    assert.equal(getApiErrorMessage({ error: '' }, 400), 'HTTP xato: 400');
  });

  it('keeps the backend message and HTTP status available to the UI', () => {
    const error = new ApiError('Ruxsat yo‘q', { status: 403 });
    assert.equal(error.message, 'Ruxsat yo‘q (HTTP 403)');
    assert.equal(error.backendMessage, 'Ruxsat yo‘q');
    assert.equal(error.status, 403);
  });
});
