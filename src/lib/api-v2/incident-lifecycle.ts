import { z } from 'zod/v3';
import { AppError } from '@/lib/errors';
import { incidentReadWhere } from '@/lib/authorization-filters';
import {
  applyIncidentLifecycleCommand,
  type IncidentLifecycleCommand,
} from '@/lib/incidents/lifecycle';
import { applyIncidentReopen } from '@/lib/incidents/reopen';
import { MAX_REOPEN_REASON_LENGTH } from '@/lib/incidents/reopen-reason';
import { resolveIncidentResourceForActor } from '@/lib/access/incident-relations';
import { incidentOperatorRelation, type AuthorizationActor } from '@/lib/authorization-policy';
import prisma from '@/lib/prisma';
import type { V2RouteContext } from './endpoint';
import { logV2Audit } from './audit';

/**
 * `resourceExtractor` for `/incidents/{id}/...` routes: assignee, team, watcher, incident role,
 * paging and elevation all count, as on the web. An incident the actor can neither read nor
 * operate on is reported as unknown (404), so a 403 never confirms a private incident exists.
 */
export async function v2IncidentResource({
  actor,
  params,
}: {
  actor: AuthorizationActor;
  params: { id: string };
}) {
  const resource = await resolveIncidentResourceForActor(actor, params.id);
  const visible =
    resource &&
    (incidentOperatorRelation(actor, resource) ||
      actor.elevatedIncidentIds?.includes(params.id) ||
      (await prisma.incident.count({
        where: { AND: [{ id: params.id }, incidentReadWhere(actor)] },
      })) > 0);
  if (!resource || !visible) throw new AppError({ code: 'INCIDENT_NOT_FOUND' });
  return resource;
}

export const IncidentLifecycleV2Schema = z
  .object({
    expectedStatus: z
      .enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'SNOOZED', 'SUPPRESSED'])
      .optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();

export async function applyV2IncidentLifecycle(
  {
    params,
    body,
    actor,
    apiKey,
    tx,
  }: V2RouteContext<
    { id: string },
    unknown,
    z.infer<typeof IncidentLifecycleV2Schema> & { snoozedUntil?: string }
  >,
  command: IncidentLifecycleCommand
) {
  if (!tx) throw new AppError({ code: 'INTERNAL_ERROR' });
  const incident = await tx.incident.findFirst({
    where: { AND: [{ id: params.id }, incidentReadWhere(actor)] },
    select: { id: true },
  });
  if (!incident) throw new AppError({ code: 'INCIDENT_NOT_FOUND' });
  const result = await applyIncidentLifecycleCommand(tx, {
    incidentId: incident.id,
    command,
    source: 'REST_API',
    actor: { id: actor.id, name: apiKey.name },
    expectedStatus: body.expectedStatus,
    // Appended to the standard text, so the timeline still says what happened and who did it.
    reason: body.note,
    ...(command === 'SNOOZE'
      ? { snoozedUntil: new Date(body.snoozedUntil!), snoozeReason: body.note }
      : {}),
  });
  await logV2Audit({
    action: `incident.${command.toLowerCase()}`,
    entityType: 'INCIDENT',
    entityId: incident.id,
    actorId: actor.id,
    apiKeyId: apiKey.id,
    details: {
      command,
      previousStatus: result.previousStatus,
      status: result.status,
      changed: result.changed,
    },
    tx,
  });
  return result;
}

export const IncidentReopenV2Schema = IncidentLifecycleV2Schema.extend({
  note: z.string().trim().max(MAX_REOPEN_REASON_LENGTH).optional(),
  // Optional new owner, set in the same transaction as the reopen.
  assigneeId: z.string().trim().min(1).max(100).optional(),
  teamId: z.string().trim().min(1).max(100).optional(),
})
  .strict()
  .refine(body => !(body.assigneeId && body.teamId), {
    message: 'Reopen to either a user or a team, not both.',
    path: ['assigneeId'],
  });

/** `/reopen`: the canonical reopen command (reason kept with the actor, optional new owner). */
export async function applyV2IncidentReopen({
  params,
  body,
  actor,
  apiKey,
  tx,
}: V2RouteContext<{ id: string }, unknown, z.infer<typeof IncidentReopenV2Schema>>) {
  if (!tx) throw new AppError({ code: 'INTERNAL_ERROR' });
  const incident = await tx.incident.findFirst({
    where: { AND: [{ id: params.id }, incidentReadWhere(actor)] },
    select: { id: true },
  });
  if (!incident) throw new AppError({ code: 'INCIDENT_NOT_FOUND' });
  const { assignment, ...result } = await applyIncidentReopen(tx, {
    incidentId: incident.id,
    source: 'REST_API',
    actor: { id: actor.id, name: apiKey.name },
    reason: body.note,
    assigneeId: body.assigneeId,
    teamId: body.teamId,
    ...(body.expectedStatus ? { expectedStatus: body.expectedStatus } : {}),
  });
  await logV2Audit({
    action: 'incident.reopen',
    entityType: 'INCIDENT',
    entityId: incident.id,
    actorId: actor.id,
    apiKeyId: apiKey.id,
    details: {
      command: 'REOPEN',
      previousStatus: result.previousStatus,
      status: result.status,
      changed: result.changed,
      ...(assignment ? { assigneeId: assignment.assigneeId, teamId: assignment.teamId } : {}),
    },
    tx,
  });
  return result;
}
