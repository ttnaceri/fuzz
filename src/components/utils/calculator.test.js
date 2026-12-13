import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateExpression } from './calculator.js';

test('calculates arithmetic expressions with precedence and parentheses', () => {
  assert.equal(calculateExpression('2 + 3 * (4 - 1)'), 11);
  assert.equal(calculateExpression('-2.5 / -0.5'), 5);
});

test('rejects invalid expressions and division by zero', () => {
  assert.throws(() => calculateExpression('1 + alert(1)'), { message: 'INVALID_EXPRESSION' });
  assert.throws(() => calculateExpression('(2 + 3'), { message: 'INVALID_EXPRESSION' });
  assert.throws(() => calculateExpression('5 / 0'), { message: 'DIVISION_BY_ZERO' });
});
