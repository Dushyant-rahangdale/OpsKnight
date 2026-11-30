import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { AuthorizationError, CAPABILITIES } from '@/lib/authorization';
import { assertAdmin } from '@/lib/rbac';
import { getSlackBotToken } from '@/lib/slack';
import { POST } from '@/app/api/slack/test/route';

vi.mock('@/lib/rbac', () => ({ assertAdmin: vi.fn(), assertCanModifyService: vi.fn() }));
vi.mock('@/lib/slack', () => ({ getSlackBotToken: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { slackDestination: { findUnique: vi.fn().mockResolvedValue(null) } },
}));

const post = (body: object) =>
  POST(
    new NextRequest('https://x.test/api/slack/test', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );

describe('POST /api/slack/test authorization', () => {
  beforeEach(() => {
    vi.mocked(assertAdmin).mockRejectedValue(new AuthorizationError('Admin access required.', CAPABILITIES.ADMIN_MANAGE));
  });

  it('does not let a non-admin post to an arbitrary channel', async () => {
    const res = await post({ channelId: 'C123' });
    expect(res.status).toBe(403);
    expect(getSlackBotToken).not.toHaveBeenCalled();
  });

  it('does not reveal to a non-admin whether a destination id exists', async () => {
    const res = await post({ destinationId: 'missing' });
    expect(res.status).toBe(403);
  });
});
