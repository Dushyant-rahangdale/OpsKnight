import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mock = vi.hoisted(() => ({
  actor: vi.fn(),
  rerun: vi.fn(),
  rate: vi.fn(),
}));

vi.mock('@/lib/rbac', () => ({ getCurrentAuthorizationActor: mock.actor }));
vi.mock('@/lib/intelligence/auto-investigation/rerun', () => ({
  requestAutoInvestigationRerun: mock.rerun,
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mock.rate }));

import { POST } from '@/app/api/intelligence/incidents/[id]/investigation/route';

const url = 'http://localhost:3000/api/intelligence/incidents/incident-1/investigation';
const context = { params: Promise.resolve({ id: 'incident-1' }) };
const post = (body = '{}', headers: Record<string, string> = {}) =>
  new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  });

describe('POST /api/intelligence/incidents/[id]/investigation', () => {
  beforeEach(() => {
    mock.actor
      .mockReset()
      .mockResolvedValue({ id: 'admin-1', role: 'ADMIN', status: 'ACTIVE', teamIds: [] });
    mock.rerun.mockReset().mockResolvedValue('requested');
    mock.rate.mockReset().mockResolvedValue({ allowed: true });
  });

  it('refuses cross-site, inactive, API key, and non-manager calls', async () => {
    expect(
      (await POST(post('{}', { 'sec-fetch-site': 'same-site' }), context)).status
    ).toBe(403);
    mock.actor.mockResolvedValueOnce({
      id: 'admin-1',
      role: 'ADMIN',
      status: 'ACTIVE',
      apiKey: { id: 'k1' },
    });
    expect((await POST(post(), context)).status).toBe(403);
    mock.actor.mockResolvedValueOnce({ id: 'user-1', role: 'USER', status: 'ACTIVE' });
    expect((await POST(post(), context)).status).toBe(403);
    expect(mock.rerun).not.toHaveBeenCalled();
  });

  it('validates incident ids, rejects extra body keys and oversized bodies, and enforces rate limits', async () => {
    expect((await POST(post(), { params: Promise.resolve({ id: 'bad!' }) })).status).toBe(400);
    expect((await POST(post('{"force":false}'), context)).status).toBe(400);
    expect((await POST(post(JSON.stringify({ x: 'a'.repeat(300) })), context)).status).toBe(413);
    expect((await POST(post(), context)).status).toBe(202);
    expect(mock.rerun).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'admin-1' }),
      'incident-1'
    );
    mock.rate.mockResolvedValue({ allowed: false });
    expect((await POST(post(), context)).status).toBe(429);
  });

  it('maps policy-off, dead-letter review, and unavailable incidents without leaking internal errors', async () => {
    mock.rerun.mockResolvedValueOnce('off').mockResolvedValueOnce('review_required').mockResolvedValueOnce('unavailable');
    expect((await POST(post(), context)).status).toBe(409);
    expect((await POST(post(), context)).status).toBe(409);
    expect((await POST(post(), context)).status).toBe(404);
    mock.rerun.mockRejectedValueOnce(new Error('secret-db-token'));
    const failed = await POST(post(), context);
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain('secret-db-token');
  });
});
