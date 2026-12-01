import 'server-only';

import prisma from '@/lib/prisma';
import { runSerializableTransaction } from '@/lib/db-utils';
import { logger } from '@/lib/logger';
import { applyIncidentLifecycleCommand } from '@/lib/incidents/lifecycle';

/** Incidents handled per cron tick; the rest wait for the next tick. */
export const ACK_TIMEOUT_BATCH_SIZE = 50;

/**
 * When an acknowledgement times out: the later of the acknowledgement and the newest note, plus the
 * service's timeout. A note is the "further activity" that keeps an acknowledgement alive.
 */
export function ackTimeoutDueAt(input: {
  acknowledgedAt: Date;
  lastNoteAt: Date | null;
  ackTimeoutMinutes: number;
}): Date {
  const lastActivity =
    input.lastNoteAt && input.lastNoteAt > input.acknowledgedAt
      ? input.lastNoteAt
      : input.acknowledgedAt;
  return new Date(lastActivity.getTime() + input.ackTimeoutMinutes * 60_000);
}

export type AckTimeoutResult = 'reverted' | 'not_due' | 'noop';

/** Re-checks one candidate under a serializable transaction and reverts it to OPEN when still due. */
export async function revertTimedOutAcknowledgement(
  incidentId: string,
  now: Date = new Date()
): Promise<AckTimeoutResult> {
  return runSerializableTransaction(async tx => {
    const incident = await tx.incident.findUnique({
      where: { id: incidentId },
      select: {
        status: true,
        acknowledgedAt: true,
        service: { select: { ackTimeoutMinutes: true } },
        notes: { select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    const minutes = incident?.service.ackTimeoutMinutes;
    // Snoozed, suppressed, resolved or already reopened incidents are not acknowledged any more.
    if (!incident || incident.status !== 'ACKNOWLEDGED' || !incident.acknowledgedAt || !minutes)
      return 'noop';
    const dueAt = ackTimeoutDueAt({
      acknowledgedAt: incident.acknowledgedAt,
      lastNoteAt: incident.notes[0]?.createdAt ?? null,
      ackTimeoutMinutes: minutes,
    });
    if (dueAt > now) return 'not_due';

    const result = await applyIncidentLifecycleCommand(tx, {
      incidentId,
      command: 'UNACKNOWLEDGE',
      source: 'SYSTEM',
      expectedStatus: 'ACKNOWLEDGED',
      eventMessage: `Acknowledgement timed out after ${minutes} minute${minutes === 1 ? '' : 's'} with no activity; escalation resumed`,
      now,
    });
    return result.changed ? 'reverted' : 'noop';
  });
}

/**
 * One bounded sweep, run from the leased cron tick. The candidate query is a cheap pre-filter; the
 * per-incident transaction is the authority, so a concurrent ack, note or resolve wins.
 */
export async function processAckTimeouts(
  now: Date = new Date()
): Promise<{ checked: number; reverted: number }> {
  const candidates = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT i.id
    FROM "Incident" i
    JOIN "Service" s ON s.id = i."serviceId"
    WHERE i.status = 'ACKNOWLEDGED'
      AND s."ackTimeoutMinutes" IS NOT NULL
      AND i."acknowledgedAt" IS NOT NULL
      AND i."acknowledgedAt" + make_interval(mins => s."ackTimeoutMinutes") <= ${now}
      AND NOT EXISTS (
        SELECT 1 FROM "IncidentNote" n
        WHERE n."incidentId" = i.id
          AND n."createdAt" + make_interval(mins => s."ackTimeoutMinutes") > ${now}
      )
    ORDER BY i."acknowledgedAt" ASC
    LIMIT ${ACK_TIMEOUT_BATCH_SIZE}
  `;

  let reverted = 0;
  for (const { id } of candidates) {
    try {
      if ((await revertTimedOutAcknowledgement(id, now)) === 'reverted') reverted += 1;
    } catch (error) {
      logger.error('Failed to time out an acknowledgement', {
        component: 'ack-timeout',
        incidentId: id,
        error,
      });
    }
  }
  return { checked: candidates.length, reverted };
}
