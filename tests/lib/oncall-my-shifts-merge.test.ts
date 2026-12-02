import { describe, expect, it } from 'vitest';
import { mergeBlocks } from '@/lib/oncall-my-shifts';

const block = (scheduleId: string, start: string, end: string) => ({
  userId: 'u1',
  scheduleId,
  start: new Date(start),
  end: new Date(end),
  user: { name: 'U' },
});

describe('mergeBlocks', () => {
  it('merges back-to-back blocks of one schedule even with another schedule in between', () => {
    const merged = mergeBlocks([
      block('A', '2026-01-01T00:00:00Z', '2026-01-01T08:00:00Z'),
      block('B', '2026-01-01T04:00:00Z', '2026-01-01T06:00:00Z'),
      block('A', '2026-01-01T08:00:00Z', '2026-01-01T16:00:00Z'),
    ] as never);
    expect(merged.map(s => [s.scheduleId, new Date(s.end).toISOString()])).toEqual([
      ['A', '2026-01-01T16:00:00.000Z'],
      ['B', '2026-01-01T06:00:00.000Z'],
    ]);
  });
});
