import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    incidentWarRoom: { findUnique: vi.fn(), update: vi.fn() },
    slackIntegration: { findFirst: vi.fn() },
    warRoomParticipant: { findUnique: vi.fn(), updateMany: vi.fn() },
  },
  slackApiCall: vi.fn(),
  readSlackBotToken: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ __esModule: true, default: mocks.prisma }));
vi.mock('@/lib/metrics/operational/registry', () => ({ addOperationalMetric: vi.fn() }));
vi.mock('@/lib/jobs/queue', () => ({ scheduleJob: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/war-room/providers/slack/client', () => ({ slackApiCall: mocks.slackApiCall }));
vi.mock('@/app/api/slack/oauth/token-rotation', () => ({
  readSlackBotToken: mocks.readSlackBotToken,
}));

import { syncSlackWarRoomParticipants } from '@/lib/war-room/slack-participants';

const participant = (id: string, user: string) => ({
  id,
  providerUserId: user,
  providerObjectId: null,
  desiredVersion: 1,
  addedAt: null,
});

describe('syncSlackWarRoomParticipants', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.incidentWarRoom.findUnique.mockResolvedValue({
      id: 'room-1',
      provider: 'SLACK',
      state: 'READY',
      providerChannelId: 'C1',
      providerTenantId: 'T-room',
      participants: [participant('p1', 'U-bad'), participant('p2', 'U-good')],
    });
    mocks.prisma.slackIntegration.findFirst.mockResolvedValue({ id: 'si-1', botToken: 'enc' });
    mocks.readSlackBotToken.mockResolvedValue('xoxb-room');
    mocks.prisma.warRoomParticipant.findUnique.mockResolvedValue({
      state: 'DESIRED',
      desiredVersion: 1,
    });
    mocks.prisma.warRoomParticipant.updateMany.mockResolvedValue({ count: 1 });
    mocks.slackApiCall.mockImplementation(
      async (_m: string, _t: string, args: { users: string }) =>
        args.users === 'U-bad' ? { ok: false, error: 'user_not_found' } : { ok: true }
    );
  });

  it("uses the room workspace's token and still invites everyone after a bad user", async () => {
    await expect(syncSlackWarRoomParticipants('room-1')).rejects.toThrow('user_not_found');
    expect(mocks.prisma.slackIntegration.findFirst.mock.calls[0][0].where).toMatchObject({
      workspaceId: 'T-room',
    });
    expect(mocks.slackApiCall).toHaveBeenCalledTimes(2);
    expect(mocks.slackApiCall.mock.calls.every(call => call[1] === 'xoxb-room')).toBe(true);
    expect(mocks.prisma.warRoomParticipant.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ state: 'PRESENT' }) })
    );
  });
});
