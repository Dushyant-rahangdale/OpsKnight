import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUserNotificationChannels: vi.fn(),
  logAudit: vi.fn(),
  tx: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    user: { findUnique: vi.fn() },
    userNotificationRule: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  },
}));

vi.mock('@/lib/prisma', () => ({ default: mocks.tx }));
vi.mock('@/lib/user-notifications', () => ({
  getUserNotificationChannels: mocks.getUserNotificationChannels,
}));
vi.mock('@/lib/audit', () => ({ logAudit: mocks.logAudit }));
vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: (operation: (tx: unknown) => unknown) => operation(mocks.tx),
}));

import {
  advanceNextNotificationRule,
  notificationRulesInput,
  recommendedNotificationRules,
  resolveRuleSchedule,
  ruleUrgencyFor,
  updateNotificationRules,
} from '@/lib/notifications/rules';

describe('notification rule validation', () => {
  it('accepts ordered steps and rejects out-of-range delays, too many steps and duplicates', () => {
    expect(
      notificationRulesInput.safeParse({
        high: [
          { channel: 'PUSH', delayMinutes: 0 },
          { channel: 'VOICE', delayMinutes: 60 },
          { channel: 'PUSH', delayMinutes: 2 },
        ],
        low: [],
      }).success
    ).toBe(true);
    for (const bad of [
      { high: [{ channel: 'PUSH', delayMinutes: 61 }], low: [] },
      { high: [{ channel: 'PUSH', delayMinutes: -1 }], low: [] },
      { high: [{ channel: 'PUSH', delayMinutes: 1.5 }], low: [] },
      { high: [{ channel: 'WEBHOOK', delayMinutes: 0 }], low: [] },
      {
        high: [],
        low: Array.from({ length: 11 }, (_, i) => ({ channel: 'EMAIL', delayMinutes: i })),
      },
      {
        high: [
          { channel: 'SMS', delayMinutes: 2 },
          { channel: 'SMS', delayMinutes: 2 },
        ],
        low: [],
      },
      // Same channel closer than 2 minutes, or a third time.
      {
        high: [
          { channel: 'VOICE', delayMinutes: 5 },
          { channel: 'VOICE', delayMinutes: 4 },
        ],
        low: [],
      },
      {
        high: [0, 5, 10].map(delayMinutes => ({ channel: 'SMS', delayMinutes })),
        low: [],
      },
      { high: [] },
      { high: [], low: [], extra: true },
    ]) {
      expect(notificationRulesInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('maps MEDIUM to the HIGH list', () => {
    expect(['LOW', 'MEDIUM', 'HIGH'].map(u => ruleUrgencyFor(u as never))).toEqual([
      'LOW',
      'HIGH',
      'HIGH',
    ]);
  });
});

describe('resolveRuleSchedule', () => {
  const rules = [
    { channel: 'VOICE' as const, delayMinutes: 5 },
    { channel: 'PUSH' as const, delayMinutes: 0 },
    { channel: 'PUSH' as const, delayMinutes: 0 },
    { channel: 'SMS' as const, delayMinutes: 2 },
  ];

  it('returns null (legacy fan-out) when there are no rules or nothing is reachable', () => {
    expect(resolveRuleSchedule([], ['PUSH'])).toBeNull();
    expect(resolveRuleSchedule(rules, ['EMAIL'])).toBeNull();
  });

  it('drops unreachable channels, dedupes and orders by delay', () => {
    expect(resolveRuleSchedule(rules, ['PUSH', 'VOICE'])).toEqual([
      { channel: 'PUSH', delayMinutes: 0 },
      { channel: 'VOICE', delayMinutes: 5 },
    ]);
  });

  it('honours a step channel restriction, falling back to the legacy fan-out when nothing matches', () => {
    expect(resolveRuleSchedule(rules, ['PUSH', 'SMS', 'VOICE'], ['SMS'])).toEqual([
      { channel: 'SMS', delayMinutes: 2 },
    ]);
    // No matching rule: the legacy fan-out (restricted to the step's channels) runs instead.
    expect(resolveRuleSchedule(rules, ['PUSH', 'SMS'], ['WHATSAPP'])).toBeNull();
    expect(resolveRuleSchedule(rules, ['PUSH', 'SMS', 'VOICE', 'EMAIL'], ['EMAIL'])).toBeNull();
  });
});

describe('recommendedNotificationRules', () => {
  it('builds push, SMS, voice from what is available', () => {
    expect(recommendedNotificationRules(['PUSH', 'SMS', 'VOICE', 'EMAIL'])).toEqual({
      high: [
        { channel: 'PUSH', delayMinutes: 0 },
        { channel: 'SMS', delayMinutes: 1 },
        { channel: 'VOICE', delayMinutes: 3 },
      ],
      low: [{ channel: 'EMAIL', delayMinutes: 0 }],
    });
    expect(recommendedNotificationRules(['SMS'])).toEqual({
      high: [{ channel: 'SMS', delayMinutes: 0 }],
      low: [],
    });
    expect(recommendedNotificationRules(['EMAIL']).high).toEqual([
      { channel: 'EMAIL', delayMinutes: 0 },
    ]);
  });
});

describe('advanceNextNotificationRule (failover)', () => {
  const now = new Date('2026-04-01T09:00:00.000Z');
  const store = () => ({
    notification: { findFirst: vi.fn(), updateMany: vi.fn() },
  });

  it('pulls the earliest pending critical page for the same incident and user forward to now', async () => {
    const db = store();
    const scheduledAt = new Date('2026-04-01T09:03:00.000Z');
    db.notification.findFirst.mockResolvedValue({ id: 'n-2', scheduledAt });
    db.notification.updateMany.mockResolvedValue({ count: 1 });
    await expect(
      advanceNextNotificationRule(
        db as never,
        { incidentId: 'inc-1', userId: 'u-1', templateKey: 'incident-triggered' },
        now
      )
    ).resolves.toBe('n-2');
    expect(db.notification.findFirst.mock.calls[0][0]).toMatchObject({
      where: {
        incidentId: 'inc-1',
        userId: 'u-1',
        status: 'PENDING',
        priority: 0,
        scheduledAt: { gt: now },
      },
      orderBy: { scheduledAt: 'asc' },
    });
    // Compare-and-set on the read scheduledAt: a concurrent failover cannot move a second row.
    expect(db.notification.updateMany).toHaveBeenCalledWith({
      where: { id: 'n-2', status: 'PENDING', scheduledAt },
      data: { scheduledAt: now, nextAttemptAt: now },
    });
  });

  it('does nothing for non-page notifications or when no step is pending', async () => {
    const db = store();
    await expect(
      advanceNextNotificationRule(db as never, {
        incidentId: 'inc-1',
        userId: 'u-1',
        templateKey: 'incident-updated',
      })
    ).resolves.toBeNull();
    await expect(
      advanceNextNotificationRule(db as never, {
        incidentId: null,
        userId: 'u-1',
        templateKey: 'incident-triggered',
      })
    ).resolves.toBeNull();
    expect(db.notification.findFirst).not.toHaveBeenCalled();
    db.notification.findFirst.mockResolvedValue(null);
    await expect(
      advanceNextNotificationRule(db as never, {
        incidentId: 'inc-1',
        userId: 'u-1',
        templateKey: 'incident-triggered',
      })
    ).resolves.toBeNull();
    expect(db.notification.updateMany).not.toHaveBeenCalled();
  });
});

describe('updateNotificationRules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUserNotificationChannels.mockResolvedValue(['PUSH', 'SMS']);
    mocks.tx.user.findUnique.mockResolvedValue({ id: 'u-1', revision: 4 });
    mocks.tx.userNotificationRule.findMany.mockResolvedValue([]);
  });

  it('rejects a channel the user cannot receive on, before touching the database', async () => {
    await expect(
      updateNotificationRules('u-1', { high: [{ channel: 'VOICE', delayMinutes: 0 }], low: [] })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(mocks.tx.userNotificationRule.deleteMany).not.toHaveBeenCalled();
  });

  it('rejects a stale revision', async () => {
    await expect(
      updateNotificationRules(
        'u-1',
        { high: [{ channel: 'PUSH', delayMinutes: 0 }], low: [] },
        { expectedRevision: 3 }
      )
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(mocks.tx.userNotificationRule.deleteMany).not.toHaveBeenCalled();
  });

  it('replaces the rules in order, bumps the revision and audits once', async () => {
    await updateNotificationRules(
      'u-1',
      {
        high: [
          { channel: 'PUSH', delayMinutes: 0 },
          { channel: 'SMS', delayMinutes: 2 },
        ],
        low: [{ channel: 'PUSH', delayMinutes: 0 }],
      },
      { expectedRevision: 4 }
    );
    expect(mocks.tx.userNotificationRule.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u-1' },
    });
    expect(mocks.tx.userNotificationRule.createMany).toHaveBeenCalledWith({
      data: [
        { userId: 'u-1', urgency: 'HIGH', channel: 'PUSH', delayMinutes: 0, sortOrder: 0 },
        { userId: 'u-1', urgency: 'HIGH', channel: 'SMS', delayMinutes: 2, sortOrder: 1 },
        { userId: 'u-1', urgency: 'LOW', channel: 'PUSH', delayMinutes: 0, sortOrder: 0 },
      ],
    });
    expect(mocks.tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(mocks.logAudit).toHaveBeenCalledTimes(1);
    expect(mocks.logAudit.mock.calls[0][0]).toMatchObject({
      action: 'user.notification_rules.updated',
      source: 'UI',
    });
    // The User row stays locked across the write; endpoint health was read before the lock.
    expect(mocks.getUserNotificationChannels).toHaveBeenCalledTimes(1);
  });

  it('clearing every rule returns the user to the legacy fan-out', async () => {
    await updateNotificationRules('u-1', { high: [], low: [] });
    expect(mocks.tx.userNotificationRule.deleteMany).toHaveBeenCalled();
    expect(mocks.tx.userNotificationRule.createMany).not.toHaveBeenCalled();
  });
});

describe('ruleStepReassignedAway', () => {
  it('stops a delayed step only when ownership moved to someone else', async () => {
    const { ruleStepReassignedAway } = await import('@/lib/notification-control-plane');
    const step = { userId: 'u-1', ruleDelayMinutes: 3, assigneeAtPage: 'u-1' };
    expect(ruleStepReassignedAway(step, 'u-2')).toBe(true);
    expect(ruleStepReassignedAway(step, 'u-1')).toBe(false);
    expect(ruleStepReassignedAway(step, null)).toBe(false);
    // A teammate paged alongside the unchanged owner keeps their steps.
    expect(ruleStepReassignedAway({ ...step, userId: 'u-3' }, 'u-1')).toBe(false);
    // Assigned after a team page with no owner: everyone else stops.
    expect(ruleStepReassignedAway({ ...step, userId: 'u-3', assigneeAtPage: null }, 'u-1')).toBe(
      true
    );
    // Immediate pages are never affected.
    expect(ruleStepReassignedAway({ userId: 'u-1' }, 'u-2')).toBe(false);
  });
});
