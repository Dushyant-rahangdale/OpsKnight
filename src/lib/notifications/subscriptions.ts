/**
 * Event subscriptions: non-paging "notify me when" settings.
 *
 * - SERVICE rows: "tell me about incidents on service X" (optionally only some urgencies) for the
 *   chosen events. Subscribers get an in-app notification plus EMAIL/PUSH/SLACK copies; never voice
 *   or SMS, never escalation, and quiet hours hold them back whatever the urgency.
 * - The single INVOLVED row picks the channels for lifecycle updates (acknowledged, resolved,
 *   reopened) on incidents the user is already engaged in (assigned, paged, watching). No row keeps
 *   today's behaviour: every enabled channel.
 */
import { z } from 'zod/v3';
import type { IncidentUrgency, Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { runSerializableTransaction } from '@/lib/db-utils';
import { preconditionFailed } from '@/lib/api-v2/concurrency';
import { resolveUserActor } from '@/lib/authorization-actors';
import { AUTHORIZATION_ACTIONS, authorize } from '@/lib/authorization-policy';
import { userMayActOnIncident } from '@/lib/access/user-incident-access';
import type { NotificationChannel } from '@/lib/notifications';

export const SUBSCRIPTION_EVENTS = ['TRIGGERED', 'ACKNOWLEDGED', 'RESOLVED', 'REOPENED'] as const;
export type SubscriptionEvent = (typeof SUBSCRIPTION_EVENTS)[number];
/** Non-paging channels only. In-app is always on. */
export const SUBSCRIPTION_CHANNELS = ['EMAIL', 'PUSH', 'SLACK'] as const;
export type SubscriptionChannel = (typeof SUBSCRIPTION_CHANNELS)[number];
export const MAX_SERVICE_SUBSCRIPTIONS = 20;
/** Bounded fan-out: at most this many service subscribers are notified per incident event. */
export const MAX_SUBSCRIBERS_PER_EVENT = 100;
const SUBSCRIBER_CONCURRENCY = 5;
/** Candidate pages read while looking for readable subscribers (dropped non-readers free up the cap). */
const MAX_SUBSCRIBER_PAGES = 5;

const events = z.array(z.enum(SUBSCRIPTION_EVENTS)).max(SUBSCRIPTION_EVENTS.length);
const channels = z.array(z.enum(SUBSCRIPTION_CHANNELS)).max(SUBSCRIPTION_CHANNELS.length);

const serviceSubscription = z
  .object({
    serviceId: z.string().trim().min(1).max(64),
    urgencies: z
      .array(z.enum(['HIGH', 'MEDIUM', 'LOW']))
      .max(3)
      .default([]),
    events: events.min(1, 'Pick at least one event.'),
    channels: channels.default([]),
  })
  .strict();

export const incidentSubscriptionsInput = z
  .object({
    involved: z.object({ events, channels }).strict().nullable(),
    services: z
      .array(serviceSubscription)
      .max(MAX_SERVICE_SUBSCRIPTIONS)
      .superRefine((rows, ctx) => {
        const seen = new Set<string>();
        rows.forEach((row, index) => {
          if (seen.has(row.serviceId))
            ctx.addIssue({
              code: 'custom',
              path: [index, 'serviceId'],
              message: 'Each service can be subscribed to once.',
            });
          seen.add(row.serviceId);
        });
      }),
  })
  .strict();
export type IncidentSubscriptionsInput = z.output<typeof incidentSubscriptionsInput>;

export type IncidentSubscriptionsView = {
  userId: string;
  revision: number;
  involved: { events: SubscriptionEvent[]; channels: SubscriptionChannel[] } | null;
  services: Array<{
    serviceId: string;
    serviceName: string;
    urgencies: IncidentUrgency[];
    events: SubscriptionEvent[];
    channels: SubscriptionChannel[];
  }>;
};

const knownEvents = (values: string[]) =>
  values.filter((value): value is SubscriptionEvent =>
    (SUBSCRIPTION_EVENTS as readonly string[]).includes(value)
  );
const knownChannels = (values: string[]) =>
  values.filter((value): value is SubscriptionChannel =>
    (SUBSCRIPTION_CHANNELS as readonly string[]).includes(value)
  );

export async function readIncidentSubscriptions(
  userId: string,
  tx: Prisma.TransactionClient = prisma
): Promise<IncidentSubscriptionsView> {
  const [user, rows] = await Promise.all([
    tx.user.findUnique({ where: { id: userId }, select: { id: true, revision: true } }),
    tx.userIncidentSubscription.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      take: MAX_SERVICE_SUBSCRIPTIONS + 1,
      select: {
        scope: true,
        serviceId: true,
        urgencies: true,
        events: true,
        channels: true,
        service: { select: { name: true } },
      },
    }),
  ]);
  if (!user) throw new AppError({ code: 'RESOURCE_NOT_FOUND', userMessage: 'User not found.' });
  const involvedRow = rows.find(row => row.scope === 'INVOLVED');
  return {
    userId,
    revision: user.revision,
    involved: involvedRow
      ? { events: knownEvents(involvedRow.events), channels: knownChannels(involvedRow.channels) }
      : null,
    services: rows
      .filter(row => row.scope === 'SERVICE' && row.serviceId)
      .map(row => ({
        serviceId: row.serviceId as string,
        serviceName: row.service?.name ?? '',
        urgencies: row.urgencies,
        events: knownEvents(row.events),
        channels: knownChannels(row.channels),
      })),
  };
}

/** Subscribing never widens access: every service must be readable by the subscriber. */
async function assertServicesReadable(userId: string, serviceIds: string[]) {
  if (serviceIds.length === 0) return;
  const [actor, services] = await Promise.all([
    resolveUserActor(userId),
    prisma.service.findMany({
      where: { id: { in: serviceIds } },
      select: { id: true, teamId: true },
      take: serviceIds.length,
    }),
  ]);
  const byId = new Map(services.map(service => [service.id, service]));
  for (const serviceId of serviceIds) {
    const service = byId.get(serviceId);
    const allowed =
      actor &&
      service &&
      authorize({
        actor,
        action: AUTHORIZATION_ACTIONS.SERVICE_READ,
        resource: { type: 'service', teamId: service.teamId },
      }).allowed;
    if (!allowed)
      throw new AppError({
        code: 'VALIDATION_FAILED',
        userMessage: `Service ${serviceId} does not exist or you cannot see it.`,
      });
  }
}

export async function updateIncidentSubscriptions(
  userId: string,
  raw: unknown,
  options: {
    expectedRevision?: number;
    client?: Prisma.TransactionClient;
    actorApiKeyId?: string;
  } = {}
): Promise<IncidentSubscriptionsView> {
  const parsed = incidentSubscriptionsInput.safeParse(raw);
  if (!parsed.success)
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage: parsed.error.issues[0]?.message ?? 'Invalid subscriptions.',
    });
  const input = parsed.data;
  await assertServicesReadable(
    userId,
    input.services.map(row => row.serviceId)
  );

  const operation = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const current = await readIncidentSubscriptions(userId, tx);
    if (options.expectedRevision !== undefined && current.revision !== options.expectedRevision)
      throw preconditionFailed();
    await tx.userIncidentSubscription.deleteMany({ where: { userId } });
    const rows: Prisma.UserIncidentSubscriptionCreateManyInput[] = input.services.map(row => ({
      userId,
      scope: 'SERVICE',
      serviceId: row.serviceId,
      urgencies: row.urgencies,
      events: row.events,
      channels: row.channels,
    }));
    if (input.involved)
      rows.push({
        userId,
        scope: 'INVOLVED',
        events: input.involved.events,
        channels: input.involved.channels,
      });
    if (rows.length > 0) await tx.userIncidentSubscription.createMany({ data: rows });
    // The User revision is the ETag; its trigger bumps it on any UPDATE.
    await tx.$executeRaw`UPDATE "User" SET "revision" = "revision" WHERE "id" = ${userId}`;
    await logAudit(
      {
        action: 'user.incident_subscriptions.updated',
        entityType: 'USER',
        entityId: userId,
        actorId: userId,
        source: options.actorApiKeyId ? 'API' : 'UI',
        oldValue: { involved: current.involved, services: current.services },
        newValue: { involved: input.involved, services: input.services },
        details: options.actorApiKeyId ? { apiClientId: options.actorApiKeyId } : undefined,
      },
      tx
    );
    return readIncidentSubscriptions(userId, tx);
  };
  return options.client ? operation(options.client) : runSerializableTransaction(operation);
}

/**
 * INVOLVED channel choices for a lifecycle fan-out, in one bounded query. Users without a row are
 * absent from the map and keep every enabled channel.
 */
export async function loadInvolvedChannelChoices(
  userIds: readonly string[],
  event: SubscriptionEvent
): Promise<Map<string, NotificationChannel[]>> {
  const choices = new Map<string, NotificationChannel[]>();
  if (userIds.length === 0 || !prisma.userIncidentSubscription) return choices;
  const rows = await prisma.userIncidentSubscription.findMany({
    where: { scope: 'INVOLVED', userId: { in: [...userIds] } },
    select: { userId: true, events: true, channels: true },
    take: userIds.length,
  });
  for (const row of rows)
    choices.set(row.userId, row.events.includes(event) ? knownChannels(row.channels) : []);
  return choices;
}

/** The incident owner plus whoever the given level of its effective policy pages right now. */
async function pagedResponderIds(
  incident: { id: string; serviceId: string; assigneeId: string | null },
  stepIndex: number
): Promise<string[]> {
  const ids = incident.assigneeId ? [incident.assigneeId] : [];
  const [{ effectiveIncidentPolicySteps }, { resolveEscalationTarget }] = await Promise.all([
    import('@/lib/escalation/routing'),
    import('@/lib/escalation/target-resolution'),
  ]);
  const steps = await effectiveIncidentPolicySteps(incident.id, incident.serviceId);
  const step = steps.at(stepIndex);
  const targetId = step && (step.targetUserId ?? step.targetTeamId ?? step.targetScheduleId);
  if (!step || !targetId) return ids;
  return [
    ...ids,
    ...(await resolveEscalationTarget(
      step.targetType,
      targetId,
      new Date(),
      step.notifyOnlyTeamLead
    )),
  ];
}

const EVENT_TITLES: Record<SubscriptionEvent, string> = {
  TRIGGERED: 'New Incident',
  ACKNOWLEDGED: 'Incident Acknowledged',
  RESOLVED: 'Incident Resolved',
  REOPENED: 'Incident Reopened',
};
const EVENT_VERBS: Record<SubscriptionEvent, string> = {
  TRIGGERED: 'was triggered',
  ACKNOWLEDGED: 'was acknowledged',
  RESOLVED: 'was resolved',
  REOPENED: 'was reopened',
};

/**
 * Notifies SERVICE subscribers about one incident event. Best effort and idempotent: the in-app
 * dedupe key and the delivery key are derived from (incident, event, event time), so an outbox retry
 * sends nothing twice. Returns the number of subscribers notified.
 */
export async function notifyIncidentSubscribers(input: {
  incidentId: string;
  event: SubscriptionEvent;
  /** Already notified by the lifecycle fan-out, or the actor. */
  excludeUserIds?: readonly string[];
  eventAt?: Date;
  /** TRIGGERED only: the policy level that just paged, whose targets already know. Defaults to level 1. */
  pagedStepIndex?: number;
}): Promise<number> {
  if (!prisma.userIncidentSubscription) return 0;
  const incident = await prisma.incident.findUnique({
    where: { id: input.incidentId },
    select: {
      id: true,
      title: true,
      urgency: true,
      serviceId: true,
      assigneeId: true,
      createdAt: true,
      service: { select: { name: true } },
    },
  });
  if (!incident) return 0;
  const excluded = new Set(input.excludeUserIds ?? []);
  // People paged for a new incident already know about it: the owner and the paged level's targets
  // (their notification rows may not exist yet when this runs).
  if (input.event === 'TRIGGERED') {
    for (const userId of await pagedResponderIds(incident, input.pagedStepIndex ?? 0))
      excluded.add(userId);
  }
  const where = {
    scope: 'SERVICE',
    serviceId: incident.serviceId,
    events: { has: input.event },
    // The urgency filter runs in SQL so the bounded page is all real matches.
    OR: [{ urgencies: { isEmpty: true } }, { urgencies: { has: incident.urgency } }],
    ...(excluded.size ? { userId: { notIn: [...excluded] } } : {}),
    user: {
      status: 'ACTIVE',
      // Also anyone with a page row already (the legacy fan-out has no policy level).
      ...(input.event === 'TRIGGERED'
        ? { notifications: { none: { incidentId: incident.id, eventType: 'triggered' } } }
        : {}),
    },
  } satisfies Prisma.UserIncidentSubscriptionWhereInput;

  // Subscribers who can no longer read the incident are dropped, so page on until the cap is filled
  // with readers (bounded: a few pages, never the whole table).
  const select = { id: true, userId: true, urgencies: true, events: true, channels: true } as const;
  type Row = Prisma.UserIncidentSubscriptionGetPayload<{ select: typeof select }>;
  const allowed: Row[] = [];
  let cursor: string | undefined;
  let capped = false;
  for (let page = 0; page < MAX_SUBSCRIBER_PAGES; page += 1) {
    const rows: Row[] = await prisma.userIncidentSubscription.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: MAX_SUBSCRIBERS_PER_EVENT,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select,
    });
    for (let i = 0; i < rows.length; i += SUBSCRIBER_CONCURRENCY) {
      const batch = rows.slice(i, i + SUBSCRIBER_CONCURRENCY);
      const readable = await Promise.all(
        batch.map(async row =>
          (await userMayActOnIncident(row.userId, incident.id, AUTHORIZATION_ACTIONS.INCIDENT_READ))
            ? row
            : null
        )
      );
      for (const row of readable) if (row) allowed.push(row);
    }
    if (rows.length < MAX_SUBSCRIBERS_PER_EVENT) break;
    if (allowed.length >= MAX_SUBSCRIBERS_PER_EVENT || page === MAX_SUBSCRIBER_PAGES - 1) {
      capped = true;
      break;
    }
    cursor = rows.at(-1)?.id;
  }
  allowed.splice(MAX_SUBSCRIBERS_PER_EVENT);
  if (allowed.length === 0) return 0;

  const eventAt = input.event === 'TRIGGERED' ? incident.createdAt : (input.eventAt ?? new Date());
  const eventKey = `${incident.id}:subscription:${input.event}:${eventAt.toISOString()}`;
  const message = `[${incident.service.name}] ${incident.title} ${EVENT_VERBS[input.event]}`;
  const { createInAppNotifications } = await import('@/lib/in-app-notifications');
  await createInAppNotifications({
    userIds: allowed.map(row => row.userId),
    type: 'INCIDENT',
    title: EVENT_TITLES[input.event],
    message,
    entityType: 'INCIDENT',
    entityId: incident.id,
    dedupeKey: eventKey,
  });

  const wantsChannels = allowed.filter(row => row.channels.length > 0);
  if (wantsChannels.length > 0) {
    const [{ getUserNotificationChannels }, { sendNotification }, { filterChannelsForQuietHours }] =
      await Promise.all([
        import('@/lib/user-notifications'),
        import('@/lib/notifications'),
        import('@/lib/quiet-hours'),
      ]);
    const users = await prisma.user.findMany({
      where: { id: { in: wantsChannels.map(row => row.userId) } },
      select: {
        id: true,
        status: true,
        emailNotificationsEnabled: true,
        smsNotificationsEnabled: true,
        voiceNotificationsEnabled: true,
        pushNotificationsEnabled: true,
        whatsappNotificationsEnabled: true,
        slackNotificationsEnabled: true,
        phoneNumber: true,
        email: true,
        timeZone: true,
        quietHoursEnabled: true,
        quietHoursStartMinutes: true,
        quietHoursEndMinutes: true,
        quietHoursWeekendAllDay: true,
      },
      take: wantsChannels.length,
    });
    const byId = new Map(users.map(user => [user.id, user]));
    // A new incident is sent as an 'updated' delivery: 'triggered' would make the subscriber look
    // paged (later lifecycle fan-outs and the failover chain treat triggered rows as pages).
    const eventType =
      input.event === 'ACKNOWLEDGED'
        ? 'acknowledged'
        : input.event === 'RESOLVED'
          ? 'resolved'
          : 'updated';
    const deliver = async (row: (typeof wantsChannels)[number]) => {
      const user = byId.get(row.userId);
      if (!user) return;
      const reachable = await getUserNotificationChannels(user.id, user);
      const wanted = reachable.filter(channel => (row.channels as string[]).includes(channel));
      // Not a page: quiet hours apply whatever the incident urgency.
      const { channels: now } = filterChannelsForQuietHours(wanted, 'LOW', user);
      await Promise.all(
        now.map(channel =>
          sendNotification(incident.id, user.id, channel, message, undefined, eventType, eventKey)
        )
      );
    };
    for (let i = 0; i < wantsChannels.length; i += SUBSCRIBER_CONCURRENCY) {
      await Promise.all(
        wantsChannels.slice(i, i + SUBSCRIBER_CONCURRENCY).map(row =>
          deliver(row).catch(error =>
            logger.warn('subscriptions.delivery_failed', {
              incidentId: incident.id,
              userId: row.userId,
              error,
            })
          )
        )
      );
    }
  }
  if (capped)
    logger.warn('subscriptions.fanout_capped', {
      incidentId: incident.id,
      cap: MAX_SUBSCRIBERS_PER_EVENT,
      notified: allowed.length,
    });
  return allowed.length;
}
