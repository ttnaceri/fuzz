import assert from 'node:assert/strict';
import test from 'node:test';
import { isMobileOrTabletDevice } from './device.js';

function withNavigator(value, callback) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value });

  try {
    callback();
  } finally {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous);
    else delete globalThis.navigator;
  }
}

test('mobile and tablet devices use the web app install flow', () => {
  withNavigator({
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile)',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
  }, () => assert.equal(isMobileOrTabletDevice(), true));

  withNavigator({
    userAgentData: { mobile: true },
    userAgent: 'Android',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
  }, () => assert.equal(isMobileOrTabletDevice(), true));

  withNavigator({
    userAgentData: { mobile: false },
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Tablet)',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
  }, () => assert.equal(isMobileOrTabletDevice(), true));

  withNavigator({
    userAgentData: { mobile: false },
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)',
    platform: 'MacIntel',
    maxTouchPoints: 5,
  }, () => assert.equal(isMobileOrTabletDevice(), true));
});

test('desktop devices use the setup installer flow', () => {
  withNavigator({
    userAgentData: { mobile: false },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    platform: 'Win32',
    maxTouchPoints: 0,
  }, () => assert.equal(isMobileOrTabletDevice(), false));
});
