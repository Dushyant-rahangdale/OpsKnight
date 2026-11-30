import { describe, expect, it, vi } from 'vitest';

const runSerializableTransaction = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db-utils', () => ({ runSerializableTransaction }));
vi.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }));

import { createScheduleOverrideMutation } from '@/lib/schedules/mutations';

const input = {
  scheduleId: 'sched-1',
  userId: 'u1',
  replacesUserId: null,
  start: new Date('2026-03-10T09:00:00Z'),
  end: new Date('2026-03-10T17:00:00Z'),
};

describe('override write failures', () => {
  it('reports contention as a retryable transient conflict, not an overlapping override', async () => {
    runSerializableTransaction.mockRejectedValueOnce(
      new Error('Transaction failed after 3 retries.')
    );
    await expect(createScheduleOverrideMutation(input)).rejects.toMatchObject({
      code: 'TRANSIENT_CONFLICT',
    });
  });

  it('still reports a unique-index duplicate as an override conflict', async () => {
    runSerializableTransaction.mockRejectedValueOnce(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
    );
    await expect(createScheduleOverrideMutation(input)).rejects.toMatchObject({
      code: 'SCHEDULE_OVERRIDE_CONFLICT',
    });
  });
});
