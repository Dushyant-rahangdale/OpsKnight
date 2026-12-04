import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod/v4';
import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { checkRateLimit } from '@/lib/rate-limit';
import { maskVolatileText } from '@/lib/alerts/text';
import { CONNECTOR_ADAPTERS, type ConnectorAdapter } from '../connectors/adapters';
import { CONNECTOR_BOUNDS, KIND_LABELS, type ObservabilityKind } from '../connectors/contract';
import { ConnectorError, type ConnectorFetch } from '../connectors/http';
import type { TimeWindow } from '../connectors/normalize';
import { parseChangeUrl, webHostOf } from '../connectors/adapters/git';
import type { ChangeRef } from '../connectors/adapters/types';
import { contextFor, loadConnectionForLane } from '../connectors/service';
import {
  AUTO_INVESTIGATION_LIMITS,
  EVIDENCE_SIGNALS,
  type AlertSource,
  type EvidenceSignal,
} from './contract';
import { alertContext, type AlertContext, type AlertRun } from './alert-context';
import {
  DEFAULT_RECIPES,
  ENTITY_NAME,
  recipeListSchema,
  renderRecipe,
  SELECTOR_NAME,
  selectorSchema,
  SOURCE_CONNECTION_KINDS,
  type Recipe,
  type TelemetrySelector,
} from './recipes';

/**
 * The Telemetry Evidence Pack: fixed recipes run against the telemetry bound to the incident's service, with no
 * model involved. Runs in the intelligence lane only, after paging, bounded in calls (per-connection rate limit,
 * concurrency, the connection's own timeout and 2 MB cap) and in size. What could not be read is reported as a
 * gap, never guessed. The result is stored as the incident's EVIDENCE proactive note.
 */

const text = (max: number) => z.string().max(max);
/** A read's section, its gap, and how long the vendor asked us to wait after a rate limit. */
type RecipeResult = { section: EvidenceSection; gap?: Gap; retryAfterMs?: number };
export const evidenceSectionSchema = z
  .object({
    recipeId: text(40),
    signal: z.enum(EVIDENCE_SIGNALS),
    label: text(120),
    /** null for sections built from OpsKnight's own data (changes, the alert payload). */
    connection: z
      .object({ id: text(64), name: text(64), kind: text(32) })
      .strict()
      .nullable(),
    binding: z.enum(['MANUAL', 'DISCOVERED', 'IMPORTED', 'INFERRED', 'BUILT_IN']),
    status: z.enum(['ok', 'empty', 'error', 'skipped']),
    reason: text(80).optional(),
    metric: z
      .object({
        mean: z.number().nullable(),
        last: z.number().nullable(),
        max: z.number().nullable(),
        baselineMean: z.number().nullable().optional(),
        deltaPct: z.number().nullable().optional(),
        /** Mean before the incident opened, the change since, and that change in pre-onset MAD units. */
        preMean: z.number().nullable().optional(),
        onsetDeltaPct: z.number().nullable().optional(),
        anomalyScore: z.number().nullable().optional(),
      })
      .strict()
      .optional(),
    /** Compact, numeric-first text; log and error text is masked and short. */
    summary: text(AUTO_INVESTIGATION_LIMITS.sectionChars),
    link: text(500).optional(),
    /** PERSONAL for log, error and trace text; INTERNAL for numbers, topology and changes. */
    dataClass: z.enum(['INTERNAL', 'PERSONAL']).optional(),
  })
  .strict();
export type EvidenceSection = z.infer<typeof evidenceSectionSchema>;

export const GAP_REASONS = [
  'NO_BINDING',
  'UNRESOLVED',
  'CONNECTION_DISABLED',
  'NOT_ALLOWED',
  'RATE_LIMITED',
  'ERROR',
  'UNSUPPORTED',
] as const;

export const evidencePackSchema = z
  .object({
    v: z.literal(1),
    generatedAt: z.iso.datetime(),
    window: z.object({ start: z.iso.datetime(), end: z.iso.datetime() }).strict(),
    baselineWindow: z
      .object({ start: z.iso.datetime(), end: z.iso.datetime() })
      .strict()
      .nullable(),
    /** When the incident opened, so the brief can place every change and metric move against it. */
    openedAt: z.iso.datetime().optional(),
    resolution: z
      .object({
        service: text(128).nullable(),
        env: text(128).nullable(),
        entity: text(512).nullable(),
        source: text(32).nullable(),
      })
      .strict(),
    sections: z.array(evidenceSectionSchema).max(40),
    missing: z.array(z.object({ reason: z.enum(GAP_REASONS), detail: text(200) }).strict()).max(40),
    /** Hash of the numeric evidence: two packs with the same digest say the same thing. */
    digest: text(64),
  })
  .strict();
export type EvidencePack = z.infer<typeof evidencePackSchema>;

export interface EvidenceRequest {
  incidentId: string;
  serviceId: string;
  teamId: string | null;
  openedAt: Date;
  now: Date;
  resolution: {
    service: string | null;
    env: string | null;
    entity: string | null;
    source: AlertSource | null;
    /** Other names the service may go by (catalog alias, OpsKnight service slug), tried when a read finds nothing. */
    alternates?: readonly string[];
    /** The alert's own job/instance label matchers (filled from the lead alert when not given). */
    matchers?: string | null;
  };
  options: { signals: readonly EvidenceSignal[]; lookbackMinutes: number; baseline: boolean };
  /** The lead alert's stored payload (Uptime Kuma checks read their state from it, no network). */
  leadAlert?: { payload: unknown; labels?: unknown } | null;
  signal?: AbortSignal;
  /** Unreviewed suggestions at or above this confidence are used (workspace setting). */
  autoUseSuggestionsAbove?: number;
}

export interface EvidenceDependencies {
  fetch?: ConnectorFetch;
  adapters?: Readonly<Partial<Record<ObservabilityKind, ConnectorAdapter>>>;
  /** Per-connection admission; defaults to the shared limiter (30 reads a minute per connection). */
  admit?: (connectionId: string) => Promise<boolean>;
}

/** Reads per connection per minute across every incident and instance (Datadog spans: 50/min per org). */
export const CONNECTION_READS_PER_MINUTE = 30;
const CONCURRENCY = 4;
/** Connections read per incident: every one a typical workspace has, bounded for a storm. */
const MAX_BINDINGS = 12;
const BASELINE_OFFSET_MS = 7 * 24 * 3_600_000;
const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 500;

// In process: one read in flight per key (singleflight). Across instances: TelemetryReadCache rows, so incidents on
// one service handled by different lane workers still read a vendor once per minute bucket.
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
const cacheId = (key: string) => createHash('sha256').update(key).digest('hex');

async function sharedRead<T>(key: string, load: () => Promise<T>): Promise<T> {
  const id = cacheId(key);
  const hit = await prisma.telemetryReadCache
    .findFirst({ where: { key: id, expiresAt: { gt: new Date() } }, select: { value: true } })
    .catch(() => null);
  if (hit) return hit.value as T;
  const value = await load();
  const expiresAt = new Date(Date.now() + CACHE_TTL_MS);
  await prisma.telemetryReadCache
    .upsert({
      where: { key: id },
      create: { key: id, value: value as Prisma.InputJsonValue, expiresAt },
      update: { value: value as Prisma.InputJsonValue, expiresAt },
    })
    .catch(() => undefined);
  return value;
}

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.value as Promise<T>;
  if (cache.size >= CACHE_MAX)
    for (const [entry, value] of cache) if (now - value.at >= CACHE_TTL_MS) cache.delete(entry);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  const value = sharedRead(key, load);
  cache.set(key, { at: now, value });
  // A failed read is not cached: the next incident tries again.
  value.catch(() => cache.delete(key));
  return value;
}

/** Tests only. */
export async function resetEvidenceCache(): Promise<void> {
  cache.clear();
  await prisma.telemetryReadCache.deleteMany().catch(() => undefined);
}

const backoffKey = (connectionId: string) => `telemetry:${connectionId}`;
/** A vendor said slow down (429) or did not answer: every instance leaves it alone for a while. */
const BACKOFF_MS = { rateLimited: 60_000, failing: 120_000 } as const;

const bucket = (at: Date) => Math.floor(at.getTime() / 60_000);
const round = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? Number(value.toPrecision(4)) : null;
const num = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const clip = (value: unknown, max: number) =>
  (typeof value === 'string' ? value : JSON.stringify(value ?? ''))
    .replace(/\s+/g, ' ')
    .slice(0, max);

interface Binding {
  id: string | null;
  connectionId: string;
  connectionName?: string;
  connectionKind?: string;
  source: EvidenceSection['binding'];
  selector: TelemetrySelector;
  recipes: Recipe[] | null;
  /** Set by a retry: the Prometheus label that names the service (default service_name). */
  serviceLabel?: 'job';
}

/** Explicit bindings first (exact environment before "any"), then every other connection the team may use. */
async function resolveBindings(request: EvidenceRequest): Promise<Binding[]> {
  const rows = await prisma.telemetryBinding.findMany({
    where: {
      serviceId: request.serviceId,
      enabled: true,
      environment: { in: request.resolution.env ? [request.resolution.env, ''] : [''] },
      // A discovered binding is a suggestion until someone reviews it, unless confident enough to auto-use.
      OR: [
        { source: { not: 'DISCOVERED' } },
        { reviewedAt: { not: null } },
        ...(request.autoUseSuggestionsAbove !== undefined
          ? [{ confidence: { gte: request.autoUseSuggestionsAbove } }]
          : []),
      ],
    },
    orderBy: [{ environment: 'desc' }, { createdAt: 'asc' }],
    take: MAX_BINDINGS * 2,
    select: {
      id: true,
      connectionId: true,
      source: true,
      selector: true,
      recipes: true,
      environment: true,
      connection: { select: { name: true, kind: true } },
    },
  });
  const seen = new Set<string>();
  const explicit: Binding[] = [];
  for (const row of rows) {
    if (seen.has(row.connectionId)) continue;
    seen.add(row.connectionId);
    const selector = selectorSchema.safeParse(row.selector);
    const recipes = row.recipes ? recipeListSchema.safeParse(row.recipes) : null;
    explicit.push({
      id: row.id,
      connectionId: row.connectionId,
      connectionName: row.connection?.name,
      connectionKind: row.connection?.kind,
      source: row.source as Binding['source'],
      selector: selector.success ? selector.data : {},
      recipes: recipes?.success ? recipes.data : null,
    });
  }
  // Every other enabled connection this incident's team may use is read too (bindings only override how one
  // connection is queried, they never switch the rest off): the alert's own tool first, then by name.
  const preferred = new Set<string>(
    request.resolution.source ? (SOURCE_CONNECTION_KINDS[request.resolution.source] ?? []) : []
  );
  const others = await prisma.observabilityConnection.findMany({
    where: {
      enabled: true,
      id: { notIn: [...seen] },
      OR: [
        { allowedTeamIds: { isEmpty: true } },
        ...(request.teamId ? [{ allowedTeamIds: { has: request.teamId } }] : []),
      ],
    },
    orderBy: { name: 'asc' },
    // Enough to sort the alert's own tool first before the per-incident cap.
    take: 100,
    select: { id: true, name: true, kind: true },
  });
  const inferred = others
    .sort((a, b) => Number(preferred.has(b.kind)) - Number(preferred.has(a.kind)))
    .map(row => ({
      id: null,
      connectionId: row.id,
      connectionName: row.name,
      connectionKind: row.kind,
      source: 'INFERRED' as const,
      selector: {},
      recipes: null,
    }));
  return [...explicit, ...inferred].slice(0, MAX_BINDINGS);
}

type Gap = EvidencePack['missing'][number];

interface MetricStats {
  mean: number | null;
  last: number | null;
  max: number | null;
  series: number;
  preMean: number | null;
  onsetDeltaPct: number | null;
  anomalyScore: number | null;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  // eslint-disable-next-line security/detect-object-injection -- numeric indexes within the sorted array
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * One metric read reduced to numbers. With raw points (adapters that expose `series`), it also compares the
 * minutes before the incident opened with the minutes since (onset delta) and scores the change against the
 * pre-onset spread (median absolute deviation, as metric-anomaly does): an anomaly score above ~3 is unusual.
 */
export async function readMetric(
  adapter: ConnectorAdapter,
  context: ReturnType<typeof contextFor>,
  query: string,
  window: TimeWindow,
  cacheKey: string,
  openedAt: Date
): Promise<MetricStats | null> {
  if (adapter.series) {
    const raw = await cached(`${cacheKey}|raw`, () => adapter.series!(context, { query, window }));
    const series = raw.slice(0, 8).filter(entry => entry.points.length);
    if (!series.length) return null;
    const points = series.flatMap(entry => entry.points);
    const values = points.map(([, value]) => value);
    const means = series.map(
      entry => entry.points.reduce((sum, [, v]) => sum + v, 0) / entry.points.length
    );
    const onset = openedAt.getTime();
    const pre = points.filter(([at]) => at < onset).map(([, value]) => value);
    const post = points.filter(([at]) => at >= onset).map(([, value]) => value);
    const preMean = pre.length ? pre.reduce((a, b) => a + b, 0) / pre.length : null;
    const postMean = post.length ? post.reduce((a, b) => a + b, 0) / post.length : null;
    let anomalyScore: number | null = null;
    if (pre.length >= 3 && postMean !== null) {
      const center = median(pre);
      const mad = median(pre.map(value => Math.abs(value - center))) * 1.4826;
      anomalyScore = mad > 0 ? round((postMean - center) / mad) : null;
    }
    const firstPoints = series[0].points;
    return {
      mean: round(means.reduce((a, b) => a + b, 0) / means.length),
      last: round(firstPoints[firstPoints.length - 1]?.[1]),
      max: round(Math.max(...values)),
      series: series.length,
      preMean: round(preMean),
      onsetDeltaPct:
        preMean !== null && postMean !== null && preMean !== 0
          ? round(((postMean - preMean) / Math.abs(preMean)) * 100)
          : null,
      anomalyScore,
    };
  }
  const summary = await cached(cacheKey, () => adapter.metrics!(context, { query, window }));
  if (!summary.series.length) return null;
  const max = Math.max(...summary.series.map(s => s.max ?? Number.NEGATIVE_INFINITY));
  return {
    mean: round(summary.series.reduce((sum, s) => sum + (s.mean ?? 0), 0) / summary.series.length),
    last: round(summary.series[0]?.last),
    max: Number.isFinite(max) ? round(max) : null,
    series: summary.series.length,
    preMean: null,
    onsetDeltaPct: null,
    anomalyScore: null,
  };
}

/** Where a person can see the same data in the vendor's own UI (only for an http(s) address). */
export function deepLink(
  connection: { kind: ObservabilityKind; baseUrl: string; org: string | null },
  recipe: Recipe,
  query: string,
  service: string | null
): string | undefined {
  let base: URL;
  try {
    base = new URL(connection.baseUrl);
  } catch {
    return undefined;
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return undefined;
  const root = base.origin;
  const q = encodeURIComponent(query);
  switch (connection.kind) {
    case 'DATADOG': {
      // US1/EU/Gov: api.X -> app.X. US3/US5/AP1/AP2 serve their UI at the site host itself (us3.datadoghq.com).
      const app = /^https?:\/\/api\.(us3|us5|ap1|ap2)\./.test(root)
        ? root.replace('://api.', '://')
        : root.replace('://api.', '://app.');
      if (recipe.capability === 'logs') return `${app}/logs?query=${q}`;
      if (recipe.capability === 'traces') return `${app}/apm/traces?query=${q}`;
      return service
        ? `${app}/apm/services/${encodeURIComponent(service)}`
        : `${app}/metric/explorer`;
    }
    case 'PROMETHEUS':
      return `${root}/graph?g0.expr=${q}&g0.tab=0`;
    case 'GRAFANA':
      return `${root}/explore`;
    // Loki and Tempo are APIs without a UI: an /explore link there is dead.
    case 'LOKI':
    case 'TEMPO':
      return undefined;
    case 'SENTRY':
      return connection.org
        ? `${root}/organizations/${encodeURIComponent(connection.org)}/issues/?query=${q}`
        : undefined;
    case 'NEW_RELIC':
      return base.hostname.includes('.eu.')
        ? 'https://one.eu.newrelic.com/data-exploration'
        : 'https://one.newrelic.com/data-exploration';
    default:
      return undefined;
  }
}

/** Log lines and error text can name people; metrics, KPIs, topology and changes are operational data. */
const KIND_PROVIDER = { GITHUB: 'github', GITLAB: 'gitlab', AZURE_DEVOPS: 'azure' } as const;

const SECTION_DATA_CLASS = (capability: string) =>
  capability === 'logs' ||
  capability === 'errors' ||
  capability === 'traces' ||
  capability === 'mcp'
    ? ('PERSONAL' as const)
    : ('INTERNAL' as const);

/** One CI run: its outcome and, for each failed job, the failed steps and the last log line (masked). */
export function runSection(
  repository: string,
  result: Awaited<ReturnType<NonNullable<ConnectorAdapter['pipelines']>>>
): Pick<EvidenceSection, 'status' | 'summary' | 'dataClass' | 'link'> {
  const run = result.runs[0];
  if (!run) return { status: 'empty', summary: `${clip(repository, 80)}: the run was not found.` };
  const jobs = (result.failedJobs ?? []).slice(0, 3).map(job => {
    const tail = job.logTail.trim().split('\n').filter(Boolean).at(-1);
    return `${clip(job.name, 60)} ${clip(job.conclusion, 20)}${
      job.failedSteps.length
        ? ` at ${job.failedSteps
            .slice(0, 2)
            .map(step => clip(step, 50))
            .join(', ')}`
        : ''
    }${tail ? ` (last line: ${maskVolatileText(tail).slice(0, 160)})` : ''}`;
  });
  const started = run.startedAt ? Date.parse(run.startedAt) : NaN;
  const ended = run.updatedAt ? Date.parse(run.updatedAt) : NaN;
  const minutes =
    Number.isFinite(started) && Number.isFinite(ended)
      ? Math.round((ended - started) / 60_000)
      : null;
  return {
    status: 'ok',
    // A failed job's last log line is log text.
    ...(jobs.length ? { dataClass: 'PERSONAL' as const } : {}),
    ...(run.url ? { link: run.url.slice(0, 500) } : {}),
    summary: [
      `${clip(repository, 80)}: ${clip(run.name, 60)} on ${clip(run.branch, 40)} (${clip(run.event, 20)}) at ${clip(run.sha, 12)}, ${clip(run.conclusion ?? run.status, 20)}${minutes !== null ? ` after ${minutes} min` : ''}.`,
      jobs.length ? `Failed jobs: ${jobs.join('; ')}.` : 'No failed jobs reported.',
    ]
      .join('\n')
      .slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
  };
}

const KPI_LABELS: ReadonlyArray<[string, string, string]> = [
  ['error_pct', 'error rate', '%'],
  ['p95_ms', 'p95', ' ms'],
  ['p99_ms', 'p99', ' ms'],
  ['p50_ms', 'p50', ' ms'],
  ['avg_ms', 'avg', ' ms'],
  ['max_ms', 'max', ' ms'],
];

/** APM KPIs in words, each against the same window a week earlier; error rate drives the ranking. */
export function kpiSection(
  now: Record<string, unknown>,
  before?: Record<string, unknown>
): Pick<EvidenceSection, 'status' | 'summary' | 'metric'> {
  const compare = (key: string, unit: string) => {
    const value = num(Reflect.get(now, key));
    if (value === null) return null;
    const old = before ? num(Reflect.get(before, key)) : null;
    const delta = old !== null && old !== 0 ? round(((value - old) / Math.abs(old)) * 100) : null;
    return `${round(value)}${unit}${old !== null ? ` (week ago ${round(old)}${unit}${delta !== null ? `, ${delta >= 0 ? '+' : ''}${delta}%` : ''})` : ''}`;
  };
  const parts: string[] = [];
  const spans = num(now.spans);
  const errors = num(now.errors);
  if (spans !== null)
    parts.push(
      `${round(spans)} spans${before && num(before.spans) !== null ? ` (week ago ${round(num(before.spans))})` : ''}`
    );
  if (errors !== null) parts.push(`${round(errors)} errors`);
  for (const [key, label, unit] of KPI_LABELS) {
    const text = compare(key, unit);
    if (text) parts.push(`${label} ${text}`);
  }
  const rate = num(now.error_pct);
  const oldRate = before ? num(before.error_pct) : null;
  return {
    status: 'ok',
    summary: `${parts.join(', ')}.`.slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
    ...(rate !== null
      ? {
          metric: {
            mean: rate,
            last: null,
            max: null,
            baselineMean: oldRate,
            deltaPct:
              oldRate !== null && oldRate !== 0
                ? round(((rate - oldRate) / Math.abs(oldRate)) * 100)
                : null,
          },
        }
      : {}),
  };
}

/** Rollouts, then the pods that are restarting or not ready and why, then warning events. */
export function kubernetesText(
  namespace: string,
  result: Awaited<ReturnType<NonNullable<ConnectorAdapter['kubernetes']>>>
): string {
  const unhealthy = result.workloads.filter(
    workload => workload.rollout !== 'complete' || workload.ready < workload.desired
  );
  const pods = result.pods.filter(pod => pod.restarts > 0 || !pod.ready).slice(0, 4);
  const warnings = result.events.filter(event => event.type !== 'Normal').slice(0, 3);
  return [
    `${clip(namespace, 63)}: ${result.workloads.length} workloads, ${unhealthy.length} not healthy${
      unhealthy.length
        ? ` (${unhealthy
            .slice(0, 4)
            .map(w => `${clip(w.name, 40)} ${w.ready}/${w.desired} ${w.rollout}`)
            .join('; ')})`
        : ''
    }.`,
    pods.length
      ? `Pods: ${pods
          .map(
            pod =>
              `${clip(pod.name, 50)} ${pod.restarts} restarts${pod.reason ? `, ${clip(pod.reason, 30)}` : ''}${pod.lastTermination ? `, last exit ${clip(pod.lastTermination, 30)}` : ''}${pod.ready ? '' : ', not ready'}`
          )
          .join('; ')}.`
      : '',
    warnings.length
      ? `Warning events: ${warnings
          .map(
            event =>
              `${clip(event.reason, 30)} ×${event.count} on ${clip(event.object, 50)}${event.at ? ` (last ${event.at.slice(0, 16)}Z)` : ''}: ${maskVolatileText(event.message).slice(0, 100)}`
          )
          .join('; ')}.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

async function runRecipe(
  recipe: Recipe,
  binding: Binding,
  connection: Awaited<ReturnType<typeof loadConnectionForLane>> & object,
  request: EvidenceRequest,
  windows: { current: TimeWindow; baseline: TimeWindow | null },
  deps: EvidenceDependencies,
  broken: Set<string>,
  code: CodeContext = { refs: [], repositories: [], namespaces: [] }
): Promise<RecipeResult> {
  const kind = connection.connection.kind;
  // eslint-disable-next-line security/detect-object-injection -- kind is a member of the closed union
  const adapter = (deps.adapters ?? CONNECTOR_ADAPTERS)[kind];
  // eslint-disable-next-line security/detect-object-injection -- kind is a member of the closed union
  const kindLabel = KIND_LABELS[kind] ?? kind;
  const base = {
    recipeId: recipe.id,
    signal: recipe.signal,
    label: `${recipe.label} (${kindLabel})`.slice(0, 120),
    connection: {
      id: connection.connection.id,
      name: connection.connection.name.slice(0, 64),
      kind,
    },
    binding: binding.source,
    dataClass: SECTION_DATA_CLASS(recipe.capability),
  };
  const skipped = (reason: string, gapReason: Gap['reason'], detail: string) => ({
    section: { ...base, status: 'skipped' as const, reason, summary: detail.slice(0, 200) },
    gap: { reason: gapReason, detail: `${base.label}: ${detail}`.slice(0, 200) },
  });
  if (broken.has(connection.connection.id))
    return skipped('CONNECTION_FAILING', 'ERROR', 'skipped after an earlier read failed');
  // Alert-supplied names reach vendor queries: anything a selector could not hold is treated as missing.
  const named = (value: string | null | undefined, pattern: RegExp) =>
    value && pattern.test(value) ? value : null;
  const vars = {
    service: named(binding.selector.service ?? request.resolution.service, SELECTOR_NAME),
    env: named(binding.selector.env ?? request.resolution.env, SELECTOR_NAME),
    matchers: binding.selector.matchers ?? null,
    entity: named(binding.selector.entity ?? request.resolution.entity, ENTITY_NAME),
    alertMatchers: request.resolution.matchers ?? null,
    serviceLabel: binding.serviceLabel,
  };
  let query = '';
  // A rollout in the window names its namespace: better than guessing it from the environment.
  // A rollout of this service names its namespace: better than guessing from the environment (a binding's own
  // recipes always win).
  if (recipe.capability === 'kubernetes' && !binding.recipes && code.namespaces.length)
    query = code.namespaces[0]!;
  else if (recipe.query) {
    const rendered = renderRecipe(recipe.query, vars);
    if ('missing' in rendered)
      return skipped('UNRESOLVED', 'UNRESOLVED', `needs a ${rendered.missing} value`);
    query = rendered.query;
  } else if (recipe.capability === 'errors' && vars.env) {
    query = `environment:${vars.env}`;
  }
  const admitted = deps.admit
    ? await deps.admit(connection.connection.id)
    : (
        await checkRateLimit(
          `telemetry:connection:${connection.connection.id}`,
          CONNECTION_READS_PER_MINUTE,
          60_000
        )
      ).allowed;
  if (!admitted)
    return skipped('RATE_LIMITED', 'RATE_LIMITED', 'read limit reached for this minute');
  const context = contextFor(connection.connection, { fetch: deps.fetch, signal: request.signal });
  const link = deepLink(connection.connection, recipe, query, vars.service);
  if (link) Object.assign(base, { link });
  const key = (window: TimeWindow) =>
    [
      connection.connection.id,
      recipe.capability,
      recipe.view ?? '',
      query,
      vars.service ?? '',
      bucket(window.start),
      bucket(window.end),
    ].join('|');
  try {
    switch (recipe.capability) {
      case 'metrics': {
        if (!adapter?.metrics) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no metrics read');
        const read = (window: TimeWindow) =>
          readMetric(adapter, context, query, window, key(window), request.openedAt);
        const current = await read(windows.current);
        if (!current)
          return { section: { ...base, status: 'empty', summary: 'No data in the window.' } };
        let baselineMean: number | null = null;
        if (recipe.baseline && windows.baseline)
          baselineMean = (await read(windows.baseline).catch(() => null))?.mean ?? null;
        const { mean, last, max, preMean, onsetDeltaPct, anomalyScore } = current;
        const deltaPct =
          baselineMean !== null && mean !== null && baselineMean !== 0
            ? round(((mean - baselineMean) / Math.abs(baselineMean)) * 100)
            : null;
        const parts = [`mean ${mean ?? 'n/a'}`, `last ${last ?? 'n/a'}`, `max ${max ?? 'n/a'}`];
        if (baselineMean !== null)
          parts.push(
            `a week ago ${baselineMean}${deltaPct !== null ? ` (${deltaPct >= 0 ? '+' : ''}${deltaPct}%)` : ''}`
          );
        if (onsetDeltaPct !== null)
          parts.push(`since onset ${onsetDeltaPct >= 0 ? '+' : ''}${onsetDeltaPct}% vs before`);
        if (anomalyScore !== null) parts.push(`anomaly score ${anomalyScore}`);
        return {
          section: {
            ...base,
            status: 'ok',
            metric: {
              mean,
              last,
              max,
              baselineMean,
              deltaPct,
              preMean,
              onsetDeltaPct,
              anomalyScore,
            },
            summary: `${parts.join(', ')}; ${current.series} series.`,
          },
        };
      }
      case 'logs': {
        if (!adapter?.logs) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no logs read');
        const logs = await cached(key(windows.current), () =>
          adapter.logs!(context, { query, window: windows.current, limit: 50 })
        );
        if (!logs.matched)
          return { section: { ...base, status: 'empty', summary: 'No matching log lines.' } };
        // Grouped by masked template: numbers, ids and hosts collapse, so the pack holds shapes, not records.
        const templates = new Map<string, number>();
        for (const line of logs.lines) {
          const template = maskVolatileText(line.text).slice(0, 140);
          templates.set(template, (templates.get(template) ?? 0) + 1);
        }
        const top = [...templates.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
        return {
          section: {
            ...base,
            status: 'ok',
            summary: [
              `${logs.matched}${logs.truncated ? '+' : ''} matching lines.`,
              ...top.map(([template, count]) => `${count}× ${template}`),
            ]
              .join('\n')
              .slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
          },
        };
      }
      case 'traces': {
        if (!adapter?.traces) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no traces read');
        const traces = await cached(key(windows.current), () =>
          adapter.traces!(context, { query, window: windows.current })
        );
        if (!traces.traces.length)
          return { section: { ...base, status: 'empty', summary: 'No matching traces.' } };
        const errors = traces.traces.reduce((sum, trace) => sum + trace.errorCount, 0);
        const slowest = [...traces.traces].sort(
          (a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0)
        )[0];
        const services = [...new Set(traces.traces.flatMap(trace => trace.services))].slice(0, 6);
        return {
          section: {
            ...base,
            status: 'ok',
            summary: [
              `${traces.traces.length} traces, ${errors} error spans.`,
              slowest
                ? `Slowest: ${clip(slowest.rootService, 60)} ${clip(slowest.rootName, 80)} ${round(slowest.durationMs)} ms.`
                : '',
              services.length ? `Services: ${services.map(s => clip(s, 40)).join(', ')}.` : '',
            ]
              .filter(Boolean)
              .join(' '),
          },
        };
      }
      case 'errors': {
        if (!adapter?.errors) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no error read');
        const issues = await cached(key(windows.current), () =>
          adapter.errors!(context, { query, window: windows.current })
        );
        if (!issues.issues.length)
          return {
            section: { ...base, status: 'empty', summary: 'No issues seen in the window.' },
          };
        return {
          section: {
            ...base,
            status: 'ok',
            summary: [
              `${issues.issues.length}${issues.truncated ? '+' : ''} issues seen.`,
              ...issues.issues
                .slice(0, 3)
                .map(
                  issue =>
                    `${issue.events ?? '?'} events: ${maskVolatileText(issue.title).slice(0, 120)}${issue.status === 'regressed' ? ' (regressed)' : ''}`
                ),
            ].join('\n'),
          },
        };
      }
      case 'apm': {
        if (!adapter?.apm) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no APM read');
        if (!vars.service) return skipped('UNRESOLVED', 'UNRESOLVED', 'needs a service value');
        const view = recipe.view ?? 'kpis';
        const result = await cached(key(windows.current), () =>
          adapter.apm!(context, { view, service: vars.service!, window: windows.current })
        );
        if (view === 'kpis') {
          const summary = (result.summary ?? {}) as Record<string, unknown>;
          // Zero spans is "nothing recorded under this name", not a healthy service.
          if (
            !Object.values(summary).some(value => num(value) !== null) ||
            num(summary.spans) === 0
          )
            return {
              section: {
                ...base,
                status: 'empty',
                summary: `No spans recorded for ${clip(vars.service, 60)} in the window.`,
              },
            };
          const before = windows.baseline
            ? ((
                await cached(key(windows.baseline), () =>
                  adapter.apm!(context, {
                    view,
                    service: vars.service!,
                    window: windows.baseline!,
                  })
                ).catch(() => null)
              )?.summary as Record<string, unknown> | undefined)
            : undefined;
          return { section: { ...base, ...kpiSection(summary, before) } };
        }
        const dependencies = Array.isArray(result.dependencies)
          ? (result.dependencies as Array<Record<string, unknown>>)
          : [];
        return {
          section: {
            ...base,
            status: dependencies.length ? 'ok' : 'empty',
            summary: dependencies.length
              ? `${num(result.total) ?? dependencies.length} edges: ${dependencies
                  .slice(0, 6)
                  .map(edge => `${clip(edge.source, 40)} → ${clip(edge.target, 40)}`)
                  .join('; ')}.`
              : 'No dependencies recorded.',
          },
        };
      }
      case 'releases': {
        if (!adapter?.releases) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no release read');
        const result = await cached(key(windows.current), () =>
          adapter.releases!(context, { window: windows.current })
        );
        const releases = Array.isArray(result.releases)
          ? (result.releases as Array<Record<string, unknown>>)
          : [];
        return {
          section: {
            ...base,
            status: releases.length ? 'ok' : 'empty',
            summary: releases.length
              ? releases
                  .slice(0, 5)
                  .map(
                    release =>
                      `${clip(release.version, 60)} at ${clip(release.at, 30)}${num(release.newIssues) ? `, ${num(release.newIssues)} new issues` : ''}`
                  )
                  .join('\n')
              : 'No releases in the window.',
          },
        };
      }
      case 'diff': {
        if (!adapter?.diff) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no diff read');
        const provider = KIND_PROVIDER[kind as keyof typeof KIND_PROVIDER];
        const refs = code.refs.filter(
          ref =>
            ref.provider === provider &&
            (kind === 'AZURE_DEVOPS'
              ? ref.url.startsWith(`${connection.connection.baseUrl.replace(/\/+$/, '')}/`)
              : webHostOf(kind as 'GITHUB' | 'GITLAB', connection.connection.baseUrl) ===
                ref.host) &&
            repositoryAllowed(connection.connection.org, ref.repository)
        );
        if (!refs.length)
          return {
            section: {
              ...base,
              status: 'empty',
              summary: 'No commit or pull request in the window points at this connection.',
            },
          };
        let failure: unknown;
        const diffs = await Promise.all(
          refs.map(ref =>
            cached(`${connection.connection.id}|diff|${ref.url}`, () =>
              adapter.diff!(context, ref)
            ).catch((error: unknown) => {
              failure ??= error;
              return null;
            })
          )
        );
        const read = diffs.filter((diff): diff is NonNullable<typeof diff> => diff !== null);
        // Nothing read: surface the backend's own failure (status, 404, rate limit), not a status-less error.
        if (!read.length)
          throw failure instanceof ConnectorError
            ? failure
            : new ConnectorError('HTTP_ERROR', 'The diff could not be read');
        Object.assign(base, { link: read[0]!.url.slice(0, 500) });
        return {
          section: {
            ...base,
            status: 'ok',
            // File paths and line counts only: the patch text never leaves OpsKnight in the pack.
            summary: read
              .map(
                diff =>
                  `${clip(diff.title, 90)} (${clip(diff.ref, 20)}): ${diff.filesChanged} files, +${diff.additions} −${diff.deletions}; ${diff.files
                    .slice()
                    .sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions))
                    .slice(0, 4)
                    .map(file => clip(file.path, 60))
                    .join(', ')}`
              )
              .join('\n'),
          },
        };
      }
      case 'pipelines': {
        if (!adapter?.pipelines) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no pipeline read');
        const provider = kind === 'GITLAB_CI' ? 'gitlab' : 'github';
        const host = webHostOf(
          kind === 'GITLAB_CI' ? 'GITLAB' : 'GITHUB',
          connection.connection.baseUrl
        );
        const own = code.alertRun;
        // A CI alert names the run that failed: read that run and its failed jobs first.
        if (
          own &&
          own.provider === provider &&
          own.host === host &&
          repositoryAllowed(connection.connection.org, own.repository)
        ) {
          const result = await cached(
            `${connection.connection.id}|run|${own.repository}|${own.runId}`,
            () => adapter.pipelines!(context, { repository: own.repository, runId: own.runId })
          );
          return { section: { ...base, ...runSection(own.repository, result) } };
        }
        const repositories = code.repositories.filter(
          repo =>
            repo.provider === provider &&
            repo.host === host &&
            repositoryAllowed(connection.connection.org, repo.repository)
        );
        if (!repositories.length)
          return {
            section: {
              ...base,
              status: 'empty',
              summary: 'No repository is linked to a change in the window.',
            },
          };
        const lines: string[] = [];
        for (const repo of repositories.slice(0, 2)) {
          // One repository this connection cannot read must not hide the others.
          const result = await cached(
            `${connection.connection.id}|pipelines|${repo.repository}|${bucket(windows.current.end)}`,
            () => adapter.pipelines!(context, { repository: repo.repository })
          ).catch((error: unknown) => error as Error);
          if (result instanceof Error) {
            const code =
              result instanceof ConnectorError
                ? ` (${result.status ? `HTTP ${result.status}` : result.code})`
                : '';
            lines.push(
              `${clip(repo.repository, 80)}: could not be read with this connection${code}`
            );
            continue;
          }
          const inWindow = result.runs.filter(run => {
            const at = run.startedAt ? Date.parse(run.startedAt) : NaN;
            return (
              Number.isFinite(at) &&
              at >= windows.current.start.getTime() &&
              at <= windows.current.end.getTime()
            );
          });
          const failed = inWindow.filter(run =>
            ['failure', 'failed', 'timed_out', 'cancelled', 'canceled'].includes(
              String(run.conclusion ?? run.status).toLowerCase()
            )
          );
          lines.push(
            `${clip(repo.repository, 80)}: ${inWindow.length} runs in the window, ${failed.length} failed${
              failed.length
                ? ` (${failed
                    .slice(0, 3)
                    .map(run => `${clip(run.name, 40)} on ${clip(run.branch, 30)}`)
                    .join('; ')})`
                : ''
            }`
          );
        }
        return { section: { ...base, status: 'ok', summary: lines.join('\n') } };
      }
      case 'deployments': {
        if (!adapter?.deployments)
          return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no deployment read');
        const app = await cached(key(windows.current), () =>
          adapter.deployments!(context, { app: query })
        );
        const field = (group: unknown, name: string) =>
          group && typeof group === 'object' ? Reflect.get(group, name) : undefined;
        const sync = clip(field(app.sync, 'status') ?? 'unknown', 30);
        const health = clip(field(app.health, 'status') ?? 'unknown', 30);
        const revision = field(app.sync, 'revision');
        const last = app.lastOperation;
        return {
          section: {
            ...base,
            status: 'ok',
            summary: `${clip(query, 60)}: sync ${sync}, health ${health}${typeof revision === 'string' ? `, revision ${revision.slice(0, 12)}` : ''}${last ? `; last sync ${clip(field(last, 'phase'), 20)} at ${clip(field(last, 'finishedAt') ?? field(last, 'startedAt'), 30)}` : ''}`,
          },
        };
      }
      case 'kubernetes': {
        if (!adapter?.kubernetes) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no workload read');
        if (!isNamespace(query))
          return skipped('UNRESOLVED', 'UNRESOLVED', 'needs a Kubernetes namespace');
        const result = await cached(key(windows.current), () =>
          adapter.kubernetes!(context, { namespace: query })
        );
        return {
          section: {
            ...base,
            status: result.workloads.length || result.pods.length ? 'ok' : 'empty',
            summary: (result.workloads.length || result.pods.length
              ? kubernetesText(query, result)
              : `No workloads in namespace ${clip(query, 63)}.`
            ).slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
          },
        };
      }
      case 'mcp': {
        if (!adapter?.mcp) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'not an MCP connection');
        if (!/^[A-Za-z0-9_.-]{1,64}$/.test(query))
          return skipped('UNSUPPORTED', 'UNSUPPORTED', 'not a valid tool name');
        const entries: Array<[string, unknown]> = [];
        for (const [name, value] of Object.entries(recipe.arguments ?? {})) {
          if (typeof value !== 'string') {
            entries.push([name, value]);
            continue;
          }
          const rendered = renderRecipe(value, vars);
          if ('missing' in rendered)
            return skipped('UNRESOLVED', 'UNRESOLVED', `needs a ${rendered.missing} value`);
          entries.push([name, rendered.query]);
        }
        const args: Record<string, unknown> = Object.fromEntries(entries);
        const result = await cached(`${key(windows.current)}|${JSON.stringify(args)}`, () =>
          adapter.mcp!(context, { tool: query, arguments: args })
        );
        const text = typeof result.text === 'string' ? result.text : JSON.stringify(result);
        // The tool ran but reported an error: a failed read, with the tool's own words.
        if (result.isError)
          return {
            section: {
              ...base,
              status: 'error',
              reason: 'TOOL_ERROR',
              summary: `The tool reported an error: ${maskVolatileText(text)}`.slice(
                0,
                AUTO_INVESTIGATION_LIMITS.sectionChars
              ),
            },
            gap: { reason: 'ERROR', detail: `${base.label}: TOOL_ERROR`.slice(0, 200) },
          };
        return {
          section: {
            ...base,
            status: text.trim() ? 'ok' : 'empty',
            summary: maskVolatileText(text).slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
          },
        };
      }
    }
  } catch (error) {
    if (request.signal?.aborted) throw error;
    const raw = error instanceof ConnectorError ? error.code : 'FAILED';
    // The status tells a refused token (401/403) from a rate limit (429); a 429 also backs the connection off.
    const code =
      raw === 'HTTP_ERROR' && error instanceof ConnectorError && error.status
        ? `HTTP_${error.status}`
        : raw;
    const detail = error instanceof ConnectorError ? error.extra.detail : undefined;
    // 404: the service, trace, run, app or index is not there in this window. That is no data, not a failure.
    if (code === 'HTTP_404')
      return {
        section: {
          ...base,
          status: 'empty',
          reason: 'NOT_FOUND',
          summary: `Nothing found (HTTP 404${detail ? `: ${detail}` : ''}).`.slice(0, 300),
        },
      };
    if (code === 'TIMEOUT' || code === 'UNREACHABLE' || code === 'BLOCKED' || code === 'HTTP_429')
      broken.add(connection.connection.id);
    return {
      section: {
        ...base,
        status: 'error',
        reason: code,
        summary: `Read failed (${code}${detail ? `: ${detail}` : ''}).`.slice(0, 300),
      },
      gap: {
        reason: code === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'ERROR',
        detail: `${base.label}: ${code}${detail ? ` ${detail}` : ''}`.slice(0, 200),
      },
      ...(error instanceof ConnectorError && error.extra.retryAfterMs
        ? { retryAfterMs: error.extra.retryAfterMs }
        : {}),
    };
  }
}

/** An Uptime Kuma alert carries its check's state; no network read is needed. */
function uptimeSection(payload: unknown): EvidenceSection | null {
  const details =
    payload && typeof payload === 'object' ? Reflect.get(payload, 'custom_details') : null;
  if (!details || typeof details !== 'object') return null;
  const monitor = Reflect.get(details, 'monitor') as Record<string, unknown> | null;
  const heartbeat = Reflect.get(details, 'heartbeat') as Record<string, unknown> | null;
  if (!monitor && !heartbeat) return null;
  const parts = [
    monitor?.name ? `Monitor ${clip(monitor.name, 80)}` : null,
    monitor?.type ? `(${clip(monitor.type, 20)})` : null,
    heartbeat?.status === 0 ? 'is DOWN' : heartbeat?.status === 1 ? 'is UP' : null,
    num(heartbeat?.ping) !== null ? `ping ${num(heartbeat?.ping)} ms` : null,
    heartbeat?.msg ? `: ${maskVolatileText(heartbeat.msg).slice(0, 160)}` : null,
  ].filter(Boolean);
  return {
    recipeId: 'uptime-check',
    signal: 'uptime',
    label: 'Uptime check (Uptime Kuma)',
    connection: null,
    binding: 'BUILT_IN',
    status: 'ok',
    summary: `${parts.join(' ')}.`.slice(0, 400),
  };
}

interface WindowChange {
  summary: string;
  kind: string;
  occurredAt: Date;
  url: string | null;
}

/** What the window's changes say about code: commits and pull requests to diff, repositories, namespaces. */
export interface CodeContext {
  refs: ChangeRef[];
  repositories: Array<{ provider: ChangeRef['provider']; host: string; repository: string }>;
  namespaces: string[];
  /** The CI run a GitHub Actions or GitLab pipeline alert is about. */
  alertRun?: AlertRun | null;
}

/**
 * The commit a deploy names when it links its run or environment instead: repository and sha on the same host
 * (GitHub: owner/repo/commit/sha; GitLab: group/project/-/commit/sha).
 */
function commitUrlOf(
  row: { url: string | null; version: string | null },
  labels: Record<string, unknown>
) {
  if (!row.version || !SHA.test(row.version)) return null;
  // The repository's own URL wins: a deploy's url is often the deployed site or a CI log on another host.
  if (typeof labels.repositoryUrl === 'string' && labels.repositoryUrl.startsWith('https://')) {
    const gitlab = typeof labels.project === 'string' && !labels.appNamespace;
    return `${labels.repositoryUrl}/${gitlab || /gitlab/i.test(labels.repositoryUrl) ? '-/' : ''}commit/${row.version}`;
  }
  let origin = 'https://github.com';
  try {
    if (row.url) origin = new URL(row.url).origin;
  } catch {
    return null;
  }
  if (typeof labels.repository === 'string')
    return `${origin}/${labels.repository}/commit/${row.version}`;
  if (typeof labels.project === 'string')
    return `${origin}/${labels.project}/-/commit/${row.version}`;
  return null;
}

/** A Git or CI connection's org (if set) limits which repositories a change may point it at. */
const repositoryAllowed = (org: string | null | undefined, repository: string) =>
  !org ||
  org
    .split(',')
    .map(entry => entry.trim().toLowerCase())
    .some(entry => entry && repository.toLowerCase().startsWith(`${entry}/`));

const SHA = /^[0-9a-f]{7,40}$/i;
const CODE_KINDS: ReadonlySet<string> = new Set([
  'GITHUB',
  'GITLAB',
  'AZURE_DEVOPS',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
]);
/** A Kubernetes namespace name (RFC 1123 label). */
const isNamespace = (value: string) =>
  value.length <= 63 &&
  /^[a-z0-9-]+$/.test(value) &&
  !value.startsWith('-') &&
  !value.endsWith('-');

/** Changes on the service, and workspace-wide ones (no service), in the window: newest first. */
async function windowChanges(
  request: EvidenceRequest,
  window: TimeWindow
): Promise<{ changes: WindowChange[]; code: CodeContext }> {
  const rows = await prisma.changeEvent.findMany({
    where: {
      // Workspace-wide changes only: an unmapped change from a multi-service integration is never global.
      OR: [{ serviceId: request.serviceId }, { serviceId: null, unmappedIntegrationId: null }],
      occurredAt: { gte: window.start, lte: window.end },
    },
    orderBy: { occurredAt: 'desc' },
    take: 10,
    select: {
      serviceId: true,
      summary: true,
      kind: true,
      occurredAt: true,
      url: true,
      version: true,
      labels: true,
    },
  });
  const refs = new Map<string, ChangeRef>();
  const repositories = new Map<string, CodeContext['repositories'][number]>();
  const namespaces = new Set<string>();
  const changes: WindowChange[] = [];
  for (const row of rows) {
    const labels =
      row.labels && typeof row.labels === 'object' ? (row.labels as Record<string, unknown>) : {};
    // A deploy webhook links its run or environment, not the commit: the repository and sha name the commit.
    const built = commitUrlOf(row, labels);
    const ref =
      (row.url ? parseChangeUrl(row.url) : null) ?? (built ? parseChangeUrl(built) : null);
    // Code, pipelines and namespaces are read only for this service's own changes: a workspace-wide change
    // (no service) stays in the list but never points a connection at a repository or namespace.
    if (ref && row.serviceId === request.serviceId) {
      refs.set(ref.url, ref);
      repositories.set(`${ref.provider}:${ref.host}:${ref.repository}`, {
        provider: ref.provider,
        host: ref.host,
        repository: ref.repository,
      });
    }
    if (
      row.serviceId === request.serviceId &&
      typeof labels.namespace === 'string' &&
      isNamespace(labels.namespace)
    )
      namespaces.add(labels.namespace);
    changes.push({
      summary: row.summary,
      kind: String(row.kind),
      occurredAt: row.occurredAt,
      // Only a parsed commit or pull request link is shown as a link; any other URL stays text.
      url: ref?.url ?? null,
    });
  }
  return {
    changes,
    code: {
      refs: [...refs.values()].slice(0, 3),
      repositories: [...repositories.values()].slice(0, 3),
      namespaces: [...namespaces].slice(0, 2),
    },
  };
}

function changesSection(request: EvidenceRequest, changes: WindowChange[]): EvidenceSection {
  const linked = changes.find(change => change.url);
  return {
    recipeId: 'changes',
    signal: 'changes',
    label: 'Changes in the window',
    connection: null,
    binding: 'BUILT_IN',
    status: changes.length ? 'ok' : 'empty',
    ...(linked?.url ? { link: linked.url.slice(0, 500) } : {}),
    summary: changes.length
      ? changes
          .slice(0, 5)
          .map(
            change =>
              // Relative to the incident opening, and said to be inside the window, so a model never reads a
              // deploy minutes before the incident as outside the evidence.
              `${Math.max(0, Math.round((request.openedAt.getTime() - change.occurredAt.getTime()) / 60_000))} min before the incident opened (inside the window): ${change.kind.toLowerCase()} ${clip(change.summary, 120)}`
          )
          .join('\n')
      : 'No recorded changes.',
  };
}

/** A coarse, signed size class of a percentage move, so jitter between two looks does not change the digest. */
const moveClass = (value: number | null | undefined) =>
  value === null || value === undefined
    ? null
    : Math.sign(value) * Math.floor(Math.log2(1 + Math.abs(value) / 25));

/**
 * What a pack says, for reusing a conclusion across incidents of the same alert: which reads answered, how far
 * each metric moved (against last week and since onset), and the shape of every text finding with ids and
 * numbers masked (pod restarts OOMKilled vs ImagePullBackOff, a new log template, a new deploy).
 */
export function evidenceDigest(sections: readonly EvidenceSection[]): string {
  return createHash('sha256')
    .update(
      JSON.stringify(
        sections.map(section => [
          section.recipeId,
          section.status,
          moveClass(section.metric?.deltaPct),
          moveClass(section.metric?.onsetDeltaPct),
          // The alert's own text is not compared: reuse already requires the same alert fingerprint.
          section.status === 'ok' && !section.metric && section.recipeId !== 'alert'
            ? section.summary.replace(/[A-Za-z0-9]*\d[A-Za-z0-9]*/g, '#')
            : null,
        ])
      )
    )
    .digest('hex')
    .slice(0, 32);
}

const ALERT_QUERY_KINDS: Readonly<
  Record<NonNullable<AlertContext['query']>['dialect'], readonly ObservabilityKind[]>
> = {
  promql: ['PROMETHEUS', 'GRAFANA'],
  datadog: ['DATADOG'],
  scout: ['BASE14_SCOUT'],
  cloudwatch: ['CLOUDWATCH'],
};

/** The alert's own query, read on a connection that speaks its dialect, against a week ago and before onset. */
export function alertQueryRecipe(fired: AlertContext, kind: ObservabilityKind): Recipe | null {
  const query = fired.query;
  if (!query || !ALERT_QUERY_KINDS[query.dialect].includes(kind)) return null;
  return {
    id: 'alert-query',
    label: 'The alert’s own metric',
    signal: 'golden',
    capability: 'metrics',
    // Alert text is never a template: braces cannot open a placeholder.
    query:
      query.dialect === 'scout'
        ? `service={{service}} metric=${query.text}`
        : query.text.replace(/\{\{/g, '{ {'),
    baseline: true,
  };
}

/** Reads that need a service name: these are retried under the service's other names when they find nothing. */
const usesService = (recipe: Recipe) =>
  recipe.capability === 'apm' || /\{\{(service|promSelector|ddTags)\}\}/.test(recipe.query ?? '');

/**
 * One recipe, retried under the service's other names (the alert's, a catalog alias, the OpsKnight service
 * slug) while it finds nothing: teams rarely name a service the same in every tool. At most two retries.
 */
async function readAnyName(
  recipe: Recipe,
  binding: Binding,
  lane: Parameters<typeof runRecipe>[2],
  request: EvidenceRequest,
  windows: { current: TimeWindow; baseline: TimeWindow | null },
  deps: EvidenceDependencies,
  broken: Set<string>,
  code: CodeContext
): Promise<RecipeResult> {
  const result = await runRecipe(recipe, binding, lane, request, windows, deps, broken, code);
  if (result.section.status !== 'empty' || !usesService(recipe) || binding.selector.matchers)
    return result;
  const firstName = binding.selector.service ?? request.resolution.service;
  const tried = [firstName].filter((name): name is string => Boolean(name));
  for (const name of [request.resolution.service, ...(request.resolution.alternates ?? [])]) {
    if (tried.length >= 3) break;
    if (!name || tried.includes(name) || !SELECTOR_NAME.test(name)) continue;
    tried.push(name);
    const next = await runRecipe(
      recipe,
      { ...binding, selector: { ...binding.selector, service: name } },
      lane,
      request,
      windows,
      deps,
      broken,
      code
    );
    if (next.section.status === 'ok')
      return {
        ...next,
        section: {
          ...next.section,
          label: `${next.section.label} · ${name}`.slice(0, 120),
          summary: `Read as "${clip(name, 60)}" (nothing under ${tried
            .slice(0, -1)
            .map(other => `"${clip(other, 60)}"`)
            .join(', ')}). ${next.section.summary}`.slice(
            0,
            AUTO_INVESTIGATION_LIMITS.sectionChars
          ),
        },
      };
    if (next.section.status !== 'empty') break;
  }
  // OTLP ingest into Prometheus names the service in `job`, not `service_name`: one more try under that label.
  if (
    !binding.serviceLabel &&
    (lane.connection.kind === 'PROMETHEUS' || lane.connection.kind === 'GRAFANA') &&
    recipe.query?.includes('{{promSelector}}') &&
    firstName
  ) {
    const byJob = await runRecipe(
      recipe,
      { ...binding, serviceLabel: 'job' },
      lane,
      request,
      windows,
      deps,
      broken,
      code
    );
    if (byJob.section.status === 'ok')
      return {
        ...byJob,
        section: {
          ...byJob.section,
          summary: `Read by the job label (no service_name label). ${byJob.section.summary}`.slice(
            0,
            AUTO_INVESTIGATION_LIMITS.sectionChars
          ),
        },
      };
  }
  return tried.length > 1
    ? {
        ...result,
        section: {
          ...result.section,
          summary: `${result.section.summary} Also tried ${tried
            .slice(1)
            .map(name => `"${clip(name, 60)}"`)
            .join(', ')}.`.slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
        },
      }
    : result;
}

export async function collectEvidence(
  request: EvidenceRequest,
  deps: EvidenceDependencies = {}
): Promise<EvidencePack> {
  const end = request.now;
  const start = new Date(
    Math.max(
      request.openedAt.getTime() - request.options.lookbackMinutes * 60_000,
      end.getTime() - CONNECTOR_BOUNDS.maxWindowMs
    )
  );
  const current = { start, end };
  const baseline = request.options.baseline
    ? {
        start: new Date(start.getTime() - BASELINE_OFFSET_MS),
        end: new Date(end.getTime() - BASELINE_OFFSET_MS),
      }
    : null;
  const wanted = new Set(request.options.signals);
  const sections: EvidenceSection[] = [];
  const missing: Gap[] = [];

  if (wanted.has('uptime') && request.resolution.source === 'UPTIME_KUMA') {
    const section = uptimeSection(request.leadAlert?.payload);
    if (section) sections.push(section);
  }
  // What fired comes first: the condition, value and start time the alert itself reports.
  const fired = alertContext(request.leadAlert ?? null);
  if (request.resolution.matchers === undefined && fired.matchers)
    request = { ...request, resolution: { ...request.resolution, matchers: fired.matchers } };
  if (fired.lines.length)
    sections.push({
      recipeId: 'alert',
      signal: 'golden',
      label: 'What fired',
      connection: null,
      binding: 'BUILT_IN',
      status: 'ok',
      dataClass: 'PERSONAL',
      summary: fired.lines.join('\n').slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
    });
  const { changes, code: windowCode } = await windowChanges(request, current);
  // No rollout named a namespace: the one the alert names is the next best.
  // A CI alert names the commit its run built: read that diff even when no deploy recorded it.
  const runRef = fired.run?.sha
    ? parseChangeUrl(
        `https://${fired.run.host}/${fired.run.repository}/${fired.run.provider === 'gitlab' ? '-/' : ''}commit/${fired.run.sha}`
      )
    : null;
  const code: CodeContext = {
    ...windowCode,
    ...(runRef
      ? {
          refs: [runRef, ...windowCode.refs.filter(ref => ref.url !== runRef.url)].slice(0, 3),
          repositories: [
            { provider: runRef.provider, host: runRef.host, repository: runRef.repository },
            ...windowCode.repositories.filter(repo => repo.repository !== runRef.repository),
          ].slice(0, 3),
        }
      : {}),
    namespaces:
      windowCode.namespaces.length || !fired.namespace ? windowCode.namespaces : [fired.namespace],
    alertRun: fired.run,
  };
  if (wanted.has('changes')) sections.push(changesSection(request, changes));

  const bindings = await resolveBindings(request);
  if (!bindings.length)
    missing.push({
      reason: 'NO_BINDING',
      detail:
        'No connection this incident’s team may use. Connect your tools under Settings → Intelligence → Assistant → Connections.',
    });

  const broken = new Set<string>();
  // Connections another run saw rate limited or failing are left alone until their backoff ends.
  const backingOff = new Set(
    (
      await prisma.squireChannelBackoff
        .findMany({
          where: {
            key: { in: bindings.map(binding => backoffKey(binding.connectionId)) },
            until: { gt: new Date() },
          },
          select: { key: true },
        })
        .catch(() => [])
    ).map(row => row.key)
  );
  const jobs: Array<() => Promise<RecipeResult>> = [];
  const used: Array<{ id: string; connectionId: string }> = [];
  for (const binding of bindings) {
    const connectionLabel = binding.connectionName
      ? `${binding.connectionName.slice(0, 64)} (${binding.connectionId})`
      : binding.connectionId;
    if (backingOff.has(backoffKey(binding.connectionId))) {
      missing.push({
        reason: 'RATE_LIMITED',
        detail: `${connectionLabel} is backing off after a rate limit or failure; read again shortly.`,
      });
      continue;
    }
    const lane = await loadConnectionForLane(binding.connectionId);
    if (!lane || !lane.enabled) {
      missing.push({
        reason: 'CONNECTION_DISABLED',
        detail: !lane
          ? `Bound connection ${connectionLabel} is missing or deleted.`
          : `${lane.connection.name.slice(0, 64)} (${binding.connectionId}) is disabled.`,
      });
      continue;
    }
    // Read as the owning team: a connection limited to other teams is never used for this service.
    if (
      lane.allowedTeamIds.length > 0 &&
      !(request.teamId && lane.allowedTeamIds.includes(request.teamId))
    ) {
      missing.push({
        reason: 'NOT_ALLOWED',
        detail: `${lane.connection.name.slice(0, 64)} is not shared with the owning team.`,
      });
      continue;
    }
    // A CI failure is about code, not the service's telemetry: metrics, logs and cluster reads are noise there.
    if (fired.run && !CODE_KINDS.has(lane.connection.kind)) continue;
    // The MCP bridge is chat-first: background reads only with a service token on the connection.
    // MCP is read only through a binding's own recipes: nothing to report for an inferred one.
    if (lane.connection.kind === 'MCP' && binding.id === null) continue;
    if (lane.connection.kind === 'MCP' && !lane.connection.credential.secret) {
      missing.push({
        reason: 'NOT_ALLOWED',
        detail: `${lane.connection.name.slice(0, 64)} has no service token, so it is used in chat only.`,
      });
      continue;
    }
    const recipes = (binding.recipes ?? DEFAULT_RECIPES[lane.connection.kind] ?? []).filter(
      recipe => wanted.has(recipe.signal)
    );
    if (!recipes.length) continue;
    for (const recipe of recipes)
      jobs.push(() =>
        readAnyName(recipe, binding, lane, request, { current, baseline }, deps, broken, code)
      );
    const own = alertQueryRecipe(fired, lane.connection.kind);
    if (own && wanted.has('golden'))
      jobs.push(() =>
        readAnyName(own, binding, lane, request, { current, baseline }, deps, broken, code)
      );
    if (binding.id) used.push({ id: binding.id, connectionId: binding.connectionId });
  }
  // Metric templates (the anomaly evidence administrators already curate) run as recipes too, and anomalies the
  // template evaluations recorded in the window are a section of their own.
  if (wanted.has('golden')) {
    const [anomalies, templates] = await Promise.all([
      prisma.metricAnomaly.findMany({
        where: { serviceId: request.serviceId, at: { gte: start, lte: end } },
        orderBy: { score: 'desc' },
        take: 5,
        select: {
          score: true,
          direction: true,
          value: true,
          baselineMedian: true,
          at: true,
          template: { select: { name: true } },
        },
      }),
      prisma.serviceMetricTemplate.findMany({
        where: { serviceId: request.serviceId, enabled: true, connectionId: { not: null } },
        orderBy: { name: 'asc' },
        take: 5,
        select: { name: true, query: true, connectionId: true },
      }),
    ]);
    if (anomalies.length)
      sections.push({
        recipeId: 'anomalies',
        signal: 'golden',
        label: 'Detected metric anomalies',
        connection: null,
        binding: 'BUILT_IN',
        status: 'ok',
        dataClass: 'INTERNAL',
        summary: anomalies
          .map(
            row =>
              `${clip(row.template.name, 60)}: ${row.direction.toLowerCase()} to ${round(row.value)} (usual ${round(row.baselineMedian)}), score ${round(row.score)}`
          )
          .join('\n'),
      });
    for (const template of templates) {
      if (!template.connectionId || backingOff.has(backoffKey(template.connectionId))) continue;
      const lane = await loadConnectionForLane(template.connectionId);
      if (
        !lane?.enabled ||
        (lane.allowedTeamIds.length > 0 &&
          !(request.teamId && lane.allowedTeamIds.includes(request.teamId)))
      )
        continue;
      const recipe: Recipe = {
        id: `template-${template.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 30)}`,
        label: template.name.slice(0, 80),
        signal: 'golden',
        capability: 'metrics',
        query: template.query.replace(/\{\{/g, '{ {'),
        baseline: true,
      };
      const binding: Binding = {
        id: null,
        connectionId: template.connectionId,
        source: 'BUILT_IN',
        selector: {},
        recipes: null,
      };
      jobs.push(() =>
        runRecipe(recipe, binding, lane, request, { current, baseline }, deps, broken)
      );
    }
  }
  // At most CONCURRENCY reads in flight; results keep the recipe order.
  const results = new Array<Awaited<ReturnType<(typeof jobs)[number]>>>(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
      while (next < jobs.length) {
        const index = next++;
        // eslint-disable-next-line security/detect-object-injection -- index within the array bounds
        results[index] = await jobs[index]();
      }
    })
  );
  for (const result of results) {
    sections.push(result.section);
    if (result.gap) missing.push(result.gap);
  }
  // Remember what failed, for every instance and the next incident: rate limits and dead endpoints back off.
  const backoffs = new Map<string, { until: Date; reason: string }>();
  for (const result of results) {
    const id = result.section.connection?.id;
    const reason = result.section.reason;
    if (!id || result.section.status !== 'error' || !reason) continue;
    if (reason === 'HTTP_429')
      backoffs.set(id, {
        until: new Date(Date.now() + (result.retryAfterMs ?? BACKOFF_MS.rateLimited)),
        reason,
      });
    else if (reason === 'TIMEOUT' || reason === 'UNREACHABLE')
      backoffs.set(id, { until: new Date(Date.now() + BACKOFF_MS.failing), reason });
  }
  for (const [id, backoff] of backoffs)
    await prisma.squireChannelBackoff
      .upsert({
        where: { key: backoffKey(id) },
        create: { key: backoffKey(id), ...backoff },
        update: backoff,
      })
      .catch(() => undefined);
  // Binding health for the coverage report: OK when anything read, ERROR when every read failed.
  for (const binding of used) {
    const own = results.filter(result => result.section.connection?.id === binding.connectionId);
    const status = own.some(result => result.section.status === 'ok')
      ? 'OK'
      : own.some(result => result.section.status === 'error')
        ? `ERROR:${own.find(result => result.section.status === 'error')?.section.reason ?? ''}`
        : 'EMPTY';
    await prisma.telemetryBinding
      .update({ where: { id: binding.id }, data: { lastUsedAt: request.now, lastStatus: status } })
      .catch(() => undefined);
  }
  rankSections(sections);
  const failed = results.filter(result => result.section.status === 'error').length;
  if (failed)
    logger.info('[Squire] Evidence reads failed', { incidentId: request.incidentId, failed });
  return evidencePackSchema.parse({
    v: 1,
    generatedAt: request.now.toISOString(),
    window: { start: start.toISOString(), end: end.toISOString() },
    baselineWindow: baseline
      ? { start: baseline.start.toISOString(), end: baseline.end.toISOString() }
      : null,
    openedAt: request.openedAt.toISOString(),
    resolution: {
      service: request.resolution.service,
      env: request.resolution.env,
      entity: request.resolution.entity,
      source: request.resolution.source,
    },
    sections: sections.slice(0, 40),
    missing: missing.slice(0, 40),
    digest: evidenceDigest(sections),
  });
}

const STATUS_RANK: Readonly<Record<EvidenceSection['status'], number>> = {
  ok: 0,
  empty: 1,
  skipped: 2,
  error: 3,
};

/** Strongest evidence first: read sections before gaps, then by how far a metric moved. */
export function rankSections(sections: EvidenceSection[]): EvidenceSection[] {
  const strength = (section: EvidenceSection) =>
    Math.max(
      Math.abs(section.metric?.deltaPct ?? 0),
      Math.abs(section.metric?.onsetDeltaPct ?? 0),
      Math.abs(section.metric?.anomalyScore ?? 0) * 25
    );
  // What fired always leads: every other section is read against it.
  const pinned = (section: EvidenceSection) => (section.recipeId === 'alert' ? 0 : 1);
  return sections.sort(
    (a, b) =>
      pinned(a) - pinned(b) ||
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      strength(b) - strength(a)
  );
}

/** The pack as model input: numbers and masked templates only, one block per section. */
/** Log or tool text cannot open a section of its own: line-leading heading marks are dropped. */
const unheaded = (text: string) => text.replace(/^[ \t]*#+/gm, '');

/**
 * Empty, skipped and failed reads, one line each, except that a connection with nothing at all for this service
 * collapses to one line: when it was only inferred (no binding), it most likely does not monitor the service,
 * and listing each of its reads makes "fix this tool" look like the next step.
 */
export function gapLines(sections: readonly EvidenceSection[]): string[] {
  const answered = new Set(
    sections.flatMap(section =>
      section.status === 'ok' && section.connection ? [section.connection.id] : []
    )
  );
  const lines: string[] = [];
  const silent = new Map<string, { name: string; inferred: boolean; reads: number }>();
  for (const section of sections) {
    // A default read the binding cannot fill (no matchers, no namespace) is setup, not evidence: it only invites "fix the tool".
    if (section.status === 'ok' || section.reason === 'UNRESOLVED') continue;
    if (section.connection && !answered.has(section.connection.id)) {
      const entry = silent.get(section.connection.id) ?? {
        name: section.connection.name,
        inferred: section.binding === 'INFERRED',
        reads: 0,
      };
      entry.reads += 1;
      silent.set(section.connection.id, entry);
      continue;
    }
    lines.push(
      `${section.label}: ${section.status}${section.reason ? ` (${section.reason})` : ''}. ${clip(section.summary, 160)}`
    );
  }
  for (const entry of silent.values())
    lines.push(
      `${entry.name}: nothing for this service in ${entry.reads} read${entry.reads === 1 ? '' : 's'}${
        entry.inferred
          ? '; it is not bound to this service, so it most likely does not monitor it.'
          : '; it is bound to this service, so the data is missing there.'
      }`
    );
  return lines;
}

/** Gaps with no section of their own: a connection skipped before any read (rate limited, disabled, not allowed). */
export const connectionGaps = (pack: EvidencePack): string[] =>
  pack.missing
    .filter(gap => gap.reason !== 'ERROR' && gap.reason !== 'UNRESOLVED')
    .map(gap => `${gap.reason}: ${gap.detail}`);

export function evidenceBrief(pack: EvidencePack): string {
  const lines = pack.sections
    .filter(section => section.status === 'ok')
    .map(section => `## ${section.label}\n${unheaded(section.summary)}`);
  const gaps = [...gapLines(pack.sections), ...connectionGaps(pack)].map(
    line => `- ${unheaded(line)}`
  );
  return [
    `Window ${pack.window.start} → ${pack.window.end}${pack.baselineWindow ? ', baseline one week earlier' : ''}.`,
    ...(pack.openedAt ? [`Incident opened ${pack.openedAt}.`] : []),
    `Resolved service: ${pack.resolution.service ?? 'unknown'}; environment: ${pack.resolution.env ?? 'unknown'}.`,
    ...lines,
    ...(gaps.length ? ['## Empty or failed reads', ...gaps] : []),
  ].join('\n\n');
}

/** Channel-safe KPI lines: metric deltas and counts, never log or error text. */
export function evidenceChannelLines(pack: EvidencePack, max = 5): string[] {
  return pack.sections
    .filter(section => section.status === 'ok' && section.metric)
    .slice(0, max)
    .map(section => {
      const metric = section.metric!;
      const delta =
        metric.deltaPct !== null && metric.deltaPct !== undefined
          ? ` (${metric.deltaPct >= 0 ? '+' : ''}${metric.deltaPct}% vs last week)`
          : '';
      return `${section.label.replace(/[*_~`[\]<>|]/g, '')}: ${metric.mean ?? 'n/a'}${delta}`;
    });
}
