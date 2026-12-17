import { describe, expect, it } from 'vitest';
import { normalizeMultiplayerBackendUrl } from '../src/utils/multiplayerBackends.js';

describe('multiplayer backend URL validation', () => {
  it('accepts secure service URLs and trims trailing slashes', () => {
    expect(normalizeMultiplayerBackendUrl('https://game.example/api/')).toBe('https://game.example/api');
    expect(normalizeMultiplayerBackendUrl('wss://game.example/socket')).toBe('wss://game.example/socket');
  });

  it('allows insecure protocols only for local development and rejects URL credentials or fragments', () => {
    expect(normalizeMultiplayerBackendUrl('http://localhost:8787/api')).toBe('http://localhost:8787/api');
    expect(normalizeMultiplayerBackendUrl('http://game.example/api')).toBeNull();
    expect(normalizeMultiplayerBackendUrl('https://user:pass@game.example/api')).toBeNull();
    expect(normalizeMultiplayerBackendUrl('https://game.example/api#token')).toBeNull();
    expect(normalizeMultiplayerBackendUrl('javascript:alert(1)')).toBeNull();
  });
});
