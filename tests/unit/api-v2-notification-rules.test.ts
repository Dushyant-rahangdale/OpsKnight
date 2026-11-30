import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  update: vi.fn(),
  channels: vi.fn(),
}));
vi.mock('server-only', () => ({}));
// The route factory is covered by api-v2-endpoint.test.ts; here the config is inspected directly.
vi.mock('@/lib/api-v2/endpoint', () => ({ defineV2Route: (config: unknown) => config }));
vi.mock('@/lib/notifications/rules', async original => ({
  ...(await original<typeof import('@/lib/notifications/rules')>()),
  readNotificationRules: mocks.read,
  updateNotificationRules: mocks.update,
}));
vi.mock('@/lib/user-notifications', () => ({ getUserNotificationChannels: mocks.channels }));

import { GET, PUT } from '@/app/api/v2/users/me/notification-rules/route';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';

type Route = {
  action: string;
  idempotent?: boolean;
  idempotencyRequired?: boolean;
  preconditionRequired?: boolean;
  prepare?: (ctx: unknown) => Promise<unknown>;
  handler: (ctx: unknown) => Promise<{ data: unknown; headers: Record<string, string> }>;
};
const get = GET as unknown as Route;
const put = PUT as unknown as Route;
const view = { userId: 'u-1', revision: 7, high: [], low: [] };

describe('/users/me/notification-rules', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads only the caller and returns the User ETag', async () => {
    mocks.read.mockResolvedValue(view);
    const result = await get.handler({ actor: { id: 'u-1' } });
    expect(mocks.read).toHaveBeenCalledWith('u-1');
    expect(result.data).toBe(view);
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
    mocks.channels.mockResolvedValue(['PUSH']);
    const prepared = await put.prepare!({ actor: { id: 'u-1' } });
    mocks.update.mockResolvedValue({ ...view, revision: 8 });
    const tx = {};
    const body = { high: [{ channel: 'PUSH', delayMinutes: 0 }], low: [] };
    const req = new Request('https://x.test', { headers: { 'If-Match': '"7"' } });
    const result = await put.handler({
      actor: { id: 'u-1' },
      apiKey: { id: 'key-1' },
      body,
      req,
      tx,
      prepared,
    });
    expect(mocks.update).toHaveBeenCalledWith('u-1', body, {
      client: tx,
      available: ['PUSH'],
      expectedRevision: 7,
      actorApiKeyId: 'key-1',
    });
    expect(result.data).toMatchObject({ revision: 8 });
  });

  it('rejects a caller without a user identity', async () => {
    await expect(get.handler({ actor: { id: '' } })).rejects.toMatchObject({
      code: 'AUTHORIZATION_DENIED',
    });
  });
});
