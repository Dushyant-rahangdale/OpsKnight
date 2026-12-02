import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { AuthorizationError } from '@/lib/authorization';

const { getAutomationArea } = vi.hoisted(() => ({ getAutomationArea: vi.fn() }));
vi.mock('@/app/(app)/services/[id]/automation/actions', () => ({
  getAutomationArea,
  automationAction: vi.fn(),
}));

import { GET } from '@/app/api/services/[id]/automation/route';

const call = () =>
  GET(new NextRequest('https://ops.test/api/services/svc-1/automation?area=overview'), {
    params: Promise.resolve({ id: 'svc-1' }),
  });

describe('GET /api/services/[id]/automation', () => {
  it('returns 403 for an authorization failure', async () => {
    getAutomationArea.mockImplementationOnce(async () => {
      throw new AuthorizationError('Automation access denied', 'automation.read' as never);
    });
    expect((await call()).status).toBe(403);
  });

  it('returns 500, not 403, for an unexpected failure such as a database outage', async () => {
    getAutomationArea.mockImplementationOnce(async () => {
      throw new Error('connection refused');
    });
    expect((await call()).status).toBe(500);
  });
});
