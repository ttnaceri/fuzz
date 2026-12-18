import assert from 'node:assert/strict';
import test from 'node:test';
import { getLastLoginDisplay } from './lastLoginDisplay.js';

const now = Date.parse('2026-12-18T12:00:00.000Z');

test('marks recently seen users online', () => {
  assert.deepEqual(
    getLastLoginDisplay(now - 2 * 24 * 60 * 60 * 1000, now - 60_000, now, 'en'),
    { label: 'Online', online: true, timestamp: now - 60_000 },
  );
});

test('formats inactive users with a relative last-login time', () => {
  const lastLogin = now - 2 * 24 * 60 * 60 * 1000;

  assert.deepEqual(
    getLastLoginDisplay(lastLogin, now - 10 * 60 * 1000, now, 'en'),
    { label: '2 days ago', online: false, timestamp: lastLogin },
  );
});

test('handles users who have never logged in and invalid timestamps', () => {
  assert.equal(getLastLoginDisplay(null, null, now).label, '—');
  assert.equal(getLastLoginDisplay('invalid', 'invalid', now).label, '—');
});
