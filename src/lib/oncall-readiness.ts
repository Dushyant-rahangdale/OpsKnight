/**
 * On-call readiness (S12).
 *
 * (a) Before a shift starts, the incoming responder must have at least one channel that can reach
 *     them for a high-urgency page (voice, SMS or push: enabled, configured, endpoint healthy). If
 *     not, they and the schedule owners hear about it once per shift.
 * (b) Schedules that an escalation policy pages are checked for uncovered days in the next 7 days;
 *     owners hear about each gap day once. Gap detection reuses `findCoverageGapDays`, the same
 *     implementation as the schedule health check and the coverage-gap insight.
 */
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { createInAppNotifications } from '@/lib/in-app-notifications';
import { getUserNotificationChannels } from '@/lib/user-notifications';
import { getWindowOnCallShifts } from '@/lib/oncall-shifts';
import { findCoverageGapDays } from '@/lib/oncall-load/coverage';
import { addDaysToDateKey, formatDateKeyInTimeZone, startOfDayFromDateKey } from '@/lib/timezone';
import type { NotificationChannel } from '@/lib/notifications';

const HIGH_URGENCY_CHANNELS: readonly NotificationChannel[] = ['VOICE', 'SMS', 'PUSH'];
export const COVERAGE_GAP_WARNING_DAYS = 7;
/** Bounded sweep: schedules checked per run. */
const GAP_CURSOR_KEY = 'oncall.coverage_gap_cursor';
const MAX_GAP_SCHEDULES = 100;
const GAP_SWEEP_INTERVAL_MS = 60 * 60_000;
let lastGapSweepAt = 0;

/** Pure: can any of these channels wake someone for a high-urgency page? */
export function canBePagedUrgently(channels: readonly NotificationChannel[]): boolean {
  return channels.some(channel => HIGH_URGENCY_CHANNELS.includes(channel));
}

/** Active owners of the teams whose services page this schedule (the cover-request audience). */
export async function scheduleOwnerIds(scheduleId: string): Promise<string[]> {
  const owners = await prisma.teamMember.findMany({
    where: {
      role: 'OWNER',
      user: { status: 'ACTIVE' },
      team: {
        services: { some: { policy: { steps: { some: { targetScheduleId: scheduleId } } } } },
      },
    },
    select: { userId: true },
    take: 50,
  });
  return [...new Set(owners.map(owner => owner.userId))];
}

/**
 * Warns when the incoming responder cannot be paged urgently. Idempotent per (schedule, user,
 * shift start). Returns true when a warning was issued.
 */
export async function warnIfIncomingResponderUnreachable(shift: {
  scheduleId: string;
  userId: string;
  start: Date;
  schedule: { name: string };
  user: { name?: string | null };
}): Promise<boolean> {
  const channels = await getUserNotificationChannels(shift.userId);
  if (canBePagedUrgently(channels)) return false;
  const dedupeKey = `oncall-unreachable:${shift.scheduleId}:${shift.userId}:${shift.start.toISOString()}`;
  await createInAppNotifications({
    userIds: [shift.userId],
    type: 'SCHEDULE',
    title: 'You cannot be paged',
    message: `Your on-call shift for "${shift.schedule.name}" starts soon, but no phone call, SMS or push channel can reach you. Enable and test one under Profile → Notifications.`,
    entityType: 'SCHEDULE',
    entityId: shift.scheduleId,
    dedupeKey,
  });
  const owners = (await scheduleOwnerIds(shift.scheduleId)).filter(id => id !== shift.userId);
  if (owners.length > 0)
    await createInAppNotifications({
      userIds: owners,
      type: 'SCHEDULE',
      title: 'Incoming on-call cannot be paged',
      message: `${shift.user.name || 'The incoming responder'} goes on call for "${shift.schedule.name}" soon but has no working phone call, SMS or push channel.`,
      entityType: 'SCHEDULE',
      entityId: shift.scheduleId,
      dedupeKey,
    });
  logger.warn('oncall.readiness.unreachable', {
    scheduleId: shift.scheduleId,
    userId: shift.userId,
  });
  return true;
}

/**
 * Notifies schedule owners about uncovered days in the next week on schedules an escalation policy
 * pages. At most once an hour per process; each (schedule, day) is announced once.
 */
export async function warnCoverageGaps(now: Date = new Date(), force = false): Promise<number> {
  if (!force && now.getTime() - lastGapSweepAt < GAP_SWEEP_INTERVAL_MS) return 0;
  lastGapSweepAt = now.getTime();
  let warned = 0;
  // A rotating cursor, so a workspace with more schedules than one batch still gets every one checked.
  const cursorRow = await prisma.systemConfig.findUnique({ where: { key: GAP_CURSOR_KEY } });
  const after = (cursorRow?.value as { after?: unknown } | null)?.after;
  const pagedWhere = { escalationRules: { some: {} }, layers: { some: {} } };
  const page = (cursor: string | null) =>
    prisma.onCallSchedule.findMany({
      where: cursor ? { ...pagedWhere, id: { gt: cursor } } : pagedWhere,
      select: { id: true, name: true, timeZone: true },
      orderBy: { id: 'asc' },
      take: MAX_GAP_SCHEDULES,
    });
  let schedules = await page(typeof after === 'string' ? after : null);
  // Past the end: wrap around to the start.
  if (schedules.length === 0 && typeof after === 'string') schedules = await page(null);
  const next = schedules.length === MAX_GAP_SCHEDULES ? schedules.at(-1)!.id : null;
  for (const schedule of schedules) {
    try {
      // Whole days in the schedule's zone, as findCoverageGapDays judges them.
      const zone = schedule.timeZone || 'UTC';
      const todayKey = formatDateKeyInTimeZone(now, zone);
      const from = startOfDayFromDateKey(todayKey, zone);
      const to = startOfDayFromDateKey(addDaysToDateKey(todayKey, COVERAGE_GAP_WARNING_DAYS), zone);
      const shifts = await getWindowOnCallShifts(from, to, schedule.id);
      const gapDays = findCoverageGapDays(
        shifts,
        schedule.timeZone,
        now,
        COVERAGE_GAP_WARNING_DAYS
      );
      if (gapDays.length === 0) continue;
      const owners = await scheduleOwnerIds(schedule.id);
      if (owners.length === 0) continue;
      for (const day of gapDays) {
        await createInAppNotifications({
          userIds: owners,
          type: 'SCHEDULE',
          title: 'On-call coverage gap',
          message: `Nobody is on call for part of ${day} on "${schedule.name}". Pages routed there during the gap reach nobody; add an override or extend a layer.`,
          entityType: 'SCHEDULE',
          entityId: schedule.id,
          dedupeKey: `oncall-gap:${schedule.id}:${day}`,
        });
        warned += 1;
      }
    } catch (error) {
      logger.warn('oncall.readiness.gap_check_failed', { scheduleId: schedule.id, error });
    }
  }
  // Advance only after the batch ran, so a crash mid-batch rechecks it rather than skipping it.
  await prisma.systemConfig.upsert({
    where: { key: GAP_CURSOR_KEY },
    create: { key: GAP_CURSOR_KEY, value: { after: next } },
    update: { value: { after: next } },
  });
  return warned;
}
