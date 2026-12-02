import { describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors';

const getCurrentAuthorizationActor = vi.hoisted(() => vi.fn());
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }));
vi.mock('@/lib/auth', () => ({ getAuthOptions: vi.fn(async () => ({})) }));
vi.mock('@/lib/rbac', () => ({ getCurrentAuthorizationActor }));
vi.mock('@/lib/dashboard/live-incidents', () => ({ getLiveIncidentDetail: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

import { GET } from '@/app/api/dashboard/live/incidents/[id]/route';

describe('GET /api/dashboard/live/incidents/[id]', () => {
  it('answers 401 for a revoked session instead of an internal error', async () => {
    getCurrentAuthorizationActor.mockRejectedValueOnce(
      new AppError({ code: 'SESSION_REVOKED', userMessage: 'Session has been revoked.' })
    );
    const response = await GET(new Request('https://ops.example.test/x'), {
      params: Promise.resolve({ id: 'inc_1' }),
    });
    expect(response.status).toBe(401);
  });

  it('still answers 500 for an unexpected failure', async () => {
    getCurrentAuthorizationActor.mockRejectedValueOnce(new Error('db down'));
    const response = await GET(new Request('https://ops.example.test/x'), {
      params: Promise.resolve({ id: 'inc_1' }),
    });
    expect(response.status).toBe(500);
  });
});
