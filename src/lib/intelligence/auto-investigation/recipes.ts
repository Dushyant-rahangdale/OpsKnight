import { z } from 'zod/v4';
import type { ObservabilityKind } from '../connectors/contract';
import { EVIDENCE_SIGNALS, type AlertSource, type EvidenceSignal } from './contract';

/**
 * Signal recipes: fixed, vetted queries per vendor that the evidence pack runs for a bound service, so no model
 * ever writes PromQL, Datadog or Scout syntax. Templates take {{service}}, {{env}}, {{matchers}}, {{entity}}
 * and two derived forms ({{promSelector}}, {{ddTags}}); every value is validated before it is substituted.
 * Dependency-free so the settings UI can list the defaults.
 */

export const RECIPE_CAPABILITIES = [
  'metrics',
  'logs',
  'traces',
  'errors',
  'apm',
  'releases',
  'mcp',
  // Built-in reads with no query to write: code and pipeline repositories come from the changes in the window.
  'diff',
  'repository',
  'pipelines',
  'deployments',
  'kubernetes',
] as const;
export type RecipeCapability = (typeof RECIPE_CAPABILITIES)[number];

/** Service, environment and entity names: no quotes, braces, spaces or backslashes can reach a query. */
export const SELECTOR_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
/** Hosts, ARNs and resource ids; `..` never, so an alert-supplied id cannot walk up a vendor's URL path. */
export const ENTITY_NAME = /^(?!.*\.\.)[A-Za-z0-9._:/=-]{1,512}$/;
const MATCHER = /\s*[A-Za-z_][A-Za-z0-9_]{0,63}\s?(?:=~|!~|!=|=)\s?"[^"\\{}]{0,128}"\s*/y;

/**
 * Prometheus/Loki label matchers such as `job="checkout", namespace=~"prod-.*"`: at most eight, values without
 * quotes, backslashes or braces, so nothing can close the selector a recipe puts them in.
 */
export function isLabelMatchers(text: string): boolean {
  if (text.length > 1_200) return false;
  MATCHER.lastIndex = 0;
  for (let count = 0; count < 8; count += 1) {
    if (!MATCHER.exec(text)) return false;
    if (MATCHER.lastIndex === text.length) return true;
    if (text.charAt(MATCHER.lastIndex) !== ',') return false;
    MATCHER.lastIndex += 1;
  }
  return false;
}

const name = z
  .string()
  .trim()
  .regex(SELECTOR_NAME, 'Letters, digits, dots, dashes, colons or slashes');

export const selectorSchema = z
  .object({
    /** The vendor's service name (OTel service.name, Datadog service tag). Blank = the alert's own. */
    service: name.optional(),
    /** Exact Azure build definition in the configured project. */
    pipelineId: z.number().int().positive().optional(),
    /** A service-specific CloudWatch log group in the configured account/region. */
    logGroup: z
      .string()
      .min(1)
      .max(512)
      .regex(/^[A-Za-z0-9._/#-]+$/)
      .optional(),
    /** Blank = the environment the alert names, if any. */
    env: name.optional(),
    /** Prometheus, Loki or Grafana label matchers. */
    matchers: z
      .string()
      .trim()
      .refine(isLabelMatchers, 'Use label matchers like job="checkout"')
      .optional(),
    /** A vendor entity id: Uptime Kuma monitor id, New Relic entity GUID, Azure resource id. */
    entity: z
      .string()
      .trim()
      .max(512)
      .regex(/^[A-Za-z0-9._:/=-]+$/)
      .optional(),
  })
  .strict();
export type TelemetrySelector = z.infer<typeof selectorSchema>;

const QUERY_REQUIRED: ReadonlySet<RecipeCapability> = new Set(['metrics', 'logs', 'traces', 'mcp']);

export const recipeSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    label: z.string().trim().min(1).max(80),
    signal: z.enum(EVIDENCE_SIGNALS),
    capability: z.enum(RECIPE_CAPABILITIES),
    /** The query template; for `apm` the view instead; for `mcp` the tool name. */
    query: z.string().trim().max(1_000).optional(),
    view: z.enum(['kpis', 'dependencies']).optional(),
    /** `mcp` only: the tool's arguments; string values take the same {{placeholders}} as queries. */
    arguments: z
      .record(z.string().max(64), z.union([z.string().max(500), z.number(), z.boolean()]))
      .optional(),
    /** Compare a metric with the same window a week earlier. */
    baseline: z.boolean().default(false),
    unit: z.string().max(32).optional(),
    /** Explicit reduction of named, compatible columns. */
    metricColumn: z.string().max(64).optional(),
    /** Opt in only when differently named series have compatible units and meaning. */
    aggregateSeries: z.boolean().optional(),
    denominatorColumn: z.string().max(64).optional(),
  })
  .strict()
  .superRefine((recipe, ctx) => {
    if (
      recipe.capability === 'apm'
        ? !recipe.view
        : QUERY_REQUIRED.has(recipe.capability) && !recipe.query
    )
      ctx.addIssue({ code: 'custom', path: ['query'], message: 'A query is required' });
  });
export type Recipe = z.infer<typeof recipeSchema>;

export const recipeListSchema = z.array(recipeSchema).max(20);

const recipe = (value: z.input<typeof recipeSchema>): Recipe => recipeSchema.parse(value);

const OTEL_HTTP = 'http_server_request_duration_seconds';
const PROMETHEUS_RECIPES: Recipe[] = [
  recipe({
    id: 'availability',
    label: 'Targets up',
    signal: 'golden',
    capability: 'metrics',
    query: 'min(up{{{matchers}}})',
  }),
  recipe({
    id: 'request-rate',
    label: 'Requests per second',
    signal: 'golden',
    capability: 'metrics',
    query: `sum(rate(${OTEL_HTTP}_count{{{promSelector}}}[5m]))`,
    baseline: true,
  }),
  recipe({
    id: 'error-ratio',
    label: 'Server error ratio',
    signal: 'golden',
    capability: 'metrics',
    query: `sum(rate(${OTEL_HTTP}_count{{{promSelector}},http_response_status_code=~"5.."}[5m])) / sum(rate(${OTEL_HTTP}_count{{{promSelector}}}[5m]))`,
    baseline: true,
  }),
  recipe({
    id: 'latency-p95',
    label: 'p95 latency (s)',
    signal: 'golden',
    capability: 'metrics',
    query: `histogram_quantile(0.95, sum by (le) (rate(${OTEL_HTTP}_bucket{{{promSelector}}}[5m])))`,
    baseline: true,
  }),
];

const LOKI_ERROR_LOGS = recipe({
  id: 'error-logs',
  label: 'Error logs',
  signal: 'logs',
  capability: 'logs',
  query: '{{{promSelector}}} |~ "(?i)(error|exception|fatal|panic)"',
});
const TEMPO_ERROR_TRACES = recipe({
  id: 'error-traces',
  label: 'Erroring traces',
  signal: 'traces',
  capability: 'traces',
  query: '{ resource.service.name = "{{service}}"{{tempoEnv}} && status = error }',
});

const DATADOG_RECIPES: Recipe[] = [
  recipe({
    id: 'kpis',
    label: 'Indexed span error rate and p95',
    signal: 'golden',
    capability: 'apm',
    view: 'kpis',
  }),
  recipe({
    id: 'hits',
    label: 'Requests',
    signal: 'golden',
    capability: 'metrics',
    query: 'sum:trace.http.request.hits{{{ddTags}}}.as_count()',
    baseline: true,
  }),
  recipe({
    id: 'errors',
    label: 'Request errors',
    signal: 'golden',
    capability: 'metrics',
    query: 'sum:trace.http.request.errors{{{ddTags}}}.as_count()',
    baseline: true,
  }),
  recipe({
    id: 'latency',
    label: 'Average latency (s)',
    signal: 'golden',
    capability: 'metrics',
    query: 'avg:trace.http.request.duration{{{ddTags}}}',
    baseline: true,
  }),
  recipe({
    id: 'error-logs',
    label: 'Error logs',
    signal: 'logs',
    capability: 'logs',
    query: 'service:{{service}} status:error{{ddEnv}}',
  }),
  recipe({
    id: 'error-traces',
    label: 'Erroring spans',
    signal: 'traces',
    capability: 'traces',
    query: 'service:{{service}} status:error{{ddEnv}}',
  }),
];

const SCOUT_RECIPES: Recipe[] = [
  recipe({ id: 'kpis', label: 'Service KPIs', signal: 'golden', capability: 'apm', view: 'kpis' }),
  recipe({
    id: 'dependencies',
    label: 'Dependencies',
    signal: 'topology',
    capability: 'apm',
    view: 'dependencies',
  }),
  recipe({
    id: 'error-logs',
    label: 'Error logs',
    signal: 'logs',
    capability: 'logs',
    query: 'service={{service}} severity=ERROR',
  }),
  recipe({
    id: 'traces',
    label: 'Recent traces',
    signal: 'traces',
    capability: 'traces',
    query: 'service={{service}}',
  }),
];

/** Diffs of the code deployed in the window: files and line counts, never the patch text. */
const CODE_RECIPES: Recipe[] = [
  recipe({
    id: 'repository-access',
    label: 'Repository access',
    signal: 'changes',
    capability: 'repository',
  }),
  recipe({ id: 'code-changes', label: 'Code changes', signal: 'changes', capability: 'diff' }),
];
/** Pipeline runs that failed in the window, for the repositories the window's changes came from. */
const CI_RECIPES: Recipe[] = [
  recipe({ id: 'ci-runs', label: 'CI runs', signal: 'changes', capability: 'pipelines' }),
];

export const DEFAULT_RECIPES: Readonly<Partial<Record<ObservabilityKind, readonly Recipe[]>>> = {
  PROMETHEUS: PROMETHEUS_RECIPES,
  // Grafana selects Prometheus or Loki recipes after inspecting the configured UID; Tempo is unsupported.
  GRAFANA: [...PROMETHEUS_RECIPES, LOKI_ERROR_LOGS],
  LOKI: [LOKI_ERROR_LOGS],
  TEMPO: [TEMPO_ERROR_TRACES],
  DATADOG: DATADOG_RECIPES,
  BASE14_SCOUT: SCOUT_RECIPES,
  ELASTIC: [
    recipe({
      id: 'kpis',
      label: 'Transaction error rate and p95',
      signal: 'golden',
      capability: 'apm',
      view: 'kpis',
    }),
    recipe({
      id: 'error-logs',
      label: 'Error logs',
      signal: 'logs',
      capability: 'logs',
      query: 'service.name:"{{service}}" AND log.level:(error OR ERROR OR fatal){{esEnv}}',
    }),
    // Elastic APM spans and transactions that failed.
    recipe({
      id: 'error-traces',
      label: 'Failed transactions',
      signal: 'traces',
      capability: 'traces',
      query: 'service.name:"{{service}}" AND event.outcome:failure{{esEnv}}',
    }),
  ],
  SENTRY: [
    recipe({
      id: 'issues',
      label: 'New and regressed issues',
      signal: 'errors',
      capability: 'errors',
    }),
    recipe({
      id: 'releases',
      label: 'Releases in the window',
      signal: 'changes',
      capability: 'releases',
    }),
  ],
  NEW_RELIC: [
    recipe({
      id: 'error-rate',
      label: 'Error rate',
      unit: '%',
      signal: 'golden',
      capability: 'metrics',
      query:
        "SELECT percentage(count(*), WHERE error IS true) FROM Transaction WHERE appName = '{{service}}' TIMESERIES",
      baseline: true,
    }),
    recipe({
      id: 'latency-p95',
      label: 'p95 latency',
      unit: 's',
      signal: 'golden',
      capability: 'metrics',
      query:
        "SELECT percentile(duration, 95) FROM Transaction WHERE appName = '{{service}}' TIMESERIES",
      baseline: true,
    }),
    recipe({
      id: 'failed-spans',
      label: 'Failing spans',
      signal: 'traces',
      capability: 'traces',
      query: "SELECT * FROM Span WHERE appName = '{{service}}' AND error IS true",
    }),
    recipe({
      id: 'throughput',
      label: 'Requests per minute',
      signal: 'golden',
      capability: 'metrics',
      query:
        "SELECT rate(count(*), 1 minute) FROM Transaction WHERE appName = '{{service}}' TIMESERIES",
      baseline: true,
    }),
    recipe({
      id: 'error-rate',
      label: 'Error rate (%)',
      signal: 'golden',
      capability: 'metrics',
      query:
        "SELECT percentage(count(*), WHERE error IS true) FROM Transaction WHERE appName = '{{service}}' TIMESERIES",
      baseline: true,
    }),
    recipe({
      id: 'latency',
      label: 'Average duration (s)',
      signal: 'golden',
      capability: 'metrics',
      query: "SELECT average(duration) FROM Transaction WHERE appName = '{{service}}' TIMESERIES",
      baseline: true,
    }),
    recipe({
      id: 'error-logs',
      label: 'Error logs',
      signal: 'logs',
      capability: 'logs',
      query:
        "SELECT timestamp, message, level FROM Log WHERE entity.name = '{{service}}' AND level IN ('error', 'ERROR', 'fatal')",
    }),
  ],
  AZURE_MONITOR: [
    recipe({
      id: 'operations',
      label: 'Requests, dependencies and exceptions',
      signal: 'traces',
      capability: 'traces',
      query: 'service={{service}}',
    }),
    recipe({
      id: 'requests',
      label: 'Request count',
      unit: 'requests',
      metricColumn: 'requests',
      signal: 'golden',
      capability: 'metrics',
      query:
        "AppRequests | where AppRoleName == '{{service}}' | summarize requests = count(), failed = countif(Success == false) by bin(TimeGenerated, 5m)",
      baseline: true,
    }),
    recipe({
      id: 'failure-count',
      label: 'Failure count',
      unit: 'failures',
      metricColumn: 'failed',
      signal: 'golden',
      capability: 'metrics',
      query:
        "AppRequests | where AppRoleName == '{{service}}' | summarize requests = count(), failed = countif(Success == false) by bin(TimeGenerated, 5m)",
      baseline: true,
    }),
    recipe({
      id: 'failure-rate',
      label: 'Failure rate',
      unit: '%',
      metricColumn: 'failed',
      denominatorColumn: 'requests',
      signal: 'golden',
      capability: 'metrics',
      query:
        "AppRequests | where AppRoleName == '{{service}}' | summarize requests = count(), failed = countif(Success == false) by bin(TimeGenerated, 5m)",
      baseline: true,
    }),
    recipe({
      id: 'latency-p95',
      label: 'p95 duration (ms)',
      signal: 'golden',
      capability: 'metrics',
      query:
        "AppRequests | where AppRoleName == '{{service}}' | summarize p95 = percentile(DurationMs, 95) by bin(TimeGenerated, 5m)",
      baseline: true,
    }),
    recipe({
      id: 'exceptions',
      label: 'Exceptions',
      signal: 'errors',
      capability: 'logs',
      query:
        "AppExceptions | where AppRoleName == '{{service}}' | project TimeGenerated, Message = OuterMessage",
    }),
    recipe({
      id: 'resource-metrics',
      label: 'Resource metrics',
      signal: 'golden',
      capability: 'metrics',
      query: 'resource={{entity}} metric=Requests,Http5xx,AverageResponseTime,Percentage CPU',
      baseline: true,
    }),
    recipe({
      id: 'error-logs',
      label: 'Error traces',
      signal: 'logs',
      capability: 'logs',
      query:
        "AppTraces | where AppRoleName == '{{service}}' and SeverityLevel >= 3 | project TimeGenerated, Message",
    }),
  ],
  CLOUDWATCH: [
    recipe({
      id: 'xray-faults',
      label: 'Faulting traces (X-Ray)',
      signal: 'traces',
      capability: 'traces',
      query: 'service("{{service}}") { fault = true OR error = true }',
    }),
    recipe({
      id: 'error-logs',
      label: 'Error logs',
      signal: 'logs',
      capability: 'logs',
      query: '?ERROR ?Error ?Exception ?FATAL',
    }),
  ],
  GITHUB: CODE_RECIPES,
  GITLAB: CODE_RECIPES,
  AZURE_DEVOPS: [
    ...CODE_RECIPES,
    recipe({ id: 'azure-build', label: 'Azure build', signal: 'changes', capability: 'pipelines' }),
  ],
  GITHUB_ACTIONS: CI_RECIPES,
  GITLAB_CI: CI_RECIPES,
  ARGOCD: [
    recipe({
      id: 'argo-app',
      label: 'Argo CD application',
      signal: 'changes',
      capability: 'deployments',
      query: '{{service}}',
    }),
  ],
  KUBERNETES: [
    recipe({
      id: 'workloads',
      label: 'Workload rollouts',
      signal: 'changes',
      capability: 'kubernetes',
      // The namespace: one a rollout in the window names comes first (see evidence.ts), else the environment.
      query: '{{env}}',
    }),
  ],
};

/** Which connection kinds can serve an alert from this source without a binding (label extraction only). */
export const SOURCE_CONNECTION_KINDS: Readonly<
  Partial<Record<AlertSource, readonly ObservabilityKind[]>>
> = {
  BASE14: ['BASE14_SCOUT'],
  DATADOG: ['DATADOG'],
  PROMETHEUS: ['PROMETHEUS', 'GRAFANA', 'LOKI', 'TEMPO'],
  GRAFANA: ['GRAFANA', 'PROMETHEUS', 'LOKI', 'TEMPO'],
  SENTRY: ['SENTRY'],
  ELASTIC: ['ELASTIC'],
  CLOUDWATCH: ['CLOUDWATCH'],
  NEW_RELIC: ['NEW_RELIC'],
  AZURE_MONITOR: ['AZURE_MONITOR'],
};

export interface RecipeVariables {
  service: string | null;
  env: string | null;
  matchers: string | null;
  entity: string | null;
  /** The alert's own job/instance matchers: fill {{matchers}} when no binding set them (never promSelector). */
  alertMatchers?: string | null;
  /** Which label carries the service in Prometheus: OTel via the collector writes service_name, OTLP ingest job. */
  serviceLabel?: 'service_name' | 'job';
}

/**
 * The query for one recipe, or the name of the variable it is missing. Values were validated against
 * SELECTOR_NAME / isLabelMatchers before they got here; anything else is treated as missing.
 */
export function renderRecipe(
  template: string,
  vars: RecipeVariables
): { query: string } | { missing: string } {
  const service = vars.service && SELECTOR_NAME.test(vars.service) ? vars.service : null;
  const env = vars.env && SELECTOR_NAME.test(vars.env) ? vars.env : null;
  const trimmed = vars.matchers?.trim() ?? '';
  const matchers = trimmed && isLabelMatchers(trimmed) ? trimmed : null;
  const fromAlert =
    vars.alertMatchers && isLabelMatchers(vars.alertMatchers) ? vars.alertMatchers : null;
  // OTLP ingest names the service in `job` (prefixed "namespace/" when service.namespace is set).
  const serviceSelector = service
    ? vars.serviceLabel === 'job'
      ? `job=~"(.+/)?${service.replace(/[.*+?^$()|[\]]/g, '\\\\$&')}"`
      : `service_name="${service}"`
    : null;
  let scopedMatchers = matchers;
  if (env && matchers) {
    const environmentMatcher = matchers
      .split(',')
      .map(part =>
        /^(?:[ ]*)(env|environment|deployment_environment|deployment_environment_name)[ ]*(=|!=|=~|!~)[ ]*"([^"]{0,128})"[ ]*$/.exec(
          part
        )
      )
      .find(Boolean);
    if (environmentMatcher && (environmentMatcher[2] !== '=' || environmentMatcher[3] !== env))
      return { missing: 'exact environment matcher' };
    if (!environmentMatcher) scopedMatchers = `${matchers},deployment_environment="${env}"`;
  }
  const entity = vars.entity && ENTITY_NAME.test(vars.entity) ? vars.entity : null;
  const derived: Record<string, string | null> = {
    service,
    env,
    matchers: matchers ?? fromAlert,
    entity,
    promSelector:
      scopedMatchers ??
      (serviceSelector
        ? `${serviceSelector}${env ? `,deployment_environment="${env}"` : ''}`
        : null),
    ddTags: service ? `service:${service}${env ? `,env:${env}` : ''}` : null,
    ddEnv: env ? ` env:${env}` : '',
    tempoEnv: env ? ` && resource.deployment.environment.name = "${env}"` : '',
    esEnv: env ? ` AND service.environment:"${env}"` : '',
  };
  let missing: string | null = null;
  const query = template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    const value = Object.hasOwn(derived, key) ? derived[key as keyof typeof derived] : null;
    if (value === null || value === undefined) {
      missing ??= key;
      return '';
    }
    return value;
  });
  return missing ? { missing } : { query };
}

export const signalLabel: Readonly<Record<EvidenceSignal, string>> = {
  golden: 'Golden signals',
  logs: 'Error logs',
  traces: 'Traces',
  errors: 'Error tracker',
  topology: 'Dependencies',
  uptime: 'Uptime check',
  changes: 'Changes',
};
