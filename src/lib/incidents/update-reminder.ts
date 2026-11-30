import 'server-only';

import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { runSerializableTransaction } from '@/lib/db-utils';
import { logger } from '@/lib/logger';
import { createInAppNotifications } from '@/lib/in-app-notifications';
import { enqueueWarRoomSideEffects } from '@/lib/event-outbox';
import { formatInactivityWindow } from '@/lib/incidents/service-hygiene';

const UPDATE_REMINDER_BATCH_SIZE = 100;
const MAX_TITLE_IN_NOTICE = 120;

/**
 * Which open incidents get update reminders. S6 hook: when major incidents land, widen this to
 * `(i.priority IN ('P1', 'P2') OR i."majorDeclaredAt" IS NOT NULL)`.
 */
const UPDATE_REMINDER_ELIGIBILITY = Prisma.sql`i.priority IN ('P1', 'P2')`;

type DueIncident = {
  id: string;
  title: string;
  priority: string | null;
  assigneeId: string | null;
  minutes: number;
  reminderSentAt: Date | null;
};

/**
 * OPEN/ACKNOWLEDGED eligible incidents on services with reminders on whose last update (a status
 * page post linked to the incident, or a note; the incident's creation before either) and last
 * reminder are both older than the service's window. Each probe is a top-1 index read per incident.
 */
function dueIncidentsSql(now: Date, scope: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    SELECT i.id, i.title, i.priority, i."assigneeId", s."updateReminderMinutes" AS minutes,
           i."updateReminderSentAt" AS "reminderSentAt"
    FROM "Service" s
    JOIN "Incident" i ON i."serviceId" = s.id AND i.status IN ('OPEN', 'ACKNOWLEDGED')
    CROSS JOIN LATERAL (
      SELECT (${now}::timestamptz AT TIME ZONE 'UTC') - make_interval(mins => s."updateReminderMinutes") AS cutoff
    ) w
    WHERE s."updateReminderMinutes" IS NOT NULL
      AND ${UPDATE_REMINDER_ELIGIBILITY}
      AND i."createdAt" <= w.cutoff
      AND (i."updateReminderSentAt" IS NULL OR i."updateReminderSentAt" <= w.cutoff)
      AND NOT EXISTS (
        SELECT 1 FROM "IncidentNote" n WHERE n."incidentId" = i.id AND n."createdAt" > w.cutoff
      )
      AND NOT EXISTS (
        SELECT 1 FROM "StatusPageAnnouncement" a WHERE a."incidentId" = i.id AND a."createdAt" > w.cutoff
      )
      ${scope}`;
}

export type UpdateReminderOutcome = 'sent' | 'not_due';

/** Claims the window with a compare-and-set on the reminder stamp, so each window reminds once. */
export async function sendIncidentUpdateReminderIfDue(
  incidentId: string,
  now: Date = new Date()
): Promise<UpdateReminderOutcome> {
  return runSerializableTransaction(async tx => {
    const [due] = await tx.$queryRaw<DueIncident[]>(
      dueIncidentsSql(now, Prisma.sql`AND i.id = ${incidentId}`)
    );
    if (!due) return 'not_due';

    const claimed = await tx.incident.updateMany({
      where: { id: incidentId, updateReminderSentAt: due.reminderSentAt },
      data: { updateReminderSentAt: now },
    });
    if (claimed.count !== 1) return 'not_due';

    const commander = await tx.incidentRoleAssignment.findUnique({
      where: { incidentId_roleKey: { incidentId, roleKey: 'COMMANDER' } },
      select: { userId: true },
    });
    const recipientId = commander?.userId ?? due.assigneeId;
    const window = formatInactivityWindow(due.minutes);
    const title = due.title.slice(0, MAX_TITLE_IN_NOTICE);

    if (recipientId) {
      await createInAppNotifications(
        {
          userIds: [recipientId],
          type: 'INCIDENT',
          title: 'Incident update due',
          message: `No update on ${due.priority ?? 'this'} incident "${title}" for ${window}. Post a status update or add a note.`,
          entityType: 'INCIDENT',
          entityId: incidentId,
          dedupeKey: `incident-update-reminder:${incidentId}:${now.getTime()}`,
        },
        tx
      );
    }
    await enqueueWarRoomSideEffects(tx, incidentId, [
      {
        effect: 'WAR_ROOM_MESSAGE',
        message: `⏰ *Update due:* no status update or note for ${window}. ${
          commander ? 'Incident commander' : 'Owner'
        }, please post an update.`,
      },
    ]);
    return 'sent';
  });
}

export async function processIncidentUpdateReminders(
  now: Date = new Date()
): Promise<{ sent: number; candidates: number }> {
  const due = await prisma.$queryRaw<DueIncident[]>(
    dueIncidentsSql(now, Prisma.sql`ORDER BY i."createdAt" ASC LIMIT ${UPDATE_REMINDER_BATCH_SIZE}`)
  );

  let sent = 0;
  for (const incident of due) {
    try {
      if ((await sendIncidentUpdateReminderIfDue(incident.id, now)) === 'sent') sent += 1;
    } catch (error) {
      logger.error('Failed to send incident update reminder', {
        component: 'update-reminder',
        incidentId: incident.id,
        error,
      });
    }
  }
  return { sent, candidates: due.length };
}
