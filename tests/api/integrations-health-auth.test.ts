import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getServerSession } from 'next-auth';
import { GET } from '@/app/api/integrations/health/route';

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getAuthOptions: vi.fn().mockResolvedValue({}) }));
vi.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }));
vi.mock('@/lib/rbac', () => ({ assertCanViewService: vi.fn() }));

describe('GET /api/integrations/health (global)', () => {
  beforeEach(() => vi.mocked(getServerSession).mockReset());

  it('returns only the status to anonymous callers', async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    const res = await GET(new NextRequest('http://localhost/api/integrations/health'));
    const body = await res.json();
    expect(res.status).toBe(200);
    const data = body.data ?? body;
    expect(data.status).toBeDefined();
    expect(data.byType).toBeUndefined();
    expect(data.global).toBeUndefined();
  });

  it('returns counters to signed-in users', async () => {
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'u1' } } as never);
    const res = await GET(new NextRequest('http://localhost/api/integrations/health'));
    const body = await res.json();
    const data = body.data ?? body;
    expect(data.byType).toBeDefined();
    expect(data.global).toBeDefined();
  });
});
