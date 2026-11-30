import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod/v4';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { checkRateLimit } from '@/lib/rate-limit';
import { maskVolatileText } from '@/lib/alerts/text';
import { CONNECTOR_ADAPTERS, type ConnectorAdapter } from '../connectors/adapters';
import { CONNECTOR_BOUNDS, KIND_LABELS, type ObservabilityKind } from '../connectors/contract';
import { ConnectorError, type ConnectorFetch } from '../connectors/http';
import type { TimeWindow } from '../connectors/normalize';
import { contextFor, loadConnectionForLane } from '../connectors/service';
import {
  AUTO_INVESTIGATION_LIMITS,
  EVIDENCE_SIGNALS,
  type AlertSource,
  type EvidenceSignal,
} from './contract';
import {
  DEFAULT_RECIPES,
  recipeListSchema,
  renderRecipe,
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
      })
      .strict()
      .optional(),
    /** Compact, numeric-first text; log and error text is masked and short. */
    summary: text(AUTO_INVESTIGATION_LIMITS.sectionChars),
    link: text(500).optional(),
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
  };
  options: { signals: readonly EvidenceSignal[]; lookbackMinutes: number; baseline: boolean };
  /** The lead alert's stored payload (Uptime Kuma checks read their state from it, no network). */
  leadAlert?: { payload: unknown } | null;
  signal?: AbortSignal;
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
const MAX_BINDINGS = 6;
const BASELINE_OFFSET_MS = 7 * 24 * 3_600_000;
const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 500;

// shortcut: per-process cache and singleflight; concurrent incidents on another instance read again. Move to the
// shared AiResultCache-style table if vendor rate limits bite across replicas.
const cache = new Map<string, { at: number; value: Promise<unknown> }>();

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.value as Promise<T>;
  if (cache.size >= CACHE_MAX)
    for (const [entry, value] of cache) if (now - value.at >= CACHE_TTL_MS) cache.delete(entry);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  const value = load();
  cache.set(key, { at: now, value });
  // A failed read is not cached: the next incident tries again.
  value.catch(() => cache.delete(key));
  return value;
}

/** Tests only. */
export function resetEvidenceCache(): void {
  cache.clear();
}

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
  source: EvidenceSection['binding'];
  selector: TelemetrySelector;
  recipes: Recipe[] | null;
}

/** Explicit bindings first (exact environment before "any"), else connections the alert's source implies. */
async function resolveBindings(request: EvidenceRequest): Promise<Binding[]> {
  const rows = await prisma.telemetryBinding.findMany({
    where: {
      serviceId: request.serviceId,
      enabled: true,
      environment: { in: request.resolution.env ? [request.resolution.env, ''] : [''] },
      // A discovered binding is a suggestion until someone reviews it.
      OR: [{ source: { not: 'DISCOVERED' } }, { reviewedAt: { not: null } }],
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
      source: row.source as Binding['source'],
      selector: selector.success ? selector.data : {},
      recipes: recipes?.success ? recipes.data : null,
    });
  }
  if (explicit.length) return explicit.slice(0, MAX_BINDINGS);
  const kinds = request.resolution.source
    ? (SOURCE_CONNECTION_KINDS[request.resolution.source] ?? [])
    : [];
  if (!kinds.length || !request.resolution.service) return [];
  const inferred = await prisma.observabilityConnection.findMany({
    where: {
      enabled: true,
      kind: { in: [...kinds] },
      OR: [
        { allowedTeamIds: { isEmpty: true } },
        ...(request.teamId ? [{ allowedTeamIds: { has: request.teamId } }] : []),
      ],
    },
    orderBy: { name: 'asc' },
    take: 2,
    select: { id: true },
  });
  return inferred.map(row => ({
    id: null,
    connectionId: row.id,
    source: 'INFERRED' as const,
    selector: {},
    recipes: null,
  }));
}

type Gap = EvidencePack['missing'][number];

async function runRecipe(
  recipe: Recipe,
  binding: Binding,
  connection: Awaited<ReturnType<typeof loadConnectionForLane>> & object,
  request: EvidenceRequest,
  windows: { current: TimeWindow; baseline: TimeWindow | null },
  deps: EvidenceDependencies,
  broken: Set<string>
): Promise<{ section: EvidenceSection; gap?: Gap }> {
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
  };
  const skipped = (reason: string, gapReason: Gap['reason'], detail: string) => ({
    section: { ...base, status: 'skipped' as const, reason, summary: detail.slice(0, 200) },
    gap: { reason: gapReason, detail: `${base.label}: ${detail}`.slice(0, 200) },
  });
  if (broken.has(connection.connection.id))
    return skipped('CONNECTION_FAILING', 'ERROR', 'skipped after an earlier read failed');
  const vars = {
    service: binding.selector.service ?? request.resolution.service,
    env: binding.selector.env ?? request.resolution.env,
    matchers: binding.selector.matchers ?? null,
    entity: binding.selector.entity ?? request.resolution.entity,
  };
  let query = '';
  if (recipe.query) {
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
          cached(key(window), () => adapter.metrics!(context, { query, window }));
        const current = await read(windows.current);
        const series = current.series;
        if (!series.length)
          return { section: { ...base, status: 'empty', summary: 'No data in the window.' } };
        const mean = round(series.reduce((sum, s) => sum + (s.mean ?? 0), 0) / series.length);
        const last = round(series[0]?.last);
        const max = round(Math.max(...series.map(s => s.max ?? Number.NEGATIVE_INFINITY)));
        let baselineMean: number | null = null;
        if (recipe.baseline && windows.baseline) {
          const previous = await read(windows.baseline).catch(() => null);
          if (previous?.series.length)
            baselineMean = round(
              previous.series.reduce((sum, s) => sum + (s.mean ?? 0), 0) / previous.series.length
            );
        }
        const deltaPct =
          baselineMean !== null && mean !== null && baselineMean !== 0
            ? round(((mean - baselineMean) / Math.abs(baselineMean)) * 100)
            : null;
        const parts = [`mean ${mean ?? 'n/a'}`, `last ${last ?? 'n/a'}`, `max ${max ?? 'n/a'}`];
        if (baselineMean !== null)
          parts.push(
            `a week ago ${baselineMean}${deltaPct !== null ? ` (${deltaPct >= 0 ? '+' : ''}${deltaPct}%)` : ''}`
          );
        return {
          section: {
            ...base,
            status: 'ok',
            metric: {
              mean,
              last,
              max: Number.isFinite(max ?? NaN) ? max : null,
              baselineMean,
              deltaPct,
            },
            summary: `${parts.join(', ')}; ${series.length} series.`,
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
          const numbers = Object.entries(summary)
            .filter(([, value]) => num(value) !== null)
            .slice(0, 8)
            .map(([name, value]) => `${clip(name, 40)} ${round(value as number)}`);
          return {
            section: {
              ...base,
              status: numbers.length ? 'ok' : 'empty',
              summary: numbers.length ? `${numbers.join(', ')}.` : 'No KPIs in the window.',
            },
          };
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
    }
  } catch (error) {
    if (request.signal?.aborted) throw error;
    const code = error instanceof ConnectorError ? error.code : 'FAILED';
    if (code === 'TIMEOUT' || code === 'UNREACHABLE' || code === 'BLOCKED')
      broken.add(connection.connection.id);
    return {
      section: { ...base, status: 'error', reason: code, summary: `Read failed (${code}).` },
      gap: {
        reason: code === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'ERROR',
        detail: `${base.label}: ${code}`.slice(0, 200),
      },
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

async function changesSection(
  request: EvidenceRequest,
  window: TimeWindow
): Promise<EvidenceSection> {
  const changes = await prisma.changeEvent.findMany({
    where: { serviceId: request.serviceId, occurredAt: { gte: window.start, lte: window.end } },
    orderBy: { occurredAt: 'desc' },
    take: 5,
    select: { summary: true, kind: true, occurredAt: true },
  });
  return {
    recipeId: 'changes',
    signal: 'changes',
    label: 'Changes in the window',
    connection: null,
    binding: 'BUILT_IN',
    status: changes.length ? 'ok' : 'empty',
    summary: changes.length
      ? changes
          .map(
            change =>
              `${Math.max(0, Math.round((request.openedAt.getTime() - change.occurredAt.getTime()) / 60_000))} min before: ${String(change.kind).toLowerCase()} ${clip(change.summary, 120)}`
          )
          .join('\n')
      : 'No recorded changes.',
  };
}

export function evidenceDigest(sections: readonly EvidenceSection[]): string {
  return createHash('sha256')
    .update(
      JSON.stringify(
        sections.map(section => [
          section.recipeId,
          section.status,
          section.metric?.deltaPct ?? null,
        ])
      )
    )
    .digest('hex')
    .slice(0, 32);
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
  if (wanted.has('changes')) sections.push(await changesSection(request, current));

  const bindings = await resolveBindings(request);
  if (!bindings.length)
    missing.push({
      reason: request.resolution.service ? 'NO_BINDING' : 'UNRESOLVED',
      detail: request.resolution.service
        ? 'No telemetry is bound to this service. Add a binding on the service’s Squire page.'
        : 'The alert names no service and no telemetry is bound to this service.',
    });

  const broken = new Set<string>();
  const jobs: Array<() => Promise<{ section: EvidenceSection; gap?: Gap }>> = [];
  for (const binding of bindings) {
    const lane = await loadConnectionForLane(binding.connectionId);
    if (!lane || !lane.enabled) {
      missing.push({
        reason: 'CONNECTION_DISABLED',
        detail: 'A bound connection is disabled or gone.',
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
    const recipes = (binding.recipes ?? DEFAULT_RECIPES[lane.connection.kind] ?? []).filter(
      recipe => wanted.has(recipe.signal)
    );
    if (!recipes.length) continue;
    for (const recipe of recipes)
      jobs.push(() =>
        runRecipe(recipe, binding, lane, request, { current, baseline }, deps, broken)
      );
    if (binding.id)
      await prisma.telemetryBinding
        .update({ where: { id: binding.id }, data: { lastUsedAt: request.now } })
        .catch(() => undefined);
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

/** The pack as model input: numbers and masked templates only, one block per section. */
export function evidenceBrief(pack: EvidencePack): string {
  const lines = pack.sections.map(
    section =>
      `## ${section.label} [${section.status}]${section.reason ? ` (${section.reason})` : ''}\n${section.summary}`
  );
  const gaps = pack.missing.map(gap => `- ${gap.reason}: ${gap.detail}`);
  return [
    `Window ${pack.window.start} → ${pack.window.end}${pack.baselineWindow ? ', baseline one week earlier' : ''}.`,
    `Resolved service: ${pack.resolution.service ?? 'unknown'}; environment: ${pack.resolution.env ?? 'unknown'}.`,
    ...lines,
    ...(gaps.length ? ['## Missing data', ...gaps] : []),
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
