/**
 * Pure normalisation of connector responses into compact summaries a model can read in a few hundred tokens.
 * Nothing here touches the network; adapters parse vendor JSON into these shapes and these functions bound
 * them. Every list has a fixed cap and every free-text field a fixed length.
 */

export interface TimeWindow {
  start: Date;
  end: Date;
}

// Sized so a full summary stays well inside the gateway's tool-output cap, so nothing is cut mid-structure.
export const LIMITS = {
  series: 8,
  samplesPerSeries: 5,
  chartSamplesPerSeries: 120,
  labelsPerSeries: 6,
  labelsPerLogLine: 3,
  labelValueLength: 80,
  logLines: 15,
  logLineLength: 240,
  traces: 3,
  spansPerTrace: 20,
  issues: 10,
  diffFiles: 25,
  patchChars: 3_000,
} as const;

const clip = (value: unknown, max: number): string => {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
export const clipText = clip;

const round = (value: number) =>
  Number.isFinite(value) ? Math.round(value * 1_000) / 1_000 : null;
const iso = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

export const windowView = (window: TimeWindow) => ({
  start: window.start.toISOString(),
  end: window.end.toISOString(),
});

/* ----------------------------------------------------------------------------------------------- metrics */

export interface RawSeries {
  labels: Record<string, unknown>;
  /** [epoch milliseconds, value] */
  points: Array<[number, number]>;
}

export interface MetricsSummary {
  kind: 'metrics';
  query: string;
  window: { start: string; end: string };
  seriesCount: number;
  series: Array<{
    labels: Record<string, string>;
    points: number;
    first: number | null;
    last: number | null;
    min: number | null;
    max: number | null;
    mean: number | null;
    /** The largest absolute change between consecutive samples and when it happened. */
    biggestChange: { at: string | null; delta: number | null } | null;
    samples: Array<{ at: string | null; value: number | null }>;
    /**
     * Denser points for drawing a chart in the person's answer. Removed before the result reaches a model
     * (squire/tools-observability.ts splitChartSamples), so it costs no tokens.
     */
    chartSamples?: Array<{ at: string | null; value: number | null }>;
  }>;
  truncated: boolean;
}

function compactLabels(
  labels: Record<string, unknown>,
  max: number = LIMITS.labelsPerSeries
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(labels)
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .slice(0, max)
      .map(([key, value]) => [clip(key, 60), clip(value, LIMITS.labelValueLength)])
  );
}

/** Evenly spaced picks, always including the first and last point. */
function spread<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  const picks: T[] = [];
  for (let i = 0; i < count; i += 1)
    picks.push(items[Math.round((i * (items.length - 1)) / (count - 1))]);
  return picks;
}

export function summarizeSeries(
  query: string,
  window: TimeWindow,
  raw: readonly RawSeries[]
): MetricsSummary {
  const series = raw.slice(0, LIMITS.series).map(item => {
    const points = item.points.filter(
      ([at, value]) => Number.isFinite(at) && Number.isFinite(value)
    );
    const values = points.map(([, value]) => value);
    let biggest: { at: number; delta: number } | null = null;
    let previous: number | null = null;
    for (const [at, value] of points) {
      const delta = previous === null ? null : value - previous;
      previous = value;
      if (delta !== null && (!biggest || Math.abs(delta) > Math.abs(biggest.delta)))
        biggest = { at, delta };
    }
    return {
      labels: compactLabels(item.labels),
      points: points.length,
      first: values.length ? round(values[0]) : null,
      last: values.length ? round(values[values.length - 1]) : null,
      min: values.length ? round(Math.min(...values)) : null,
      max: values.length ? round(Math.max(...values)) : null,
      mean: values.length ? round(values.reduce((a, b) => a + b, 0) / values.length) : null,
      biggestChange: biggest ? { at: iso(biggest.at), delta: round(biggest.delta) } : null,
      samples: spread(points, LIMITS.samplesPerSeries).map(([at, value]) => ({
        at: iso(at),
        value: round(value),
      })),
      chartSamples: spread(points, LIMITS.chartSamplesPerSeries).map(([at, value]) => ({
        at: iso(at),
        value: round(value),
      })),
    };
  });
  return {
    kind: 'metrics',
    query: clip(query, 500),
    window: windowView(window),
    seriesCount: raw.length,
    series,
    truncated: raw.length > LIMITS.series,
  };
}

/* -------------------------------------------------------------------------------------------------- logs */

export interface RawLogLine {
  /** epoch milliseconds */
  at: number;
  text: unknown;
  labels?: Record<string, unknown>;
}

export interface LogsSummary {
  kind: 'logs';
  query: string;
  window: { start: string; end: string };
  matched: number;
  lines: Array<{ at: string | null; text: string; labels?: Record<string, string> }>;
  truncated: boolean;
}

/** Extract only explicit trace fields from structured JSON logs, before displayed text is clipped. */
function logTraceId(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 8000 || !value.trimStart().startsWith('{'))
    return null;
  try {
    const log: unknown = JSON.parse(value);
    if (!log || typeof log !== 'object' || Array.isArray(log)) return null;
    const field = (key: string) => Reflect.get(log, key);
    const trace = field('trace');
    const candidate =
      field('trace_id') ??
      field('traceId') ??
      field('trace.id') ??
      (trace && typeof trace === 'object' ? Reflect.get(trace, 'id') : null);
    return typeof candidate === 'string' &&
      /^(?:[0-9a-f]{16}|[0-9a-f]{32}|1-[0-9a-f]{8}-[0-9a-f]{24})$/i.test(candidate)
      ? candidate
      : null;
  } catch {
    return null;
  }
}

export function summarizeLogs(
  query: string,
  window: TimeWindow,
  raw: readonly RawLogLine[],
  matched?: number
): LogsSummary {
  const sorted = [...raw].sort((a, b) => b.at - a.at);
  return {
    kind: 'logs',
    query: clip(query, 500),
    window: windowView(window),
    matched: matched ?? raw.length,
    lines: sorted.slice(0, LIMITS.logLines).map(line => ({
      at: iso(line.at),
      text: clip(line.text, LIMITS.logLineLength),
      ...((line.labels && Object.keys(line.labels).length) || logTraceId(line.text)
        ? {
            labels: compactLabels(
              {
                ...(logTraceId(line.text) ? { trace_id: logTraceId(line.text) } : {}),
                ...line.labels,
              },
              LIMITS.labelsPerLogLine
            ),
          }
        : {}),
    })),
    truncated: (matched ?? raw.length) > LIMITS.logLines,
  };
}

/* ------------------------------------------------------------------------------------------------ traces */

export interface RawSpan {
  traceId: string;
  spanId: string;
  parentId?: string | null;
  service: unknown;
  name: unknown;
  /** epoch milliseconds */
  startMs: number;
  durationMs: number;
  error: boolean;
  environment?: unknown;
  revision?: unknown;
  workload?: unknown;
  operationId?: unknown;
}

export interface TracesSummary {
  kind: 'traces';
  /** Search roots are not the failing spans of the matching traces. */
  searchOnly?: boolean;
  window: { start: string; end: string };
  traces: Array<{
    traceId: string;
    environment?: string;
    revision?: string;
    workload?: string;
    operationId?: string;
    rootService: string;
    rootName: string;
    startedAt: string | null;
    durationMs: number | null;
    spanCount: number;
    errorCount: number;
    services: string[];
    /** The span tree, depth-first, failing children before the slowest healthy children, capped. */
    spans: Array<{
      environment?: string;
      revision?: string;
      workload?: string;
      depth: number;
      service: string;
      name: string;
      durationMs: number | null;
      error: boolean;
    }>;
    truncated: boolean;
  }>;
  truncated: boolean;
}

export function summarizeTraces(window: TimeWindow, raw: readonly RawSpan[]): TracesSummary {
  const byTrace = new Map<string, RawSpan[]>();
  for (const span of raw) {
    const list = byTrace.get(span.traceId) ?? [];
    list.push(span);
    byTrace.set(span.traceId, list);
  }
  const traces = [...byTrace.entries()].slice(0, LIMITS.traces).map(([traceId, spans]) => {
    const ids = new Set(spans.map(span => span.spanId));
    const children = new Map<string, RawSpan[]>();
    const roots: RawSpan[] = [];
    for (const span of spans) {
      if (span.parentId && ids.has(span.parentId)) {
        const list = children.get(span.parentId) ?? [];
        list.push(span);
        children.set(span.parentId, list);
      } else roots.push(span);
    }
    const ordered: TracesSummary['traces'][number]['spans'] = [];
    const visit = (span: RawSpan, depth: number) => {
      if (ordered.length >= LIMITS.spansPerTrace || depth > 20) return;
      ordered.push({
        ...(span.environment ? { environment: clip(span.environment, 128) } : {}),
        ...(span.revision ? { revision: clip(span.revision, 128) } : {}),
        ...(span.workload ? { workload: clip(span.workload, 128) } : {}),
        depth,
        service: clip(span.service, 80),
        name: clip(span.name, 120),
        durationMs: round(span.durationMs),
        error: span.error,
      });
      for (const child of [...(children.get(span.spanId) ?? [])].sort(
        (a, b) => Number(b.error) - Number(a.error) || b.durationMs - a.durationMs
      ))
        visit(child, depth + 1);
    };
    roots.sort((a, b) => a.startMs - b.startMs).forEach(root => visit(root, 0));
    const root = roots[0] ?? spans[0];
    const start = Math.min(...spans.map(span => span.startMs));
    const end = Math.max(...spans.map(span => span.startMs + span.durationMs));
    return {
      traceId: clip(traceId, 64),
      ...(root?.environment ? { environment: clip(root.environment, 128) } : {}),
      ...(root?.revision ? { revision: clip(root.revision, 128) } : {}),
      ...(root?.workload ? { workload: clip(root.workload, 128) } : {}),
      ...(root?.operationId ? { operationId: clip(root.operationId, 128) } : {}),
      rootService: clip(root?.service, 80),
      rootName: clip(root?.name, 120),
      startedAt: iso(start),
      durationMs: round(end - start),
      spanCount: spans.length,
      errorCount: spans.filter(span => span.error).length,
      services: [...new Set(spans.map(span => clip(span.service, 80)))].slice(0, 10),
      spans: ordered,
      truncated: spans.length > ordered.length,
    };
  });
  return {
    kind: 'traces',
    window: windowView(window),
    traces,
    truncated: byTrace.size > LIMITS.traces,
  };
}

/* ------------------------------------------------------------------------------------------------ errors */

export interface RawIssue {
  id: unknown;
  title: unknown;
  culprit?: unknown;
  level?: unknown;
  status?: unknown;
  count?: unknown;
  lifetimeCount?: unknown;
  userCount?: unknown;
  firstSeen?: unknown;
  lastSeen?: unknown;
  permalink?: unknown;
}

export interface ErrorsSummary {
  kind: 'errors';
  event?: { id: string; at: string; environment: string | null; release: string | null };
  eventGap?: string;
  query: string;
  window: { start: string; end: string };
  issues: Array<{
    id: string;
    title: string;
    culprit: string;
    level: string;
    status: string;
    events: number | null;
    lifetimeEvents?: number | null;
    usersAffected: number | null;
    firstSeen: string;
    lastSeen: string;
    link: string;
  }>;
  truncated: boolean;
}

const count = (value: unknown) => {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
};

export function summarizeIssues(
  query: string,
  window: TimeWindow,
  raw: readonly RawIssue[]
): ErrorsSummary {
  return {
    kind: 'errors',
    query: clip(query, 300),
    window: windowView(window),
    issues: raw.slice(0, LIMITS.issues).map(issue => ({
      id: clip(issue.id, 64),
      title: clip(issue.title, 200),
      culprit: clip(issue.culprit, 200),
      level: clip(issue.level, 20),
      status: clip(issue.status, 20),
      events: count(issue.count),
      ...(issue.lifetimeCount !== undefined ? { lifetimeEvents: count(issue.lifetimeCount) } : {}),
      usersAffected: count(issue.userCount),
      firstSeen: clip(issue.firstSeen, 40),
      lastSeen: clip(issue.lastSeen, 40),
      link: /^https:\/\//.test(String(issue.permalink ?? '')) ? clip(issue.permalink, 300) : '',
    })),
    truncated: raw.length > LIMITS.issues,
  };
}

/* -------------------------------------------------------------------------------------------------- diff */

export interface RawDiffFile {
  path: unknown;
  status?: unknown;
  additions?: unknown;
  deletions?: unknown;
  patch?: unknown;
}

export interface DiffSummary {
  kind: 'diff';
  provider: 'github' | 'gitlab' | 'azure';
  ref: string;
  title: string;
  url: string;
  filesChanged: number;
  additions: number;
  deletions: number;
  files: Array<{ path: string; status: string; additions: number; deletions: number }>;
  /** Unified patch of the first files, truncated to a fixed length. */
  patch: string;
  truncated: boolean;
}

/** Counts added and removed lines of a unified diff hunk when the API does not report them. */
export function countPatchLines(patch: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) additions += 1;
    else if (line.startsWith('-')) deletions += 1;
  }
  return { additions, deletions };
}

export function summarizeDiff(input: {
  provider: 'github' | 'gitlab' | 'azure';
  ref: string;
  title: unknown;
  url: string;
  files: readonly RawDiffFile[];
  /** The change's real size when the vendor lists only a page of its files. */
  totalFiles?: number;
  totalAdditions?: number;
  totalDeletions?: number;
  /** The vendor has more files than it returned (a full page came back). */
  more?: boolean;
}): DiffSummary {
  const files = input.files.map(file => {
    const patch = typeof file.patch === 'string' ? file.patch : '';
    const counted = countPatchLines(patch);
    return {
      path: clip(file.path, 300),
      status: clip(file.status ?? 'modified', 20),
      additions: count(file.additions) ?? counted.additions,
      deletions: count(file.deletions) ?? counted.deletions,
      patch,
    };
  });
  let patch = '';
  for (const file of files) {
    if (!file.patch || patch.length >= LIMITS.patchChars) continue;
    patch += `--- ${file.path}\n${file.patch}\n`;
  }
  const truncatedPatch = patch.length > LIMITS.patchChars;
  return {
    kind: 'diff',
    provider: input.provider,
    ref: clip(input.ref, 120),
    title: clip(input.title, 200),
    url: clip(input.url, 500),
    filesChanged: input.totalFiles ?? files.length,
    additions: input.totalAdditions ?? files.reduce((sum, file) => sum + file.additions, 0),
    deletions: input.totalDeletions ?? files.reduce((sum, file) => sum + file.deletions, 0),
    files: files.slice(0, LIMITS.diffFiles).map(({ patch: _patch, ...file }) => file),
    patch: truncatedPatch ? `${patch.slice(0, LIMITS.patchChars)}\n… [patch truncated]` : patch,
    truncated:
      truncatedPatch ||
      files.length > LIMITS.diffFiles ||
      Boolean(input.more) ||
      (input.totalFiles ?? 0) > files.length,
  };
}
