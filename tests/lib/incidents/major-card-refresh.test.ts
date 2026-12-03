import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';

const h = vi.hoisted(() => ({
  enqueueIncidentUpdateSideEffects: vi.fn(),
  applyIncidentPriorityChange: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/event-outbox', () => ({
  enqueueIncidentUpdateSideEffects: h.enqueueIncidentUpdateSideEffects,
  enqueueWarRoomSideEffects: vi.fn(),
}));
vi.mock('@/lib/audit', () => ({ emitAuditEvent: vi.fn() }));
vi.mock('@/lib/authorization-policy', () => ({ AUTHORIZATION_ACTIONS: {}, authorize: vi.fn() }));
vi.mock('@/lib/access/incident-relations', () => ({ resolveIncidentResourceForActor: vi.fn() }));
vi.mock('@/lib/incidents/role-access', () => ({ assertCanChangeIncidentRole: vi.fn() }));
vi.mock('@/lib/incidents/urgency-command', () => ({ updateIncidentUrgencyDomainCommand: vi.fn() }));
vi.mock('@/lib/incidents/priority-command', () => ({
  applyIncidentPriorityChange: h.applyIncidentPriorityChange,
}));
vi.mock('@/lib/incidents/roles-command', () => ({ assignIncidentRoleCommand: vi.fn() }));

import { setMajorIncident } from '@/lib/incidents/major';

function tx(incident: { priority: string | null; majorDeclaredAt: Date | null }) {
  return {
    incident: {
      findUnique: vi.fn().mockResolvedValue({ status: 'OPEN', ...incident }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ majorDeclaredAt: null }),
    },
    incidentEvent: { create: vi.fn() },
  } as unknown as Prisma.TransactionClient;
}

const effects = () => h.enqueueIncidentUpdateSideEffects.mock.calls[0][2] as string[];
const run = (client: Prisma.TransactionClient, major: boolean) =>
  setMajorIncident(client, { incidentId: 'inc-1', major, actor: { id: 'u1' }, source: 'UI' });

describe('setMajorIncident chat card refresh', () => {
  beforeEach(() => vi.clearAllMocks());

  it('re-renders the Slack and Teams cards when standing down', async () => {
    await run(tx({ priority: 'P1', majorDeclaredAt: new Date() }), false);
    expect(effects()).toContain('INCIDENT_UPDATE_SERVICE_NOTIFICATION');
  });

  it('re-renders the cards when declaring an incident that is already P1', async () => {
    await run(tx({ priority: 'P1', majorDeclaredAt: null }), true);
    expect(h.applyIncidentPriorityChange).not.toHaveBeenCalled();
    expect(effects()).toContain('INCIDENT_UPDATE_SERVICE_NOTIFICATION');
  });

  it('leaves the refresh to the P1 priority change when declaring raises the priority', async () => {
    await run(tx({ priority: 'P3', majorDeclaredAt: null }), true);
    expect(h.applyIncidentPriorityChange).toHaveBeenCalledOnce();
    expect(effects()).not.toContain('INCIDENT_UPDATE_SERVICE_NOTIFICATION');
    expect(effects()).toContain('MAJOR_INCIDENT_DECLARED_NOTIFICATION');
  });
});
