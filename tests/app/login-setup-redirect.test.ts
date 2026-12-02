import { describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ count: vi.fn(), redirect: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ default: { user: { count: m.count } } }));
vi.mock('next/navigation', () => ({ redirect: m.redirect }));
vi.mock('@/app/login/LoginClient', () => ({ default: () => null }));
vi.mock('@/lib/auth', () => ({
  getAuthOptions: vi.fn().mockRejectedValue(new Error('stop-after-bootstrap-check')),
}));
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));

import LoginPage from '@/app/login/page';

describe('login bootstrap check', () => {
  it('does not send people to /setup when the user count cannot be read', async () => {
    m.count.mockRejectedValue(new Error('connection refused'));
    await expect(LoginPage({})).rejects.toThrow('stop-after-bootstrap-check');
    expect(m.redirect).not.toHaveBeenCalledWith('/setup');
  });

  it('still sends a fresh install to /setup', async () => {
    m.count.mockResolvedValue(0);
    await LoginPage({}).catch(() => undefined);
    expect(m.redirect).toHaveBeenCalledWith('/setup');
  });
});
