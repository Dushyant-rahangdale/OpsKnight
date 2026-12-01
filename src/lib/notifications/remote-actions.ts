/**
 * Acknowledge or resolve from outside the app: SMS reply, email link, voice key press.
 *
 * Every transport funnels into `applyNotificationAction`: the user is the recipient of the
 * notification (never someone named by the request), the per-incident policy is checked for that
 * user, and one serializable transaction records a replay marker, runs the canonical lifecycle
 * command with `expectedStatus` and writes exactly one audit row. A replayed webhook or a second
 * click hits the replay marker and changes nothing.
 */
import { Prisma, type IncidentStatus } from '@prisma/client';
import prisma from '@/lib/prisma';
import { emitAuditEvent } from '@/lib/audit';
import { AppError } from '@/lib/errors';
import { runSerializableTransaction } from '@/lib/db-utils';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { userMayActOnIncident } from '@/lib/access/user-incident-access';
import { smsReplyCode } from '@/lib/notifications/action-token';
import { notificationEndpointAddressHash } from '@/lib/user-notification-endpoints';
import {
  applyIncidentLifecycleCommand,
  type IncidentLifecycleSource,
} from '@/lib/incidents/lifecycle';

export type RemoteAction = 'ACKNOWLEDGE' | 'RESOLVE';
export type RemoteVia = 'SMS' | 'LINK' | 'VOICE';
export type RemoteActionOutcome =
  | 'DONE'
  | 'ALREADY'
  | 'NOT_ACTIONABLE'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'NEEDS_APP';

export type RemoteActionResult = {
  outcome: RemoteActionOutcome;
  incident?: { id: string; title: string; status: IncidentStatus };
};

const SOURCE: Record<RemoteVia, IncidentLifecycleSource> = {
  SMS: 'SMS',
  LINK: 'EMAIL',
  VOICE: 'VOICE',
};
const VIA_LABEL: Record<RemoteVia, string> = {
  SMS: 'SMS reply',
  LINK: 'email link',
  VOICE: 'voice call',
};

/** Pure: whether the action can still run from this status (or has already happened). */
export function remoteActionState(
  action: RemoteAction,
  status: IncidentStatus
): 'RUN' | 'ALREADY' | 'NOT_ACTIONABLE' {
  if (action === 'ACKNOWLEDGE') {
    if (status === 'OPEN') return 'RUN';
    return status === 'ACKNOWLEDGED' || status === 'RESOLVED' ? 'ALREADY' : 'NOT_ACTIONABLE';
  }
  if (status === 'OPEN' || status === 'ACKNOWLEDGED') return 'RUN';
  return status === 'RESOLVED' ? 'ALREADY' : 'NOT_ACTIONABLE';
}

export async function applyNotificationAction(input: {
  notificationId: string;
  userId: string;
  action: RemoteAction;
  via: RemoteVia;
  /** Provider event or token nonce: the same key never acts twice. */
  replayKey: string;
}): Promise<RemoteActionResult> {
  const notification = await prisma.notification.findFirst({
    where: { id: input.notificationId, userId: input.userId, incidentId: { not: null } },
    select: {
      id: true,
      user: { select: { id: true, name: true, status: true } },
      incident: { select: { id: true, title: true, status: true } },
    },
  });
  const incident = notification?.incident;
  if (!notification?.user || notification.user.status !== 'ACTIVE' || !incident)
    return { outcome: 'NOT_ACTIONABLE' };
  const state = remoteActionState(input.action, incident.status);
  if (state !== 'RUN') return { outcome: state, incident };
  const allowed = await userMayActOnIncident(
    input.userId,
    incident.id,
    input.action === 'ACKNOWLEDGE'
      ? AUTHORIZATION_ACTIONS.INCIDENT_ACKNOWLEDGE
      : AUTHORIZATION_ACTIONS.INCIDENT_RESOLVE
  );
  if (!allowed) return { outcome: 'FORBIDDEN', incident };

  const actorName = notification.user.name || 'responder';
  const verb = input.action === 'ACKNOWLEDGE' ? 'acknowledged' : 'resolved';
  try {
    const result = await runSerializableTransaction(async tx => {
      await tx.notificationProviderFeedback.create({
        data: {
          provider: `notification-action-${input.via.toLowerCase()}`,
          providerEventId: input.replayKey.slice(0, 191),
          eventType: verb,
          occurredAt: new Date(),
          // Not a delivery receipt: nothing for the feedback reconciler to process.
          processedAt: new Date(),
        },
      });
      const lifecycle = await applyIncidentLifecycleCommand(tx, {
        incidentId: incident.id,
        command: input.action,
        source: SOURCE[input.via],
        actor: { id: input.userId, name: notification.user?.name ?? undefined },
        expectedStatus: incident.status,
        eventMessage: `Incident ${verb} by ${actorName} via ${VIA_LABEL[input.via]}`,
        ...(input.action === 'ACKNOWLEDGE'
          ? { ackedNotification: { id: notification.id, via: input.via, userId: input.userId } }
          : {}),
      });
      if (lifecycle.changed)
        await emitAuditEvent(
          {
            action: `incident.${verb}`,
            source: 'INTEGRATION',
            target: { type: 'INCIDENT', id: incident.id },
            actor: { type: 'USER', id: input.userId, name: notification.user?.name ?? null },
            oldValue: { status: lifecycle.previousStatus },
            newValue: { status: lifecycle.status },
            metadata: { channel: SOURCE[input.via], notificationId: notification.id },
          },
          tx
        );
      return lifecycle;
    });
    return {
      outcome: result.changed ? 'DONE' : 'ALREADY',
      incident: { ...incident, status: result.status },
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      return { outcome: 'ALREADY', incident };
    if (error instanceof AppError) {
      if (error.code === 'INCIDENT_TRANSITION_CONFLICT') return { outcome: 'CONFLICT', incident };
      // Required custom fields and similar gates: finish it in the app instead.
      return { outcome: 'NEEDS_APP', incident };
    }
    throw error;
  }
}

const ACK_WORDS = new Set(['4', 'ack', 'acknowledge']);
const RESOLVE_WORDS = new Set(['6', 'res', 'resolve']);

/** "4", "ack 1234", "6 1234", "resolve" ... → action and optional code; anything else → null. */
export function parseSmsReply(body: string): { action: RemoteAction; code?: string } | null {
  const [word = '', code, extra] = body.trim().slice(0, 64).toLowerCase().split(/\s+/);
  if (extra !== undefined || (code !== undefined && !/^\d{4}$/.test(code))) return null;
  const action = ACK_WORDS.has(word) ? 'ACKNOWLEDGE' : RESOLVE_WORDS.has(word) ? 'RESOLVE' : null;
  return action ? { action, ...(code ? { code } : {}) } : null;
}

export const SMS_REPLY_WINDOW_MS = 24 * 60 * 60_000;
const SMS_REPLY_CANDIDATES = 20;

export type SmsReplyTarget =
  | { kind: 'TARGET'; notificationId: string; userId: string }
  | { kind: 'AMBIGUOUS' }
  | { kind: 'NONE' };

/**
 * The SMS page a reply refers to. Never guesses who is replying:
 * - the sender number must belong to exactly one active user (a shared number is ambiguous);
 * - only pages sent to that exact number (recipient hash) in the last day count;
 * - with a code, the code must match one of those pages;
 * - without a code, there must be at most one incident still waiting on the reply.
 */
export async function findSmsReplyTarget(
  from: string,
  code: string | undefined,
  now = new Date()
): Promise<SmsReplyTarget> {
  const owners = await prisma.user.findMany({
    where: { phoneNumber: from, status: 'ACTIVE' },
    select: { id: true },
    take: 2,
  });
  if (owners.length === 0) return { kind: 'NONE' };
  if (owners.length > 1) return { kind: 'AMBIGUOUS' };
  const userId = owners[0].id;
  const rows = await prisma.notification.findMany({
    where: {
      userId,
      channel: 'SMS',
      eventType: 'triggered',
      incidentId: { not: null },
      recipientHash: notificationEndpointAddressHash('SMS', from),
      createdAt: { gte: new Date(now.getTime() - SMS_REPLY_WINDOW_MS) },
    },
    orderBy: { createdAt: 'desc' },
    take: SMS_REPLY_CANDIDATES,
    select: { id: true, incidentId: true, incident: { select: { status: true } } },
  });
  if (code) {
    const matches = rows.filter(row => smsReplyCode(row.id) === code);
    if (matches.length > 1) return { kind: 'AMBIGUOUS' };
    return matches[0] ? { kind: 'TARGET', notificationId: matches[0].id, userId } : { kind: 'NONE' };
  }
  const waiting = rows.filter(
    row => row.incident?.status === 'OPEN' || row.incident?.status === 'ACKNOWLEDGED'
  );
  if (new Set(waiting.map(row => row.incidentId)).size > 1) return { kind: 'AMBIGUOUS' };
  const pick = waiting[0] ?? rows[0];
  return pick ? { kind: 'TARGET', notificationId: pick.id, userId } : { kind: 'NONE' };
}

export function remoteActionMessage(action: RemoteAction, result: RemoteActionResult): string {
  const title = result.incident?.title ? `: ${result.incident.title.slice(0, 80)}` : '';
  const verb = action === 'ACKNOWLEDGE' ? 'acknowledged' : 'resolved';
  switch (result.outcome) {
    case 'DONE':
      return `OpsKnight: incident ${verb}${title}`;
    case 'ALREADY':
      return `OpsKnight: incident already ${result.incident?.status === 'RESOLVED' ? 'resolved' : verb}${title}`;
    case 'FORBIDDEN':
      return 'OpsKnight: you are not allowed to change this incident.';
    case 'CONFLICT':
      return `OpsKnight: the incident changed meanwhile; open OpsKnight${title}`;
    case 'NEEDS_APP':
      return `OpsKnight: this incident must be ${verb} in OpsKnight${title}`;
    default:
      return 'OpsKnight: this page is no longer actionable.';
  }
}
