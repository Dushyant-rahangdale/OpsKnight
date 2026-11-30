import { describe, expect, it, vi } from 'vitest';

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn().mockResolvedValue([]) }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ default: { incidentWarRoom: { findMany } } }));
vi.mock('@/lib/metrics/operational/registry', () => ({ addOperationalMetric: vi.fn() }));

import { reconcileWarRoomHealth } from '@/lib/war-room/reconcile';

describe('reconcileWarRoomHealth', () => {
  it('sweeps never-reconciled rooms first', async () => {
    await reconcileWarRoomHealth();
    expect(findMany.mock.calls[0][0].orderBy).toEqual({
      lastReconciledAt: { sort: 'asc', nulls: 'first' },
    });
  });
});
