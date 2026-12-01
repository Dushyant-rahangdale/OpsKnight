import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('next-auth/jwt', () => ({ getToken: vi.fn().mockResolvedValue(null) }));

describe('API CORS for allow-listed origins', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('allows PUT, idempotency and If-Match headers and exposes the v2 response headers', async () => {
    vi.resetModules();
    vi.stubEnv('CORS_ALLOWED_ORIGINS', 'https://tools.example.test');
    vi.stubEnv('NEXTAUTH_SECRET', 'test-secret-at-least-32-characters-long');
    const { default: middleware } = await import('@/middleware');
    const res = await middleware(
      new NextRequest('http://localhost:3000/api/v2/teams/t1', {
        method: 'OPTIONS',
        headers: { origin: 'https://tools.example.test' },
      })
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('PUT');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Idempotency-Key');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('If-Match');
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain('X-RateLimit-Reset');
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain('ETag');
  });
});
