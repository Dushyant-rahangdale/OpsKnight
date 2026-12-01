import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors';

const mocks = vi.hoisted(() => ({
  assertResponderOrAbove: vi.fn(),
  assertCanCreateIncidentForService: vi.fn(),
  assertCanAddIncidentNote: vi.fn(),
  assertCanReassignIncident: vi.fn(),
  incidentFindUnique: vi.fn(),
  getCurrentUser: vi.fn(),
  executeIncidentCreation: vi.fn(),
  incidentUpdate: vi.fn(),
  teamFindUnique: vi.fn(),
  userFindUnique: vi.fn(),
  incidentEventCreate: vi.fn(),
  enqueueIncidentUpdateSideEffects: vi.fn(),
  enqueueWarRoomSideEffects: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@/lib/rbac', () => ({
  assertResponderOrAbove: mocks.assertResponderOrAbove,
  assertCanCreateIncidentForService: mocks.assertCanCreateIncidentForService,
  assertCanAddIncidentNote: mocks.assertCanAddIncidentNote,
  assertCanReassignIncident: mocks.assertCanReassignIncident,
  getCurrentUser: mocks.getCurrentUser,
}));

vi.mock('@/lib/incidents/creation', () => ({
  executeIncidentCreation: mocks.executeIncidentCreation,
}));

vi.mock('@/lib/event-outbox', () => ({
  enqueueIncidentUpdateSideEffects: mocks.enqueueIncidentUpdateSideEffects,
  enqueueWarRoomSideEffects: mocks.enqueueWarRoomSideEffects,
}));

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    incident: {
      update: mocks.incidentUpdate,
    },
    team: {
      findUnique: mocks.teamFindUnique,
    },
    user: {
      findUnique: mocks.userFindUnique,
    },
    incidentEvent: {
      create: mocks.incidentEventCreate,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import {
  createIncident,
  reassignIncident,
  reassignIncidentFromPicker,
  updateIncidentUrgency,
} from '@/app/(app)/incidents/actions';

describe('incident server-action typed errors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.assertResponderOrAbove.mockResolvedValue({ id: 'responder-1' });
    mocks.assertCanCreateIncidentForService.mockResolvedValue({ id: 'responder-1' });
    mocks.assertCanReassignIncident.mockResolvedValue({ id: 'responder-1', name: 'Responder' });
    mocks.incidentFindUnique.mockResolvedValue({
      title: 'Database latency',
      status: 'OPEN',
      assigneeId: 'user-9',
      teamId: null,
      escalationStatus: null,
      currentEscalationStep: null,
      nextEscalationAt: null,
      assignee: { name: 'Previous' },
      team: null,
      service: { policy: null },
    });
    mocks.incidentEventCreate.mockResolvedValue({ id: 'evt-1' });
    mocks.getCurrentUser.mockResolvedValue({ id: 'responder-1', name: 'Responder' });
    mocks.executeIncidentCreation.mockResolvedValue({ id: 'inc-1', outcome: 'CREATED' });
    mocks.transaction.mockImplementation(async callback =>
      callback({
        incident: { update: mocks.incidentUpdate, findUnique: mocks.incidentFindUnique },
        team: { findUnique: mocks.teamFindUnique },
        inAppNotification: { createMany: vi.fn() },
        user: { findUnique: mocks.userFindUnique },
        incidentEvent: { create: mocks.incidentEventCreate },
      })
    );
  });

  it('preserves typed authorization failures instead of flattening them to Error', async () => {
    const denied = new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'Unauthorized. Responder access or above required.',
    });
    mocks.assertResponderOrAbove.mockRejectedValue(denied);

    await expect(updateIncidentUrgency('inc-1', 'HIGH')).rejects.toBe(denied);
    expect(mocks.incidentUpdate).not.toHaveBeenCalled();
  });

  it('returns a typed validation error for an invalid urgency', async () => {
    await expect(updateIncidentUrgency('inc-1', 'CRITICAL')).rejects.toMatchObject({
      code: 'INCIDENT_INVALID_ARGUMENT',
      userMessage: 'Invalid incident urgency.',
      fields: [expect.objectContaining({ field: 'urgency', code: 'invalid' })],
    });
    expect(mocks.incidentUpdate).not.toHaveBeenCalled();
  });

  it('preserves service authorization errors during incident creation', async () => {
    const denied = new AppError({
      code: 'INCIDENT_CREATE_SERVICE_ACCESS_DENIED',
      userMessage: 'Unauthorized. You can only create incidents for your team services.',
    });
    mocks.assertCanCreateIncidentForService.mockRejectedValue(denied);

    const formData = new FormData();
    formData.set('title', 'Database latency');
    formData.set('serviceId', 'svc-1');
    formData.set('urgency', 'HIGH');

    await expect(createIncident(formData)).rejects.toBe(denied);
    expect(mocks.executeIncidentCreation).not.toHaveBeenCalled();
  });

  it('uses a structured not-found error for a missing reassignment team', async () => {
    mocks.teamFindUnique.mockResolvedValue(null);

    await expect(reassignIncident('inc-1', '', 'team-missing')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
      details: { resource: 'team', teamId: 'team-missing' },
    });
    expect(mocks.incidentUpdate).not.toHaveBeenCalled();
  });

  it('does not enqueue user notifications when an incident is unassigned', async () => {
    await reassignIncident('inc-1', '', '');

    expect(mocks.enqueueIncidentUpdateSideEffects).not.toHaveBeenCalled();
  });

  it('enqueues an assignment-specific team notification intent', async () => {
    mocks.teamFindUnique.mockResolvedValue({ name: 'Platform' });

    await reassignIncident('inc-1', '', 'team-1');

    expect(mocks.enqueueIncidentUpdateSideEffects).toHaveBeenCalledWith(
      expect.anything(),
      'inc-1',
      ['INCIDENT_ASSIGNED_TO_TEAM_NOTIFICATION'],
      { actorId: 'responder-1' }
    );
  });

  it('authorizes reassignment against the incident, not only the global role', async () => {
    const denied = new AppError({ code: 'INCIDENT_MODIFY_DENIED' });
    mocks.assertCanReassignIncident.mockRejectedValue(denied);

    await expect(reassignIncident('inc-1', 'user-2')).rejects.toBe(denied);
    expect(mocks.assertCanReassignIncident).toHaveBeenCalledWith('inc-1');
    expect(mocks.assertResponderOrAbove).not.toHaveBeenCalled();
    expect(mocks.incidentUpdate).not.toHaveBeenCalled();
  });

  it('returns the conflict message to the picker instead of throwing', async () => {
    const result = await reassignIncidentFromPicker('inc-1', '', 'team-1', {
      assigneeId: 'user-1',
      teamId: null,
    });
    expect(result).toMatchObject({ ok: false });
    expect((result as { error: string }).error).toBeTruthy();
    expect((result as { error: string }).error).not.toMatch(/unexpected|internal/i);
    expect(mocks.incidentUpdate).not.toHaveBeenCalled();
  });

  it('refuses to overwrite an owner change the page did not see', async () => {
    await expect(
      reassignIncident('inc-1', '', 'team-1', { assigneeId: 'user-1', teamId: null })
    ).rejects.toMatchObject({
      code: 'INCIDENT_STATE_CONFLICT',
    });
    expect(mocks.incidentUpdate).not.toHaveBeenCalled();
  });
});
