/**
 * What the alert itself says, for any source: the condition that fired, its value and start time, the query
 * behind it (when the payload carries one) and the Kubernetes namespace it names. Pure and dependency-free, so
 * the evidence pack can show "what fired" first and read the alert's own query against the matching tool.
 */

export interface AlertQuery {
  /**
   * promql: Prometheus/Grafana expression; datadog: a monitor's metric query; scout: one metric name;
   * cloudwatch: a Metrics Insights query built from the alarm's metric.
   */
  dialect: 'promql' | 'datadog' | 'scout' | 'cloudwatch';
  text: string;
}

/** The CI run a GitHub Actions or GitLab pipeline alert is about. */
export interface AlertRun {
  provider: 'github' | 'gitlab';
  host: string;
  repository: string;
  runId: string;
  /** The commit the run built, when the alert carries it. */
  sha?: string;
}

export interface AlertContext {
  /** Short "what fired" lines: condition, value, start; alert text, so treated as personal data. */
  lines: string[];
  query: AlertQuery | null;
  startsAt: Date | null;
  namespace: string | null;
  run: AlertRun | null;
}

const MAX_QUERY = 600;
const MAX_LINE = 300;
/** A Kubernetes namespace (RFC 1123 label). */
const isNamespace = (value: string) =>
  value.length <= 63 &&
  /^[a-z0-9-]+$/.test(value) &&
  !value.startsWith('-') &&
  !value.endsWith('-');
/** A dotted or underscored metric name, as Scout and Grafana conditions start with. */
const METRIC_NAME = /^[A-Za-z_][A-Za-z0-9_.:-]{2,199}$/;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const str = (value: unknown, max = MAX_LINE): string | null =>
  typeof value === 'string' && value.trim()
    ? value.replace(/\s+/g, ' ').trim().slice(0, max)
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : null;
/** owner/repo or a GitLab group path; no `.` or `..` segment can walk a vendor URL. */
const isRepository = (value: string) => {
  const parts = value.split('/');
  return (
    parts.length >= 2 &&
    parts.length <= 10 &&
    parts.every(part => /^[A-Za-z0-9._-]+$/.test(part) && part !== '.' && part !== '..')
  );
};
const hostOf = (url: unknown) => {
  try {
    return typeof url === 'string' ? new URL(url).hostname.toLowerCase() : null;
  } catch {
    return null;
  }
};

/** A catch-all label value ("all", "*", "default") names no service; same set as facts.ts PLACEHOLDER. */
const CATCH_ALL = /^(?:all|any|\*|\.\*|none|null|n\/a|na|unknown|default|undefined|global|-)$/i;

const shaOf = (value: unknown) =>
  typeof value === 'string' && /^[0-9a-f]{7,40}$/i.test(value) ? { sha: value } : {};

/** GitHub `workflow_run` and GitLab `pipeline` webhooks name the repository and the run that failed. */
export function alertRun(details: Record<string, unknown>): AlertRun | null {
  const workflow = record(details.workflow_run);
  const repo = record(details.repository);
  if (workflow.id !== undefined && typeof repo.full_name === 'string') {
    const runId = String(workflow.id);
    const host = hostOf(repo.html_url ?? workflow.html_url) ?? 'github.com';
    return /^\d{1,20}$/.test(runId) && isRepository(repo.full_name)
      ? { provider: 'github', host, repository: repo.full_name, runId, ...shaOf(workflow.head_sha) }
      : null;
  }
  const project = record(details.project);
  const pipeline = record(details.object_attributes);
  if (details.object_kind === 'pipeline' && typeof project.path_with_namespace === 'string') {
    const runId = String(pipeline.id ?? '');
    const host = hostOf(project.web_url);
    return host && /^\d{1,20}$/.test(runId) && isRepository(project.path_with_namespace)
      ? {
          provider: 'gitlab',
          host,
          repository: project.path_with_namespace,
          runId,
          ...shaOf(pipeline.sha),
        }
      : null;
  }
  return null;
}

const first = (...values: unknown[]) => {
  for (const value of values) {
    const found = str(value);
    if (found) return found;
  }
  return null;
};

/** A query fit to pass on: one line, no control characters, bounded. */
const cleanQuery = (value: string | null): string | null => {
  if (!value) return null;
  const text = value.trim();
  return text.length && text.length <= MAX_QUERY && !/[\u0000-\u001f]/.test(text) ? text : null;
};

/** Alertmanager's generatorURL carries the rule's PromQL as `g0.expr`. */
export function promqlFromGeneratorUrl(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > 4_000) return null;
  try {
    return cleanQuery(new URL(url).searchParams.get('g0.expr'));
  } catch {
    return null;
  }
}

/** `avg(last_5m):sum:trace.http.request.errors{service:web}.as_count() > 50` → the metric query part. */
export function datadogMetricQuery(monitorQuery: unknown): string | null {
  if (typeof monitorQuery !== 'string') return null;
  const match = /^\s*[a-z_]+\([^)]*\)\s*:\s*(.+?)\s*(?:[<>]=?|==|!=)\s*-?[\d.]+\s*$/i.exec(
    monitorQuery
  );
  const query = match?.[1] ?? null;
  // Only metric queries: log, trace-analytics and composite monitors use other syntaxes.
  return query && /^[a-z]+:[A-Za-z0-9_.]+\{[^}]*\}/i.test(query) ? cleanQuery(query) : null;
}

const STATISTICS: Readonly<Record<string, string>> = {
  Average: 'AVG',
  Sum: 'SUM',
  Maximum: 'MAX',
  Minimum: 'MIN',
  SampleCount: 'COUNT',
};
const CW_NAME = /^[A-Za-z0-9_.\/:#-]{1,255}$/;
const CW_VALUE = /^[^'"\\\n]{1,255}$/;

/** A CloudWatch alarm's metric as a Metrics Insights query: SELECT AVG(m) FROM SCHEMA("ns", d) WHERE d = 'v'. */
export function cloudwatchAlarmQuery(trigger: unknown): string | null {
  const t = record(trigger);
  const metric = t.MetricName;
  const namespace = t.Namespace;
  const statistic = STATISTICS[String(t.Statistic ?? 'Average')] ?? 'AVG';
  if (typeof metric !== 'string' || typeof namespace !== 'string') return null;
  if (!CW_NAME.test(metric) || !CW_NAME.test(namespace)) return null;
  const dimensions = (Array.isArray(t.Dimensions) ? t.Dimensions : [])
    .map(item => {
      const d = record(item);
      return { name: d.name ?? d.Name, value: d.value ?? d.Value };
    })
    .slice(0, 10);
  if (
    dimensions.some(
      d =>
        typeof d.name !== 'string' ||
        !CW_NAME.test(d.name) ||
        typeof d.value !== 'string' ||
        !CW_VALUE.test(d.value)
    )
  )
    return null;
  const schema = [`"${namespace}"`, ...dimensions.map(d => `"${d.name as string}"`)].join(', ');
  const where = dimensions.map(d => `"${d.name as string}" = '${d.value as string}'`).join(' AND ');
  return cleanQuery(
    `SELECT ${statistic}("${metric}") FROM SCHEMA(${schema})${where ? ` WHERE ${where}` : ''}`
  );
}

/** Scout/Grafana condition text: "axi.core.api.errors over * was > 50.0 in total during the last 5m." */
export function metricFromCondition(condition: string | null): string | null {
  const name = condition?.trim().split(/\s+/)[0] ?? '';
  // Metric names carry a dot or underscore; prose such as "Threshold Crossed: …" does not.
  return METRIC_NAME.test(name) &&
    /[._]/.test(name) &&
    /\bover\b|\bwas\b|[<>]/.test(condition ?? '')
    ? name
    : null;
}

export function alertContext(alert: { labels?: unknown; payload?: unknown } | null): AlertContext {
  const payload = record(alert?.payload);
  const details = record(payload.custom_details);
  const nested = record(details.alert);
  const labels = record(alert?.labels);
  const annotations = {
    ...record(details.commonAnnotations),
    ...record(details.annotations),
    ...record(nested.annotations),
  };
  const alertLabels = {
    ...record(details.commonLabels),
    ...record(details.labels),
    ...record(nested.labels),
  };
  const monitor = record(details.monitor);

  const condition = first(
    details.NewStateReason,
    annotations.condition,
    annotations.expression,
    annotations.expr,
    annotations.description,
    annotations.message
  );
  // The firing instance's own text (error message, symbol, session…), when the condition is the rule's generic text.
  const instance = first(annotations.description, annotations.message);
  const value = first(
    details.value,
    details.valueString,
    record(Array.isArray(details.evalMatches) ? details.evalMatches[0] : null).value,
    annotations.value
  );
  const startedText = first(nested.startsAt, details.startsAt, details.dateHappened);
  const started = startedText
    ? new Date(/^\d+$/.test(startedText) ? Number(startedText) * 1000 : startedText)
    : null;
  const startsAt =
    started && Number.isFinite(started.getTime()) && started.getUTCFullYear() > 2000
      ? started
      : null;

  const generator =
    nested.generatorURL ??
    details.generatorURL ??
    record(Array.isArray(details.allAlerts) ? details.allAlerts[0] : null).generatorURL;
  const promql = promqlFromGeneratorUrl(generator);
  const datadog = datadogMetricQuery(monitor.query ?? nested.query ?? details.query);
  const scout = metricFromCondition(condition);
  const cloudwatch = cloudwatchAlarmQuery(details.trigger ?? record(details.Message).Trigger);
  const query: AlertQuery | null = promql
    ? { dialect: 'promql', text: promql }
    : datadog
      ? { dialect: 'datadog', text: datadog }
      : cloudwatch
        ? { dialect: 'cloudwatch', text: cloudwatch }
        : scout
          ? { dialect: 'scout', text: scout }
          : null;

  const namespaceValue = first(
    alertLabels.namespace,
    alertLabels.kubernetes_namespace,
    alertLabels['k8s.namespace.name'],
    alertLabels.exported_namespace,
    labels['labels.namespace'],
    labels['labels.kubernetes_namespace'],
    labels['labels.k8s.namespace.name']
  );
  const namespace = namespaceValue && isNamespace(namespaceValue) ? namespaceValue : null;

  const run = alertRun(details);
  const serviceLabel = first(alertLabels.service, alertLabels.service_name);
  const catchAllService = serviceLabel && CATCH_ALL.test(serviceLabel) ? serviceLabel : null;
  const lines = [
    first(payload.summary, details.title, details.ruleName, monitor.name) &&
      `Alert: ${first(payload.summary, details.title, details.ruleName, monitor.name)}`,
    condition && `Condition: ${condition}`,
    instance && instance !== condition && `Details: ${instance}`,
    !condition && query && `Query: ${query.text.slice(0, MAX_LINE)}`,
    value && `Value when it fired: ${value}`,
    startsAt && `Started: ${startsAt.toISOString()}`,
    first(alertLabels.owner_team, alertLabels.team) &&
      `Owner team label: ${first(alertLabels.owner_team, alertLabels.team)}`,
    namespace && `Namespace: ${namespace}`,
    run && `Repository: ${run.repository}, run ${run.runId}`,
    // A rule over every service (service=all) names none: the incident's service is only where it was routed.
    catchAllService &&
      `Scope: this alert covers every service (service=${catchAllService}); the incident's service is the integration's default, not necessarily the failing service.`,
  ].filter((line): line is string => Boolean(line));
  return { lines, query, startsAt, namespace, run };
}
