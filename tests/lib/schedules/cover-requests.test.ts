import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  tx: {} as Record<string, Record<string, ReturnType<typeof vi.fn>>>,
  relation: vi.fn(),
  overrideMutation: vi.fn(),
  logAudit: vi.fn(),
  notify: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ default: h.tx }));
vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: vi.fn((op: (tx: unknown) => unknown) => op(h.tx)),
}));
vi.mock('@/lib/audit', () => ({ logAudit: h.logAudit }));
vi.mock('@/lib/in-app-notifications', () => ({ createInAppNotifications: h.notify }));
vi.mock('@/lib/schedules/capabilities', () => ({ loadScheduleRelation: h.relation }));
vi.mock('@/lib/schedules/mutations', () => ({
  createScheduleOverrideMutation: h.overrideMutation,
}));

import {
  acceptScheduleCover,
  cancelScheduleCover,
  declineScheduleCover,
  expireScheduleCoverRequests,
  requestScheduleCover,
} from '@/lib/schedules/cover-requests';
import { CAPABILITIES } from '@/lib/authorization';

const now = new Date('2026-12-01T10:00:00Z');
const start = new Date('2026-12-02T18:00:00Z');
const end = new Date('2026-12-03T06:00:00Z');

const operator = (id: string) => ({
  id,
  role: 'RESPONDER',
  capabilities: [CAPABILITIES.OPERATIONS_MANAGE],
});
const admin = { id: 'admin', role: 'ADMIN', capabilities: [CAPABILITIES.ADMIN_MANAGE] };
const auditor = (id: string) => ({ id, role: 'AUDITOR', capabilities: [] });

function stored(overrides: Record<string, unknown> = {}) {
  return {
    id: 'req-1',
    scheduleId: 'sched-1',
    requesterId: 'alice',
    targetUserId: 'bob',
    start,
    end,
    status: 'REQUESTED',
    schedule: { name: 'Primary', timeZone: 'UTC' },
    requester: { name: 'Alice' },
    ...overrides,
  };
}

function resetTx(request: Record<string, unknown> | null = stored()) {
  h.tx.onCallCoverRequest = {
    findUnique: vi.fn().mockResolvedValue(request),
    findFirst: vi.fn().mockResolvedValue(null),
    findMany: vi.fn().mockResolvedValue([]),
    create: vi.fn(async ({ data }) => ({ ...stored(), ...data, id: 'req-new' })),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  h.tx.user = {
    findUnique: vi
      .fn()
      .mockResolvedValue({ id: 'bob', name: 'Bob', role: 'RESPONDER', status: 'ACTIVE' }),
  };
  h.tx.teamMember = { findMany: vi.fn().mockResolvedValue([{ userId: 'lead' }]) };
  h.tx.onCallLayerUser = {
    findMany: vi.fn().mockResolvedValue([
      { userId: 'alice', user: { role: 'RESPONDER' } },
      { userId: 'bob', user: { role: 'RESPONDER' } },
      { userId: 'carol', user: { role: 'RESPONDER' } },
      { userId: 'bob', user: { role: 'RESPONDER' } },
      // A role that cannot cover is never asked...
      { userId: 'stakeholder', user: { role: 'USER' } },
      // ...unless a custom role gives it operations access, as accepting would allow.
      {
        userId: 'custom-ops',
        user: {
          role: 'USER',
          customRole: {
            id: 'cr-1',
            name: 'Ops helper',
            capabilities: ['operations.manage'],
            archivedAt: null,
          },
          accessGrants: [],
        },
      },
    ]),
  };
}

const createdOverride = { id: 'ovr-1' };

beforeEach(() => {
  vi.clearAllMocks();
  resetTx();
  h.relation.mockResolvedValue({
    isAssignedMember: true,
    isOwningTeamLead: false,
    hasScopedView: true,
  });
  // Behaves like the canonical command: beforeWrite, (override write), afterCreate, in one tx.
  h.overrideMutation.mockImplementation(async (_input, afterCreate, beforeWrite) => {
    await beforeWrite?.(h.tx);
    await afterCreate?.(h.tx, createdOverride);
    return createdOverride;
  });
});

const recipientsOf = (call = 0) => h.notify.mock.calls.at(call)?.[0].userIds as string[];

describe('requestScheduleCover', () => {
  const input = { scheduleId: 'sched-1', targetUserId: 'bob', start, end, note: ' Flight ' };

  it.each([
    ['a start in the past', { start: new Date('2026-12-01T09:00:00Z') }, 'future'],
    ['a start equal to now', { start: now }, 'future'],
    [
      'an end before the start',
      { end: new Date('2026-12-02T17:00:00Z') },
      'End must be after start',
    ],
    ['an empty range', { end: start }, 'End must be after start'],
    ['more than 31 days', { end: new Date('2027-01-05T00:00:00Z') }, '31 days'],
    ['the requester as target', { targetUserId: 'alice' }, 'other than yourself'],
    ['a note over 500 characters', { note: 'x'.repeat(501) }, '500'],
  ])('rejects %s', async (_label, patch, message) => {
    await expect(
      requestScheduleCover({ ...input, ...patch }, operator('alice'), now)
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      userMessage: expect.stringContaining(message),
    });
    expect(h.tx.onCallCoverRequest.create).not.toHaveBeenCalled();
  });

  it('refuses a missing schedule', async () => {
    h.relation.mockResolvedValue(null);
    await expect(requestScheduleCover(input, operator('alice'), now)).rejects.toMatchObject({
      code: 'SCHEDULE_NOT_FOUND',
    });
  });

  it('refuses someone who is not assigned to the schedule, even an admin', async () => {
    h.relation.mockResolvedValue({
      isAssignedMember: false,
      isOwningTeamLead: true,
      hasScopedView: false,
    });
    await expect(requestScheduleCover(input, admin, now)).rejects.toMatchObject({
      code: 'SCHEDULE_OVERRIDE_ACCESS_DENIED',
    });
  });

  it('refuses a read-only member (no operator rights)', async () => {
    await expect(requestScheduleCover(input, auditor('alice'), now)).rejects.toMatchObject({
      code: 'SCHEDULE_OVERRIDE_ACCESS_DENIED',
    });
  });

  it.each([
    ['missing', null],
    ['inactive', { id: 'bob', name: 'Bob', role: 'RESPONDER', status: 'DISABLED' }],
  ])('refuses a %s target', async (_label, target) => {
    h.tx.user.findUnique.mockResolvedValue(target);
    await expect(requestScheduleCover(input, operator('alice'), now)).rejects.toMatchObject({
      code: 'SCHEDULE_RESPONDER_NOT_ACTIVE',
    });
  });

  it('refuses a stakeholder target, who can never be on call', async () => {
    h.tx.user.findUnique.mockResolvedValue({
      id: 'bob',
      name: 'Bob',
      role: 'STAKEHOLDER',
      status: 'ACTIVE',
    });
    await expect(requestScheduleCover(input, operator('alice'), now)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      userMessage: expect.stringContaining('stakeholder'),
    });
  });

  it('refuses a second open request that overlaps the first', async () => {
    h.tx.onCallCoverRequest.findFirst.mockResolvedValue({ id: 'req-old' });
    await expect(requestScheduleCover(input, operator('alice'), now)).rejects.toMatchObject({
      code: 'RESOURCE_CONFLICT',
    });
    expect(h.tx.onCallCoverRequest.findFirst).toHaveBeenCalledWith({
      where: {
        scheduleId: 'sched-1',
        requesterId: 'alice',
        status: 'REQUESTED',
        start: { lt: end },
        end: { gt: start },
      },
      select: { id: true },
    });
  });

  it('creates a direct request, audits it, and notifies only the teammate', async () => {
    await requestScheduleCover(input, operator('alice'), now);

    expect(h.tx.onCallCoverRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          requesterId: 'alice',
          targetUserId: 'bob',
          note: 'Flight',
        }),
      })
    );
    expect(h.logAudit).toHaveBeenCalledTimes(1);
    expect(h.logAudit.mock.calls[0][0]).toMatchObject({
      action: 'schedule.cover.requested',
      entityType: 'SCHEDULE',
      entityId: 'sched-1',
      actorId: 'alice',
    });
    expect(recipientsOf()).toEqual(['bob']);
    expect(h.notify.mock.calls[0][0]).toMatchObject({
      entityType: 'SCHEDULE_COVER_REQUEST',
      entityId: 'sched-1',
      dedupeKey: 'schedule-cover:req-new:requested',
    });
    // Written with the transaction, so the notification commits with the request.
    expect(h.notify.mock.calls[0][1]).toBe(h.tx);
  });

  it('opens a request to every other schedule member, once each', async () => {
    await requestScheduleCover({ ...input, targetUserId: null }, operator('alice'), now);
    expect(h.tx.user.findUnique).not.toHaveBeenCalled();
    expect(recipientsOf()).toEqual(['bob', 'carol', 'custom-ops']);
  });

  it('accepts a direct request to a USER whose custom role can cover', async () => {
    h.tx.user.findUnique.mockResolvedValue({
      id: 'custom-ops',
      name: 'Ops helper',
      role: 'USER',
      status: 'ACTIVE',
      customRole: {
        id: 'cr-1',
        name: 'Ops',
        capabilities: ['operations.manage'],
        archivedAt: null,
      },
      accessGrants: [],
    });
    await expect(
      requestScheduleCover({ ...input, targetUserId: 'custom-ops' }, operator('alice'), now)
    ).resolves.toBeDefined();

    h.tx.user.findUnique.mockResolvedValue({
      id: 'plain',
      name: 'Plain',
      role: 'USER',
      status: 'ACTIVE',
      accessGrants: [],
    });
    await expect(
      requestScheduleCover({ ...input, targetUserId: 'plain' }, operator('alice'), now)
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('acceptScheduleCover', () => {
  it('creates the override through the canonical command and claims the request', async () => {
    const result = await acceptScheduleCover('req-1', operator('bob'), now);

    expect(h.overrideMutation).toHaveBeenCalledWith(
      { scheduleId: 'sched-1', userId: 'bob', replacesUserId: 'alice', start, end },
      expect.any(Function),
      expect.any(Function)
    );
    expect(h.tx.onCallCoverRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req-1', status: 'REQUESTED' },
      data: { status: 'ACCEPTED', acceptedById: 'bob', overrideId: 'ovr-1', respondedAt: now },
    });
    expect(h.logAudit).toHaveBeenCalledTimes(1);
    expect(h.logAudit.mock.calls[0][0]).toMatchObject({
      action: 'schedule.cover.accepted',
      details: expect.objectContaining({ overrideId: 'ovr-1', replacesUserId: 'alice' }),
    });
    expect(recipientsOf()).toEqual(['alice', 'lead']);
    expect(result.override).toBe(createdOverride);
    expect(result.request.status).toBe('ACCEPTED');
  });

  it('does not notify the acceptor when they also lead the owning team', async () => {
    h.tx.teamMember.findMany.mockResolvedValue([{ userId: 'bob' }]);
    await acceptScheduleCover('req-1', operator('bob'), now);
    expect(recipientsOf()).toEqual(['alice']);
  });

  it('refuses someone other than the asked teammate', async () => {
    await expect(acceptScheduleCover('req-1', operator('carol'), now)).rejects.toMatchObject({
      code: 'SCHEDULE_OVERRIDE_ACCESS_DENIED',
    });
    expect(h.tx.onCallCoverRequest.updateMany).not.toHaveBeenCalled();
  });

  it('refuses an asked teammate without operator rights', async () => {
    await expect(acceptScheduleCover('req-1', auditor('bob'), now)).rejects.toMatchObject({
      code: 'SCHEDULE_OVERRIDE_ACCESS_DENIED',
    });
  });

  it('lets any operator on the schedule accept an open request', async () => {
    resetTx(stored({ targetUserId: null }));
    await acceptScheduleCover('req-1', operator('carol'), now);
    expect(h.relation).toHaveBeenCalledWith(h.tx, 'sched-1', 'carol');
    expect(h.tx.onCallCoverRequest.updateMany).toHaveBeenCalled();
  });

  it('refuses an open request for someone not on the schedule', async () => {
    resetTx(stored({ targetUserId: null }));
    h.relation.mockResolvedValue({
      isAssignedMember: false,
      isOwningTeamLead: false,
      hasScopedView: false,
    });
    await expect(acceptScheduleCover('req-1', operator('dave'), now)).rejects.toMatchObject({
      code: 'SCHEDULE_OVERRIDE_ACCESS_DENIED',
    });
  });

  it('refuses the requester accepting their own open request', async () => {
    resetTx(stored({ targetUserId: null }));
    await expect(acceptScheduleCover('req-1', operator('alice'), now)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it.each([
    ['ACCEPTED', 'already accepted'],
    ['DECLINED', 'declined'],
    ['CANCELLED', 'cancelled'],
    ['EXPIRED', 'expired'],
  ])('refuses a request that is %s', async (status, message) => {
    // The first read is outside the transaction; the in-transaction re-read decides.
    h.tx.onCallCoverRequest.findUnique
      .mockResolvedValueOnce(stored())
      .mockResolvedValueOnce(stored({ status }));
    await expect(acceptScheduleCover('req-1', operator('bob'), now)).rejects.toMatchObject({
      code: 'RESOURCE_CONFLICT',
      userMessage: expect.stringContaining(message),
    });
    expect(h.tx.onCallCoverRequest.updateMany).not.toHaveBeenCalled();
  });

  it('refuses once the coverage period has started, even before the sweep runs', async () => {
    await expect(
      acceptScheduleCover('req-1', operator('bob'), new Date(start.getTime() + 1))
    ).rejects.toMatchObject({
      code: 'RESOURCE_CONFLICT',
      userMessage: expect.stringContaining('expired'),
    });
  });

  it('fails the whole transaction when the claim loses (no orphan override)', async () => {
    h.tx.onCallCoverRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(acceptScheduleCover('req-1', operator('bob'), now)).rejects.toMatchObject({
      code: 'RESOURCE_CONFLICT',
    });
    expect(h.logAudit).not.toHaveBeenCalled();
  });

  it('reports a missing request', async () => {
    resetTx(null);
    await expect(acceptScheduleCover('nope', operator('bob'), now)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    expect(h.overrideMutation).not.toHaveBeenCalled();
  });

  it('propagates the override command conflict (requester already covered)', async () => {
    h.overrideMutation.mockRejectedValue(
      Object.assign(new Error('conflict'), { code: 'SCHEDULE_OVERRIDE_CONFLICT' })
    );
    await expect(acceptScheduleCover('req-1', operator('bob'), now)).rejects.toMatchObject({
      code: 'SCHEDULE_OVERRIDE_CONFLICT',
    });
  });
});

describe('declineScheduleCover', () => {
  it('lets the asked teammate decline and tells the requester they are still on call', async () => {
    await declineScheduleCover('req-1', operator('bob'), now);
    expect(h.tx.onCallCoverRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req-1', status: 'REQUESTED' },
      data: { status: 'DECLINED', respondedAt: now },
    });
    expect(h.logAudit.mock.calls[0][0].action).toBe('schedule.cover.declined');
    expect(recipientsOf()).toEqual(['alice']);
    expect(h.notify.mock.calls[0][0].message).toContain('still on call');
  });

  it('refuses anyone else', async () => {
    await expect(declineScheduleCover('req-1', operator('carol'), now)).rejects.toMatchObject({
      code: 'SCHEDULE_OVERRIDE_ACCESS_DENIED',
    });
  });

  it('refuses declining an open request', async () => {
    resetTx(stored({ targetUserId: null }));
    await expect(declineScheduleCover('req-1', operator('bob'), now)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('refuses a request that was already answered', async () => {
    resetTx(stored({ status: 'ACCEPTED' }));
    await expect(declineScheduleCover('req-1', operator('bob'), now)).rejects.toMatchObject({
      code: 'RESOURCE_CONFLICT',
    });
  });
});

describe('cancelScheduleCover', () => {
  it('lets the requester cancel and tells the asked teammate', async () => {
    await cancelScheduleCover('req-1', operator('alice'), now);
    expect(h.tx.onCallCoverRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req-1', status: 'REQUESTED' },
      data: { status: 'CANCELLED', respondedAt: now },
    });
    expect(h.logAudit.mock.calls[0][0].action).toBe('schedule.cover.cancelled');
    expect(recipientsOf()).toEqual(['bob']);
  });

  it('tells every other member when an open request is cancelled', async () => {
    resetTx(stored({ targetUserId: null }));
    await cancelScheduleCover('req-1', operator('alice'), now);
    expect(recipientsOf()).toEqual(['bob', 'carol', 'custom-ops']);
  });

  it('lets an administrator cancel', async () => {
    await cancelScheduleCover('req-1', admin, now);
    expect(h.tx.onCallCoverRequest.updateMany).toHaveBeenCalled();
  });

  it('refuses the asked teammate (they decline instead)', async () => {
    await expect(cancelScheduleCover('req-1', operator('bob'), now)).rejects.toMatchObject({
      code: 'SCHEDULE_OVERRIDE_ACCESS_DENIED',
    });
  });

  it('refuses after acceptance', async () => {
    resetTx(stored({ status: 'ACCEPTED' }));
    await expect(cancelScheduleCover('req-1', operator('alice'), now)).rejects.toMatchObject({
      code: 'RESOURCE_CONFLICT',
      userMessage: expect.stringContaining('accepted'),
    });
  });
});

describe('expireScheduleCoverRequests', () => {
  it('does nothing when no request is due', async () => {
    expect(await expireScheduleCoverRequests(now)).toBe(0);
    expect(h.tx.onCallCoverRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'REQUESTED', start: { lte: now } }, take: 200 })
    );
    expect(h.tx.onCallCoverRequest.updateMany).not.toHaveBeenCalled();
  });

  it('expires due requests, audits and tells each requester, skipping ones answered meanwhile', async () => {
    h.tx.onCallCoverRequest.findMany.mockResolvedValue([
      stored({ id: 'req-a' }),
      stored({ id: 'req-b', requesterId: 'carol' }),
    ]);
    h.tx.onCallCoverRequest.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    expect(await expireScheduleCoverRequests(now)).toBe(1);
    expect(h.tx.onCallCoverRequest.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'req-a', status: 'REQUESTED' },
      data: { status: 'EXPIRED', respondedAt: now },
    });
    expect(h.logAudit).toHaveBeenCalledTimes(1);
    expect(h.logAudit.mock.calls[0][0]).toMatchObject({ action: 'schedule.cover.expired' });
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(recipientsOf()).toEqual(['alice']);
  });

  it('keeps expiring the rest of the batch when one row fails', async () => {
    h.tx.onCallCoverRequest.findMany.mockResolvedValue([
      stored({ id: 'req-bad' }),
      stored({ id: 'req-good' }),
    ]);
    h.tx.onCallCoverRequest.updateMany
      .mockRejectedValueOnce(new Error('deadlock'))
      .mockResolvedValueOnce({ count: 1 });

    expect(await expireScheduleCoverRequests(now)).toBe(1);
    expect(h.tx.onCallCoverRequest.updateMany).toHaveBeenCalledTimes(2);
    expect(h.notify).toHaveBeenCalledTimes(1);
  });
});
