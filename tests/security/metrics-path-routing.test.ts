import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('next-auth/jwt', () => ({ getToken: vi.fn().mockResolvedValue(null) }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://www.opsnite.com');
  vi.stubEnv('NEXTAUTH_URL', 'https://www.opsnite.com');
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret-at-least-32-characters-long');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it('serves the conventional /metrics path from the token-protected metrics route', async () => {
  const { default: middleware } = await import('@/middleware');
  const response = await middleware(
    new NextRequest('https://www.opsnite.com/metrics', {
      headers: { authorization: 'Bearer scrape-token' },
    })
  );

  // A scraper must reach the route's own authorization, not the sign-in page.
  expect(response.status).toBe(200);
  expect(response.headers.get('location')).toBeNull();
  expect(response.headers.get('x-middleware-rewrite')).toBe('https://www.opsnite.com/api/metrics');
});
