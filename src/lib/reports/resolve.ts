import 'server-only';

import { CAPABILITIES } from '@/lib/authorization';
import prisma from '@/lib/prisma';
import {
  actorHasCapability,
  authorize,
  AUTHORIZATION_ACTIONS,
  type AuthorizationActor,
} from '@/lib/authorization-policy';
import {
  createAnalyticsContext,
  getAnalyticsSectionWithTime,
  parseAnalyticsParams,
  type AnalyticsContext,
  type AnalyticsParams,
  type AnalyticsSectionKey,
  type AnalyticsSectionData,
} from '@/lib/analytics';
import { cachedWithTime, type Cached } from '@/lib/analytics/cache';
import {
  queryEscalationLevels,
  queryMcp,
  queryOverrides,
  queryRunbooks,
  querySloBurnAlerts,
  queryStatusPages,
} from '@/lib/analytics/queries-ops';
import { getBusinessImpactReport } from '@/lib/business-services/impact-report';
import { getNoiseControlKpis } from '@/lib/intelligence/noise-controls/kpis';
import { getOverviewChange } from '@/lib/intelligence/overview/change';
import { getOverviewNoise } from '@/lib/intelligence/overview/noise';
import {
  OVERVIEW_MAX_SERVICES,
  resolveOverviewScope,
  type OverviewScope,
} from '@/lib/intelligence/overview/scope';
import { getOverviewSpeed } from '@/lib/intelligence/overview/speed';
import type { OverviewWindow } from '@/lib/intelligence/overview/window';
import { getFeedbackSummary } from '@/lib/intelligence/assistant/feedback';
import { getUsageHistory } from '@/lib/intelligence/ai/budget';
import {
  loadMetricChanges,
  metricChangeWindow,
} from '@/lib/intelligence/helpers/metric-change-loader';
import { rateAnomalies } from '@/lib/intelligence/insights/service';
import { logger } from '@/lib/logger';
import { getCatalogEntry, type CatalogEntry, type ReportAccess } from './catalog';
import {
  mergeFilterQuery,
  type BreakdownData,
  type NumberData,
  type SeriesData,
  type TableData,
  type WidgetConfig,
  type WidgetData,
  type WidgetResult,
} from './dashboard-model';

/**
 * Loads widget values. Every metric reads through the module that owns it (Analytics
 * sections, Intelligence overview, business-service impact, runbook and status-page
 * queries), under the viewer's authorization, and through the shared analytics cache, so
 * twenty widgets on one dashboard cost a handful of queries and agree with the pages
 * those numbers come from.
 */

export type ReportContext = {
  actor: AuthorizationActor;
  analytics: AnalyticsContext;
  timeZone: string | null;
  /** Resolved lazily: only Intelligence and noise widgets need it. */
  overviewScope: () => Promise<OverviewScope>;
};

const DAY_MS = 86_400_000;

export async function createReportContext(
  actor: AuthorizationActor,
  params: AnalyticsParams,
  timeZone?: string | null
): Promise<ReportContext> {
  const analytics = await createAnalyticsContext(actor, params, timeZone);
  let scope: Promise<OverviewScope> | null = null;
  return {
    actor,
    analytics,
    timeZone: timeZone ?? null,
    overviewScope: () => (scope ??= filteredOverviewScope(actor, analytics)),
  };
}

type CostRow = { estimatedCostCents: number | null; currency?: string | null };
/** Currencies of the rows that have a cost figure. */
const costCurrencies = (rows: readonly CostRow[]) => [
  ...new Set(rows.flatMap(row => (row.estimatedCostCents === null ? [] : [row.currency || 'USD']))),
];
const mixed = (rows: readonly CostRow[]) => costCurrencies(rows).length > 1;
/** Mixed-currency tables show each amount formatted in its own currency. */
function moneyText(cents: number | null, currency?: string | null): string | null {
  if (cents === null) return null;
  const code = currency || 'USD';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch {
    return `${Math.round(cents / 100)} ${code}`;
  }
}

const hasFilters = (params: AnalyticsParams) =>
  Boolean(
    params.teams.length ||
    params.services.length ||
    params.businessServices.length ||
    params.priorities.length ||
    params.urgency?.length ||
    params.status?.length ||
    params.assignee
  );

/**
 * The Intelligence loaders take an actor-wide scope. With dashboard filters, narrow it to the
 * analytics scope (authorization + filters) so change, noise and speed widgets follow the filters.
 */
async function filteredOverviewScope(
  actor: AuthorizationActor,
  analytics: AnalyticsContext
): Promise<OverviewScope> {
  const base = await resolveOverviewScope(actor);
  if (!hasFilters(analytics.params)) return base;
  const rows = await prisma.service.findMany({
    where: analytics.scope.serviceWhere,
    orderBy: { id: 'asc' },
    take: OVERVIEW_MAX_SERVICES + 1,
    select: { id: true },
  });
  return {
    actorId: actor.id,
    global: false,
    serviceIds: rows.slice(0, OVERVIEW_MAX_SERVICES).map(row => row.id),
    servicesTruncated: rows.length > OVERVIEW_MAX_SERVICES,
    incidentSql: alias => {
      // The analytics fragment is written over alias `i`, as every overview loader uses.
      if (alias !== 'i') throw new Error(`Unsupported incident alias: ${alias}`);
      return analytics.scope.incidentSql;
    },
  };
}

export function canSeeAccess(actor: AuthorizationActor, access: ReportAccess): boolean {
  switch (access) {
    case 'reader':
      return true;
    case 'admin':
      return actorHasCapability(actor, CAPABILITIES.ADMIN_MANAGE);
    case 'runbooks': {
      // Runbook numbers are workspace-wide, so team-scoped runbook readers don't get them.
      const decision = authorize({ actor, action: AUTHORIZATION_ACTIONS.RUNBOOK_READ });
      return decision.allowed && decision.scope === 'global';
    }
    case 'statusPages': {
      // Subscriber numbers are workspace-wide, so team-scoped readers don't get them.
      const decision = authorize({
        actor,
        action: AUTHORIZATION_ACTIONS.STATUS_PAGE_SUBSCRIBER_READ,
      });
      return decision.allowed && decision.scope === 'global';
    }
  }
}

// ---------------------------------------------------------------- sources

const windowDays = (ctx: ReportContext) =>
  Math.max(
    1,
    Math.round((ctx.analytics.window.end.getTime() - ctx.analytics.window.start.getTime()) / DAY_MS)
  );

function overviewWindow(ctx: ReportContext): OverviewWindow {
  const { start, end, previousStart, bucket } = ctx.analytics.window;
  const days = windowDays(ctx);
  const bucketMs = bucket === 'hour' ? 3_600_000 : DAY_MS;
  return {
    // The overview only uses key/label for display; the bounds come from the dashboard.
    key: days <= 1 ? '24h' : days <= 7 ? '7d' : '30d',
    label: `${days} days`,
    since: start,
    until: end,
    previousSince: previousStart,
    days,
    bucketMs,
    buckets: Math.max(1, Math.round((end.getTime() - start.getTime()) / bucketMs)),
  };
}

/** Readable services narrowed by the dashboard's service filter; null = every service. */
async function scopedServiceIds(ctx: ReportContext): Promise<string[] | null> {
  const scope = await ctx.overviewScope();
  const filter = ctx.analytics.params.services;
  if (scope.serviceIds === null) return filter.length ? filter : null;
  return filter.length ? scope.serviceIds.filter(id => filter.includes(id)) : scope.serviceIds;
}

const sourceKey = (ctx: ReportContext, name: string) => `report:${name}${ctx.analytics.cacheKey}`;

const section = <K extends AnalyticsSectionKey>(ctx: ReportContext, key: K) =>
  getAnalyticsSectionWithTime(ctx.analytics, key);

const SOURCES = {
  kpis: (ctx: ReportContext) => section(ctx, 'kpis'),
  trend: (ctx: ReportContext) => section(ctx, 'trend'),
  services: (ctx: ReportContext) => section(ctx, 'services'),
  responders: (ctx: ReportContext) => section(ctx, 'responders'),
  interruptions: (ctx: ReportContext) => section(ctx, 'interruptions'),
  availability: (ctx: ReportContext) => section(ctx, 'availability'),
  timing: (ctx: ReportContext) => section(ctx, 'timing'),
  noise: (ctx: ReportContext) => section(ctx, 'noise'),
  followThrough: (ctx: ReportContext) => section(ctx, 'followThrough'),
  breakdownTeam: (ctx: ReportContext) => section(ctx, 'breakdownTeam'),
  breakdownPriority: (ctx: ReportContext) => section(ctx, 'breakdownPriority'),
  breakdownUrgency: (ctx: ReportContext) => section(ctx, 'breakdownUrgency'),
  escalationLevels: (ctx: ReportContext) =>
    cachedWithTime(sourceKey(ctx, 'escalation'), () =>
      queryEscalationLevels(ctx.analytics.scope, ctx.analytics.window)
    ),
  overrides: (ctx: ReportContext) =>
    cachedWithTime(sourceKey(ctx, 'overrides'), () =>
      queryOverrides(ctx.analytics.scope, ctx.analytics.window)
    ),
  sloBurn: (ctx: ReportContext) =>
    cachedWithTime(sourceKey(ctx, 'sloBurn'), () =>
      querySloBurnAlerts(ctx.analytics.scope, ctx.analytics.window)
    ),
  noiseControls: (ctx: ReportContext) =>
    cachedWithTime(sourceKey(ctx, 'noiseControls'), async () =>
      getNoiseControlKpis({
        days: Math.min(90, windowDays(ctx)),
        serviceIds: await scopedServiceIds(ctx),
        now: ctx.analytics.window.end,
      })
    ),
  overviewNoise: (ctx: ReportContext) =>
    cachedWithTime(sourceKey(ctx, 'overviewNoise'), async () =>
      getOverviewNoise(await ctx.overviewScope(), overviewWindow(ctx))
    ),
  change: (ctx: ReportContext) =>
    cachedWithTime(sourceKey(ctx, 'change'), async () =>
      getOverviewChange(await ctx.overviewScope(), overviewWindow(ctx))
    ),
  speed: (ctx: ReportContext) =>
    cachedWithTime(sourceKey(ctx, 'speed'), async () =>
      getOverviewSpeed(await ctx.overviewScope(), overviewWindow(ctx))
    ),
  // Workspace-wide numbers below are keyed without the actor scope: callers check access first.
  feedback: (ctx: ReportContext) =>
    cachedWithTime(`report:feedback|${Math.min(90, windowDays(ctx))}`, () =>
      getFeedbackSummary(Math.min(90, windowDays(ctx)), ctx.analytics.window.end)
    ),
  aiUsage: (ctx: ReportContext) =>
    cachedWithTime(`report:aiUsage|${Math.min(90, windowDays(ctx))}`, () =>
      getUsageHistory(Math.min(90, windowDays(ctx)), ctx.analytics.window.end)
    ),
  business: (ctx: ReportContext) =>
    cachedWithTime(sourceKey(ctx, 'business'), async () => {
      const days = windowDays(ctx);
      const nearest = days <= 14 ? 7 : days <= 60 ? 30 : 90;
      const teams = ctx.analytics.params.teams;
      const report = await getBusinessImpactReport(
        ctx.actor,
        { days: nearest, teamId: teams.length === 1 ? teams[0] : null, tier: null },
        ctx.analytics.window.end
      );
      // The report takes one owning team; several teams and business services filter here.
      const only = ctx.analytics.params.businessServices;
      const rows = report.rows.filter(
        row =>
          (!only.length || only.includes(row.id)) &&
          (teams.length <= 1 || (row.ownerTeam !== null && teams.includes(row.ownerTeam.id)))
      );
      return { ...report, rows };
    }),
  runbooks: (ctx: ReportContext) =>
    cachedWithTime(sourceKey(ctx, 'runbooks'), () =>
      queryRunbooks(ctx.analytics.window, ctx.analytics.params.services)
    ),
  statusPages: (ctx: ReportContext) =>
    cachedWithTime(`report:statusPages|${ctx.analytics.window.start.toISOString()}`, () =>
      queryStatusPages(ctx.analytics.window)
    ),
  mcp: (ctx: ReportContext) =>
    cachedWithTime(`report:mcp|${ctx.analytics.window.start.toISOString()}`, () =>
      queryMcp(ctx.analytics.window)
    ),
};

type Sources = typeof SOURCES;
type SourceName = keyof Sources;
type SourceValue<S extends SourceName> =
  Awaited<ReturnType<Sources[S]>> extends Cached<infer T> ? T : never;

// ---------------------------------------------------------------- shape helpers

const number = (value: number | null | undefined, extra: Partial<NumberData> = {}): NumberData => ({
  kind: 'number',
  value: value ?? null,
  ...extra,
});

const pct100 = (rate: number | null | undefined) =>
  rate === null || rate === undefined ? null : rate * 100;

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

type Picker<S extends SourceName> = {
  source: S;
  pick: (value: SourceValue<S>, ctx: ReportContext, config: WidgetConfig) => WidgetData;
  extra?: (value: SourceValue<S>) => { currency?: string };
};

function def<S extends SourceName>(source: S, pick: Picker<S>['pick'], extra?: Picker<S>['extra']) {
  return { source, pick, extra } as unknown as Picker<SourceName>;
}

type KpiKey = keyof AnalyticsSectionData<'kpis'>['current'];
const kpi = (key: KpiKey) =>
  // eslint-disable-next-line security/detect-object-injection -- key is a typed KPI field
  def('kpis', value => number(value.current[key], { previous: value.previous[key] }));

const breakdown = (source: 'breakdownTeam' | 'breakdownPriority' | 'breakdownUrgency') =>
  def(source, (rows): BreakdownData => ({
    kind: 'breakdown',
    items: rows.map(row => ({
      key: row.key,
      label: row.label,
      value: row.incidents,
      previous: row.previousIncidents,
    })),
  }));

const PICKERS: Record<string, Picker<SourceName>> = {
  // Incidents & SLA
  incidents: kpi('incidents'),
  openNow: def('kpis', value => number(value.openNow)),
  mttaP50: kpi('mttaP50'),
  mttaP90: kpi('mttaP90'),
  mttrP50: kpi('mttrP50'),
  mttrP90: kpi('mttrP90'),
  ackSla: kpi('ackSla'),
  resolveSla: kpi('resolveSla'),
  escalationRate: kpi('escalationRate'),
  afterHoursRate: kpi('afterHoursRate'),
  incidentVolume: def('trend', (points, ctx, config): SeriesData => {
    const compare = config.compare ?? ctx.analytics.params.compare;
    return {
      kind: 'series',
      bucket: ctx.analytics.window.bucket,
      series: [
        { key: 'high', label: 'High' },
        { key: 'medium', label: 'Medium' },
        { key: 'low', label: 'Low' },
        ...(compare ? [{ key: 'previous', label: 'Previous period', previous: true }] : []),
      ],
      points: points.map(point => ({
        bucket: point.bucket,
        values: {
          high: point.high,
          medium: point.medium,
          low: point.low,
          ...(compare ? { previous: point.previousTotal ?? null } : {}),
        },
      })),
    };
  }),
  responseTimes: def('trend', (points, ctx): SeriesData => ({
    kind: 'series',
    bucket: ctx.analytics.window.bucket,
    series: [
      { key: 'mtta', label: 'MTTA (median)' },
      { key: 'mttr', label: 'MTTR (median)' },
    ],
    points: points.map(point => ({
      bucket: point.bucket,
      values: { mtta: point.mttaP50, mttr: point.mttrP50 },
    })),
  })),
  responseTimesP90: def('trend', (points, ctx): SeriesData => ({
    kind: 'series',
    bucket: ctx.analytics.window.bucket,
    series: [
      { key: 'mtta', label: 'MTTA (p90)' },
      { key: 'mttr', label: 'MTTR (p90)' },
    ],
    points: points.map(point => ({
      bucket: point.bucket,
      values: { mtta: point.mttaP90, mttr: point.mttrP90 },
    })),
  })),
  incidentTiming: def('timing', value => ({
    kind: 'heatmap',
    counts: value.counts,
    max: value.max,
  })),
  serviceTable: def('services', (rows, _ctx, config): TableData => ({
    kind: 'table',
    columns: [
      { key: 'name', label: 'Service', unit: 'text' },
      { key: 'incidents', label: 'Incidents', unit: 'count' },
      { key: 'previous', label: 'Previous', unit: 'count' },
      { key: 'mtta', label: 'MTTA', unit: 'duration' },
      { key: 'mttr', label: 'MTTR', unit: 'duration' },
      { key: 'ackSla', label: 'Ack SLA', unit: 'percent' },
      { key: 'resolveSla', label: 'Resolve SLA', unit: 'percent' },
    ],
    rows: rows.slice(0, config.limit ?? 15).map(row => ({
      id: row.id,
      href: `/services/${row.id}`,
      cells: {
        name: row.name,
        incidents: row.incidents,
        previous: row.previousIncidents,
        mtta: row.mttaP50,
        mttr: row.mttrP50,
        ackSla: row.ackSla,
        resolveSla: row.resolveSla,
      },
    })),
    truncated: rows.length > (config.limit ?? 15),
  })),
  byTeam: breakdown('breakdownTeam'),
  byPriority: breakdown('breakdownPriority'),
  byUrgency: breakdown('breakdownUrgency'),

  // On-call & responders
  onCallHours: def('responders', rows => number(sum(rows.map(row => row.onCallHours)))),
  handlingHours: def('responders', rows => number(sum(rows.map(row => row.handlingHours)))),
  offHoursInterruptions: def('interruptions', value =>
    number(sum(value.points.map(point => point.evening + point.overnight)), {
      spark: value.points.map(point => point.evening + point.overnight),
    })
  ),
  responderLoad: def('responders', (rows, _ctx, config): TableData => ({
    kind: 'table',
    columns: [
      { key: 'name', label: 'Responder', unit: 'text' },
      { key: 'incidents', label: 'Incidents', unit: 'count' },
      { key: 'evening', label: 'Evening', unit: 'count' },
      { key: 'overnight', label: 'Overnight', unit: 'count' },
      { key: 'onCall', label: 'On call', unit: 'hours' },
      { key: 'handling', label: 'Handling', unit: 'hours' },
    ],
    rows: rows.slice(0, config.limit ?? 15).map(row => ({
      id: row.id,
      href: `/users/${row.id}`,
      cells: {
        name: row.name,
        incidents: row.incidents,
        evening: row.evening,
        overnight: row.overnight,
        onCall: row.onCallHours,
        handling: row.handlingHours,
      },
    })),
    truncated: rows.length > (config.limit ?? 15),
  })),
  interruptionsTrend: def('interruptions', (value, ctx): SeriesData => ({
    kind: 'series',
    bucket: ctx.analytics.window.bucket,
    series: [
      { key: 'evening', label: 'Evening & weekend' },
      { key: 'overnight', label: 'Overnight' },
    ],
    points: value.points.map(point => ({
      bucket: point.bucket,
      values: { evening: point.evening, overnight: point.overnight },
    })),
  })),
  escalationLevels: def('escalationLevels', (value): BreakdownData => ({
    kind: 'breakdown',
    items: value.levels.map(row => ({
      key: String(row.level),
      label: row.level >= 6 ? 'Level 6+' : `Level ${row.level}`,
      value: row.incidents,
    })),
  })),
  overrides: def('overrides', value => number(value.overrides, { previous: value.previous })),

  // Reliability
  uptime: def('availability', rows =>
    number(rows.length ? sum(rows.map(row => row.uptime)) / rows.length : null, {
      caption: rows.length ? `${rows.length} service${rows.length === 1 ? '' : 's'}` : undefined,
    })
  ),
  errorBudgetRemaining: def('availability', rows => {
    const budgets = rows.flatMap(row =>
      row.budgetRemaining === null ? [] : [row.budgetRemaining]
    );
    return number(budgets.length ? Math.min(...budgets) : null, {
      caption: budgets.length ? `Lowest of ${budgets.length} with an objective` : undefined,
    });
  }),
  servicesOverBudget: def('availability', rows => {
    const withObjective = rows.filter(row => row.budgetRemaining !== null);
    return number(
      withObjective.length ? withObjective.filter(row => row.budgetRemaining! < 0).length : null,
      {
        caption: withObjective.length ? `of ${withObjective.length} with an objective` : undefined,
      }
    );
  }),
  sloBurnAlerts: def('sloBurn', value =>
    number(value.policies ? value.alerts : null, {
      previous: value.previous,
      caption: value.policies
        ? `${value.pages} paged · ${value.policies} burn polic${value.policies === 1 ? 'y' : 'ies'}`
        : 'No burn-rate alerting set up',
    })
  ),
  availabilityTable: def('availability', (rows, _ctx, config): TableData => ({
    kind: 'table',
    columns: [
      { key: 'name', label: 'Service', unit: 'text' },
      { key: 'uptime', label: 'Uptime', unit: 'percent' },
      { key: 'downtime', label: 'Downtime', unit: 'duration' },
      { key: 'target', label: 'Objective', unit: 'percent' },
      { key: 'budget', label: 'Budget left', unit: 'percent' },
    ],
    rows: rows.slice(0, config.limit ?? 15).map(row => ({
      id: row.id,
      href: `/services/${row.id}`,
      cells: {
        name: row.name,
        uptime: row.uptime,
        downtime: row.downtimeMs,
        target: row.objective?.target ?? null,
        budget: row.budgetRemaining,
      },
    })),
    truncated: rows.length > (config.limit ?? 15),
  })),
  postmortemRate: def('followThrough', value => number(value.postmortemRate)),
  actionItemsOpen: def('followThrough', value => number(value.actionItemsOpen)),
  actionItemsOverdue: def('followThrough', value => number(value.actionItemsOverdue)),
  actionItemsCompleted: def('followThrough', value => number(value.actionItemsCompleted)),
  recurringIncidents: def('noise', (value, _ctx, config): TableData => ({
    kind: 'table',
    columns: [
      { key: 'title', label: 'Title', unit: 'text' },
      { key: 'count', label: 'Times', unit: 'count' },
      { key: 'lastSeen', label: 'Last seen', unit: 'text' },
    ],
    rows: value.recurringTitles.slice(0, config.limit ?? 10).map((row, index) => ({
      id: `${index}`,
      cells: { title: row.title, count: row.count, lastSeen: row.lastSeen.slice(0, 10) },
    })),
  })),

  // Business services
  bizImpactedServices: def('business', report =>
    number(report.rows.filter(row => row.stats.impactMinutes > 0).length, {
      caption: `of ${report.rows.length}${report.truncated ? '+' : ''} business services`,
    })
  ),
  bizImpactHours: def('business', report =>
    number(sum(report.rows.map(row => row.stats.impactMinutes)) / 60)
  ),
  bizLowestUptime: def('business', report => {
    const values = report.rows.map(
      row => row.stats.weightedUptimePercent ?? row.stats.uptimePercent
    );
    const worst = report.rows.find(
      row => (row.stats.weightedUptimePercent ?? row.stats.uptimePercent) === Math.min(...values)
    );
    return number(values.length ? Math.min(...values) : null, { caption: worst?.name });
  }),
  bizDowntimeCost: def(
    'business',
    report => {
      const costs = report.rows.flatMap(row =>
        row.estimatedCostCents === null ? [] : [row.estimatedCostCents]
      );
      // Amounts in different currencies can't be added up; the scorecard lists each one.
      if (costCurrencies(report.rows).length > 1)
        return number(null, { caption: 'Several currencies: see the business-service scorecard' });
      return number(costs.length ? sum(costs) : null, {
        caption: costs.length ? undefined : 'No revenue figures you can see',
      });
    },
    report => ({ currency: costCurrencies(report.rows)[0] ?? 'USD' })
  ),
  bizImpactRanking: def('business', (report, _ctx, config): BreakdownData => ({
    kind: 'breakdown',
    items: report.rows
      .filter(row => row.stats.impactMinutes > 0)
      .slice(0, config.limit ?? 10)
      .map(row => ({ key: row.id, label: row.name, value: row.stats.impactMinutes / 60 })),
  })),
  bizScorecard: def(
    'business',
    (report, _ctx, config): TableData => ({
      kind: 'table',
      columns: [
        { key: 'name', label: 'Business service', unit: 'text' },
        { key: 'tier', label: 'Tier', unit: 'text' },
        { key: 'uptime', label: 'Uptime', unit: 'percent' },
        { key: 'impact', label: 'Impact', unit: 'hours' },
        { key: 'incidents', label: 'Incidents', unit: 'count' },
        { key: 'mtta', label: 'MTTA', unit: 'duration' },
        { key: 'mttr', label: 'MTTR', unit: 'duration' },
        { key: 'cost', label: 'Est. cost', unit: mixed(report.rows) ? 'text' : 'currency' },
      ],
      rows: report.rows.slice(0, config.limit ?? 15).map(row => ({
        id: row.id,
        href: `/services/business/${row.id}`,
        cells: {
          name: row.name,
          tier: row.criticality ?? '—',
          uptime: row.stats.weightedUptimePercent ?? row.stats.uptimePercent,
          impact: row.stats.impactMinutes / 60,
          incidents: row.stats.incidentCount,
          mtta: row.stats.mttaMinutes === null ? null : row.stats.mttaMinutes * 60_000,
          mttr: row.stats.mttrMinutes === null ? null : row.stats.mttrMinutes * 60_000,
          cost: mixed(report.rows)
            ? moneyText(row.estimatedCostCents, row.currency)
            : row.estimatedCostCents,
        },
      })),
      truncated: report.truncated || report.rows.length > (config.limit ?? 15),
    }),
    report => ({ currency: costCurrencies(report.rows)[0] ?? 'USD' })
  ),

  // Noise
  alertsPerIncident: def('noise', value => number(value.alertsPerIncident)),
  autoResolvedRate: def('noise', value => number(value.autoResolvedRate)),
  pagesAvoided: def('noiseControls', value => number(value.pagesAvoided)),
  compressionRatio: def('noiseControls', value =>
    number(value.incidents > 0 ? value.compressionRatio : null)
  ),
  shadowWouldAvoid: def('noiseControls', value => number(value.shadowWouldAvoid)),
  falseGroupRate: def('noiseControls', value =>
    number(value.grouped > 0 ? value.falseGroupRate * 100 : null)
  ),
  heartbeatsMissing: def('noiseControls', value =>
    number(value.heartbeats.missing + value.heartbeats.late, {
      caption: `of ${value.heartbeats.monitors} monitors`,
    })
  ),
  suppressedBySource: def('overviewNoise', (value): BreakdownData => ({
    kind: 'breakdown',
    items: value.suppressedBySource.map(row => ({
      key: row.key,
      label: row.label,
      value: row.count,
    })),
  })),
  noisyServices: def('noise', (value, _ctx, config): TableData => ({
    kind: 'table',
    columns: [
      { key: 'name', label: 'Service', unit: 'text' },
      { key: 'alerts', label: 'Alerts', unit: 'count' },
      { key: 'incidents', label: 'Incidents', unit: 'count' },
    ],
    rows: value.noisyServices.slice(0, config.limit ?? 10).map(row => ({
      id: row.id,
      href: `/services/${row.id}`,
      cells: { name: row.name, alerts: row.alerts, incidents: row.incidents },
    })),
  })),

  // Changes
  changeLinkedRate: def('change', value =>
    number(value.incidents > 0 ? (value.changeLinked / value.incidents) * 100 : null, {
      caption: `${value.changeLinked} of ${value.incidents} incidents`,
    })
  ),
  changes: def('change', value => number(value.changes)),
  riskiestChanges: def('change', (value, _ctx, config): TableData => ({
    kind: 'table',
    columns: [
      { key: 'summary', label: 'Change', unit: 'text' },
      { key: 'service', label: 'Service', unit: 'text' },
      { key: 'risk', label: 'Risk', unit: 'ratio' },
      { key: 'when', label: 'When', unit: 'text' },
    ],
    rows: value.riskiest.slice(0, config.limit ?? 10).map(row => ({
      id: row.id,
      href: `/changes/${encodeURIComponent(row.id)}`,
      cells: {
        summary: row.summary,
        service: row.serviceName ?? '—',
        risk: row.riskScore,
        when: new Date(row.occurredAt).toISOString().slice(0, 16).replace('T', ' '),
      },
    })),
  })),

  // Squire & AI
  insightCoverage: def('speed', value =>
    number(value.incidents > 0 ? (value.incidentsWithInsight / value.incidents) * 100 : null, {
      caption: `${value.incidentsWithInsight} of ${value.incidents} incidents`,
    })
  ),
  timeToFirstInsight: def('speed', value =>
    number(value.firstInsightP50Seconds === null ? null : value.firstInsightP50Seconds * 1000)
  ),
  findingAcceptance: def('speed', value =>
    number(pct100(value.findings.rate), { caption: `${value.findings.reviewed} rated` })
  ),
  triageAcceptance: def('speed', value =>
    number(pct100(value.triage.rate), { caption: `${value.triage.reviewed} reviewed` })
  ),
  squireHelpful: def('feedback', value =>
    number(value.total > 0 ? (value.up / value.total) * 100 : null, {
      caption: `${value.total} ratings`,
    })
  ),
  aiTokens: def('aiUsage', (days): SeriesData => ({
    kind: 'series',
    bucket: 'day',
    series: [{ key: 'tokens', label: 'Tokens' }],
    points: days.map(day => ({ bucket: `${day.day}T00:00:00`, values: { tokens: day.tokens } })),
  })),

  // Runbooks
  runbookRuns: def('runbooks', value => number(value.runs)),
  runbookSuccessRate: def('runbooks', value =>
    number(value.successRate, { caption: `${value.succeeded} of ${value.finished} finished` })
  ),
  automatedRunShare: def('runbooks', value => number(value.automatedShare)),
  runbookOutcomes: def('runbooks', (value): BreakdownData => ({
    kind: 'breakdown',
    items: value.byStatus.map(row => ({
      key: row.status,
      label: row.status.charAt(0) + row.status.slice(1).toLowerCase().replace(/_/g, ' '),
      value: row.runs,
    })),
  })),
  runbookTable: def('runbooks', (value): TableData => ({
    kind: 'table',
    columns: [
      { key: 'name', label: 'Runbook', unit: 'text' },
      { key: 'runs', label: 'Runs', unit: 'count' },
      { key: 'success', label: 'Success', unit: 'percent' },
      { key: 'median', label: 'Median time', unit: 'duration' },
    ],
    rows: value.top.map(row => ({
      id: row.id,
      href: `/runbooks/${row.id}`,
      cells: { name: row.name, runs: row.runs, success: row.successRate, median: row.medianMs },
    })),
  })),

  // Status pages
  statusSubscribers: def('statusPages', value => number(value.active)),
  statusNewSubscribers: def('statusPages', value => number(value.newInWindow)),
  statusBounceRate: def('statusPages', value =>
    number(value.bounceRate, { caption: `${value.undeliverable} undeliverable` })
  ),
  statusAnnouncements: def('statusPages', value => number(value.announcements)),

  // Platform
  mcpCalls: def('mcp', value => number(value.calls)),
  mcpErrorRate: def('mcp', value => number(value.errorRate, { caption: `${value.failed} failed` })),
  mcpLatencyP95: def('mcp', value => number(value.p95Ms)),
  mcpByTool: def('mcp', (value): BreakdownData => ({
    kind: 'breakdown',
    items: value.byTool.map(row => ({ key: row.tool, label: row.tool, value: row.calls })),
  })),
};

/** Sparklines for headline numbers come from the trend section (cached alongside the KPIs). */
const SPARK_FROM_TREND: Record<
  string,
  (point: AnalyticsSectionData<'trend'>[number]) => number | null
> = {
  incidents: point => point.high + point.medium + point.low,
  mttaP50: point => point.mttaP50,
  mttaP90: point => point.mttaP90,
  mttrP50: point => point.mttrP50,
  mttrP90: point => point.mttrP90,
};

const WHY_METRIC: Record<string, 'incidents' | 'mtta' | 'mttr'> = {
  incidents: 'incidents',
  mttaP50: 'mtta',
  mttrP50: 'mttr',
};

/** Adds the "why did this change" line when the rollups agree with the widget's own delta. */
async function attachWhy(ctx: ReportContext, metricKey: string, data: NumberData) {
  const metric = Object.prototype.hasOwnProperty.call(WHY_METRIC, metricKey)
    ? // eslint-disable-next-line security/detect-object-injection -- own-property checked above
      WHY_METRIC[metricKey]
    : undefined;
  const window = metric ? metricChangeWindow(ctx.analytics.params) : null;
  if (
    !metric ||
    !window ||
    data.value == null ||
    data.previous == null ||
    data.value === data.previous
  )
    return;
  try {
    const changes = await cachedWithTime(sourceKey(ctx, `why${window.windowDays}`), () =>
      loadMetricChanges(ctx.actor, window)
    );
    // eslint-disable-next-line security/detect-object-injection -- metric is a closed union
    const change = changes.value[metric];
    if (change && data.value > data.previous === (change.direction === 'up')) {
      data.why = { metric, line: change.line, ...window };
    }
  } catch {
    // A helper, never a gate: no line.
  }
}

const UNUSUAL_SERVICES = 2_000;

/**
 * The incident-count widget's "Unusual this week" note: services in the widget's own scope whose count this
 * week is far above their usual weekly rate (the same test as Insights). A flag for a person, never AI.
 */
async function attachUnusual(ctx: ReportContext, metricKey: string, data: NumberData) {
  if (metricKey !== 'incidents') return;
  try {
    const { value: flagged } = await cachedWithTime(sourceKey(ctx, 'unusual'), async () => {
      const services = await prisma.service.findMany({
        where: ctx.analytics.scope.serviceWhere,
        select: { id: true, name: true },
        take: UNUSUAL_SERVICES,
      });
      const names = new Map(services.map(service => [service.id, service.name]));
      const anomalies = await rateAnomalies([...names.keys()], new Date(), prisma);
      return anomalies
        .sort((a, b) => b.ratio - a.ratio)
        .slice(0, 3)
        .map(
          row =>
            `${names.get(row.serviceId) ?? 'A service'} (${row.recent} vs about ${Math.max(1, Math.round(row.baselineWeekly))} a week)`
        );
    });
    if (flagged.length) data.unusual = `Unusual this week: ${flagged.join(', ')}`;
  } catch {
    // A helper, never a gate: no note.
  }
}

export function hasPicker(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(PICKERS, id) || id === 'note';
}

export async function resolveWidget(
  ctx: ReportContext,
  metricKey: string,
  config: WidgetConfig = {}
): Promise<WidgetResult> {
  const entry: CatalogEntry | undefined = getCatalogEntry(metricKey);
  if (!entry) return { ok: false, code: 'unknown_metric', error: 'This metric no longer exists.' };
  if (!canSeeAccess(ctx.actor, entry.access)) {
    return { ok: false, code: 'forbidden', error: 'You do not have access to this metric.' };
  }
  const asOfNow = new Date().toISOString();
  if (entry.shape === 'note') {
    return { ok: true, data: { kind: 'note' }, unit: entry.unit, asOf: asOfNow };
  }
  const picker = Object.prototype.hasOwnProperty.call(PICKERS, metricKey)
    ? // eslint-disable-next-line security/detect-object-injection -- own-property checked above
      PICKERS[metricKey]
    : undefined;
  if (!picker) return { ok: false, code: 'unknown_metric', error: 'This metric is not available.' };

  try {
    const loaded = (await SOURCES[picker.source](ctx)) as Cached<SourceValue<SourceName>>;
    const data = picker.pick(loaded.value, ctx, config);
    const spark = Object.prototype.hasOwnProperty.call(SPARK_FROM_TREND, metricKey)
      ? // eslint-disable-next-line security/detect-object-injection -- own-property checked above
        SPARK_FROM_TREND[metricKey]
      : undefined;
    if (data.kind === 'number' && spark) {
      const trend = await SOURCES.trend(ctx);
      data.spark = trend.value.map(spark);
    }
    const compare = config.compare ?? ctx.analytics.params.compare;
    if (data.kind === 'number' && !compare) delete data.previous;
    if (data.kind === 'number' && compare) await attachWhy(ctx, metricKey, data);
    if (data.kind === 'number') await attachUnusual(ctx, metricKey, data);
    return {
      ok: true,
      data,
      unit: entry.unit,
      asOf: loaded.asOf.toISOString(),
      windowNote: entry.windowNote,
      ...(picker.extra ? picker.extra(loaded.value) : {}),
    };
  } catch (error) {
    logger.warn('[Reports] Widget failed to load', {
      metric: metricKey,
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      ok: false,
      code: 'failed',
      error: 'This widget could not be loaded. Try again shortly.',
    };
  }
}

/**
 * Resolves many widgets for one dashboard filter set. Widgets with their own filters get
 * their own context; identical filter sets share one (and so one set of cached sections).
 */
export async function resolveWidgets(
  actor: AuthorizationActor,
  dashboardQuery: string,
  widgets: ReadonlyArray<{ id: string; metricKey: string; config: WidgetConfig }>,
  timeZone?: string | null
): Promise<Record<string, WidgetResult>> {
  const contexts = new Map<string, Promise<ReportContext>>();
  const contextFor = (query: string) => {
    let ctx = contexts.get(query);
    if (!ctx) {
      ctx = createReportContext(actor, parseAnalyticsParams(new URLSearchParams(query)), timeZone);
      contexts.set(query, ctx);
    }
    return ctx;
  };
  const entries = await Promise.all(
    widgets.map(async widget => {
      const ctx = await contextFor(mergeFilterQuery(dashboardQuery, widget.config.filters));
      return [widget.id, await resolveWidget(ctx, widget.metricKey, widget.config)] as const;
    })
  );
  return Object.fromEntries(entries);
}
