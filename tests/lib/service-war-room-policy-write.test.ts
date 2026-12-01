import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));

import { setServiceWarRoomPolicy } from '@/lib/incident-collaboration/policy';

describe('setServiceWarRoomPolicy legacy sync', () => {
  it('syncs legacy flags with updateMany and lets a real failure reach the caller', async () => {
    const failure = new Error('connection lost');
    const tx = {
      service: {
        findUnique: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockRejectedValue(failure),
      },
      systemConfig: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
    };

    await expect(
      setServiceWarRoomPolicy('svc-1', { serviceProviders: null }, 'u1', tx as never)
    ).rejects.toBe(failure);
    expect(tx.service.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'svc-1' } })
    );
  });
});
