/**
 * Personal notification rules: "when I am paged at this urgency, reach me on channel X after N
 * minutes". A user with no rules for an urgency keeps the legacy fan-out (every enabled channel at
 * once), so existing behaviour never changes until someone opts in.
 *
 * Delayed steps are ordinary durable notification intents with a future `scheduledAt`: the central
 * queue sends them when due, the delivery key dedupes replays, and the control plane's triggered-page
 * fence drops them once the incident leaves OPEN or the escalation generation moves.
 */
import { z } from 'zod/v3';
import type { IncidentUrgency, Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { AppError } from '@/lib/errors';
import { runSerializableTransaction } from '@/lib/db-utils';
import { preconditionFailed } from '@/lib/api-v2/concurrency';
import { NOTIFICATION_PRIORITY } from '@/lib/notification-priority';
import { getUserNotificationChannels } from '@/lib/user-notifications';
import type { NotificationChannel } from '@/lib/notifications';

export const MAX_NOTIFICATION_RULES_PER_URGENCY = 10;
export const MAX_NOTIFICATION_RULE_DELAY_MINUTES = 60;
/** Anti-flood bounds: per urgency, a channel is used at most twice, and its steps sit this far apart. */
export const MAX_NOTIFICATION_RULE_STEPS_PER_CHANNEL = 2;
export const MIN_NOTIFICATION_RULE_CHANNEL_GAP_MINUTES = 2;
/** Personal channels a rule can use. SLACK is the opt-in personal Slack DM. */
export const NOTIFICATION_RULE_CHANNELS = [
  'PUSH',
  'SMS',
  'VOICE',
  'EMAIL',
  'WHATSAPP',
  'SLACK',
] as const;
export type NotificationRuleChannel = (typeof NOTIFICATION_RULE_CHANNELS)[number];
export type NotificationRuleStep = { channel: NotificationRuleChannel; delayMinutes: number };
export type NotificationRuleUrgency = 'HIGH' | 'LOW';

const ruleStep = z
  .object({
    channel: z.enum(NOTIFICATION_RULE_CHANNELS),
    delayMinutes: z.number().int().min(0).max(MAX_NOTIFICATION_RULE_DELAY_MINUTES),
  })
  .strict();

const ruleList = z
  .array(ruleStep)
  .max(MAX_NOTIFICATION_RULES_PER_URGENCY)
  .superRefine((steps, ctx) => {
    const byChannel = new Map<string, Array<{ delay: number; index: number }>>();
    steps.forEach((step, index) => {
      const list = byChannel.get(step.channel) ?? [];
      list.push({ delay: step.delayMinutes, index });
      byChannel.set(step.channel, list);
    });
    for (const [channel, list] of byChannel) {
      if (list.length > MAX_NOTIFICATION_RULE_STEPS_PER_CHANNEL) {
        ctx.addIssue({
          code: 'custom',
          path: [list[MAX_NOTIFICATION_RULE_STEPS_PER_CHANNEL].index],
          message: `${channel} can be used at most ${MAX_NOTIFICATION_RULE_STEPS_PER_CHANNEL} times per urgency.`,
        });
        continue;
      }
      const [first, second] = [...list].sort((a, b) => a.delay - b.delay);
      if (second && second.delay - first.delay < MIN_NOTIFICATION_RULE_CHANNEL_GAP_MINUTES)
        ctx.addIssue({
          code: 'custom',
          path: [second.index],
          message: `Two ${channel} steps must be at least ${MIN_NOTIFICATION_RULE_CHANNEL_GAP_MINUTES} minutes apart.`,
        });
    }
  });

export const notificationRulesInput = z.object({ high: ruleList, low: ruleList }).strict();
export type NotificationRulesInput = z.output<typeof notificationRulesInput>;

/** MEDIUM follows HIGH, matching quiet hours, which also treat only LOW as interruptible. */
export function ruleUrgencyFor(urgency: IncidentUrgency): NotificationRuleUrgency {
  return urgency === 'LOW' ? 'LOW' : 'HIGH';
}

/**
 * PagerDuty-style starting point, limited to channels the user can actually receive on:
 * HIGH = push now, SMS at 1 min, voice at 3 min; LOW = email now (push when email is unavailable).
 */
export function recommendedNotificationRules(
  available: readonly NotificationChannel[]
): NotificationRulesInput {
  const can = (channel: NotificationChannel) => available.includes(channel);
  const high: NotificationRuleStep[] = [];
  if (can('PUSH')) high.push({ channel: 'PUSH', delayMinutes: 0 });
  if (can('SMS')) high.push({ channel: 'SMS', delayMinutes: high.length ? 1 : 0 });
  if (can('VOICE')) high.push({ channel: 'VOICE', delayMinutes: high.length ? 3 : 0 });
  if (high.length === 0 && can('EMAIL')) high.push({ channel: 'EMAIL', delayMinutes: 0 });
  const low: NotificationRuleStep[] = can('EMAIL')
    ? [{ channel: 'EMAIL', delayMinutes: 0 }]
    : can('PUSH')
      ? [{ channel: 'PUSH', delayMinutes: 0 }]
      : [];
  return { high, low };
}

/**
 * The steps that will actually run for one page, or null for the legacy fan-out.
 *
 * Rules on channels the recipient cannot currently receive are skipped. A step restricted to some
 * channels keeps only the matching rules, and when none match (or nothing is reachable) the page
 * falls back to the legacy fan-out (which honours the same restriction) so a rule set can never
 * leave someone in-app only.
 */
export function resolveRuleSchedule(
  rules: readonly NotificationRuleStep[],
  availableChannels: readonly NotificationChannel[],
  stepChannels?: readonly NotificationChannel[]
): NotificationRuleStep[] | null {
  if (rules.length === 0) return null;
  const reachable = rules.filter(rule => availableChannels.includes(rule.channel));
  // A restricted step with no matching rule uses the legacy fan-out, which applies the same
  // restriction (an email-only exhausted alert must not phone-call a lead's VOICE rule).
  const chosen =
    stepChannels && stepChannels.length > 0
      ? reachable.filter(rule => stepChannels.includes(rule.channel))
      : reachable;
  if (chosen.length === 0) return null;
  const seen = new Set<string>();
  return chosen
    .filter(rule => {
      const key = `${rule.channel}:${rule.delayMinutes}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.delayMinutes - b.delayMinutes);
}

/** Rules for many recipients in one bounded query (no per-recipient reads on fan-out). */
export async function loadNotificationRulesFor(
  userIds: readonly string[],
  urgency: IncidentUrgency,
  db: Pick<Prisma.TransactionClient, 'userNotificationRule'> = prisma
): Promise<Map<string, NotificationRuleStep[]>> {
  const byUser = new Map<string, NotificationRuleStep[]>();
  if (userIds.length === 0 || !db.userNotificationRule) return byUser;
  const rows = await db.userNotificationRule.findMany({
    where: { userId: { in: [...userIds] }, urgency: ruleUrgencyFor(urgency) },
    orderBy: [{ userId: 'asc' }, { sortOrder: 'asc' }],
    select: { userId: true, channel: true, delayMinutes: true },
    take: userIds.length * MAX_NOTIFICATION_RULES_PER_URGENCY,
  });
  for (const row of rows) {
    if (!(NOTIFICATION_RULE_CHANNELS as readonly string[]).includes(row.channel)) continue;
    const list = byUser.get(row.userId) ?? [];
    list.push({ channel: row.channel as NotificationRuleChannel, delayMinutes: row.delayMinutes });
    byUser.set(row.userId, list);
  }
  return byUser;
}

export type NotificationRulesView = {
  userId: string;
  revision: number;
  high: NotificationRuleStep[];
  low: NotificationRuleStep[];
  /** Channels a rule can use right now: enabled, provider configured, address present, endpoint healthy. */
  availableChannels: NotificationRuleChannel[];
  recommended: NotificationRulesInput;
  /** True when no HIGH rule can ring a phone (voice or SMS); the profile shows a warning. */
  highUrgencyPhoneGap: boolean;
};

function personalChannels(channels: readonly NotificationChannel[]): NotificationRuleChannel[] {
  return channels.filter((channel): channel is NotificationRuleChannel =>
    (NOTIFICATION_RULE_CHANNELS as readonly string[]).includes(channel)
  );
}

export async function readNotificationRules(
  userId: string,
  tx: Prisma.TransactionClient = prisma,
  /** Pass when already known; computing it writes endpoint rows, so never inside a User lock. */
  knownAvailable?: NotificationChannel[]
): Promise<NotificationRulesView> {
  const [user, rows, available] = await Promise.all([
    tx.user.findUnique({ where: { id: userId }, select: { id: true, revision: true } }),
    tx.userNotificationRule.findMany({
      where: { userId },
      orderBy: [{ urgency: 'asc' }, { sortOrder: 'asc' }],
      select: { urgency: true, channel: true, delayMinutes: true },
      take: MAX_NOTIFICATION_RULES_PER_URGENCY * 2,
    }),
    knownAvailable ?? getUserNotificationChannels(userId),
  ]);
  if (!user) throw new AppError({ code: 'RESOURCE_NOT_FOUND', userMessage: 'User not found.' });
  const pick = (urgency: NotificationRuleUrgency) =>
    rows
      .filter(row => row.urgency === urgency)
      .map(row => ({
        channel: row.channel as NotificationRuleChannel,
        delayMinutes: row.delayMinutes,
      }));
  const high = pick('HIGH');
  const availableChannels = personalChannels(available);
  // No HIGH rules means the legacy fan-out, which rings every enabled phone channel.
  const highChannels = high.length > 0 ? high.map(rule => rule.channel) : availableChannels;
  return {
    userId,
    revision: user.revision,
    high,
    low: pick('LOW'),
    availableChannels,
    recommended: recommendedNotificationRules(available),
    highUrgencyPhoneGap: !highChannels.some(
      channel => (channel === 'VOICE' || channel === 'SMS') && availableChannels.includes(channel)
    ),
  };
}

export async function updateNotificationRules(
  userId: string,
  raw: unknown,
  options: {
    expectedRevision?: number;
    client?: Prisma.TransactionClient;
    actorApiKeyId?: string;
    /** Pre-read reachable channels (computing them writes endpoint rows, so not inside the tx). */
    available?: NotificationChannel[];
  } = {}
): Promise<NotificationRulesView> {
  const parsed = notificationRulesInput.safeParse(raw);
  if (!parsed.success)
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage: parsed.error.issues[0]?.message ?? 'Invalid notification rules.',
    });
  const input = parsed.data;
  const available = options.available ?? (await getUserNotificationChannels(userId));
  for (const step of [...input.high, ...input.low]) {
    if (!available.includes(step.channel))
      throw new AppError({
        code: 'VALIDATION_FAILED',
        userMessage: `${step.channel} is not a working contact method for you. Enable and verify it under Notification preferences first.`,
      });
  }

  const operation = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const current = await readNotificationRules(userId, tx, available);
    if (options.expectedRevision !== undefined && current.revision !== options.expectedRevision)
      throw preconditionFailed();
    await tx.userNotificationRule.deleteMany({ where: { userId } });
    const rows = (['HIGH', 'LOW'] as const).flatMap(urgency =>
      (urgency === 'HIGH' ? input.high : input.low).map((step, sortOrder) => ({
        userId,
        urgency,
        channel: step.channel,
        delayMinutes: step.delayMinutes,
        sortOrder,
      }))
    );
    if (rows.length > 0) await tx.userNotificationRule.createMany({ data: rows });
    // The User revision is the ETag; its trigger bumps it on any UPDATE.
    await tx.$executeRaw`UPDATE "User" SET "revision" = "revision" WHERE "id" = ${userId}`;
    await logAudit(
      {
        action: 'user.notification_rules.updated',
        entityType: 'USER',
        entityId: userId,
        actorId: userId,
        source: options.actorApiKeyId ? 'API' : 'UI',
        oldValue: { high: current.high, low: current.low },
        newValue: { high: input.high, low: input.low },
        details: options.actorApiKeyId ? { apiClientId: options.actorApiKeyId } : undefined,
      },
      tx
    );
    return readNotificationRules(userId, tx, available);
  };
  return options.client ? operation(options.client) : runSerializableTransaction(operation);
}

type FailoverStore = {
  notification: Pick<Prisma.TransactionClient['notification'], 'findFirst' | 'updateMany'>;
};

/**
 * Failover: when one of a user's pages ends permanently undeliverable, their next scheduled rule
 * step for the same incident is pulled forward to now. One step per failure, so a chain of dead
 * channels walks the list instead of firing everything at once.
 */
export async function advanceNextNotificationRule(
  store: FailoverStore,
  input: { incidentId: string | null; userId: string | null; templateKey?: string | null },
  now: Date = new Date()
): Promise<string | null> {
  if (!input.incidentId || !input.userId || input.templateKey !== 'incident-triggered') return null;
  const next = await store.notification.findFirst({
    where: {
      incidentId: input.incidentId,
      userId: input.userId,
      status: 'PENDING',
      templateKey: 'incident-triggered',
      // Bundled low-urgency pages are deferred too, but at RESPONDER priority; leave them alone.
      priority: NOTIFICATION_PRIORITY.RESPONDER_CRITICAL,
      scheduledAt: { gt: now },
    },
    orderBy: { scheduledAt: 'asc' },
    select: { id: true, scheduledAt: true },
  });
  if (!next) return null;
  const moved = await store.notification.updateMany({
    where: { id: next.id, status: 'PENDING', scheduledAt: next.scheduledAt },
    data: { scheduledAt: now, nextAttemptAt: now },
  });
  return moved.count > 0 ? next.id : null;
}
