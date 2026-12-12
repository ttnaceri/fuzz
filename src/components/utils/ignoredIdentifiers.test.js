import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { splitIgnoredIdentifiers } from './ignoredIdentifiers.js';

describe('splitIgnoredIdentifiers', () => {
  it('accepts one identifier per line or comma-separated values', () => {
    assert.deepEqual(
      splitIgnoredIdentifiers(' @first_user\nperson@example.com, 6465879965 '),
      ['@first_user', 'person@example.com', '6465879965'],
    );
  });

  it('ignores empty separators', () => {
    assert.deepEqual(splitIgnoredIdentifiers('\n,, ; \t'), []);
  });
});
