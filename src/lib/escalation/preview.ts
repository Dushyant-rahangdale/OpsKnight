/**
 * "Who will be paged": the read-only twin of requestIncidentEscalation. It resolves the same
 * target and runs the same notification planner (channels, quiet hours, reachability) without
 * writing anything, so the confirmation a person sees is what the command will do.
 */
import prisma from '../prisma';
import { AppError } from '../errors';
import { authorizeEscalationTarget } from './authorization';
import { resolveUserActor } from '../authorization-actors';
import { CAPABILITIES } from '../authorization';
import { actorHasCapability } from '../authorization-policy';
import { planEscalationNotificationIntents } from './notification-intents';
import { resolveIncidentResponderRouting } from './routing';
import { resolveEscalationTargetDetailed } from './target-resolution';
import {
  pageNotificationIncidentSelect,
  privateIncidentNonReaders,
  resolveResponderPageTarget,
} from './responder-page';
import { policyNonReaders, privatePolicySwitchMessage } from './policy-switch';
import { MAX_ESCALATION_STEPS } from './automation-snapshot';
import { NEXT_LEVEL, type ManualEscalationTarget } from './manual-target';

export interface EscalationPreview {
  incidentId: string;
  target: ManualEscalationTarget;
  /** False when the command would page nobody; `reason` says why. */
  eligible: boolean;
  reason: string | null;
  targetName: string | null;
  /** "Level 2 of 3 (Payments primary)", "Level 1 of 2 (Database on call)" or null for a page. */
  stepLabel: string | null;
  /** Minutes before level 1 of a switched-to policy pages; 0 is immediately. */
  delayMinutes: number | null;
  /** NEXT_LEVEL on an acknowledged incident withdraws the acknowledgement. */
  willUnacknowledge: boolean;
  /** Policy restarts still available after its last level (null for a page outside the policy). */
  repeatsRemaining: number | null;
  recipients: Array<{
    userId: string;
    name: string;
    channels: string[];
    /** Channels held back by the person's quiet hours (recorded as skipped, not sent). */
    deferredChannels: string[];
    /** True when the person is outside the actor's teams: their channels and quiet hours are not shown. */
    detailHidden?: boolean;
  }>;
  /** Resolved people with no reachable channel, no longer active, or unable to see a private incident. */
  unreachable: Array<{ userId: string; name: string; reason: string }>;
}

type Resolved =
  | { ok: false; reason: string }
  | {
      ok: true;
      userIds: string[];
      targetName: string;
      stepLabel: string | null;
      delayMinutes: number | null;
      stepChannels?: readonly string[];
      repeatsRemaining: number | null;
      /** POLICY: level-1 people who cannot see this private incident (the switch is refused). */
      blockedCount?: number;
    };

export async function previewIncidentEscalation(input: {
  incidentId: string;
  actorId: string;
  target?: ManualEscalationTarget;
}): Promise<EscalationPreview> {
  const target = input.target ?? NEXT_LEVEL;
  await authorizeEscalationTarget({ actorId: input.actorId, incidentId: input.incidentId, target });
  const incident = await prisma.incident.findUnique({
    where: { id: input.incidentId },
    select: {
      ...pageNotificationIncidentSelect,
      escalationStatus: true,
      escalationRepeat: true,
      visibility: true,
    },
  });
  if (!incident) throw new AppError({ code: 'INCIDENT_NOT_FOUND' });

  const willUnacknowledge = target.type === 'NEXT_LEVEL' && incident.status === 'ACKNOWLEDGED';
  const base: EscalationPreview = {
    incidentId: incident.id,
    target,
    eligible: false,
    reason: null,
    targetName: null,
    stepLabel: null,
    delayMinutes: null,
    willUnacknowledge: false,
    repeatsRemaining: null,
    recipients: [],
    unreachable: [],
  };
  const resolved = await resolvePreviewTarget(incident, target, input.actorId);
  if (!resolved.ok) return { ...base, reason: resolved.reason };
  if (resolved.blockedCount)
    return { ...base, reason: privatePolicySwitchMessage(resolved.blockedCount) };

  // Pages and policy levels skip people who cannot open a private incident; show them, with the
  // reason. (A POLICY switch with such people is refused above.)
  const hidden = new Set(
    await privateIncidentNonReaders(incident.id, incident.visibility, resolved.userIds)
  );
  const plan = await planEscalationNotificationIntents({
    incident,
    recipients: resolved.userIds.filter(userId => !hidden.has(userId)),
    stepChannels: resolved.stepChannels as never,
    eventKey: `PREVIEW:${incident.id}`,
    displayMessage: '',
    generation: incident.escalationGeneration ?? 0,
    stepIndex: incident.currentEscalationStep ?? 0,
  });
  const ids = [...new Set([...plan.inAppUserIds, ...plan.unreachableUserIds, ...hidden])];
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, email: true },
    take: ids.length,
  });
  const nameOf = (userId: string) => {
    const user = users.find(row => row.id === userId);
    return user?.name || user?.email || 'Unknown user';
  };
  const visible = await contactDetailVisibility(input.actorId, plan.inAppUserIds);
  const recipients = plan.inAppUserIds.map(userId => {
    const intents = plan.intents.filter(intent => intent.userId === userId);
    if (!visible(userId))
      return {
        userId,
        name: nameOf(userId),
        channels: [],
        deferredChannels: [],
        detailHidden: true,
      };
    return {
      userId,
      name: nameOf(userId),
      channels: intents.filter(intent => !intent.suppressedReason).map(intent => intent.channel),
      deferredChannels: intents
        .filter(intent => intent.suppressedReason)
        .map(intent => intent.channel),
    };
  });
  return {
    ...base,
    eligible: recipients.length > 0,
    reason:
      recipients.length > 0
        ? null
        : hidden.size > 0
          ? 'Nobody resolved for this target can see this private incident.'
          : 'None of the resolved responders can be reached.',
    targetName: resolved.targetName,
    stepLabel: resolved.stepLabel,
    delayMinutes: resolved.delayMinutes,
    willUnacknowledge,
    repeatsRemaining: resolved.repeatsRemaining,
    recipients,
    unreachable: [
      // Only people no page can reach, each with why. Someone whose channels quiet hours hold back
      // is a recipient (shown with deferred channels), not unreachable.
      ...plan.unreachableUserIds
        .filter(
          userId =>
            !plan.intents.some(intent => intent.userId === userId && intent.suppressedReason)
        )
        .map(userId => ({
          userId,
          name: nameOf(userId),
          reason: plan.inAppUserIds.includes(userId)
            ? 'No notification channel enabled; in-app only'
            : 'Not an active user',
        })),
      ...[...hidden].map(userId => ({
        userId,
        name: nameOf(userId),
        reason: 'Cannot see this private incident',
      })),
    ],
  };
}

/**
 * Whose channels and quiet hours the actor may see: their own teams' members, or everyone for an
 * actor who can read every user.
 */
async function contactDetailVisibility(actorId: string, userIds: string[]) {
  const actor = await resolveUserActor(actorId);
  if (actor && actorHasCapability(actor, CAPABILITIES.USER_READ_ALL)) return () => true;
  const teamIds = actor?.teamIds ?? [];
  const shared = teamIds.length
    ? await prisma.teamMember.findMany({
        where: { userId: { in: userIds }, teamId: { in: [...teamIds] } },
        select: { userId: true },
      })
    : [];
  const sameTeam = new Set(shared.map(row => row.userId));
  return (userId: string) => userId === actorId || sameTeam.has(userId);
}

function repeatSuffix(remaining: number): string {
  return remaining > 0 ? `, ${remaining} repeat${remaining === 1 ? '' : 's'} left` : '';
}

async function resolvePreviewTarget(
  incident: {
    id: string;
    status: string;
    serviceId: string;
    currentEscalationStep: number | null;
    escalationStatus: string | null;
    escalationRepeat: number;
    visibility: string;
  },
  target: ManualEscalationTarget,
  actorId: string
): Promise<Resolved> {
  if (incident.status === 'RESOLVED')
    return { ok: false, reason: 'A resolved incident cannot be escalated. Reopen it first.' };

  if (target.type === 'NEXT_LEVEL') {
    if (incident.status !== 'OPEN' && incident.status !== 'ACKNOWLEDGED')
      return {
        ok: false,
        reason: `A ${incident.status.toLowerCase()} incident resumes escalation on its own.`,
      };
    const routing = await resolveIncidentResponderRouting(incident.id, incident.serviceId);
    if (routing.type === 'NO_ESCALATION')
      return { ok: false, reason: 'Automation turned off responder paging for this incident.' };
    const steps = routing.policy?.steps ?? [];
    const index = incident.currentEscalationStep ?? 0;
    const step = steps.at(index);
    if (steps.length === 0) return { ok: false, reason: 'This incident has no escalation policy.' };
    if (!step || (incident.status === 'OPEN' && incident.escalationStatus === 'COMPLETED'))
      return { ok: false, reason: 'No further escalation levels: the policy is exhausted.' };
    const targetId = step.targetUserId ?? step.targetTeamId ?? step.targetScheduleId;
    if (!targetId) return { ok: false, reason: 'The next level has no target configured.' };
    const resolution = await resolveEscalationTargetDetailed({
      targetType: step.targetType,
      targetId,
      notifyOnlyTeamLead: step.notifyOnlyTeamLead,
    });
    if (resolution.outcome === 'INVALID_TARGET')
      return { ok: false, reason: `The next level cannot page: ${resolution.reason}.` };
    const repeatsRemaining = Math.max(
      (routing.policy?.repeatCount ?? 0) - (incident.escalationRepeat ?? 0),
      0
    );
    const stepLabel = `Level ${index + 1} of ${steps.length} (${routing.policy?.name ?? 'policy'})${repeatSuffix(repeatsRemaining)}`;
    if (resolution.outcome === 'NO_ELIGIBLE_RESPONDERS')
      return { ok: false, reason: `Nobody is available for ${resolution.targetName} right now.` };
    return {
      ok: true,
      userIds: resolution.userIds,
      targetName: resolution.targetName,
      stepLabel,
      delayMinutes: 0,
      stepChannels: step.notificationChannels.length > 0 ? step.notificationChannels : undefined,
      repeatsRemaining,
    };
  }

  if (target.type === 'POLICY') {
    const policy = await prisma.escalationPolicy.findUnique({
      where: { id: target.policyId },
      select: {
        name: true,
        archivedAt: true,
        repeatCount: true,
        steps: {
          orderBy: { stepOrder: 'asc' },
          // Every level: a private incident checks them all; level 1 is shown.
          take: MAX_ESCALATION_STEPS,
          select: {
            delayMinutes: true,
            targetType: true,
            targetUserId: true,
            targetTeamId: true,
            targetScheduleId: true,
            notifyOnlyTeamLead: true,
            notificationChannels: true,
          },
        },
        _count: { select: { steps: true } },
      },
    });
    if (!policy || policy.archivedAt)
      return { ok: false, reason: 'That escalation policy was not found.' };
    const step = policy.steps.at(0);
    const targetId = step && (step.targetUserId ?? step.targetTeamId ?? step.targetScheduleId);
    if (!step || !targetId)
      return {
        ok: false,
        reason: 'That escalation policy has no steps, so it cannot page anyone.',
      };
    const resolution = await resolveEscalationTargetDetailed({
      targetType: step.targetType,
      targetId,
      notifyOnlyTeamLead: step.notifyOnlyTeamLead,
    });
    const blocked = await policyNonReaders(incident.id, incident.visibility, policy.steps);
    return {
      ok: true,
      blockedCount: blocked.length,
      userIds: resolution.outcome === 'RESOLVED' ? resolution.userIds : [],
      targetName: policy.name,
      stepLabel: `Level 1 of ${policy._count.steps} (${
        resolution.outcome === 'INVALID_TARGET' ? 'unusable target' : resolution.targetName
      })${repeatSuffix(policy.repeatCount)}`,
      delayMinutes: step.delayMinutes,
      stepChannels: step.notificationChannels.length > 0 ? step.notificationChannels : undefined,
      // A switch starts a fresh run, so every repeat is available again.
      repeatsRemaining: policy.repeatCount,
    };
  }

  try {
    const page = await resolveResponderPageTarget(target, actorId);
    return {
      ok: true,
      userIds: page.userIds,
      targetName: page.targetName,
      stepLabel: null,
      delayMinutes: 0,
      repeatsRemaining: null,
    };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, reason: error.message };
    throw error;
  }
}
