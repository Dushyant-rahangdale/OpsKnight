import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  incident: vi.fn(),
  users: vi.fn(),
  policy: vi.fn(),
  authorize: vi.fn(),
  routing: vi.fn(),
  resolveTarget: vi.fn(),
  plan: vi.fn(),
  actor: vi.fn(),
  teamMembers: vi.fn(),
  nonReaders: vi.fn(),
}));
vi.mock('@/lib/authorization-actors', () => ({ resolveUserActor: h.actor }));

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    incident: { findUnique: h.incident },
    user: { findMany: h.users },
    escalationPolicy: { findUnique: h.policy },
    teamMember: { findMany: h.teamMembers },
  },
}));
vi.mock('@/lib/escalation/authorization', () => ({ authorizeEscalationTarget: h.authorize }));
vi.mock('@/lib/escalation/routing', () => ({ resolveIncidentResponderRouting: h.routing }));
vi.mock('@/lib/escalation/target-resolution', () => ({
  resolveEscalationTargetDetailed: h.resolveTarget,
}));
vi.mock('@/lib/escalation/notification-intents', () => ({
  planEscalationNotificationIntents: h.plan,
}));

vi.mock('@/lib/escalation/responder-page', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/escalation/responder-page')>()),
  privateIncidentNonReaders: h.nonReaders,
}));

import { previewIncidentEscalation } from '@/lib/escalation/preview';

const step = (targetUserId: string) => ({
  targetType: 'USER',
  targetUserId,
  targetTeamId: null,
  targetScheduleId: null,
  notifyOnlyTeamLead: false,
  notificationChannels: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  h.nonReaders.mockResolvedValue([]);
  // A responder can read every user, so contact detail shows by default.
  h.actor.mockResolvedValue({ id: 'me', role: 'RESPONDER', status: 'ACTIVE', teamIds: [] });
  h.teamMembers.mockResolvedValue([]);
  h.incident.mockResolvedValue({
    id: 'inc-1',
    status: 'ACKNOWLEDGED',
    serviceId: 'svc',
    currentEscalationStep: 1,
    escalationStatus: 'COMPLETED',
    escalationGeneration: 2,
  });
  h.routing.mockResolvedValue({
    type: 'SELECTED_POLICY',
    policy: { name: 'Payments', steps: [step('u1'), step('u2')] },
  });
  h.resolveTarget.mockResolvedValue({ outcome: 'RESOLVED', userIds: ['u2'], targetName: 'Bo' });
  h.plan.mockResolvedValue({
    inAppUserIds: ['u2'],
    unreachableUserIds: ['u9'],
    intents: [
      { userId: 'u2', channel: 'SMS' },
      { userId: 'u2', channel: 'VOICE', suppressedReason: 'quiet hours' },
    ],
  });
  h.users.mockResolvedValue([
    { id: 'u2', name: 'Bo', email: 'bo@x' },
    { id: 'u9', name: null, email: 'nine@x' },
  ]);
});

describe('previewIncidentEscalation', () => {
  it('shows the pending level of an acknowledged incident and who it reaches, without writing', async () => {
    const preview = await previewIncidentEscalation({ incidentId: 'inc-1', actorId: 'me' });
    expect(h.authorize).toHaveBeenCalledWith({
      actorId: 'me',
      incidentId: 'inc-1',
      target: { type: 'NEXT_LEVEL' },
    });
    expect(preview).toMatchObject({
      eligible: true,
      willUnacknowledge: true,
      stepLabel: 'Level 2 of 2 (Payments)',
      recipients: [{ userId: 'u2', name: 'Bo', channels: ['SMS'], deferredChannels: ['VOICE'] }],
      unreachable: [{ userId: 'u9', name: 'nine@x', reason: 'Not an active user' }],
    });
  });

  it('lists only people no page reaches, always with a reason', async () => {
    h.resolveTarget.mockResolvedValueOnce({
      outcome: 'RESOLVED',
      userIds: ['u2', 'u3', 'u4'],
      targetName: 'Payments',
    });
    h.users.mockResolvedValueOnce([
      { id: 'u2', name: 'Bo', email: 'bo@x' },
      { id: 'u3', name: 'Cy', email: 'cy@x' },
      { id: 'u4', name: 'Di', email: 'di@x' },
    ]);
    // u2 is paged by SMS; u3's only channel is held by quiet hours; u4 has no channel at all.
    h.plan.mockResolvedValueOnce({
      inAppUserIds: ['u2', 'u3', 'u4'],
      unreachableUserIds: ['u3', 'u4'],
      intents: [
        { userId: 'u2', channel: 'SMS' },
        { userId: 'u3', channel: 'SMS', suppressedReason: 'quiet hours' },
      ],
    });
    const preview = await previewIncidentEscalation({ incidentId: 'inc-1', actorId: 'me' });
    expect(preview.unreachable).toEqual([
      { userId: 'u4', name: 'Di', reason: 'No notification channel enabled; in-app only' },
    ]);
    expect(preview.unreachable.map(person => person.userId)).not.toContain('u2');
  });

  it("hides channels and quiet hours of people outside the actor's teams", async () => {
    h.actor.mockResolvedValue({ id: 'me', role: 'USER', status: 'ACTIVE', teamIds: ['t1'] });
    const preview = await previewIncidentEscalation({ incidentId: 'inc-1', actorId: 'me' });
    expect(preview.recipients).toEqual([
      { userId: 'u2', name: 'Bo', channels: [], deferredChannels: [], detailHidden: true },
    ]);
    // A teammate's detail stays visible.
    h.teamMembers.mockResolvedValue([{ userId: 'u2' }]);
    const again = await previewIncidentEscalation({ incidentId: 'inc-1', actorId: 'me' });
    expect(again.recipients[0]).toMatchObject({ channels: ['SMS'], deferredChannels: ['VOICE'] });
    expect(again.recipients[0]).not.toHaveProperty('detailHidden');
  });

  it('explains an exhausted policy and a resolved incident', async () => {
    h.incident.mockResolvedValueOnce({
      id: 'inc-1',
      status: 'OPEN',
      serviceId: 'svc',
      currentEscalationStep: 2,
      escalationStatus: 'COMPLETED',
    });
    await expect(
      previewIncidentEscalation({ incidentId: 'inc-1', actorId: 'me' })
    ).resolves.toMatchObject({
      eligible: false,
      reason: 'No further escalation levels: the policy is exhausted.',
    });

    h.incident.mockResolvedValueOnce({ id: 'inc-1', status: 'RESOLVED', serviceId: 'svc' });
    await expect(
      previewIncidentEscalation({
        incidentId: 'inc-1',
        actorId: 'me',
        target: { type: 'USER', userId: 'u2' },
      })
    ).resolves.toMatchObject({ eligible: false });
    expect(h.plan).not.toHaveBeenCalled();
  });

  it('reports a schedule gap as the reason instead of throwing', async () => {
    h.resolveTarget.mockResolvedValueOnce({
      outcome: 'NO_ELIGIBLE_RESPONDERS',
      targetName: 'DB on call',
    });
    await expect(
      previewIncidentEscalation({
        incidentId: 'inc-1',
        actorId: 'me',
        target: { type: 'SCHEDULE', scheduleId: 's' },
      })
    ).resolves.toMatchObject({
      eligible: false,
      reason: 'Nobody is on call for DB on call right now.',
    });
  });

  it('shows people a page skips on a private incident as unreachable, with the reason', async () => {
    h.incident.mockResolvedValueOnce({
      id: 'inc-1',
      status: 'OPEN',
      serviceId: 'svc',
      visibility: 'PRIVATE',
      escalationGeneration: 2,
    });
    h.resolveTarget.mockResolvedValueOnce({
      outcome: 'RESOLVED',
      userIds: ['u2', 'u3'],
      targetName: 'DB',
    });
    h.nonReaders.mockResolvedValueOnce(['u3']);
    h.users.mockResolvedValueOnce([
      { id: 'u2', name: 'Bo', email: 'bo@x' },
      { id: 'u3', name: 'Cy', email: 'cy@x' },
    ]);
    h.plan.mockResolvedValueOnce({ inAppUserIds: ['u2'], unreachableUserIds: [], intents: [] });

    const preview = await previewIncidentEscalation({
      incidentId: 'inc-1',
      actorId: 'me',
      target: { type: 'TEAM', teamId: 't-db' },
    });

    expect(h.nonReaders).toHaveBeenCalledWith('inc-1', 'PRIVATE', ['u2', 'u3']);
    expect(h.plan).toHaveBeenCalledWith(expect.objectContaining({ recipients: ['u2'] }));
    expect(preview.unreachable).toEqual([
      { userId: 'u3', name: 'Cy', reason: 'Cannot see this private incident' },
    ]);
  });

  it('never lists a non-reader as paged by the next level of a private incident', async () => {
    h.incident.mockResolvedValueOnce({
      id: 'inc-1',
      status: 'ACKNOWLEDGED',
      serviceId: 'svc',
      visibility: 'PRIVATE',
      currentEscalationStep: 1,
      escalationStatus: 'COMPLETED',
      escalationGeneration: 2,
    });
    h.nonReaders.mockResolvedValueOnce(['u2']);
    h.plan.mockResolvedValueOnce({ inAppUserIds: [], unreachableUserIds: [], intents: [] });

    const preview = await previewIncidentEscalation({ incidentId: 'inc-1', actorId: 'me' });

    expect(h.plan).toHaveBeenCalledWith(expect.objectContaining({ recipients: [] }));
    expect(preview).toMatchObject({
      eligible: false,
      recipients: [],
      unreachable: [{ userId: 'u2', reason: 'Cannot see this private incident' }],
    });
  });

  it('refuses to preview a policy switch whose level 1 cannot see the private incident', async () => {
    h.incident.mockResolvedValueOnce({
      id: 'inc-1',
      status: 'OPEN',
      serviceId: 'svc',
      visibility: 'PRIVATE',
      escalationGeneration: 2,
    });
    h.policy.mockResolvedValue({
      name: 'Database',
      archivedAt: null,
      repeatCount: 0,
      steps: [{ ...step('u2'), delayMinutes: 0 }],
      _count: { steps: 1 },
    });
    h.nonReaders.mockResolvedValueOnce(['u2']);
    await expect(
      previewIncidentEscalation({
        incidentId: 'inc-1',
        actorId: 'me',
        target: { type: 'POLICY', policyId: 'pol-2' },
      })
    ).resolves.toMatchObject({
      eligible: false,
      reason: expect.stringMatching(/cannot see this private incident/),
    });
    expect(h.plan).not.toHaveBeenCalled();
  });

  it('previews level 1 of a policy to switch to', async () => {
    h.policy.mockResolvedValue({
      name: 'Database',
      archivedAt: null,
      steps: [{ ...step('u2'), delayMinutes: 10 }],
      _count: { steps: 3 },
    });
    await expect(
      previewIncidentEscalation({
        incidentId: 'inc-1',
        actorId: 'me',
        target: { type: 'POLICY', policyId: 'pol-2' },
      })
    ).resolves.toMatchObject({
      eligible: true,
      willUnacknowledge: false,
      targetName: 'Database',
      stepLabel: 'Level 1 of 3 (Bo)',
      delayMinutes: 10,
    });
  });

  it('shows the repeats a policy still has left', async () => {
    h.incident.mockResolvedValueOnce({
      id: 'inc-1',
      status: 'OPEN',
      serviceId: 'svc',
      currentEscalationStep: 1,
      escalationStatus: 'ESCALATING',
      escalationGeneration: 2,
      escalationRepeat: 1,
    });
    h.routing.mockResolvedValueOnce({
      type: 'SELECTED_POLICY',
      policy: { name: 'Payments', repeatCount: 3, steps: [step('u1'), step('u2')] },
    });

    const preview = await previewIncidentEscalation({ incidentId: 'inc-1', actorId: 'me' });
    expect(preview).toMatchObject({
      stepLabel: 'Level 2 of 2 (Payments), 2 repeats left',
      repeatsRemaining: 2,
    });
  });

  it('shows no repeats for a policy without them, and the full count for a switch', async () => {
    const next = await previewIncidentEscalation({ incidentId: 'inc-1', actorId: 'me' });
    expect(next.repeatsRemaining).toBe(0);

    h.policy.mockResolvedValueOnce({
      name: 'Database',
      archivedAt: null,
      repeatCount: 1,
      steps: [{ ...step('u2'), delayMinutes: 0 }],
      _count: { steps: 1 },
    });
    const switched = await previewIncidentEscalation({
      incidentId: 'inc-1',
      actorId: 'me',
      target: { type: 'POLICY', policyId: 'pol-db' },
    });
    expect(switched).toMatchObject({
      repeatsRemaining: 1,
      stepLabel: 'Level 1 of 1 (Bo), 1 repeat left',
    });
  });
});
