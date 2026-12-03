import 'server-only';
import { createHash, createHmac } from 'node:crypto';
import prisma from '@/lib/prisma';
import { redactPersonalData, redactSecrets } from '@/lib/intelligence/ai/redact';
import { logger } from '@/lib/logger';
import { checkRateLimit } from '@/lib/rate-limit';
import { getEncryptionKey } from '@/lib/encryption';
import { enqueueCentralNotification } from '@/lib/notification-control-plane';
import { getBaseUrl } from '@/lib/env-validation';
import {
  publishSquireUpdate,
  type SquireBriefCard,
  type SquireDestination,
} from '@/lib/chatops/squire/publish';
import { channelSafeInvestigation } from '../memory/proactive-digest';
import { renderDeliveryTemplate, type DeliveryPlan, type Depth } from './contract';
import { inTimeWindow } from './evaluate';
import {
  enqueueJiraCommentOperations,
  jiraCommentableIncidentLinksWhere,
} from '@/lib/external-operations';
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

/** The channel-safe values a template may use: verdict lines from the channel rendering, numbers, a link. */
function templateValues(
  input: DeliveryInput,
  channelBody: string,
  verdict: { topConfidence: number; inconclusive: boolean } | null
) {
  const hypotheses = channelBody
    .split('\n')
    .filter(line => /^\d+\. \*\*/.test(line) || /^Result: inconclusive/.test(line));
  return {
    title: input.title.replace(/[*_~`[\]<>|]/g, '').slice(0, 200),
    verdict:
      hypotheses.join('\n') || (input.answer ? 'Inconclusive so far.' : 'Evidence gathered.'),
    confidence: verdict ? `${Math.round(verdict.topConfidence * 100)}%` : 'n/a',
    signals: input.pack
      ? evidenceChannelLines(input.pack)
          .map(line => `- ${line}`)
          .join('\n')
      : '',
    link: link(input.incidentId),
    depth: input.depth.toLowerCase(),
  };
}

/** Inside the plan's quiet hours nothing is sent; the in-app note is written regardless. */
export function inQuietHours(plan: DeliveryPlan, now = new Date()): boolean {
  return Boolean(plan.quietHours && inTimeWindow({ ...plan.quietHours, when: 'INSIDE' }, now));
}

/** Channel-safe markdown for this delivery, or null when the plan's quiet rules hold it back. */
export function deliveryMarkdown(input: DeliveryInput): string | null {
  const { plan, answer, pack, incidentId } = input;
  const kpis = pack && plan.content === 'SUMMARY' ? evidenceChannelLines(pack) : [];
  if (answer) {
    const verdict = readVerdict(answer);
    if (plan.suppressInconclusive && verdict.inconclusive) return null;
    if (verdict.topConfidence < plan.minConfidence) return null;
    const body = channelSafeInvestigation(answer, incidentId);
    if (plan.template)
      return renderDeliveryTemplate(plan.template, templateValues(input, body, verdict));
    return kpis.length
      ? [body, '**Key signals**', ...kpis.map(line => `- ${line}`)].join('\n')
      : body;
  }
  // Evidence only: worth a post only when there is a metric to show.
  const lines = pack ? evidenceChannelLines(pack) : [];
  if (!lines.length) return null;
  if (plan.template) return renderDeliveryTemplate(plan.template, templateValues(input, '', null));
  const gaps = pack?.missing.length ?? 0;
  return [
    '**Squire evidence**',
    ...lines.map(line => `- ${line}`),
    ...(gaps ? [`_${gaps} source${gaps === 1 ? '' : 's'} could not be read._`] : []),
    `_Details: [open the incident in OpsKnight](${link(incidentId)})._`,
  ].join('\n');
}

/**
 * The brief as a chat card, from the same channel-safe parts as the text: hypothesis titles and confidence
 * (via channelSafeInvestigation), metric lines, which sources were checked and up to three next checks
 * (short steps for the responder). Never explanation prose or log text: they can quote records the channel's
 * members may not read.
 */
export function briefCard(input: DeliveryInput): SquireBriefCard {
  const safe = input.answer ? channelSafeInvestigation(input.answer, input.incidentId) : '';
  const causes = [...safe.matchAll(/^\d+\.\s+\*\*(.+?)\*\*\s+—\s+confidence (\d{1,3})%/gm)].map(
    match => ({
      title: match[1]!.slice(0, 200),
      confidence: Number(match[2]) / 100,
    })
  );
  const inconclusive = !input.answer || /Result: inconclusive/.test(safe) || causes.length === 0;
  const seen = new Map<string, SquireBriefCard['sources'][number]>();
  for (const section of input.pack?.sections ?? []) {
    const label = section.connection?.name ?? (section.recipeId === 'changes' ? 'Changes' : null);
    if (!label) continue;
    const current = seen.get(label);
    // A source counts as read when any of its reads worked.
    if (!current || (current.status !== 'ok' && section.status === 'ok'))
      seen.set(label, {
        label: label.slice(0, 80),
        status: section.status,
        // The source's own deep link (vendor view, commit or pull request); https only.
        ...(section.link && /^https:\/\//.test(section.link)
          ? { link: section.link.slice(0, 500) }
          : {}),
      });
  }
  return {
    headline: input.answer
      ? inconclusive
        ? 'The evidence read so far does not establish a cause.'
        : causes[0]!.title
      : 'Evidence gathered; no AI conclusion for this incident.',
    inconclusive,
    concluded: Boolean(input.answer),
    causes: causes.slice(0, 3),
    signals: input.pack ? evidenceChannelLines(input.pack, 5) : [],
    sources: [...seen.values()].slice(0, 12),
    nextChecks: nextChecksOf(input.answer),
  };
}

/** The brief's first three "Next checks" as one-line steps, secrets and personal data masked (240 chars each). */
export function nextChecksOf(answer: string | null | undefined): string[] {
  const section = answer?.split(/^### Next checks\s*$/m)[1]?.split(/^#{1,3} /m)[0] ?? '';
  return [...section.matchAll(/^- (.+)$/gm)]
    .map(match => redactPersonalData(redactSecrets(match[1]!)).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 3)
    .map(line => (line.length > 240 ? `${line.slice(0, 239)}…` : line));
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
  if (inQuietHours(plan)) return 'quiet';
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
      // Digests stay threaded text; the brief itself is a card (a custom template keeps its own text).
      ...(kind === 'INVESTIGATION' && !plan.template ? { card: briefCard(input) } : {}),
    });

  for (const target of plan.targets) {
    try {
      if (target === 'WAR_ROOM') await post('WAR_ROOM');
      else if (target === 'ALERT_THREAD') await post('ALERT_THREAD');
      else if (target === 'CHANNEL' && plan.channel) {
        await enqueueCentralNotification({
          category: 'INCIDENT',
          channel: plan.channel.provider === 'SLACK' ? 'SLACK' : 'MICROSOFT_TEAMS',
          recipientType:
            plan.channel.provider === 'SLACK' ? 'SLACK_CHANNEL' : 'MICROSOFT_TEAMS_CHANNEL',
          recipientAddress: plan.channel.channel,
          incidentId,
          templateKey: 'squire-auto-investigation-channel',
          sourceType: 'SQUIRE_AUTO_INVESTIGATION',
          sourceId: incidentId,
          eventKey: `squire-auto-investigation:${incidentId}:${input.revision}:channel:${plan.channel.channel}`,
          displayMessage: heading.slice(0, 200),
          trafficClass: 'TRANSACTIONAL',
          payload: {
            kind: 'CHAT_TEXT',
            provider: plan.channel.provider,
            channel: plan.channel.channel,
            ...(plan.channel.teamId ? { teamId: plan.channel.teamId } : {}),
            ...(plan.channel.tenantId ? { tenantId: plan.channel.tenantId } : {}),
            title: heading.slice(0, 200),
            text: markdown,
            url: `${getBaseUrl()}${link(incidentId)}`,
          },
        });
      } else if (target === 'EMAIL' && plan.emails?.length) {
        const [{ renderEmail }, { SquireAutoInvestigationEmail }] = await Promise.all([
          import('@/emails/render'),
          import('@/emails/templates/squire-auto-investigation'),
        ]);
        const template = await renderEmail(
          SquireAutoInvestigationEmail({
            incidentTitle: input.title.slice(0, 200),
            depth: input.answer
              ? input.depth === 'SUMMARY'
                ? 'summary'
                : 'investigation'
              : 'evidence',
            verdict: templateValues(
              input,
              input.answer ? channelSafeInvestigation(input.answer, incidentId) : '',
              verdict
            )
              .verdict.split('\n')
              .map(line => line.replace(/\*\*/g, ''))
              .filter(Boolean),
            signals: input.pack ? evidenceChannelLines(input.pack) : [],
            incidentUrl: `${getBaseUrl()}${link(incidentId)}`,
            revision: input.revision,
          })
        );
        for (const to of plan.emails)
          await enqueueCentralNotification({
            category: 'INCIDENT',
            channel: 'EMAIL',
            recipientType: 'EMAIL',
            recipientAddress: to,
            incidentId,
            templateKey: 'squire-auto-investigation',
            sourceType: 'SQUIRE_AUTO_INVESTIGATION',
            sourceId: incidentId,
            eventKey: `squire-auto-investigation:${incidentId}:${input.revision}:email:${to}`,
            displayMessage: heading.slice(0, 200),
            trafficClass: 'TRANSACTIONAL',
            payload: {
              kind: 'EMAIL',
              to,
              subject: heading.slice(0, 200),
              ...template,
            },
          });
      } else if (target === 'JIRA') {
        // A comment on every Jira issue linked to the incident, through the durable Jira operation queue.
        const links = await prisma.externalIssueLink.findMany({
          where: jiraCommentableIncidentLinksWhere(incidentId),
          select: { externalKey: true },
          take: 5,
        });
        if (links.length)
          await enqueueJiraCommentOperations(
            links.flatMap(row =>
              row.externalKey
                ? [
                    {
                      incidentId,
                      externalKey: row.externalKey,
                      eventId: `squire-auto-investigation-${input.revision}`,
                      comment:
                        `${heading}\n\n${markdown.replace(/\*\*/g, '').replace(/_/g, '')}\n\n${getBaseUrl()}${link(incidentId)}`.slice(
                          0,
                          8_000
                        ),
                    },
                  ]
                : []
            )
          );
      } else if (target === 'WEBHOOK' && plan.webhookUrl) {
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
