/**
 * Who hears about an escalation run that ended with nobody acknowledging, and what they are told.
 *
 * Read-only: the commit that ends the run materializes the plan, so the alert exists exactly when
 * the run's terminal state does (once per generation).
 */
import prisma from '../prisma';
import {
  planEscalationNotificationIntents,
  type EscalationNotificationIncident,
  type EscalationNotificationPlan,
} from './notification-intents';
import { privateIncidentNonReaders } from './responder-page';

const MAX_ALERT_RECIPIENTS = 50;

/** The service team's lead, owners and admins; with no team (or nobody in those roles), the org admins. */
export async function escalationExhaustedRecipients(
  teamId: string | null | undefined
): Promise<Array<{ id: string; name: string }>> {
  if (teamId) {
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
    if (people.size > 0)
      return [...people].slice(0, MAX_ALERT_RECIPIENTS).map(([id, name]) => ({ id, name }));
  }
  return prisma.user.findMany({
    where: { role: 'ADMIN', status: 'ACTIVE' },
    select: { id: true, name: true },
    orderBy: { createdAt: 'asc' },
    take: MAX_ALERT_RECIPIENTS,
  });
}

export function escalationExhaustedTimelineMessage(
  status: 'COMPLETED' | 'FAILED',
  notified: readonly string[]
): string {
  const reason =
    status === 'FAILED'
      ? 'Escalation failed with nobody acknowledging'
      : 'Escalation policy exhausted with nobody acknowledging';
  return notified.length > 0
    ? `${reason}. Alerted ${notified.join(', ')}.`
    : `${reason}. No team lead or admin to alert.`;
}

export async function planEscalationExhaustedAlert(input: {
  incident: EscalationNotificationIncident & { service: { teamId?: string | null } | null };
  generation: number;
  stepIndex: number;
  status: 'COMPLETED' | 'FAILED';
}): Promise<{ notifications: EscalationNotificationPlan; timelineMessage: string }> {
  let recipients = await escalationExhaustedRecipients(input.incident.service?.teamId);
  // A private incident's title is only sent to people who can open it; with none left, the org
  // admins (who can read every incident) are told instead.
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
    if (recipients.length === 0) recipients = await escalationExhaustedRecipients(null);
  }
  const notifications = await planEscalationNotificationIntents({
    incident: input.incident,
    recipients: recipients.map(recipient => recipient.id),
    // Email by default; someone without email enabled falls back to their own channels.
    stepChannels: ['EMAIL'],
    eventKey: `ESCALATION_EXHAUSTED:${input.incident.id}:${input.generation}`,
    displayMessage: `[OpsKnight] Nobody acknowledged: ${input.incident.title ?? 'incident'}`,
    generation: input.generation,
    stepIndex: input.stepIndex,
  });
  notifications.inAppTitle = 'Escalation Exhausted';
  return {
    notifications,
    timelineMessage: escalationExhaustedTimelineMessage(
      input.status,
      recipients.map(recipient => recipient.name)
    ),
  };
}
