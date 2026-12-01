import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUserNotificationChannels: vi.fn(),
  createInAppNotifications: vi.fn(),
  createCentralNotificationIntent: vi.fn(),
  deliverCentralNotification: vi.fn(),
  pinNotificationProviderKeys: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ default: { user: { findUnique: vi.fn() } } }));
vi.mock('@/lib/user-notifications', () => ({
  getUserNotificationChannels: mocks.getUserNotificationChannels,
}));
vi.mock('@/lib/in-app-notifications', () => ({
  createInAppNotifications: mocks.createInAppNotifications,
}));
vi.mock('@/lib/notification-control-plane', () => ({
  createCentralNotificationIntent: mocks.createCentralNotificationIntent,
  deliverCentralNotification: mocks.deliverCentralNotification,
  pinNotificationProviderKeys: mocks.pinNotificationProviderKeys,
}));

import prisma from '@/lib/prisma';
import {
  deliverEscalationNotificationIntents,
  materializeEscalationNotificationIntents,
  planEscalationNotificationIntents,
} from '@/lib/escalation/notification-intents';

const input = {
  incident: {
    id: 'inc-1',
    title: 'Checkout latency',
    status: 'OPEN',
    urgency: 'HIGH' as const,
    createdAt: new Date('2026-04-01T09:00:00.000Z'),
    serviceId: 'svc-1',
  },
  recipients: ['user-1'],
  stepChannels: ['SMS' as const],
  eventKey: 'ESCALATION:inc-1:policy-1:0:0',
  displayMessage: 'Checkout latency',
  generation: 0,
  stepIndex: 0,
};

describe('central escalation notification intents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      status: 'ACTIVE',
      email: 'responder@example.com',
      phoneNumber: '+15550100',
      timeZone: 'UTC',
      quietHoursEnabled: false,
      quietHoursStartMinutes: 0,
      quietHoursEndMinutes: 0,
      quietHoursWeekendAllDay: false,
    } as never);
    mocks.getUserNotificationChannels.mockResolvedValue(['SMS']);
    mocks.pinNotificationProviderKeys.mockResolvedValue(new Map([['SMS', 'twilio']]));
    mocks.createCentralNotificationIntent.mockResolvedValue({
      id: 'notification-central',
      created: true,
    });
    mocks.deliverCentralNotification.mockResolvedValue({ success: true, claimed: true });
  });

  it('pages on the recipient own channel when the step channels do not overlap theirs', async () => {
    mocks.getUserNotificationChannels.mockResolvedValue(['EMAIL']);
    const plan = await planEscalationNotificationIntents({ ...input, stepChannels: ['VOICE'] });
    expect(plan.intents.map(intent => intent.channel)).toEqual(['EMAIL']);
    expect(plan.inAppUserIds).toEqual(['user-1']);
    expect(plan.unreachableUserIds).toEqual([]);
  });

  it('keeps only the overlapping channels when the step and recipient share some', async () => {
    mocks.getUserNotificationChannels.mockResolvedValue(['EMAIL', 'SMS']);
    const plan = await planEscalationNotificationIntents({
      ...input,
      stepChannels: ['SMS', 'VOICE'],
    });
    expect(plan.intents.map(intent => intent.channel)).toEqual(['SMS']);
  });

  it('records an unreachable responder only when they have no external channel at all', async () => {
    mocks.getUserNotificationChannels.mockResolvedValue([]);
    const plan = await planEscalationNotificationIntents({ ...input, stepChannels: ['VOICE'] });
    expect(plan.intents).toEqual([]);
    expect(plan.unreachableUserIds).toEqual(['user-1']);
    expect(plan.inAppUserIds).toEqual(['user-1']);
  });

  it('materializes every responder page in the central control plane', async () => {
    const plan = await planEscalationNotificationIntents(input);
    const result = await materializeEscalationNotificationIntents({} as never, plan);
    expect(plan.controlPlane).toBe(true);
    expect(result).toEqual({ created: 1 });
    expect(plan.intents[0].storedId).toBe('notification-central');
    expect(mocks.createCentralNotificationIntent).toHaveBeenCalledWith(
      expect.objectContaining({ trafficClass: 'CRITICAL', channel: 'SMS' }),
      expect.anything()
    );
  });

  describe('quiet hours', () => {
    const lowIncident = { ...input.incident, urgency: 'LOW' as const };
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-04-01T12:00:00.000Z'));
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        status: 'ACTIVE',
        email: 'responder@example.com',
        phoneNumber: '+15550100',
        timeZone: 'UTC',
        quietHoursEnabled: true,
        quietHoursStartMinutes: 0,
        quietHoursEndMinutes: 1_439,
        quietHoursWeekendAllDay: false,
      } as never);
    });
    afterEach(() => vi.useRealTimers());

    it('leaves a SKIPPED record, with a reason, for a channel held back by quiet hours', async () => {
      mocks.getUserNotificationChannels.mockResolvedValue(['SMS', 'EMAIL']);
      const plan = await planEscalationNotificationIntents({
        ...input,
        incident: lowIncident,
        stepChannels: undefined,
      });
      expect(
        plan.intents.map(intent => [intent.channel, Boolean(intent.suppressedReason)])
      ).toEqual([
        ['SMS', true],
        ['EMAIL', false],
      ]);
      expect(plan.unreachableUserIds).toEqual([]);

      mocks.createCentralNotificationIntent.mockImplementation(async intent => ({
        id: `stored-${intent.channel}`,
        created: true,
        ...(intent.suppressedReason ? { skipped: true } : {}),
      }));
      await materializeEscalationNotificationIntents({} as never, plan);
      expect(mocks.createCentralNotificationIntent).toHaveBeenCalledWith(
        expect.objectContaining({
          channel: 'SMS',
          eventKey: `${input.eventKey}:suppressed`,
          suppressedReason: expect.stringContaining('quiet hours'),
        }),
        expect.anything()
      );
      expect(mocks.createCentralNotificationIntent).toHaveBeenCalledWith(
        expect.objectContaining({ channel: 'EMAIL', eventKey: input.eventKey }),
        expect.anything()
      );
      await expect(deliverEscalationNotificationIntents(plan)).resolves.toEqual([
        { userId: 'user-1', channel: 'SMS', outcome: 'SKIPPED' },
        { userId: 'user-1', channel: 'EMAIL', outcome: 'DELIVERED' },
      ]);
    });

    it('still reports the responder unreachable when quiet hours hold back every channel', async () => {
      const plan = await planEscalationNotificationIntents({ ...input, incident: lowIncident });
      expect(plan.intents).toHaveLength(1);
      expect(plan.intents[0].suppressedReason).toBeTruthy();
      expect(plan.unreachableUserIds).toEqual(['user-1']);
    });

    it('records nothing for a higher-urgency incident', async () => {
      const plan = await planEscalationNotificationIntents(input);
      expect(plan.intents.some(intent => intent.suppressedReason)).toBe(false);
    });
  });

  it('delivers by the central row id and leaves failures queued', async () => {
    const plan = await planEscalationNotificationIntents(input);
    await materializeEscalationNotificationIntents({} as never, plan);
    mocks.deliverCentralNotification.mockResolvedValue({ success: false, claimed: true });
    await expect(deliverEscalationNotificationIntents(plan)).resolves.toEqual([
      { userId: 'user-1', channel: 'SMS', outcome: 'QUEUED' },
    ]);
    expect(mocks.deliverCentralNotification).toHaveBeenCalledWith('notification-central');
  });

  it('reports a newly unavailable endpoint as skipped without dispatching a phantom intent', async () => {
    const plan = await planEscalationNotificationIntents(input);
    mocks.createCentralNotificationIntent.mockResolvedValue({
      id: 'notification-skipped',
      created: true,
      skipped: true,
    });

    await materializeEscalationNotificationIntents({} as never, plan);

    await expect(deliverEscalationNotificationIntents(plan)).resolves.toEqual([
      { userId: 'user-1', channel: 'SMS', outcome: 'SKIPPED' },
    ]);
    expect(mocks.deliverCentralNotification).not.toHaveBeenCalled();
  });

  it('records the step on every page and keeps a page critical unless the recipient opted in to bundling', async () => {
    const plan = await planEscalationNotificationIntents({ ...input, stepIndex: 2 });
    await materializeEscalationNotificationIntents({} as never, plan);
    expect(mocks.createCentralNotificationIntent.mock.calls[0][0]).toMatchObject({
      escalationStepIndex: 2,
      priority: 0,
      trafficClass: 'CRITICAL',
      bundle: undefined,
    });
  });

  it('asks for bundling only for a low-urgency incident and an opted-in recipient', async () => {
    const optedIn = {
      status: 'ACTIVE',
      email: 'responder@example.com',
      phoneNumber: '+15550100',
      timeZone: 'UTC',
      quietHoursEnabled: false,
      quietHoursStartMinutes: 0,
      quietHoursEndMinutes: 0,
      quietHoursWeekendAllDay: false,
      bundleLowUrgencyPages: true,
    };
    vi.mocked(prisma.user.findUnique).mockResolvedValue(optedIn as never);
    const low = { ...input.incident, urgency: 'LOW' as const };

    for (const incident of [input.incident, { ...low, priority: 'P1' }]) {
      const plan = await planEscalationNotificationIntents({ ...input, incident });
      expect(plan.intents[0].bundle).toBeUndefined();
    }

    const plan = await planEscalationNotificationIntents({ ...input, incident: low });
    expect(plan.intents[0].bundle).toBe(true);
    await materializeEscalationNotificationIntents({} as never, plan);
    expect(mocks.createCentralNotificationIntent.mock.calls[0][0]).toMatchObject({
      bundle: true,
      priority: 1,
      trafficClass: 'CRITICAL',
    });

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      ...optedIn,
      bundleLowUrgencyPages: false,
    } as never);
    const notOptedIn = await planEscalationNotificationIntents({ ...input, incident: low });
    expect(notOptedIn.intents[0].bundle).toBeUndefined();
  });
});

describe('personal notification rules on a page', () => {
  const rules = vi.fn();
  const NOW = new Date('2026-04-01T09:05:00.000Z');
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    (prisma as unknown as Record<string, unknown>).userNotificationRule = { findMany: rules };
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      status: 'ACTIVE',
      email: 'responder@example.com',
      phoneNumber: '+15550100',
      timeZone: 'UTC',
      quietHoursEnabled: false,
      quietHoursStartMinutes: 0,
      quietHoursEndMinutes: 0,
      quietHoursWeekendAllDay: false,
    } as never);
    mocks.getUserNotificationChannels.mockResolvedValue(['PUSH', 'SMS', 'VOICE', 'EMAIL']);
    mocks.pinNotificationProviderKeys.mockResolvedValue(new Map());
    mocks.createCentralNotificationIntent.mockImplementation(async (row: { eventKey: string }) => ({
      id: `stored:${row.eventKey}`,
      created: true,
    }));
    mocks.deliverCentralNotification.mockResolvedValue({ success: true, claimed: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (prisma as unknown as Record<string, unknown>).userNotificationRule;
  });

  const rows = (...steps: Array<[string, number]>) =>
    steps.map(([channel, delayMinutes]) => ({ userId: 'user-1', channel, delayMinutes }));

  it('sends delay-0 steps now and queues later steps with their own keys and send times', async () => {
    rules.mockResolvedValue(rows(['PUSH', 0], ['SMS', 2], ['VOICE', 5]));
    const plan = await planEscalationNotificationIntents({
      ...input,
      stepChannels: undefined,
      assigneeAtPage: 'user-1',
    });
    expect(rules).toHaveBeenCalledTimes(1);
    expect(rules.mock.calls[0][0].where).toEqual({ userId: { in: ['user-1'] }, urgency: 'HIGH' });
    expect(
      plan.intents.map(intent => [
        intent.channel,
        intent.eventKey,
        intent.scheduledAt?.toISOString(),
      ])
    ).toEqual([
      ['PUSH', input.eventKey, undefined],
      ['SMS', `${input.eventKey}:rule:SMS:2`, '2026-04-01T09:07:00.000Z'],
      ['VOICE', `${input.eventKey}:rule:VOICE:5`, '2026-04-01T09:10:00.000Z'],
    ]);
    // Distinct legacy ids, so a replay of the step dedupes per rule instead of collapsing them.
    expect(new Set(plan.intents.map(intent => intent.notificationId)).size).toBe(3);

    await materializeEscalationNotificationIntents({} as never, plan);
    const stored = mocks.createCentralNotificationIntent.mock.calls.map(call => call[0]);
    expect(stored[0]).toMatchObject({ eventKey: input.eventKey, scheduledAt: undefined });
    expect(stored[0].payload.ruleDelayMinutes).toBeUndefined();
    expect(stored[2]).toMatchObject({
      eventKey: `${input.eventKey}:rule:VOICE:5`,
      scheduledAt: new Date('2026-04-01T09:10:00.000Z'),
      payload: { ruleDelayMinutes: 5, assigneeAtPage: 'user-1', escalationGeneration: 0 },
    });

    const outcomes = await deliverEscalationNotificationIntents(plan);
    // Only the due step is dispatched inline; the queue owns the rest.
    expect(mocks.deliverCentralNotification).toHaveBeenCalledTimes(1);
    expect(mocks.deliverCentralNotification).toHaveBeenCalledWith(`stored:${input.eventKey}`);
    expect(outcomes.map(outcome => outcome.outcome)).toEqual(['DELIVERED', 'QUEUED', 'QUEUED']);
  });

  it('uses the HIGH list for MEDIUM incidents and the LOW list for LOW ones', async () => {
    rules.mockResolvedValue([]);
    await planEscalationNotificationIntents({
      ...input,
      incident: { ...input.incident, urgency: 'MEDIUM' },
    });
    await planEscalationNotificationIntents({
      ...input,
      incident: { ...input.incident, urgency: 'LOW' },
    });
    expect(rules.mock.calls.map(call => call[0].where.urgency)).toEqual(['HIGH', 'LOW']);
  });

  it('keeps the legacy fan-out for a recipient without rules', async () => {
    rules.mockResolvedValue([]);
    const plan = await planEscalationNotificationIntents({ ...input, stepChannels: undefined });
    expect(plan.intents.map(intent => intent.channel)).toEqual(['PUSH', 'SMS', 'VOICE', 'EMAIL']);
    expect(plan.intents.every(intent => !intent.scheduledAt && !intent.eventKey)).toBe(true);
  });

  it('skips unreachable rule channels and falls back to legacy when none are reachable', async () => {
    mocks.getUserNotificationChannels.mockResolvedValue(['EMAIL', 'SMS']);
    rules.mockResolvedValue(rows(['VOICE', 0], ['SMS', 3]));
    const partial = await planEscalationNotificationIntents({ ...input, stepChannels: undefined });
    expect(partial.intents.map(intent => [intent.channel, intent.ruleDelayMinutes])).toEqual([
      ['SMS', 3],
    ]);

    rules.mockResolvedValue(rows(['VOICE', 0]));
    const fallback = await planEscalationNotificationIntents({ ...input, stepChannels: undefined });
    expect(fallback.intents.map(intent => intent.channel)).toEqual(['EMAIL', 'SMS']);
  });

  it('narrows rules to a restricted step, using the restricted legacy fan-out when none match', async () => {
    rules.mockResolvedValue(rows(['PUSH', 0], ['SMS', 2]));
    const restricted = await planEscalationNotificationIntents({ ...input, stepChannels: ['SMS'] });
    expect(restricted.intents.map(intent => intent.channel)).toEqual(['SMS']);
    // An email-only step (the exhausted alert) never rings a person's phone rules.
    rules.mockResolvedValue(rows(['PUSH', 0], ['VOICE', 2]));
    const emailOnly = await planEscalationNotificationIntents({
      ...input,
      stepChannels: ['EMAIL'],
    });
    expect(emailOnly.intents.map(intent => intent.channel)).toEqual(['EMAIL']);
    // No overlap with anything reachable: the legacy fan-out pages the enabled channels.
    const unmatched = await planEscalationNotificationIntents({
      ...input,
      stepChannels: ['WHATSAPP'],
    });
    expect(unmatched.intents.map(intent => intent.channel)).toEqual([
      'PUSH',
      'SMS',
      'VOICE',
      'EMAIL',
    ]);
  });

  it('holds LOW-urgency steps that would ring inside quiet hours, judged at their send time', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      status: 'ACTIVE',
      email: 'responder@example.com',
      phoneNumber: '+15550100',
      timeZone: 'UTC',
      quietHoursEnabled: true,
      // 09:06-12:00 UTC: the push at 09:05 is outside, the SMS at 09:15 inside.
      quietHoursStartMinutes: 9 * 60 + 6,
      quietHoursEndMinutes: 12 * 60,
      quietHoursWeekendAllDay: false,
    } as never);
    rules.mockResolvedValue(rows(['PUSH', 0], ['SMS', 10]));
    const low = await planEscalationNotificationIntents({
      ...input,
      stepChannels: undefined,
      incident: { ...input.incident, urgency: 'LOW' },
    });
    expect(low.intents.map(intent => [intent.channel, intent.suppressedReason ?? null])).toEqual([
      ['PUSH', null],
      ['SMS', expect.any(String)],
    ]);
    expect(low.intents[1].scheduledAt).toBeUndefined();

    const high = await planEscalationNotificationIntents({ ...input, stepChannels: undefined });
    expect(high.intents.every(intent => !intent.suppressedReason)).toBe(true);
  });
});
