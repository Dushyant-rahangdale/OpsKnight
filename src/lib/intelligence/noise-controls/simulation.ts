import 'server-only';
import { Prisma, type IncidentUrgency } from '@prisma/client';
import prisma from '@/lib/prisma';
import { INTELLIGENCE_ENGINE_VERSION } from '../contract';
import { loadActiveEdges } from '../dependencies/service';
import { topologyScope } from '../dependencies/graph';
import { withDbBudget } from '../jobs/db-budget';
import type { IntelligenceSettingsView } from '../settings/service';
import { compilePolicy, loadPrePagingSnapshot } from './cache';
import {
  DEFAULT_NOISE_CONTROL_DEFINITION,
  GLOBAL_NOISE_SCOPE_KEY,
  noiseScopeKey,
  type NoiseControlDefinition,
  type PrePagingActionName,
  type PrePagingControlName,
  type PrePagingInput,
} from './contract';
import { matchesAll } from './matchers';
import {
  decideStatic,
  evaluatePrePagingControls,
  isCriticalAlert,
  resolvePolicy,
  type CompiledPolicy,
  type CompiledSuppressionRule,
  type CompiledWindow,
  type PrePagingLookups,
  type PrePagingSnapshot,
} from './evaluate';

export const SIMULATION_MAX_ALERTS = 20_000;
export const SIMULATION_MAX_DAYS = 30;

export interface SimulationRequest {
  serviceId?: string | null;
  days: number;
  /** Try a definition that is not saved yet; the saved one is used when absent. */
  candidate?: {
    definition?: NoiseControlDefinition;
    /** Unsaved maintenance windows or suppression rules to replay (the builders' preview). */
    windows?: CompiledWindow[];
    rules?: CompiledSuppressionRule[];
    /** serviceId → teamId for TEAM-scoped candidate windows. */
    serviceTeams?: ReadonlyMap<string, string | null>;
    /**
     * Replay only the candidate: no saved policies, windows or rules, so the counts say what this one
     * control would have done on its own.
     */
    isolate?: boolean;
  };
  createdById: string | null;
  now?: Date;
}

export interface SimulationExample {
  incidentId: string | null;
  alertId?: string;
  dropped?: boolean;
  serviceId: string;
  summary: string;
  action: PrePagingActionName;
  control: PrePagingControlName | null;
  reason: string;
  at: Date;
}

export interface SimulationCoverage {
  totalAlertsInWindow: number;
  alertsReplayed: number;
  droppedAlertsIncluded: number;
  excluded: {
    truncatedByLimit: number;
    missingContext: number;
    nonTriggerOrDuplicateAlert: number;
    otherServicesScope: number;
  };
  gaps: string[];
}

export interface SimulationOutcome {
  runId: string;
  days: number;
  incidentsEvaluated: number;
  alertsScanned: number;
  truncated: boolean;
  /** Incidents that would not have paged (suppressed, dropped, appended, grouped). */
  pagesAvoided: number;
  downgraded: number;
  held: number;
  transformed: number;
  failOpen: number;
  /** HIGH urgency incidents dedup, flapping and storm grouping left alone (`allowHighUrgency` off). */
  highUrgencyExempt: number;
  /** Critical or HIGH-urgency incidents a matching control skipped because it does not cover critical. */
  guardedCritical: number;
  byControl: Record<string, number>;
  byAction: Record<string, number>;
  /** Decisive hits per rule or window id (`sourceId`). */
  bySource: Record<string, number>;
  /** Incidents each orchestration rule matched, decisive or not, by rule id. */
  matchedRules: Record<string, number>;
  examples: SimulationExample[];
  coverage: SimulationCoverage;
}

type Row = {
  alertId: string;
  incidentId: string | null;
  serviceId: string;
  teamId: string | null;
  status: string;
  dedupKey: string | null;
  severity: string | null;
  resourceKey: string | null;
  fingerprintHash: string | null;
  labels: unknown;
  payload: unknown;
  urgency: IncidentUrgency | null;
  createdAt: Date;
  incidentCreatedAt: Date | null;
};

const syntheticKey = (row: Pick<Row, 'incidentId' | 'alertId'>) =>
  row.incidentId ?? `dropped:${row.alertId}`;

function hasPayloadContext(raw: unknown): raw is Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const record = raw as Record<string, unknown>;
  return (
    typeof record.summary === 'string' ||
    typeof record.source === 'string' ||
    typeof record.severity === 'string' ||
    Object.keys(record).length > 0
  );
}

function fallbackDroppedUrgency(severity: string | null): IncidentUrgency {
  const level = severity?.toLowerCase();
  if (level === 'critical' || level === 'error') return 'HIGH';
  return 'LOW';
}

/**
 * Replays the pre-paging controls over the last `days` of alerts, read-only. Dedup, flapping and storm
 * lookups are answered from the loaded history in memory (incidents are assumed open for the length of
 * their window), so the preview predicts what the hook would decide without touching the live tables.
 */
export async function simulatePrePagingControls(
  settings: Pick<IntelligenceSettingsView, 'maxDbMs'>,
  request: SimulationRequest
): Promise<SimulationOutcome> {
  const now = request.now ?? new Date();
  const days = Math.max(1, Math.min(request.days, SIMULATION_MAX_DAYS));
  const windowStart = new Date(now.getTime() - days * 86_400_000);
  const run = await prisma.intelligenceEvaluationRun.create({
    data: {
      kind: 'REPLAY',
      status: 'RUNNING',
      windowStart,
      windowEnd: now,
      createdById: request.createdById,
      startedAt: now,
    },
  });
  try {
    const [rows, totalInWindow, otherServicesCount] = await withDbBudget(
      { maxDbMs: Math.max(settings.maxDbMs, 10_000) },
      tx =>
        Promise.all([
          tx.$queryRaw<Row[]>`
            SELECT a."id" AS "alertId", i."id" AS "incidentId", a."serviceId", s."teamId", a."status", a."dedupKey",
                   a."severity", a."resourceKey", a."fingerprintHash", a."labels", a."payload",
                   i."urgency", a."createdAt", i."createdAt" AS "incidentCreatedAt"
            FROM "Alert" a
            LEFT JOIN "Incident" i ON i."id" = a."incidentId"
            JOIN "Service" s ON s."id" = a."serviceId"
            WHERE a."createdAt" >= ${windowStart} AND a."createdAt" <= ${now}
              ${request.serviceId ? Prisma.sql`AND a."serviceId" = ${request.serviceId}` : Prisma.empty}
            ORDER BY a."createdAt" ASC
            LIMIT ${SIMULATION_MAX_ALERTS + 1}`,
          tx.alert.count({
            where: {
              createdAt: { gte: windowStart, lte: now },
              ...(request.serviceId ? { serviceId: request.serviceId } : {}),
            },
          }),
          request.serviceId
            ? tx.alert.count({
                where: {
                  createdAt: { gte: windowStart, lte: now },
                  serviceId: { not: request.serviceId },
                },
              })
            : Promise.resolve(0),
        ])
    );
    const truncated = rows.length > SIMULATION_MAX_ALERTS;
    const alerts = rows.slice(0, SIMULATION_MAX_ALERTS);

    const candidate = request.candidate;
    let snapshot: PrePagingSnapshot = candidate?.isolate
      ? {
          loadedAt: now.getTime(),
          policies: new Map(),
          windows: [],
          rules: [],
          serviceTeams: new Map(),
          topology: new Map(),
        }
      : await loadPrePagingSnapshot(prisma, now);
    if (candidate) {
      const scopeKey = noiseScopeKey(request.serviceId ?? null);
      const policies = new Map<string, CompiledPolicy>(
        [...snapshot.policies].map(([key, policy]) => [
          key,
          policy.mode === 'OFF' ? policy : { ...policy, mode: 'SHADOW' as const },
        ])
      );
      if (candidate.definition || !policies.has(scopeKey))
        policies.set(
          scopeKey,
          compilePolicy({
            scopeKey,
            serviceId: request.serviceId ?? null,
            mode: 'SHADOW',
            revision: 0,
            definition: candidate.definition ?? DEFAULT_NOISE_CONTROL_DEFINITION,
          })
        );
      const serviceTeams = new Map(snapshot.serviceTeams);
      for (const [serviceId, teamId] of candidate.serviceTeams ?? [])
        serviceTeams.set(serviceId, teamId);
      let topology = snapshot.topology;
      if (candidate.definition?.storm?.topology) {
        const edges = await loadActiveEdges(prisma);
        const mutableTopology = new Map(snapshot.topology);
        const candidates = new Set<string>(alerts.map(a => a.serviceId));
        if (request.serviceId) candidates.add(request.serviceId);
        for (const edge of edges) {
          candidates.add(edge.upstreamServiceId);
          candidates.add(edge.downstreamServiceId);
        }
        const globalPol = policies.get(GLOBAL_NOISE_SCOPE_KEY);
        for (const sid of candidates) {
          const eff = policies.get(noiseScopeKey(sid)) ?? globalPol;
          if (eff?.definition.storm.enabled && eff.definition.storm.topology) {
            mutableTopology.set(sid, topologyScope(edges, sid) ?? [sid]);
          }
        }
        topology = mutableTopology;
      }
      snapshot = {
        ...snapshot,
        policies,
        windows: [...(candidate.windows ?? []), ...snapshot.windows],
        rules: [...(candidate.rules ?? []), ...snapshot.rules],
        serviceTeams,
        topology,
      };
    } else {
      // Preview what the saved controls would do, honoring explicit per-service OFF overrides.
      const policies = new Map(
        [...snapshot.policies].map(([key, policy]) => [
          key,
          policy.mode === 'OFF' ? policy : { ...policy, mode: 'SHADOW' as const },
        ])
      );
      snapshot = { ...snapshot, policies };
    }

    // In-memory history for the lookups: rows are replayed in time order, so "earlier" means already seen.
    const seen: Row[] = [];
    const firstAlertOfIncident = new Map<string, string>();
    for (const row of alerts) {
      if (!row.incidentId) continue;
      if (!firstAlertOfIncident.has(row.incidentId))
        firstAlertOfIncident.set(row.incidentId, row.alertId);
    }
    const labelsOf = (raw: unknown): Record<string, string> | null =>
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? Object.fromEntries(
            Object.entries(raw as Record<string, unknown>).filter(
              (e): e is [string, string] => typeof e[1] === 'string'
            )
          )
        : null;
    /** Rows already replayed, newest first, back to `since`. */
    function* recentRows(since: Date): Generator<Row> {
      for (let i = seen.length - 1; i >= 0; i -= 1) {
        const row = seen.at(i);
        if (!row || row.createdAt < since) return;
        yield row;
      }
    }
    const opensIncident = (row: Row) =>
      row.incidentId !== null
        ? firstAlertOfIncident.get(row.incidentId) === row.alertId
        : row.status === 'TRIGGERED' && hasPayloadContext(row.payload);
    /** Incidents this replay grouped under a storm parent: never parents themselves, as in the live lookup. */
    const stormChildren = new Set<string>();
    const lookups: PrePagingLookups = {
      async findOpenIncidentByFingerprint(serviceId, hash, since) {
        for (const row of recentRows(since))
          if (
            row.incidentId !== null &&
            row.serviceId === serviceId &&
            row.fingerprintHash === hash &&
            row.status === 'TRIGGERED'
          )
            return { id: row.incidentId, labels: labelsOf(row.labels) };
        return null;
      },
      async countRecentIncidents(serviceIds, since) {
        const ids = new Set<string>();
        for (const row of recentRows(since))
          if (serviceIds.includes(row.serviceId) && opensIncident(row))
            ids.add(syntheticKey(row));
        return ids.size;
      },
      async findStormParent(serviceIds, since, preferServiceId) {
        let parent: Row | null = null;
        // Same order as the live lookup: the alert's own service first, then the earliest.
        for (const row of recentRows(since))
          if (
            row.incidentId !== null &&
            serviceIds.includes(row.serviceId) &&
            opensIncident(row) &&
            !stormChildren.has(row.incidentId) &&
            (!parent || row.serviceId === preferServiceId || parent.serviceId !== preferServiceId)
          )
            parent = row;
        return parent && parent.incidentId ? { id: parent.incidentId } : null;
      },
      async recentAlertStatuses(serviceId, key, since, limit) {
        const statuses: string[] = [];
        for (const row of recentRows(since)) {
          if (statuses.length >= limit) break;
          if (
            row.serviceId === serviceId &&
            (row.dedupKey === key.dedupKey ||
              (key.fingerprintHash !== null && row.fingerprintHash === key.fingerprintHash))
          )
            statuses.push(row.status);
        }
        return statuses;
      },
    };

    const outcome: SimulationOutcome = {
      runId: run.id,
      days,
      incidentsEvaluated: 0,
      alertsScanned: alerts.length,
      truncated,
      pagesAvoided: 0,
      downgraded: 0,
      held: 0,
      transformed: 0,
      failOpen: 0,
      highUrgencyExempt: 0,
      guardedCritical: 0,
      byControl: {},
      byAction: {},
      bySource: {},
      matchedRules: {},
      examples: [],
      coverage: {
        totalAlertsInWindow: totalInWindow,
        alertsReplayed: 0,
        droppedAlertsIncluded: 0,
        excluded: {
          truncatedByLimit: Math.max(0, totalInWindow - alerts.length),
          missingContext: 0,
          nonTriggerOrDuplicateAlert: 0,
          otherServicesScope: otherServicesCount,
        },
        gaps: [],
      },
    };
    for (const row of alerts) {
      const isLinkedFirst =
        row.incidentId !== null && firstAlertOfIncident.get(row.incidentId) === row.alertId;
      const isDroppedTrigger = row.incidentId === null && row.status === 'TRIGGERED';
      const hasContext = !isDroppedTrigger || hasPayloadContext(row.payload);
      if (isDroppedTrigger && !hasContext) {
        outcome.coverage.excluded.missingContext += 1;
        seen.push(row);
        continue;
      }
      if ((isLinkedFirst && row.status === 'TRIGGERED') || (isDroppedTrigger && hasContext)) {
        const payload = (row.payload ?? {}) as Record<string, unknown>;
        const derivedUrgency = row.urgency ?? fallbackDroppedUrgency(row.severity);
        const input: PrePagingInput = {
          serviceId: row.serviceId,
          teamId: row.teamId,
          source: typeof payload.source === 'string' ? payload.source : 'unknown',
          summary: typeof payload.summary === 'string' ? payload.summary : '',
          severity: row.severity,
          urgency: derivedUrgency,
          labels: labelsOf(row.labels) ?? {},
          resourceKey: row.resourceKey,
          fingerprintHash: row.fingerprintHash,
          dedupKey: row.dedupKey ?? row.alertId,
          receivedAt: row.createdAt,
        };
        const decision = await evaluatePrePagingControls(input, snapshot, lookups, {
          now: row.createdAt,
          deadlineMs: 250,
        });
        outcome.incidentsEvaluated += 1;
        outcome.coverage.alertsReplayed += 1;
        if (row.incidentId === null) outcome.coverage.droppedAlertsIncluded += 1;
        if (
          decision.action === 'NONE' &&
          input.urgency === 'HIGH' &&
          !resolvePolicy(snapshot, input.serviceId)?.definition.allowHighUrgency
        )
          outcome.highUrgencyExempt += 1;
        if (decision.action === 'GROUP_CHILD') stormChildren.add(syntheticKey(row));
        if (decision.failOpen && decision.failOpen.reason !== 'off') outcome.failOpen += 1;
        const rowPolicy = resolvePolicy(snapshot, input.serviceId);
        if (rowPolicy && decideStatic(input, rowPolicy, snapshot, row.createdAt).guarded.length > 0)
          outcome.guardedCritical += 1;
        // Orchestration rules run in order and stop at the first DROP or SUPPRESS, as in the hook; a
        // critical alert passes a rule that does not cover critical.
        const critical = isCriticalAlert(input.urgency, input.severity);
        for (const rule of rowPolicy?.orchestration ?? []) {
          if (!matchesAll(rule.conditions, input)) continue;
          outcome.matchedRules[rule.id] = (outcome.matchedRules[rule.id] ?? 0) + 1;
          if (
            rule.actions.some(action => action.type === 'DROP' || action.type === 'SUPPRESS') &&
            !(critical && !rule.coversCritical)
          )
            break;
        }
        if (decision.action !== 'NONE') {
          outcome.byAction[decision.action] = (outcome.byAction[decision.action] ?? 0) + 1;
          if (decision.control)
            outcome.byControl[decision.control] = (outcome.byControl[decision.control] ?? 0) + 1;
          if (decision.sourceId)
            outcome.bySource[decision.sourceId] = (outcome.bySource[decision.sourceId] ?? 0) + 1;
          if (['SUPPRESS', 'DROP', 'APPEND', 'GROUP_CHILD'].includes(decision.action))
            outcome.pagesAvoided += 1;
          if (decision.action === 'DOWNGRADE') outcome.downgraded += 1;
          if (decision.action === 'HOLD') outcome.held += 1;
          if (decision.action === 'TRANSFORM') outcome.transformed += 1;
          if (outcome.examples.length < 10)
            outcome.examples.push({
              incidentId: row.incidentId,
              alertId: row.alertId,
              ...(row.incidentId === null ? { dropped: true } : {}),
              serviceId: row.serviceId,
              summary: input.summary.slice(0, 140),
              action: decision.action,
              control: decision.control,
              reason: decision.reason,
              at: row.createdAt,
            });
        }
      } else {
        outcome.coverage.excluded.nonTriggerOrDuplicateAlert += 1;
      }
      seen.push(row);
    }
    if (outcome.coverage.excluded.truncatedByLimit > 0) {
      outcome.coverage.gaps.push(
        `${outcome.coverage.excluded.truncatedByLimit.toLocaleString('en-US')} older alerts in the window were excluded by the ${SIMULATION_MAX_ALERTS.toLocaleString('en-US')}-alert replay limit.`
      );
    }
    if (outcome.coverage.excluded.missingContext > 0) {
      outcome.coverage.gaps.push(
        `${outcome.coverage.excluded.missingContext} previously dropped alert${outcome.coverage.excluded.missingContext === 1 ? ' lacks' : 's lack'} payload context and could not be replayed.`
      );
    }
    if (outcome.coverage.droppedAlertsIncluded > 0) {
      outcome.coverage.gaps.push(
        `${outcome.coverage.droppedAlertsIncluded} previously dropped alert${outcome.coverage.droppedAlertsIncluded === 1 ? ' was' : 's were'} replayed from stored payloads with inferred urgency (no incident existed).`
      );
    }
    if (outcome.coverage.excluded.nonTriggerOrDuplicateAlert > 0) {
      outcome.coverage.gaps.push(
        `${outcome.coverage.excluded.nonTriggerOrDuplicateAlert} resolved or follow-up alert${outcome.coverage.excluded.nonTriggerOrDuplicateAlert === 1 ? '' : 's'} were used as history only and not counted as new incident candidates.`
      );
    }
    if (
      request.serviceId &&
      (snapshot.topology.get(request.serviceId)?.length ?? 0) > 1 &&
      otherServicesCount > 0
    ) {
      outcome.coverage.gaps.push(
        `${otherServicesCount} alerts on other services were outside this single-service replay, so cross-service storm correlation may be undercounted.`
      );
    }
    await prisma.intelligenceEvaluationRun.update({
      where: { id: run.id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        metrics: {
          kind: 'prepaging',
          engineVersion: INTELLIGENCE_ENGINE_VERSION,
          serviceId: request.serviceId ?? null,
          candidate: Boolean(request.candidate),
          truncated,
          incidentsEvaluated: outcome.incidentsEvaluated,
          alertsScanned: outcome.alertsScanned,
          pagesAvoided: outcome.pagesAvoided,
          downgraded: outcome.downgraded,
          held: outcome.held,
          transformed: outcome.transformed,
          failOpen: outcome.failOpen,
          guardedCritical: outcome.guardedCritical,
          byControl: outcome.byControl,
          byAction: outcome.byAction,
          coverage: outcome.coverage as unknown as Prisma.InputJsonValue,
        },
      },
    });
    return outcome;
  } catch (error) {
    await prisma.intelligenceEvaluationRun
      .update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          completedAt: new Date(),
          error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
        },
      })
      .catch(() => undefined);
    throw error;
  }
}
