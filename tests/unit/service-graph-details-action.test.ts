import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  actor: vi.fn(),
  bsFind: vi.fn(),
  serviceFind: vi.fn(),
  incidents: vi.fn(),
  onCallFor: vi.fn(),
  health: vi.fn(),
}));
vi.mock('@/lib/rbac', () => ({
  getCurrentAuthorizationActor: m.actor,
  assertCanModifyService: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    businessService: { findFirst: m.bsFind },
    service: { findFirst: m.serviceFind },
    incident: { findMany: m.incidents },
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/authorization-filters', () => ({
  serviceReadWhere: () => ({}),
  incidentReadWhere: () => ({}),
}));
vi.mock('@/lib/business-services/commands', () => ({ businessServiceReadWhere: () => ({}) }));
vi.mock('@/lib/business-services/contract', () => ({ getBusinessServiceHealth: m.health }));
vi.mock('@/lib/business-services/on-call', () => ({
  FIRST_STEP_SELECT: { take: 1 },
  onCallFor: m.onCallFor,
}));
vi.mock('@/lib/intelligence/dependencies/insights/views', () => ({
  viewInputSchema: { safeParse: (v: unknown) => ({ success: true, data: v }) },
}));
vi.mock('@/lib/intelligence/dependencies/insights/service', () => ({}));

import { getGraphNodeDetailsAction } from '@/app/(app)/services/graph/actions';

const step = { targetType: 'SCHEDULE', targetScheduleId: 's1' };

beforeEach(() => {
  vi.clearAllMocks();
  m.actor.mockResolvedValue({ id: 'u1', role: 'RESPONDER', status: 'ACTIVE', teamIds: [] });
  m.incidents.mockResolvedValue([]);
  m.health.mockResolvedValue(new Map());
});

describe('getGraphNodeDetailsAction: owner and on call', () => {
  it('reads the business service owner team and who its escalation policy reaches now', async () => {
    m.bsFind.mockResolvedValue({
      ownerTeam: { id: 't1', name: 'Storefront' },
      escalationPolicy: { steps: [step] },
    });
    m.onCallFor.mockResolvedValue({ label: 'Primary', names: ['Ada Lovelace'] });
    const result = await getGraphNodeDetailsAction({ kind: 'bs', id: 'checkout' });
    expect(result).toMatchObject({
      owner: { id: 't1', name: 'Storefront' },
      onCall: { label: 'Primary', names: ['Ada Lovelace'] },
    });
    // One lookup for the selected node, with the viewer's own visibility rules.
    expect(m.onCallFor).toHaveBeenCalledTimes(1);
    expect(m.onCallFor).toHaveBeenCalledWith(step, expect.objectContaining({ id: 'u1' }));
  });

  it('has no on-call for a business service without an escalation policy', async () => {
    m.bsFind.mockResolvedValue({ ownerTeam: null, escalationPolicy: null });
    m.onCallFor.mockResolvedValue(null);
    const result = await getGraphNodeDetailsAction({ kind: 'bs', id: 'checkout' });
    expect(result).toMatchObject({ owner: null, onCall: null });
    expect(m.onCallFor).toHaveBeenCalledWith(null, expect.anything());
  });

  it('reads a technical service the same way, from its policy', async () => {
    m.serviceFind.mockResolvedValue({
      team: { id: 't2', name: 'Data' },
      policy: { steps: [step] },
    });
    m.onCallFor.mockResolvedValue({ label: 'Data primary', names: ['Grace Hopper'] });
    const result = await getGraphNodeDetailsAction({ kind: 'svc', id: 'db' });
    expect(result).toMatchObject({ owner: { name: 'Data' }, onCall: { names: ['Grace Hopper'] } });
  });

  it('returns nothing for a node the viewer cannot read, or a disabled viewer', async () => {
    m.bsFind.mockResolvedValue(null);
    expect(await getGraphNodeDetailsAction({ kind: 'bs', id: 'hidden' })).toBeNull();
    expect(m.onCallFor).not.toHaveBeenCalled();
    m.actor.mockResolvedValue({ id: 'u1', role: 'ADMIN', status: 'DISABLED', teamIds: [] });
    expect(await getGraphNodeDetailsAction({ kind: 'bs', id: 'checkout' })).toBeNull();
  });
});
