import 'server-only';

import type { Prisma } from '@prisma/client';
import { isAppRole } from '@/lib/authorization';
import {
  AUTHORIZATION_ACTIONS,
  authorize,
  incidentOperatorRelation,
  isIncidentOperatorAction,
  type AuthorizationActor,
  type AuthorizationResource,
} from '@/lib/authorization-policy';
import { runSerializableTransaction } from '@/lib/db-utils';
import { executeIdempotentOperation, type IdempotencyContext } from '@/lib/idempotency';
import { AppError, toPublicAppError } from '@/lib/errors';
import {
  applyIncidentLifecycleCommand,
  type IncidentLifecycleCommand,
  type IncidentLifecycleResult,
} from '@/lib/incidents/lifecycle';
import { enqueueIncidentUpdateSideEffects, enqueueWarRoomSideEffects } from '@/lib/event-outbox';
import { clipEventMessage } from '@/lib/incidents/event-message';
import { applyIncidentReopen, type ReopenIncidentResult } from '@/lib/incidents/reopen';
import { setMajorIncident, type SetMajorIncidentResult } from '@/lib/incidents/major';
import { assignIncidentDomainCommand, type AssignIncidentResult } from '@/lib/incidents/assignment';
import { emitAuditEvent } from '@/lib/audit';
import type { ManualEscalationResult } from '@/lib/escalation/manual-target';
import { normalizeIncidentPriority } from '@/lib/incidents/priority';
import { authorizationActorFromUser } from '@/lib/authorization-actors';
import { effectiveAccessSelect } from '@/lib/access/effective';
import { isPagedForIncident } from '@/lib/access/incident-relations';
import { getAccessControlSettings } from '@/lib/access/settings';
import { withActorIncidentRoles } from '@/lib/incidents/role-relations';
import { assignIncidentRoleCommand } from '@/lib/incidents/roles-command';
import {
  decideIncidentRoleChange,
  incidentRoleDenialMessage,
} from '@/lib/incidents/role-authorization';
import {
  INCIDENT_ROLE_RELATION_SELECT,
  getIncidentRole,
  incidentRoleRelations,
  type IncidentRoleKey,
} from '@/lib/incidents/roles';

export type ChatOpsLifecycleCommand = Extract<
  IncidentLifecycleCommand,
  'ACKNOWLEDGE' | 'RESOLVE' | 'SNOOZE' | 'UNACKNOWLEDGE' | 'UNSNOOZE'
>;

export type ChatOpsLifecycleActor = {
  id: string;
  name: string;
};

export type ChatOpsLifecycleInput = {
  incidentId: string;
  command: ChatOpsLifecycleCommand;
  actor: ChatOpsLifecycleActor;
  resolutionNote?: string;
  snoozedUntil?: Date | null;
  snoozeReason?: string | null;
  eventMessage?: string;
  idempotency?: IdempotencyContext;
};

/** Tells people in Slack/Teams what they can do and where to ask for more. */
const CHATOPS_ACCESS_HINT =
  'You can act on incidents assigned to you, that page you, or that belong to your teams. To get more access, open OpsKnight → Settings → My Access.';

export type ChatOpsIncidentAuthorizationAction =
  'READ' | 'NOTE' | 'ACKNOWLEDGE' | 'RESOLVE' | 'ESCALATE' | 'MANAGE';

/** Adds on-call relation when cheaper relations do not already permit an operator action. */
async function withOnCallRelation(
  actor: AuthorizationActor,
  action: (typeof AUTHORIZATION_ACTIONS)[keyof typeof AUTHORIZATION_ACTIONS],
  base: Extract<AuthorizationResource, { type: 'incident' }>,
  incident: { id: string; serviceId: string },
  db?: Prisma.TransactionClient
) {
  const needsRelation =
    isIncidentOperatorAction(action) || action === AUTHORIZATION_ACTIONS.INCIDENT_READ;
  if (!needsRelation || incidentOperatorRelation(actor, base)) return base;
  // The actor's own incident roles, read only when nothing cheaper already decides.
  const resource = await withActorIncidentRoles(actor, action, base, db);
  if (incidentOperatorRelation(actor, resource)) return resource;
  return (await isPagedForIncident(actor, incident))
    ? { ...resource, onCallUserIds: [actor.id] }
    : resource;
}

/** Central authorization adapter for non-lifecycle ChatOps commands. */
export async function authorizeChatOpsIncident(
  incidentId: string,
  userId: string,
  requested: ChatOpsIncidentAuthorizationAction
): Promise<void> {
  await runSerializableTransaction(tx =>
    authorizeChatOpsIncidentInTransaction(tx, incidentId, userId, requested)
  );
}

/** Reload and authorize actor/resource using the mutation's transaction snapshot. */
export async function authorizeChatOpsIncidentInTransaction(
  tx: Prisma.TransactionClient,
  incidentId: string,
  userId: string,
  requested: ChatOpsIncidentAuthorizationAction
): Promise<void> {
  const [user, incident] = await Promise.all([
    tx.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        status: true,
        teamMemberships: { select: { teamId: true } },
        ...effectiveAccessSelect(),
      },
    }),
    tx.incident.findUnique({
      where: { id: incidentId },
      select: {
        id: true,
        assigneeId: true,
        teamId: true,
        visibility: true,
        watchers: { select: { userId: true } },
        serviceId: true,
        service: { select: { teamId: true } },
      },
    }),
  ]);
  if (!user || !isAppRole(user.role) || user.status !== 'ACTIVE' || !incident) {
    throw new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'You are not allowed to access this incident.',
    });
  }
  const action =
    requested === 'READ'
      ? AUTHORIZATION_ACTIONS.INCIDENT_READ
      : requested === 'NOTE'
        ? AUTHORIZATION_ACTIONS.INCIDENT_NOTE
        : requested === 'ACKNOWLEDGE'
          ? AUTHORIZATION_ACTIONS.INCIDENT_ACKNOWLEDGE
          : requested === 'RESOLVE'
            ? AUTHORIZATION_ACTIONS.INCIDENT_RESOLVE
            : requested === 'ESCALATE'
              ? AUTHORIZATION_ACTIONS.INCIDENT_ESCALATE
              : AUTHORIZATION_ACTIONS.INCIDENT_MANAGE;
  await getAccessControlSettings();
  const actor = authorizationActorFromUser(user);
  if (!actor) throw new AppError({ code: 'AUTHORIZATION_DENIED' });
  const decision = authorize({
    actor,
    action,
    resource: await withOnCallRelation(
      actor,
      action,
      incidentResource(incident),
      { id: incident.id, serviceId: incident.serviceId },
      tx
    ),
  });
  if (!decision.allowed)
    throw new AppError({
      code: 'INCIDENT_ACCESS_DENIED',
      userMessage: `You do not have permission for this incident. ${CHATOPS_ACCESS_HINT}`,
      details: { incidentId, requested, reason: decision.reason },
    });
}

function chatOpsProviderDisplayLabel(provider?: string): string {
  if (provider === 'MICROSOFT_TEAMS') return 'Microsoft Teams';
  return 'Slack';
}

export async function executeChatOpsNote(input: {
  incidentId: string;
  actor: ChatOpsLifecycleActor;
  content: string;
  provider?: 'SLACK' | 'MICROSOFT_TEAMS';
  idempotency?: IdempotencyContext;
}): Promise<{ created: boolean }> {
  const trimmed = input.content.trim();
  if (!trimmed) {
    throw new AppError({
      code: 'INCIDENT_INVALID_ARGUMENT',
      userMessage: 'Note content is required.',
    });
  }
  return runSerializableTransaction(async tx => {
    await authorizeChatOpsIncidentInTransaction(tx, input.incidentId, input.actor.id, 'NOTE');
    const label = chatOpsProviderDisplayLabel(input.provider);
    const execution = await executeIdempotentOperation(tx, {
      scope: 'chatops-note',
      context: input.idempotency,
      payload: { incidentId: input.incidentId, userId: input.actor.id, content: trimmed },
      execute: async () => {
        await tx.incidentNote.create({
          data: { incidentId: input.incidentId, userId: input.actor.id, content: trimmed },
        });
        await tx.incidentEvent.create({
          data: {
            incidentId: input.incidentId,
            type: 'COMMENT',
            // The full text is on the note; the indexed timeline message is clipped.
            message: clipEventMessage(
              `Note added via ${label} ChatOps by ${input.actor.name}:\n${trimmed}`
            ),
          },
        });
        return { created: true };
      },
    });
    return execution.value;
  });
}

export async function executeChatOpsAssignment(input: {
  incidentId: string;
  actor: ChatOpsLifecycleActor;
  targetUserId: string;
  provider?: 'SLACK' | 'MICROSOFT_TEAMS';
  idempotency?: IdempotencyContext;
  /** Owner the clicker last saw: a conflict if someone else took or handed it on since. */
  expectedOwner?: { assigneeId: string | null; teamId: string | null };
}): Promise<{ changed: boolean }> {
  return runSerializableTransaction(async tx => {
    await authorizeChatOpsIncidentInTransaction(tx, input.incidentId, input.actor.id, 'MANAGE');
    const execution = await executeIdempotentOperation(tx, {
      scope: 'chatops-assignment',
      context: input.idempotency,
      payload: { incidentId: input.incidentId, targetUserId: input.targetUserId },
      execute: async () => {
        const result = await assignIncidentDomainCommand(
          {
            incidentId: input.incidentId,
            assigneeId: input.targetUserId,
            actor: chatOpsAssignmentActor(input),
            ...(input.expectedOwner
              ? {
                  expectedAssigneeId: input.expectedOwner.assigneeId,
                  expectedTeamId: input.expectedOwner.teamId,
                }
              : {}),
          },
          tx
        );
        await auditChatOpsAssignment(tx, input, result);
        return { changed: result.changed };
      },
    });
    return execution.value;
  });
}

function chatOpsAssignmentActor(input: {
  actor: ChatOpsLifecycleActor;
  provider?: 'SLACK' | 'MICROSOFT_TEAMS';
}) {
  return {
    id: input.actor.id,
    name: `${input.actor.name} via ${chatOpsProviderDisplayLabel(input.provider)}`,
  };
}

/** One audit row per ChatOps assignment that changed the owner. */
async function auditChatOpsAssignment(
  tx: Prisma.TransactionClient,
  input: {
    incidentId: string;
    actor: ChatOpsLifecycleActor;
    provider?: 'SLACK' | 'MICROSOFT_TEAMS';
  },
  result: AssignIncidentResult
): Promise<void> {
  if (!result.changed) return;
  await emitAuditEvent(
    {
      action: 'incident.reassigned',
      source: 'INTEGRATION',
      target: { type: 'INCIDENT', id: input.incidentId },
      actor: { type: 'USER', id: input.actor.id, name: input.actor.name },
      oldValue: { assigneeId: result.previousAssigneeId, teamId: result.previousTeamId },
      newValue: { assigneeId: result.assigneeId, teamId: result.teamId },
      metadata: { provider: input.provider ?? 'SLACK', command: 'assign' },
    },
    tx
  );
}

/** `/incident role …` and "Take command": set or clear one role, authorized like the web UI. */
export async function executeChatOpsRole(input: {
  incidentId: string;
  actor: ChatOpsLifecycleActor;
  roleKey: IncidentRoleKey;
  targetUserId: string | null;
  provider?: 'SLACK' | 'MICROSOFT_TEAMS';
  idempotency?: IdempotencyContext;
}): Promise<{ changed: boolean; userName: string | null }> {
  return runSerializableTransaction(async tx => {
    const [user, incident] = await Promise.all([
      tx.user.findUnique({
        where: { id: input.actor.id },
        select: {
          id: true,
          role: true,
          status: true,
          teamMemberships: { select: { teamId: true } },
          ...effectiveAccessSelect(),
        },
      }),
      tx.incident.findUnique({
        where: { id: input.incidentId },
        select: {
          id: true,
          assigneeId: true,
          teamId: true,
          visibility: true,
          watchers: { select: { userId: true } },
          roleAssignments: INCIDENT_ROLE_RELATION_SELECT,
          serviceId: true,
          service: { select: { teamId: true } },
        },
      }),
    ]);
    const actor = user && isAppRole(user.role) ? authorizationActorFromUser(user) : null;
    if (!actor || !incident) {
      throw new AppError({
        code: 'AUTHORIZATION_DENIED',
        userMessage: 'You are not allowed to access this incident.',
      });
    }
    const resource = await withOnCallRelation(
      actor,
      AUTHORIZATION_ACTIONS.INCIDENT_ACKNOWLEDGE,
      incidentResource(incident),
      { id: incident.id, serviceId: incident.serviceId }
    );
    const holderOf = (key: string) =>
      incident.roleAssignments.find(a => a.roleKey === key)?.userId ?? null;
    const decision = decideIncidentRoleChange({
      actor,
      resource,
      targetUserId: input.targetUserId,
      currentHolderId: holderOf(input.roleKey),
      commanderId: holderOf('COMMANDER'),
    });
    if (!decision.allowed) {
      const holderId = holderOf(input.roleKey);
      const holder = holderId
        ? await tx.user.findUnique({ where: { id: holderId }, select: { name: true } })
        : null;
      throw new AppError({
        code: 'INCIDENT_ACCESS_DENIED',
        userMessage:
          decision.reason === 'OCCUPIED'
            ? incidentRoleDenialMessage(
                decision,
                getIncidentRole(input.roleKey).label,
                holder?.name ?? null
              )
            : `You cannot change roles on this incident. ${CHATOPS_ACCESS_HINT}`,
        details: { incidentId: input.incidentId, roleKey: input.roleKey, reason: decision.reason },
      });
    }
    const execution = await executeIdempotentOperation(tx, {
      scope: 'chatops-role',
      context: input.idempotency,
      payload: {
        incidentId: input.incidentId,
        roleKey: input.roleKey,
        targetUserId: input.targetUserId,
      },
      execute: async () => {
        const result = await assignIncidentRoleCommand(
          {
            incidentId: input.incidentId,
            roleKey: input.roleKey,
            userId: input.targetUserId,
            actor: {
              id: input.actor.id,
              name: `${input.actor.name} via ${chatOpsProviderDisplayLabel(input.provider)}`,
            },
            source: 'INTEGRATION',
          },
          tx
        );
        return { changed: result.changed, userName: result.userName };
      },
    });
    return execution.value;
  });
}

export async function executeChatOpsPriority(input: {
  incidentId: string;
  actor: ChatOpsLifecycleActor;
  priority: string;
  provider?: 'SLACK' | 'MICROSOFT_TEAMS';
  idempotency?: IdempotencyContext;
}): Promise<{ changed: boolean }> {
  const priority = normalizeIncidentPriority(input.priority);
  if (!priority)
    throw new AppError({
      code: 'INCIDENT_INVALID_ARGUMENT',
      userMessage: 'Choose a valid incident priority.',
    });
  return runSerializableTransaction(async tx => {
    await authorizeChatOpsIncidentInTransaction(tx, input.incidentId, input.actor.id, 'MANAGE');
    const incident = await tx.incident.findUnique({
      where: { id: input.incidentId },
      select: { priority: true },
    });
    if (!incident)
      throw new AppError({ code: 'INCIDENT_NOT_FOUND', userMessage: 'Incident not found.' });
    const execution = await executeIdempotentOperation(tx, {
      scope: 'chatops-priority',
      context: input.idempotency,
      payload: { incidentId: input.incidentId, priority },
      execute: async () => {
        if (incident.priority === priority) return { changed: false };
        await tx.incident.update({ where: { id: input.incidentId }, data: { priority } });
        await tx.incidentEvent.create({
          data: {
            incidentId: input.incidentId,
            type: 'STATUS_CHANGE',
            message: `Priority changed to ${priority} via ${chatOpsProviderDisplayLabel(input.provider)} ChatOps by ${input.actor.name}`,
          },
        });
        await enqueueIncidentUpdateSideEffects(tx, input.incidentId, [
          'INCIDENT_UPDATE_SERVICE_NOTIFICATION',
        ]);
        // P1-3: priority must durably refresh the war-room card
        await enqueueWarRoomSideEffects(tx, input.incidentId, [{ effect: 'WAR_ROOM_TOPIC' }]);
        return { changed: true };
      },
    });
    return execution.value;
  });
}

/** Joins the actor as a responder, or (with `targetUserId`) adds someone else, which needs ESCALATE. */
export async function executeChatOpsJoinResponder(input: {
  incidentId: string;
  actor: ChatOpsLifecycleActor;
  targetUserId?: string;
  provider?: 'SLACK' | 'MICROSOFT_TEAMS';
  idempotency?: IdempotencyContext;
}): Promise<{ changed: boolean }> {
  const addingOther = Boolean(input.targetUserId && input.targetUserId !== input.actor.id);
  return runSerializableTransaction(async tx => {
    await authorizeChatOpsIncidentInTransaction(
      tx,
      input.incidentId,
      input.actor.id,
      addingOther ? 'ESCALATE' : 'READ'
    );
    const target = addingOther
      ? await tx.user.findUnique({
          where: { id: input.targetUserId },
          select: { id: true, name: true, status: true },
        })
      : { id: input.actor.id, name: input.actor.name, status: 'ACTIVE' };
    if (!target || target.status !== 'ACTIVE')
      throw new AppError({
        code: 'VALIDATION_FAILED',
        userMessage: 'That person was not found or is not an active OpsKnight user.',
      });
    const execution = await executeIdempotentOperation(tx, {
      scope: 'chatops-join-responder',
      context: input.idempotency,
      payload: { incidentId: input.incidentId, userId: target.id },
      execute: async () => {
        const existing = await tx.incidentWatcher.findUnique({
          where: { incidentId_userId: { incidentId: input.incidentId, userId: target.id } },
        });
        if (existing) return { changed: false };
        await tx.incidentWatcher.create({
          data: { incidentId: input.incidentId, userId: target.id, role: 'FOLLOWER' },
        });
        const via = chatOpsProviderDisplayLabel(input.provider);
        await tx.incidentEvent.create({
          data: {
            incidentId: input.incidentId,
            type: 'COMMENT',
            message: addingOther
              ? `${input.actor.name} added ${target.name} as a responder via ${via} ChatOps`
              : `${input.actor.name} joined as a responder via ${via} ChatOps`,
          },
        });
        await enqueueIncidentUpdateSideEffects(tx, input.incidentId, [
          'INCIDENT_UPDATE_SERVICE_NOTIFICATION',
        ]);
        // P1-5: Join responder must feed the centralized participant engine
        const warRooms = await tx.incidentWarRoom.findMany({
          where: { incidentId: input.incidentId, state: 'READY' },
          select: { id: true },
        });
        for (const wr of warRooms) {
          // Desired participant state is derived from assignee + watchers; the sync job recomputes it.
          await tx.backgroundJob.create({
            data: {
              type: 'WAR_ROOM_PARTICIPANT_SYNC',
              status: 'PENDING',
              scheduledAt: new Date(),
              maxAttempts: 5,
              payload: { warRoomId: wr.id } as unknown as never,
            },
          });
        }
        return { changed: true };
      },
    });
    return execution.value;
  });
}

export type ChatOpsPageTarget =
  | { kind: 'user'; userId: string }
  | { kind: 'team'; teamId: string }
  | { kind: 'schedule'; scheduleId: string };

/**
 * `/incident page`: pages a person, a team or whoever is on call now through the manual escalation
 * command, without changing the owner (`/incident assign` owns that). The paged people follow the
 * incident; the result says who was paged or why nobody was.
 */
export async function executeChatOpsPage(input: {
  incidentId: string;
  actor: ChatOpsLifecycleActor;
  target: ChatOpsPageTarget;
  provider?: 'SLACK' | 'MICROSOFT_TEAMS';
  idempotency?: IdempotencyContext;
}): Promise<ManualEscalationResult> {
  const { requestIncidentEscalation } = await import('@/lib/escalation/authorization');
  const { target } = input;
  return requestIncidentEscalation({
    incidentId: input.incidentId,
    actor: { userId: input.actor.id, name: input.actor.name },
    source: input.provider === 'MICROSOFT_TEAMS' ? 'MICROSOFT_TEAMS' : 'SLACK',
    target:
      target.kind === 'user'
        ? { type: 'USER', userId: target.userId }
        : target.kind === 'team'
          ? { type: 'TEAM', teamId: target.teamId }
          : { type: 'SCHEDULE', scheduleId: target.scheduleId },
    ...(input.idempotency ? { idempotency: input.idempotency } : {}),
  });
}

function actionForCommand(command: ChatOpsLifecycleCommand) {
  return command === 'ACKNOWLEDGE'
    ? AUTHORIZATION_ACTIONS.INCIDENT_ACKNOWLEDGE
    : command === 'RESOLVE'
      ? AUTHORIZATION_ACTIONS.INCIDENT_RESOLVE
      : AUTHORIZATION_ACTIONS.INCIDENT_MANAGE;
}

function incidentResource(incident: {
  id: string;
  assigneeId: string | null;
  teamId: string | null;
  visibility: 'PUBLIC' | 'PRIVATE';
  watchers: Array<{ userId: string }>;
  roleAssignments?: Array<{ roleKey: string; userId: string }>;
  service: { teamId: string | null };
}): Extract<AuthorizationResource, { type: 'incident' }> {
  return {
    type: 'incident',
    id: incident.id,
    assigneeId: incident.assigneeId,
    assignedTeamId: incident.teamId,
    visibility: incident.visibility,
    watcherIds: incident.watchers.map(watcher => watcher.userId),
    ...incidentRoleRelations(incident.roleAssignments),
    serviceTeamId: incident.service.teamId,
  };
}

/**
 * ChatOps lifecycle adapter.
 *
 * Slack identity resolution happens at the transport boundary. This adapter
 * re-resolves the OpsKnight authorization actor and incident scope inside the
 * same serializable transaction as the lifecycle mutation, preventing a
 * permission/resource TOCTOU gap between authorization and state change.
 */
export async function executeChatOpsLifecycleCommand(
  input: ChatOpsLifecycleInput
): Promise<IncidentLifecycleResult> {
  return runSerializableTransaction(async tx => {
    const [user, incident] = await Promise.all([
      tx.user.findUnique({
        where: { id: input.actor.id },
        select: {
          id: true,
          role: true,
          status: true,
          teamMemberships: { select: { teamId: true } },
          ...effectiveAccessSelect(),
        },
      }),
      tx.incident.findUnique({
        where: { id: input.incidentId },
        select: {
          id: true,
          assigneeId: true,
          teamId: true,
          visibility: true,
          watchers: { select: { userId: true } },
          serviceId: true,
          service: { select: { teamId: true } },
        },
      }),
    ]);

    if (!user || !isAppRole(user.role) || user.status !== 'ACTIVE') {
      throw new AppError({
        code: 'AUTHORIZATION_DENIED',
        userMessage: 'Your OpsKnight account is not allowed to change this incident.',
        details: { incidentId: input.incidentId, userId: input.actor.id, source: 'CHATOPS' },
      });
    }

    if (!incident) {
      throw new AppError({
        code: 'INCIDENT_NOT_FOUND',
        userMessage: 'Incident not found.',
        details: { incidentId: input.incidentId },
      });
    }

    await getAccessControlSettings();
    const actor = authorizationActorFromUser(user);
    if (!actor) {
      throw new AppError({ code: 'AUTHORIZATION_DENIED' });
    }
    const action = actionForCommand(input.command);
    const decision = authorize({
      actor,
      action,
      resource: await withOnCallRelation(
        actor,
        action,
        incidentResource(incident),
        { id: incident.id, serviceId: incident.serviceId },
        tx
      ),
    });

    if (!decision.allowed) {
      throw new AppError({
        code: input.command === 'ACKNOWLEDGE' ? 'INCIDENT_ACCESS_DENIED' : 'INCIDENT_MODIFY_DENIED',
        userMessage:
          input.command === 'ACKNOWLEDGE'
            ? `You do not have permission to acknowledge this incident. ${CHATOPS_ACCESS_HINT}`
            : `You do not have permission to modify this incident. ${CHATOPS_ACCESS_HINT}`,
        details: {
          incidentId: input.incidentId,
          userId: input.actor.id,
          command: input.command,
          reason: decision.reason,
        },
      });
    }

    const execution = await executeIdempotentOperation(tx, {
      scope: `chatops-lifecycle:${input.command.toLowerCase()}`,
      context: input.idempotency,
      payload: {
        incidentId: input.incidentId,
        command: input.command,
        resolutionNote: input.resolutionNote,
        snoozedUntil: input.snoozedUntil?.toISOString() ?? null,
      },
      execute: () =>
        applyIncidentLifecycleCommand(tx, {
          incidentId: input.incidentId,
          command: input.command,
          source: 'CHATOPS',
          actor: input.actor,
          resolutionNote: input.resolutionNote,
          snoozedUntil: input.snoozedUntil,
          snoozeReason: input.snoozeReason,
          eventMessage: input.eventMessage,
        }),
    });
    return execution.value;
  });
}

/**
 * Slack and Teams reopen: incident.manage on this incident, checked in the reopen's own transaction.
 * `changed: false` with status OPEN means it was already reopened (a second click or another surface).
 */
export async function executeChatOpsReopen(input: {
  incidentId: string;
  actor: ChatOpsLifecycleActor;
  reason?: string;
  eventMessage?: string;
  idempotency?: IdempotencyContext;
  provider?: 'SLACK' | 'MICROSOFT_TEAMS';
}): Promise<ReopenIncidentResult> {
  return runSerializableTransaction(async tx => {
    await authorizeChatOpsIncidentInTransaction(tx, input.incidentId, input.actor.id, 'MANAGE');
    const execution = await executeIdempotentOperation(tx, {
      scope: 'chatops-lifecycle:reopen',
      context: input.idempotency,
      payload: { incidentId: input.incidentId, reason: input.reason ?? null },
      execute: async () => {
        const result = await applyIncidentReopen(tx, {
          incidentId: input.incidentId,
          source: 'CHATOPS',
          actor: input.actor,
          reason: input.reason,
          ...(input.eventMessage ? { eventMessage: clipEventMessage(input.eventMessage) } : {}),
        });
        // In the reopen's transaction, so the audit row commits with it (Slack and Teams alike).
        if (result.changed)
          await emitAuditEvent(
            {
              action: 'incident.reopen',
              source: 'INTEGRATION',
              target: { type: 'INCIDENT', id: input.incidentId },
              actor: { type: 'USER', id: input.actor.id, name: input.actor.name },
              oldValue: { status: result.previousStatus },
              newValue: { status: result.status },
              metadata: { provider: input.provider ?? 'SLACK', command: 'reopen' },
            },
            tx
          );
        return result;
      },
    });
    return execution.value;
  });
}

/** Declare or stand down a major incident from Slack or Teams (same incident.manage rule as reopen). */
export async function executeChatOpsMajor(input: {
  incidentId: string;
  actor: ChatOpsLifecycleActor;
  major: boolean;
  provider: 'SLACK' | 'MICROSOFT_TEAMS';
  idempotency?: IdempotencyContext;
}): Promise<SetMajorIncidentResult> {
  return runSerializableTransaction(async tx => {
    await authorizeChatOpsIncidentInTransaction(tx, input.incidentId, input.actor.id, 'MANAGE');
    const execution = await executeIdempotentOperation(tx, {
      scope: 'chatops-major',
      context: input.idempotency,
      payload: { incidentId: input.incidentId, major: input.major },
      execute: () =>
        setMajorIncident(tx, {
          incidentId: input.incidentId,
          major: input.major,
          actor: { id: input.actor.id, name: input.actor.name },
          source: 'INTEGRATION',
          via: `via ${chatOpsProviderDisplayLabel(input.provider)}`,
          auditMetadata: { provider: input.provider },
        }),
    });
    return execution.value;
  });
}

/** Safe transport text for Slack responses; internal errors stay generic. */
export function chatOpsLifecycleErrorMessage(error: unknown): string {
  return toPublicAppError(error).message;
}
