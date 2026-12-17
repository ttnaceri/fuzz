import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAssistantIntent } from './aiIntents.js';

test('prepares but never submits a requested wallet top-up', () => {
  assert.deepEqual(
    parseAssistantIntent('Balansimni $1 ga to‘ldirish'),
    { type: 'prepare_top_up', amount: 1 },
  );
  assert.deepEqual(
    parseAssistantIntent('top up my wallet with $2.50'),
    { type: 'prepare_top_up', amount: 2.5 },
  );
});

test('requires a clear amount and rejects unsupported balance mutations', () => {
  assert.deepEqual(parseAssistantIntent('balansimni to‘ldir'), { type: 'clarify_top_up' });
  assert.deepEqual(parseAssistantIntent('set my balance to $1'), { type: 'unsupported' });
  assert.deepEqual(parseAssistantIntent('transfer $5 from my wallet'), { type: 'unsupported' });
  assert.deepEqual(parseAssistantIntent('top up my balance by $5001'), { type: 'unsupported' });
});

test('recognizes read-only balance checks and a fixed set of navigation targets', () => {
  assert.deepEqual(parseAssistantIntent('balansim qancha?'), { type: 'read_balance' });
  assert.deepEqual(parseAssistantIntent('open my library'), { type: 'navigate', path: '/library' });
  assert.deepEqual(parseAssistantIntent('do‘konni och'), { type: 'navigate', path: '/store' });
});

test('does not execute unknown or oversized prompts', () => {
  assert.deepEqual(parseAssistantIntent('delete my account'), { type: 'unsupported' });
  assert.deepEqual(parseAssistantIntent('x'.repeat(241)), { type: 'unsupported' });
});
