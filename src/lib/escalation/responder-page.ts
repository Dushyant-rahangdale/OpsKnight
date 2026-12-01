/**
 * Page a person, a team or whoever is on call now, without changing who owns the incident.
 *
 * The pages travel the same durable path as a policy step (channels, quiet hours, delivery
 * tracking), the paged people are added as followers so they keep getting updates, and the
 * requester is never paged by their own request.
 */
import prisma from '../prisma';
import { AppError } from '../errors';
import { runSerializableTransaction } from '../db-utils';
import { enqueueWarRoomSideEffects } from '../event-outbox';
import {
  deliverEscalationNotificationIntents,
  materializeEscalationNotificationIntents,
  planEscalationNotificationIntents,
  type EscalationNotificationPlan,
} from './notification-intents';
import { resolveEscalationTargetDetailed } from './target-resolution';
import type { EscalationExecutionResult } from './types';
import type { ResponderPageTarget } from './manual-target';
import { resolveUserActor } from '../authorization-actors';
import { AUTHORIZATION_ACTIONS, authorize } from '../authorization-policy';
import { resolveIncidentResourceForActor } from '../access/incident-relations';

/** The people in `userIds` who can already open this incident (paging must not grant read access). */
export async function incidentReaders(incidentId: string, userIds: string[]): Promise<Set<string>> {
  const readers = new Set<string>();
  // Bounded concurrency, like subscription fan-out: a large team must not run one query chain per person in series.
  for (let i = 0; i < userIds.length; i += READER_CHECK_CONCURRENCY) {
    const batch = userIds.slice(i, i + READER_CHECK_CONCURRENCY);
    const allowed = await Promise.all(
      batch.map(async userId => {
        const actor = await resolveUserActor(userId);
        if (!actor) return null;
        const resource = await resolveIncidentResourceForActor(actor, incidentId);
        return resource &&
          authorize({ actor, action: AUTHORIZATION_ACTIONS.INCIDENT_READ, resource }).allowed
          ? userId
          : null;
      })
    );
    for (const userId of allowed) if (userId) readers.add(userId);
  }
  return readers;
}

const READER_CHECK_CONCURRENCY = 5;

/**
 * The people in `userIds` a page must skip: on a PRIVATE incident, those who cannot open it. A public
 * incident skips nobody. The one rule shared by the page, the policy switch and the preview.
 */
export async function privateIncidentNonReaders(
  incidentId: string,
  visibility: string,
  userIds: string[]
): Promise<string[]> {
  if (visibility !== 'PRIVATE' || userIds.length === 0) return [];
  const readers = await incidentReaders(incidentId, userIds);
  return userIds.filter(userId => !readers.has(userId));
}

export const pageNotificationIncidentSelect = {
  id: true,
  title: true,
  description: true,
  status: true,
  urgency: true,
  priority: true,
  createdAt: true,
  serviceId: true,
  escalationGeneration: true,
  currentEscalationStep: true,
  service: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true, email: true } },
  team: { select: { id: true, name: true } },
} as const;

export type ResolvedPageTarget = { userIds: string[]; targetName: string };

/**
 * Who a page target reaches right now, minus the requester. An unusable target (missing, inactive,
 * a stakeholder) and an empty one (a schedule gap, a team of nobody else) are clear errors rather
 * than a silent page to nobody.
 */
export async function resolveResponderPageTarget(
  target: ResponderPageTarget,
  actorId: string,
  at: Date = new Date()
): Promise<ResolvedPageTarget> {
  const targetId =
    target.type === 'USER'
      ? target.userId
      : target.type === 'TEAM'
        ? target.teamId
        : target.scheduleId;
  const resolution = await resolveEscalationTargetDetailed({
    targetType: target.type,
    targetId,
    at,
  });
  if (resolution.outcome === 'INVALID_TARGET')
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage:
        target.type === 'USER'
          ? 'That person cannot be paged: they are not an active responder.'
          : `That ${target.type.toLowerCase()} was not found.`,
    });
  const userIds =
    resolution.outcome === 'RESOLVED' ? resolution.userIds.filter(id => id !== actorId) : [];
  if (userIds.length === 0)
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage:
        target.type === 'SCHEDULE'
          ? `Nobody is on call for ${resolution.targetName} right now.`
          : target.type === 'USER' && resolution.outcome === 'RESOLVED'
            ? 'You cannot page yourself. Join the incident as a follower instead.'
            : `Nobody else in ${resolution.targetName} can be paged right now.`,
    });
  return { userIds, targetName: resolution.targetName };
}

export async function pageIncidentResponders(input: {
  incidentId: string;
  actor: { userId: string; name?: string | null };
  target: ResponderPageTarget;
  resolved: ResolvedPageTarget;
  /** Stable per request, so a retry dedupes onto the same pages instead of paging twice. */
  eventKey: string;
}): Promise<EscalationExecutionResult> {
  const found = await prisma.incident.findUnique({
    where: { id: input.incidentId },
    select: { ...pageNotificationIncidentSelect, visibility: true },
  });
  if (!found) throw new AppError({ code: 'INCIDENT_NOT_FOUND' });
  const { visibility, ...incident } = found;
  const readers = await incidentReaders(input.incidentId, input.resolved.userIds);
  // A private incident is never pushed to someone who cannot open it; a public one may page them
  // (the page carries the title) but does not make them a follower.
  const recipients =
    visibility === 'PRIVATE'
      ? input.resolved.userIds.filter(userId => readers.has(userId))
      : input.resolved.userIds;
  if (recipients.length === 0)
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage:
        input.target.type === 'USER'
          ? 'That person cannot see this private incident, so they were not paged. Give them access first.'
          : `Nobody in ${input.resolved.targetName} can see this private incident, so nobody was paged.`,
    });
  const actorLabel = input.actor.name?.trim() || 'a responder';
  const plan: EscalationNotificationPlan = await planEscalationNotificationIntents({
    incident,
    recipients,
    eventKey: input.eventKey,
    displayMessage: `[OpsKnight] ${actorLabel} paged you for incident: ${incident.title}`,
    generation: incident.escalationGeneration ?? 0,
    stepIndex: incident.currentEscalationStep ?? 0,
  });
  plan.responderPage = true;
  plan.statusAtPage = incident.status;
  plan.pagedAt = new Date();
  const paged = plan.inAppUserIds;
  if (paged.length === 0)
    return {
      outcome: 'NO_ELIGIBLE_RESPONDERS',
      escalated: false,
      reason: 'None of the responders can be reached',
      targetName: input.resolved.targetName,
      targetType: input.target.type,
      targetCount: 0,
    };

  await runSerializableTransaction(async tx => {
    // Re-read inside the transaction: a resolve that raced this request wins.
    const current = await tx.incident.findUnique({
      where: { id: input.incidentId },
      select: { status: true },
    });
    if (!current) throw new AppError({ code: 'INCIDENT_NOT_FOUND' });
    if (current.status === 'RESOLVED')
      throw new AppError({
        code: 'INCIDENT_INVALID_TRANSITION',
        userMessage: 'This incident was resolved, so nobody was paged.',
      });
    await materializeEscalationNotificationIntents(tx, plan);
    // Followers get the incident's updates; an existing watcher keeps their role. Only people who
    // can already read the incident follow it: a page is not an access grant.
    await tx.incidentWatcher.createMany({
      data: paged
        .filter(userId => readers.has(userId))
        .map(userId => ({ incidentId: input.incidentId, userId, role: 'FOLLOWER' })),
      skipDuplicates: true,
    });
    await tx.incidentEvent.create({
      data: {
        incidentId: input.incidentId,
        type: 'ESCALATED',
        message: `Paged ${input.resolved.targetName}${
          input.target.type === 'USER'
            ? ''
            : ` (${paged.length} ${paged.length === 1 ? 'person' : 'people'})`
        } (requested by ${actorLabel})`,
      },
    });
    await enqueueWarRoomSideEffects(
      tx,
      input.incidentId,
      paged
        .filter(userId => readers.has(userId))
        .map(userId => ({ effect: 'WAR_ROOM_INVITE_USER' as const, userId }))
    );
  });

  const notifications = await deliverEscalationNotificationIntents(plan);
  return {
    outcome: 'STEP_EXECUTED',
    escalated: true,
    targetName: input.resolved.targetName,
    targetType: input.target.type,
    targetCount: paged.length,
    notifications,
  };
}
