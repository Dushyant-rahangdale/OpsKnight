import { describe, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn().mockResolvedValue([]));

vi.mock('@/lib/prisma', () => ({ __esModule: true, default: { service: { findMany } } }));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiKey: vi.fn().mockResolvedValue({ id: 'key-1', userId: 'u1' }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, resetAt: 0 }),
}));
vi.mock('@/lib/authorization-actors', () => ({
  resolveApiKeyActor: vi.fn().mockResolvedValue({ id: 'u1', role: 'ADMIN' }),
}));
vi.mock('@/lib/authorization-filters', () => ({ serviceReadWhere: () => ({}) }));
vi.mock('@/lib/authorization-policy', () => ({
  AUTHORIZATION_ACTIONS: { SERVICE_READ: 'SERVICE_READ' },
  authorize: () => ({ allowed: true }),
}));

import { GET } from '@/app/api/services/route';

describe('legacy GET /api/services limit', () => {
  it.each([
    ['1.5', 1],
    ['0.5', 50],
    ['500', 200],
  ])('turns limit=%s into an integer take of %d', async (limit, take) => {
    const response = await GET(new Request(`http://x/api/services?limit=${limit}`) as never);
    expect(response.status).toBe(200);
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take }));
  });
});
