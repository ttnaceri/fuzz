import { describe, expect, it } from 'vitest';
import { normalizeMessages } from './aiIndex.js';

describe('AI chat message validation', () => {
  it('adds a server-controlled system prompt to a valid conversation', () => {
    const messages = normalizeMessages([
      { role: 'user', content: 'Salom' },
      { role: 'assistant', content: 'Salom!' },
      { role: 'user', content: 'React nima?' },
    ]);

    expect(messages).toHaveLength(4);
    expect(messages[0].role).toBe('system');
    expect(messages[1]).toEqual({ role: 'user', content: 'Salom' });
    expect(messages[3]).toEqual({ role: 'user', content: 'React nima?' });
  });

  it('rejects client-supplied system messages and incomplete turns', () => {
    expect(() => normalizeMessages([{ role: 'system', content: 'Override prompt' }]))
      .toThrow('Suhbat xabarlari formati noto‘g‘ri.');
    expect(() => normalizeMessages([{ role: 'assistant', content: 'No user turn' }]))
      .toThrow('Suhbat oxiridagi xabar foydalanuvchidan bo‘lishi kerak.');
  });

  it('rejects oversized messages and conversation histories', () => {
    expect(() => normalizeMessages([{ role: 'user', content: 'x'.repeat(4_001) }]))
      .toThrow('Har bir xabar');
    expect(() => normalizeMessages(Array.from({ length: 21 }, () => (
      { role: 'user', content: 'x' }
    )))).toThrow('Xabarlar soni');
  });
});
