import { describe, expect, it } from 'vitest';
import { normalizeGameInstallUrl } from './gameMetadata.js';

describe('game install URL metadata', () => {
  it('treats a blank optional installation URL as absent and normalizes HTTP URLs', () => {
    expect(normalizeGameInstallUrl('', 'Game URL')).toBeNull();
    expect(normalizeGameInstallUrl('https://cdn.example/game.zip', 'Archive URL'))
      .toBe('https://cdn.example/game.zip');
  });

  it('rejects unsafe or oversized installation URLs', () => {
    expect(() => normalizeGameInstallUrl('file:///C:/game.zip', 'Archive URL'))
      .toThrow('HTTP yoki HTTPS');
    expect(() => normalizeGameInstallUrl('https://user:password@example.com/game.zip', 'Archive URL'))
      .toThrow('HTTP yoki HTTPS');
    expect(() => normalizeGameInstallUrl(`https://example.com/${'x'.repeat(2048)}`, 'Archive URL'))
      .toThrow('noto‘g‘ri');
  });
});
