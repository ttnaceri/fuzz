import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeApiPath } from './apiPath.js';

describe('API path normalization', () => {
  it('adds /api to relative API routes when the configured prefix is empty', () => {
    assert.equal(normalizeApiPath('/cart'), '/api/cart');
    assert.equal(normalizeApiPath('/admin/users'), '/api/admin/users');
    assert.equal(normalizeApiPath('auth/me'), '/api/auth/me');
  });

  it('does not duplicate an existing API or configured prefix', () => {
    assert.equal(normalizeApiPath('/api/auth/login'), '/api/auth/login');
    assert.equal(normalizeApiPath('/api', '/api'), '/api');
    assert.equal(normalizeApiPath('/custom/route', '/custom'), '/custom/route');
    assert.equal(normalizeApiPath('/custom/route', '/custom/'), '/custom/route');
    assert.equal(normalizeApiPath('/custom-route', '/custom'), '/api/custom-route');
  });
});
