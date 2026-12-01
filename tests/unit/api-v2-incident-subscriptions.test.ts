import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  update: vi.fn(),
  notificationFindMany: vi.fn(),
}));
vi.mock('server-only', () => ({}));
// The route factory is covered by api-v2-endpoint.test.ts; here the config is inspected directly.
vi.mock('@/lib/api-v2/endpoint', () => ({ defineV2Route: (config: unknown) => config }));
vi.mock('@/lib/notifications/subscriptions', async original => ({
  ...(await original<typeof import('@/lib/notifications/subscriptions')>()),
  readIncidentSubscriptions: mocks.read,
  updateIncidentSubscriptions: mocks.update,
}));
vi.mock('@/lib/prisma', () => ({
  default: { notification: { findMany: mocks.notificationFindMany } },
}));

import { GET, PUT } from '@/app/api/v2/users/me/incident-subscriptions/route';
import { GET as LIST } from '@/app/api/v2/users/me/notifications/route';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';

type Route = {
  action: string;
  idempotent?: boolean;
  idempotencyRequired?: boolean;
  preconditionRequired?: boolean;
  querySchema: { parse: (value: unknown) => Record<string, unknown> };
  handler: (ctx: unknown) => Promise<{
    data: unknown;
    headers: Record<string, string>;
    pagination?: unknown;
  }>;
};
const get = GET as unknown as Route;
const put = PUT as unknown as Route;
const list = LIST as unknown as Route;
const view = { userId: 'u-1', revision: 4, involved: null, services: [] };

beforeEach(() => vi.clearAllMocks());

describe('/users/me/incident-subscriptions', () => {
  it('reads only the caller with the User ETag', async () => {
    mocks.read.mockResolvedValue(view);
    const result = await get.handler({ actor: { id: 'u-1' } });
    expect(mocks.read).toHaveBeenCalledWith('u-1');
    expect(result.headers['Cache-Control']).toBe('no-store');
    expect(get.action).toBe(AUTHORIZATION_ACTIONS.NOTIFICATION_PREFERENCES_READ);
  });

  it('requires If-Match and an idempotency key and writes through the domain command', async () => {
    expect(put).toMatchObject({
      action: AUTHORIZATION_ACTIONS.NOTIFICATION_PREFERENCES_MANAGE,
      idempotent: true,
      idempotencyRequired: true,
      preconditionRequired: true,
    });
    mocks.update.mockResolvedValue({ ...view, revision: 5 });
    const body = { involved: null, services: [] };
    const tx = {};
    await put.handler({
      actor: { id: 'u-1' },
      apiKey: { id: 'key-1' },
      body,
      tx,
      req: new Request('https://x.test', { headers: { 'If-Match': '"4"' } }),
    });
    expect(mocks.update).toHaveBeenCalledWith('u-1', body, {
      client: tx,
      expectedRevision: 4,
      actorApiKeyId: 'key-1',
    });
  });

  it('rejects a caller without a user identity', async () => {
    await expect(get.handler({ actor: { id: '' } })).rejects.toMatchObject({
      code: 'AUTHORIZATION_DENIED',
    });
  });
});

describe('/users/me/notifications', () => {
  it('is self-scoped, bounded and returns the latest attempt', async () => {
    const createdAt = new Date('2026-11-30T10:00:00Z');
    mocks.notificationFindMany.mockResolvedValue([
      {
        id: 'n-2',
        createdAt,
        channel: 'SMS',
        deliveryAttempts: [{ outcome: 'FAILED', provider: 'twilio', errorCode: '30003' }],
      },
      { id: 'n-1', createdAt, channel: 'EMAIL', deliveryAttempts: [] },
    ]);
    const query = list.querySchema.parse({ channel: 'SMS', incidentId: 'inc-1' });
    const result = await list.handler({
      actor: { id: 'u-1' },
      query,
      pagination: { limit: 1, cursor: null },
    });
    const args = mocks.notificationFindMany.mock.calls[0][0];
    expect(args.where.AND).toEqual([
      { userId: 'u-1' },
      { channel: 'SMS' },
      { incidentId: 'inc-1' },
    ]);
    expect(args.take).toBe(2);
    expect(args.select.message).toBeUndefined();
    expect(args.select.recipientDisplay).toBeUndefined();
    expect(result.data).toEqual([
      expect.objectContaining({
        id: 'n-2',
        lastAttempt: { outcome: 'FAILED', provider: 'twilio', errorCode: '30003' },
      }),
    ]);
    expect(result.pagination).toMatchObject({ hasMore: true });
  });

  it('redacts provider error text like the in-app log', async () => {
    mocks.notificationFindMany.mockResolvedValue([
      {
        id: 'n-3',
        createdAt: new Date('2026-11-30T10:00:00Z'),
        errorMsg: 'Twilio refused +1 555 010 9999 (token=abc123)',
        deliveryAttempts: [],
      },
    ]);
    const result = await list.handler({
      actor: { id: 'u-1' },
      query: list.querySchema.parse({}),
      pagination: { limit: 5, cursor: null },
    });
    const errorMsg = (result.data as Array<{ errorMsg: string }>)[0].errorMsg;
    expect(errorMsg).not.toContain('555');
    expect(errorMsg).not.toContain('abc123');
  });

  it('rejects unknown filters', () => {
    expect(() => list.querySchema.parse({ userId: 'someone-else' })).toThrow();
    expect(() => list.querySchema.parse({ channel: 'CARRIER_PIGEON' })).toThrow();
  });
});
