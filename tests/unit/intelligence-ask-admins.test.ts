import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ default: {} }));
const { askAdminsText } = await import('@/lib/intelligence/settings/admins');

describe('askAdminsText', () => {
  it('names who to ask, in plain words', () => {
    expect(askAdminsText({ names: ['Ada'], more: false })).toBe(
      'Ask Ada if you would like it turned on.'
    );
    expect(askAdminsText({ names: ['Ada', 'Grace'], more: false })).toBe(
      'Ask Ada or Grace if you would like it turned on.'
    );
    expect(askAdminsText({ names: ['Ada', 'Grace', 'Linus'], more: false })).toBe(
      'Ask Ada, Grace or Linus if you would like it turned on.'
    );
  });

  it('says there are more, and falls back when nobody is listed', () => {
    expect(askAdminsText({ names: ['Ada', 'Grace', 'Linus'], more: true })).toBe(
      'Ask Ada, Grace, Linus or another administrator if you would like it turned on.'
    );
    expect(askAdminsText({ names: [], more: false })).toBe(
      'Ask an administrator if you would like it turned on.'
    );
  });
});
