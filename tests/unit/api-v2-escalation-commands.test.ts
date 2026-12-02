import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { AuthorizationActor } from '@/lib/authorization-policy';

const mocks = vi.hoisted(() => ({
  actor: {
    id: 'operator',
    role: 'RESPONDER',
    status: 'ACTIVE',
    teamIds: [],
    apiKey: { id: 'key', name: 'CI key', scopes: ['incidents:read', 'incidents:write'] },
  } as AuthorizationActor,
  findIncident: vi.fn(),
  incidentResource: vi.fn(),
  request: vi.fn(),
  preview: vi.fn(),
}));
vi.mock('@/lib/api-v2/auth', () => ({
  authenticateV2Request: vi.fn(async () => ({ actor: mocks.actor, apiKey: mocks.actor.apiKey })),
}));
vi.mock('@/lib/api-v2/rate-limit', () => ({ enforceV2RateLimit: vi.fn(async () => ({})) }));
vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    incident: { findUnique: mocks.findIncident, count: vi.fn().mockResolvedValue(1) },
    incidentRoleAssignment: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));
vi.mock('@/lib/access/incident-relations', () => ({
  resolveIncidentResourceForActor: mocks.incidentResource,
}));
vi.mock('@/lib/escalation/authorization', () => ({ requestIncidentEscalation: mocks.request }));
vi.mock('@/lib/escalation/preview', () => ({ previewIncidentEscalation: mocks.preview }));

import { POST as escalate } from '@/app/api/v2/incidents/[id]/escalate/route';
import { GET as escalationPreview } from '@/app/api/v2/incidents/[id]/escalation-preview/route';

type Handler = (
  req: NextRequest,
  ctx: { params: Promise<Record<string, string>> }
) => Promise<Response>;

function post(body?: unknown) {
  return (escalate as Handler)(
    new NextRequest('http://localhost/api/v2/incidents/inc-1/escalate', {
      method: 'POST',
      headers: { 'idempotency-key': 'k-1' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ id: 'inc-1' }) }
  );
}

function get(query: string) {
  return (escalationPreview as Handler)(
    new NextRequest(`http://localhost/api/v2/incidents/inc-1/escalation-preview${query}`),
    { params: Promise.resolve({ id: 'inc-1' }) }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.incidentResource.mockResolvedValue({ type: 'incident', id: 'inc-1', visibility: 'PUBLIC' });
  mocks.findIncident.mockResolvedValue({
    id: 'inc-1',
    status: 'OPEN',
    assigneeId: null,
    teamId: null,
    visibility: 'PUBLIC',
    service: { teamId: null },
    watchers: [],
    currentEscalationStep: 0,
    escalationStatus: 'ESCALATING',
    nextEscalationAt: null,
  });
});

async function withPolicyScope<T>(run: () => Promise<T>): Promise<T> {
  const apiKey = mocks.actor.apiKey!;
  const scopes = apiKey.scopes;
  apiKey.scopes = [...scopes, 'escalation-policies:read'] as typeof scopes;
  try {
    return await run();
  } finally {
    apiKey.scopes = scopes;
  }
}

describe('POST /incidents/{id}/escalate', () => {
  it('requires escalation-policies:read to switch policy', async () => {
    const denied = await post({ target: { type: 'POLICY', policyId: 'pol-1' } });
    expect(denied.status).toBe(403);
    expect(mocks.request).not.toHaveBeenCalled();

    mocks.request.mockResolvedValue({
      requested: true,
      target: { type: 'POLICY', policyId: 'pol-1' },
      execution: { outcome: 'STEP_SCHEDULED', escalated: false },
    });
    const allowed = await withPolicyScope(() =>
      post({ target: { type: 'POLICY', policyId: 'pol-1' } })
    );
    expect(allowed.status).toBe(200);
  });

  it('keeps the no-body request as NEXT_LEVEL and states the outcome', async () => {
    mocks.request.mockResolvedValue({
      requested: true,
      target: { type: 'NEXT_LEVEL' },
      execution: { outcome: 'COMPLETED', escalated: false },
    });
    const response = await post();
    expect(response.status).toBe(200);
    expect(mocks.request).toHaveBeenCalledWith(
      expect.not.objectContaining({ target: expect.anything() })
    );
    const { data } = await response.json();
    expect(data).toMatchObject({
      requested: true,
      target: { type: 'NEXT_LEVEL' },
      escalated: false,
      message: 'No further escalation levels: the escalation policy is exhausted.',
    });
  });

  it('passes a page target through with the key, and reports who was paged', async () => {
    const target = { type: 'SCHEDULE', scheduleId: 'sch-1' };
    mocks.request.mockResolvedValue({
      requested: true,
      target,
      execution: {
        outcome: 'STEP_EXECUTED',
        escalated: true,
        targetType: 'SCHEDULE',
        targetName: 'DB on call',
        targetCount: 1,
      },
    });
    const response = await post({ target });
    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({
        target,
        actor: { userId: 'operator', name: 'CI key' },
        source: 'REST_API',
        idempotency: { key: 'k-1', principalId: 'key' },
      })
    );
    const { data } = await response.json();
    expect(data.paged).toMatchObject({ targetName: 'DB on call', targetCount: 1 });
    expect(data.message).toBe('Paged “DB on call” (1 person). Ownership is unchanged.');
  });

  it('authorizes on the incident resource, so paging and roles count (as on web and chat)', async () => {
    mocks.request.mockResolvedValue({
      requested: true,
      target: { type: 'NEXT_LEVEL' },
      execution: { outcome: 'COMPLETED', escalated: false },
    });
    await post();
    expect(mocks.incidentResource).toHaveBeenCalledWith(mocks.actor, 'inc-1');
    mocks.incidentResource.mockResolvedValue(null);
    expect((await post()).status).toBe(404);
  });

  it('rejects an incomplete or unknown target before escalating', async () => {
    expect((await post({ target: { type: 'USER' } })).status).toBe(400);
    expect((await post({ target: { type: 'EVERYONE' } })).status).toBe(400);
    expect((await post({ target: { type: 'NEXT_LEVEL' }, extra: 1 })).status).toBe(400);
    expect(mocks.request).not.toHaveBeenCalled();
  });
});

describe('GET /incidents/{id}/escalation-preview', () => {
  it('previews the requested target for the caller', async () => {
    mocks.preview.mockResolvedValue({ incidentId: 'inc-1', eligible: true, recipients: [] });
    // Without escalation-policies:read a policy cannot be previewed.
    expect((await get('?targetType=POLICY&targetId=pol-1')).status).toBe(403);
    expect(mocks.preview).not.toHaveBeenCalled();

    const response = await withPolicyScope(() => get('?targetType=POLICY&targetId=pol-1'));
    expect(response.status).toBe(200);
    expect(mocks.preview).toHaveBeenCalledWith({
      incidentId: 'inc-1',
      actorId: 'operator',
      target: { type: 'POLICY', policyId: 'pol-1' },
    });
  });

  it('defaults to the next level and requires targetId for the other types', async () => {
    mocks.preview.mockResolvedValue({ incidentId: 'inc-1', eligible: false, recipients: [] });
    await get('');
    expect(mocks.preview).toHaveBeenCalledWith(
      expect.objectContaining({ target: { type: 'NEXT_LEVEL' } })
    );
    expect((await get('?targetType=TEAM')).status).toBe(400);
  });
});
