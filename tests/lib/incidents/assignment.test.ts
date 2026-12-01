import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enqueueIncidentUpdateSideEffects: vi.fn(),
  enqueueWarRoomSideEffects: vi.fn(),
  createInAppNotifications: vi.fn(),
  requireOperationalUser: vi.fn(),
  resumeEscalationExecution: vi.fn(),
  effectiveIncidentPolicySteps: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ default: { $transaction: vi.fn() } }));
vi.mock('@/lib/event-outbox', () => ({
  enqueueIncidentUpdateSideEffects: mocks.enqueueIncidentUpdateSideEffects,
  enqueueWarRoomSideEffects: mocks.enqueueWarRoomSideEffects,
}));
vi.mock('@/lib/in-app-notifications', () => ({
  createInAppNotifications: mocks.createInAppNotifications,
}));
vi.mock('@/lib/users/operational-eligibility', () => ({
  requireOperationalUser: mocks.requireOperationalUser,
}));
vi.mock('@/lib/authorization', () => ({ assertPageableUser: vi.fn() }));
vi.mock('@/lib/escalation/routing', () => ({
  effectiveIncidentPolicySteps: mocks.effectiveIncidentPolicySteps,
}));
vi.mock('@/lib/escalation/repository', () => ({
  resumeEscalationExecution: mocks.resumeEscalationExecution,
}));

import { assignIncidentDomainCommand } from '@/lib/incidents/assignment';

type IncidentRow = {
  title: string;
  status: string;
  assigneeId: string | null;
  teamId: string | null;
  escalationStatus: string | null;
  currentEscalationStep: number | null;
  nextEscalationAt: Date | null;
  assignee: { name: string } | null;
  team: { name: string } | null;
  serviceId: string;
};

function incidentRow(overrides: Partial<IncidentRow> = {}): IncidentRow {
  return {
    title: 'Checkout errors',
    status: 'OPEN',
    assigneeId: 'user-a',
    teamId: null,
    escalationStatus: null,
    currentEscalationStep: null,
    nextEscalationAt: null,
    assignee: { name: 'Alice' },
    team: null,
    serviceId: 'svc-1',
    ...overrides,
  };
}

function makeTx(row: IncidentRow | null) {
  return {
    incident: {
      findUnique: vi.fn().mockResolvedValue(row),
      update: vi.fn().mockResolvedValue({}),
    },
    incidentEvent: { create: vi.fn().mockResolvedValue({ id: 'evt-1' }) },
    team: { findUnique: vi.fn().mockResolvedValue({ id: 'team-1', name: 'Payments' }) },
  };
}

const actor = { id: 'user-c', name: 'Carol' };

describe('assignIncidentDomainCommand', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireOperationalUser.mockResolvedValue({ id: 'user-b', name: 'Bob', role: 'USER' });
    mocks.effectiveIncidentPolicySteps.mockResolvedValue([
      { delayMinutes: 0 },
      { delayMinutes: 15 },
    ]);
  });

  it('is a no-op when the owner does not change: no write, event or notification', async () => {
    const tx = makeTx(incidentRow());
    const result = await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-a', actor },
      tx as never
    );
    expect(result).toMatchObject({ changed: false, assigneeId: 'user-a', assigneeName: 'Alice' });
    expect(tx.incident.update).not.toHaveBeenCalled();
    expect(tx.incidentEvent.create).not.toHaveBeenCalled();
    expect(mocks.enqueueIncidentUpdateSideEffects).not.toHaveBeenCalled();
    expect(mocks.enqueueWarRoomSideEffects).not.toHaveBeenCalled();
    expect(mocks.createInAppNotifications).not.toHaveBeenCalled();
  });

  it('names the previous owner and the actor, and notifies the new owner without the actor', async () => {
    const tx = makeTx(incidentRow());
    const result = await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', actor },
      tx as never
    );
    expect(result).toMatchObject({
      changed: true,
      assigneeId: 'user-b',
      teamId: null,
      previousAssigneeId: 'user-a',
      previousTeamId: null,
    });
    expect(tx.incidentEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          incidentId: 'inc-1',
          type: 'ASSIGNMENT',
          message: 'Reassigned from Alice to Bob by Carol',
        },
      })
    );
    expect(mocks.enqueueIncidentUpdateSideEffects).toHaveBeenCalledWith(
      tx,
      'inc-1',
      ['INCIDENT_ASSIGNED_TO_USER_NOTIFICATION'],
      { actorId: 'user-c' }
    );
  });

  it('tells the previous assignee in the app (non-paging) that they were unassigned', async () => {
    const tx = makeTx(incidentRow());
    await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', actor },
      tx as never
    );
    expect(mocks.createInAppNotifications).toHaveBeenCalledWith(
      expect.objectContaining({
        userIds: ['user-a'],
        title: 'Incident Unassigned',
        message: 'You were unassigned from "Checkout errors"; it is now with Bob by Carol.',
        entityType: 'INCIDENT',
        entityId: 'inc-1',
        dedupeKey: 'incident-unassigned:evt-1',
      }),
      tx
    );
  });

  it('does not send the unassigned notice to an actor who handed off their own incident', async () => {
    const tx = makeTx(incidentRow());
    await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', actor: { id: 'user-a', name: 'Alice' } },
      tx as never
    );
    expect(mocks.createInAppNotifications).not.toHaveBeenCalled();
  });

  it('writes team and unassign timeline variants', async () => {
    const toTeam = makeTx(incidentRow());
    await assignIncidentDomainCommand(
      { incidentId: 'inc-1', teamId: 'team-1', actor },
      toTeam as never
    );
    expect(toTeam.incidentEvent.create.mock.calls[0][0].data.message).toBe(
      'Reassigned from Alice to team Payments by Carol'
    );
    expect(mocks.enqueueIncidentUpdateSideEffects).toHaveBeenCalledWith(
      toTeam,
      'inc-1',
      ['INCIDENT_ASSIGNED_TO_TEAM_NOTIFICATION'],
      { actorId: 'user-c' }
    );

    const unassign = makeTx(
      incidentRow({
        assigneeId: null,
        assignee: null,
        teamId: 'team-1',
        team: { name: 'Payments' },
      })
    );
    const result = await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: null, actor },
      unassign as never
    );
    expect(result.changed).toBe(true);
    expect(unassign.incidentEvent.create.mock.calls[0][0].data.message).toBe(
      'Unassigned (was team Payments) by Carol'
    );

    const fresh = makeTx(incidentRow({ assigneeId: null, assignee: null }));
    await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', actor },
      fresh as never
    );
    expect(fresh.incidentEvent.create.mock.calls[0][0].data.message).toBe(
      'Assigned to Bob by Carol'
    );
  });

  it('refuses a resolved incident', async () => {
    const tx = makeTx(incidentRow({ status: 'RESOLVED' }));
    await expect(
      assignIncidentDomainCommand({ incidentId: 'inc-1', assigneeId: 'user-b', actor }, tx as never)
    ).rejects.toMatchObject({ code: 'INCIDENT_INVALID_TRANSITION' });
    expect(tx.incident.update).not.toHaveBeenCalled();
  });

  it('fails with a conflict when the expected assignee is no longer the owner', async () => {
    const tx = makeTx(incidentRow());
    await expect(
      assignIncidentDomainCommand(
        { incidentId: 'inc-1', assigneeId: 'user-b', expectedAssigneeId: 'user-x', actor },
        tx as never
      )
    ).rejects.toMatchObject({ code: 'INCIDENT_STATE_CONFLICT' });
    await expect(
      assignIncidentDomainCommand(
        { incidentId: 'inc-1', assigneeId: 'user-b', expectedAssigneeId: null, actor },
        makeTx(incidentRow()) as never
      )
    ).rejects.toMatchObject({ code: 'INCIDENT_STATE_CONFLICT' });
    expect(tx.incident.update).not.toHaveBeenCalled();

    const matching = makeTx(incidentRow());
    const result = await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', expectedAssigneeId: 'user-a', actor },
      matching as never
    );
    expect(result.changed).toBe(true);
  });

  it('conflicts when the team changed although the assignee still matches (both unassigned)', async () => {
    // The picker opened while nobody owned the incident; another operator then gave it to a team.
    const teamOwned = makeTx(
      incidentRow({ assigneeId: null, assignee: null, teamId: 'team-x', team: { name: 'X' } })
    );
    await expect(
      assignIncidentDomainCommand(
        {
          incidentId: 'inc-1',
          assigneeId: 'user-b',
          expectedAssigneeId: null,
          expectedTeamId: null,
          actor,
        },
        teamOwned as never
      )
    ).rejects.toMatchObject({ code: 'INCIDENT_STATE_CONFLICT' });
    expect(teamOwned.incident.update).not.toHaveBeenCalled();

    const seenTeam = makeTx(
      incidentRow({ assigneeId: null, assignee: null, teamId: 'team-x', team: { name: 'X' } })
    );
    const result = await assignIncidentDomainCommand(
      {
        incidentId: 'inc-1',
        assigneeId: 'user-b',
        expectedAssigneeId: null,
        expectedTeamId: 'team-x',
        actor,
      },
      seenTeam as never
    );
    expect(result.changed).toBe(true);
  });

  it('re-arms an ESCALATING open incident: new generation, same step, at least that step delay', async () => {
    const before = Date.now();
    const tx = makeTx(
      incidentRow({
        escalationStatus: 'ESCALATING',
        currentEscalationStep: 1,
        nextEscalationAt: new Date(before + 60_000),
      })
    );
    await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', actor },
      tx as never
    );
    const data = tx.incident.update.mock.calls[0][0].data;
    expect(data.escalationGeneration).toEqual({ increment: 1 });
    expect(data.escalationProcessingAt).toBeNull();
    expect(data).not.toHaveProperty('currentEscalationStep');
    // Step 1 has a 15 minute delay, later than the 1 minute already scheduled.
    expect(data.nextEscalationAt.getTime()).toBeGreaterThanOrEqual(before + 15 * 60_000);
    expect(mocks.resumeEscalationExecution).toHaveBeenCalledWith(tx, {
      incidentId: 'inc-1',
      reason: 'Superseded by a reassignment',
    });
  });

  it("uses the incident's pinned policy level for the grace delay, not the service default", async () => {
    // The pinned policy's level 1 waits 45 minutes; the service default (unused) would wait 15.
    mocks.effectiveIncidentPolicySteps.mockResolvedValue([
      { delayMinutes: 0 },
      { delayMinutes: 45 },
    ]);
    const before = Date.now();
    const tx = makeTx(incidentRow({ escalationStatus: 'ESCALATING', currentEscalationStep: 1 }));
    await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', actor },
      tx as never
    );
    expect(mocks.effectiveIncidentPolicySteps).toHaveBeenCalledWith('inc-1', 'svc-1', tx);
    const due = tx.incident.update.mock.calls[0][0].data.nextEscalationAt.getTime();
    expect(due).toBeGreaterThanOrEqual(before + 45 * 60_000);
  });

  it('keeps a later existing escalation time when re-arming', async () => {
    const later = new Date(Date.now() + 60 * 60_000);
    const tx = makeTx(
      incidentRow({
        escalationStatus: 'ESCALATING',
        currentEscalationStep: 0,
        nextEscalationAt: later,
      })
    );
    await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', actor },
      tx as never
    );
    expect(tx.incident.update.mock.calls[0][0].data.nextEscalationAt).toEqual(later);
  });

  it.each([
    ['ACKNOWLEDGED', 'ESCALATING'],
    ['SNOOZED', 'PAUSED'],
    ['SUPPRESSED', 'PAUSED'],
    ['OPEN', 'COMPLETED'],
    ['OPEN', null],
  ])('does not touch escalation when status is %s and escalation is %s', async (status, esc) => {
    const tx = makeTx(incidentRow({ status, escalationStatus: esc, currentEscalationStep: 0 }));
    await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', actor },
      tx as never
    );
    expect(tx.incident.update.mock.calls[0][0].data).toEqual({
      assigneeId: 'user-b',
      teamId: null,
    });
    expect(mocks.resumeEscalationExecution).not.toHaveBeenCalled();
  });

  it('does not re-arm when the caller already restarted escalation (reopen)', async () => {
    const tx = makeTx(incidentRow({ escalationStatus: 'ESCALATING', currentEscalationStep: 0 }));
    await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', actor, rearmEscalation: false },
      tx as never
    );
    expect(tx.incident.update.mock.calls[0][0].data).toEqual({
      assigneeId: 'user-b',
      teamId: null,
    });
    expect(mocks.resumeEscalationExecution).not.toHaveBeenCalled();
  });

  it('accepts a system actor without an id (shift rotation)', async () => {
    const tx = makeTx(incidentRow());
    await assignIncidentDomainCommand(
      { incidentId: 'inc-1', assigneeId: 'user-b', actor: { name: 'Shift rotation' } },
      tx as never
    );
    expect(tx.incidentEvent.create.mock.calls[0][0].data.message).toBe(
      'Reassigned from Alice to Bob by Shift rotation'
    );
    expect(mocks.enqueueIncidentUpdateSideEffects).toHaveBeenCalledWith(
      tx,
      'inc-1',
      ['INCIDENT_ASSIGNED_TO_USER_NOTIFICATION'],
      { actorId: null }
    );
    expect(mocks.createInAppNotifications).toHaveBeenCalledTimes(1);
  });

  it('notify: false still moves, re-arms and logs, but sends no per-incident notice or message', async () => {
    const tx = makeTx(incidentRow({ escalationStatus: 'ESCALATING', currentEscalationStep: 0 }));
    const result = await assignIncidentDomainCommand(
      {
        incidentId: 'inc-1',
        assigneeId: 'user-b',
        actor: { name: 'Shift rotation' },
        notify: false,
      },
      tx as never
    );
    expect(result.changed).toBe(true);
    expect(tx.incident.update.mock.calls[0][0].data).toMatchObject({
      assigneeId: 'user-b',
      escalationGeneration: { increment: 1 },
    });
    expect(tx.incidentEvent.create.mock.calls[0][0].data.message).toBe(
      'Reassigned from Alice to Bob by Shift rotation'
    );
    expect(mocks.resumeEscalationExecution).toHaveBeenCalled();
    expect(mocks.createInAppNotifications).not.toHaveBeenCalled();
    expect(mocks.enqueueIncidentUpdateSideEffects).not.toHaveBeenCalled();
    expect(mocks.enqueueWarRoomSideEffects).toHaveBeenCalledWith(tx, 'inc-1', [
      { effect: 'WAR_ROOM_INVITE_USER', userId: 'user-b' },
      { effect: 'WAR_ROOM_TOPIC' },
    ]);
  });
});
