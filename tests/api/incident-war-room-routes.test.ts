import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  pendingJob: null as { id: string } | null,
  scheduleJob: vi.fn(),
  requestSlackWarRoom: vi.fn(),
}));

vi.mock('@/lib/rbac', () => ({
  assertCanViewIncident: vi.fn(),
  assertCanManageWarRoom: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    incidentWarRoom: {
      findFirst: vi.fn().mockResolvedValue({ id: 'room-1', state: 'READY', provider: 'SLACK' }),
    },
    backgroundJob: { findFirst: vi.fn(async () => mocks.pendingJob) },
  },
}));
vi.mock('@/lib/jobs/queue', () => ({
  scheduleJob: (...args: unknown[]) => mocks.scheduleJob(...args),
}));
vi.mock('@/lib/war-room/providers/slack/provision', () => ({
  requestSlackWarRoom: (...args: unknown[]) => mocks.requestSlackWarRoom(...args),
}));
vi.mock('@/lib/war-room/providers/microsoft-teams/provision', () => ({
  requestMicrosoftTeamsWarRoom: vi.fn(),
}));
vi.mock('@/lib/war-room/engine', () => ({}));

import { POST as syncPost } from '@/app/api/incidents/[id]/war-rooms/[roomId]/sync/route';
import { POST as warRoomsPost } from '@/app/api/incidents/[id]/war-rooms/route';

describe('war-room routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pendingJob = null;
    mocks.scheduleJob.mockResolvedValue('job-new');
  });

  it('reuses a pending participant sync instead of queueing one per click', async () => {
    const params = { params: Promise.resolve({ id: 'inc-1', roomId: 'room-1' }) };
    mocks.pendingJob = { id: 'job-old' };
    const res = await syncPost(new NextRequest('http://x', { method: 'POST' }), params);
    expect(await res.json()).toMatchObject({ jobId: 'job-old' });
    expect(mocks.scheduleJob).not.toHaveBeenCalled();
  });

  it('refuses a PRIVATE membership request instead of silently creating a standard channel', async () => {
    const res = await warRoomsPost(
      new NextRequest('http://x', {
        method: 'POST',
        body: JSON.stringify({
          action: 'CREATE',
          provider: 'SLACK',
          options: { membershipType: 'PRIVATE' },
        }),
      }),
      { params: Promise.resolve({ id: 'inc-1' }) }
    );
    expect(res.status).toBe(400);
    expect(mocks.requestSlackWarRoom).not.toHaveBeenCalled();
  });
});
