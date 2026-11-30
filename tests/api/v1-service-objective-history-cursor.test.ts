import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  objectives: vi.fn(),
  snapshots: vi.fn(),
  snapshotCount: vi.fn(),
  legacy: vi.fn(),
  legacyCount: vi.fn(),
}));

vi.mock('@/lib/rbac', () => ({
  getCurrentAuthorizationActor: async () => ({
    id: 'admin',
    role: 'ADMIN',
    status: 'ACTIVE',
    teamIds: [],
  }),
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    serviceObjective: { findMany: m.objectives },
    serviceObjectiveSnapshot: { findMany: m.snapshots, count: m.snapshotCount },
    sLASnapshot: { findMany: m.legacy, count: m.legacyCount },
  },
}));

import { GET } from '@/app/api/v1/service-objectives/[id]/history/route';

const get = (query: string) =>
  GET(new NextRequest(`http://localhost/api/v1/service-objectives/lin-1/history?${query}`), {
    params: Promise.resolve({ id: 'lin-1' }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  m.objectives.mockResolvedValue([{ id: 'v1', lineageId: 'lin-1', legacySlaDefinitionId: null }]);
  m.snapshots.mockResolvedValue([]);
  m.legacy.mockResolvedValue([]);
});

describe('v1 objective history cursors', () => {
  it('rejects a snapshot cursor from another lineage', async () => {
    m.snapshotCount.mockResolvedValue(0);
    const response = await get('snapshotCursor=foreign');
    expect(response.status).toBe(400);
    expect(m.snapshotCount).toHaveBeenCalledWith({
      where: { id: 'foreign', objective: expect.objectContaining({ lineageId: 'lin-1' }) },
    });
    expect(m.snapshots).not.toHaveBeenCalled();
  });

  it('pages from a cursor that belongs to the lineage', async () => {
    m.snapshotCount.mockResolvedValue(1);
    const response = await get('snapshotCursor=own');
    expect(response.status).toBe(200);
    expect(m.snapshots).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { id: 'own' }, skip: 1 })
    );
  });

  it('rejects a legacy cursor that is not one of the lineage’s legacy definitions', async () => {
    m.legacyCount.mockResolvedValue(0);
    expect((await get('legacyCursor=foreign')).status).toBe(400);
  });
});
