import 'server-only';

import type { ReportScheduleCadence } from '@prisma/client';
import { z } from 'zod';
import { renderEmail } from '@/emails/render';
import { ReportDashboardEmail } from '@/emails/templates/report-dashboard';
import { parseAnalyticsParams } from '@/lib/analytics/params';
import { dashboardReadWhere } from '@/lib/api-v2/dashboards';
import { logAudit } from '@/lib/audit';
import { resolveUserActor } from '@/lib/authorization-actors';
import { CAPABILITIES } from '@/lib/authorization';
import {
  actorHasCapability,
  authorize,
  AUTHORIZATION_ACTIONS,
  type AuthorizationActor,
} from '@/lib/authorization-policy';
import { decryptStoredSecret, encrypt } from '@/lib/encryption';
import { getBaseUrl } from '@/lib/env-validation';
import { AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { enqueueCentralNotification } from '@/lib/notification-control-plane';
import prisma from '@/lib/prisma';
import { isChatWebhookHost, type ChatChannel } from '@/lib/status-pages/subscriber-channel-policy';
import { chatMessageBody } from '@/lib/status-pages/subscriber-channels';
import { validateSubscriberWebhookUrl } from '@/lib/status-pages/subscriber-webhooks';
import {
  formatDateKeyInTimeZone,
  getUserTimeZone,
  isValidTimeZone,
  resolveLocalDateTimeInTimeZone,
} from '@/lib/timezone';
import { mergeFilterQuery } from './dashboard-model';
import { getDashboard } from './dashboards';
import { resolveWidgets } from './resolve';
import { summarizeDashboard, summaryText } from './summary';
import { modelFactsFor, scheduleSummary } from '@/lib/intelligence/helpers/dashboard-summary';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';

/**
 * Scheduled dashboard delivery. Each email recipient gets the numbers as they themselves may
 * see them (like the saved-view weekly report), and only if they can open the dashboard. A
 * Slack or Teams channel has no person behind it, so it gets the owner's view; scheduling a
 * channel therefore needs report management and is audited.
 */

export const MAX_RECIPIENTS = 25;
export const MAX_SCHEDULES_PER_DASHBOARD = 10;
const DUE_BATCH = 10;

export const scheduleInputSchema = z.object({
  cadence: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']),
  hour: z.number().int().min(0).max(23),
  weekday: z.number().int().min(1).max(7).default(1),
  dayOfMonth: z.number().int().min(1).max(28).default(1),
  timeZone: z.string().max(64).refine(isValidTimeZone, 'Pick a valid timezone'),
  /** Overrides the dashboard's period only (e.g. range=7d); empty = the dashboard's filters. */
  filters: z.string().max(2000).default(''),
  recipientUserIds: z.array(z.string().min(1).max(64)).max(MAX_RECIPIENTS).default([]),
  chat: z
    .object({
      channel: z.enum(['SLACK', 'MICROSOFT_TEAMS']),
      /** Omitted on update to keep the stored webhook. */
      url: z.string().trim().max(2048).optional(),
    })
    .nullable()
    .default(null),
  enabled: z.boolean().default(true),
  /** Opt-in AI paragraph above the numbers (needs the AI helpers switch on to be sent). */
  aiSummary: z.boolean().default(false),
});

export type ScheduleInput = z.infer<typeof scheduleInputSchema>;

export type ScheduleView = {
  id: string;
  dashboardId: string;
  dashboardName: string;
  cadence: ReportScheduleCadence;
  hour: number;
  weekday: number;
  dayOfMonth: number;
  timeZone: string;
  filters: string;
  recipients: Array<{ id: string; name: string }>;
  chatChannel: ChatChannel | null;
  enabled: boolean;
  aiSummary: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  mine: boolean;
};

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function cadenceLabel(schedule: {
  cadence: ReportScheduleCadence;
  hour: number;
  weekday: number;
  dayOfMonth: number;
}) {
  const time = `${String(schedule.hour).padStart(2, '0')}:00`;
  if (schedule.cadence === 'DAILY') return `Daily at ${time}`;
  if (schedule.cadence === 'WEEKLY')
    return `${WEEKDAYS[schedule.weekday - 1] ?? 'Monday'}s at ${time}`;
  return `Monthly on day ${schedule.dayOfMonth} at ${time}`;
}

/** The next local time matching the cadence, strictly after `after`. DST gaps resolve forward. */
export function nextRunAt(
  schedule: {
    cadence: ReportScheduleCadence;
    hour: number;
    weekday: number;
    dayOfMonth: number;
    timeZone: string;
  },
  after: Date
): Date {
  const timeZone = isValidTimeZone(schedule.timeZone) ? schedule.timeZone : 'UTC';
  const [year, month, day] = formatDateKeyInTimeZone(after, timeZone).split('-').map(Number);
  for (let offset = 0; offset <= 62; offset += 1) {
    const date = new Date(Date.UTC(year, month - 1, day + offset));
    const isoWeekday = ((date.getUTCDay() + 6) % 7) + 1;
    const matches =
      schedule.cadence === 'DAILY' ||
      (schedule.cadence === 'WEEKLY' && isoWeekday === schedule.weekday) ||
      (schedule.cadence === 'MONTHLY' && date.getUTCDate() === schedule.dayOfMonth);
    if (!matches) continue;
    const candidate = resolveLocalDateTimeInTimeZone(
      {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour: schedule.hour,
        minute: 0,
      },
      timeZone,
      'compatible'
    );
    if (candidate && candidate.getTime() > after.getTime()) return candidate;
  }
  // Unreachable for valid input (a match exists within any 62-day span).
  return new Date(after.getTime() + 86_400_000);
}

function requireScheduler(actor: AuthorizationActor) {
  if (!actorHasCapability(actor, CAPABILITIES.REPORT_MANAGE)) {
    throw new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'You need permission to manage reports to schedule dashboards.',
    });
  }
}

async function chatTarget(
  chat: ScheduleInput['chat'],
  existing?: { channel: string | null; target: string | null } | null
) {
  if (!chat) return { chatChannel: null, chatTargetEncrypted: null };
  if (!chat.url) {
    // A stored webhook is only kept for the same kind of channel.
    if (!existing?.target || existing.channel !== chat.channel) {
      throw new AppError({
        code: 'VALIDATION_FAILED',
        userMessage: 'Enter the channel’s incoming-webhook URL.',
      });
    }
    return { chatChannel: chat.channel, chatTargetEncrypted: existing.target };
  }
  const checked = await validateSubscriberWebhookUrl(chat.url);
  if (!checked.ok || !isChatWebhookHost(chat.channel, checked.url)) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage:
        chat.channel === 'SLACK'
          ? 'Enter a Slack incoming-webhook URL (https://hooks.slack.com/…).'
          : 'Enter a Microsoft Teams incoming-webhook or Workflows URL.',
    });
  }
  return { chatChannel: chat.channel, chatTargetEncrypted: await encrypt(checked.url.toString()) };
}

async function validRecipients(ids: readonly string[]) {
  if (!ids.length) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(ids)] }, status: 'ACTIVE' },
    select: { id: true },
  });
  return users.map(user => user.id);
}

export async function listSchedules(
  actor: AuthorizationActor,
  options: { dashboardId?: string } = {}
): Promise<ScheduleView[]> {
  const rows = await prisma.reportSchedule.findMany({
    where: {
      ...(options.dashboardId ? { dashboardId: options.dashboardId } : {}),
      // Your own schedules, plus ones that send to you.
      OR: [{ ownerId: actor.id }, { recipientUserIds: { has: actor.id } }],
      dashboard: dashboardReadWhere(actor),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: { dashboard: { select: { name: true } } },
  });
  const people = await prisma.user.findMany({
    where: { id: { in: [...new Set(rows.flatMap(row => row.recipientUserIds))] } },
    select: { id: true, name: true, email: true },
  });
  const nameOf = new Map(people.map(person => [person.id, person.name || person.email]));
  return rows.map(row => ({
    id: row.id,
    dashboardId: row.dashboardId,
    dashboardName: row.dashboard.name,
    cadence: row.cadence,
    hour: row.hour,
    weekday: row.weekday,
    dayOfMonth: row.dayOfMonth,
    timeZone: row.timeZone,
    filters: row.filters,
    recipients: row.recipientUserIds.map(id => ({ id, name: nameOf.get(id) ?? 'Removed user' })),
    chatChannel: (row.chatChannel as ChatChannel | null) ?? null,
    enabled: row.enabled,
    aiSummary: row.aiSummary,
    nextRunAt: row.nextRunAt.toISOString(),
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    lastStatus: row.lastStatus,
    lastError: row.ownerId === actor.id ? row.lastError : null,
    mine: row.ownerId === actor.id,
  }));
}

export async function upsertSchedule(
  actor: AuthorizationActor,
  dashboardId: string,
  scheduleId: string | null,
  raw: unknown
): Promise<{ id: string }> {
  requireScheduler(actor);
  const input = scheduleInputSchema.parse(raw);
  const dashboard = await prisma.dashboard.findFirst({
    where: { AND: [{ id: dashboardId }, dashboardReadWhere(actor)] },
    select: { id: true, _count: { select: { schedules: true } } },
  });
  if (!dashboard)
    throw new AppError({ code: 'RESOURCE_NOT_FOUND', userMessage: 'Dashboard not found.' });
  const existing = scheduleId
    ? await prisma.reportSchedule.findFirst({
        where: { id: scheduleId, ownerId: actor.id, dashboardId },
      })
    : null;
  if (scheduleId && !existing)
    throw new AppError({ code: 'RESOURCE_NOT_FOUND', userMessage: 'Schedule not found.' });
  if (!existing && dashboard._count.schedules >= MAX_SCHEDULES_PER_DASHBOARD) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage: `A dashboard can have at most ${MAX_SCHEDULES_PER_DASHBOARD} schedules.`,
    });
  }
  const recipients = await validRecipients(input.recipientUserIds);
  const chat = await chatTarget(
    input.chat,
    existing ? { channel: existing.chatChannel, target: existing.chatTargetEncrypted } : null
  );
  if (!recipients.length && !chat.chatChannel) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage: 'Add at least one person or a channel.',
    });
  }
  const data = {
    cadence: input.cadence,
    hour: input.hour,
    weekday: input.weekday,
    dayOfMonth: input.dayOfMonth,
    timeZone: input.timeZone,
    filters: input.filters,
    recipientUserIds: recipients,
    ...chat,
    enabled: input.enabled,
    aiSummary: input.aiSummary,
    nextRunAt: nextRunAt(input, new Date()),
    // An edit starts a fresh slot; any retry of an older failed run is dropped.
    pendingRunAt: null,
    failedAttempts: 0,
  };
  const row = existing
    ? await prisma.reportSchedule.update({ where: { id: existing.id }, data, select: { id: true } })
    : await prisma.reportSchedule.create({
        data: { ...data, dashboardId, ownerId: actor.id },
        select: { id: true },
      });
  await logAudit({
    action: existing ? 'report_schedule.updated' : 'report_schedule.created',
    entityType: 'DASHBOARD',
    entityId: dashboardId,
    actorId: actor.id,
    source: 'UI',
    details: {
      scheduleId: row.id,
      cadence: input.cadence,
      recipients: recipients.length,
      chatChannel: chat.chatChannel,
    },
  });
  return row;
}

export async function deleteSchedule(actor: AuthorizationActor, scheduleId: string) {
  const row = await prisma.reportSchedule.findFirst({
    where: { id: scheduleId, ownerId: actor.id },
  });
  if (!row) throw new AppError({ code: 'RESOURCE_NOT_FOUND', userMessage: 'Schedule not found.' });
  await prisma.reportSchedule.delete({ where: { id: row.id } });
  await logAudit({
    action: 'report_schedule.deleted',
    entityType: 'DASHBOARD',
    entityId: row.dashboardId,
    actorId: actor.id,
    source: 'UI',
    details: { scheduleId },
  });
}

/** A recipient removes themselves from someone else's schedule. */
export async function leaveSchedule(actor: AuthorizationActor, scheduleId: string) {
  const row = await prisma.reportSchedule.findFirst({
    where: { id: scheduleId, recipientUserIds: { has: actor.id } },
    select: { id: true, recipientUserIds: true },
  });
  if (!row) return;
  await prisma.reportSchedule.update({
    where: { id: row.id },
    data: { recipientUserIds: row.recipientUserIds.filter(id => id !== actor.id) },
  });
}

// ---------------------------------------------------------------- delivery

const RANGE_WORDS: Record<string, string> = {
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  '180d': 'Last 6 months',
  '365d': 'Last year',
  '730d': 'Last 2 years',
  '1095d': 'Last 3 years',
  custom: 'Custom period',
};

async function deliverOne(
  schedule: Awaited<ReturnType<typeof prisma.reportSchedule.findFirstOrThrow>>,
  runKey: string
): Promise<{ sent: number; skipped: number }> {
  const owner = await resolveUserActor(schedule.ownerId);
  if (!owner || !authorize({ actor: owner, action: AUTHORIZATION_ACTIONS.REPORT_READ }).allowed) {
    throw new Error('The owner can no longer read reports.');
  }
  const base = getBaseUrl();
  const dashboardUrl = `${base}/reports/dashboards/${schedule.dashboardId}`;
  let sent = 0;
  let skipped = 0;

  // The opt-in AI paragraph: only while the AI helpers switch is on, checked once per run.
  const withAi = schedule.aiSummary && (await opsHelpersOn().catch(() => false));

  const render = async (actor: AuthorizationActor, timeZone: string | null) => {
    const dashboard = await getDashboard(actor, schedule.dashboardId);
    if (!dashboard) return null;
    const filters = mergeFilterQuery(dashboard.filters, schedule.filters);
    const results = await resolveWidgets(actor, filters, dashboard.widgets, timeZone);
    const params = parseAnalyticsParams(new URLSearchParams(filters));
    const summary = summarizeDashboard(dashboard.widgets, results);
    const period = `${RANGE_WORDS[params.range] ?? 'Selected period'} · ${timeZone ?? 'UTC'}`;
    // Written from this actor's own numbers, so it never repeats what they may not see.
    // The model never gets widgets that name people (the call is Internal data).
    const aiSummary = withAi
      ? await scheduleSummary(
          actor,
          modelFactsFor(`${dashboard.name}, ${period}:`, dashboard.widgets, results)
        )
      : null;
    return { dashboard, filters, summary, period, aiSummary };
  };

  if (schedule.recipientUserIds.length) {
    const users = await prisma.user.findMany({
      where: { id: { in: schedule.recipientUserIds }, status: 'ACTIVE' },
      select: { id: true, name: true, email: true, timeZone: true },
    });
    for (const user of users) {
      const actor = await resolveUserActor(user.id);
      if (
        !actor ||
        !user.email ||
        !authorize({ actor, action: AUTHORIZATION_ACTIONS.REPORT_READ }).allowed
      ) {
        skipped += 1;
        continue;
      }
      // getDashboard applies the recipient's own read rules: no access, no email.
      const rendered = await render(actor, getUserTimeZone(user));
      if (!rendered) {
        skipped += 1;
        continue;
      }
      const { html, text } = await renderEmail(
        ReportDashboardEmail({
          userName: user.name || 'there',
          dashboardName: rendered.dashboard.name,
          dashboardUrl: `${dashboardUrl}${rendered.filters ? `?${rendered.filters}` : ''}`,
          csvUrl: `${base}/api/reports/dashboards/${schedule.dashboardId}/csv${rendered.filters ? `?${rendered.filters}` : ''}`,
          periodLabel: rendered.period,
          cadenceLabel:
            schedule.cadence === 'DAILY'
              ? 'Daily'
              : schedule.cadence === 'WEEKLY'
                ? 'Weekly'
                : 'Monthly',
          kpis: rendered.summary.kpis,
          sections: rendered.summary.sections,
          skipped: rendered.summary.skipped,
          manageUrl: `${base}/reports/schedules`,
          aiSummary: rendered.aiSummary,
        })
      );
      await enqueueCentralNotification({
        category: 'SYSTEM',
        channel: 'EMAIL',
        recipientType: 'USER',
        recipientId: user.id,
        recipientAddress: user.email,
        userId: user.id,
        templateKey: 'report-dashboard-schedule',
        sourceType: 'REPORT_SCHEDULE',
        sourceId: schedule.id,
        eventKey: `report-schedule:${schedule.id}:${runKey}:${user.id}`,
        displayMessage: `Scheduled report: ${rendered.dashboard.name}`,
        trafficClass: 'BULK',
        payload: {
          kind: 'EMAIL',
          to: user.email,
          subject: `${rendered.dashboard.name} · ${rendered.summary.kpis
            .slice(0, 2)
            .map(kpi => `${kpi.label} ${kpi.value}`)
            .join(' · ')}`.slice(0, 200),
          html,
          text,
        },
      });
      sent += 1;
    }
  }

  if (schedule.chatChannel && schedule.chatTargetEncrypted) {
    const url = await decryptStoredSecret(schedule.chatTargetEncrypted).catch(() => null);
    const rendered = url ? await render(owner, schedule.timeZone) : null;
    if (url && rendered) {
      await enqueueCentralNotification({
        category: 'SYSTEM',
        channel: 'WEBHOOK',
        recipientType: 'WEBHOOK',
        recipientId: schedule.id,
        recipientAddress: url,
        templateKey: 'report-dashboard-schedule',
        sourceType: 'REPORT_SCHEDULE',
        sourceId: schedule.id,
        eventKey: `report-schedule:${schedule.id}:${runKey}:chat`,
        displayMessage: `Scheduled report: ${rendered.dashboard.name}`,
        trafficClass: 'BULK',
        payload: {
          kind: 'WEBHOOK',
          url,
          payload: chatMessageBody(
            schedule.chatChannel as ChatChannel,
            `${rendered.dashboard.name} · ${rendered.period}`,
            rendered.aiSummary
              ? `AI summary: ${rendered.aiSummary}\n\n${summaryText(rendered.summary)}`
              : summaryText(rendered.summary),
            [{ label: 'Open dashboard', url: dashboardUrl }]
          ),
        },
      });
      sent += 1;
    } else {
      skipped += 1;
    }
  }
  return { sent, skipped };
}

/**
 * Runs due schedules, a bounded batch per cron tick. Each run is claimed by moving nextRunAt
 * forward with a compare-and-set, so two replicas never send the same run; the notification
 * event key is per schedule, run and recipient, so a retry never double-sends.
 */
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 10 * 60_000;

export async function runDueSchedules(now = new Date(), limit = DUE_BATCH) {
  const result = { ran: 0, sent: 0, skipped: 0, failed: 0 };
  const due = await prisma.reportSchedule.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    orderBy: { nextRunAt: 'asc' },
    take: limit,
  });
  for (const schedule of due) {
    const claimed = await prisma.reportSchedule.updateMany({
      where: { id: schedule.id, nextRunAt: schedule.nextRunAt },
      data: { nextRunAt: nextRunAt(schedule, now) },
    });
    if (claimed.count === 0) continue;
    // A retry keeps the failed slot's key, so recipients already sent are not sent again.
    const runKey = (schedule.pendingRunAt ?? schedule.nextRunAt).toISOString();
    try {
      const { sent, skipped } = await deliverOne(schedule, runKey);
      result.ran += 1;
      result.sent += sent;
      result.skipped += skipped;
      await prisma.reportSchedule.update({
        where: { id: schedule.id },
        data: {
          lastRunAt: now,
          lastStatus: sent > 0 ? 'SENT' : 'SKIPPED',
          lastError: sent > 0 ? null : 'Nobody on this schedule can currently open the dashboard.',
          pendingRunAt: null,
          failedAttempts: 0,
        },
      });
    } catch (error) {
      result.failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      logger.warn('[Reports] Scheduled delivery failed', {
        scheduleId: schedule.id,
        error: message,
      });
      // Retry the same slot a few times with backoff, then give up until the next cadence slot.
      const attempts = schedule.failedAttempts + 1;
      const retry = attempts <= MAX_RETRIES;
      await prisma.reportSchedule
        .update({
          where: { id: schedule.id },
          data: {
            lastRunAt: now,
            lastStatus: 'FAILED',
            lastError: message.slice(0, 500),
            failedAttempts: retry ? attempts : 0,
            pendingRunAt: retry ? (schedule.pendingRunAt ?? schedule.nextRunAt) : null,
            ...(retry
              ? { nextRunAt: new Date(now.getTime() + RETRY_BASE_MS * 2 ** (attempts - 1)) }
              : {}),
          },
        })
        .catch(() => undefined);
    }
  }
  return result;
}
