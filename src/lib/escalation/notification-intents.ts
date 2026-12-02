/**
 * Durable handoff from escalation to notification delivery.
 *
 * An escalation step is "executed" when every page it intended is durably
 * recorded — not when a provider accepted one. So this module splits into two
 * halves with a hard line between them:
 *
 *   plan()        reads only  — eligibility, channels, quiet hours, addresses
 *   materialize() writes only — the intent rows, inside the step's transaction
 *
 * Provider delivery happens after the step has committed, and cannot affect
 * whether it committed. If this process dies before dispatching, the intents
 * are already durable and the notification control plane's own retry sweeper
 * picks them up.
 */
import { Prisma } from '@prisma/client';
import prisma from '../prisma';
import { NOTIFICATION_PRIORITY } from '../notification-priority';
import { createInAppNotifications } from '../in-app-notifications';
import { buildNotificationEnvelope, encodeNotificationEnvelope } from '../notification-payload';
import { notificationIntentId } from '../notification-identity';
import { NOTIFICATION_CHANNELS, type NotificationDeliveryChannel } from '../notification-delivery';
import { filterChannelsForQuietHours, QUIET_HOURS_SUPPRESSION_REASON } from '../quiet-hours';
import { getUserNotificationChannels } from '../user-notifications';
import { PAGE_NOTIFICATION_TITLE } from '../notification-titles';
import { loadNotificationRulesFor, resolveRuleSchedule } from '../notifications/rules';

/** Channels the durable control plane can carry. SLACK is the opt-in personal DM; WEBHOOK is service-level. */
const PERSONAL_CHANNELS: readonly NotificationDeliveryChannel[] = [
  'EMAIL',
  'SMS',
  'VOICE',
  'PUSH',
  'WHATSAPP',
  'SLACK',
];

export interface EscalationPageIntent {
  /**
   * The row id on the legacy `Notification` path, derived deterministically so
   * a replay dedupes rather than double-paging.
   */
  notificationId: string;
  /**
   * The id the row was actually stored under. The durable control plane
   * derives its own id from the intent's delivery key, so it is only known
   * once the row is created — and delivery must be addressed by *that* id.
   */
  storedId?: string;
  /** The durable row is terminally suppressed and must not be dispatched. */
  storedSkipped?: boolean;
  userId: string;
  channel: NotificationDeliveryChannel;
  recipientAddress: string;
  /** Pre-resolved provider, so materialization needs no provider config read. */
  providerKey?: string;
  /** The recipient opted in to bundling and the incident is low urgency. */
  bundle?: boolean;
  /** Stored as a SKIPPED record with this reason and never dispatched (quiet hours). */
  suppressedReason?: string;
  /** Per-intent event key; personal-rule steps after the first need their own dedupe identity. */
  eventKey?: string;
  /** A delayed personal-rule step: queued now, sent by the central queue when due. */
  scheduledAt?: Date;
  ruleDelayMinutes?: number;
}

export interface EscalationNotificationPlan {
  incidentId: string;
  eventKey: string;
  /**
   * The escalation run these pages belong to. Carried into the durable payload
   * so the control plane's own staleness check can refuse a page whose run the
   * incident has moved past — a reopened incident returns to OPEN, so status
   * alone cannot tell an old page from a current one.
   */
  generation: number;
  stepIndex: number;
  /**
   * The instant these pages belong to: the incident's creation, which is what
   * both intent identities and the control plane's staleness check key on.
   * Escalation scheduling fields deliberately do not appear here — they move
   * while a step's channels are still being fanned out.
   */
  eventAt: Date;
  /** The encoded envelope stored on the intent row. */
  durableMessage: string;
  /** Plain text for the in-app notification. */
  displayMessage: string;
  intents: EscalationPageIntent[];
  /** Recipients that will get an in-app notification regardless of channels. */
  inAppUserIds: string[];
  /** Recipients with no reachable channel, for observability. */
  unreachableUserIds: string[];
  /** True when intents must be written in the durable control-plane shape. */
  controlPlane: boolean;
  /**
   * A person paged these responders by hand (not a policy step), so delivery stays valid while the
   * incident is acknowledged, snoozed or suppressed and across escalation generations; only
   * resolution revokes it.
   */
  responderPage?: boolean;
  /** A responder page's incident status and instant: delayed rule steps stop only if it changes after. */
  statusAtPage?: string;
  pagedAt?: Date;
  /** In-app title override; pages default to the responder page title. */
  inAppTitle?: string;
  /**
   * The durable rows' source type; pages default to INCIDENT. The exhausted alert uses its own, so
   * the responders card and page history never count it as a page.
   */
  sourceType?: string;
  /** Who owned the incident when paged; a delayed rule step stops if ownership moves elsewhere. */
  assigneeAtPage?: string | null;
}

export function emptyEscalationNotificationPlan(
  incidentId: string,
  eventKey: string,
  generation = 0,
  stepIndex = 0,
  eventAt = new Date(0)
): EscalationNotificationPlan {
  return {
    incidentId,
    eventKey,
    generation,
    stepIndex,
    eventAt,
    durableMessage: '',
    displayMessage: '',
    intents: [],
    inAppUserIds: [],
    unreachableUserIds: [],
    controlPlane: true,
  };
}

function recipientAddressFor(
  channel: NotificationDeliveryChannel,
  recipient: { userId: string; email: string | null; phoneNumber: string | null }
): string | null {
  if (channel === 'EMAIL' || channel === 'SLACK') return recipient.email;
  if (channel === 'SMS' || channel === 'VOICE' || channel === 'WHATSAPP')
    return recipient.phoneNumber;
  if (channel === 'PUSH') return recipient.userId;
  return null;
}

/** The incident fields a page's durable envelope and policy checks need. */
export type EscalationNotificationIncident = {
  id: string;
  title?: string | null;
  description?: string | null;
  status?: string | null;
  urgency: 'LOW' | 'MEDIUM' | 'HIGH';
  priority?: string | null;
  createdAt: Date;
  serviceId?: string | null;
  service?: { id?: string; name?: string | null } | null;
  assignee?: { id?: string; name?: string | null; email?: string | null } | null;
  team?: { id?: string; name?: string | null } | null;
  /** Precomputed leads on the incident row; the executor's full-row read already has it. */
  pageContext?: unknown;
};

/**
 * Resolves everything a step's pages need, without writing anything.
 *
 * Channel selection preserves the existing notification policy: a step's
 * configured channels are intersected with what the recipient has enabled, and
 * quiet hours are applied by the notification domain, not by escalation.
 */
export async function planEscalationNotificationIntents(input: {
  /** Already loaded by the executor; this module does not re-read it. */
  incident: EscalationNotificationIncident;
  recipients: readonly string[];
  /** Step channel restriction, or undefined to use recipient preferences. */
  stepChannels?: readonly NotificationDeliveryChannel[];
  eventKey: string;
  displayMessage: string;
  generation: number;
  stepIndex: number;
  /** The incident's user owner once this step commits (existing or step-assigned). */
  assigneeAtPage?: string | null;
}): Promise<EscalationNotificationPlan> {
  const incident = input.incident;
  const plan = emptyEscalationNotificationPlan(
    incident.id,
    input.eventKey,
    input.generation,
    input.stepIndex,
    incident.createdAt
  );
  plan.displayMessage = input.displayMessage;
  plan.assigneeAtPage = input.assigneeAtPage ?? null;
  if (input.recipients.length === 0) return plan;

  // The envelope is the durable message body. It is keyed on the incident's
  // creation instant, never on escalation scheduling fields, which move while a
  // step's channels are still being fanned out.
  plan.durableMessage = encodeNotificationEnvelope(
    buildNotificationEnvelope(
      { ...incident, updatedAt: incident.createdAt },
      'triggered',
      incident.createdAt,
      input.displayMessage
    )
  );

  const stepChannels = input.stepChannels?.filter(channel =>
    NOTIFICATION_CHANNELS.includes(channel)
  );
  const rulesByUser = await loadNotificationRulesFor(input.recipients, incident.urgency);
  const now = Date.now();

  for (const userId of input.recipients) {
    const [recipient, enabledChannels] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          status: true,
          email: true,
          phoneNumber: true,
          timeZone: true,
          quietHoursEnabled: true,
          quietHoursStartMinutes: true,
          quietHoursEndMinutes: true,
          quietHoursWeekendAllDay: true,
          bundleLowUrgencyPages: true,
        },
      }),
      getUserNotificationChannels(userId),
    ]);

    // Only ACTIVE responders are paged, matching target resolution.
    if (!recipient || recipient.status !== 'ACTIVE') {
      plan.unreachableUserIds.push(userId);
      continue;
    }

    // Every paged responder gets the in-app record even if no external channel
    // survives, so the page is visible somewhere.
    plan.inAppUserIds.push(userId);

    // Opted-in low-urgency pages are bundled; delayed rule steps never are (they are already timed).
    const bundle =
      recipient.bundleLowUrgencyPages &&
      incident.urgency === 'LOW' &&
      incident.priority !== 'P1' &&
      incident.priority !== 'P2';
    const schedule = resolveRuleSchedule(
      rulesByUser.get(userId) ?? [],
      enabledChannels,
      stepChannels
    );
    if (schedule) {
      let reachable = false;
      for (const rule of schedule) {
        const recipientAddress = recipientAddressFor(rule.channel, {
          userId,
          email: recipient.email,
          phoneNumber: recipient.phoneNumber,
        });
        if (!PERSONAL_CHANNELS.includes(rule.channel) || !recipientAddress) continue;
        const delayed = rule.delayMinutes > 0;
        const sendAt = new Date(now + rule.delayMinutes * 60_000);
        const eventKey = delayed
          ? `${input.eventKey}:rule:${rule.channel}:${rule.delayMinutes}`
          : input.eventKey;
        // Quiet hours (LOW urgency only) are judged at the moment the step would ring.
        const held = filterChannelsForQuietHours(
          [rule.channel],
          incident.urgency,
          recipient,
          sendAt
        ).blockedChannels.has(rule.channel);
        plan.intents.push({
          notificationId: notificationIntentId({
            eventKey: held ? `${eventKey}:suppressed` : eventKey,
            eventType: 'triggered',
            eventAt: incident.createdAt,
            userId,
            channel: rule.channel,
            triggerGeneration: input.generation,
          }),
          userId,
          channel: rule.channel,
          recipientAddress,
          eventKey,
          ...(held
            ? { suppressedReason: QUIET_HOURS_SUPPRESSION_REASON }
            : delayed
              ? { scheduledAt: sendAt, ruleDelayMinutes: rule.delayMinutes }
              : bundle
                ? { bundle }
                : {}),
        });
        if (!held) reachable = true;
      }
      if (!reachable) plan.unreachableUserIds.push(userId);
      continue;
    }

    let channels = enabledChannels as NotificationDeliveryChannel[];
    if (stepChannels && stepChannels.length > 0) {
      const selected = channels.filter(channel => stepChannels.includes(channel));
      // No overlap: page on the recipient's own enabled channels rather than leaving them
      // in-app only. Matches sendUserNotification's fallback for the same situation.
      channels = selected.length > 0 ? selected : channels;
    }

    const quietHours = filterChannelsForQuietHours(channels, incident.urgency, recipient);
    // Leave a SKIPPED record for each channel quiet hours held back, so history says why.
    for (const channel of channels.filter(channel => quietHours.blockedChannels.has(channel))) {
      const recipientAddress = recipientAddressFor(channel, {
        userId,
        email: recipient.email,
        phoneNumber: recipient.phoneNumber,
      });
      if (!PERSONAL_CHANNELS.includes(channel) || !recipientAddress) continue;
      plan.intents.push({
        notificationId: notificationIntentId({
          eventKey: `${input.eventKey}:suppressed`,
          eventType: 'triggered',
          eventAt: incident.createdAt,
          userId,
          channel,
          triggerGeneration: input.generation,
        }),
        userId,
        channel,
        recipientAddress,
        suppressedReason: QUIET_HOURS_SUPPRESSION_REASON,
      });
    }
    channels = quietHours.channels.filter(channel => PERSONAL_CHANNELS.includes(channel));

    if (channels.length === 0) {
      plan.unreachableUserIds.push(userId);
      continue;
    }

    for (const channel of channels) {
      const recipientAddress = recipientAddressFor(channel, {
        userId,
        email: recipient.email,
        phoneNumber: recipient.phoneNumber,
      });
      if (!recipientAddress) continue;

      plan.intents.push({
        notificationId: notificationIntentId({
          eventKey: input.eventKey,
          eventType: 'triggered',
          eventAt: incident.createdAt,
          userId,
          channel,
          triggerGeneration: input.generation,
        }),
        userId,
        channel,
        recipientAddress,
        ...(bundle ? { bundle } : {}),
      });
    }
  }

  const deliverable = plan.intents.filter(intent => !intent.suppressedReason);
  if (plan.controlPlane && deliverable.length > 0) {
    const { pinNotificationProviderKeys } = await import('../notification-control-plane');
    const pinned = await pinNotificationProviderKeys(deliverable.map(intent => intent.channel));
    for (const intent of deliverable) {
      intent.providerKey = pinned.get(intent.channel);
    }
  }

  return plan;
}

/**
 * Persists a step's pages inside the caller's transaction.
 *
 * Throwing here aborts the escalation step's commit, which is the intended
 * contract: a step must not report itself executed while a responder it meant
 * to page exists nowhere durable.
 */
export async function materializeEscalationNotificationIntents(
  tx: Prisma.TransactionClient,
  plan: EscalationNotificationPlan
): Promise<{ created: number }> {
  if (plan.inAppUserIds.length > 0) {
    await createInAppNotifications(
      {
        userIds: plan.inAppUserIds,
        type: 'INCIDENT',
        title: plan.inAppTitle ?? PAGE_NOTIFICATION_TITLE,
        message: plan.displayMessage,
        entityType: 'INCIDENT',
        entityId: plan.incidentId,
        dedupeKey: plan.eventKey,
      },
      tx
    );
  }

  if (plan.intents.length === 0) return { created: 0 };

  const { createCentralNotificationIntent } = await import('../notification-control-plane');
  let created = 0;
  for (const intent of plan.intents) {
    const result = await createCentralNotificationIntent(
      {
        category: 'INCIDENT',
        channel: intent.channel,
        recipientType: 'USER',
        recipientId: intent.userId,
        recipientAddress: intent.recipientAddress,
        userId: intent.userId,
        incidentId: plan.incidentId,
        templateKey: 'incident-triggered',
        sourceType: plan.sourceType ?? 'INCIDENT',
        sourceId: plan.incidentId,
        // A suppressed record has its own key, so it can never block a real page.
        eventKey: intent.suppressedReason
          ? `${intent.eventKey ?? plan.eventKey}:suppressed`
          : (intent.eventKey ?? plan.eventKey),
        scheduledAt: intent.scheduledAt,
        suppressedReason: intent.suppressedReason,
        displayMessage: 'Incident notification',
        trafficClass: 'CRITICAL',
        // A bundled page is low urgency by construction, and the noise controller only bundles below
        // responder-critical priority.
        priority: intent.bundle
          ? NOTIFICATION_PRIORITY.RESPONDER
          : NOTIFICATION_PRIORITY.RESPONDER_CRITICAL,
        bundle: intent.bundle,
        escalationStepIndex: plan.stepIndex,
        eventAt: plan.eventAt,
        payload: {
          kind: `INCIDENT_${intent.channel}`,
          userId: intent.userId,
          incidentId: plan.incidentId,
          eventType: 'triggered',
          // The event instant must match the identity the control plane
          // checks against, which is the incident's creation instant.
          eventAt: plan.eventAt.toISOString(),
          escalationGeneration: plan.generation,
          escalationStep: plan.stepIndex,
          ...(plan.responderPage
            ? {
                responderPage: true,
                ...(plan.statusAtPage ? { statusAtPage: plan.statusAtPage } : {}),
                ...(plan.pagedAt ? { pagedAt: plan.pagedAt.toISOString() } : {}),
              }
            : {}),
          durableMessage: plan.durableMessage,
          ...(intent.providerKey ? { providerKey: intent.providerKey } : {}),
          ...(intent.ruleDelayMinutes
            ? {
                ruleDelayMinutes: intent.ruleDelayMinutes,
                assigneeAtPage: plan.assigneeAtPage ?? null,
              }
            : {}),
        } as never,
      },
      tx as never
    );
    // The control plane derives its own row id. Delivery has to use that id,
    // not the legacy one this plan computed.
    intent.storedId = result.id;
    intent.storedSkipped = result.skipped;
    if (result.created) created += 1;
  }
  return { created };
}

/**
 * Delivers already-committed intents. Best effort by design: the step is
 * already durable, and anything left undelivered is swept by the notification
 * retry path, so a provider outage cannot lose an intended page.
 */
export async function deliverEscalationNotificationIntents(
  plan: EscalationNotificationPlan
): Promise<Array<{ userId: string; channel: string; outcome: string }>> {
  const outcomes: Array<{ userId: string; channel: string; outcome: string }> = [];

  for (const intent of plan.intents) {
    // Set by materialization. An intent with no stored id was never committed,
    // so there is nothing to deliver.
    const storedId = intent.storedId;
    if (!storedId) continue;
    if (intent.storedSkipped) {
      outcomes.push({ userId: intent.userId, channel: intent.channel, outcome: 'SKIPPED' });
      continue;
    }
    // A delayed rule step is not due yet; the central queue sends it on time.
    if (intent.scheduledAt) {
      outcomes.push({ userId: intent.userId, channel: intent.channel, outcome: 'QUEUED' });
      continue;
    }

    try {
      const { deliverCentralNotification } = await import('../notification-control-plane');
      const result = await deliverCentralNotification(storedId);
      outcomes.push({
        userId: intent.userId,
        channel: intent.channel,
        outcome: result.success ? 'DELIVERED' : 'QUEUED',
      });
    } catch {
      // The central worker owns retries; immediate dispatch is only a fast path.
      outcomes.push({ userId: intent.userId, channel: intent.channel, outcome: 'QUEUED' });
    }
  }

  return outcomes;
}
