import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveUserActor: vi.fn(),
  executeEscalation: vi.fn(),
  emitAuditEvent: vi.fn(),
  executeIncidentLifecycleCommand: vi.fn(),
  resolveIncidentResponderRouting: vi.fn(),
  pageIncidentResponders: vi.fn(),
  resolveResponderPageTarget: vi.fn(),
  switchIncidentEscalationPolicy: vi.fn(),
  checkRateLimit: vi.fn(),
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock('@/lib/incidents/lifecycle', () => ({
  executeIncidentLifecycleCommand: mocks.executeIncidentLifecycleCommand,
}));
vi.mock('@/lib/escalation/routing', () => ({
  resolveIncidentResponderRouting: mocks.resolveIncidentResponderRouting,
  effectiveIncidentPolicySteps: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/escalation/responder-page', () => ({
  pageIncidentResponders: mocks.pageIncidentResponders,
  resolveResponderPageTarget: mocks.resolveResponderPageTarget,
}));
vi.mock('@/lib/escalation/policy-switch', () => ({
  switchIncidentEscalationPolicy: mocks.switchIncidentEscalationPolicy,
}));
vi.mock('@/lib/escalation/chat-card-refresh', () => ({
  refreshChatCardsAfterEscalation: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    incident: { findUnique: vi.fn() },
    incidentRoleAssignment: { findMany: vi.fn().mockResolvedValue([]) },
    incidentEvent: { create: vi.fn() },
    escalationStepAttempt: { findFirst: vi.fn() },
    backgroundJob: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
  },
}));

vi.mock('@/lib/authorization-actors', () => ({
  resolveUserActor: mocks.resolveUserActor,
}));

vi.mock('@/lib/audit', () => ({
  emitAuditEvent: mocks.emitAuditEvent,
}));

vi.mock('@/lib/escalation/index', () => ({
  executeEscalation: mocks.executeEscalation,
}));

import prisma from '@/lib/prisma';
import { AuthorizationError } from '@/lib/authorization';
import {
  authorizeIncidentEscalation,
  escalationTargetAccess,
  requestIncidentEscalation,
} from '@/lib/escalation/authorization';

function actor(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    role: 'USER',
    status: 'ACTIVE',
    teamIds: [],
    ...overrides,
  };
}

function incidentResource(overrides: Record<string, unknown> = {}) {
  return {
    assigneeId: null,
    teamId: null,
    visibility: 'PUBLIC',
    service: { teamId: null },
    watchers: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveUserActor.mockResolvedValue(actor());
  mocks.executeEscalation.mockResolvedValue({ outcome: 'STEP_EXECUTED', escalated: true });
  mocks.emitAuditEvent.mockResolvedValue(undefined);
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 19, resetAt: 0, count: 1 });
  vi.mocked(prisma.incident.findUnique).mockResolvedValue(incidentResource() as never);
  vi.mocked(prisma.incidentEvent.create).mockResolvedValue({} as never);
  vi.mocked(prisma.backgroundJob.create).mockResolvedValue({} as never);
  vi.mocked(prisma.backgroundJob.findUnique).mockResolvedValue(null as never);
  vi.mocked(prisma.backgroundJob.updateMany).mockResolvedValue({ count: 1 } as never);
});

describe('authorizeIncidentEscalation', () => {
  it('allows a responder with global operations authority', async () => {
    mocks.resolveUserActor.mockResolvedValue(actor({ role: 'RESPONDER' }));

    await expect(
      authorizeIncidentEscalation({ actorId: 'user-1', incidentId: 'inc-1' })
    ).resolves.toBeUndefined();
  });

  it('lets the incident assignee escalate their own incident', async () => {
    vi.mocked(prisma.incident.findUnique).mockResolvedValue(
      incidentResource({ assigneeId: 'user-1' }) as never
    );

    await expect(
      authorizeIncidentEscalation({ actorId: 'user-1', incidentId: 'inc-1' })
    ).resolves.toBeUndefined();
  });

  it('lets a service team member escalate a team incident', async () => {
    mocks.resolveUserActor.mockResolvedValue(actor({ teamIds: ['team-1'] }));
    vi.mocked(prisma.incident.findUnique).mockResolvedValue(
      incidentResource({ service: { teamId: 'team-1' } }) as never
    );

    await expect(
      authorizeIncidentEscalation({ actorId: 'user-1', incidentId: 'inc-1' })
    ).resolves.toBeUndefined();
  });

  it('never lets an auditor escalate, even when assigned', async () => {
    mocks.resolveUserActor.mockResolvedValue(actor({ role: 'AUDITOR', teamIds: ['team-1'] }));
    vi.mocked(prisma.incident.findUnique).mockResolvedValue(
      incidentResource({ assigneeId: 'user-1', service: { teamId: 'team-1' } }) as never
    );

    await expect(
      authorizeIncidentEscalation({ actorId: 'user-1', incidentId: 'inc-1' })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it('refuses an unrelated user', async () => {
    await expect(
      authorizeIncidentEscalation({ actorId: 'user-1', incidentId: 'inc-1' })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it('refuses a user whose account is no longer active', async () => {
    mocks.resolveUserActor.mockResolvedValue(
      actor({ role: 'RESPONDER', status: 'DISABLED', teamIds: ['team-1'] })
    );

    await expect(
      authorizeIncidentEscalation({ actorId: 'user-1', incidentId: 'inc-1' })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it('refuses an actor that cannot be resolved', async () => {
    mocks.resolveUserActor.mockResolvedValue(null);

    await expect(
      authorizeIncidentEscalation({ actorId: 'ghost', incidentId: 'inc-1' })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it('refuses without revealing whether the incident exists', async () => {
    vi.mocked(prisma.incident.findUnique).mockResolvedValue(null as never);
    mocks.resolveUserActor.mockResolvedValue(actor({ role: 'ADMIN' }));

    const missing = await authorizeIncidentEscalation({
      actorId: 'user-1',
      incidentId: 'nope',
    }).catch((error: Error) => error.message);

    vi.mocked(prisma.incident.findUnique).mockResolvedValue(incidentResource() as never);
    mocks.resolveUserActor.mockResolvedValue(actor());
    const forbidden = await authorizeIncidentEscalation({
      actorId: 'user-1',
      incidentId: 'inc-1',
    }).catch((error: Error) => error.message);

    expect(missing).toBe(forbidden);
  });
});

describe('requestIncidentEscalation', () => {
  const request = {
    incidentId: 'inc-1',
    actor: { userId: 'user-1', name: 'Dana' },
    source: 'SLACK' as const,
  };

  it('authorizes, audits, and then escalates', async () => {
    mocks.resolveUserActor.mockResolvedValue(actor({ role: 'RESPONDER' }));
    vi.mocked(prisma.incident.findUnique)
      .mockResolvedValueOnce(incidentResource() as never)
      .mockResolvedValueOnce({ status: 'OPEN' } as never);

    const result = await requestIncidentEscalation(request);

    expect(result).toEqual({
      requested: true,
      target: { type: 'NEXT_LEVEL' },
      execution: { outcome: 'STEP_EXECUTED', escalated: true },
    });
    expect(mocks.emitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'incident.escalation.requested',
        target: { type: 'INCIDENT', id: 'inc-1' },
        actor: expect.objectContaining({ type: 'USER', id: 'user-1' }),
      })
    );
    expect(prisma.incidentEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'ESCALATED',
          message: 'Manual escalation requested by Dana via SLACK',
        }),
      })
    );
    // The engine is asked to advance the incident's current escalation, never a
    // caller-supplied generation.
    expect(mocks.executeEscalation).toHaveBeenCalledWith('inc-1', 0, {
      generation: 0,
      immediate: true,
    });
  });

  it('fences retry after an escalation effect at the original generation and step', async () => {
    mocks.resolveUserActor.mockResolvedValue(actor({ role: 'RESPONDER' }));
    vi.mocked(prisma.incident.findUnique)
      .mockResolvedValueOnce(incidentResource() as never)
      .mockResolvedValueOnce({
        status: 'OPEN',
        escalationGeneration: 4,
        currentEscalationStep: 2,
      } as never)
      .mockResolvedValueOnce(incidentResource() as never)
      .mockResolvedValueOnce({
        status: 'OPEN',
        escalationGeneration: 4,
        currentEscalationStep: 3,
      } as never);
    const { Prisma } = await import('@prisma/client');
    const duplicate = new Prisma.PrismaClientKnownRequestError('duplicate', {
      code: 'P2002',
      clientVersion: '5.22.0',
    });
    vi.mocked(prisma.backgroundJob.create)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(duplicate);
    // First request: no receipt yet. Retry: the record exists without a result (the effect
    // ran but the result was not saved), both for the up-front lookup and after the conflict.
    vi.mocked(prisma.backgroundJob.findUnique)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({
        payload: {
          task: 'MANUAL_ESCALATION_IDEMPOTENCY',
          incidentId: 'inc-1',
          actorId: 'user-1',
          source: 'SLACK',
          requestId: 'intent-1',
          principalId: 'chatops:user-1',
          generation: 4,
          stepIndex: 2,
        },
      } as never);
    const input = { ...request, idempotency: { key: 'intent-1', principalId: 'chatops:user-1' } };

    await requestIncidentEscalation(input);
    await requestIncidentEscalation(input);

    expect(prisma.incidentEvent.create).toHaveBeenCalledTimes(1);
    expect(mocks.emitAuditEvent).toHaveBeenCalledTimes(1);
    expect(mocks.executeEscalation).toHaveBeenNthCalledWith(1, 'inc-1', 2, {
      generation: 4,
      immediate: true,
    });
    expect(mocks.executeEscalation).toHaveBeenNthCalledWith(2, 'inc-1', 2, {
      generation: 4,
      immediate: true,
    });
  });

  it('rejects a key reused for another incident with a typed conflict, paging nobody', async () => {
    mocks.resolveUserActor.mockResolvedValue(actor({ role: 'RESPONDER' }));
    vi.mocked(prisma.incident.findUnique)
      .mockResolvedValueOnce(incidentResource() as never)
      .mockResolvedValueOnce({ status: 'OPEN' } as never);
    const { Prisma } = await import('@prisma/client');
    vi.mocked(prisma.backgroundJob.create).mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: '5.22.0',
      })
    );
    vi.mocked(prisma.backgroundJob.findUnique).mockResolvedValueOnce({
      payload: { incidentId: 'inc-2', actorId: 'user-1', source: 'SLACK' },
    } as never);

    await expect(
      requestIncidentEscalation({
        ...request,
        idempotency: { key: 'intent-1', principalId: 'chatops:user-1' },
      })
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
    expect(mocks.executeEscalation).not.toHaveBeenCalled();
  });

  it('never reaches the engine for an unauthorized actor', async () => {
    await expect(requestIncidentEscalation(request)).rejects.toBeInstanceOf(AuthorizationError);

    expect(mocks.executeEscalation).not.toHaveBeenCalled();
    expect(mocks.emitAuditEvent).not.toHaveBeenCalled();
    expect(prisma.incidentEvent.create).not.toHaveBeenCalled();
  });

  it.each(['RESOLVED', 'SNOOZED', 'SUPPRESSED'])(
    'refuses to page a new tier for a %s incident',
    async status => {
      mocks.resolveUserActor.mockResolvedValue(actor({ role: 'RESPONDER' }));
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        .mockResolvedValueOnce({ status } as never);

      await expect(requestIncidentEscalation(request)).resolves.toEqual({
        requested: false,
        reason: 'INCIDENT_NOT_ESCALATABLE',
      });
      expect(mocks.executeEscalation).not.toHaveBeenCalled();
    }
  );

  it('audits a REST or MCP request as an API change attributed to its credential', async () => {
    mocks.resolveUserActor.mockResolvedValue(actor({ role: 'RESPONDER' }));
    vi.mocked(prisma.incident.findUnique)
      .mockResolvedValueOnce(incidentResource() as never)
      .mockResolvedValueOnce({ status: 'OPEN' } as never);

    await requestIncidentEscalation({ ...request, source: 'REST_API', credentialId: 'grant-1' });

    expect(mocks.emitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'API',
        metadata: {
          source: 'REST_API',
          target: { type: 'NEXT_LEVEL' },
          apiGateway: 'api_v2',
          apiClientId: 'grant-1',
        },
      })
    );
  });

  it('still escalates when the audit write fails', async () => {
    mocks.resolveUserActor.mockResolvedValue(actor({ role: 'RESPONDER' }));
    vi.mocked(prisma.incident.findUnique)
      .mockResolvedValueOnce(incidentResource() as never)
      .mockResolvedValueOnce({ status: 'OPEN' } as never);
    mocks.emitAuditEvent.mockRejectedValue(new Error('audit unavailable'));

    const result = await requestIncidentEscalation(request);

    expect(result).toMatchObject({ requested: true });
    expect(mocks.executeEscalation).toHaveBeenCalled();
  });

  describe('targets', () => {
    beforeEach(() => {
      mocks.resolveUserActor.mockResolvedValue(actor({ role: 'RESPONDER' }));
      // Earlier tests leave queued one-shot values behind; each case here sets its own.
      vi.mocked(prisma.incident.findUnique).mockReset();
      vi.mocked(prisma.backgroundJob.findUnique)
        .mockReset()
        .mockResolvedValue(null as never);
      vi.mocked(prisma.backgroundJob.create)
        .mockReset()
        .mockResolvedValue({} as never);
    });

    it('withdraws an acknowledgement, then fires the pending level at the new generation', async () => {
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        // Acknowledging clears the cursor; the run's step attempts say level 1 (index 0) was paged.
        .mockResolvedValueOnce({
          status: 'ACKNOWLEDGED',
          escalationGeneration: 3,
          currentEscalationStep: null,
        } as never)
        .mockResolvedValueOnce({ serviceId: 'svc' } as never)
        .mockResolvedValueOnce({
          status: 'OPEN',
          escalationGeneration: 4,
          currentEscalationStep: 1,
        } as never);
      mocks.resolveIncidentResponderRouting.mockResolvedValue({
        type: 'DEFAULT_POLICY',
        policy: { id: 'pol-1', revision: 4, steps: [{}, {}, {}] },
      });
      vi.mocked(prisma.escalationStepAttempt.findFirst).mockResolvedValueOnce({
        stepIndex: 0,
        policyId: 'pol-1',
        policyRevision: 4,
      } as never);
      mocks.executeIncidentLifecycleCommand.mockResolvedValue({ changed: true });

      const result = await requestIncidentEscalation(request);

      expect(prisma.escalationStepAttempt.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { incidentId: 'inc-1', generation: 3, outcome: { not: 'SCHEDULED' } },
        })
      );
      expect(mocks.executeIncidentLifecycleCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          command: 'UNACKNOWLEDGE',
          expectedStatus: 'ACKNOWLEDGED',
          source: 'CHATOPS',
          resume: { step: 1, generation: 3, policyId: 'pol-1', policyRevision: 4 },
        })
      );
      expect(mocks.executeEscalation).toHaveBeenCalledWith('inc-1', 1, {
        generation: 4,
        immediate: true,
      });
      expect(result).toMatchObject({ requested: true, unacknowledged: true });
      expect(mocks.emitAuditEvent).toHaveBeenCalledTimes(1);
    });

    it('restarts at level 1 when the policy changed since the last page', async () => {
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        .mockResolvedValueOnce({ status: 'ACKNOWLEDGED', currentEscalationStep: null } as never)
        .mockResolvedValueOnce({ serviceId: 'svc' } as never)
        .mockResolvedValueOnce({
          status: 'OPEN',
          escalationGeneration: 1,
          currentEscalationStep: 0,
        } as never);
      // Level 1 was deleted after it paged: index 0 now names the old level 2.
      mocks.resolveIncidentResponderRouting.mockResolvedValue({
        type: 'DEFAULT_POLICY',
        policy: { id: 'pol-1', revision: 5, steps: [{}] },
      });
      vi.mocked(prisma.escalationStepAttempt.findFirst).mockResolvedValueOnce({
        stepIndex: 0,
        policyId: 'pol-1',
        policyRevision: 4,
      } as never);
      mocks.executeIncidentLifecycleCommand.mockResolvedValue({ changed: true });

      const result = await requestIncidentEscalation(request);

      expect(mocks.executeIncidentLifecycleCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          command: 'UNACKNOWLEDGE',
          resume: { step: 0, generation: 0, policyId: 'pol-1', policyRevision: 5 },
        })
      );
      expect(mocks.executeEscalation).toHaveBeenCalledWith('inc-1', 0, {
        generation: 1,
        immediate: true,
      });
      expect(result).toMatchObject({ requested: true, unacknowledged: true });
    });

    it('keeps the acknowledgement when the policy has no level left', async () => {
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        .mockResolvedValueOnce({ status: 'ACKNOWLEDGED', currentEscalationStep: null } as never)
        .mockResolvedValueOnce({ serviceId: 'svc' } as never);
      vi.mocked(prisma.escalationStepAttempt.findFirst).mockResolvedValueOnce({
        stepIndex: 1,
      } as never);
      mocks.resolveIncidentResponderRouting.mockResolvedValue({
        type: 'DEFAULT_POLICY',
        policy: { steps: [{}, {}] },
      });

      const result = await requestIncidentEscalation(request);

      expect(result).toMatchObject({ requested: true, execution: { outcome: 'COMPLETED' } });
      expect(mocks.executeIncidentLifecycleCommand).not.toHaveBeenCalled();
      expect(mocks.executeEscalation).not.toHaveBeenCalled();
    });

    it('pages a team without the engine, audits once and dedupes a double press', async () => {
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        .mockResolvedValueOnce({ status: 'ACKNOWLEDGED' } as never);
      mocks.resolveResponderPageTarget.mockResolvedValue({ userIds: ['u2'], targetName: 'DB' });
      mocks.pageIncidentResponders.mockResolvedValue({
        outcome: 'STEP_EXECUTED',
        escalated: true,
        targetName: 'DB',
        targetCount: 1,
      });

      const target = { type: 'TEAM' as const, teamId: 'team-1' };
      const result = await requestIncidentEscalation({ ...request, target });

      expect(result).toMatchObject({ requested: true, target, execution: { escalated: true } });
      expect(mocks.executeEscalation).not.toHaveBeenCalled();
      // Slack carries no key: one is derived so the receipt and the pages dedupe a double press.
      const receipt = vi.mocked(prisma.backgroundJob.create).mock.calls[0]?.[0] as {
        data: { id: string; payload: Record<string, unknown> };
      };
      expect(receipt.data.id).toMatch(/^idem:manual-escalation:user-1:/);
      expect(receipt.data.payload.target).toEqual(target);
      expect(mocks.pageIncidentResponders).toHaveBeenCalledWith(
        expect.objectContaining({
          // The person and the key digest (the receipt id's tail), never the credential id.
          eventKey: `RESPONDER_PAGE:inc-1:user-1:${receipt.data.id.split(':').at(-1)}`,
        })
      );
      expect(mocks.emitAuditEvent).toHaveBeenCalledTimes(1);
      // The page writes its own timeline entry naming who was paged.
      expect(prisma.incidentEvent.create).not.toHaveBeenCalled();
    });

    it('refuses to page responders for a resolved incident', async () => {
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        .mockResolvedValueOnce({ status: 'RESOLVED' } as never);

      await expect(
        requestIncidentEscalation({ ...request, target: { type: 'USER', userId: 'u2' } })
      ).resolves.toEqual({ requested: false, reason: 'INCIDENT_NOT_ESCALATABLE' });
      expect(mocks.pageIncidentResponders).not.toHaveBeenCalled();
    });

    it('lets an assignee escalate to the next level but not page a chosen team (needs incident.manage)', async () => {
      // A team-scoped USER who owns the incident: incident.escalate yes, incident.manage no.
      mocks.resolveUserActor.mockResolvedValue(actor());
      vi.mocked(prisma.incident.findUnique).mockResolvedValue(
        incidentResource({ assigneeId: 'user-1' }) as never
      );
      await expect(
        requestIncidentEscalation({ ...request, target: { type: 'TEAM', teamId: 'team-1' } })
      ).rejects.toThrow(/needs permission to manage this incident/);
      await expect(
        requestIncidentEscalation({ ...request, target: { type: 'POLICY', policyId: 'p-2' } })
      ).rejects.toBeInstanceOf(AuthorizationError);
      expect(mocks.pageIncidentResponders).not.toHaveBeenCalled();
      expect(mocks.switchIncidentEscalationPolicy).not.toHaveBeenCalled();
      await expect(
        escalationTargetAccess({ actorId: 'user-1', incidentId: 'inc-1' })
      ).resolves.toEqual({ manage: false, policies: false });
    });

    it('refuses a policy switch to someone who cannot read escalation policies', async () => {
      mocks.resolveUserActor.mockResolvedValue(
        actor({ role: 'RESPONDER', capabilities: new Set(['operations.manage']) })
      );
      vi.mocked(prisma.incident.findUnique).mockResolvedValue(incidentResource() as never);
      await expect(
        requestIncidentEscalation({ ...request, target: { type: 'POLICY', policyId: 'p-2' } })
      ).rejects.toThrow(/view escalation policies/);
      await expect(
        escalationTargetAccess({ actorId: 'user-1', incidentId: 'inc-1' })
      ).resolves.toEqual({ manage: true, policies: false });
    });

    it('does not page twice when a concurrent request with the same key holds the receipt', async () => {
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        .mockResolvedValueOnce({ status: 'OPEN' } as never);
      const target = { type: 'USER' as const, userId: 'u2' };
      const inFlight = { incidentId: 'inc-1', actorId: 'user-1', source: 'SLACK', target };
      // No receipt at the replay check; the twin creates it first; no result saved yet.
      vi.mocked(prisma.backgroundJob.findUnique)
        .mockResolvedValueOnce(null as never)
        .mockResolvedValueOnce(null as never)
        .mockResolvedValueOnce({ payload: inFlight } as never);
      const { Prisma } = await import('@prisma/client');
      vi.mocked(prisma.backgroundJob.create).mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x' })
      );
      mocks.resolveResponderPageTarget.mockResolvedValue({ userIds: ['u2'], targetName: 'Bob' });

      const result = await requestIncidentEscalation({
        ...request,
        target,
        idempotency: { key: 'k-twin', principalId: 'user-1' },
      });
      expect(result).toMatchObject({ requested: true, execution: { outcome: 'ALREADY_CLAIMED' } });
      expect(mocks.pageIncidentResponders).not.toHaveBeenCalled();
    });

    it('stops one person paging past the per-person limit', async () => {
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        .mockResolvedValueOnce({ status: 'OPEN' } as never);
      mocks.checkRateLimit.mockResolvedValueOnce({
        allowed: false,
        remaining: 0,
        resetAt: 0,
        count: 21,
      });
      mocks.resolveResponderPageTarget.mockResolvedValue({ userIds: ['u2'], targetName: 'Bob' });
      await expect(
        requestIncidentEscalation({ ...request, target: { type: 'USER', userId: 'u2' } })
      ).rejects.toMatchObject({ code: 'RATE_LIMIT_EXCEEDED' });
      expect(mocks.checkRateLimit).toHaveBeenCalledWith(
        'escalation:responder-page:user-1',
        20,
        10 * 60_000
      );
      expect(mocks.pageIncidentResponders).not.toHaveBeenCalled();
    });

    it('replays a saved result for the same key and refuses the key for another target', async () => {
      vi.mocked(prisma.incident.findUnique).mockResolvedValue({ status: 'OPEN' } as never);
      vi.mocked(prisma.incident.findUnique).mockResolvedValueOnce(incidentResource() as never);
      vi.mocked(prisma.backgroundJob.findUnique).mockResolvedValue({
        payload: {
          incidentId: 'inc-1',
          actorId: 'user-1',
          source: 'SLACK',
          target: { type: 'USER', userId: 'u2' },
          result: { outcome: 'STEP_EXECUTED', escalated: true },
        },
      } as never);
      const idempotency = { key: 'k-1', principalId: 'user-1' };

      await expect(
        requestIncidentEscalation({
          ...request,
          idempotency,
          target: { type: 'USER', userId: 'u2' },
        })
      ).resolves.toMatchObject({ replayed: true });

      vi.mocked(prisma.incident.findUnique).mockResolvedValueOnce(incidentResource() as never);
      await expect(
        requestIncidentEscalation({
          ...request,
          idempotency,
          target: { type: 'USER', userId: 'u3' },
        })
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
      expect(mocks.pageIncidentResponders).not.toHaveBeenCalled();
    });

    it('releases the receipt when a page fails, so a retry with the same key pages', async () => {
      vi.mocked(prisma.incident.findUnique).mockResolvedValue({ status: 'OPEN' } as never);
      vi.mocked(prisma.incident.findUnique).mockResolvedValueOnce(incidentResource() as never);
      vi.mocked(prisma.backgroundJob.delete).mockResolvedValue({} as never);
      mocks.resolveResponderPageTarget.mockResolvedValue({ userIds: ['u2'], targetName: 'Bob' });
      mocks.pageIncidentResponders.mockRejectedValueOnce(new Error('provider down'));
      const paging = {
        ...request,
        idempotency: { key: 'k-retry', principalId: 'user-1' },
        target: { type: 'USER' as const, userId: 'u2' },
      };

      await expect(requestIncidentEscalation(paging)).rejects.toThrow('provider down');
      const receiptId = (
        vi.mocked(prisma.backgroundJob.create).mock.calls[0]?.[0] as { data: { id: string } }
      ).data.id;
      expect(prisma.backgroundJob.delete).toHaveBeenCalledWith({ where: { id: receiptId } });

      mocks.pageIncidentResponders.mockResolvedValueOnce({
        outcome: 'STEP_EXECUTED',
        escalated: true,
        targetName: 'Bob',
      });
      vi.mocked(prisma.incident.findUnique).mockResolvedValueOnce(incidentResource() as never);
      await expect(requestIncidentEscalation(paging)).resolves.toMatchObject({
        requested: true,
        execution: { escalated: true },
      });
      expect(mocks.pageIncidentResponders).toHaveBeenCalledTimes(2);
    });

    it('releases the receipt when a policy switch fails', async () => {
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        .mockResolvedValueOnce({ status: 'OPEN' } as never);
      vi.mocked(prisma.backgroundJob.delete).mockResolvedValue({} as never);
      mocks.switchIncidentEscalationPolicy.mockRejectedValueOnce(new Error('serialization'));

      await expect(
        requestIncidentEscalation({
          ...request,
          idempotency: { key: 'k-switch', principalId: 'user-1' },
          target: { type: 'POLICY', policyId: 'pol-1' },
        })
      ).rejects.toThrow('serialization');
      expect(prisma.backgroundJob.delete).toHaveBeenCalledTimes(1);
    });

    it('counts a policy switch against the per-person page limit', async () => {
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        .mockResolvedValueOnce({ status: 'OPEN' } as never);
      mocks.checkRateLimit.mockResolvedValueOnce({
        allowed: false,
        remaining: 0,
        resetAt: 0,
        count: 21,
      });
      await expect(
        requestIncidentEscalation({ ...request, target: { type: 'POLICY', policyId: 'pol-1' } })
      ).rejects.toMatchObject({ code: 'RATE_LIMIT_EXCEEDED' });
      expect(mocks.switchIncidentEscalationPolicy).not.toHaveBeenCalled();
    });

    it('switches policy and skips the audit for a no-op switch', async () => {
      vi.mocked(prisma.incident.findUnique)
        .mockResolvedValueOnce(incidentResource() as never)
        .mockResolvedValueOnce({ status: 'OPEN' } as never);
      mocks.switchIncidentEscalationPolicy.mockResolvedValue({
        noop: true,
        execution: { outcome: 'STEP_SCHEDULED', escalated: false, targetName: 'P' },
      });

      const result = await requestIncidentEscalation({
        ...request,
        target: { type: 'POLICY', policyId: 'pol-1' },
      });

      expect(result).toMatchObject({ requested: true, noop: true });
      expect(mocks.emitAuditEvent).not.toHaveBeenCalled();
    });
  });
});
