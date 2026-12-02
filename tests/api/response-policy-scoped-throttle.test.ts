import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('@/lib/response-policy-api-auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/response-policy-api-auth')>()),
  authorizeResponsePolicyApi: async () => ({
    ok: false,
    status: 429,
    message: 'Too many authentication attempts. Retry in 30 seconds.',
    retryAfter: 30,
  }),
}));

import { readScopedPolicy, writeScopedPolicy } from '@/lib/response-policy-api';

describe('scoped v1 response-policy routes when throttled', () => {
  it('answer 429 with Retry-After, as the docs promise', async () => {
    const request = new NextRequest('http://localhost/api/v1/response-policy/classification');
    for (const response of [
      await readScopedPolicy(request, 'global'),
      await writeScopedPolicy(request, 'global'),
    ]) {
      expect(response.status).toBe(429);
      expect(response.headers.get('Retry-After')).toBe('30');
    }
  });
});
