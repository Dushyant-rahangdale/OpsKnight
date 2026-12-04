import 'server-only';
import { z } from 'zod/v4';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability, type AuthorizationActor } from '@/lib/authorization-policy';
import { ANALYTICS_RANGES, createAnalyticsContext, parseAnalyticsParams } from '@/lib/analytics';
import { DRILL_KINDS, queryDrilldown } from '@/lib/analytics/drilldown';
import {
  getBusinessImpactReport,
  impactReportSearch,
  parseImpactReportParams,
} from '@/lib/business-services/impact-report';
import { CATALOG, getCatalogEntry, isPersonalMetric } from '@/lib/reports/catalog';
import {
  filtersPeriodLabel,
  mergeFilterQuery,
  type DashboardWidgetView,
} from '@/lib/reports/dashboard-model';
import { canonicalFilters, getDashboard, readableDashboardView } from '@/lib/reports/dashboards';
import { canSeeAccess, resolveWidgets } from '@/lib/reports/resolve';
import { summarizeDashboard } from '@/lib/reports/summary';
import type { AiDataClass, AiToolDefinition } from '../ai/port';
import { CHANGE_METRICS } from '../helpers/metric-change';
import {
  loadMetricChanges,
  METRIC_CHANGE_MAX_WINDOW_DAYS,
  metricChangeWindow,
} from '../helpers/metric-change-loader';

/**
 * Squire's Analytics tools: the same numbers the Analytics pages show, read as the asking person through
 * the report engine (catalog access rules, row-level scope). Every answer carries the period it covers and a
 * link to the view, so a figure in Squire's reply can always be checked on the page. Offered to people who
 * may read reports (REPORT_READ), like the pages themselves.
 */
export const ANALYTICS_TOOL_DATA_CLASS: Readonly<Record<string, AiDataClass>> = {
  list_report_metrics: 'PUBLIC',
  query_report_metrics: 'INTERNAL',
  explain_metric_change: 'INTERNAL',
  get_dashboard_data: 'INTERNAL',
  list_incidents_behind_metric: 'INTERNAL',
  get_business_impact: 'INTERNAL',
  prepare_dashboard_change: 'INTERNAL',
};

export const ANALYTICS_TOOL_LABELS: Readonly<Record<string, string>> = {
  list_report_metrics: 'Listing the report metrics',
  query_report_metrics: 'Reading the analytics numbers',
  explain_metric_change: 'Working out why a number changed',
  get_dashboard_data: 'Reading the dashboard',
  list_incidents_behind_metric: 'Reading the incidents behind a number',
  get_business_impact: 'Reading the business impact',
  prepare_dashboard_change: 'Preparing the dashboard change',
};

/** The Analytics page Squire was opened on, so "these numbers" and "this dashboard" mean what is on screen. */
export type AnalyticsPage = { kind: 'analytics' | 'dashboard'; id: string; filters?: string };

const MAX_METRICS = 8;
const NOT_FOUND = { error: 'Not found, or you do not have access to it.' };
const rangeSchema = z.enum(ANALYTICS_RANGES).optional();
const filtersSchema = z.string().max(2_000).optional();
const metricsInput = z
  .object({
    metrics: z.array(z.string().trim().min(1).max(64)).min(1).max(MAX_METRICS),
    period: rangeSchema,
    filters: filtersSchema,
  })
  .strict();

/** The filters an answer is computed for: the page's own, then the model's, then an explicit period. */
function queryFor(pageFilters: string, filters?: string, period?: string): string {
  const withFilters = mergeFilterQuery(pageFilters, filters || undefined);
  return canonical(period ? mergeFilterQuery(withFilters, `range=${period}`) : withFilters);
}

/** Through the analytics params parser, so bad or legacy values read exactly as the pages read them. */
const canonical = (query: string) => canonicalFilters(query);

const viewFor = (id: string, metricKey: string, config = {}): DashboardWidgetView => ({
  id,
  metricKey,
  title: null,
  position: { x: 0, y: 0, w: 3, h: 2 },
  config,
});

async function numbersFor(
  actor: AuthorizationActor,
  query: string,
  widgets: DashboardWidgetView[]
) {
  const results = await resolveWidgets(actor, query, widgets);
  const summary = summarizeDashboard(widgets, results);
  return {
    period: filtersPeriodLabel(query),
    filters: query || 'none',
    numbers: summary.kpis.map(kpi => ({
      metric: kpi.label,
      value: kpi.value,
      ...(kpi.delta ? { vsPreviousPeriod: `${kpi.delta.direction} ${kpi.delta.text}` } : {}),
      ...(kpi.hint ? { note: kpi.hint } : {}),
    })),
    tables: summary.sections.map(section => ({
      metric: section.title,
      columns: section.columns.map(column => column.label),
      rows: section.rows,
    })),
    ...(summary.skipped.length ? { unavailable: summary.skipped } : {}),
  };
}

export function buildAnalyticsTools(
  actor: AuthorizationActor,
  options: {
    page?: AnalyticsPage | null;
    /** The provider may receive Personal data; otherwise metrics that name people are left out. */
    personal?: boolean;
  } = {}
): AiToolDefinition[] {
  if (!actorHasCapability(actor, CAPABILITIES.REPORT_READ)) return [];
  // Canonical filters drop the default period, so `range=30d` becomes ''. Whether the page sent filters at
  // all is kept apart: an explicit default period on screen must not fall back to a dashboard's saved one.
  const pageHasFilters = options.page?.filters !== undefined;
  const pageFilters = pageHasFilters ? canonical(options.page!.filters!) : '';
  const personal = options.personal === true;
  // Readable by this person and, for metrics that name people, only when the provider is cleared for it.
  const usable = (entry: { access: Parameters<typeof canSeeAccess>[1]; personal?: true }) =>
    canSeeAccess(actor, entry.access) && (personal || !entry.personal);
  const visible = () => CATALOG.filter(usable);

  return [
    {
      name: 'list_report_metrics',
      description:
        'List the Analytics metrics this person can read (id, label, unit, family, definition). Call it to find the right metric id before query_report_metrics. Optional family filter: incidents, responders, noise, reliability, business, change, ai, automation, comms, platform. The full list can be cut short (the result then says truncated): pass a family to see all of its metrics.',
      kind: 'READ',
      inputSchema: {
        type: 'object',
        properties: { family: { type: 'string', maxLength: 32 } },
        additionalProperties: false,
      },
      execute: async input => {
        const family = z.object({ family: z.string().max(32).optional() }).safeParse(input);
        const wanted = family.success ? family.data.family : undefined;
        return {
          metrics: visible()
            .filter(entry => !wanted || entry.family === wanted)
            .filter(entry => entry.shape !== 'note')
            .map(entry => ({
              id: entry.id,
              label: entry.label,
              unit: entry.unit,
              family: entry.family,
              definition: entry.description,
            })),
        };
      },
    },
    {
      name: 'query_report_metrics',
      description:
        'Read Analytics numbers exactly as the Analytics pages show them: medians and p90s, SLA, volumes, breakdowns and trends, for the period and filters on the page unless you pass others. Use metric ids from list_report_metrics. Returns the period, the values (with the change against the previous period), and a link to the view. Never state a number that this tool did not return.',
      kind: 'READ',
      inputSchema: {
        type: 'object',
        properties: {
          metrics: {
            type: 'array',
            items: { type: 'string', maxLength: 64 },
            minItems: 1,
            maxItems: MAX_METRICS,
          },
          period: { type: 'string', enum: [...ANALYTICS_RANGES] },
          filters: {
            type: 'string',
            maxLength: 2000,
            description:
              'Extra Analytics filters as a query string, e.g. "team=<id>&urgency=HIGH"; laid over the page filters.',
          },
        },
        required: ['metrics'],
        additionalProperties: false,
      },
      execute: async input => {
        const parsed = metricsInput.safeParse(input);
        if (!parsed.success) return { error: 'Invalid input' };
        const unknown: string[] = [];
        const widgets: DashboardWidgetView[] = [];
        for (const [index, metric] of [...new Set(parsed.data.metrics)].entries()) {
          const entry = getCatalogEntry(metric);
          if (!entry || entry.shape === 'note' || !usable(entry)) unknown.push(metric);
          else widgets.push(viewFor(`m${index}`, entry.id));
        }
        if (!widgets.length)
          return { error: 'None of those metrics exist or you cannot read them.', unknown };
        const query = queryFor(pageFilters, parsed.data.filters, parsed.data.period);
        return {
          ...(await numbersFor(actor, query, widgets)),
          link: `/reports${query ? `?${query}` : ''}`,
          ...(unknown.length ? { unknownMetrics: unknown } : {}),
        };
      },
    },
    {
      name: 'explain_metric_change',
      description:
        'Explain why incident count, time to acknowledge or time to resolve changed against the previous period of the same length: the services that contributed most, from daily rollups of complete days. Deterministic numbers; quote them, do not add causes they do not state.',
      kind: 'READ',
      inputSchema: {
        type: 'object',
        properties: {
          metric: { type: 'string', enum: [...CHANGE_METRICS] },
          windowDays: { type: 'integer', minimum: 1, maximum: METRIC_CHANGE_MAX_WINDOW_DAYS },
          teamId: { type: 'string', maxLength: 64 },
        },
        required: ['metric'],
        additionalProperties: false,
      },
      execute: async input => {
        const parsed = z
          .object({
            metric: z.enum(CHANGE_METRICS),
            windowDays: z.number().int().min(1).max(METRIC_CHANGE_MAX_WINDOW_DAYS).optional(),
            teamId: z.string().trim().min(1).max(64).optional(),
          })
          .strict()
          .safeParse(input);
        if (!parsed.success) return { error: 'Invalid input' };
        // Default to what is on screen: the page's filters, or the open dashboard's saved ones.
        let screen = pageFilters;
        if (!pageHasFilters && options.page?.kind === 'dashboard') {
          screen = (await readableDashboardView(actor, options.page.id))?.filters ?? '';
        }
        const onScreen = metricChangeWindow(parseAnalyticsParams(new URLSearchParams(screen)));
        if (!onScreen && !parsed.data.windowDays && screen)
          return {
            explanation: null,
            reason:
              'This breakdown works for a preset period of up to 90 days and at most one team, compared with the previous period. The filters on screen go beyond that, so it cannot be broken down without widening the scope.',
          };
        const windowDays = parsed.data.windowDays ?? onScreen?.windowDays ?? 30;
        const teamId = parsed.data.teamId ?? onScreen?.teamId;
        const changes = await loadMetricChanges(actor, {
          windowDays,
          ...(teamId ? { teamId } : {}),
        });
        const change = changes[parsed.data.metric];
        if (!change)
          return {
            explanation: null,
            reason: 'No clear change to explain for this period and scope.',
          };
        const unit = parsed.data.metric === 'incidents' ? 'incidents' : 'minutes';
        const periodToken = (ANALYTICS_RANGES as readonly string[]).includes(`${windowDays}d`)
          ? `${windowDays}d`
          : undefined;
        const query = queryFor(
          pageFilters,
          teamId ? `team=${encodeURIComponent(teamId)}` : undefined,
          periodToken
        );
        return {
          metric: parsed.data.metric,
          unit,
          period: `the last ${windowDays} complete days against the ${windowDays} before`,
          previous: change.previous,
          current: change.current,
          contributors: change.line,
          shareExplained: `${Math.round(Math.min(change.share, 9.99) * 100)}%`,
          link: `/reports${query ? `?${query}` : ''}`,
          note: `Rollup values for ${parsed.data.metric} are in ${unit} from complete daily rollups, so these can differ slightly from the live numbers on the page.`,
        };
      },
    },
    {
      name: 'get_dashboard_data',
      description:
        'Read every widget of a dashboard with its current numbers. Without dashboardId it reads the dashboard on screen. Pass a dashboard id, or "template:<id>" for a ready-made one.',
      kind: 'READ',
      inputSchema: {
        type: 'object',
        properties: { dashboardId: { type: 'string', minLength: 1, maxLength: 80 } },
        additionalProperties: false,
      },
      execute: async input => {
        const parsed = z
          .object({ dashboardId: z.string().trim().min(1).max(80).optional() })
          .strict()
          .safeParse(input);
        if (!parsed.success) return { error: 'Invalid input' };
        const onScreen = options.page?.kind === 'dashboard' ? options.page.id : undefined;
        const id = parsed.data.dashboardId ?? onScreen;
        if (!id) return { error: 'No dashboard is open; pass a dashboardId.' };
        const isScreen = id === onScreen;
        const view = await readableDashboardView(actor, id);
        if (!view) return NOT_FOUND;
        const left = personal
          ? []
          : view.widgets.filter(widget => isPersonalMetric(widget.metricKey));
        const widgets = view.widgets.filter(widget => !left.includes(widget));
        // The filters on screen win for the open dashboard; another dashboard uses its saved ones.
        const query = isScreen && pageHasFilters ? pageFilters : view.filters;
        return {
          dashboard: view.name,
          ...(await numbersFor(actor, query, widgets)),
          ...(left.length
            ? {
                leftOut: `${left.length} widget(s) that name people, because the AI provider is not cleared for personal data.`,
              }
            : {}),
          link: `${view.href}${query ? `?${query}` : ''}`,
        };
      },
    },
    {
      name: 'list_incidents_behind_metric',
      description:
        'List up to 10 incidents behind an Analytics number, newest first, with the same filters as the page unless you pass others: all incidents in the period, open now, ack SLA breached, resolve SLA breached, escalated, or created after hours.',
      kind: 'READ',
      inputSchema: {
        type: 'object',
        properties: {
          drill: { type: 'string', enum: [...DRILL_KINDS] },
          period: { type: 'string', enum: [...ANALYTICS_RANGES] },
          filters: { type: 'string', maxLength: 2000 },
        },
        required: ['drill'],
        additionalProperties: false,
      },
      execute: async input => {
        const parsed = z
          .object({ drill: z.enum(DRILL_KINDS), period: rangeSchema, filters: filtersSchema })
          .strict()
          .safeParse(input);
        if (!parsed.success) return { error: 'Invalid input' };
        const query = queryFor(pageFilters, parsed.data.filters, parsed.data.period);
        const context = await createAnalyticsContext(
          actor,
          parseAnalyticsParams(new URLSearchParams(query))
        );
        const page = await queryDrilldown(context.scope, context.window, {
          drill: parsed.data.drill,
        });
        return {
          period: filtersPeriodLabel(query),
          total: page.total,
          incidents: page.incidents.slice(0, 10).map(incident => ({
            id: incident.id,
            title: incident.title.slice(0, 160),
            service: incident.serviceName,
            urgency: incident.urgency,
            status: incident.status,
            createdAt: incident.createdAt,
            link: `/incidents/${incident.id}`,
          })),
        };
      },
    },
    {
      name: 'get_business_impact',
      description:
        'Read the business-impact report: per business service, uptime, incidents, impacted hours, time to acknowledge and resolve, and the member service that hurt it most. Periods: 7, 30 or 90 days.',
      kind: 'READ',
      inputSchema: {
        type: 'object',
        properties: {
          days: { type: 'integer', enum: [7, 30, 90] },
          teamId: { type: 'string', maxLength: 100, description: 'Owner team id.' },
          tier: { type: 'string', maxLength: 16, description: 'Business service tier.' },
        },
        additionalProperties: false,
      },
      execute: async input => {
        const parsed = z
          .object({
            days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
            teamId: z.string().trim().min(1).max(100).optional(),
            tier: z.string().trim().min(1).max(16).optional(),
          })
          .strict()
          .safeParse(input);
        if (!parsed.success) return { error: 'Invalid input' };
        // The Business impact page's own filters (days, team, tier), with the model's arguments on top.
        const search = new URLSearchParams(
          options.page?.kind === 'analytics' && options.page.id === 'business-impact'
            ? (options.page.filters ?? '')
            : ''
        );
        if (parsed.data.days) search.set('days', String(parsed.data.days));
        if (parsed.data.teamId) search.set('team', parsed.data.teamId);
        if (parsed.data.tier) search.set('tier', parsed.data.tier);
        const params = parseImpactReportParams(search);
        const report = await getBusinessImpactReport(actor, params);
        return {
          period: `last ${params.days} days`,
          ...(params.teamId ? { ownerTeam: params.teamId } : {}),
          ...(params.tier ? { tier: params.tier } : {}),
          businessServices: report.rows.slice(0, 20).map(row => ({
            name: row.name,
            tier: row.criticality,
            uptimePercent: Number(row.stats.uptimePercent.toFixed(2)),
            incidents: row.stats.incidentCount,
            impactedHours: Number((row.stats.impactMinutes / 60).toFixed(1)),
            mttaMinutes: row.stats.mttaMinutes,
            mttrMinutes: row.stats.mttrMinutes,
            worstMember: row.worstMember?.name ?? null,
          })),
          ...(report.truncated ? { truncated: true } : {}),
          link: `/reports/business-impact${impactReportSearch(params) ? `?${impactReportSearch(params)}` : ''}`,
        };
      },
    },
    {
      name: 'prepare_dashboard_change',
      description:
        'Prepare a dashboard change for the person to confirm: create a new dashboard from metric ids, add widgets to a dashboard (the open one by default), or schedule a dashboard by email or chat. Returns a link that opens the change ready to review; nothing is saved until the person saves it there. Give the link with one sentence saying what it opens. Only for people who manage reports.',
      kind: 'READ',
      inputSchema: {
        type: 'object',
        properties: {
          change: { type: 'string', enum: ['create', 'add_widgets', 'schedule'] },
          dashboardId: { type: 'string', minLength: 1, maxLength: 80 },
          title: { type: 'string', maxLength: 80 },
          metrics: {
            type: 'array',
            items: { type: 'string', maxLength: 64 },
            maxItems: 16,
          },
          period: { type: 'string', enum: [...ANALYTICS_RANGES] },
        },
        required: ['change'],
        additionalProperties: false,
      },
      execute: async input => {
        const parsed = z
          .object({
            change: z.enum(['create', 'add_widgets', 'schedule']),
            dashboardId: z.string().trim().min(1).max(80).optional(),
            title: z.string().trim().max(80).optional(),
            metrics: z.array(z.string().trim().min(1).max(64)).max(16).optional(),
            period: rangeSchema,
          })
          .strict()
          .safeParse(input);
        if (!parsed.success) return { error: 'Invalid input' };
        if (!actorHasCapability(actor, CAPABILITIES.REPORT_MANAGE))
          return { error: 'Changing dashboards needs permission to manage reports.' };
        const metrics = [...new Set(parsed.data.metrics ?? [])].filter(metric => {
          const entry = getCatalogEntry(metric);
          return entry && entry.shape !== 'note' && canSeeAccess(actor, entry.access);
        });
        if (parsed.data.change === 'create') {
          if (!metrics.length) return { error: 'Pick metric ids from list_report_metrics first.' };
          const query = new URLSearchParams({ draft: '1', metrics: metrics.join(',') });
          if (parsed.data.title) query.set('title', parsed.data.title);
          if (parsed.data.period) query.set('range', parsed.data.period);
          if (pageFilters) query.set('filters', pageFilters);
          return {
            link: `/reports/dashboards?${query.toString()}`,
            opens:
              'A draft dashboard to review; it is created only when the person chooses Create.',
          };
        }
        const onScreen = options.page?.kind === 'dashboard' ? options.page.id : undefined;
        const id = parsed.data.dashboardId ?? onScreen;
        if (!id || id.startsWith('template:'))
          return { error: 'Open or name a saved dashboard; ready-made ones are copied first.' };
        const dashboard = await getDashboard(actor, id);
        if (!dashboard) return NOT_FOUND;
        if (parsed.data.change === 'schedule')
          return {
            link: `/reports/dashboards/${dashboard.id}?schedule=1`,
            opens: `The schedule dialog for “${dashboard.name}”; nothing is scheduled until the person saves it.`,
          };
        if (!dashboard.canEdit) return { error: 'Only the dashboard owner can add widgets to it.' };
        if (!metrics.length) return { error: 'Pick metric ids from list_report_metrics first.' };
        return {
          link: `/reports/dashboards/${dashboard.id}?edit=1&add=${metrics.join(',')}`,
          opens: `“${dashboard.name}” in edit mode with ${metrics.length} widget(s) added; they are saved only when the person chooses Save.`,
        };
      },
    },
  ];
}
