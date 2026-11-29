import { describe, expect, it, vi } from 'vitest';
import { reopenIncidentAsOperator, updateIncidentStatus } from '@/lib/incidents/operator-lifecycle';
import { assertCanReopenIncident } from '@/lib/rbac';
import { AppError } from '@/lib/errors';

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

vi.mock('@/lib/rbac', () => ({
  assertCanAcknowledgeIncident: vi.fn().mockResolvedValue(undefined),
  assertCanReopenIncident: vi.fn().mockResolvedValue(undefined),
  assertResponderOrAbove: vi.fn().mockResolvedValue(undefined),
  getCurrentUser: vi.fn().mockResolvedValue({ id: 'user-1', name: 'Test User' }),
}));

const emitAuditEvent = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('@/lib/audit', () => ({ emitAuditEvent }));

const transitionIncidentToStatusIdempotent = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    replayed: false,
    value: {
      incidentId: 'inc-1',
      command: 'ACKNOWLEDGE',
      source: 'WEB',
      previousStatus: 'OPEN',
      status: 'ACKNOWLEDGED',
      changed: true,
    },
  })
);
vi.mock('@/lib/incidents/idempotent-commands', () => ({ transitionIncidentToStatusIdempotent }));

const reopenIncident = vi.hoisted(() => vi.fn());
vi.mock('@/lib/incidents/reopen', () => ({ reopenIncident }));

describe('operator-lifecycle resolution guard', () => {
  it('rejects direct RESOLVED status transition via updateIncidentStatus', async () => {
    await expect(updateIncidentStatus('inc-1', 'RESOLVED', undefined, 'WEB')).rejects.toThrow(
      AppError
    );

    await expect(updateIncidentStatus('inc-1', 'RESOLVED', undefined, 'WEB')).rejects.toMatchObject(
      {
        code: 'INCIDENT_INVALID_ARGUMENT',
        userMessage:
          'Resolving an incident requires a resolution note. Please use resolveIncidentWithNote.',
      }
    );
  });

  it('allows ACKNOWLEDGED status transition via updateIncidentStatus', async () => {
    const result = await updateIncidentStatus('inc-1', 'ACKNOWLEDGED', undefined, 'WEB');
    expect(result).toEqual({ replayed: false });
  });

  it('records the operator as actor and writes an audit event', async () => {
    await updateIncidentStatus('inc-1', 'ACKNOWLEDGED', 'OPEN', 'MOBILE');
    expect(transitionIncidentToStatusIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({ actor: { id: 'user-1', name: 'Test User' } }),
      undefined,
      undefined,
      undefined
    );
    expect(emitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'incident.acknowledged',
        target: { type: 'INCIDENT', id: 'inc-1' },
        actor: expect.objectContaining({ type: 'USER', id: 'user-1' }),
      })
    );
  });

  it('reopens after the per-incident check and audits the reason and new owner once', async () => {
    reopenIncident.mockResolvedValueOnce({
      replayed: false,
      value: {
        incidentId: 'inc-1',
        command: 'REOPEN',
        source: 'WEB',
        previousStatus: 'RESOLVED',
        status: 'OPEN',
        changed: true,
        assignment: { incidentId: 'inc-1', assigneeId: 'user-2', teamId: null },
      },
    });
    emitAuditEvent.mockClear();

    const result = await reopenIncidentAsOperator('inc-1', {
      reason: 'Errors are back',
      assigneeId: 'user-2',
    });

    expect(assertCanReopenIncident).toHaveBeenCalledWith('inc-1');
    expect(result).toEqual({ replayed: false, changed: true });
    expect(reopenIncident).toHaveBeenCalledWith(
      expect.objectContaining({
        incidentId: 'inc-1',
        source: 'WEB',
        actor: { id: 'user-1', name: 'Test User' },
        reason: 'Errors are back',
        assigneeId: 'user-2',
      }),
      expect.anything()
    );
    expect(emitAuditEvent).toHaveBeenCalledTimes(1);
    expect(emitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'incident.reopened',
        newValue: { status: 'OPEN', reason: 'Errors are back', assigneeId: 'user-2', teamId: null },
      })
    );
  });

  it('reports a reopen someone else already made without auditing it again', async () => {
    reopenIncident.mockResolvedValueOnce({
      replayed: false,
      value: {
        incidentId: 'inc-1',
        command: 'REOPEN',
        source: 'WEB',
        previousStatus: 'OPEN',
        status: 'OPEN',
        changed: false,
        assignment: null,
      },
    });
    emitAuditEvent.mockClear();

    expect(await reopenIncidentAsOperator('inc-1', {})).toEqual({
      replayed: false,
      changed: false,
    });
    expect(emitAuditEvent).not.toHaveBeenCalled();
  });
});
