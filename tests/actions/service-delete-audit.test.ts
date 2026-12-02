import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const tx = { service: { delete: vi.fn() }, systemConfig: { deleteMany: vi.fn() } };
  return {
    tx,
    logAudit: vi.fn(),
    redirect: vi.fn(),
    revoke: vi.fn().mockResolvedValue(2),
  };
});

vi.mock('@/lib/rbac', () => ({
  assertAdmin: vi.fn().mockResolvedValue({ id: 'admin-1' }),
  assertCanModifyService: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    incident: { count: vi.fn().mockResolvedValue(0) },
    serviceObjective: { count: vi.fn().mockResolvedValue(0) },
    $transaction: (fn: (tx: unknown) => unknown) => fn(mocks.tx),
  },
}));
vi.mock('@/lib/status-pages/subscriber-administration', () => ({
  revokeSubscriptionsLosingLastSelection: mocks.revoke,
}));
vi.mock('@/lib/audit', () => ({ logAudit: mocks.logAudit }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));

import { deleteService } from '@/app/(app)/services/actions';

describe('deleteService audit', () => {
  it('writes the audit row on the delete transaction', async () => {
    await deleteService('svc-1');

    expect(mocks.tx.service.delete).toHaveBeenCalledWith({ where: { id: 'svc-1' } });
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'service.deleted',
        details: { serviceId: 'svc-1', unsubscribedSubscribers: 2 },
      }),
      mocks.tx
    );
  });

  it('removes the service war-room policy row with the service', async () => {
    await deleteService('svc-1');

    expect(mocks.tx.systemConfig.deleteMany).toHaveBeenCalledWith({
      where: { key: 'service_war_room_policy:svc-1' },
    });
  });
});
