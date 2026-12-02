import 'server-only';

import { revalidatePath } from 'next/cache';
import type { IncidentStatus, Prisma } from '@prisma/client';

import {
  assertCanAcknowledgeIncident,
  assertCanReopenIncident,
  assertCanResolveIncident,
  assertResponderOrAbove,
  getCurrentUser,
} from '@/lib/rbac';
import { AppError } from '@/lib/errors';
import { requireResolutionNote } from '@/lib/incidents/resolution-note';
import { emitAuditEvent, type AuditEventInput } from '@/lib/audit';
import { logger } from '@/lib/logger';
import type { IdempotencyContext } from '@/lib/idempotency';
import type {
  IncidentLifecycleInput,
  IncidentLifecycleResult,
  IncidentLifecycleSource,
} from '@/lib/incidents/lifecycle';
import {
  executeIdempotentIncidentLifecycleCommand,
  transitionIncidentToStatusIdempotent,
} from '@/lib/incidents/idempotent-commands';
import { reopenIncident } from '@/lib/incidents/reopen';

export interface OperatorLifecycleHooks {
  beforeTx?: (tx: Prisma.TransactionClient) => Promise<void>;
  inTx?: (tx: Prisma.TransactionClient) => Promise<void>;
}

type OperatorLifecycleSource = Extract<IncidentLifecycleSource, 'WEB' | 'MOBILE'>;

function revalidateIncident(incidentId: string): void {
  revalidatePath(`/incidents/${incidentId}`);
  revalidatePath(`/m/incidents/${incidentId}`);
  revalidatePath('/incidents');
  revalidatePath('/');
}

type OperatorUser = { id: string; name?: string | null; email?: string | null };

/** Operator lifecycle changes are compliance-relevant: record who made them. */
function operatorAuditEvent(
  result: IncidentLifecycleResult,
  user: OperatorUser,
  extra: Record<string, string | null> = {}
): AuditEventInput {
  // Past tense, matching the REST routes' incident.acknowledged / incident.resolved.
  const command = (result.command ?? 'status_change').toLowerCase();
  return {
    action: `incident.${command}${command.endsWith('e') ? 'd' : 'ed'}`,
    source: 'UI',
    target: { type: 'INCIDENT', id: result.incidentId },
    actor: { type: 'USER', id: user.id, name: user.name ?? null, email: user.email ?? null },
    oldValue: { status: result.previousStatus },
    newValue: { status: result.status, ...extra },
    metadata: { channel: result.source },
  };
}

async function auditOperatorChange(
  result: IncidentLifecycleResult,
  user: OperatorUser
): Promise<void> {
  await emitAuditEvent(operatorAuditEvent(result, user)).catch(error => {
    logger.error('incident.lifecycle.audit_failed', {
      incidentId: result.incidentId,
      error: error instanceof Error ? error.message : String(error),
    });
  });
}

/**
 * Internal application service for human/operator lifecycle changes.
 * Authorization is deliberately performed before the domain command.
 * Typed authorization failures are allowed to cross this boundary unchanged.
 * External effects are persisted transactionally by the lifecycle engine.
 */
export async function updateIncidentStatus(
  id: string,
  status: IncidentStatus,
  expectedStatus: IncidentStatus | undefined,
  source: OperatorLifecycleSource,
  idempotency?: IdempotencyContext,
  hooks?: OperatorLifecycleHooks,
  ackedNotification?: IncidentLifecycleInput['ackedNotification']
): Promise<{ replayed: boolean }> {
  if (status === 'RESOLVED') {
    throw new AppError({
      code: 'INCIDENT_INVALID_ARGUMENT',
      userMessage:
        'Resolving an incident requires a resolution note. Please use resolveIncidentWithNote.',
      fields: [
        {
          field: 'resolution',
          code: 'required',
          message: 'Resolution note is required to resolve an incident.',
        },
      ],
    });
  }

  if (status === 'ACKNOWLEDGED') await assertCanAcknowledgeIncident(id);
  else await assertResponderOrAbove();

  const user = await getCurrentUser();
  const result = await transitionIncidentToStatusIdempotent(
    {
      incidentId: id,
      status,
      expectedStatus,
      source,
      ...(status === 'ACKNOWLEDGED' && ackedNotification ? { ackedNotification } : {}),
      actor: { id: user.id, name: user.name ?? undefined },
    },
    idempotency,
    hooks?.inTx,
    hooks?.beforeTx
  );

  if (result.value.changed && !result.replayed) {
    await auditOperatorChange(result.value, user);
    revalidateIncident(id);
  }
  return { replayed: result.replayed };
}

export async function resolveIncidentWithNote(
  id: string,
  resolution: string,
  source: OperatorLifecycleSource = 'WEB',
  idempotency?: IdempotencyContext,
  hooks?: OperatorLifecycleHooks
): Promise<{ replayed: boolean; changed: boolean }> {
  await assertCanResolveIncident(id);

  const trimmedResolution = requireResolutionNote(resolution);

  const user = await getCurrentUser();
  const result = await executeIdempotentIncidentLifecycleCommand(
    {
      incidentId: id,
      command: 'RESOLVE',
      source,
      actor: { id: user.id, name: user.name ?? undefined },
      resolutionNote: trimmedResolution,
    },
    idempotency,
    hooks?.inTx,
    hooks?.beforeTx
  );

  if (result.value.changed && !result.replayed) {
    await auditOperatorChange(result.value, user);
    revalidateIncident(id);
  }
  return { replayed: result.replayed, changed: result.value.changed };
}

/**
 * Reopen a resolved incident from the web or mobile page, optionally with a reason and a new owner.
 * Only from RESOLVED: a stale page (someone else already reopened it) gets `changed: false`.
 */
export async function reopenIncidentAsOperator(
  id: string,
  options: { reason?: string; assigneeId?: string | null; teamId?: string | null },
  source: OperatorLifecycleSource = 'WEB',
  idempotency?: IdempotencyContext,
  hooks?: OperatorLifecycleHooks
): Promise<{ replayed: boolean; changed: boolean }> {
  await assertCanReopenIncident(id);
  const user = await getCurrentUser();
  const result = await reopenIncident(
    {
      incidentId: id,
      source,
      actor: { id: user.id, name: user.name ?? undefined },
      reason: options.reason,
      assigneeId: options.assigneeId,
      teamId: options.teamId,
    },
    {
      idempotency,
      beforeTx: hooks?.beforeTx,
      // The audit row commits with the reopen and its reassignment, or none of them do.
      inTx: async (tx, reopened) => {
        if (hooks?.inTx) await hooks.inTx(tx);
        if (!reopened.changed) return;
        await emitAuditEvent(
          operatorAuditEvent(reopened, user, {
            reason: options.reason?.trim() || null,
            assigneeId: reopened.assignment?.assigneeId ?? null,
            teamId: reopened.assignment?.teamId ?? null,
          }),
          tx
        );
      },
    }
  );

  if (result.value.changed && !result.replayed) revalidateIncident(id);
  return { replayed: result.replayed, changed: result.value.changed };
}
