import 'server-only';
import { createHash, createHmac } from 'node:crypto';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { checkRateLimit } from '@/lib/rate-limit';
import { getEncryptionKey } from '@/lib/encryption';
import { enqueueCentralNotification } from '@/lib/notification-control-plane';
import { getBaseUrl } from '@/lib/env-validation';
import { publishSquireUpdate, type SquireDestination } from '@/lib/chatops/squire/publish';
import { channelSafeInvestigation } from '../memory/proactive-digest';
import type { DeliveryPlan, Depth } from './contract';
import { evidenceChannelLines, type EvidencePack } from './evidence';
import { readVerdict } from './synthesize';

/**
 * Posts an auto-investigation result where its rule's delivery plan says, after the original alert notification
 * (the run itself starts after paging). Chat and webhooks only ever get channel-safe content: hypothesis titles,
 * confidence, metric deltas and a link; never log lines, error text or the model's explanations.
 */

export interface DeliveryInput {
  incidentId: string;
  title: string;
  depth: Depth;
  plan: DeliveryPlan;
  /** The AI conclusion's markdown, when a model ran. */
  answer: string | null;
  pack: EvidencePack | null;
  /** 1 for the first run; later runs are live re-assessments. */
  revision: number;
}

export type DeliveryOutcome = 'delivered' | 'quiet' | 'nothing' | 'resolved' | 'rate_limited';

// shortcut: the signing secret is derived from the active encryption key, so rotating that key changes it;
// store a dedicated secret if receivers need it to survive key rotation.
export function autoInvestigationWebhookSecret(): string | null {
  const key = getEncryptionKey();
  return key
    ? createHmac('sha256', key).update('squire-auto-investigation-webhook').digest('hex')
    : null;
}

const link = (incidentId: string) => `/incidents/${encodeURIComponent(incidentId)}?insights=why`;

/** Channel-safe markdown for this delivery, or null when the plan's quiet rules hold it back. */
export function deliveryMarkdown(input: DeliveryInput): string | null {
  const { plan, answer, pack, incidentId } = input;
  const kpis = pack && plan.content === 'SUMMARY' ? evidenceChannelLines(pack) : [];
  if (answer) {
    const verdict = readVerdict(answer);
    if (plan.suppressInconclusive && verdict.inconclusive) return null;
    if (verdict.topConfidence < plan.minConfidence) return null;
    const body = channelSafeInvestigation(answer, incidentId);
    return kpis.length
      ? [body, '**Key signals**', ...kpis.map(line => `- ${line}`)].join('\n')
      : body;
  }
  // Evidence only: worth a post only when there is a metric to show.
  const lines = pack ? evidenceChannelLines(pack) : [];
  if (!lines.length) return null;
  const gaps = pack?.missing.length ?? 0;
  return [
    '**Squire evidence**',
    ...lines.map(line => `- ${line}`),
    ...(gaps ? [`_${gaps} source${gaps === 1 ? '' : 's'} could not be read._`] : []),
    `_Details: [open the incident in OpsKnight](${link(incidentId)})._`,
  ].join('\n');
}

export async function deliverAutoInvestigation(input: DeliveryInput): Promise<DeliveryOutcome> {
  const { plan, incidentId } = input;
  if (!plan.targets.length) return 'nothing';
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    select: { status: true },
  });
  if (!incident) return 'nothing';
  if (plan.suppressIfResolved && incident.status === 'RESOLVED') return 'resolved';
  const markdown = deliveryMarkdown(input);
  if (!markdown) return 'quiet';
  // POST_ONCE: later runs only update the in-app note.
  if (plan.updates === 'POST_ONCE' && input.revision > 1) return 'quiet';
  if (
    !(
      await checkRateLimit(
        `squire:auto-investigation:delivery:${incidentId}`,
        plan.maxPostsPerHour,
        3_600_000
      )
    ).allowed
  )
    return 'rate_limited';

  const verdict = input.answer ? readVerdict(input.answer) : null;
  const heading = input.answer
    ? `Squire ${input.depth === 'SUMMARY' ? 'summary' : 'investigation'}${input.revision > 1 ? ` (update ${input.revision - 1})` : ''}: ${input.title}`
    : `Squire evidence: ${input.title}`;
  // THREAD_UPDATES: the first result is edited in place, every later one is a new threaded reply.
  const kind = plan.updates === 'THREAD_UPDATES' && input.revision > 1 ? 'DIGEST' : 'INVESTIGATION';
  const post = (destination: SquireDestination) =>
    publishSquireUpdate({
      incidentId,
      kind,
      title: heading.slice(0, 200),
      markdown,
      destination,
    });

  for (const target of plan.targets) {
    try {
      if (target === 'WAR_ROOM') await post('WAR_ROOM');
      else if (target === 'ALERT_THREAD') await post('ALERT_THREAD');
      else if (target === 'WEBHOOK' && plan.webhookUrl) {
        // A durable notification intent: the control plane retries, records every attempt and applies the
        // outbound address checks (HTTPS only here, enforced when the rule was saved).
        const secret = autoInvestigationWebhookSecret();
        const endpoint = createHash('sha256').update(plan.webhookUrl).digest('hex').slice(0, 16);
        await enqueueCentralNotification({
          category: 'INCIDENT',
          channel: 'WEBHOOK',
          recipientType: 'WEBHOOK',
          recipientAddress: plan.webhookUrl,
          incidentId,
          templateKey: 'squire-auto-investigation',
          sourceType: 'SQUIRE_AUTO_INVESTIGATION',
          sourceId: incidentId,
          eventKey: `squire-auto-investigation:${incidentId}:${input.revision}:${endpoint}`,
          displayMessage: heading.slice(0, 200),
          trafficClass: 'TRANSACTIONAL',
          payload: {
            kind: 'WEBHOOK',
            url: plan.webhookUrl,
            ...(secret ? { secret } : {}),
            payload: {
              type: 'squire.auto_investigation',
              incidentId,
              title: input.title.slice(0, 200),
              depth: input.depth,
              revision: input.revision,
              verdict: verdict
                ? { inconclusive: verdict.inconclusive, topConfidence: verdict.topConfidence }
                : null,
              signals: input.pack ? evidenceChannelLines(input.pack, 10) : [],
              missing: input.pack?.missing.length ?? 0,
              markdown,
              url: `${getBaseUrl()}${link(incidentId)}`,
            },
          },
        });
      }
    } catch (error) {
      // One failing destination never stops the others; chat delivery retries on its own.
      logger.warn('[Squire] Auto-investigation delivery failed', {
        target,
        error: error instanceof Error ? error.name : 'error',
      });
    }
  }
  return 'delivered';
}
