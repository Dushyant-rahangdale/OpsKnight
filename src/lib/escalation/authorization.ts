/**
 * Authorization for human-triggered escalation.
 *
 * Background workers are internal trusted actors and never come through here:
 * a job that the engine created for a generation it owns has already been
 * authorized by whatever created the incident. This module exists for the other
 * direction — a person pressing "escalate" in Slack, the web UI, mobile, or the
 * API — where the actor is untrusted input and the incident is a resource that
 * actor may have no relationship to at all.
 */
import prisma from '../prisma';
import { logger } from '../logger';
import { emitAuditEvent } from '../audit';
import { AuthorizationError, CAPABILITIES } from '../authorization';
import { resolveUserActor } from '../authorization-actors';
import { AUTHORIZATION_ACTIONS, authorize } from '../authorization-policy';
import { isPagedForIncident } from '../access/incident-relations';
import { executeEscalation } from './index';
import type { EscalationExecutionResult } from './types';
import { createHash } from 'node:crypto';
import type { IdempotencyContext } from '@/lib/idempotency';
import { AppError } from '@/lib/errors';
import { Prisma } from '@prisma/client';
import { withActorIncidentRoles } from '@/lib/incidents/role-relations';
import {
  NEXT_LEVEL,
  manualEscalationTargetId,
  type ManualEscalationResult,
  type ManualEscalationTarget,
} from './manual-target';

export type ManualEscalationSource = 'WEB' | 'MOBILE' | 'REST_API' | 'SLACK' | 'MICROSOFT_TEAMS';

export interface ManualEscalationActor {
  /** The OpsKnight user id, already resolved from the transport's identity. */
  userId: string;
  /** Display name for the audit trail, when the transport knows a better one. */
  name?: string | null;
}

export type { ManualEscalationResult, ManualEscalationTarget } from './manual-target';

/**
 * Confirms an actor may escalate a specific incident.
 *
 * Throws `AuthorizationError` rather than returning a boolean, so a caller
 * cannot forget to check the result. The message is deliberately identical for
 * "not allowed" and "not in your scope": telling an unauthorized caller which
 * incidents exist is itself a leak.
 */
export async function authorizeIncidentEscalation(input: {
  actorId: string;
  incidentId: string;
  /**
   * Paging a chosen person, team or schedule, or switching the policy, adds people to the incident
   * (they follow it) or reroutes it, so it needs incident.manage, not just incident.escalate.
   */
  manage?: boolean;
}): Promise<void> {
  const denied = input.manage
    ? 'Paging a chosen person, team or schedule, or switching the escalation policy, needs permission to manage this incident.'
    : 'You do not have permission to escalate this incident.';
  const action = input.manage
    ? AUTHORIZATION_ACTIONS.INCIDENT_MANAGE
    : AUTHORIZATION_ACTIONS.INCIDENT_ESCALATE;

  const [actor, incident] = await Promise.all([
    resolveUserActor(input.actorId),
    prisma.incident.findUnique({
      where: { id: input.incidentId },
      select: {
        assigneeId: true,
        teamId: true,
        visibility: true,
        serviceId: true,
        service: { select: { teamId: true } },
        watchers: { select: { userId: true } },
      },
    }),
  ]);

  // An actor that cannot be resolved, or is not ACTIVE, is refused by the
  // policy engine below; both are reported the same way.
  if (!actor || !incident) {
    throw new AuthorizationError(denied, CAPABILITIES.OPERATIONS_MANAGE);
  }

  const resource = {
    type: 'incident' as const,
    id: input.incidentId,
    assigneeId: incident.assigneeId,
    assignedTeamId: incident.teamId,
    serviceTeamId: incident.service?.teamId ?? null,
    visibility: incident.visibility,
    watcherIds: incident.watchers.map(watcher => watcher.userId),
  };
  const withRoles = await withActorIncidentRoles(actor, action, resource);
  let decision = authorize({ actor, action, resource: withRoles });
  // Whoever this incident pages may escalate it too.
  if (
    !decision.allowed &&
    decision.reason === 'RESOURCE_OUT_OF_SCOPE' &&
    (await isPagedForIncident(actor, { id: input.incidentId, serviceId: incident.serviceId }))
  ) {
    decision = authorize({ actor, action, resource: { ...withRoles, onCallUserIds: [actor.id] } });
  }

  if (!decision.allowed) {
    logger.warn('escalation.manual.denied', {
      incidentId: input.incidentId,
      actorId: input.actorId,
      reason: decision.reason,
      manage: input.manage === true,
    });
    throw new AuthorizationError(denied, decision.requiredCapability);
  }
}

/**
 * Authorizes one escalation choice: NEXT_LEVEL needs incident.escalate; any other target needs
 * incident.manage on the incident and, for a policy switch, read access to escalation policies.
 * Throws `AuthorizationError`.
 */
export async function authorizeEscalationTarget(input: {
  actorId: string;
  incidentId: string;
  target: ManualEscalationTarget;
}): Promise<void> {
  await authorizeIncidentEscalation({
    actorId: input.actorId,
    incidentId: input.incidentId,
    manage: input.target.type !== 'NEXT_LEVEL',
  });
  if (input.target.type !== 'POLICY') return;
  const actor = await resolveUserActor(input.actorId);
  const decision = actor
    ? authorize({ actor, action: AUTHORIZATION_ACTIONS.ESCALATION_POLICY_READ })
    : null;
  if (!decision?.allowed)
    throw new AuthorizationError(
      'You do not have permission to view escalation policies, so you cannot switch to one.',
      decision?.requiredCapability ?? CAPABILITIES.POLICY_READ_ALL
    );
}

/** Which Escalate choices this actor gets: NEXT_LEVEL for anyone who may escalate; `manage` unlocks pages; `policies` the switch. */
export async function escalationTargetAccess(input: {
  actorId: string;
  incidentId: string;
}): Promise<{ manage: boolean; policies: boolean }> {
  const manage = await authorizeIncidentEscalation({ ...input, manage: true }).then(
    () => true,
    error => {
      if (error instanceof AuthorizationError) return false;
      throw error;
    }
  );
  if (!manage) return { manage, policies: false };
  const actor = await resolveUserActor(input.actorId);
  const policies =
    !!actor && authorize({ actor, action: AUTHORIZATION_ACTIONS.ESCALATION_POLICY_READ }).allowed;
  return { manage, policies };
}

/** Per-person ceiling on hand-made pages (person, team, schedule): stops one account flooding pagers. */
const RESPONDER_PAGE_LIMIT = 20;
const RESPONDER_PAGE_WINDOW_MS = 10 * 60_000;

async function assertResponderPageRate(actorId: string): Promise<void> {
  const { checkRateLimit } = await import('@/lib/rate-limit');
  const limit = await checkRateLimit(
    `escalation:responder-page:${actorId}`,
    RESPONDER_PAGE_LIMIT,
    RESPONDER_PAGE_WINDOW_MS
  );
  // A broken counter store must not stop a real page in an incident.
  if (limit.allowed || limit.unavailable) return;
  throw new AppError({
    code: 'RATE_LIMIT_EXCEEDED',
    userMessage: `You have paged people ${RESPONDER_PAGE_LIMIT} times in 10 minutes. Wait a few minutes before paging again.`,
  });
}

/**
 * Runs the request that owns a fresh receipt. If it throws, the receipt is removed so a retry with the
 * same key runs again instead of reporting "in progress" forever; the error still reaches the caller.
 */
async function releaseReceiptOnFailure<T>(
  recordId: string | null,
  run: () => Promise<T>
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (recordId)
      await prisma.backgroundJob.delete({ where: { id: recordId } }).catch(releaseError => {
        logger.error('escalation.manual.receipt_release_failed', {
          recordId,
          error: releaseError instanceof Error ? releaseError.message : String(releaseError),
        });
      });
    throw error;
  }
}

/** A concurrent request with the same key is still running: report it instead of paging twice. */
const IN_PROGRESS: EscalationExecutionResult = {
  outcome: 'ALREADY_CLAIMED',
  escalated: false,
  reason: 'The same escalation request is already being processed.',
};

/**
 * The one entry point for human-requested escalation.
 *
 * Web, mobile, API, and Slack all go through this: it authorizes the actor
 * against the specific incident, records who asked, and only then hands over to
 * the engine. `executeEscalation()` is not for user-facing transports — it
 * trusts its caller and takes an internal generation.
 */
export async function requestIncidentEscalation(input: {
  incidentId: string;
  actor: ManualEscalationActor;
  source: ManualEscalationSource;
  /** Defaults to NEXT_LEVEL, the pending step of the incident's own policy. */
  target?: ManualEscalationTarget;
  idempotency?: IdempotencyContext;
  /** The REST credential (API key or MCP grant) that made the request, for the audit trail. */
  credentialId?: string;
}): Promise<ManualEscalationResult> {
  const target = input.target ?? NEXT_LEVEL;
  const request = { ...input, target };
  await authorizeEscalationTarget({
    actorId: input.actor.userId,
    incidentId: input.incidentId,
    target,
  });

  let incident = await prisma.incident.findUnique({
    where: { id: input.incidentId },
    select: { status: true, escalationGeneration: true, currentEscalationStep: true },
  });
  if (!incident) return { requested: false, reason: 'INCIDENT_NOT_FOUND' };

  // A retry of a request that already ran replays its result, even if the incident has since
  // been acknowledged or resolved; reusing the key for a different incident still conflicts.
  const receipt = await savedManualEscalation(request);
  if (receipt?.result)
    return { requested: true, target, execution: receipt.result, replayed: true };

  // Escalation only moves an incident that is still demanding a responder. Paging a new tier for
  // a resolved incident is noise, not urgency; snoozed or suppressed ones resume on their own.
  const nextLevel = target.type === 'NEXT_LEVEL';
  if (
    incident.status === 'RESOLVED' ||
    (nextLevel && incident.status !== 'OPEN' && incident.status !== 'ACKNOWLEDGED')
  ) {
    return { requested: false, reason: 'INCIDENT_NOT_ESCALATABLE' };
  }

  if (target.type === 'POLICY') {
    // A switch pages level 1 of the new policy, so it shares the hand-made page ceiling; a retry
    // of a request already received is not counted again.
    if (!receipt) await assertResponderPageRate(input.actor.userId);
    const planned = await planManualEscalation(request, cursorOf(incident));
    if (planned.result)
      return { requested: true, target, execution: planned.result, replayed: true };
    // A twin request with the same key is still running.
    if (!planned.created)
      return { requested: true, target, execution: IN_PROGRESS, replayed: true };
    const { switchIncidentEscalationPolicy } = await import('./policy-switch');
    const switched = await releaseReceiptOnFailure(planned.recordId, () =>
      switchIncidentEscalationPolicy({
        incidentId: input.incidentId,
        policyId: target.policyId,
        actor: input.actor,
      })
    );
    if (planned.created && !switched.noop)
      await recordManualEscalationRequest(request, { timeline: false });
    await saveManualEscalationResult(planned, switched.execution);
    logManualEscalation(request, switched.execution);
    return {
      requested: true,
      target,
      execution: switched.execution,
      noop: switched.noop || undefined,
    };
  }

  if (target.type !== 'NEXT_LEVEL') {
    const { pageIncidentResponders, resolveResponderPageTarget } = await import('./responder-page');
    const resolved = await resolveResponderPageTarget(target, input.actor.userId);
    // Chat buttons and slash commands carry no key; a double press within the same minute is
    // one page. shortcut: minute buckets can split a double press across a boundary, rare enough.
    const idempotency = input.idempotency ?? {
      key: `auto:${input.incidentId}:${target.type}:${manualEscalationTargetId(target)}:${Math.floor(Date.now() / 60_000)}`,
      principalId: input.actor.userId,
    };
    const paging = { ...request, idempotency };
    if (!(await savedManualEscalation(paging))) await assertResponderPageRate(input.actor.userId);
    const planned = await planManualEscalation(paging, cursorOf(incident));
    if (planned.result)
      return { requested: true, target, execution: planned.result, replayed: true };
    // Only the request that created the receipt pages: a concurrent twin would duplicate the
    // timeline entry and war-room invites.
    if (!planned.created)
      return { requested: true, target, execution: IN_PROGRESS, replayed: true };
    const execution = await releaseReceiptOnFailure(planned.recordId, () =>
      pageIncidentResponders({
        incidentId: input.incidentId,
        actor: input.actor,
        target,
        resolved,
        // Person + key digest, never the credential id: the delivery key is hashed downstream.
        eventKey: `RESPONDER_PAGE:${input.incidentId}:${input.actor.userId}:${manualEscalationRecord(idempotency).keyDigest}`,
      })
    );
    if (planned.created) await recordManualEscalationRequest(paging, { timeline: false });
    await saveManualEscalationResult(planned, execution);
    logManualEscalation(request, execution);
    return { requested: true, target, execution };
  }

  // An acknowledged incident escalates by withdrawing the acknowledgement (a new generation that
  // resumes the policy where it paused) and then firing that pending level now. When the policy
  // has no level left, the acknowledgement stays: there is nothing to hand the incident to.
  let unacknowledged = false;
  if (incident.status === 'ACKNOWLEDGED') {
    const next = await nextLevelAfterAck(input.incidentId, incident.escalationGeneration ?? 0);
    if ('exhausted' in next) return { requested: true, target, execution: next.exhausted };
    const { resume } = next;
    const actorLabel = input.actor.name?.trim() || 'a responder';
    const { executeIncidentLifecycleCommand } = await import('@/lib/incidents/lifecycle');
    const result = await executeIncidentLifecycleCommand({
      incidentId: input.incidentId,
      command: 'UNACKNOWLEDGE',
      source: lifecycleSourceFor(input.source),
      actor: { id: input.actor.userId, name: actorLabel },
      expectedStatus: 'ACKNOWLEDGED',
      resume,
      eventMessage: `Acknowledgement withdrawn by ${actorLabel} to escalate to the next level`,
    });
    unacknowledged = result.changed;
    incident = await prisma.incident.findUnique({
      where: { id: input.incidentId },
      select: { status: true, escalationGeneration: true, currentEscalationStep: true },
    });
    if (!incident) return { requested: false, reason: 'INCIDENT_NOT_FOUND' };
  }

  const planned = await planManualEscalation(request, cursorOf(incident));
  if (planned.result) return { requested: true, target, execution: planned.result, replayed: true };
  if (planned.created)
    await recordManualEscalationRequest(request, { timeline: true, unacknowledged });

  // A person is asking for the incident's *current* escalation to advance now,
  // so the pending step pages immediately instead of waiting out its delay.
  // The generation fences it: an acknowledgement that lands first supersedes this page.
  const execution = await executeEscalation(input.incidentId, planned.stepIndex, {
    generation: planned.generation,
    immediate: true,
  });
  const { refreshChatCardsAfterEscalation } = await import('./chat-card-refresh');
  await refreshChatCardsAfterEscalation(input.incidentId, execution);
  await saveManualEscalationResult(planned, execution);
  logManualEscalation(request, execution);

  return { requested: true, target, execution, ...(unacknowledged ? { unacknowledged } : {}) };
}

function cursorOf(incident: {
  escalationGeneration: number | null;
  currentEscalationStep: number | null;
}) {
  return {
    generation: incident.escalationGeneration ?? 0,
    stepIndex: incident.currentEscalationStep ?? 0,
  };
}

function lifecycleSourceFor(source: ManualEscalationSource) {
  return source === 'SLACK' || source === 'MICROSOFT_TEAMS' ? ('CHATOPS' as const) : source;
}

/**
 * The level an acknowledged incident escalates to: the one after the last level this run paged, or
 * the "nothing to escalate to" result. Acknowledging clears the step cursor (a DB trigger), so the
 * run's step attempts are the record of how far it got; none means level 1.
 */
async function nextLevelAfterAck(
  incidentId: string,
  generation: number
): Promise<
  | { resume: { step: number; generation: number; policyId: string; policyRevision: number } }
  | { exhausted: EscalationExecutionResult }
> {
  const row = await prisma.incident.findUnique({
    where: { id: incidentId },
    select: { serviceId: true },
  });
  if (!row)
    return {
      exhausted: { outcome: 'NO_INCIDENT', escalated: false, reason: 'Incident not found' },
    };
  const { resolveIncidentResponderRouting } = await import('./routing');
  const routing = await resolveIncidentResponderRouting(incidentId, row.serviceId);
  if (routing.type === 'NO_ESCALATION')
    return {
      exhausted: {
        outcome: 'RESPONDER_ROUTE_NONE',
        escalated: false,
        reason: 'Automation intentionally disables responder paging',
      },
    };
  const policy = routing.policy;
  const steps = policy?.steps.length ?? 0;
  if (!policy || steps === 0)
    return {
      exhausted: {
        outcome: 'NO_POLICY',
        escalated: false,
        reason: 'No escalation policy configured',
      },
    };
  const last = await prisma.escalationStepAttempt.findFirst({
    where: { incidentId, generation, outcome: { not: 'SCHEDULED' } },
    orderBy: { stepIndex: 'desc' },
    select: { stepIndex: true, policyId: true, policyRevision: true },
  });
  // A step index means nothing once the policy was edited or switched (the cursor remapper skips
  // acknowledged incidents, whose cursor is cleared), so then restart at level 1: re-paging a level
  // beats skipping one. Synthetic policies are revision 0, stored as null.
  const samePolicy =
    last?.policyId === policy.id && (last.policyRevision ?? 0) === (policy.revision ?? 0);
  const resumeStep = last && samePolicy ? last.stepIndex + 1 : 0;
  if (resumeStep >= steps)
    return {
      exhausted: {
        outcome: 'COMPLETED',
        escalated: false,
        reason: 'All escalation steps exhausted',
      },
    };
  // The lifecycle command re-checks generation and revision in its transaction: an edit landing in between
  // must not apply this index to the new step order.
  return {
    resume: {
      step: resumeStep,
      generation,
      policyId: policy.id,
      policyRevision: policy.revision ?? 0,
    },
  };
}

async function saveManualEscalationResult(
  planned: ManualEscalationPlan,
  execution: EscalationExecutionResult
): Promise<void> {
  if (!planned.recordId) return;
  await prisma.backgroundJob.updateMany({
    where: { id: planned.recordId },
    data: {
      payload: {
        ...planned.payload,
        result: JSON.parse(JSON.stringify(execution)),
      } as Prisma.InputJsonObject,
    },
  });
}

function logManualEscalation(
  input: {
    incidentId: string;
    actor: ManualEscalationActor;
    source: ManualEscalationSource;
    target: ManualEscalationTarget;
  },
  execution: EscalationExecutionResult
) {
  logger.info('escalation.manual.requested', {
    incidentId: input.incidentId,
    actorId: input.actor.userId,
    source: input.source,
    target: input.target.type,
    outcome: execution.outcome,
  });
}

type ManualEscalationRequest = {
  incidentId: string;
  actor: ManualEscalationActor;
  source: ManualEscalationSource;
  target: ManualEscalationTarget;
  idempotency?: IdempotencyContext;
  credentialId?: string;
};

type ManualEscalationPlan = {
  recordId: string | null;
  created: boolean;
  generation: number;
  stepIndex: number;
  payload: Record<string, unknown>;
  result: EscalationExecutionResult | null;
};

async function planManualEscalation(
  input: ManualEscalationRequest,
  cursor: { generation: number; stepIndex: number }
): Promise<ManualEscalationPlan> {
  if (!input.idempotency) {
    return { recordId: null, created: true, ...cursor, payload: {}, result: null };
  }
  const { key, principalId, recordId } = manualEscalationRecord(input.idempotency);
  const payload = {
    task: 'MANUAL_ESCALATION_IDEMPOTENCY',
    incidentId: input.incidentId,
    actorId: input.actor.userId,
    source: input.source,
    target: input.target,
    requestId: key,
    principalId,
    generation: cursor.generation,
    stepIndex: cursor.stepIndex,
  };
  try {
    await prisma.backgroundJob.create({
      data: {
        id: recordId,
        type: 'SCHEDULED_TASK',
        status: 'COMPLETED',
        scheduledAt: new Date(),
        completedAt: new Date(),
        maxAttempts: 1,
        payload,
      },
    });
    return { recordId, created: true, ...cursor, payload, result: null };
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
      throw error;
    const saved = await savedManualEscalation(input);
    if (!saved) throw conflictingEscalationKey();
    return {
      recordId,
      created: false,
      generation: Number(saved.payload.generation),
      stepIndex: Number(saved.payload.stepIndex),
      payload: saved.payload,
      result: saved.result,
    };
  }
}

function manualEscalationRecord(idempotency: IdempotencyContext) {
  const key = idempotency.key.trim();
  const principalId = idempotency.principalId.trim();
  if (!key || !principalId) throw new Error('Invalid escalation idempotency context');
  // The principal is an opaque credential or user id, kept readable; only the client-chosen key
  // is digested so the receipt id stays bounded however long the key is.
  const digest = createHash('sha256').update(key).digest('hex');
  return {
    key,
    principalId,
    keyDigest: digest,
    recordId: `idem:manual-escalation:${principalId}:${digest}`,
  };
}

const conflictingEscalationKey = () =>
  new AppError({
    code: 'IDEMPOTENCY_KEY_CONFLICT',
    userMessage: 'This Idempotency-Key was already used for a different escalation request.',
  });

/**
 * The stored request for this Idempotency-Key, or null when the key is new. A key already used
 * for a different incident, actor or source is a conflict.
 */
async function savedManualEscalation(
  input: ManualEscalationRequest
): Promise<{ payload: Record<string, unknown>; result: EscalationExecutionResult | null } | null> {
  if (!input.idempotency) return null;
  const { recordId } = manualEscalationRecord(input.idempotency);
  const existing = await prisma.backgroundJob.findUnique({
    where: { id: recordId },
    select: { payload: true },
  });
  const saved = existing?.payload as Record<string, unknown> | null | undefined;
  if (!saved) return null;
  if (
    saved.incidentId !== input.incidentId ||
    saved.actorId !== input.actor.userId ||
    saved.source !== input.source ||
    // Receipts written before targets existed were all NEXT_LEVEL.
    JSON.stringify(saved.target ?? NEXT_LEVEL) !== JSON.stringify(input.target)
  )
    throw conflictingEscalationKey();
  return {
    payload: saved,
    result: (saved.result as EscalationExecutionResult | undefined) ?? null,
  };
}

async function recordManualEscalationRequest(
  input: ManualEscalationRequest,
  options: { timeline: boolean; unacknowledged?: boolean }
): Promise<void> {
  const actorLabel = input.actor.name?.trim() || 'a responder';

  // Audit and timeline are recorded even if the engine then finds nothing to
  // do: the request itself is the auditable act.
  await Promise.all([
    emitAuditEvent({
      action: 'incident.escalation.requested',
      source:
        input.source === 'SLACK' || input.source === 'MICROSOFT_TEAMS'
          ? 'INTEGRATION'
          : input.source === 'REST_API'
            ? 'API'
            : 'UI',
      target: { type: 'INCIDENT', id: input.incidentId },
      actor: { type: 'USER', id: input.actor.userId, name: input.actor.name ?? null },
      // Attributed to the credential like every other REST v2 change (see logV2Audit); not
      // named apiKeyId, which the audit writer would redact.
      metadata: {
        source: input.source,
        target: input.target,
        ...(options.unacknowledged ? { unacknowledged: true } : {}),
        ...(input.credentialId ? { apiGateway: 'api_v2', apiClientId: input.credentialId } : {}),
      },
    }).catch(error => {
      logger.error('escalation.manual.audit_failed', {
        incidentId: input.incidentId,
        error: error instanceof Error ? error.message : String(error),
      });
    }),
    // Pages and policy switches write their own timeline entry, naming who was paged.
    options.timeline &&
      prisma.incidentEvent
        .create({
          data: {
            incidentId: input.incidentId,
            type: 'ESCALATED',
            message: `Manual escalation requested by ${actorLabel} via ${input.source}`,
          },
        })
        .catch(() => {
          // The audit log is the authoritative record; a timeline write failure
          // must not stop the page.
        }),
  ]);
}
