import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors';

const mocks = vi.hoisted(() => ({
  applyIncidentLifecycleCommand: vi.fn(),
  assignIncidentDomainCommand: vi.fn(),
  runSerializableTransaction: vi.fn(),
  executeIdempotentOperation: vi.fn(),
}));

vi.mock('@/lib/incidents/lifecycle', () => ({
  applyIncidentLifecycleCommand: mocks.applyIncidentLifecycleCommand,
}));
vi.mock('@/lib/incidents/assignment', () => ({
  assignIncidentDomainCommand: mocks.assignIncidentDomainCommand,
}));
vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: mocks.runSerializableTransaction,
}));
vi.mock('@/lib/idempotency', () => ({
  executeIdempotentOperation: mocks.executeIdempotentOperation,
}));

import { applyIncidentReopen, reopenIncident } from '@/lib/incidents/reopen';

const tx = {} as never;
const actor = { id: 'user-1', name: 'Ada' };
const reopened = {
  incidentId: 'inc-1',
  command: 'REOPEN',
  source: 'WEB',
  previousStatus: 'RESOLVED',
  status: 'OPEN',
  changed: true,
};

describe('applyIncidentReopen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.applyIncidentLifecycleCommand.mockResolvedValue(reopened);
    mocks.assignIncidentDomainCommand.mockResolvedValue({
      incidentId: 'inc-1',
      assigneeId: 'user-2',
      teamId: null,
    });
  });

  it('runs REOPEN pinned to RESOLVED, with the trimmed reason', async () => {
    const result = await applyIncidentReopen(tx, {
      incidentId: 'inc-1',
      source: 'WEB',
      actor,
      reason: '  Errors are back  ',
    });

    expect(mocks.applyIncidentLifecycleCommand).toHaveBeenCalledWith(tx, {
      incidentId: 'inc-1',
      command: 'REOPEN',
      source: 'WEB',
      actor,
      expectedStatus: 'RESOLVED',
      reason: 'Errors are back',
    });
    expect(mocks.assignIncidentDomainCommand).not.toHaveBeenCalled();
    expect(result).toEqual({ ...reopened, assignment: null });
  });

  it('assigns the new owner in the same transaction after a real reopen', async () => {
    const result = await applyIncidentReopen(tx, {
      incidentId: 'inc-1',
      source: 'REST_API',
      actor,
      assigneeId: 'user-2',
    });

    expect(mocks.assignIncidentDomainCommand).toHaveBeenCalledWith(
      { incidentId: 'inc-1', assigneeId: 'user-2', teamId: null, actor, rearmEscalation: false },
      tx
    );
    expect(result.assignment).toEqual({ incidentId: 'inc-1', assigneeId: 'user-2', teamId: null });
  });

  it('never reassigns when the incident was already reopened (second click, other surface)', async () => {
    mocks.applyIncidentLifecycleCommand.mockResolvedValue({
      ...reopened,
      previousStatus: 'OPEN',
      changed: false,
    });

    const result = await applyIncidentReopen(tx, {
      incidentId: 'inc-1',
      source: 'CHATOPS',
      actor,
      teamId: 'team-1',
    });

    expect(result.changed).toBe(false);
    expect(mocks.assignIncidentDomainCommand).not.toHaveBeenCalled();
  });

  it('passes a lifecycle conflict through unchanged (acknowledged in between)', async () => {
    const conflict = new AppError({ code: 'INCIDENT_TRANSITION_CONFLICT' });
    mocks.applyIncidentLifecycleCommand.mockRejectedValue(conflict);

    await expect(
      applyIncidentReopen(tx, { incidentId: 'inc-1', source: 'WEB', actor })
    ).rejects.toBe(conflict);
  });

  it('rejects a person and a team together, and a reason over 500 characters', async () => {
    await expect(
      applyIncidentReopen(tx, {
        incidentId: 'inc-1',
        source: 'WEB',
        actor,
        assigneeId: 'user-2',
        teamId: 'team-1',
      })
    ).rejects.toMatchObject({ code: 'INCIDENT_INVALID_ARGUMENT' });
    await expect(
      applyIncidentReopen(tx, {
        incidentId: 'inc-1',
        source: 'WEB',
        actor,
        reason: 'x'.repeat(501),
      })
    ).rejects.toMatchObject({ code: 'INCIDENT_INVALID_ARGUMENT' });
    expect(mocks.applyIncidentLifecycleCommand).not.toHaveBeenCalled();
  });

  it('lets a chat surface name its channel in the timeline', async () => {
    await applyIncidentReopen(tx, {
      incidentId: 'inc-1',
      source: 'CHATOPS',
      actor,
      eventMessage: 'Reopened via Slack by Ada',
    });

    expect(mocks.applyIncidentLifecycleCommand).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ eventMessage: 'Reopened via Slack by Ada' })
    );
  });
});

describe('reopenIncident', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.applyIncidentLifecycleCommand.mockResolvedValue(reopened);
    mocks.runSerializableTransaction.mockImplementation(async (run: (t: never) => unknown) =>
      run(tx)
    );
    mocks.executeIdempotentOperation.mockImplementation(
      async (_tx: never, input: { execute: () => Promise<unknown> }) => ({
        value: await input.execute(),
        replayed: false,
      })
    );
  });

  it('runs beforeTx, the command and inTx in one idempotent serializable transaction', async () => {
    const order: string[] = [];
    mocks.applyIncidentLifecycleCommand.mockImplementation(async () => {
      order.push('reopen');
      return reopened;
    });

    const execution = await reopenIncident(
      { incidentId: 'inc-1', source: 'WEB', actor, reason: 'Back' },
      {
        idempotency: { key: 'k1', principalId: 'user-1' },
        beforeTx: async () => {
          order.push('before');
        },
        inTx: async () => {
          order.push('after');
        },
      }
    );

    expect(order).toEqual(['before', 'reopen', 'after']);
    expect(execution).toEqual({ value: { ...reopened, assignment: null }, replayed: false });
    expect(mocks.executeIdempotentOperation).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        scope: 'INCIDENT_REOPEN',
        context: { key: 'k1', principalId: 'user-1' },
        payload: expect.objectContaining({ incidentId: 'inc-1', reason: 'Back' }),
      })
    );
  });
});
