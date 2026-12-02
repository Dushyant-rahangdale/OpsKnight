/**
 * When the "nobody acknowledged" alert is planned: never in the commit that pages the last level,
 * only by the terminal check after that level's acknowledgement window, and only for a run that
 * really paged someone. The fences themselves (ACK, generation, replay) are proven against
 * Postgres in tests/integration/escalation-exhausted-alert-timing.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  incidentFindUnique: vi.fn(),
  attemptFindFirst: vi.fn(),
  claim: vi.fn(),
  commit: vi.fn(),
  finalize: vi.fn(),
  planAlert: vi.fn(),
  planIntents: vi.fn(),
  deliver: vi.fn(),
  resolveTarget: vi.fn(),
  nonReaders: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    incident: { findUnique: mocks.incidentFindUnique },
    escalationStepAttempt: { findFirst: mocks.attemptFindFirst },
  },
}));
vi.mock('@/lib/escalation/routing', () => ({
  resolveIncidentResponderRouting: vi.fn(async (_id, _service, _client, policy) => ({
    type: 'DEFAULT_POLICY',
    policy,
  })),
}));
vi.mock('@/lib/escalation/repository', () => ({
  claimEscalationStep: mocks.claim,
  commitEscalationPlan: mocks.commit,
  finalizeEscalationExecution: mocks.finalize,
  releaseEscalationClaim: vi.fn(),
  scheduleDelayedEscalationStep: vi.fn(),
}));
vi.mock('@/lib/escalation/exhausted-alert', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/escalation/exhausted-alert')>()),
  planEscalationExhaustedAlert: mocks.planAlert,
}));
vi.mock('@/lib/escalation/notification-intents', () => ({
  planEscalationNotificationIntents: mocks.planIntents,
  deliverEscalationNotificationIntents: mocks.deliver,
}));
vi.mock('@/lib/escalation/responder-page', () => ({
  privateIncidentNonReaders: mocks.nonReaders,
}));
vi.mock('@/lib/escalation/target-resolution', () => ({
  EscalationInfrastructureError: class extends Error {},
  resolveEscalationTargetDetailed: mocks.resolveTarget,
}));

import { executeEscalation } from '@/lib/escalation';

const ALERT = { notifications: { eventKey: 'ESCALATION_EXHAUSTED:inc-1:4' }, timelineMessage: 'x' };

function incident(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inc-1',
    title: 'DB down',
    status: 'OPEN',
    urgency: 'HIGH',
    priority: null,
    visibility: 'PUBLIC',
    serviceId: 'svc-1',
    assigneeId: null,
    assignee: null,
    escalationGeneration: 4,
    escalationStatus: 'ESCALATING',
    currentEscalationStep: 0,
    escalationRepeat: 0,
    nextEscalationAt: null,
    createdAt: new Date(),
    service: {
      teamId: 'team-1',
      policy: {
        id: 'pol-1',
        revision: 1,
        repeatCount: 0,
        steps: [
          {
            id: 'step-1',
            delayMinutes: 0,
            targetType: 'USER',
            targetUserId: 'user-1',
            targetTeamId: null,
            targetScheduleId: null,
            notifyOnlyTeamLead: false,
            notificationChannels: [],
          },
        ],
      },
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.claim.mockResolvedValue({ claimed: true, token: new Date() });
  mocks.commit.mockResolvedValue({ committed: true, gate: 'ACTIVE', appliedStatus: 'ESCALATING' });
  mocks.finalize.mockResolvedValue(true);
  mocks.planAlert.mockResolvedValue(ALERT);
  mocks.planIntents.mockResolvedValue({ intents: [], unreachableUserIds: [] });
  mocks.deliver.mockResolvedValue([]);
  mocks.resolveTarget.mockResolvedValue({
    outcome: 'RESOLVED',
    userIds: ['user-1'],
    targetName: 'Alice',
  });
  mocks.attemptFindFirst.mockResolvedValue({ stepIndex: 0 });
  mocks.nonReaders.mockResolvedValue([]);
});

describe('the final level pages', () => {
  it('does not alert yet: it schedules the terminal check after the acknowledgement window', async () => {
    mocks.incidentFindUnique.mockResolvedValue(incident());
    const before = Date.now();

    await executeEscalation('inc-1', 0, { generation: 4 });

    expect(mocks.planAlert).not.toHaveBeenCalled();
    const commit = mocks.commit.mock.calls[0][0];
    expect(commit.exhaustedAlert).toBeUndefined();
    expect(commit.plan.nextState).toMatchObject({ status: 'ESCALATING', currentStep: 1 });
    // Zero-delay last level → the 5-minute minimum window.
    const dueAt = commit.plan.nextJob.scheduledAt.getTime();
    expect(dueAt - before).toBeGreaterThanOrEqual(5 * 60_000);
    expect(dueAt - before).toBeLessThan(5 * 60_000 + 5_000);
  });

  it("starts the window when the last level's first page is sent (a delayed personal rule)", async () => {
    mocks.incidentFindUnique.mockResolvedValue(incident());
    mocks.planIntents.mockResolvedValue({
      intents: [
        {
          userId: 'user-1',
          channel: 'EMAIL',
          scheduledAt: new Date(Date.now() + 60 * 60_000),
          ruleDelayMinutes: 60,
        },
      ],
      unreachableUserIds: [],
    });
    const before = Date.now();

    await executeEscalation('inc-1', 0, { generation: 4 });

    const dueAt = mocks.commit.mock.calls[0][0].plan.nextJob.scheduledAt.getTime();
    // 60 minutes until the email goes out, then the 5-minute window.
    expect(dueAt - before).toBeGreaterThanOrEqual(65 * 60_000);
    expect(dueAt - before).toBeLessThan(65 * 60_000 + 5_000);
  });

  it('records a private-incident step whose people cannot read it as not reached', async () => {
    mocks.incidentFindUnique.mockResolvedValue(incident({ visibility: 'PRIVATE' }));
    mocks.nonReaders.mockResolvedValue(['user-1']);

    await executeEscalation('inc-1', 0, { generation: 4 });

    const commit = mocks.commit.mock.calls[0][0];
    expect(commit.notifications).toBeUndefined();
    expect(commit.attempt).toMatchObject({ outcome: 'FAILED', skipReason: 'NO_CONTACT_METHOD' });
  });

  it('does not repeat a high-urgency pass that reached nobody: it waits for the alert window', async () => {
    const repeating = incident();
    repeating.service.policy.repeatCount = 3;
    mocks.incidentFindUnique.mockResolvedValue(repeating);
    mocks.planIntents.mockResolvedValue({ intents: [], unreachableUserIds: ['user-1'] });
    mocks.attemptFindFirst.mockResolvedValue(null);

    await executeEscalation('inc-1', 0, { generation: 4 });

    const plan = mocks.commit.mock.calls[0][0].plan;
    expect(plan.nextState).toMatchObject({ status: 'ESCALATING', currentStep: 1 });
    expect(plan.nextState.repeat).toBeUndefined();
  });

  it('still repeats a pass that reached someone, and a held-back low-urgency pass', async () => {
    const repeating = incident();
    repeating.service.policy.repeatCount = 3;
    mocks.incidentFindUnique.mockResolvedValue(repeating);
    await executeEscalation('inc-1', 0, { generation: 4 });
    expect(mocks.commit.mock.calls[0][0].plan.nextState).toMatchObject({
      currentStep: 0,
      repeat: true,
    });

    const low = incident({ urgency: 'LOW' });
    low.service.policy.repeatCount = 3;
    mocks.incidentFindUnique.mockResolvedValue(low);
    mocks.planIntents.mockResolvedValue({ intents: [], unreachableUserIds: ['user-1'] });
    mocks.attemptFindFirst.mockResolvedValue(null);
    await executeEscalation('inc-1', 0, { generation: 4 });
    expect(mocks.commit.mock.calls[1][0].plan.nextState).toMatchObject({
      currentStep: 0,
      repeat: true,
    });
  });

  it('alerts at once when the run could reach nobody at all (FAILED)', async () => {
    mocks.incidentFindUnique.mockResolvedValue(incident());
    mocks.resolveTarget.mockResolvedValue({
      outcome: 'NO_ELIGIBLE_RESPONDERS',
      targetName: 'Alice',
    });

    await executeEscalation('inc-1', 0, { generation: 4 });

    expect(mocks.planAlert).toHaveBeenCalledWith(expect.objectContaining({ status: 'FAILED' }));
    expect(mocks.commit.mock.calls[0][0].exhaustedAlert).toBe(ALERT);
  });

  it('does not alert for a low-urgency run its conditions skipped (left for triage)', async () => {
    const lowUrgency = incident({ urgency: 'LOW' });
    mocks.incidentFindUnique.mockResolvedValue(lowUrgency);
    const prisma = (await import('@/lib/prisma')).default as unknown as Record<string, unknown>;
    prisma.escalationRuleCondition = {
      findMany: vi.fn().mockResolvedValue([{ field: 'URGENCY', operator: 'IN', values: ['HIGH'] }]),
    };
    // No attempt of this run did anything but skip on its conditions.
    mocks.attemptFindFirst.mockResolvedValue(null);
    try {
      await executeEscalation('inc-1', 0, { generation: 4 });
    } finally {
      delete prisma.escalationRuleCondition;
    }

    const commit = mocks.commit.mock.calls[0][0];
    expect(commit.plan.nextState.status).toBe('FAILED');
    expect(mocks.planAlert).not.toHaveBeenCalled();
    expect(commit.exhaustedAlert).toBeUndefined();
  });
});

describe('the terminal check after the window', () => {
  const parked = (overrides: Record<string, unknown> = {}) =>
    incident({
      currentEscalationStep: 1,
      nextEscalationAt: new Date(Date.now() - 1000),
      ...overrides,
    });

  it('alerts once when the incident is still OPEN and a page went out', async () => {
    mocks.incidentFindUnique.mockResolvedValue(parked());

    const result = await executeEscalation('inc-1', 1, { generation: 4 });

    expect(result.outcome).toBe('COMPLETED');
    expect(mocks.planAlert).toHaveBeenCalledWith(
      expect.objectContaining({ generation: 4, status: 'COMPLETED' })
    );
    expect(mocks.finalize).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedGeneration: 4,
        expectedStep: 1,
        status: 'COMPLETED',
        timelineMessage: 'x',
        alert: ALERT.notifications,
      })
    );
    expect(mocks.deliver).toHaveBeenCalledTimes(1);
  });

  it('waits while the window is still open', async () => {
    mocks.incidentFindUnique.mockResolvedValue(
      parked({ nextEscalationAt: new Date(Date.now() + 60_000) })
    );

    const result = await executeEscalation('inc-1', 1, { generation: 4 });

    expect(result.outcome).toBe('STEP_SCHEDULED');
    expect(mocks.planAlert).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it('sends nothing for an acknowledged or resolved incident', async () => {
    for (const status of ['ACKNOWLEDGED', 'RESOLVED']) {
      mocks.incidentFindUnique.mockResolvedValue(parked({ status, escalationStatus: 'COMPLETED' }));
      await executeEscalation('inc-1', 1, { generation: 4 });
    }
    expect(mocks.planAlert).not.toHaveBeenCalled();
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it('sends nothing for a snoozed incident (the fenced finalize loses)', async () => {
    mocks.incidentFindUnique.mockResolvedValue(
      parked({ status: 'SNOOZED', escalationStatus: 'PAUSED' })
    );
    mocks.finalize.mockResolvedValue(false);

    const result = await executeEscalation('inc-1', 1, { generation: 4 });

    expect(result.outcome).toBe('SUPERSEDED');
    expect(mocks.planAlert).not.toHaveBeenCalled();
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it('sends nothing when the generation moved on (reopen, unacknowledge)', async () => {
    mocks.incidentFindUnique.mockResolvedValue(parked({ escalationGeneration: 5 }));

    const result = await executeEscalation('inc-1', 1, { generation: 4 });

    expect(result.outcome).toBe('SUPERSEDED');
    expect(mocks.planAlert).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it('a replay that loses the fence delivers nothing', async () => {
    mocks.incidentFindUnique.mockResolvedValue(parked());
    mocks.finalize.mockResolvedValue(false);

    const result = await executeEscalation('inc-1', 1, { generation: 4 });

    expect(result.outcome).toBe('SUPERSEDED');
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it('ends quietly when no page of this run reached anyone (low-urgency pages held back)', async () => {
    mocks.incidentFindUnique.mockResolvedValue(parked({ urgency: 'LOW' }));
    mocks.attemptFindFirst.mockResolvedValue(null);

    await executeEscalation('inc-1', 1, { generation: 4 });

    expect(mocks.planAlert).not.toHaveBeenCalled();
    expect(mocks.finalize).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'COMPLETED',
        alert: undefined,
        timelineMessage: expect.stringMatching(/^Escalation policy exhausted: all 1 step/),
      })
    );
    expect(mocks.deliver).not.toHaveBeenCalled();
  });
});
