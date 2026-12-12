import { describe, expect, it, vi } from 'vitest';
import {
  ensureGameEngagementSchema,
  isValidGameSessionId,
  validateGameResultInput,
} from './gameEngagement.js';

describe('game engagement', () => {
  it('creates presence and result tables once per database binding', async () => {
    const statements = [];
    const db = {
      prepare: vi.fn((sql) => {
        statements.push(sql);
        return { run: vi.fn().mockResolvedValue({ success: true }) };
      }),
    };

    await ensureGameEngagementSchema(db);
    await ensureGameEngagementSchema(db);

    expect(statements).toHaveLength(5);
    expect(statements.some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS game_results'))).toBe(true);
    expect(statements.some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS active_game_sessions'))).toBe(true);
  });

  it('validates UUID session identifiers and bounded game result fields', () => {
    const resultId = 'c0a80123-4567-489a-8abc-0123456789ab';
    expect(isValidGameSessionId(resultId)).toBe(true);
    expect(isValidGameSessionId('../outside')).toBe(false);

    expect(validateGameResultInput({
      resultId,
      score: 0,
      outcome: 'win',
      durationSeconds: 30,
      details: { level: 2 },
    })).toMatchObject({
      value: {
        resultId,
        score: 0,
        outcome: 'win',
        durationSeconds: 30,
        detailsJson: '{"level":2}',
      },
    });

    expect(validateGameResultInput({ resultId, score: 1, durationSeconds: 21601 })).toHaveProperty('error');
    expect(validateGameResultInput({ resultId, score: 1, durationSeconds: 1, details: [] })).toHaveProperty('error');
    expect(validateGameResultInput({ resultId, score: '0', durationSeconds: 1 })).toHaveProperty('error');
    expect(validateGameResultInput({ resultId, score: 0, durationSeconds: '1' })).toHaveProperty('error');
    expect(validateGameResultInput({ resultId, durationSeconds: 1 })).toHaveProperty('error');
  });
});
