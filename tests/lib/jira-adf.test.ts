import { describe, expect, it } from 'vitest';
import { toADF } from '@/lib/jira';

describe('toADF', () => {
  it('keeps paragraphs, line breaks and links from plain text', () => {
    expect(toADF('Line one\nsee https://ex.com/a\n\nSecond').content).toEqual([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Line one' },
          { type: 'hardBreak' },
          { type: 'text', text: 'see ' },
          {
            type: 'text',
            text: 'https://ex.com/a',
            marks: [{ type: 'link', attrs: { href: 'https://ex.com/a' } }],
          },
        ],
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'Second' }] },
    ]);
  });

  it('never emits an empty paragraph', () => {
    expect(toADF('').content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: ' ' }] },
    ]);
  });
});
