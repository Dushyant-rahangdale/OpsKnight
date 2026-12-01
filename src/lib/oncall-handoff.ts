import prisma from '@/lib/prisma';
import { logger } from './logger';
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
export async function processShiftRotations(now: Date = new Date()): Promise<ShiftHandoffResult> {
  const result: ShiftHandoffResult = {
    remindersSent: 0,
    rotationsProcessed: 0,
    incidentsReassigned: 0,
  };

  try {
    const pastTime = new Date(now.getTime() - 5 * 60 * 1000); // 5m lookback
    const pastShifts = await getActiveOnCallShifts(pastTime);
    const currentShifts = await getActiveOnCallShifts(now);

    const pastBySchedule = shiftsBySchedule(pastShifts);
    const currentBySchedule = shiftsBySchedule(currentShifts);

    for (const [scheduleId, scheduleCurrentShifts] of currentBySchedule) {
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
          const incidentsToReassign = await prisma.incident.findMany({
            where: {
              serviceId: { in: serviceIds },
              status: 'OPEN',
              assigneeId: { in: [...outgoingUserIds] },
            },
            select: { id: true, title: true, status: true, assigneeId: true },
            orderBy: { createdAt: 'asc' },
            take: MAX_HANDOFF_INCIDENTS,
          });

          const reassigned: typeof incidentsToReassign = [];
          for (const incident of incidentsToReassign) {
            try {
              // Compare-and-set inside the canonical command's transaction: skip if it was
              // acknowledged or reassigned since the read.
              const changed = await runSerializableTransaction(async tx => {
                const current = await tx.incident.findUnique({
                  where: { id: incident.id },
                  select: { status: true },
                });
                if (current?.status !== 'OPEN') return false;
                const assignment = await assignIncidentDomainCommand(
                  {
                    incidentId: incident.id,
                    assigneeId: incomingShift.userId,
                    expectedAssigneeId: incident.assigneeId,
                    actor: { name: `Shift rotation ("${incomingShift.schedule.name}")` },
                  },
                  tx
                );
                return assignment.changed;
              });
              if (!changed) continue;
              reassigned.push(incident);
              result.incidentsReassigned++;
            } catch (error) {
              if (isAppError(error) && error.code === 'INCIDENT_STATE_CONFLICT') continue;
              logger.warn('[OnCall Handoff] Failed to hand off incident', {
                error,
                incidentId: incident.id,
                scheduleId,
              });
            }
          }

          // Send handoff summary digest to incoming responder only if incidents were reassigned
          if (reassigned.length > 0) {
            await createInAppNotifications({
              userIds: [incomingShift.userId],
              type: 'INCIDENT',
              title: 'Shift Handoff: Active Incidents',
              message: `You took over on-call for "${incomingShift.schedule.name}" with ${reassigned.length} active incident(s).`,
              entityType: 'SCHEDULE',
              entityId: scheduleId,
            });

            // Send Shift Handoff Summary Email to incoming responder
            if (
              incomingShift.user.email &&
              incomingShift.user.emailNotificationsEnabled !== false
            ) {
              try {
                const baseUrl = getBaseUrl();
                const scheduleUrl = `${baseUrl}/schedules/${scheduleId}`;
                const subject = `🔄 [Shift Handoff] You are now On-Call for "${incomingShift.schedule.name}" (${reassigned.length} active incidents)`;
                const html = await generateShiftHandoffEmailHTML({
                  userName: incomingShift.user.name || 'Team Member',
                  scheduleName: incomingShift.schedule.name,
                  scheduleUrl,
                  activeIncidents: reassigned.map(inc => ({
                    id: inc.id,
                    title: inc.title,
                    status: inc.status,
                    incidentUrl: `${baseUrl}/incidents/${inc.id}`,
                  })),
                  timeZone: incomingShift.user.timeZone || 'UTC',
                });
                const text = `Shift Handoff: You are now on-call for "${incomingShift.schedule.name}" with ${reassigned.length} active incident(s).\n\nSchedule: ${scheduleUrl}`;

                await enqueueCentralNotification(
                  {
                    category: 'SYSTEM',
                    channel: 'EMAIL',
                    recipientType: 'USER',
                    recipientId: incomingShift.userId,
                    recipientAddress: incomingShift.user.email,
                    userId: incomingShift.userId,
                    templateKey: 'oncall-shift-handoff',
                    sourceType: 'ON_CALL_SCHEDULE',
                    sourceId: scheduleId,
                    eventKey: `${scheduleId}-${incomingShift.userId}-${incomingShift.start.getTime()}-handoff`,
                    displayMessage: `Shift handoff digest for ${incomingShift.schedule.name}`,
                    priority: 2,
                    payload: {
                      kind: 'EMAIL',
                      to: incomingShift.user.email,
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
                  userId: incomingShift.userId,
                  scheduleId,
                });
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
