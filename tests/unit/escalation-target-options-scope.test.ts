import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorizeEscalation: vi.fn(),
  teams: vi.fn(),
  schedules: vi.fn(),
  policies: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    team: { findMany: mocks.teams },
    onCallSchedule: { findMany: mocks.schedules },
    escalationPolicy: { findMany: mocks.policies },
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/rbac', () => ({
  assertCanViewIncident: vi.fn(),
  getCurrentAuthorizationActor: vi.fn(),
  getCurrentUser: vi.fn().mockResolvedValue({ id: 'user-1', name: 'Pat' }),
  getUserPermissions: vi.fn().mockResolvedValue({ capabilities: [] }),
}));
vi.mock('@/lib/authorization-policy', () => ({ AUTHORIZATION_ACTIONS: {}, authorize: vi.fn() }));
vi.mock('@/lib/incidents/role-access', () => ({ assertCanChangeIncidentRole: vi.fn() }));
vi.mock('@/lib/incidents/roles-command', () => ({ assignIncidentRoleCommand: vi.fn() }));
vi.mock('@/app/(app)/incidents/actions', () => ({}));
vi.mock('@/lib/escalation/authorization', () => ({
  authorizeIncidentEscalation: mocks.authorizeEscalation,
  requestIncidentEscalation: vi.fn(),
}));

import { listEscalationTargetOptions } from '@/components/incident/detail/actions';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.teams.mockResolvedValue([{ id: 't1', name: 'Payments' }]);
  mocks.schedules.mockResolvedValue([]);
  mocks.policies.mockResolvedValue([]);
});

describe('listEscalationTargetOptions', () => {
  it('lists names only to someone who may escalate this incident', async () => {
    mocks.authorizeEscalation.mockResolvedValue(undefined);

    await expect(listEscalationTargetOptions('inc-1')).resolves.toMatchObject({
      teams: [{ id: 't1', name: 'Payments' }],
    });
    expect(mocks.authorizeEscalation).toHaveBeenCalledWith({
      actorId: 'user-1',
      incidentId: 'inc-1',
    });
  });

  it('refuses everyone else before reading any names', async () => {
    mocks.authorizeEscalation.mockRejectedValue(new Error('You do not have permission'));

    await expect(listEscalationTargetOptions('inc-1')).rejects.toThrow(/permission/);
    expect(mocks.teams).not.toHaveBeenCalled();
  });
});
