import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors';

const mocks = vi.hoisted(() => ({
  assertCanViewSchedule: vi.fn(),
  findUnique: vi.fn(),
}));

vi.mock('@/lib/rbac', () => ({ assertCanViewSchedule: mocks.assertCanViewSchedule }));
vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { onCallSchedule: { findUnique: mocks.findUnique } },
}));

import { GET } from '@/app/api/schedules/[id]/calendar.ics/route';

const call = () =>
  GET(new Request('http://x/api/schedules/s1/calendar.ics') as never, {
    params: Promise.resolve({ id: 's1' }),
  });

describe('schedule calendar.ics', () => {
  beforeEach(() => vi.clearAllMocks());

  it('keeps 404 for access failures but returns 503 for an outage', async () => {
    mocks.assertCanViewSchedule.mockRejectedValueOnce(
      new AppError({ code: 'SCHEDULE_NOT_FOUND', userMessage: 'Schedule not found' })
    );
    expect((await call()).status).toBe(404);

    mocks.assertCanViewSchedule.mockRejectedValueOnce(new Error('connection refused'));
    expect((await call()).status).toBe(503);
  });

  it('names the real layer, marks overrides and folds long lines', async () => {
    mocks.assertCanViewSchedule.mockResolvedValue({});
    const now = Date.now();
    mocks.findUnique.mockResolvedValue({
      id: 's1',
      name: 'Primary on-call with a deliberately long schedule name for folding',
      timeZone: 'UTC',
      layers: [
        {
          id: 'layer-1',
          name: 'Weekday',
          priority: 0,
          start: new Date(now - 86_400_000),
          end: null,
          rotationLengthHours: 24,
          shiftLengthHours: null,
          restrictions: null,
          users: [
            { userId: 'u1', position: 0, user: { name: 'Alice', avatarUrl: null, gender: null } },
          ],
          rosters: [],
        },
      ],
      overrides: [
        {
          id: 'ov-1',
          userId: 'u2',
          user: { name: 'Bob', avatarUrl: null, gender: null },
          start: new Date(now + 3_600_000),
          end: new Date(now + 7_200_000),
          replacesUserId: 'u1',
        },
      ],
    });

    const body = await (await call()).text();
    const unfolded = body.replace(/\r\n /g, '');
    expect(unfolded).toContain('SUMMARY:On-Call: Alice (Weekday)');
    expect(unfolded).toContain('SUMMARY:On-Call: Bob (Weekday\\, override)');
    expect(unfolded).not.toContain('Final Schedule');
    for (const line of body.split('\r\n')) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    }
  });

  it('keeps the UID of a shift that started before the feed window stable between fetches', async () => {
    mocks.assertCanViewSchedule.mockResolvedValue({});
    const t0 = Date.UTC(2026, 5, 15, 12);
    mocks.findUnique.mockResolvedValue({
      id: 's1',
      name: 'Primary',
      timeZone: 'UTC',
      layers: [
        {
          id: 'layer-1',
          name: 'Weekly',
          priority: 0,
          start: new Date(t0 - 30 * 86_400_000),
          end: null,
          rotationLengthHours: 24 * 14,
          shiftLengthHours: null,
          restrictions: null,
          users: [
            { userId: 'u1', position: 0, user: { name: 'Alice', avatarUrl: null, gender: null } },
            { userId: 'u2', position: 1, user: { name: 'Bob', avatarUrl: null, gender: null } },
          ],
          rosters: [],
        },
      ],
      overrides: [],
    });
    const firstUid = async (at: number) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(at);
      try {
        const body = (await (await call()).text()).replace(/\r\n /g, '');
        return body.split('\r\n').find(line => line.startsWith('UID:'));
      } finally {
        vi.useRealTimers();
      }
    };
    expect(await firstUid(t0)).toBe(await firstUid(t0 + 3 * 3_600_000));
    // Overrides are bounded to the computed window instead of loading the whole history.
    expect(mocks.findUnique.mock.calls[0][0].include.overrides.where).toMatchObject({
      start: { lt: expect.any(Date) },
      end: { gt: expect.any(Date) },
    });
  });
});
