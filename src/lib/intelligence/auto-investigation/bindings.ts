import 'server-only';
import { z } from 'zod/v4';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { CONNECTOR_ADAPTERS } from '../connectors/adapters';
import { KIND_LABELS, type ObservabilityKind } from '../connectors/contract';
import { contextFor, loadConnectionForLane } from '../connectors/service';
import { parseOrThrow, type IntelligenceActor } from '../settings/service';
import { ALERT_SOURCES, EVIDENCE_SIGNALS, parseDefinition } from './contract';
import { collectEvidence, type EvidencePack } from './evidence';
import { buildFacts } from './facts';
import { getPolicy } from './policy';
import {
  recipeListSchema,
  selectorSchema,
  SOURCE_CONNECTION_KINDS,
  type Recipe,
  type TelemetrySelector,
} from './recipes';

/** Telemetry bindings: which connection, entity and recipes hold one service's telemetry. */

export const BINDING_LIMITS = { perService: 10, listMax: 500, discoveryAlerts: 2_000 } as const;

export const bindingInputSchema = z
  .object({
    id: z.string().max(64).optional(),
    serviceId: z.string().trim().min(1).max(64),
    connectionId: z.string().trim().min(1).max(64),
    /** Blank = any environment. */
    environment: z
      .string()
      .trim()
      .max(64)
      .regex(/^[A-Za-z0-9._-]*$/)
      .default(''),
    selector: selectorSchema.default({}),
    /** Null keeps the vendor's vetted defaults. */
    recipes: recipeListSchema.nullable().default(null),
    enabled: z.boolean().default(true),
    /** 0 = must not exist yet. */
    expectedRevision: z.number().int().min(0),
  })
  .strict();

export interface TelemetryBindingView {
  id: string;
  serviceId: string;
  serviceName: string;
  connectionId: string;
  connectionName: string;
  connectionKind: ObservabilityKind;
  environment: string;
  selector: TelemetrySelector;
  recipes: Recipe[] | null;
  enabled: boolean;
  source: string;
  confidence: number | null;
  reviewed: boolean;
  lastUsedAt: Date | null;
  revision: number;
}

const SELECT = {
  id: true,
  serviceId: true,
  connectionId: true,
  environment: true,
  selector: true,
  recipes: true,
  enabled: true,
  source: true,
  confidence: true,
  reviewedAt: true,
  lastUsedAt: true,
  revision: true,
  service: { select: { name: true } },
  connection: { select: { name: true, kind: true } },
} as const;

type Row = Prisma.TelemetryBindingGetPayload<{ select: typeof SELECT }>;

function view(row: Row): TelemetryBindingView {
  const selector = selectorSchema.safeParse(row.selector);
  const recipes = row.recipes ? recipeListSchema.safeParse(row.recipes) : null;
  return {
    id: row.id,
    serviceId: row.serviceId,
    serviceName: row.service.name,
    connectionId: row.connectionId,
    connectionName: row.connection.name,
    connectionKind: row.connection.kind as ObservabilityKind,
    environment: row.environment,
    selector: selector.success ? selector.data : {},
    recipes: recipes?.success ? recipes.data : null,
    enabled: row.enabled,
    source: row.source,
    confidence: row.confidence,
    reviewed: row.source !== 'DISCOVERED' || row.reviewedAt !== null,
    lastUsedAt: row.lastUsedAt,
    revision: row.revision,
  };
}

export async function listBindings(
  filter: { serviceId?: string } = {}
): Promise<TelemetryBindingView[]> {
  const rows = await prisma.telemetryBinding.findMany({
    where: filter.serviceId ? { serviceId: filter.serviceId } : {},
    orderBy: [{ serviceId: 'asc' }, { createdAt: 'asc' }],
    take: BINDING_LIMITS.listMax,
    select: SELECT,
  });
  return rows.map(view);
}

const auditSource = (actor: IntelligenceActor) => ({
  source: actor.source,
  details: actor.source === 'API' ? { apiClientId: actor.apiClientId } : undefined,
});
const plain = (binding: TelemetryBindingView | null) =>
  binding
    ? ({
        serviceId: binding.serviceId,
        connectionId: binding.connectionId,
        environment: binding.environment,
        selector: binding.selector,
        recipes: binding.recipes,
        enabled: binding.enabled,
        source: binding.source,
        revision: binding.revision,
      } as unknown as Prisma.InputJsonValue)
    : undefined;

/**
 * Caller must authorize INTELLIGENCE_MANAGE. Creates or edits one binding with a revision compare-and-set and
 * audits it. Saving a discovered suggestion reviews it, so the evidence pack starts using it.
 */
export async function saveBinding(
  input: unknown,
  actor: IntelligenceActor
): Promise<TelemetryBindingView> {
  const value = parseOrThrow(bindingInputSchema, input);
  return prisma.$transaction(async tx => {
    const [service, connection] = await Promise.all([
      tx.service.findUnique({ where: { id: value.serviceId }, select: { id: true } }),
      tx.observabilityConnection.findUnique({
        where: { id: value.connectionId },
        select: { id: true, kind: true },
      }),
    ]);
    if (!service || !connection)
      throw new AppError({
        code: 'VALIDATION_FAILED',
        fields: [
          {
            field: service ? 'connectionId' : 'serviceId',
            code: 'not_found',
            message: service ? 'Connection not found' : 'Service not found',
          },
        ],
      });
    const previousRow = value.id
      ? await tx.telemetryBinding.findUnique({ where: { id: value.id }, select: SELECT })
      : null;
    const previous = previousRow ? view(previousRow) : null;
    if ((previous?.revision ?? 0) !== value.expectedRevision)
      throw new AppError({ code: 'PRECONDITION_FAILED' });
    if (
      !previous &&
      (await tx.telemetryBinding.count({ where: { serviceId: value.serviceId } })) >=
        BINDING_LIMITS.perService
    )
      throw new AppError({
        code: 'VALIDATION_FAILED',
        fields: [
          { field: 'serviceId', code: 'too_many', message: 'Too many bindings for this service' },
        ],
      });
    const data = {
      serviceId: value.serviceId,
      connectionId: value.connectionId,
      environment: value.environment,
      selector: value.selector as Prisma.InputJsonValue,
      recipes:
        value.recipes === null
          ? Prisma.DbNull
          : (value.recipes as unknown as Prisma.InputJsonValue),
      enabled: value.enabled,
      reviewedById: actor.actorId,
      reviewedAt: new Date(),
    };
    let row: Row;
    try {
      row = previous
        ? await tx.telemetryBinding.update({
            where: { id: previous.id },
            data: { ...data, revision: { increment: 1 } },
            select: SELECT,
          })
        : await tx.telemetryBinding.create({ data: { ...data, source: 'MANUAL' }, select: SELECT });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002')
        throw new AppError({
          code: 'VALIDATION_FAILED',
          fields: [
            {
              field: 'environment',
              code: 'duplicate',
              message: 'This service already has a binding to that connection for that environment',
            },
          ],
        });
      throw error;
    }
    const next = view(row);
    await logAudit(
      {
        action: 'intelligence.auto_investigation.binding.updated',
        entityType: 'SERVICE',
        entityId: value.serviceId,
        actorId: actor.actorId,
        ...auditSource(actor),
        oldValue: plain(previous),
        newValue: plain(next),
      },
      tx
    );
    return next;
  });
}

/** Caller must authorize INTELLIGENCE_MANAGE. */
export async function deleteBinding(
  id: string,
  expectedRevision: number,
  actor: IntelligenceActor
): Promise<boolean> {
  return prisma.$transaction(async tx => {
    const row = await tx.telemetryBinding.findUnique({ where: { id }, select: SELECT });
    if (!row) return false;
    if (row.revision !== expectedRevision) throw new AppError({ code: 'PRECONDITION_FAILED' });
    await tx.telemetryBinding.delete({ where: { id } });
    await logAudit(
      {
        action: 'intelligence.auto_investigation.binding.deleted',
        entityType: 'SERVICE',
        entityId: row.serviceId,
        actorId: actor.actorId,
        ...auditSource(actor),
        oldValue: plain(view(row)),
      },
      tx
    );
    return true;
  });
}

/**
 * Caller must authorize INTELLIGENCE_MANAGE. Runs the service's bindings now over the last 30 minutes, as the
 * owning team would, and returns the pack for preview. Nothing is stored.
 */
export async function testServiceBindings(
  serviceId: string,
  environment = '',
  bindingId?: string
): Promise<EvidencePack | null> {
  const scope = parseOrThrow(
    z
      .object({
        serviceId: z.string().min(1).max(64),
        environment: bindingInputSchema.shape.environment,
        bindingId: z.string().max(64).optional(),
      })
      .strict(),
    { serviceId, environment, bindingId }
  );
  const service = await prisma.service.findUnique({
    where: { id: scope.serviceId },
    select: { id: true, name: true, teamId: true },
  });
  if (!service) return null;
  const now = new Date();
  return collectEvidence({
    incidentId: `test:${service.id}`,
    previewBindingId: scope.bindingId,
    serviceId: service.id,
    teamId: service.teamId,
    openedAt: now,
    now,
    resolution: {
      service: service.name,
      env: scope.environment || null,
      entity: null,
      source: null,
    },
    options: { signals: [...EVIDENCE_SIGNALS], lookbackMinutes: 30, baseline: false },
  });
}

const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Proposes bindings, never applies them: (1) from alerts received in the last week, the service name each alert
 * names and the connection its source implies; (2) from vendor catalogs (Scout services, Prometheus jobs)
 * matched to OpsKnight service names. Suggestions are DISCOVERED and unused until someone reviews them. Caller
 * must authorize INTELLIGENCE_MANAGE. Returns how many suggestions were added.
 */
export async function discoverBindings(now = new Date()): Promise<number> {
  const [connections, services, existing, workspace] = await Promise.all([
    prisma.observabilityConnection.findMany({
      where: { enabled: true },
      select: { id: true, kind: true },
      take: 50,
    }),
    prisma.service.findMany({ select: { id: true, name: true }, take: 2_000 }),
    prisma.telemetryBinding.findMany({ select: { serviceId: true, connectionId: true } }),
    getPolicy('WORKSPACE'),
  ]);
  if (!connections.length) return 0;
  const taken = new Set(existing.map(row => `${row.serviceId}|${row.connectionId}`));
  const suggestions = new Map<
    string,
    { serviceId: string; connectionId: string; vendorName: string; confidence: number }
  >();
  const suggest = (
    serviceId: string,
    connectionId: string,
    vendorName: string,
    confidence: number
  ) => {
    const key = `${serviceId}|${connectionId}`;
    if (taken.has(key)) return;
    const previous = suggestions.get(key);
    if (!previous || previous.confidence < confidence)
      suggestions.set(key, { serviceId, connectionId, vendorName, confidence });
  };

  // (1) What the alerts themselves say.
  const extraction = parseDefinition(workspace?.definition ?? {}).extraction;
  const alerts = await prisma.alert.findMany({
    where: { createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
    orderBy: { createdAt: 'desc' },
    take: BINDING_LIMITS.discoveryAlerts,
    select: { serviceId: true, severity: true, labels: true, payload: true },
  });
  const seen = new Map<
    string,
    { serviceId: string; source: (typeof ALERT_SOURCES)[number]; name: string; count: number }
  >();
  const totals = new Map<string, number>();
  for (const alert of alerts) {
    const facts = buildFacts(
      {
        id: 'discovery',
        title: '',
        status: 'OPEN',
        urgency: 'LOW',
        priority: null,
        serviceId: alert.serviceId,
        teamId: null,
        visibility: 'PUBLIC',
        maintenanceWindowId: null,
        createdAt: now,
        resolvedAt: null,
        alerts: [alert],
        storm: 'NONE',
      },
      'CREATED',
      extraction
    );
    if (!facts.serviceName || !facts.source) continue;
    const key = `${alert.serviceId}|${facts.source}|${facts.serviceName}`;
    const entry = seen.get(key) ?? {
      serviceId: alert.serviceId,
      source: facts.source,
      name: facts.serviceName,
      count: 0,
    };
    entry.count += 1;
    seen.set(key, entry);
    totals.set(alert.serviceId, (totals.get(alert.serviceId) ?? 0) + 1);
  }
  for (const entry of seen.values()) {
    const kinds = SOURCE_CONNECTION_KINDS[entry.source] ?? [];
    const share = entry.count / (totals.get(entry.serviceId) ?? entry.count);
    for (const connection of connections.filter(row =>
      kinds.includes(row.kind as ObservabilityKind)
    ))
      suggest(entry.serviceId, connection.id, entry.name, Math.min(0.95, 0.5 + share / 2));
  }

  // (2) Vendor catalogs (every adapter that can list its services), matched to OpsKnight names and aliases.
  const aliases = await prisma.catalogServiceAlias.findMany({
    select: { name: true, serviceId: true },
    take: 5_000,
  });
  const byName = new Map(services.map(service => [normalize(service.name), service.id]));
  for (const alias of aliases) byName.set(normalize(alias.name), alias.serviceId);
  for (const connection of connections) {
    const kind = connection.kind as ObservabilityKind;
    // eslint-disable-next-line security/detect-object-injection -- kind is a member of the closed union
    const adapter = CONNECTOR_ADAPTERS[kind];
    if (!adapter.services) continue;
    let names: string[] = [];
    try {
      const lane = await loadConnectionForLane(connection.id);
      if (!lane?.enabled) continue;
      names = await adapter.services(contextFor(lane.connection));
    } catch (error) {
      logger.info('[Squire] Binding discovery read failed', {
        kind,
        error: error instanceof Error ? error.name : 'error',
      });
      continue;
    }
    for (const name of names.slice(0, 500)) {
      const serviceId = byName.get(normalize(name));
      if (serviceId) suggest(serviceId, connection.id, name, 0.7);
    }
  }

  const rows = [...suggestions.values()].slice(0, 500);
  if (!rows.length) return 0;
  const kinds = new Map(connections.map(row => [row.id, row.kind as ObservabilityKind]));
  const created = await prisma.telemetryBinding.createMany({
    data: rows.map(row => {
      const kind = kinds.get(row.connectionId);
      const usesMatchers = kind === 'PROMETHEUS' || kind === 'GRAFANA' || kind === 'LOKI';
      const safe =
        /^[A-Za-z0-9._:/-]{1,128}$/.test(row.vendorName) && !row.vendorName.includes('"');
      return {
        serviceId: row.serviceId,
        connectionId: row.connectionId,
        environment: '',
        selector: (safe
          ? usesMatchers
            ? { matchers: `job="${row.vendorName}"` }
            : { service: row.vendorName }
          : {}) as Prisma.InputJsonValue,
        source: 'DISCOVERED',
        confidence: Math.round(row.confidence * 100) / 100,
        enabled: true,
      };
    }),
    skipDuplicates: true,
  });
  return created.count;
}

/** Services with no reviewed, enabled binding: where the evidence pack can only rely on alert labels. */
export async function bindingCoverage(now = new Date()): Promise<{
  services: number;
  covered: number;
  uncovered: Array<{ id: string; name: string }>;
  suggestions: number;
  /** Bindings whose last read failed, or that no incident has used for 30 days. */
  stale: Array<{ id: string; serviceId: string; serviceName: string; reason: string }>;
}> {
  const [services, covered, suggestions] = await Promise.all([
    prisma.service.count(),
    prisma.telemetryBinding.findMany({
      where: {
        enabled: true,
        OR: [{ source: { not: 'DISCOVERED' } }, { reviewedAt: { not: null } }],
      },
      distinct: ['serviceId'],
      select: { serviceId: true },
    }),
    prisma.telemetryBinding.count({ where: { source: 'DISCOVERED', reviewedAt: null } }),
  ]);
  const uncovered = await prisma.service.findMany({
    where: { id: { notIn: covered.map(row => row.serviceId) } },
    orderBy: { name: 'asc' },
    take: 25,
    select: { id: true, name: true },
  });
  const month = new Date(now.getTime() - 30 * 86_400_000);
  const staleRows = await prisma.telemetryBinding.findMany({
    where: {
      enabled: true,
      OR: [
        { lastStatus: { startsWith: 'ERROR' } },
        { lastUsedAt: { lt: month } },
        { lastUsedAt: null, createdAt: { lt: month } },
      ],
    },
    orderBy: { updatedAt: 'asc' },
    take: 25,
    select: {
      id: true,
      serviceId: true,
      lastStatus: true,
      lastUsedAt: true,
      service: { select: { name: true } },
    },
  });
  const stale = staleRows.map(row => ({
    id: row.id,
    serviceId: row.serviceId,
    serviceName: row.service.name,
    reason: row.lastStatus?.startsWith('ERROR')
      ? `last read failed (${row.lastStatus.slice(6) || 'error'})`
      : row.lastUsedAt
        ? 'unused for 30 days'
        : 'never used',
  }));
  return { services, covered: covered.length, uncovered, suggestions, stale };
}

// eslint-disable-next-line security/detect-object-injection -- kind is a member of the closed union
export const connectionKindLabel = (kind: ObservabilityKind) => KIND_LABELS[kind] ?? kind;
