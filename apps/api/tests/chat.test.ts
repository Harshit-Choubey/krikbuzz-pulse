import { describe, expect, it } from 'vitest';
import { containsAbuse, normalizeForModeration } from '../src/routes/chat.js';

describe('Chat moderation normalization and filter', () => {
  it('strips zero-width characters and normalizes leetspeak', () => {
    expect(normalizeForModeration('f\u200Bu\u200Bc\u200Bk')).toBe('fuck');
    expect(containsAbuse('f\u200Bu\u200Bc\u200Bk')).toBe(true);
    expect(containsAbuse('b$dk')).toBe(true);
    expect(containsAbuse('chut1y4')).toBe(true);
  });

  it('catches English and Hinglish abuse while allowing normal cricket chat', () => {
    expect(containsAbuse('What a shot by Kohli!')).toBe(false);
    expect(containsAbuse('India needs 12 runs in 6 balls')).toBe(false);
    expect(containsAbuse('you are a bhosdike')).toBe(true);
    expect(containsAbuse('mc bowler')).toBe(true);
  });
});
