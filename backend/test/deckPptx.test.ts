import { describe, expect, it } from 'vitest';

import { textHeight } from '../src/services/deckPptx.js';

const body = (text: string) => ({ text, size: 8, color: '#000000', lh: 1.42 });

describe('PowerPoint text measuring', () => {
  it('counts wrapped lines, so a long caption needs more room than a short one', () => {
    const short = textHeight([body('Garden lights after dark.')], 261);
    const long = textHeight([body('Marble walls, soft cove lighting and a balcony just off the master bedroom, with a view of the garden.')], 261);
    expect(short).toBeCloseTo(8 * 1.42, 5);
    expect(long).toBeGreaterThanOrEqual(2 * 8 * 1.42);
  });

  it('wraps more in a narrow box and adds the space before each later paragraph', () => {
    const text = 'Floor-to-ceiling glass doors open the living room onto a deck and the garden beyond.';
    expect(textHeight([body(text)], 100)).toBeGreaterThan(textHeight([body(text)], 300));
    const stack = textHeight([{ text: 'TITLE', size: 14, color: '#000000', lh: 1.14 }, { ...body('Caption'), before: 4 }], 300);
    expect(stack).toBeCloseTo(14 * 1.14 + 4 + 8 * 1.42, 5);
  });
});
