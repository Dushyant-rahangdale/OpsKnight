import { describe, expect, it } from 'vitest';
import {
  MaintenanceScheduleCreateSchema,
  MaintenanceSchedulePatchSchema,
} from '@/lib/service-maintenance/schedules';

const base = {
  title: 'Patch night',
  serviceIds: ['svc-1'],
  frequency: 'WEEKLY',
  byWeekday: [2],
  timeZone: 'UTC',
  startTime: '02:00',
  durationMinutes: 60,
  startsOn: '2026-02-28',
};

describe('maintenance schedule dates', () => {
  it('accepts real calendar dates, including leap days', () => {
    expect(MaintenanceScheduleCreateSchema.safeParse(base).success).toBe(true);
    expect(
      MaintenanceScheduleCreateSchema.safeParse({ ...base, startsOn: '2028-02-29' }).success
    ).toBe(true);
  });

  it('rejects dates that do not exist instead of rolling them over', () => {
    for (const startsOn of ['2026-02-31', '2026-02-29', '2026-13-01', '2026-04-31']) {
      expect(MaintenanceScheduleCreateSchema.safeParse({ ...base, startsOn }).success).toBe(false);
    }
    expect(MaintenanceSchedulePatchSchema.safeParse({ endsOn: '2026-06-31' }).success).toBe(false);
  });
});
