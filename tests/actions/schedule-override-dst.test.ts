import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({
  default: {
    onCallSchedule: { findUnique: async () => ({ timeZone: 'America/New_York' }) },
  },
}));
vi.mock('@/lib/rbac', () => ({
  assertAdmin: vi.fn(),
  assertAdminOrResponder: vi.fn(),
  assertCanCreateScheduleOverride: async () => ({ id: 'user-1' }),
}));
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/schedules/mutations', () => ({ createScheduleOverrideMutation: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { createOverride } from '@/app/(app)/schedules/actions';

function form(start: string, end: string) {
  const data = new FormData();
  data.set('userId', 'user-2');
  data.set('start', start);
  data.set('end', end);
  return data;
}

describe('createOverride DST handling', () => {
  it('explains a repeated fall-back hour instead of calling it an invalid format', async () => {
    const result = await createOverride('sched-1', form('2026-11-01T01:30', '2026-11-01T05:00'));
    expect(JSON.stringify(result)).toMatch(/daylight-saving/);
  });

  it('keeps the format error for malformed input', async () => {
    const result = await createOverride('sched-1', form('tomorrow', '2026-11-01T05:00'));
    expect(JSON.stringify(result)).toMatch(/Invalid date format/);
  });
});
