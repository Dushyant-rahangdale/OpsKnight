/**
 * Who hears about an escalation run that ended with nobody acknowledging, and what they are told.
 *
 * Read-only: the write that ends the run materializes the plan, so the alert exists exactly when
 * the run's terminal state does (once per generation). A run that paged someone ends only after
 * its last level's acknowledgement window (see `planAwaitAcknowledgement` in planner.ts); a run
 * that could reach nobody at all (FAILED) ends, and alerts, at once.
 */
import prisma from '../prisma';
import {
  emptyEscalationNotificationPlan,
  planEscalationNotificationIntents,
  type EscalationNotificationIncident,
  type EscalationNotificationPlan,
  type EscalationPageIntent,
} from './notification-intents';
import { privateIncidentNonReaders } from './responder-page';

const MAX_ALERT_RECIPIENTS = 50;

/** Source type of the alert's durable rows: a notice to leads, not a page of a responder. */
export const ESCALATION_EXHAUSTED_SOURCE_TYPE = 'ESCALATION_EXHAUSTED';

/**
 * The service team's lead, owners and admins (active only, at most 50). A service with no team
 * has nobody to alert: the org admins are deliberately never emailed instead.
 */
export async function escalationExhaustedRecipients(
  teamId: string | null | undefined
): Promise<Array<{ id: string; name: string }>> {
  if (!teamId) return [];
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: {
      teamLead: { select: { id: true, name: true, status: true } },
      members: {
        where: { role: { in: ['OWNER', 'ADMIN'] }, user: { status: 'ACTIVE' } },
        select: { user: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'asc' },
        take: MAX_ALERT_RECIPIENTS,
      },
    },
  });
  const people = new Map<string, string>();
  if (team?.teamLead?.status === 'ACTIVE') people.set(team.teamLead.id, team.teamLead.name);
  for (const member of team?.members ?? []) people.set(member.user.id, member.user.name);
  return [...people].slice(0, MAX_ALERT_RECIPIENTS).map(([id, name]) => ({ id, name }));
}

export function escalationExhaustedTimelineMessage(
  status: 'COMPLETED' | 'FAILED',
  notified: readonly string[],
  hasTeam = true,
  leadsCannotOpenPrivate = false
): string {
  if (notified.length === 0) {
    const reason =
      status === 'FAILED'
        ? 'Escalation failed with nobody acknowledging'
        : 'Escalation ran out with nobody acknowledging';
    if (leadsCannotOpenPrivate)
      return `${reason}. The team lead and owners cannot open this private incident, so nobody was alerted.`;
    return hasTeam
      ? `${reason}. No team lead or owner to alert — give the service's team a lead or owner.`
      : `${reason}. No team lead or owner to alert — assign this service to a team.`;
  }
  const reason =
    status === 'FAILED'
      ? 'Escalation failed with nobody acknowledging'
      : 'Escalation policy exhausted with nobody acknowledging';
  return `${reason}. Alerted ${notified.join(', ')}.`;
}

/**
 * True when a step of this run reached someone. A run whose pages were all held back (low-urgency
 * quiet hours, no low-urgency notification rule, conditions that excluded the incident) has
 * nobody to have ignored them, so its end is not an alert. A MEDIUM/HIGH page that reached nobody
 * (no contact method; quiet hours never hold those) is the worst case and does alert.
 */
export async function escalationRunPaged(
  incidentId: string,
  generation: number,
  urgency?: string | null
): Promise<boolean> {
  return Boolean(
    await prisma.escalationStepAttempt.findFirst({
      where: {
        incidentId,
        generation,
        OR: [
          { outcome: 'NOTIFIED' },
          ...(urgency && urgency !== 'LOW'
            ? [{ outcome: 'FAILED', skipReason: 'NO_CONTACT_METHOD' }]
            : []),
        ],
      },
      select: { stepIndex: true },
    })
  );
}

/**
 * True when a failed run tried to reach someone (a target that resolved to nobody, or an unusable
 * one). A run whose steps were all skipped by their conditions — e.g. a low-urgency incident left
 * for triage — failed by design and is not an alert.
 */
export async function escalationRunTriedToPage(
  incidentId: string,
  generation: number
): Promise<boolean> {
  return Boolean(
    await prisma.escalationStepAttempt.findFirst({
      where: {
        incidentId,
        generation,
        outcome: { not: 'SCHEDULED' },
        OR: [{ skipReason: null }, { skipReason: { not: 'CONDITIONS_NOT_MATCHED' } }],
      },
      select: { stepIndex: true },
    })
  );
}

/**
 * The alert is one notice, not a page: a lead whose personal rules repeat a channel (email now and
 * again a minute later) still gets a single email. Keeps each person's earliest intent per channel
 * and sends it now under the alert's own key (intents arrive sorted by rule delay).
 */
function oneNoticePerChannel(intents: EscalationPageIntent[]): EscalationPageIntent[] {
  const seen = new Set<string>();
  return intents.flatMap(intent => {
    const key = `${intent.userId}:${intent.channel}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const { scheduledAt: _scheduledAt, ruleDelayMinutes: _delay, eventKey: _key, ...now } = intent;
    return [now];
  });
}

export async function planEscalationExhaustedAlert(input: {
  incident: EscalationNotificationIncident & {
    service: { teamId?: string | null } | null;
    assigneeId?: string | null;
    assignee?: { status?: string | null } | null;
  };
  generation: number;
  stepIndex: number;
  status: 'COMPLETED' | 'FAILED';
}): Promise<{ notifications: EscalationNotificationPlan; timelineMessage: string }> {
  const teamId = input.incident.service?.teamId ?? null;
  let recipients = await escalationExhaustedRecipients(teamId);
  const hadRecipients = recipients.length > 0;
  // A private incident's title is only sent to people who can open it.
  if (recipients.length > 0) {
    const visibility = (
      await prisma.incident.findUnique({
        where: { id: input.incident.id },
        select: { visibility: true },
      })
    )?.visibility;
    if (visibility === 'PRIVATE') {
      const blocked = new Set(
        await privateIncidentNonReaders(
          input.incident.id,
          visibility,
          recipients.map(recipient => recipient.id)
        )
      );
      recipients = recipients.filter(recipient => !blocked.has(recipient.id));
    }
  }
  const eventKey = `ESCALATION_EXHAUSTED:${input.incident.id}:${input.generation}`;
  const displayMessage = `[OpsKnight] Nobody acknowledged: ${input.incident.title ?? 'incident'}`;
  let notifications: EscalationNotificationPlan;
  if (recipients.length > 0) {
    notifications = await planEscalationNotificationIntents({
      incident: input.incident,
      recipients: recipients.map(recipient => recipient.id),
      // Email by default; someone without email enabled falls back to their own channels.
      stepChannels: ['EMAIL'],
      eventKey,
      displayMessage,
      generation: input.generation,
      stepIndex: input.stepIndex,
    });
    notifications.intents = oneNoticePerChannel(notifications.intents);
  } else {
    // Nobody to email: only the incident's current owner hears about it, in-app.
    notifications = emptyEscalationNotificationPlan(
      input.incident.id,
      eventKey,
      input.generation,
      input.stepIndex,
      input.incident.createdAt
    );
    notifications.displayMessage = displayMessage;
    if (input.incident.assigneeId && input.incident.assignee?.status === 'ACTIVE')
      notifications.inAppUserIds = [input.incident.assigneeId];
  }
  notifications.inAppTitle = 'Escalation Exhausted';
  notifications.sourceType = ESCALATION_EXHAUSTED_SOURCE_TYPE;
  return {
    notifications,
    timelineMessage: escalationExhaustedTimelineMessage(
      input.status,
      recipients.map(recipient => recipient.name),
      Boolean(teamId),
      hadRecipients && recipients.length === 0
    ),
  };
}
