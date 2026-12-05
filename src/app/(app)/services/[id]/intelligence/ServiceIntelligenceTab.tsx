import { Fragment, type ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import prisma from '@/lib/prisma';
import EmptyState from '@/components/ui/EmptyState';
import { loadSection, type SectionResult } from '@/lib/intelligence/overview/scope';
import { RECURRING_WINDOW_DAYS } from '@/lib/intelligence/insights/service';
import {
  SERVICE_INTELLIGENCE_LIMITS,
  getServiceAlertQuality,
  getServiceAutoGate,
  getServiceDependencyNeighbourhood,
  getServiceLearnedFactCount,
  getServiceNoiseStatus,
  getServiceRecentChanges,
  getServiceRecurringProblems,
  getServiceSloAlerts,
  getServiceSloBurn,
  type ServiceDependencyNeighbourhood,
  type ServiceIntelligenceAccess,
} from '@/lib/intelligence/surfaces/service-intelligence';
import { explainDependencyEvidence } from '@/lib/intelligence/helpers/dependency-explain';
import {
  OverviewSection,
  SectionError,
  SectionSkeleton,
} from '@/components/intelligence/overview/primitives';
import {
  AlertQualityPanel,
  AutoGatePanel,
  ChangesPanel,
  DependenciesPanel,
  LearnedFactsPanel,
  NoiseStatusPanel,
  RecurringProblemsPanel,
  SloBurnPanel,
} from '@/components/service/intelligence/ServiceIntelligencePanels';
import Link from 'next/link';
import { Button } from '@/components/ui/shadcn/button';
import type { IntelligenceModeValue } from '@/lib/intelligence/contract';
import { policyModeWord } from '@/lib/intelligence/copy';
import InsightsPanel from '@/components/intelligence/insights/InsightsPanel';
import { listInsightsForScope } from '@/lib/intelligence/ops-insights/view';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';

/**
 * The service page's Intelligence tab. Rendered (and its data loaded) only while the tab is selected, so
 * the other tabs pay nothing for it. Every section loads in parallel through its own fail-soft loader:
 * a failing section shows a one-line error and the rest render. Sections with nothing to say render
 * nothing; when all of them are silent the tab says so once instead of showing empty cards.
 */

function section<T>(
  key: string,
  title: string,
  result: SectionResult<T>,
  render: (data: T) => ReactNode
): ReactNode {
  if (result.ok) {
    const node = render(result.data);
    return node ? <Fragment key={key}>{node}</Fragment> : null;
  }
  return (
    <OverviewSection key={key} id={`service-${key}`} title={title}>
      <SectionError message={result.error} />
    </OverviewSection>
  );
}

/** One evidence sentence per suggested edge; the edges were already limited to services the viewer may read. */
async function withEvidenceExplanations(data: ServiceDependencyNeighbourhood) {
  const ids = data.edges.filter(edge => edge.status === 'SUGGESTED').map(edge => edge.id);
  const rows = ids.length
    ? await prisma.serviceDependency.findMany({
        where: { id: { in: ids } },
        select: { id: true, evidence: true },
      })
    : [];
  const evidence = new Map(rows.map(row => [row.id, row.evidence]));
  const names = new Map(data.neighbours.map(node => [node.id, node.name]));
  const explanations = new Map<string, string>();
  for (const edge of data.edges) {
    if (!evidence.has(edge.id)) continue;
    const neighbour = names.get(edge.neighbourId) ?? 'the other service';
    const text = explainDependencyEvidence(
      evidence.get(edge.id),
      edge.direction === 'UPSTREAM'
        ? { upstream: neighbour, downstream: data.focus.name }
        : { upstream: data.focus.name, downstream: neighbour }
    );
    if (text) explanations.set(edge.id, text);
  }
  return { data, explanations };
}

function modeMeaning(mode: IntelligenceModeValue): string {
  switch (mode) {
    case 'OFF':
      return 'No analysis runs here, so responders see no suggestions.';
    case 'SHADOW':
      return 'It learns from incidents and records what it would suggest. Responders see nothing yet.';
    case 'SUGGEST':
      return 'Responders see similar incidents, likely causes and runbooks.';
    case 'AUTO':
      return 'It also adds reversible related links after paging.';
  }
}

export default async function ServiceIntelligenceTab({
  access,
  timeZone,
}: {
  access: ServiceIntelligenceAccess;
  timeZone: string;
}) {
  const { service, canManage } = access;
  const now = new Date();
  const [
    dependencies,
    burn,
    sloAlerts,
    quality,
    changes,
    noise,
    gate,
    recurring,
    facts,
    jira,
    insights,
    aiStatus,
  ] = await Promise.all([
    loadSection('dependencies', async () =>
      withEvidenceExplanations(await getServiceDependencyNeighbourhood(access))
    ),
    loadSection('SLO burn', () => getServiceSloBurn(access, now)),
    loadSection('SLO alerts', () => getServiceSloAlerts(access, now)),
    loadSection('alert quality', () => getServiceAlertQuality(access, now)),
    loadSection('recent changes', () => getServiceRecentChanges(access, now)),
    loadSection('noise controls', () => getServiceNoiseStatus(access, now)),
    loadSection('grouping mode', () => getServiceAutoGate(access, now)),
    loadSection('recurring problems', () => getServiceRecurringProblems(access, now)),
    loadSection('learned facts', () => getServiceLearnedFactCount(access)),
    canManage
      ? prisma.jiraConfig
          .findUnique({ where: { id: 'default' }, select: { enabled: true } })
          .catch(() => null)
      : Promise.resolve(null),
    loadSection('insights', () =>
      listInsightsForScope(access.actor, { type: 'SERVICE', id: service.id })
    ),
    getAiPublicStatus().catch(() => null),
  ]);

  // What OpsKnight noticed about this service, with an on-demand plain-language read when AI is on.
  const insightsPanel =
    insights.ok && insights.data.length > 0 ? (
      <OverviewSection
        key="insights"
        id="service-insights"
        title="Insights"
        description="What OpsKnight noticed about this service. Each one says what to check or change."
        className="xl:col-span-2"
      >
        <InsightsPanel
          insights={insights.data}
          canDecide={hasCapability(access.actor.role, CAPABILITIES.INTELLIGENCE_FEEDBACK)}
          squireName={aiStatus?.squireEnabled ? aiStatus.squireName : null}
          label={`Insights for ${service.name}`}
          phraseScope={aiStatus?.aiEnabled ? { type: 'SERVICE', id: service.id } : undefined}
        />
      </OverviewSection>
    ) : null;

  // Panels are hook-free server components, so calling them here tells us which ones are silent.
  const panels = [
    insightsPanel,
    section('slo-burn', 'SLO burn', burn, data =>
      // Alert state is an enhancement: if it fails to load the burn panel still renders.
      SloBurnPanel({ burn: data, alerts: sloAlerts.ok ? sloAlerts.data : [] })
    ),
    section('dependencies', 'Dependencies', dependencies, ({ data, explanations }) =>
      DependenciesPanel({ data, canManage, explanations })
    ),
    section('alert-quality', 'Alert quality', quality, data =>
      AlertQualityPanel({
        quality: data,
        serviceId: service.id,
        serviceName: service.name,
        canManage,
        jiraConfigured: Boolean(jira?.enabled),
      })
    ),
    section('changes', 'Recent changes', changes, data =>
      ChangesPanel({
        changes: data,
        timeZone,
        windowDays: SERVICE_INTELLIGENCE_LIMITS.changeWindowDays,
      })
    ),
    aiStatus?.aiEnabled
      ? section('noise', 'Noise controls', noise, data =>
          NoiseStatusPanel({ status: data, serviceId: service.id, timeZone, canManage })
        )
      : null,
    section('recurring', 'Recurring problems', recurring, data =>
      RecurringProblemsPanel({ problems: data, timeZone, windowDays: RECURRING_WINDOW_DAYS })
    ),
    section('auto-gate', 'Grouping mode', gate, data =>
      AutoGatePanel({ gate: data, serviceName: service.name, canManage })
    ),
    section('learned-facts', 'Learned facts', facts, data =>
      LearnedFactsPanel({ facts: data, serviceId: service.id })
    ),
  ].filter(Boolean);

  // One plain line on what Intelligence does for this service, so the tab never leaves the reader guessing.
  const mode = gate.ok ? gate.data.mode : null;
  const modeLine = mode && (
    <section
      aria-label="What Intelligence does for this service"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 xl:col-span-2"
    >
      <p className="text-sm font-normal text-muted-foreground">
        Intelligence for {service.name}:{' '}
        <span className="font-medium text-foreground">{policyModeWord(mode)}</span>.{' '}
        {modeMeaning(mode)}
      </p>
      {canManage && (
        <Button asChild size="sm" variant="outline" className="min-h-11 sm:min-h-9">
          <Link href={`/settings/intelligence/services?q=${encodeURIComponent(service.name)}`}>
            {mode === 'OFF' ? 'Turn on' : 'Change'}
          </Link>
        </Button>
      )}
    </section>
  );

  if (panels.length === 0)
    return (
      <div className="space-y-4">
        {modeLine}
        <EmptyState
          size="sm"
          icon={<Sparkles />}
          title="Nothing to report yet"
          description="Dependencies, SLO burn, alert quality, changes and recurring problems appear here once there is data for this service."
        />
      </div>
    );
  return (
    <div data-testid="service-intelligence" className="grid gap-4 xl:grid-cols-2">
      {modeLine}
      {panels}
    </div>
  );
}

export function ServiceIntelligenceTabSkeleton() {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <SectionSkeleton title="SLO burn" tiles={2} />
      <SectionSkeleton title="Dependencies" tiles={2} />
      <SectionSkeleton title="Alert quality" tiles={3} />
      <SectionSkeleton title="Noise controls" tiles={3} />
    </div>
  );
}
