import 'server-only';

import type { Prisma } from '@prisma/client';
import { z } from 'zod/v3';
import { AppError } from '@/lib/errors';
import { emitAuditEvent, type AuditEventSource } from '@/lib/audit';
import { enqueueIncidentUpdateSideEffects, enqueueWarRoomSideEffects } from '@/lib/event-outbox';
import {
  AUTHORIZATION_ACTIONS,
  authorize,
  type AuthorizationActor,
} from '@/lib/authorization-policy';
import { resolveIncidentResourceForActor } from '@/lib/access/incident-relations';
import { assertCanChangeIncidentRole } from '@/lib/incidents/role-access';
import { updateIncidentUrgencyDomainCommand } from '@/lib/incidents/urgency-command';
import { applyIncidentPriorityChange } from '@/lib/incidents/priority-command';
import {
  assignIncidentRoleCommand,
  type AssignIncidentRoleResult,
} from '@/lib/incidents/roles-command';

export const MajorIncidentInputSchema = z
  .object({
    /** Optional: make this person the incident commander in the same transaction (declare only). */
    commanderUserId: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export interface SetMajorIncidentInput {
  incidentId: string;
  /** true declares, false stands the incident down from major. */
  major: boolean;
  actor: { id: string; name?: string | null };
  /** Audit source: UI (web/mobile), API (REST/MCP), INTEGRATION (Slack/Teams). */
  source: AuditEventSource;
  commanderUserId?: string | null;
  /** Timeline suffix naming the channel, e.g. "via Slack". */
  via?: string;
  /** Extra audit metadata, e.g. the chat provider. */
  auditMetadata?: Record<string, string>;
}

export interface SetMajorIncidentResult {
  incidentId: string;
  major: boolean;
  majorDeclaredAt: Date | null;
  changed: boolean;
  commander: AssignIncidentRoleResult | null;
}

/**
 * Per-incident authorization shared by the web page, REST v2 and MCP: the same incident.manage rule as
 * reopen and reassign (assignee, team, service team, on-call, incident roles, or a manager). ChatOps
 * authorizes through its own adapter with the same action.
 */
export async function assertCanChangeMajorIncident(
  actor: AuthorizationActor,
  incidentId: string,
  commanderUserId?: string | null
): Promise<void> {
  const resource = await resolveIncidentResourceForActor(actor, incidentId);
  if (!resource) throw new AppError({ code: 'INCIDENT_NOT_FOUND' });
  if (!authorize({ actor, action: AUTHORIZATION_ACTIONS.INCIDENT_MANAGE, resource }).allowed)
    throw new AppError({
      code: 'INCIDENT_ACCESS_DENIED',
      userMessage:
        'You can declare major incidents for incidents assigned to you, that page you, or that belong to your teams.',
    });
  // Naming a commander follows the role rules (taking it yourself, or handing it out as a manager/commander).
  if (commanderUserId)
    await assertCanChangeIncidentRole(actor, incidentId, 'COMMANDER', commanderUserId);
}

/**
 * The one major-incident command every surface calls; authorization belongs to the caller, inside the
 * same transaction. Declaring raises urgency to HIGH and priority to P1 (existing commands, so engagement
 * and the war room follow), optionally sets the commander, and queues the war-room ensure and the
 * "Major incident declared" notification (all watchers including execs and stakeholders, never the
 * actor). Repeating the current state is a no-op (`changed: false`) apart from the commander.
 */
export async function setMajorIncident(
  tx: Prisma.TransactionClient,
  input: SetMajorIncidentInput
): Promise<SetMajorIncidentResult> {
  const incident = await tx.incident.findUnique({
    where: { id: input.incidentId },
    select: { status: true, priority: true, majorDeclaredAt: true },
  });
  if (!incident)
    throw new AppError({
      code: 'INCIDENT_NOT_FOUND',
      userMessage: `Incident with id '${input.incidentId}' was not found.`,
    });
  if (input.major && incident.status === 'RESOLVED')
    throw new AppError({
      code: 'INCIDENT_INVALID_TRANSITION',
      userMessage: 'Reopen the incident before declaring it a major incident.',
    });
  if (!input.major && input.commanderUserId)
    throw new AppError({
      code: 'INCIDENT_INVALID_ARGUMENT',
      userMessage: 'A commander can only be set when declaring a major incident.',
    });

  const by = input.actor.name?.trim() ? ` by ${input.actor.name.trim()}` : '';
  const suffix = `${by}${input.via ? ` ${input.via}` : ''}`;
  const now = new Date();
  // Compare-and-set, so two surfaces racing produce one declaration, one audit and one notification.
  const changed =
    (incident.majorDeclaredAt === null) === input.major &&
    (
      await tx.incident.updateMany({
        where: {
          id: input.incidentId,
          majorDeclaredAt: input.major ? null : { not: null },
        },
        data: {
          majorDeclaredAt: input.major ? now : null,
          majorDeclaredById: input.major ? input.actor.id : null,
        },
      })
    ).count === 1;

  if (changed) {
    await tx.incidentEvent.create({
      data: {
        incidentId: input.incidentId,
        type: 'STATUS_CHANGE',
        message: input.major
          ? `Declared a major incident${suffix}`
          : `No longer a major incident${suffix}`,
      },
    });
    if (input.major) {
      await updateIncidentUrgencyDomainCommand(
        { incidentId: input.incidentId, urgency: 'HIGH', reason: 'major incident declared' },
        tx
      );
      if (incident.priority !== 'P1')
        await applyIncidentPriorityChange(tx, {
          incidentId: input.incidentId,
          priority: 'P1',
          eventMessage: 'Priority updated to P1 (major incident declared)',
        });
    }
    await emitAuditEvent(
      {
        action: input.major ? 'incident.major_declared' : 'incident.major_undeclared',
        source: input.source,
        target: { type: 'INCIDENT', id: input.incidentId },
        actor: { type: 'USER', id: input.actor.id, name: input.actor.name ?? null },
        oldValue: { major: !input.major },
        newValue: { major: input.major },
        ...(input.auditMetadata ? { metadata: input.auditMetadata } : {}),
      },
      tx
    );
    await enqueueIncidentUpdateSideEffects(
      tx,
      input.incidentId,
      [
        ...(input.major
          ? (['MAJOR_INCIDENT_DECLARED_NOTIFICATION', 'MAJOR_INCIDENT_WAR_ROOM_ENSURE'] as const)
          : []),
        'INCIDENT_UPDATE_WEBHOOK',
        // Re-render the Slack and Teams cards (major badge, menu). A P1 raise above already queued it.
        ...(input.major && incident.priority !== 'P1'
          ? []
          : (['INCIDENT_UPDATE_SERVICE_NOTIFICATION'] as const)),
      ],
      { actorId: input.actor.id }
    );
    await enqueueWarRoomSideEffects(tx, input.incidentId, [
      {
        effect: 'WAR_ROOM_MESSAGE',
        message: input.major
          ? `🚨 *Declared a major incident*${by}`
          : `✅ *No longer a major incident*${by}`,
      },
      { effect: 'WAR_ROOM_TOPIC' },
    ]);
  }

  const commander = input.commanderUserId
    ? await assignIncidentRoleCommand(
        {
          incidentId: input.incidentId,
          roleKey: 'COMMANDER',
          userId: input.commanderUserId,
          actor: { id: input.actor.id, name: input.actor.name ?? null },
          source: input.source,
        },
        tx
      )
    : null;

  const current = await tx.incident.findUniqueOrThrow({
    where: { id: input.incidentId },
    select: { majorDeclaredAt: true },
  });
  return {
    incidentId: input.incidentId,
    major: current.majorDeclaredAt !== null,
    majorDeclaredAt: current.majorDeclaredAt,
    changed,
    commander,
  };
}
