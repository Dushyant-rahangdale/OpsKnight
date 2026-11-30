import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  notificationContent: { upsert: vi.fn() },
  notificationFanout: { upsert: vi.fn() },
}));

vi.mock('@/lib/prisma', () => ({ default: prismaMock }));
vi.mock('@/lib/encryption', () => ({ encrypt: vi.fn(async (value: string) => `enc:${value}`) }));

import { beginNotificationFanout } from '@/lib/notification-fanout';

const uniqueRace = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });

const input = {
  statusPageId: 'page-1',
  sourceType: 'INCIDENT',
  sourceId: 'inc-1',
  eventKey: 'created',
  trafficClass: 'BULK' as const,
  subject: 'Subject',
  html: '<p>Hi</p>',
};

describe('beginNotificationFanout concurrent start', () => {
  beforeEach(() => vi.clearAllMocks());

  it('retries the upserts when a concurrent job inserted the same row first', async () => {
    prismaMock.notificationContent.upsert
      .mockRejectedValueOnce(uniqueRace())
      .mockResolvedValueOnce({ id: 'content-1' });
    prismaMock.notificationFanout.upsert
      .mockRejectedValueOnce(uniqueRace())
      .mockResolvedValueOnce({ id: 'fanout-1' });

    await expect(beginNotificationFanout(input)).resolves.toEqual({ id: 'fanout-1' });
    expect(prismaMock.notificationContent.upsert).toHaveBeenCalledTimes(2);
    expect(prismaMock.notificationFanout.upsert).toHaveBeenCalledTimes(2);
  });

  it('does not swallow other database errors', async () => {
    prismaMock.notificationContent.upsert.mockRejectedValueOnce(new Error('connection lost'));
    await expect(beginNotificationFanout(input)).rejects.toThrow('connection lost');
    expect(prismaMock.notificationContent.upsert).toHaveBeenCalledTimes(1);
  });
});
