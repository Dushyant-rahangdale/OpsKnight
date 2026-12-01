import prisma from '@/lib/prisma';
import { logger } from './logger';
import { logAudit } from './audit';
import { getActiveOnCallShifts } from './oncall-shifts';
import { createInAppNotifications } from './in-app-notifications';
import { getBaseUrl } from './env-validation';
import { generateShiftReminderEmailHTML, generateShiftHandoffEmailHTML } from './email';
import { enqueueCentralNotification } from './notification-control-plane';
import { sendHandoffSummaries } from './intelligence/handoff/dispatch';
import { runSerializableTransaction } from './db-utils';
import { assignIncidentDomainCommand } from './incidents/assignment';
import { isAppError } from './errors';
import { warnIfIncomingResponderUnreachable } from './oncall-readiness';

export interface ShiftHandoffResult {
  remindersSent: number;
  rotationsProcessed: number;
  incidentsReassigned: number;
}

function shiftsBySchedule(shifts: Awaited<ReturnType<typeof getActiveOnCallShifts>>) {
  const grouped = new Map<string, typeof shifts>();
  for (const shift of shifts) {
    const existing = grouped.get(shift.scheduleId) ?? [];
    existing.push(shift);
    grouped.set(shift.scheduleId, existing);
  }
  return grouped;
}

const SHIFT_REMINDER_TITLE = 'Upcoming On-Call Shift';
/** One rotation hands off at most this many incidents per run; the rest move on the next run. */
const MAX_HANDOFF_INCIDENTS = 200;
/** Per schedule rotation: batches keep draining until this elapses. */
const HANDOFF_TIME_BUDGET_MS = 20_000;

/**
 * Dispatches advance reminders to incoming responders (e.g. 60m and 15m prior to shift start)
 */
export async function processUpcomingShiftReminders(
  now: Date = new Date(),
  lookaheadMinutes: number = 60
): Promise<number> {
  let remindersSent = 0;
  try {
    const futureTime = new Date(now.getTime() + lookaheadMinutes * 60 * 1000);
    const upcomingShifts = await getActiveOnCallShifts(futureTime);
    const currentShifts = await getActiveOnCallShifts(now);

    const currentBySchedule = shiftsBySchedule(currentShifts);

    for (const shift of upcomingShifts) {
      const currentUserIds = new Set(
        (currentBySchedule.get(shift.scheduleId) ?? []).map(current => current.userId)
      );
      // Only remind if the responder is taking over or shift is starting
      if (!currentUserIds.has(shift.userId)) {
        const minutesUntilStart = Math.max(
          1,
          Math.round((shift.start.getTime() - now.getTime()) / 60000)
        );

        // Deduplicate in-app notification within the last 45 minutes
        const recentNotification =
          typeof prisma.inAppNotification?.findFirst === 'function'
            ? await prisma.inAppNotification.findFirst({
                where: {
                  userId: shift.userId,
                  type: 'SCHEDULE',
                  // Only an earlier reminder suppresses this one, not any other schedule notice
                  // (an override set or a member added) the user received for the same schedule.
                  title: SHIFT_REMINDER_TITLE,
                  entityId: shift.scheduleId,
                  createdAt: { gte: new Date(now.getTime() - 45 * 60 * 1000) },
                },
              })
            : null;

        if (!recentNotification) {
          // Email only for people who have not turned email notifications off.
          if (shift.user.email && shift.user.emailNotificationsEnabled !== false) {
            try {
              const baseUrl = getBaseUrl();
              const scheduleUrl = `${baseUrl}/schedules/${shift.scheduleId}`;
              const subject = `⏰ [Upcoming Shift] You are on-call for "${shift.schedule.name}" in ~${minutesUntilStart}m`;
              const html = await generateShiftReminderEmailHTML({
                userName: shift.user.name || 'Team Member',
                scheduleName: shift.schedule.name,
                scheduleUrl,
                shiftStart: shift.start,
                shiftEnd: shift.end,
                timeZone: shift.user.timeZone || 'UTC',
                minutesUntilStart,
              });
              const text = `Upcoming On-Call Shift: You are scheduled to go on-call for "${shift.schedule.name}" in approximately ${minutesUntilStart} minutes.\n\nSchedule: ${scheduleUrl}`;

              await enqueueCentralNotification(
                {
                  category: 'SYSTEM',
                  channel: 'EMAIL',
                  recipientType: 'USER',
                  recipientId: shift.userId,
                  recipientAddress: shift.user.email,
                  userId: shift.userId,
                  templateKey: 'oncall-shift-reminder',
                  sourceType: 'ON_CALL_SCHEDULE',
                  sourceId: shift.scheduleId,
                  eventKey: `${shift.scheduleId}-${shift.userId}-${shift.start.getTime()}`,
                  displayMessage: `Upcoming shift reminder for ${shift.schedule.name}`,
                  priority: 2,
                  payload: {
                    kind: 'EMAIL',
                    to: shift.user.email,
                    subject,
                    html,
                    text,
                  },
                },
                { dispatchImmediately: true }
              );
            } catch (emailErr) {
              logger.warn('[OnCall Handoff] Failed to send shift reminder email', {
                error: emailErr,
                userId: shift.userId,
                scheduleId: shift.scheduleId,
              });
            }
          }

          await createInAppNotifications({
            userIds: [shift.userId],
            type: 'SCHEDULE',
            title: SHIFT_REMINDER_TITLE,
            message: `You are scheduled to go on-call for "${shift.schedule.name}" in approximately ${minutesUntilStart} minute(s).`,
            entityType: 'SCHEDULE',
            entityId: shift.scheduleId,
          });
          remindersSent++;
          // Readiness rides on the reminder (at most every 45 min); warnings dedupe per shift start.
          try {
            await warnIfIncomingResponderUnreachable(shift);
          } catch (error) {
            logger.warn('[OnCall Handoff] Readiness check failed', {
              error,
              userId: shift.userId,
              scheduleId: shift.scheduleId,
            });
          }
        }
      }
    }
  } catch (error) {
    logger.error('[OnCall Handoff] Error processing upcoming shift reminders', { error });
  }
  return remindersSent;
}

/**
 * Detects completed shift rotations, re-assigns unacknowledged incidents, and logs timeline handoff events
 */
export async function processShiftRotations(
  now: Date = new Date(),
  /** A continuation replays one recorded rotation (same instant, so the same shifts) and skips its digests. */
  continuation?: { scheduleId: string }
): Promise<ShiftHandoffResult> {
  const result: ShiftHandoffResult = {
    remindersSent: 0,
    rotationsProcessed: 0,
    incidentsReassigned: 0,
  };
  if (!continuation)
    await continueUnfinishedHandoffs(result).catch(error =>
      logger.error('[OnCall Handoff] Could not continue an unfinished handoff', { error })
    );

  try {
    const pastTime = new Date(now.getTime() - 5 * 60 * 1000); // 5m lookback
    const pastShifts = await getActiveOnCallShifts(pastTime);
    const currentShifts = await getActiveOnCallShifts(now);

    const pastBySchedule = shiftsBySchedule(pastShifts);
    const currentBySchedule = shiftsBySchedule(currentShifts);

    for (const [scheduleId, scheduleCurrentShifts] of currentBySchedule) {
      if (continuation && continuation.scheduleId !== scheduleId) continue;
      const schedulePastShifts = pastBySchedule.get(scheduleId) ?? [];
      const pastUserIds = new Set(schedulePastShifts.map(shift => shift.userId));
      const currentUserIds = new Set(scheduleCurrentShifts.map(shift => shift.userId));
      const outgoingUserIds = new Set(
        [...pastUserIds].filter(userId => !currentUserIds.has(userId))
      );
      const incomingShifts = scheduleCurrentShifts.filter(shift => !pastUserIds.has(shift.userId));
      const incomingShift = incomingShifts[0];

      if (outgoingUserIds.size > 0 && incomingShift) {
        result.rotationsProcessed++;
        logger.info('[OnCall Handoff] Shift rotation detected', {
          scheduleId,
          scheduleName: incomingShift.schedule.name,
          outgoingUserIds: [...outgoingUserIds],
          incomingUserIds: incomingShifts.map(shift => shift.userId),
        });

        // Find services linked to this schedule through escalation policies
        const policies = await prisma.escalationPolicy.findMany({
          where: {
            steps: {
              some: {
                targetType: 'SCHEDULE',
                targetScheduleId: scheduleId,
              },
            },
          },
          select: {
            id: true,
            services: { select: { id: true } },
          },
        });

        const serviceIds = policies.flatMap(p => p.services.map(s => s.id));
        // Optional Intelligence handoff summary (open and recently resolved incidents, overdue follow-ups)
        // for everyone coming on; independent of whether anything was reassigned.
        if (!continuation)
          await sendHandoffSummaries({
            scheduleId,
            scheduleName: incomingShift.schedule.name,
            serviceIds,
            recipients: incomingShifts.map(shift => ({
              userId: shift.userId,
              email: shift.user.email ?? null,
              shiftStart: shift.start,
            })),
            now,
          });
        if (serviceIds.length > 0) {
          // Only unacknowledged incidents owned by responders who left this schedule move: an
          // ACKNOWLEDGED incident has someone actively working it and must not be taken from them.
          // Keyset paging: handed-off rows leave the filter, so a Prisma cursor + skip would skip a row.
          const findBatch = (after?: { createdAt: Date; id: string }) =>
            prisma.incident.findMany({
              where: {
                serviceId: { in: serviceIds },
                status: 'OPEN',
                assigneeId: { in: [...outgoingUserIds] },
                ...(after
                  ? {
                      OR: [
                        { createdAt: { gt: after.createdAt } },
                        { createdAt: after.createdAt, id: { gt: after.id } },
                      ],
                    }
                  : {}),
              },
              select: {
                id: true,
                title: true,
                status: true,
                assigneeId: true,
                createdAt: true,
              },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              take: MAX_HANDOFF_INCIDENTS,
            });

          // Only reassign to someone who is really coming on, not whoever sorts first.
          incomingShifts.sort((a, b) => a.userId.localeCompare(b.userId));

          // Drain in batches within a time budget. Anything left still belongs to an outgoing
          // owner, so the next tick (the rotation stays visible for the lookback) picks it up.
          const incidentsToReassign: Awaited<ReturnType<typeof findBatch>> = [];
          const deadline = Date.now() + HANDOFF_TIME_BUDGET_MS;
          const reassigned: typeof incidentsToReassign = [];
          const handOffBatch = async (batch: typeof incidentsToReassign) => {
            for (const incident of batch) {
              const outgoingUserId = incident.assigneeId as string;
              const incoming = incomingFor(outgoingUserId, schedulePastShifts, incomingShifts);
              // The move (canonical assignment command: compare-and-set on the outgoing owner, timeline
              // entry, escalation re-arm) and its audit row commit together, so a failed write leaves the
              // incident with its owner and a retry sees it again.
              let moved = false;
              try {
                moved = await runSerializableTransaction(async tx => {
                  const current = await tx.incident.findUnique({
                    where: { id: incident.id },
                    select: { status: true },
                  });
                  // Skip if acknowledged since the read; a manual reassignment fails the expected owner.
                  if (current?.status !== 'OPEN') return false;
                  const assignment = await assignIncidentDomainCommand(
                    {
                      incidentId: incident.id,
                      assigneeId: incoming.userId,
                      expectedAssigneeId: outgoingUserId,
                      actor: { name: `Shift rotation ("${incoming.schedule.name}")` },
                      // The handoff digest below tells both people; no per-incident pings.
                      notify: false,
                    },
                    tx
                  );
                  if (!assignment.changed) return false;
                  await logAudit(
                    {
                      action: 'incident.reassigned_on_handoff',
                      entityType: 'INCIDENT',
                      entityId: incident.id,
                      source: 'SYSTEM',
                      actorId: null,
                      oldValue: { assigneeId: outgoingUserId },
                      newValue: { assigneeId: incoming.userId },
                      details: {
                        reason: 'shift_handoff',
                        scheduleId,
                        scheduleName: incoming.schedule.name,
                        fromUserId: outgoingUserId,
                        toUserId: incoming.userId,
                      },
                    },
                    tx
                  );
                  return true;
                });
              } catch (error) {
                if (!(isAppError(error) && error.code === 'INCIDENT_STATE_CONFLICT')) {
                  logger.warn('[OnCall Handoff] Failed to hand off incident', {
                    error,
                    incidentId: incident.id,
                    scheduleId,
                  });
                }
              }
              if (!moved) continue;
              reassigned.push({ ...incident, assigneeId: incoming.userId });
              result.incidentsReassigned++;
            }
          };

          for (let batch = await findBatch(); batch.length > 0;) {
            incidentsToReassign.push(...batch);
            await handOffBatch(batch);
            if (batch.length < MAX_HANDOFF_INCIDENTS) break;
            if (Date.now() >= deadline) {
              logger.warn('[OnCall Handoff] Time budget reached with incidents left to hand off', {
                scheduleId,
                handled: incidentsToReassign.length,
              });
              // Durable, so a restart or a slow tick past the rotation lookback still finishes it.
              await recordUnfinishedHandoff(scheduleId, now);
              break;
            }
            batch = await findBatch(batch.at(-1));
          }

          // The outgoing responder hears that their unacknowledged incidents moved, and to whom.
          const movedFrom = new Map<string, number>();
          for (const incident of incidentsToReassign) {
            if (!reassigned.some(item => item.id === incident.id)) continue;
            movedFrom.set(incident.assigneeId!, (movedFrom.get(incident.assigneeId!) ?? 0) + 1);
          }
          for (const [userId, count] of movedFrom) {
            await createInAppNotifications({
              userIds: [userId],
              type: 'INCIDENT',
              title: 'Shift Handoff: Incidents handed over',
              message: `Your shift on "${incomingShift.schedule.name}" ended; ${count} unacknowledged incident(s) moved to the incoming responder. Acknowledge an incident to keep it.`,
              entityType: 'SCHEDULE',
              entityId: scheduleId,
            });
          }

          // Send handoff summary digest to each incoming responder who received incidents
          if (reassigned.length > 0) {
            const reassignedByUser = new Map<string, typeof reassigned>();
            for (const incident of reassigned) {
              const list = reassignedByUser.get(incident.assigneeId!) ?? [];
              list.push(incident);
              reassignedByUser.set(incident.assigneeId!, list);
            }

            for (const [userId, userIncidents] of reassignedByUser) {
              const targetShift = incomingShifts.find(s => s.userId === userId) ?? incomingShift;
              await createInAppNotifications({
                userIds: [userId],
                type: 'INCIDENT',
                title: 'Shift Handoff: Active Incidents',
                message: `You took over on-call for "${targetShift.schedule.name}" with ${userIncidents.length} active incident(s).`,
                entityType: 'SCHEDULE',
                entityId: scheduleId,
              });

              // Send Shift Handoff Summary Email to incoming responder
              if (targetShift.user.email && targetShift.user.emailNotificationsEnabled !== false) {
                try {
                  const baseUrl = getBaseUrl();
                  const scheduleUrl = `${baseUrl}/schedules/${scheduleId}`;
                  const subject = `🔄 [Shift Handoff] You are now On-Call for "${targetShift.schedule.name}" (${userIncidents.length} active incidents)`;
                  const html = await generateShiftHandoffEmailHTML({
                    userName: targetShift.user.name || 'Team Member',
                    scheduleName: targetShift.schedule.name,
                    scheduleUrl,
                    activeIncidents: userIncidents.map(inc => ({
                      id: inc.id,
                      title: inc.title,
                      status: inc.status,
                      incidentUrl: `${baseUrl}/incidents/${inc.id}`,
                    })),
                    timeZone: targetShift.user.timeZone || 'UTC',
                  });
                  const text = `Shift Handoff: You are now on-call for "${targetShift.schedule.name}" with ${userIncidents.length} active incident(s).\n\nSchedule: ${scheduleUrl}`;

                  await enqueueCentralNotification(
                    {
                      category: 'SYSTEM',
                      channel: 'EMAIL',
                      recipientType: 'USER',
                      recipientId: userId,
                      recipientAddress: targetShift.user.email,
                      userId,
                      templateKey: 'oncall-shift-handoff',
                      sourceType: 'ON_CALL_SCHEDULE',
                      sourceId: scheduleId,
                      eventKey: `${scheduleId}-${userId}-${targetShift.start.getTime()}-handoff`,
                      displayMessage: `Shift handoff digest for ${targetShift.schedule.name}`,
                      priority: 2,
                      payload: {
                        kind: 'EMAIL',
                        to: targetShift.user.email,
                        subject,
                        html,
                        text,
                      },
                    },
                    { dispatchImmediately: true }
                  );
                } catch (emailErr) {
                  logger.warn('[OnCall Handoff] Failed to send shift handoff email', {
                    error: emailErr,
                    userId,
                    scheduleId,
                  });
                }
              }
            }
          }
        }
      }
    }
  } catch (error) {
    logger.error('[OnCall Handoff] Error processing shift rotations', { error });
  }

  return result;
}

const UNFINISHED_HANDOFF_PREFIX = 'oncall-handoff-continuation:';
const unfinishedHandoffId = (scheduleId: string, at: Date) =>
  `${UNFINISHED_HANDOFF_PREFIX}${scheduleId}:${at.getTime()}`;

/**
 * A rotation that ran out of time is recorded as an inert receipt row (COMPLETED, so no worker
 * runs it); every later tick replays it at its own instant until its incidents are drained.
 */
async function recordUnfinishedHandoff(scheduleId: string, at: Date): Promise<void> {
  const id = unfinishedHandoffId(scheduleId, at);
  await prisma.backgroundJob.upsert({
    where: { id },
    update: {},
    create: {
      id,
      type: 'SCHEDULED_TASK',
      status: 'COMPLETED',
      scheduledAt: at,
      completedAt: at,
      maxAttempts: 1,
      payload: { task: 'ONCALL_HANDOFF_CONTINUATION', scheduleId, at: at.toISOString() },
    },
  });
}

async function clearUnfinishedHandoff(scheduleId: string, at: Date): Promise<void> {
  await prisma.backgroundJob.deleteMany({ where: { id: unfinishedHandoffId(scheduleId, at) } });
}

async function continueUnfinishedHandoffs(result: ShiftHandoffResult): Promise<void> {
  const pending = await prisma.backgroundJob.findMany({
    where: { id: { startsWith: UNFINISHED_HANDOFF_PREFIX } },
    select: { payload: true },
    orderBy: { scheduledAt: 'asc' },
    take: 5,
  });
  for (const row of pending) {
    const payload = row.payload as { scheduleId?: unknown; at?: unknown } | null;
    if (typeof payload?.scheduleId !== 'string' || typeof payload.at !== 'string') continue;
    const at = new Date(payload.at);
    // Cleared first; a replay that runs out of time again records it again.
    await clearUnfinishedHandoff(payload.scheduleId, at);
    const replay = await processShiftRotations(at, { scheduleId: payload.scheduleId });
    result.incidentsReassigned += replay.incidentsReassigned;
  }
}

type HandoffShift = Awaited<ReturnType<typeof getActiveOnCallShifts>>[number];

/**
 * Who takes over from `outgoingUserId`: the person now on the same layer they were on, so a
 * schedule with several layers hands each incident to its own layer's successor. Falls back to
 * the first incoming responder in a stable order.
 */
function incomingFor(
  outgoingUserId: string,
  pastShifts: HandoffShift[],
  incomingShifts: HandoffShift[]
): HandoffShift {
  const layerId = pastShifts.find(shift => shift.userId === outgoingUserId)?.layerId;
  return (layerId && incomingShifts.find(shift => shift.layerId === layerId)) || incomingShifts[0];
}
