import 'server-only';
import { randomUUID } from 'node:crypto';
import type { NoiseControlMode, Prisma, PrePagingAction, PrePagingControl } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import type { IntelligenceActor } from '../settings/service';
import type { PrePagingDecisionResult } from './contract';

type Client = Prisma.TransactionClient | typeof prisma;

/** Reversals re-ingest the alert under this integration id, so the new incident pages normally. */
export const NOISE_CONTROL_REVERSAL_INTEGRATION_ID = 'noise-controls:ungroup';
/** How long an in-flight reversal lease remains exclusive before a retry may reclaim after a worker crash. */
export const REVERSAL_LEASE_MS = 15_000;

/**
 * Stores a decision next to the alert it was made for. Called by the ingestion hook's integrator inside
 * the ingestion transaction; one small insert, index-backed, nothing else. NONE decisions are not stored
 * (fail-open counts live in metrics), so a quiet service writes nothing.
 */
export async function recordPrePagingDecision(
  tx: Client,
  decision: PrePagingDecisionResult,
  context: { serviceId: string; alertId?: string | null; incidentId?: string | null }
): Promise<string | null> {
  if (decision.action === 'NONE' || !decision.control || decision.mode === 'OFF') return null;
  // A SHADOW decision changes nothing, so losing its audit row must never stop the alert from paging.
  // Inside a transaction a failed insert would abort it, so the insert runs under a savepoint.
  if (!decision.apply && !('$transaction' in tx)) {
    await tx.$executeRaw`SAVEPOINT noise_decision`;
    try {
      const id = await insertDecision(tx, decision, context);
      await tx.$executeRaw`RELEASE SAVEPOINT noise_decision`;
      return id;
    } catch (error) {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT noise_decision`;
      await tx.$executeRaw`RELEASE SAVEPOINT noise_decision`;
      logger.error('[NoiseControls] Shadow decision not recorded; the alert pages as usual', {
        serviceId: context.serviceId,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }
  return insertDecision(tx, decision, context);
}

async function insertDecision(
  tx: Client,
  decision: PrePagingDecisionResult,
  context: { serviceId: string; alertId?: string | null; incidentId?: string | null }
): Promise<string> {
  const row = await tx.prePagingDecision.create({
    data: {
      serviceId: context.serviceId,
      incidentId: context.incidentId ?? decision.targetIncidentId ?? null,
      alertId: context.alertId ?? null,
      control: decision.control! as PrePagingControl,
      action: decision.action as PrePagingAction,
      mode: decision.mode as NoiseControlMode,
      applied: decision.apply,
      sourceId: decision.sourceId,
      sourceName: decision.sourceName?.slice(0, 120) ?? null,
      reason: decision.reason.slice(0, 500),
      policyVersionId: decision.policyVersionId ?? null,
      evidence: {
        ...decision.evidence,
        ...(decision.urgency ? { urgency: decision.urgency } : {}),
        ...(decision.holdUntil ? { holdUntil: decision.holdUntil.toISOString() } : {}),
        ...(decision.transform ? { transform: decision.transform } : {}),
        policyRevision: decision.policyRevision,
        elapsedMs: decision.elapsedMs,
      } as unknown as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
  return row.id;
}

export interface PrePagingDecisionRow {
  id: string;
  serviceId: string;
  serviceName: string;
  incidentId: string | null;
  alertId: string | null;
  control: PrePagingControl;
  action: PrePagingAction;
  mode: NoiseControlMode;
  applied: boolean;
  sourceId: string | null;
  sourceName: string | null;
  reason: string;
  reversedAt: Date | null;
  createdAt: Date;
  /** The policy version the decision was evaluated against (null for decisions made before versioning). */
  policyVersionId: string | null;
  policyVersionNumber: number | null;
}

export async function listPrePagingDecisions(
  options: {
    serviceId?: string | null;
    limit?: number;
    control?: PrePagingControl;
    mode?: NoiseControlMode;
  } = {},
  client: Client = prisma
): Promise<PrePagingDecisionRow[]> {
  const rows = await client.prePagingDecision.findMany({
    where: {
      ...(options.serviceId ? { serviceId: options.serviceId } : {}),
      ...(options.control ? { control: options.control } : {}),
      ...(options.mode ? { mode: options.mode } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(options.limit ?? 50, 1), 200),
    select: {
      id: true,
      serviceId: true,
      service: { select: { name: true } },
      incidentId: true,
      alertId: true,
      control: true,
      action: true,
      mode: true,
      applied: true,
      sourceId: true,
      sourceName: true,
      reason: true,
      reversedAt: true,
      createdAt: true,
      policyVersionId: true,
    },
  });
  const versionIds = [
    ...new Set(rows.map(row => row.policyVersionId).filter((v): v is string => Boolean(v))),
  ];
  const versions = versionIds.length
    ? await client.noiseControlPolicyVersion.findMany({
        where: { id: { in: versionIds } },
        select: { id: true, versionNumber: true },
      })
    : [];
  const numbers = new Map(versions.map(version => [version.id, version.versionNumber]));
  return rows.map(({ service, ...row }) => ({
    ...row,
    serviceName: service.name,
    policyVersionNumber: row.policyVersionId ? (numbers.get(row.policyVersionId) ?? null) : null,
  }));
}

export type ReversalOutcome =
  | { outcome: 'reversed'; incidentId: string | null }
  | { outcome: 'already_reversed' }
  | { outcome: 'not_found' };

/**
 * Operator undo. The decision is marked reversed (which also counts as a false positive for readiness
 * and KPIs). When the decision actually kept an alert from paging and the alert is still there, the
 * alert is re-ingested through the normal event path under a reversal-scoped dedup key, so a fresh
 * incident is created and pages exactly like any other: "un-group and page" / "unsuppress and page".
 * Shadow decisions only record the review.
 */
export async function reversePrePagingDecision(
  id: string,
  actor: IntelligenceActor,
  options: { reingest?: boolean; now?: Date } = {}
): Promise<ReversalOutcome> {
  const decision = await prisma.prePagingDecision.findUnique({
    where: { id },
    select: {
      id: true,
      serviceId: true,
      alertId: true,
      action: true,
      applied: true,
      reversedAt: true,
      control: true,
      sourceName: true,
      evidence: true,
    },
  });
  if (!decision) return { outcome: 'not_found' };
  if (decision.reversedAt) return { outcome: 'already_reversed' };

  const recordReverseAudit = async () => {
    await logAudit({
      action: 'intelligence.noise.decision.reversed',
      entityType: 'SYSTEM_CONFIG',
      entityId: `prepaging-decision:${id}`,
      actorId: actor.actorId,
      source: actor.source,
      details: { control: decision.control, action: decision.action, applied: decision.applied },
    });
  };

  const finalizeCompletedReversal = async (
    leaseId: string | null,
    incidentId: string | null
  ): Promise<ReversalOutcome> => {
    const completedAt = options.now ?? new Date();
    const completionPayload = JSON.stringify({
      state: 'completed',
      ...(leaseId ? { leaseId } : {}),
      incidentId,
      completedAt: completedAt.toISOString(),
      actorId: actor.actorId,
    });
    const finalized = leaseId
      ? await prisma.$executeRaw`
          UPDATE "PrePagingDecision"
          SET "reversedAt" = ${completedAt},
              "reversedById" = ${actor.actorId},
              "evidence" = jsonb_set(
                COALESCE("evidence", '{}'::jsonb),
                '{reversal}',
                ${completionPayload}::jsonb,
                true
              )
          WHERE "id" = ${id}
            AND "reversedAt" IS NULL
            AND ("evidence"->'reversal'->>'state') = 'pending'
            AND ("evidence"->'reversal'->>'leaseId') = ${leaseId}
        `
      : await prisma.$executeRaw`
          UPDATE "PrePagingDecision"
          SET "reversedAt" = ${completedAt},
              "reversedById" = ${actor.actorId},
              "evidence" = jsonb_set(
                COALESCE("evidence", '{}'::jsonb),
                '{reversal}',
                ${completionPayload}::jsonb,
                true
              )
          WHERE "id" = ${id}
            AND "reversedAt" IS NULL
            AND (
              ("evidence"->'reversal'->>'state') IS NULL
              OR ("evidence"->'reversal'->>'state') <> 'pending'
              OR ("evidence"->'reversal'->>'expiresAt')::timestamptz <= ${completedAt}
            )
        `;
    if (finalized !== 1) {
      const latest = await prisma.prePagingDecision.findUnique({
        where: { id },
        select: { reversedAt: true },
      });
      if (!latest) return { outcome: 'not_found' };
      if (latest.reversedAt) return { outcome: 'already_reversed' };
      throw new AppError({
        code: 'PRECONDITION_FAILED',
        userMessage: 'Reversal was superseded by another worker. Check the reversal status.',
      });
    }
    await recordReverseAudit();
    return { outcome: 'reversed', incidentId };
  };

  const pagingWasPrevented =
    decision.applied &&
    ['SUPPRESS', 'APPEND', 'GROUP_CHILD', 'HOLD', 'DROP'].includes(decision.action) &&
    decision.alertId !== null &&
    options.reingest !== false;
  if (!pagingWasPrevented) {
    return finalizeCompletedReversal(null, null);
  }

  const alert = await prisma.alert.findUnique({
    where: { id: decision.alertId! },
    select: { payload: true, dedupKey: true, serviceId: true },
  });
  if (!alert) {
    return finalizeCompletedReversal(null, null);
  }
  const reversalDedupKey = `${alert.dedupKey ?? decision.id}:ungrouped:${decision.id}`;

  const now = options.now ?? new Date();
  const leaseId = randomUUID();
  const expiresAt = new Date(now.getTime() + REVERSAL_LEASE_MS);
  const leasePayload = JSON.stringify({
    state: 'pending',
    leaseId,
    actorId: actor.actorId,
    claimedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  });

  // Acquire an exclusive pending lease WITHOUT prematurely setting reversedAt: if this worker crashes
  // mid-replay, reversedAt stays null and either the already-created incident is linked or a retry reclaims.
  const claimed = await prisma.$executeRaw`
    UPDATE "PrePagingDecision"
    SET "evidence" = jsonb_set(
      COALESCE("evidence", '{}'::jsonb),
      '{reversal}',
      ${leasePayload}::jsonb,
      true
    )
    WHERE "id" = ${id}
      AND "reversedAt" IS NULL
      AND (
        ("evidence"->'reversal'->>'state') IS NULL
        OR ("evidence"->'reversal'->>'state') <> 'pending'
        OR (("evidence"->'reversal'->>'expiresAt')::timestamptz <= ${now})
      )
  `;
  if (claimed !== 1) {
    // Wait briefly if a sibling concurrent request is actively finishing the replay.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const latest = await prisma.prePagingDecision.findUnique({
        where: { id },
        select: { reversedAt: true, evidence: true },
      });
      if (!latest) return { outcome: 'not_found' };
      if (latest.reversedAt) return { outcome: 'already_reversed' };
      const rev =
        latest.evidence && typeof latest.evidence === 'object' && !Array.isArray(latest.evidence)
          ? (Reflect.get(latest.evidence, 'reversal') as { state?: string; expiresAt?: string } | undefined)
          : undefined;
      if (!rev || rev.state !== 'pending') break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const afterWait = await prisma.prePagingDecision.findUnique({
      where: { id },
      select: { reversedAt: true },
    });
    if (afterWait?.reversedAt) return { outcome: 'already_reversed' };
    const createdBySibling = await prisma.incident.findFirst({
      where: { serviceId: alert.serviceId, dedupKey: reversalDedupKey },
      select: { id: true },
    });
    if (createdBySibling) {
      return finalizeCompletedReversal(null, createdBySibling.id);
    }
    throw new AppError({
      code: 'PRECONDITION_FAILED',
      userMessage: 'Reversal is already in progress. Try reversing again in a few seconds.',
    });
  }

  const releasePendingLease = async () => {
    await prisma.$executeRaw`
      UPDATE "PrePagingDecision"
      SET "evidence" = COALESCE("evidence", '{}'::jsonb) - 'reversal'
      WHERE "id" = ${id}
        AND "reversedAt" IS NULL
        AND ("evidence"->'reversal'->>'leaseId') = ${leaseId}
    `.catch(() => undefined);
  };

  const existingReversal = await prisma.incident.findFirst({
    where: { serviceId: alert.serviceId, dedupKey: reversalDedupKey },
    select: { id: true },
  });
  if (existingReversal) {
    return finalizeCompletedReversal(leaseId, existingReversal.id);
  }

  const payload = (alert.payload ?? {}) as Record<string, unknown>;
  const severities = ['critical', 'error', 'warning', 'info'] as const;
  const severity = severities.find(level => level === payload.severity) ?? 'warning';
  let incidentId: string | null = null;
  try {
    const { processEvent } = await import('@/lib/events');
    const result = await processEvent(
      {
        event_action: 'trigger',
        dedup_key: reversalDedupKey,
        payload: {
          summary:
            typeof payload.summary === 'string'
              ? payload.summary
              : 'Alert released from noise control',
          source: typeof payload.source === 'string' ? payload.source : 'noise-controls',
          severity,
          custom_details: {
            ...(payload.custom_details && typeof payload.custom_details === 'object'
              ? (payload.custom_details as Record<string, unknown>)
              : {}),
            opsknight_noise_control_reversal: decision.id,
          },
        },
      },
      alert.serviceId,
      NOISE_CONTROL_REVERSAL_INTEGRATION_ID
    );
    incidentId =
      ('incident' in result && result.incident ? result.incident.id : null) ??
      (
        await prisma.incident.findFirst({
          where: { serviceId: alert.serviceId, dedupKey: reversalDedupKey },
          select: { id: true },
        })
      )?.id ??
      null;
  } catch (error) {
    const createdBeforeFailure = await prisma.incident
      .findFirst({
        where: { serviceId: alert.serviceId, dedupKey: reversalDedupKey },
        select: { id: true },
      })
      .catch(() => null);
    if (createdBeforeFailure) {
      incidentId = createdBeforeFailure.id;
    } else {
      // Release ONLY this caller's lease when replay failed before creating an incident.
      await releasePendingLease();
      if (error instanceof AppError) throw error;
      logger.warn('[Intelligence] Could not re-ingest a reversed noise decision', {
        decisionId: id,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new AppError({
        code: 'INTERNAL_ERROR',
        userMessage:
          'The decision could not be reversed because alert replay failed. Try reversing it again.',
      });
    }
  }
  if (!incidentId) {
    await releasePendingLease();
    throw new AppError({
      code: 'INTERNAL_ERROR',
      userMessage:
        'The decision could not be reversed because no incident was created. Try reversing it again.',
    });
  }
  return finalizeCompletedReversal(leaseId, incidentId);
}

/** Retention: decisions are operational history and age out with correlation data. */
export async function purgePrePagingDecisions(
  olderThan: Date,
  limit: number,
  client: Client = prisma
): Promise<number> {
  const rows = await client.prePagingDecision.findMany({
    where: { createdAt: { lt: olderThan } },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: { id: true },
  });
  if (!rows.length) return 0;
  const deleted = await client.prePagingDecision.deleteMany({
    where: { id: { in: rows.map(r => r.id) } },
  });
  return deleted.count;
}
