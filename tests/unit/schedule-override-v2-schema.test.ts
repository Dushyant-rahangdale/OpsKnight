import { describe, expect, it } from 'vitest';
import { ScheduleOverrideV2Schema } from '@/lib/api-v2/validation';

describe('ScheduleOverrideV2Schema', () => {
  const base = {
    userId: 'u1',
    startDate: '2026-01-01T00:00:00Z',
    endDate: '2026-01-01T01:00:00Z',
  };

  it('treats an empty replacesUserId as no replacement', () => {
    expect(
      ScheduleOverrideV2Schema.parse({ ...base, replacesUserId: '  ' }).replacesUserId
    ).toBeNull();
    expect(ScheduleOverrideV2Schema.parse({ ...base, replacesUserId: 'u2' }).replacesUserId).toBe(
      'u2'
    );
    expect(ScheduleOverrideV2Schema.parse(base).replacesUserId).toBeUndefined();
  });
});
