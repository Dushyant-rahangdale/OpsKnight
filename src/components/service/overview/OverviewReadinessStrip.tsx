import Link from 'next/link';
import { BellRing, ChevronRight, Radio, ShieldAlert, Webhook, Workflow } from 'lucide-react';
import { cn } from '@/lib/utils';
import type {
  OverviewEscalationStep,
  OverviewResponder,
  OverviewWiringSummary,
  SetupStep,
} from './types';

type OverviewReadinessStripProps = {
  setup: SetupStep[];
  policy: {
    href: string;
    name: string;
    steps: OverviewEscalationStep[];
    liveResponders?: OverviewResponder[];
  } | null;
  escalationHref: string;
  wiring?: OverviewWiringSummary;
};

type TileTone = 'ok' | 'warning' | 'info' | 'neutral';

type TileConfig = {
  id: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  statusLabel: string;
  tone: TileTone;
  href: string;
  Icon: typeof BellRing;
};

function tileStyleOf(tone: TileTone): { pill: string; iconBox: string; cardBorder?: string } {
  switch (tone) {
    case 'ok':
      return {
        pill: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
        iconBox:
          'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:border-emerald-500/30 dark:text-emerald-300',
      };
    case 'warning':
      return {
        pill: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300',
        iconBox:
          'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:border-amber-500/35 dark:text-amber-300',
        cardBorder: 'border-amber-500/30 dark:border-amber-500/30',
      };
    case 'info':
      return {
        pill: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300',
        iconBox:
          'border-sky-500/25 bg-sky-500/10 text-sky-600 dark:border-sky-500/30 dark:text-sky-300',
        cardBorder: 'border-sky-500/30 dark:border-sky-500/30',
      };
    case 'neutral':
    default:
      return {
        pill: 'border-border bg-muted/70 text-muted-foreground',
        iconBox: 'border-border/80 bg-muted/40 text-muted-foreground',
      };
  }
}

function findSetupHref(setup: SetupStep[], id: string, fallback: string): string {
  return setup.find(step => step.id === id)?.href ?? fallback;
}

function findSetupDone(setup: SetupStep[], id: string): boolean {
  return Boolean(setup.find(step => step.id === id)?.done);
}

/**
 * Four-tile operational signal bar summarizing live responder coverage, ingest sources,
 * notification routing, and runbook/maintenance safeguards.
 */
export function OverviewReadinessStrip({
  setup,
  policy,
  escalationHref,
  wiring,
}: OverviewReadinessStripProps) {
  const firstStep = policy?.steps[0];
  const responders = policy?.liveResponders ?? [];

  const responderTile: TileConfig = policy
    ? {
        id: 'oncall',
        eyebrow: 'On-call routing',
        title:
          responders.length > 0
            ? responders.length === 1
              ? (responders[0]?.name ?? firstStep?.target ?? policy.name)
              : `${responders[0]?.name ?? 'Responder'} +${responders.length - 1}`
            : (firstStep?.target ?? policy.name),
        subtitle:
          responders.length > 0
            ? `On call now · ${policy.name}`
            : firstStep
              ? `${policy.name} · Step 1 (${firstStep.kind})`
              : `${policy.name} · No steps added`,
        statusLabel:
          responders.length > 0 ? 'Live now' : policy.steps.length > 0 ? 'Policy' : 'Empty',
        tone: responders.length > 0 ? 'ok' : policy.steps.length > 0 ? 'neutral' : 'warning',
        href: policy.href,
        Icon: BellRing,
      }
    : {
        id: 'oncall',
        eyebrow: 'On-call routing',
        title: 'No policy attached',
        subtitle: 'Incidents will open without paging a responder',
        statusLabel: 'Needs setup',
        tone: 'warning',
        href: escalationHref,
        Icon: BellRing,
      };

  const integrationsHref =
    wiring?.integrations.href ?? findSetupHref(setup, 'integrations', escalationHref);
  const integrationsDone = wiring
    ? wiring.integrations.totalCount > 0
    : findSetupDone(setup, 'integrations');
  const sourceLabels = wiring?.integrations.items
    .filter(item => item.enabled)
    .slice(0, 2)
    .map(item => item.typeLabel);
  const integrationsTile: TileConfig = {
    id: 'integrations',
    eyebrow: 'Alert ingest',
    title: wiring
      ? wiring.integrations.totalCount > 0
        ? `${wiring.integrations.activeCount} active ${wiring.integrations.activeCount === 1 ? 'source' : 'sources'}`
        : 'No sources connected'
      : integrationsDone
        ? 'Connected'
        : 'No sources connected',
    subtitle: wiring
      ? wiring.integrations.totalCount > 0
        ? sourceLabels && sourceLabels.length > 0
          ? `${sourceLabels.join(', ')}${wiring.integrations.totalCount > sourceLabels.length ? ` +${wiring.integrations.totalCount - sourceLabels.length}` : ''}`
          : `${wiring.integrations.totalCount} paused integration(s)`
        : 'Connect Prometheus, GitHub, Datadog or Events API'
      : integrationsDone
        ? 'Monitoring ingest configured'
        : 'Connect monitoring tools to auto-trigger incidents',
    statusLabel: integrationsDone ? 'Ingesting' : 'Needs setup',
    tone: integrationsDone ? 'ok' : 'warning',
    href: integrationsHref,
    Icon: Radio,
  };

  const notificationsHref =
    wiring?.notifications.href ?? findSetupHref(setup, 'notifications', escalationHref);
  const notificationsDone = wiring
    ? wiring.notifications.channelCount > 0
    : findSetupDone(setup, 'notifications');
  const channelParts: string[] = [];
  if (wiring) {
    if (wiring.notifications.slackCount > 0) channelParts.push('Slack');
    if (wiring.notifications.teamsCount > 0) channelParts.push('Teams');
    if (wiring.notifications.webhookCount > 0) {
      channelParts.push(
        wiring.notifications.webhookCount === 1
          ? '1 webhook'
          : `${wiring.notifications.webhookCount} webhooks`
      );
    }
    if (wiring.notifications.jiraConnected) channelParts.push('Jira');
  }
  const notificationsTile: TileConfig = {
    id: 'notifications',
    eyebrow: 'Team updates',
    title: wiring
      ? wiring.notifications.channelCount > 0
        ? `${wiring.notifications.channelCount} ${wiring.notifications.channelCount === 1 ? 'channel' : 'channels'} active`
        : 'No channels configured'
      : notificationsDone
        ? 'Channel connected'
        : 'No channels configured',
    subtitle:
      channelParts.length > 0
        ? channelParts.join(' · ')
        : 'Broadcast updates to Slack, Teams, or webhooks',
    statusLabel: notificationsDone ? 'Routed' : 'Optional',
    tone: notificationsDone ? 'ok' : 'neutral',
    href: notificationsHref,
    Icon: Webhook,
  };

  const maintenance = wiring?.safeguards.maintenance ?? null;
  const runbooksCount =
    wiring?.safeguards.runbookCount ?? (findSetupDone(setup, 'runbooks') ? 1 : 0);
  const safeguardsHref = maintenance
    ? maintenance.href
    : wiring?.safeguards.canReadRunbooks
      ? wiring.safeguards.runbooksHref
      : findSetupHref(setup, 'runbooks', escalationHref);
  const safeguardsTile: TileConfig = maintenance
    ? {
        id: 'safeguards',
        eyebrow: 'Safeguards',
        title: `Maintenance: ${maintenance.title}`,
        subtitle: `Suppressing until ${maintenance.endsLabel}`,
        statusLabel: 'Active window',
        tone: 'info',
        href: maintenance.href,
        Icon: ShieldAlert,
      }
    : {
        id: 'safeguards',
        eyebrow: 'Automation & hours',
        title:
          runbooksCount > 0
            ? `${runbooksCount} ${runbooksCount === 1 ? 'runbook rule' : 'runbook rules'}`
            : 'No runbook attached',
        subtitle: wiring
          ? `${wiring.safeguards.supportHoursDefined ? 'Custom support hours' : 'Workspace 24x7 defaults'}${wiring.safeguards.autoWarRoom ? ' · Auto war room' : ''}`
          : findSetupDone(setup, 'support-hours')
            ? 'Custom support hours active'
            : 'Using workspace support hours',
        statusLabel: runbooksCount > 0 ? 'Protected' : 'Manual',
        tone: runbooksCount > 0 ? 'ok' : 'neutral',
        href: safeguardsHref,
        Icon: Workflow,
      };

  const tiles = [responderTile, integrationsTile, notificationsTile, safeguardsTile];

  return (
    <section
      aria-label="Service operational readiness"
      className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
    >
      {tiles.map(({ id, eyebrow, title, subtitle, statusLabel, tone, href, Icon }) => {
        const style = tileStyleOf(tone);
        return (
          <Link
            key={id}
            href={href}
            scroll={false}
            className={cn(
              'group flex min-w-0 flex-col justify-between gap-2.5 rounded-xl border border-border/85 bg-card p-3.5 shadow-2xs transition-all',
              'hover:border-border hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
              style.cardBorder
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-md border',
                    style.iconBox
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {eyebrow}
                </span>
              </div>
              <span
                className={cn(
                  'shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4',
                  style.pill
                )}
              >
                {statusLabel}
              </span>
            </div>

            <div className="flex items-end justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold tracking-tight text-foreground">
                  {title}
                </p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</p>
              </div>
              <ChevronRight
                className="h-4 w-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                aria-hidden="true"
              />
            </div>
          </Link>
        );
      })}
    </section>
  );
}
