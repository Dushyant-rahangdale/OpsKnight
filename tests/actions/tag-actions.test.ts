import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  assertResponderOrAbove: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/rbac', () => ({
  assertResponderOrAbove: (...args: unknown[]) => mocks.assertResponderOrAbove(...args),
  getCurrentUser: vi.fn(),
}));
vi.mock('@/lib/incidents/tags', () => ({ addIncidentTag: vi.fn(), removeIncidentTag: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  default: { tag: { findMany: (...args: unknown[]) => mocks.findMany(...args) } },
}));

import { getAllTags } from '@/app/(app)/incidents/tag-actions';

describe('getAllTags', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findMany.mockResolvedValue([{ id: 't1', name: 'db', color: null }]);
  });

  it('denies callers who cannot add tags', async () => {
    mocks.assertResponderOrAbove.mockRejectedValue(new Error('Unauthorized'));
    await expect(getAllTags()).rejects.toThrow('Unauthorized');
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it('returns names without tenant-wide incident counts', async () => {
    mocks.assertResponderOrAbove.mockResolvedValue(undefined);
    await expect(getAllTags()).resolves.toEqual([{ id: 't1', name: 'db', color: null }]);
    expect(mocks.findMany.mock.calls[0][0]).not.toHaveProperty('include');
  });
});
