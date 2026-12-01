import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const tx = {
    incident: { findUnique: vi.fn(), update: vi.fn() },
    escalationPolicy: { findUnique: vi.fn() },
    incidentAutomationDecision: { findUnique: vi.fn(), upsert: vi.fn() },
    incidentWatcher: { createMany: vi.fn() },
    incidentEvent: { create: vi.fn() },
  };
  return {
    tx,
    prismaIncident: vi.fn(),
    resolveTarget: vi.fn(),
    plan: vi.fn(),
    materialize: vi.fn(),
    deliver: vi.fn(),
    warRoom: vi.fn(),
    snapshot: vi.fn(),
    routing: vi.fn(),
    resume: vi.fn(),
    // Who can already open the incident; everyone else gets no follower/read access from a page.
    readers: new Set<string>(),
  };
});
vi.mock('@/lib/authorization-actors', () => ({
  resolveUserActor: async (id: string) => ({ id, role: 'USER', status: 'ACTIVE', teamIds: [] }),
}));
vi.mock('@/lib/access/incident-relations', () => ({
  resolveIncidentResourceForActor: async (actor: { id: string }) =>
    h.readers.has(actor.id)
      ? { type: 'incident', id: 'inc-1', assigneeId: actor.id, visibility: 'PRIVATE' }
      : null,
}));

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { incident: { findUnique: h.prismaIncident } },
}));
vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: (fn: (tx: unknown) => unknown) => fn(h.tx),
}));
vi.mock('@/lib/event-outbox', () => ({ enqueueWarRoomSideEffects: h.warRoom }));
vi.mock('@/lib/escalation/target-resolution', () => ({
  resolveEscalationTargetDetailed: h.resolveTarget,
}));
vi.mock('@/lib/escalation/notification-intents', () => ({
  planEscalationNotificationIntents: h.plan,
  materializeEscalationNotificationIntents: h.materialize,
  deliverEscalationNotificationIntents: h.deliver,
}));
vi.mock('@/lib/escalation/automation-snapshot', () => ({ captureResponderSnapshot: h.snapshot }));
vi.mock('@/lib/escalation/routing', () => ({ resolveIncidentResponderRouting: h.routing }));
vi.mock('@/lib/escalation/repository', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/escalation/repository')>()),
  resumeEscalationExecution: h.resume,
}));

import { describeManualEscalation } from '@/lib/escalation/manual-target';
import {
  pageIncidentResponders,
  resolveResponderPageTarget,
} from '@/lib/escalation/responder-page';
import { switchIncidentEscalationPolicy } from '@/lib/escalation/policy-switch';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('describeManualEscalation', () => {
  const next = { type: 'NEXT_LEVEL' } as const;
  it.each([
    [{ requested: false, reason: 'INCIDENT_NOT_FOUND' } as const, 'Incident not found.'],
    [
      {
        requested: true,
        target: next,
        execution: { outcome: 'COMPLETED', escalated: false },
      } as const,
      'No further escalation levels: the escalation policy is exhausted.',
    ],
    [
      {
        requested: true,
        target: next,
        unacknowledged: true,
        execution: {
          outcome: 'STEP_EXECUTED',
          escalated: true,
          stepIndex: 1,
          targetName: 'SRE',
          targetCount: 3,
        },
      } as const,
      'Escalated to level 2: paged “SRE” (3 people). The acknowledgement was withdrawn.',
    ],
    [
      {
        requested: true,
        target: { type: 'POLICY', policyId: 'p' },
        noop: true,
        execution: { outcome: 'STEP_SCHEDULED', escalated: false, targetName: 'Primary' },
      } as const,
      'The incident already uses the “Primary” escalation policy.',
    ],
    [
      {
        requested: true,
        target: next,
        execution: { outcome: 'RESPONDER_ROUTE_NONE', escalated: false },
      } as const,
      'This incident has no escalation policy to advance.',
    ],
  ])('%#', (result, text) => {
    expect(describeManualEscalation(result as never)).toBe(text);
  });
});

describe('resolveResponderPageTarget', () => {
  it('never pages the requester, and an empty schedule is a clear error', async () => {
    h.resolveTarget.mockResolvedValueOnce({
      outcome: 'RESOLVED',
      userIds: ['me', 'u2'],
      targetName: 'SRE',
    });
    await expect(resolveResponderPageTarget({ type: 'TEAM', teamId: 't' }, 'me')).resolves.toEqual({
      userIds: ['u2'],
      targetName: 'SRE',
    });

    h.resolveTarget.mockResolvedValueOnce({
      outcome: 'NO_ELIGIBLE_RESPONDERS',
      targetName: 'DB on call',
    });
    await expect(
      resolveResponderPageTarget({ type: 'SCHEDULE', scheduleId: 's' }, 'me')
    ).rejects.toMatchObject({ userMessage: 'Nobody is on call for DB on call right now.' });
  });

  it('rejects an inactive person or a stakeholder', async () => {
    h.resolveTarget.mockResolvedValueOnce({
      outcome: 'INVALID_TARGET',
      reason: 'Target user is a stakeholder, who is never paged',
      code: 'TARGET_INVALID',
    });
    await expect(
      resolveResponderPageTarget({ type: 'USER', userId: 'stake' }, 'me')
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('pageIncidentResponders', () => {
  const input = {
    incidentId: 'inc-1',
    actor: { userId: 'me', name: 'Dana' },
    target: { type: 'TEAM' as const, teamId: 't' },
    resolved: { userIds: ['u2', 'u3'], targetName: 'SRE' },
    eventKey: 'RESPONDER_PAGE:inc-1:k',
  };
  beforeEach(() => {
    h.readers = new Set(['u2', 'u3']);
    h.prismaIncident.mockResolvedValue({
      id: 'inc-1',
      title: 'Checkout down',
      escalationGeneration: 2,
      currentEscalationStep: 1,
      visibility: 'PUBLIC',
    });
    h.plan.mockImplementation(async (input: { recipients: string[] }) => ({
      inAppUserIds: input.recipients,
      intents: [],
    }));
    h.tx.incident.findUnique.mockResolvedValue({ status: 'ACKNOWLEDGED' });
    h.deliver.mockResolvedValue([]);
  });

  it('pages through the durable path, follows, logs the timeline, and keeps the owner', async () => {
    const result = await pageIncidentResponders(input);

    expect(h.plan).toHaveBeenCalledWith(
      expect.objectContaining({ recipients: ['u2', 'u3'], eventKey: input.eventKey })
    );
    const plan = h.materialize.mock.calls[0]?.[1] as { responderPage?: boolean };
    // Delivery survives an acknowledged incident: only resolution revokes a hand page.
    expect(plan.responderPage).toBe(true);
    expect(h.tx.incidentWatcher.createMany).toHaveBeenCalledWith({
      data: [
        { incidentId: 'inc-1', userId: 'u2', role: 'FOLLOWER' },
        { incidentId: 'inc-1', userId: 'u3', role: 'FOLLOWER' },
      ],
      skipDuplicates: true,
    });
    expect(h.tx.incidentEvent.create).toHaveBeenCalledWith({
      data: {
        incidentId: 'inc-1',
        type: 'ESCALATED',
        message: 'Paged SRE (2 people) (requested by Dana)',
      },
    });
    expect(h.tx.incident.update).not.toHaveBeenCalled();
    expect(h.deliver).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ outcome: 'STEP_EXECUTED', escalated: true, targetCount: 2 });
  });

  it('pages but does not make a follower of someone who cannot read a public incident', async () => {
    h.readers = new Set(['u2']);
    await pageIncidentResponders(input);
    expect(h.plan).toHaveBeenCalledWith(expect.objectContaining({ recipients: ['u2', 'u3'] }));
    expect(h.tx.incidentWatcher.createMany).toHaveBeenCalledWith({
      data: [{ incidentId: 'inc-1', userId: 'u2', role: 'FOLLOWER' }],
      skipDuplicates: true,
    });
    expect(h.warRoom).toHaveBeenCalledWith(h.tx, 'inc-1', [
      { effect: 'WAR_ROOM_INVITE_USER', userId: 'u2' },
    ]);
  });

  it('never pages someone who cannot read a private incident, and says so', async () => {
    h.prismaIncident.mockResolvedValue({
      id: 'inc-1',
      title: 'Checkout down',
      escalationGeneration: 2,
      currentEscalationStep: 1,
      visibility: 'PRIVATE',
    });
    h.readers = new Set(['u2']);
    await pageIncidentResponders(input);
    expect(h.plan).toHaveBeenCalledWith(expect.objectContaining({ recipients: ['u2'] }));

    h.readers = new Set();
    await expect(
      pageIncidentResponders({
        ...input,
        target: { type: 'USER', userId: 'u3' },
        resolved: { userIds: ['u3'], targetName: 'Bob' },
      })
    ).rejects.toThrow(/cannot see this private incident/);
  });

  it('pages nobody when the incident was resolved in between', async () => {
    h.tx.incident.findUnique.mockResolvedValue({ status: 'RESOLVED' });
    await expect(pageIncidentResponders(input)).rejects.toMatchObject({
      code: 'INCIDENT_INVALID_TRANSITION',
    });
    expect(h.materialize).not.toHaveBeenCalled();
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it('reports nobody reachable without writing anything', async () => {
    h.plan.mockImplementation(async () => ({ inAppUserIds: [], intents: [] }));
    await expect(pageIncidentResponders(input)).resolves.toMatchObject({
      outcome: 'NO_ELIGIBLE_RESPONDERS',
      escalated: false,
    });
    expect(h.tx.incidentEvent.create).not.toHaveBeenCalled();
  });
});

describe('switchIncidentEscalationPolicy', () => {
  const input = { incidentId: 'inc-1', policyId: 'pol-2', actor: { userId: 'me', name: 'Dana' } };
  const now = new Date('2026-11-30T10:00:00Z');
  beforeEach(() => {
    h.tx.incident.findUnique.mockResolvedValue({ status: 'OPEN', serviceId: 'svc' });
    h.tx.escalationPolicy.findUnique.mockResolvedValue({
      id: 'pol-2',
      name: 'Database',
      archivedAt: null,
    });
    h.snapshot.mockResolvedValue({
      id: 'pol-2',
      name: 'Database',
      steps: [{ id: 's1', delayMinutes: 5 }],
    });
    h.routing.mockResolvedValue({
      type: 'DEFAULT_POLICY',
      policy: { id: 'pol-1', name: 'Default' },
    });
    h.tx.incidentAutomationDecision.findUnique.mockResolvedValue(null);
  });

  it('pins the policy, restarts at level 1 under a new generation and arms its job', async () => {
    const result = await switchIncidentEscalationPolicy({ ...input, now });

    const upsert = h.tx.incidentAutomationDecision.upsert.mock.calls[0]?.[0];
    expect(upsert.create).toMatchObject({
      incidentId: 'inc-1',
      serviceId: 'svc',
      mode: 'LIVE',
      routeType: 'ESCALATION_POLICY',
      escalationPolicyId: 'pol-2',
    });
    expect(upsert.create.summary.responderPolicy.id).toBe('pol-2');
    expect(h.tx.incident.update).toHaveBeenCalledWith({
      where: { id: 'inc-1' },
      data: expect.objectContaining({
        currentEscalationStep: 0,
        escalationGeneration: { increment: 1 },
        escalationStatus: 'ESCALATING',
        nextEscalationAt: new Date('2026-11-30T10:05:00Z'),
      }),
    });
    expect(h.resume).toHaveBeenCalledTimes(1);
    expect(h.tx.incidentEvent.create.mock.calls[0]?.[0].data.message).toBe(
      'Escalation policy switched from Default to Database by Dana; escalation restarts at level 1'
    );
    expect(result).toMatchObject({ noop: false, execution: { outcome: 'STEP_SCHEDULED' } });
  });

  it('leaves an acknowledged incident paused for its next unacknowledge', async () => {
    h.tx.incident.findUnique.mockResolvedValue({ status: 'ACKNOWLEDGED', serviceId: 'svc' });
    const result = await switchIncidentEscalationPolicy({ ...input, now });
    const data = h.tx.incident.update.mock.calls[0]?.[0].data;
    expect(data).not.toHaveProperty('escalationStatus');
    expect(h.resume).not.toHaveBeenCalled();
    expect(result.execution.outcome).toBe('PAUSED');
  });

  it('refuses to switch a private incident to a policy any of whose levels cannot see it', async () => {
    h.tx.incident.findUnique.mockResolvedValue({
      status: 'OPEN',
      serviceId: 'svc',
      visibility: 'PRIVATE',
    });
    h.snapshot.mockResolvedValue({
      id: 'pol-2',
      name: 'Database',
      steps: [
        {
          id: 's1',
          delayMinutes: 5,
          targetType: 'TEAM',
          targetUserId: null,
          targetTeamId: 'team-db',
          targetScheduleId: null,
          notifyOnlyTeamLead: false,
        },
        {
          id: 's2',
          delayMinutes: 10,
          targetType: 'USER',
          targetUserId: 'u4',
          targetTeamId: null,
          targetScheduleId: null,
          notifyOnlyTeamLead: false,
        },
      ],
    });
    h.resolveTarget.mockImplementation(async ({ targetId }: { targetId: string }) =>
      targetId === 'u4'
        ? { outcome: 'RESOLVED', userIds: ['u4'], targetName: 'Dee' }
        : { outcome: 'RESOLVED', userIds: ['u2', 'u3'], targetName: 'Database' }
    );
    h.readers = new Set(['u2']);
    await expect(switchIncidentEscalationPolicy(input)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringMatching(
        /2 people paged by that policy cannot see this private incident/
      ),
    });
    expect(h.tx.incidentAutomationDecision.upsert).not.toHaveBeenCalled();

    // Level 1 can all see it, but level 2 cannot: still refused.
    h.readers = new Set(['u2', 'u3']);
    await expect(switchIncidentEscalationPolicy(input)).rejects.toMatchObject({
      message: expect.stringMatching(/One person paged by that policy/),
    });

    h.readers = new Set(['u2', 'u3', 'u4']);
    await expect(switchIncidentEscalationPolicy(input)).resolves.toMatchObject({ noop: false });
  });

  it('is a no-op for the policy already in use and refuses resolved or archived', async () => {
    h.routing.mockResolvedValueOnce({
      type: 'SELECTED_POLICY',
      policy: { id: 'pol-2', name: 'Database' },
    });
    await expect(switchIncidentEscalationPolicy(input)).resolves.toMatchObject({ noop: true });
    expect(h.tx.incidentAutomationDecision.upsert).not.toHaveBeenCalled();

    h.tx.incident.findUnique.mockResolvedValueOnce({ status: 'RESOLVED', serviceId: 'svc' });
    await expect(switchIncidentEscalationPolicy(input)).rejects.toMatchObject({
      code: 'INCIDENT_INVALID_TRANSITION',
    });

    h.tx.escalationPolicy.findUnique.mockResolvedValueOnce({
      id: 'pol-2',
      name: 'Database',
      archivedAt: new Date(),
    });
    await expect(switchIncidentEscalationPolicy(input)).rejects.toMatchObject({
      code: 'ESCALATION_POLICY_NOT_FOUND',
    });
  });
});
