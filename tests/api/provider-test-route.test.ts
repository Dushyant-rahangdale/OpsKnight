import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { AuthorizationError, CAPABILITIES } from '@/lib/authorization';

const testNotificationProvider = vi.hoisted(() => vi.fn());
const assertAdmin = vi.hoisted(() => vi.fn());
vi.mock('@/app/(app)/settings/system/actions', () => ({ testNotificationProvider }));
vi.mock('@/lib/rbac', () => ({ assertAdmin }));

import { POST } from '@/app/api/admin/notifications/providers/[key]/test/route';

const call = () =>
  POST(new NextRequest('https://ops.example.test/api/admin/notifications/providers/email/test'), {
    params: Promise.resolve({ key: 'email' }),
  });

describe('POST /api/admin/notifications/providers/[key]/test', () => {
  it('answers 403 for a caller without admin access', async () => {
    assertAdmin.mockRejectedValueOnce(
      new AuthorizationError('Unauthorized. Admin access required.', CAPABILITIES.ADMIN_MANAGE)
    );
    const response = await call();
    expect(response.status).toBe(403);
    expect(testNotificationProvider).not.toHaveBeenCalled();
  });

  it('does not echo an unexpected internal error message', async () => {
    assertAdmin.mockResolvedValueOnce({ id: 'admin-1' });
    testNotificationProvider.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.5:25'));
    const response = await call();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('10.0.0.5');
  });
});
