import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  channels: vi.fn(),
  inApp: vi.fn(),
  windowShifts: vi.fn(),
  teamMemberFindMany: vi.fn(),
  scheduleFindMany: vi.fn(),
  configFindUnique: vi.fn(),
  configUpsert: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    teamMember: { findMany: mocks.teamMemberFindMany },
    onCallSchedule: { findMany: mocks.scheduleFindMany },
    systemConfig: { findUnique: mocks.configFindUnique, upsert: mocks.configUpsert },
  },
}));
vi.mock('@/lib/user-notifications', () => ({ getUserNotificationChannels: mocks.channels }));
vi.mock('@/lib/in-app-notifications', () => ({ createInAppNotifications: mocks.inApp }));
vi.mock('@/lib/oncall-shifts', () => ({ getWindowOnCallShifts: mocks.windowShifts }));

import {
  canBePagedUrgently,
  warnCoverageGaps,
  warnIfIncomingResponderUnreachable,
} from '@/lib/oncall-readiness';

const shift = {
  scheduleId: 'sch-1',
  userId: 'u-1',
  start: new Date('2026-12-01T09:00:00Z'),
  schedule: { name: 'Primary' },
  user: { name: 'Jane' },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.teamMemberFindMany.mockResolvedValue([{ userId: 'owner-1' }, { userId: 'u-1' }]);
});

describe('incoming responder reachability', () => {
  it('counts only voice, SMS and push as urgent channels', () => {
    expect(canBePagedUrgently(['EMAIL', 'SLACK'])).toBe(false);
    expect(canBePagedUrgently(['EMAIL', 'PUSH'])).toBe(true);
    expect(canBePagedUrgently([])).toBe(false);
  });

  it('stays quiet when the responder can be paged', async () => {
    mocks.channels.mockResolvedValue(['SMS']);
    expect(await warnIfIncomingResponderUnreachable(shift)).toBe(false);
    expect(mocks.inApp).not.toHaveBeenCalled();
  });

  it('warns the responder and the schedule owners once per shift', async () => {
    mocks.channels.mockResolvedValue(['EMAIL']);
    expect(await warnIfIncomingResponderUnreachable(shift)).toBe(true);
    const key = 'oncall-unreachable:sch-1:u-1:2026-12-01T09:00:00.000Z';
    expect(mocks.inApp).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ userIds: ['u-1'], title: 'You cannot be paged', dedupeKey: key })
    );
    // The responder is not told twice when they are also an owner.
    expect(mocks.inApp).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ userIds: ['owner-1'], dedupeKey: key })
    );
    expect(mocks.teamMemberFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 50, where: expect.objectContaining({ role: 'OWNER' }) })
    );
  });
});

describe('coverage gap warnings', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const day = 24 * 60 * 60_000;
  const startOfToday = new Date('2026-12-01T00:00:00Z');

  it('announces each uncovered day once to the owners, bounded and hourly', async () => {
    mocks.scheduleFindMany.mockResolvedValue([{ id: 'sch-1', name: 'Primary', timeZone: 'UTC' }]);
    // Covered for the first three days, then nothing.
    mocks.windowShifts.mockResolvedValue([
      { start: startOfToday, end: new Date(startOfToday.getTime() + 3 * day) },
    ]);
    const warned = await warnCoverageGaps(now, true);
    expect(warned).toBe(4); // 12-04..12-07: the window is today plus the next six days
    expect(mocks.scheduleFindMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }));
    expect(mocks.windowShifts).toHaveBeenCalledWith(
      startOfToday,
      new Date(startOfToday.getTime() + 7 * day),
      'sch-1'
    );
    expect(mocks.inApp).toHaveBeenCalledWith(
      expect.objectContaining({
        userIds: ['owner-1', 'u-1'],
        dedupeKey: 'oncall-gap:sch-1:2026-12-04',
      })
    );
    // A second call within the hour does nothing.
    mocks.inApp.mockClear();
    expect(await warnCoverageGaps(new Date(now.getTime() + 60_000))).toBe(0);
    expect(mocks.inApp).not.toHaveBeenCalled();
  });

  it('rotates through schedules beyond one batch and wraps around', async () => {
    mocks.windowShifts.mockResolvedValue([
      { start: startOfToday, end: new Date(startOfToday.getTime() + 9 * day) },
    ]);
    const batch = Array.from({ length: 100 }, (_, i) => ({
      id: `sch-${String(i).padStart(3, '0')}`,
      name: `S${i}`,
      timeZone: 'UTC',
    }));
    // Run 1: no cursor, a full batch -> the cursor moves to its last id.
    mocks.configFindUnique.mockResolvedValueOnce(null);
    mocks.scheduleFindMany.mockResolvedValueOnce(batch);
    await warnCoverageGaps(now, true);
    expect(mocks.scheduleFindMany.mock.calls[0][0].where).not.toHaveProperty('id');
    expect(mocks.configUpsert).toHaveBeenLastCalledWith(
      expect.objectContaining({ update: { value: { after: 'sch-099' } } })
    );
    // Run 2: continues after the cursor; a short batch resets it.
    mocks.configFindUnique.mockResolvedValueOnce({ value: { after: 'sch-099' } });
    mocks.scheduleFindMany.mockResolvedValueOnce([
      { id: 'sch-100', name: 'Last', timeZone: 'UTC' },
    ]);
    await warnCoverageGaps(now, true);
    expect(mocks.scheduleFindMany.mock.calls[1][0].where).toMatchObject({ id: { gt: 'sch-099' } });
    expect(mocks.configUpsert).toHaveBeenLastCalledWith(
      expect.objectContaining({ update: { value: { after: null } } })
    );
    // Past the end (schedules deleted): wraps to the start in the same run.
    mocks.configFindUnique.mockResolvedValueOnce({ value: { after: 'sch-999' } });
    mocks.scheduleFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce(batch.slice(0, 1));
    await warnCoverageGaps(now, true);
    expect(mocks.scheduleFindMany.mock.calls[3][0].where).not.toHaveProperty('id');
  });

  it('skips fully covered schedules', async () => {
    mocks.scheduleFindMany.mockResolvedValue([{ id: 'sch-1', name: 'Primary', timeZone: 'UTC' }]);
    mocks.windowShifts.mockResolvedValue([
      { start: startOfToday, end: new Date(startOfToday.getTime() + 9 * day) },
    ]);
    expect(await warnCoverageGaps(now, true)).toBe(0);
    expect(mocks.inApp).not.toHaveBeenCalled();
  });
});
