import 'server-only';

import type { IncidentStatus, Prisma } from '@prisma/client';

import { AppError } from '@/lib/errors';
import { runSerializableTransaction } from '@/lib/db-utils';
import {
  executeIdempotentOperation,
  type IdempotencyContext,
  type IdempotentExecution,
} from '@/lib/idempotency';
import {
  applyIncidentLifecycleCommand,
  type IncidentLifecycleResult,
  type IncidentLifecycleSource,
} from '@/lib/incidents/lifecycle';
import { assignIncidentDomainCommand, type AssignIncidentResult } from '@/lib/incidents/assignment';
import { MAX_REOPEN_REASON_LENGTH } from '@/lib/incidents/reopen-reason';

export interface ReopenIncidentInput {
  incidentId: string;
  /** Absent for a system reopen (a repeat alert within the service's auto-reopen window). */
  actor?: { id: string; name?: string };
  source: IncidentLifecycleSource;
  reason?: string | null;
  /** Optional new owner, set in the same transaction as the reopen. One of the two at most. */
  assigneeId?: string | null;
  teamId?: string | null;
  /** Defaults to RESOLVED: a reopen that raced another change fails instead of acting on it. */
  expectedStatus?: IncidentStatus;
  /** Replaces the timeline text (ChatOps names its channel); otherwise "Incident reopened by X: reason". */
  eventMessage?: string;
}

export function normalizeReopenReason(reason: string | null | undefined): string | undefined {
  const trimmed = reason?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_REOPEN_REASON_LENGTH)
    throw new AppError({
      code: 'INCIDENT_INVALID_ARGUMENT',
      userMessage: `Reopen reason must be ${MAX_REOPEN_REASON_LENGTH} characters or fewer.`,
    });
  return trimmed;
}

export interface ReopenIncidentResult extends IncidentLifecycleResult {
  assignment: AssignIncidentResult | null;
}

/**
 * The one reopen command every surface calls (web, mobile, bulk, REST v2/MCP, Slack, Teams, Squire).
 * Authorization belongs to the caller, inside the same transaction. A second reopen of an incident that
 * is already OPEN is a no-op (`changed: false`) and never reassigns; one that finds it acknowledged,
 * snoozed or suppressed in between gets INCIDENT_TRANSITION_CONFLICT.
 */
export async function applyIncidentReopen(
  tx: Prisma.TransactionClient,
  input: ReopenIncidentInput
): Promise<ReopenIncidentResult> {
  const reason = normalizeReopenReason(input.reason);
  const assigneeId = input.assigneeId?.trim() || null;
  const teamId = input.teamId?.trim() || null;
  if (assigneeId && teamId)
    throw new AppError({
      code: 'INCIDENT_INVALID_ARGUMENT',
      userMessage: 'Reopen to either a person or a team, not both.',
    });

  const result = await applyIncidentLifecycleCommand(tx, {
    incidentId: input.incidentId,
    command: 'REOPEN',
    source: input.source,
    actor: input.actor,
    expectedStatus: input.expectedStatus ?? 'RESOLVED',
    ...(reason ? { reason } : {}),
    ...(input.eventMessage ? { eventMessage: input.eventMessage } : {}),
  });
  if (!result.changed || (!assigneeId && !teamId)) return { ...result, assignment: null };

  const assignment = await assignIncidentDomainCommand(
    {
      incidentId: input.incidentId,
      assigneeId,
      teamId,
      actor: input.actor ?? {},
      // REOPEN just restarted escalation at step 0; a second generation bump would drop its outbox rows.
      rearmEscalation: false,
    },
    tx
  );
  return { ...result, assignment };
}

/**
 * Standalone transaction with optional idempotency. `beforeTx` runs first in the same transaction
 * (authorization, Squire preconditions); `inTx` after the command, never on a replay.
 */
export async function reopenIncident(
  input: ReopenIncidentInput,
  options: {
    idempotency?: IdempotencyContext;
    beforeTx?: (tx: Prisma.TransactionClient) => Promise<void>;
    inTx?: (tx: Prisma.TransactionClient, result: ReopenIncidentResult) => Promise<void>;
  } = {}
): Promise<IdempotentExecution<ReopenIncidentResult>> {
  return runSerializableTransaction(tx =>
    executeIdempotentOperation(tx, {
      scope: 'INCIDENT_REOPEN',
      context: options.idempotency,
      payload: {
        incidentId: input.incidentId,
        source: input.source,
        actorId: input.actor?.id ?? null,
        reason: input.reason?.trim() || null,
        assigneeId: input.assigneeId?.trim() || null,
        teamId: input.teamId?.trim() || null,
        expectedStatus: input.expectedStatus ?? 'RESOLVED',
      },
      execute: async () => {
        if (options.beforeTx) await options.beforeTx(tx);
        const result = await applyIncidentReopen(tx, input);
        if (options.inTx) await options.inTx(tx, result);
        return result;
      },
    })
  );
}
