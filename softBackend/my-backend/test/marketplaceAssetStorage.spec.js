import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import {
  ensureMarketplaceSchema,
  MARKETPLACE_ASSET_MAX_BYTES,
  normalizeMarketplaceAssetBytes,
  normalizeMarketplaceCaseContents,
  parseMarketplacePrice,
  readMarketplaceAssetBody,
} from '../src/utils/marketplace.js';

describe('marketplace D1 asset storage', () => {
  it('enforces the $0.03 skin price minimum while allowing free mods and products', () => {
    expect(parseMarketplacePrice(0.02, { minimum: 0.03 })).toBeNull();
    expect(parseMarketplacePrice(0.03, { minimum: 0.03 })).toBe(0.03);
    expect(parseMarketplacePrice(0, { allowFree: true })).toBe(0);
    expect(parseMarketplacePrice(0, { minimum: 0.01 })).toBeNull();
  });

  it('requires unique case prizes whose probabilities total exactly 100%', () => {
    expect(normalizeMarketplaceCaseContents([
      { skinItemId: 'skin-a', probability: 25.5 },
      { skinItemId: 'skin-b', probability: 74.5 },
    ])).toEqual([
      { skinItemId: 'skin-a', probability: 25.5 },
      { skinItemId: 'skin-b', probability: 74.5 },
    ]);
    expect(normalizeMarketplaceCaseContents([
      { skinItemId: 'skin-a', probability: 50 },
      { skinItemId: 'skin-a', probability: 50 },
    ])).toBeNull();
    expect(normalizeMarketplaceCaseContents([
      { skinItemId: 'skin-a', probability: 99.99 },
    ])).toBeNull();
  });

  it('accepts files up to 1.5 MB and rejects larger streamed uploads', async () => {
    const accepted = new Uint8Array(MARKETPLACE_ASSET_MAX_BYTES);
    const result = await readMarketplaceAssetBody(new Response(accepted).body);
    expect(result.byteLength).toBe(MARKETPLACE_ASSET_MAX_BYTES);

    const oversized = new Uint8Array(MARKETPLACE_ASSET_MAX_BYTES + 1);
    await expect(readMarketplaceAssetBody(new Response(oversized).body))
      .rejects.toThrow('ASSET_SIZE_LIMIT_EXCEEDED');
  });

  it('accepts skin files up to 10 MB without changing the general asset limit', async () => {
    const skin = new Uint8Array(10_000_000);
    const result = await readMarketplaceAssetBody(new Response(skin).body, 10_000_000);
    expect(result.byteLength).toBe(10_000_000);

    await expect(readMarketplaceAssetBody(
      new Response(new Uint8Array(10_000_001)).body,
      10_000_000,
    )).rejects.toThrow('ASSET_SIZE_LIMIT_EXCEEDED');

    await expect(readMarketplaceAssetBody(
      new Response(new Uint8Array(1_500_001)).body,
    )).rejects.toThrow('ASSET_SIZE_LIMIT_EXCEEDED');
  });

  it('round-trips an uploaded file as a D1 BLOB', async () => {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY,
        supports_mods INTEGER NOT NULL DEFAULT 0,
        developer_id TEXT
      )
    `).run();
    await ensureMarketplaceSchema(env.DB);
    const assetKey = crypto.randomUUID();
    const source = new Uint8Array([0, 1, 127, 128, 255]);

    try {
      await env.DB.prepare(`
        INSERT INTO creator_assets (asset_key, owner_id, size_bytes, file_name, file_data)
        VALUES (?, ?, ?, ?, ?)
      `).bind(assetKey, 'd1-asset-test', source.byteLength, 'test.zip', source.buffer).run();
      const stored = await env.DB.prepare(
        'SELECT file_data FROM creator_assets WHERE asset_key = ?'
      ).bind(assetKey).first();

      expect(normalizeMarketplaceAssetBytes(stored.file_data)).toEqual(source);
    } finally {
      await env.DB.prepare('DELETE FROM creator_assets WHERE asset_key = ?').bind(assetKey).run();
    }
  });
});
