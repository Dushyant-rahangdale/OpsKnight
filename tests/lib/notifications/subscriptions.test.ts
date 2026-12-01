import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  logAudit: vi.fn(),
  resolveUserActor: vi.fn(),
  authorize: vi.fn(),
  userMayActOnIncident: vi.fn(),
  createInAppNotifications: vi.fn(),
  getUserNotificationChannels: vi.fn(),
  sendNotification: vi.fn(),
  policySteps: vi.fn(),
  resolveTarget: vi.fn(),
  tx: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    service: { findMany: vi.fn() },
    incident: { findUnique: vi.fn() },
    userIncidentSubscription: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  },
}));

vi.mock('@/lib/prisma', () => ({ default: mocks.tx }));
vi.mock('@/lib/audit', () => ({ logAudit: mocks.logAudit }));
vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: (operation: (tx: unknown) => unknown) => operation(mocks.tx),
}));
vi.mock('@/lib/authorization-actors', () => ({ resolveUserActor: mocks.resolveUserActor }));
vi.mock('@/lib/authorization-policy', async original => ({
  ...(await original<typeof import('@/lib/authorization-policy')>()),
  authorize: mocks.authorize,
}));
vi.mock('@/lib/access/user-incident-access', () => ({
  userMayActOnIncident: mocks.userMayActOnIncident,
}));
vi.mock('@/lib/in-app-notifications', () => ({
  createInAppNotifications: mocks.createInAppNotifications,
}));
vi.mock('@/lib/user-notifications', () => ({
  getUserNotificationChannels: mocks.getUserNotificationChannels,
}));
vi.mock('@/lib/notifications', () => ({ sendNotification: mocks.sendNotification }));
vi.mock('@/lib/escalation/routing', () => ({ effectiveIncidentPolicySteps: mocks.policySteps }));
vi.mock('@/lib/escalation/target-resolution', () => ({
  resolveEscalationTarget: mocks.resolveTarget,
}));

import {
  incidentSubscriptionsInput,
  loadInvolvedChannelChoices,
  notifyIncidentSubscribers,
  updateIncidentSubscriptions,
} from '@/lib/notifications/subscriptions';

const incident = {
  id: 'inc-1',
  title: 'DB down',
  urgency: 'HIGH',
  serviceId: 'svc-1',
  assigneeId: null,
  createdAt: new Date('2026-11-30T10:00:00Z'),
  service: { name: 'Payments' },
};
const subscriber = (userId: string, extra: Record<string, unknown> = {}) => ({
  userId,
  urgencies: [],
  events: ['TRIGGERED', 'RESOLVED'],
  channels: [],
  ...extra,
});
const quietUser = (id: string, quiet = false) => ({
  id,
  status: 'ACTIVE',
  timeZone: 'UTC',
  quietHoursEnabled: quiet,
  quietHoursStartMinutes: 0,
  quietHoursEndMinutes: 1439,
  quietHoursWeekendAllDay: false,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tx.incident.findUnique.mockResolvedValue(incident);
  mocks.userMayActOnIncident.mockResolvedValue(true);
  mocks.policySteps.mockResolvedValue([]);
  mocks.resolveTarget.mockResolvedValue([]);
});

describe('incident subscription validation', () => {
  it('accepts service and involved rows and rejects paging channels, duplicates and empty events', () => {
    expect(
      incidentSubscriptionsInput.safeParse({
        involved: { events: ['RESOLVED'], channels: ['EMAIL'] },
        services: [{ serviceId: 'svc-1', events: ['TRIGGERED'], urgencies: ['HIGH'] }],
      }).success
    ).toBe(true);
    for (const bad of [
      { involved: null, services: [{ serviceId: 's', events: ['TRIGGERED'], channels: ['SMS'] }] },
      { involved: { events: [], channels: ['VOICE'] }, services: [] },
      { involved: null, services: [{ serviceId: 's', events: [] }] },
      {
        involved: null,
        services: [
          { serviceId: 's', events: ['RESOLVED'] },
          { serviceId: 's', events: ['TRIGGERED'] },
        ],
      },
      {
        involved: null,
        services: Array.from({ length: 21 }, (_, i) => ({
          serviceId: `s${i}`,
          events: ['RESOLVED'],
        })),
      },
      { services: [] },
    ])
      expect(incidentSubscriptionsInput.safeParse(bad).success).toBe(false);
  });
});

describe('updateIncidentSubscriptions', () => {
  beforeEach(() => {
    mocks.tx.user.findUnique.mockResolvedValue({ id: 'u-1', revision: 3 });
    mocks.tx.userIncidentSubscription.findMany.mockResolvedValue([]);
    mocks.resolveUserActor.mockResolvedValue({ id: 'u-1', status: 'ACTIVE' });
    mocks.tx.service.findMany.mockResolvedValue([{ id: 'svc-1', teamId: 't-1' }]);
  });

  it('refuses a service the user cannot read, before any write', async () => {
    mocks.authorize.mockReturnValue({ allowed: false });
    await expect(
      updateIncidentSubscriptions('u-1', {
        involved: null,
        services: [{ serviceId: 'svc-1', events: ['TRIGGERED'] }],
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(mocks.tx.userIncidentSubscription.deleteMany).not.toHaveBeenCalled();
  });

  it('refuses an unknown service', async () => {
    mocks.authorize.mockReturnValue({ allowed: true });
    mocks.tx.service.findMany.mockResolvedValue([]);
    await expect(
      updateIncidentSubscriptions('u-1', {
        involved: null,
        services: [{ serviceId: 'gone', events: ['TRIGGERED'] }],
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('rejects a stale revision', async () => {
    await expect(
      updateIncidentSubscriptions('u-1', { involved: null, services: [] }, { expectedRevision: 2 })
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });

  it('replaces every row, audits once and bumps the revision', async () => {
    mocks.authorize.mockReturnValue({ allowed: true });
    await updateIncidentSubscriptions(
      'u-1',
      {
        involved: { events: ['RESOLVED'], channels: ['PUSH'] },
        services: [{ serviceId: 'svc-1', events: ['TRIGGERED'], urgencies: ['HIGH'] }],
      },
      { expectedRevision: 3 }
    );
    expect(mocks.tx.userIncidentSubscription.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u-1' },
    });
    expect(mocks.tx.userIncidentSubscription.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: 'u-1',
          scope: 'SERVICE',
          serviceId: 'svc-1',
          urgencies: ['HIGH'],
          events: ['TRIGGERED'],
          channels: [],
        },
        { userId: 'u-1', scope: 'INVOLVED', events: ['RESOLVED'], channels: ['PUSH'] },
      ],
    });
    expect(mocks.logAudit).toHaveBeenCalledTimes(1);
    expect(mocks.tx.$executeRaw).toHaveBeenCalledTimes(1);
  });
});

describe('loadInvolvedChannelChoices', () => {
  it('gives chosen channels for listed events, in-app only otherwise, and nothing without a row', async () => {
    mocks.tx.userIncidentSubscription.findMany.mockResolvedValue([
      { userId: 'a', events: ['RESOLVED'], channels: ['EMAIL', 'SLACK'] },
      { userId: 'b', events: ['ACKNOWLEDGED'], channels: ['PUSH'] },
    ]);
    const choices = await loadInvolvedChannelChoices(['a', 'b', 'c'], 'RESOLVED');
    expect(choices.get('a')).toEqual(['EMAIL', 'SLACK']);
    expect(choices.get('b')).toEqual([]);
    expect(choices.has('c')).toBe(false);
    expect(mocks.tx.userIncidentSubscription.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 3 })
    );
  });
});

describe('notifyIncidentSubscribers', () => {
  it('bounds the query, skips paged people and excluded users, and filters by urgency in SQL', async () => {
    mocks.tx.userIncidentSubscription.findMany.mockResolvedValue([subscriber('a')]);
    const count = await notifyIncidentSubscribers({
      incidentId: 'inc-1',
      event: 'TRIGGERED',
      excludeUserIds: ['x'],
    });
    expect(count).toBe(1);
    const query = mocks.tx.userIncidentSubscription.findMany.mock.calls[0][0];
    expect(query.take).toBe(100);
    expect(query.where).toMatchObject({
      scope: 'SERVICE',
      serviceId: 'svc-1',
      events: { has: 'TRIGGERED' },
      OR: [{ urgencies: { isEmpty: true } }, { urgencies: { has: 'HIGH' } }],
      userId: { notIn: ['x'] },
      user: {
        status: 'ACTIVE',
        notifications: { none: { incidentId: 'inc-1', eventType: 'triggered' } },
      },
    });
    expect(mocks.createInAppNotifications).toHaveBeenCalledWith(
      expect.objectContaining({
        userIds: ['a'],
        title: 'New Incident',
        dedupeKey: 'inc-1:subscription:TRIGGERED:2026-11-30T10:00:00.000Z',
      })
    );
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });

  it("skips the owner and the paged level's targets before their page rows exist", async () => {
    mocks.tx.incident.findUnique.mockResolvedValue({ ...incident, assigneeId: 'owner' });
    mocks.policySteps.mockResolvedValue([
      { targetType: 'USER', targetUserId: 'lvl1', notifyOnlyTeamLead: false },
      { targetType: 'SCHEDULE', targetScheduleId: 'sch-1', notifyOnlyTeamLead: false },
    ]);
    mocks.resolveTarget.mockResolvedValue(['oncall-1', 'oncall-2']);
    mocks.tx.userIncidentSubscription.findMany.mockResolvedValue([subscriber('a')]);
    await notifyIncidentSubscribers({ incidentId: 'inc-1', event: 'TRIGGERED', pagedStepIndex: 1 });
    expect(mocks.resolveTarget).toHaveBeenCalledWith('SCHEDULE', 'sch-1', expect.any(Date), false);
    expect(mocks.tx.userIncidentSubscription.findMany.mock.calls[0][0].where.userId).toEqual({
      notIn: ['owner', 'oncall-1', 'oncall-2'],
    });
    // Lifecycle events do not look up responders.
    mocks.policySteps.mockClear();
    await notifyIncidentSubscribers({ incidentId: 'inc-1', event: 'RESOLVED' });
    expect(mocks.policySteps).not.toHaveBeenCalled();
  });

  it('drops subscribers who can no longer read the incident', async () => {
    mocks.tx.userIncidentSubscription.findMany.mockResolvedValue([
      subscriber('a'),
      subscriber('b'),
    ]);
    mocks.userMayActOnIncident.mockImplementation(async (userId: string) => userId === 'b');
    expect(await notifyIncidentSubscribers({ incidentId: 'inc-1', event: 'TRIGGERED' })).toBe(1);
    expect(mocks.createInAppNotifications).toHaveBeenCalledWith(
      expect.objectContaining({ userIds: ['b'] })
    );
  });

  it('pages past subscribers who cannot read the incident to fill the cap, within a bound', async () => {
    const page = (prefix: string, count = 100) =>
      Array.from({ length: count }, (_, i) => ({
        ...subscriber(`${prefix}${i}`),
        id: `${prefix}${i}`,
      }));
    // First page: nobody may read. Second page: everyone may.
    mocks.tx.userIncidentSubscription.findMany
      .mockResolvedValueOnce(page('hidden-'))
      .mockResolvedValueOnce(page('ok-', 30));
    mocks.userMayActOnIncident.mockImplementation(async (userId: string) =>
      userId.startsWith('ok-')
    );

    expect(await notifyIncidentSubscribers({ incidentId: 'inc-1', event: 'TRIGGERED' })).toBe(30);
    const calls = mocks.tx.userIncidentSubscription.findMany.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1][0]).toMatchObject({ cursor: { id: 'hidden-99' }, skip: 1 });

    // Every page full of non-readers: stops after five pages.
    mocks.tx.userIncidentSubscription.findMany.mockReset().mockResolvedValue(page('hidden-'));
    expect(await notifyIncidentSubscribers({ incidentId: 'inc-1', event: 'TRIGGERED' })).toBe(0);
    expect(mocks.tx.userIncidentSubscription.findMany).toHaveBeenCalledTimes(5);
  });

  it('sends only chosen, reachable non-paging channels, never as a triggered page', async () => {
    mocks.tx.userIncidentSubscription.findMany.mockResolvedValue([
      subscriber('a', { channels: ['EMAIL', 'SLACK'] }),
    ]);
    mocks.tx.user.findMany.mockResolvedValue([quietUser('a')]);
    mocks.getUserNotificationChannels.mockResolvedValue(['EMAIL', 'SMS', 'VOICE', 'PUSH']);
    await notifyIncidentSubscribers({ incidentId: 'inc-1', event: 'TRIGGERED' });
    expect(mocks.sendNotification).toHaveBeenCalledTimes(1);
    expect(mocks.sendNotification).toHaveBeenCalledWith(
      'inc-1',
      'a',
      'EMAIL',
      '[Payments] DB down was triggered',
      undefined,
      'updated',
      'inc-1:subscription:TRIGGERED:2026-11-30T10:00:00.000Z'
    );
  });

  it('holds disruptive copies (push) during quiet hours even for a high-urgency incident', async () => {
    mocks.tx.userIncidentSubscription.findMany.mockResolvedValue([
      subscriber('a', { channels: ['EMAIL', 'PUSH'] }),
    ]);
    mocks.tx.user.findMany.mockResolvedValue([quietUser('a', true)]);
    mocks.getUserNotificationChannels.mockResolvedValue(['EMAIL', 'PUSH']);
    await notifyIncidentSubscribers({ incidentId: 'inc-1', event: 'TRIGGERED' });
    expect(mocks.createInAppNotifications).toHaveBeenCalled();
    // Email is not disruptive, so quiet hours let it through (same rule as low-urgency pages).
    expect(mocks.sendNotification).toHaveBeenCalledTimes(1);
    expect(mocks.sendNotification.mock.calls[0][2]).toBe('EMAIL');
  });

  it('keys lifecycle events by the transition time so retries dedupe', async () => {
    mocks.tx.userIncidentSubscription.findMany.mockResolvedValue([
      subscriber('a', { channels: ['PUSH'] }),
    ]);
    mocks.tx.user.findMany.mockResolvedValue([quietUser('a')]);
    mocks.getUserNotificationChannels.mockResolvedValue(['PUSH']);
    const eventAt = new Date('2026-11-30T11:00:00Z');
    await notifyIncidentSubscribers({ incidentId: 'inc-1', event: 'RESOLVED', eventAt });
    const query = mocks.tx.userIncidentSubscription.findMany.mock.calls[0][0];
    expect(query.where.user).toEqual({ status: 'ACTIVE' });
    expect(mocks.sendNotification).toHaveBeenCalledWith(
      'inc-1',
      'a',
      'PUSH',
      '[Payments] DB down was resolved',
      undefined,
      'resolved',
      'inc-1:subscription:RESOLVED:2026-11-30T11:00:00.000Z'
    );
  });

  it('does nothing when nobody subscribes', async () => {
    mocks.tx.userIncidentSubscription.findMany.mockResolvedValue([]);
    expect(await notifyIncidentSubscribers({ incidentId: 'inc-1', event: 'RESOLVED' })).toBe(0);
    expect(mocks.createInAppNotifications).not.toHaveBeenCalled();
  });
});
