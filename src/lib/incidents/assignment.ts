import 'server-only';

import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { AppError } from '@/lib/errors';
import { requireOperationalUser } from '@/lib/users/operational-eligibility';
import { assertPageableUser } from '@/lib/authorization';
import { enqueueIncidentUpdateSideEffects, enqueueWarRoomSideEffects } from '@/lib/event-outbox';
import { createInAppNotifications } from '@/lib/in-app-notifications';
import { effectiveIncidentPolicySteps } from '@/lib/escalation/routing';

export interface AssignIncidentInput {
  incidentId: string;
  assigneeId?: string | null;
  teamId?: string | null;
  /** `id` is absent for system actors such as the shift-rotation handoff. */
  actor: { id?: string | null; name?: string };
  /**
   * Compare-and-set on the whole current owner: when either is given (null/absent = none), a different
   * current assignee or team fails with INCIDENT_STATE_CONFLICT instead of overwriting someone else's
   * change. Both are compared, so a picker opened while unassigned still conflicts after a team change.
   */
  expectedAssigneeId?: string | null;
  expectedTeamId?: string | null;
  /** False inside a reopen: REOPEN has just restarted escalation for the new owner itself. */
  rearmEscalation?: boolean;
  /**
   * False for system moves that send their own summary (the shift handoff digest): the timeline,
   * escalation re-arm and war-room membership still happen, but no unassigned notice, assignee
   * notification or war-room message goes out per incident.
   */
  notify?: boolean;
}

export interface AssignIncidentResult {
  incidentId: string;
  assigneeId: string | null;
  teamId: string | null;
  assigneeName?: string | null;
  teamName?: string | null;
  /** False when the incident already had exactly this owner: nothing was written or sent. */
  changed: boolean;
  previousAssigneeId: string | null;
  previousTeamId: string | null;
}

const MAX_TITLE_IN_NOTICE = 200;

/**
 * Certified canonical incident assignment domain command.
 * Enforces transactional consistency across database state, timeline audit events,
 * notification outbox dispatch, war-room membership and channel updates, and
 * mutually exclusive user/team assignment fields.
 */
export async function assignIncidentDomainCommand(
  input: AssignIncidentInput,
  externalTx?: Prisma.TransactionClient
): Promise<AssignIncidentResult> {
  const runner = async (tx: Prisma.TransactionClient): Promise<AssignIncidentResult> => {
    const { incidentId } = input;
    const actorId = input.actor.id ?? null;
    const notify = input.notify !== false;
    const by = input.actor.name?.trim() ? ` by ${input.actor.name.trim()}` : '';
    // A team assignment clears the user, and the other way round.
    const teamId = input.teamId?.trim() || null;
    const assigneeId = teamId ? null : input.assigneeId?.trim() || null;

    const incident = await tx.incident.findUnique({
      where: { id: incidentId },
      select: {
        title: true,
        status: true,
        assigneeId: true,
        teamId: true,
        escalationStatus: true,
        currentEscalationStep: true,
        nextEscalationAt: true,
        assignee: { select: { name: true } },
        team: { select: { name: true } },
        serviceId: true,
      },
    });

    if (!incident) {
      throw new AppError({
        code: 'INCIDENT_NOT_FOUND',
        userMessage: `Incident with id '${incidentId}' was not found.`,
        details: { resource: 'incident', incidentId },
      });
    }

    const previous = {
      previousAssigneeId: incident.assigneeId,
      previousTeamId: incident.teamId,
    };

    if (
      (input.expectedAssigneeId !== undefined || input.expectedTeamId !== undefined) &&
      ((input.expectedAssigneeId?.trim() || null) !== incident.assigneeId ||
        (input.expectedTeamId?.trim() || null) !== incident.teamId)
    ) {
      throw new AppError({
        code: 'INCIDENT_STATE_CONFLICT',
        userMessage: 'Someone else changed the owner of this incident. Refresh and try again.',
        details: {
          incidentId,
          expectedAssigneeId: input.expectedAssigneeId ?? null,
          expectedTeamId: input.expectedTeamId ?? null,
          currentAssigneeId: incident.assigneeId,
          currentTeamId: incident.teamId,
        },
      });
    }

    if (incident.assigneeId === assigneeId && incident.teamId === teamId) {
      return {
        incidentId,
        assigneeId,
        teamId,
        assigneeName: incident.assignee?.name ?? null,
        teamName: incident.team?.name ?? null,
        changed: false,
        ...previous,
      };
    }

    if (incident.status === 'RESOLVED') {
      throw new AppError({
        code: 'INCIDENT_INVALID_TRANSITION',
        userMessage: 'A resolved incident cannot be reassigned. Reopen it first.',
        details: { incidentId, status: incident.status },
      });
    }

    // Resolve the new owner before writing anything.
    let newOwnerLabel: string | null = null;
    let assigneeName: string | null = null;
    let teamName: string | null = null;
    if (teamId) {
      const teamRecord = await tx.team.findUnique({
        where: { id: teamId },
        select: { id: true, name: true },
      });
      if (!teamRecord) {
        throw new AppError({
          code: 'RESOURCE_NOT_FOUND',
          userMessage: `Team with id '${teamId}' was not found.`,
          details: { resource: 'team', teamId },
        });
      }
      teamName = teamRecord.name;
      newOwnerLabel = `team ${teamRecord.name}`;
    } else if (assigneeId) {
      let assigneeRecord;
      try {
        assigneeRecord = await requireOperationalUser(tx, assigneeId);
      } catch {
        throw new AppError({
          code: 'RESOURCE_NOT_FOUND',
          userMessage: `User with id '${assigneeId}' was not found or is not eligible for incident assignment.`,
          details: { resource: 'user', userId: assigneeId },
        });
      }
      assertPageableUser(assigneeRecord);
      assigneeName = assigneeRecord.name;
      newOwnerLabel = assigneeRecord.name;
    }

    const previousOwnerLabel = incident.assignee
      ? incident.assignee.name
      : incident.team
        ? `team ${incident.team.name}`
        : null;

    // An unacknowledged handoff keeps escalating from the same step, but the new owner gets at
    // least that step's delay before the next page. The generation bump fences any in-flight
    // escalation worker so it cannot page or reassign over this change.
    const rearm =
      input.rearmEscalation !== false &&
      incident.status === 'OPEN' &&
      incident.escalationStatus === 'ESCALATING';
    let nextEscalationAt: Date | undefined;
    if (rearm) {
      // The pinned policy's level, not the service's current default: the incident pages by its pin.
      const steps = await effectiveIncidentPolicySteps(incidentId, incident.serviceId, tx);
      const step = steps[incident.currentEscalationStep ?? 0];
      const handoffDue = new Date(Date.now() + Math.max(step?.delayMinutes ?? 0, 0) * 60_000);
      nextEscalationAt =
        incident.nextEscalationAt && incident.nextEscalationAt > handoffDue
          ? incident.nextEscalationAt
          : handoffDue;
    }

    await tx.incident.update({
      where: { id: incidentId },
      data: {
        assigneeId,
        teamId,
        ...(rearm
          ? {
              escalationGeneration: { increment: 1 },
              nextEscalationAt,
              escalationProcessingAt: null,
            }
          : {}),
      },
    });

    const message = !newOwnerLabel
      ? `Unassigned (was ${previousOwnerLabel})${by}`
      : previousOwnerLabel
        ? `Reassigned from ${previousOwnerLabel} to ${newOwnerLabel}${by}`
        : `Assigned to ${newOwnerLabel}${by}`;
    const event = await tx.incidentEvent.create({
      data: { incidentId, type: 'ASSIGNMENT', message },
      select: { id: true },
    });

    if (rearm) {
      const { resumeEscalationExecution } = await import('@/lib/escalation/repository');
      await resumeEscalationExecution(tx, {
        incidentId,
        reason: 'Superseded by a reassignment',
      });
    }

    // The person who was taken off it hears about it in the app; never paged, never the actor.
    if (notify && incident.assigneeId && incident.assigneeId !== actorId) {
      await createInAppNotifications(
        {
          userIds: [incident.assigneeId],
          type: 'INCIDENT',
          title: 'Incident Unassigned',
          message: `You were unassigned from "${incident.title.slice(0, MAX_TITLE_IN_NOTICE)}"${
            newOwnerLabel ? `; it is now with ${newOwnerLabel}` : ''
          }${by}.`,
          entityType: 'INCIDENT',
          entityId: incidentId,
          dedupeKey: `incident-unassigned:${event?.id ?? incidentId}`,
        },
        tx
      );
    }

    const announce = (message: string) =>
      notify ? [{ effect: 'WAR_ROOM_MESSAGE' as const, message }] : [];
    if (teamId) {
      if (notify) {
        await enqueueIncidentUpdateSideEffects(
          tx,
          incidentId,
          ['INCIDENT_ASSIGNED_TO_TEAM_NOTIFICATION'],
          { actorId }
        );
      }
      await enqueueWarRoomSideEffects(tx, incidentId, [
        ...announce(`👥 *Incident assigned to team: ${teamName}*`),
        { effect: 'WAR_ROOM_INVITE_TEAM', teamId },
        { effect: 'WAR_ROOM_TOPIC' },
      ]);
    } else if (assigneeId) {
      if (notify) {
        await enqueueIncidentUpdateSideEffects(
          tx,
          incidentId,
          ['INCIDENT_ASSIGNED_TO_USER_NOTIFICATION'],
          { actorId }
        );
      }
      await enqueueWarRoomSideEffects(tx, incidentId, [
        ...announce(`👤 *Incident reassigned to ${assigneeName}*`),
        { effect: 'WAR_ROOM_INVITE_USER', userId: assigneeId },
        { effect: 'WAR_ROOM_TOPIC' },
      ]);
    } else {
      await enqueueWarRoomSideEffects(tx, incidentId, [
        ...announce('👤 *Incident unassigned*'),
        { effect: 'WAR_ROOM_TOPIC' },
      ]);
    }

    return { incidentId, assigneeId, teamId, assigneeName, teamName, changed: true, ...previous };
  };

  if (externalTx) {
    return runner(externalTx);
  }
  return prisma.$transaction(runner, { isolationLevel: 'Serializable' });
}
