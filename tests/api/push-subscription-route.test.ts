import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const tx = vi.hoisted(() => ({
  userDevice: { deleteMany: vi.fn(), upsert: vi.fn() },
  user: { update: vi.fn() },
}));

vi.mock('next-auth', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { id: 'user-1' } }),
}));
vi.mock('@/lib/auth', () => ({ getAuthOptions: vi.fn().mockResolvedValue({}) }));
vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) },
}));
vi.mock('@/lib/web-push-subscription', () => ({
  WebPushSubscriptionSchema: { safeParse: (data: unknown) => ({ success: true, data }) },
  normalizeWebPushSubscription: vi.fn(async (data: unknown) => data),
  encodeWebPushSubscription: vi.fn(async () => 'encoded'),
  webPushDeviceKey: vi.fn(() => 'device-key'),
}));

import { POST } from '@/app/api/user/push-subscription/route';

function save(headers: Record<string, string> = {}) {
  return POST(
    new NextRequest('http://localhost/api/user/push-subscription', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: {} }),
    })
  );
}

describe('POST /api/user/push-subscription', () => {
  beforeEach(() => vi.clearAllMocks());

  it('turns the push preference on when the user enrols a device', async () => {
    expect((await save()).status).toBe(200);
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { pushNotificationsEnabled: true },
    });
  });

  it('keeps the push preference as it is when the service worker rotates the endpoint', async () => {
    expect((await save({ 'X-Push-Subscription-Source': 'rotation' })).status).toBe(200);
    expect(tx.userDevice.upsert).toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});
