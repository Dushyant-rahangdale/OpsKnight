import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { run } from './queries';
import { INCIDENT_ALIAS, type AnalyticsScope } from './scope';
import type { AnalyticsWindow } from './window';

/**
 * Operational sections for report dashboards that the Analytics overview does not show:
 * escalation depth, shift overrides, runbook runs, status-page reach and MCP usage.
 * Same contract as queries.ts: scoped, aggregated in SQL, half-open window [start, end).
 */

const n = (value: unknown) => Number(value ?? 0);
const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);

// ---------------------------------------------------------------- Escalation depth

export type EscalationLevelsSection = {
  /** Incidents whose deepest notified step was level N (1-based); the last bucket is "6+". */
  levels: Array<{ level: number; incidents: number }>;
  /** Incidents in the window with at least one notified step. */
  notified: number;
};

export async function queryEscalationLevels(
  scope: AnalyticsScope,
  window: AnalyticsWindow
): Promise<EscalationLevelsSection> {
  const i = Prisma.raw(INCIDENT_ALIAS);
  const rows = await run<Array<{ level: number; incidents: number }>>(Prisma.sql`
    WITH deepest AS (
      SELECT a."incidentId", MAX(a."stepIndex") + 1 AS level
      FROM "EscalationStepAttempt" a
      JOIN "Incident" ${i} ON ${i}."id" = a."incidentId"
      WHERE a."notifiedAt" IS NOT NULL
        AND ${i}."createdAt" >= ${window.start} AND ${i}."createdAt" < ${window.end}
        ${scope.incidentSql}
      GROUP BY a."incidentId"
    )
    SELECT LEAST(level, 6)::int AS level, COUNT(*)::int AS incidents
    FROM deepest GROUP BY 1 ORDER BY 1`);
  const levels = rows.map(row => ({ level: n(row.level), incidents: n(row.incidents) }));
  return { levels, notified: levels.reduce((sum, row) => sum + row.incidents, 0) };
}

// ---------------------------------------------------------------- Overrides

export async function queryOverrides(
  scope: AnalyticsScope,
  window: AnalyticsWindow
): Promise<{ overrides: number; previous: number }> {
  const [overrides, previous] = await Promise.all([
    prisma.onCallOverride.count({
      where: { schedule: scope.scheduleWhere, start: { gte: window.start, lt: window.end } },
    }),
    window.hasPrevious
      ? prisma.onCallOverride.count({
          where: {
            schedule: scope.scheduleWhere,
            start: { gte: window.previousStart, lt: window.previousEnd },
          },
        })
      : Promise.resolve(0),
  ]);
  return { overrides, previous };
}

// ---------------------------------------------------------------- Runbooks

const FINISHED = ['SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT'] as const;

export type RunbookSection = {
  runs: number;
  finished: number;
  succeeded: number;
  successRate: number | null;
  automatedShare: number | null;
  byStatus: Array<{ status: string; runs: number }>;
  top: Array<{
    id: string;
    name: string;
    runs: number;
    successRate: number | null;
    medianMs: number | null;
  }>;
};

/**
 * Runbook runs started in the window. Workspace-wide (callers check runbook read access);
 * narrowed to the filtered services when the dashboard has a service filter.
 */
export async function queryRunbooks(
  window: AnalyticsWindow,
  serviceIds: readonly string[]
): Promise<RunbookSection> {
  const services = serviceIds.length
    ? Prisma.sql`AND e."serviceId" = ANY(${[...serviceIds]}::text[])`
    : Prisma.empty;
  const where = Prisma.sql`e."createdAt" >= ${window.start} AND e."createdAt" < ${window.end} ${services}`;
  const [statusRows, triggerRows, topRows] = await Promise.all([
    run<Array<{ status: string; runs: number }>>(Prisma.sql`
      SELECT e."status"::text AS status, COUNT(*)::int AS runs
      FROM "RunbookExecution" e WHERE ${where} GROUP BY 1 ORDER BY 2 DESC`),
    run<Array<{ automated: number; total: number }>>(Prisma.sql`
      SELECT COUNT(*) FILTER (WHERE e."triggeredByType" <> 'USER')::int AS automated,
        COUNT(*)::int AS total
      FROM "RunbookExecution" e WHERE ${where}`),
    run<
      Array<{
        id: string;
        name: string;
        runs: number;
        succeeded: number;
        finished: number;
        median_ms: number | null;
      }>
    >(Prisma.sql`
      SELECT r."id", r."name", COUNT(*)::int AS runs,
        COUNT(*) FILTER (WHERE e."status" = 'SUCCEEDED')::int AS succeeded,
        COUNT(*) FILTER (WHERE e."status"::text = ANY(${[...FINISHED]}::text[]))::int AS finished,
        PERCENTILE_CONT(0.5) WITHIN GROUP (
          ORDER BY EXTRACT(EPOCH FROM (e."completedAt" - e."startedAt")) * 1000
        ) FILTER (WHERE e."completedAt" IS NOT NULL AND e."startedAt" IS NOT NULL) AS median_ms
      FROM "RunbookExecution" e JOIN "Runbook" r ON r."id" = e."runbookId"
      WHERE ${where}
      GROUP BY r."id", r."name" ORDER BY runs DESC LIMIT 10`),
  ]);
  const byStatus = statusRows.map(row => ({ status: row.status, runs: n(row.runs) }));
  const runs = byStatus.reduce((sum, row) => sum + row.runs, 0);
  const finished = byStatus
    .filter(row => (FINISHED as readonly string[]).includes(row.status))
    .reduce((sum, row) => sum + row.runs, 0);
  const succeeded = byStatus.find(row => row.status === 'SUCCEEDED')?.runs ?? 0;
  return {
    runs,
    finished,
    succeeded,
    successRate: pct(succeeded, finished),
    automatedShare: pct(n(triggerRows[0]?.automated), n(triggerRows[0]?.total)),
    byStatus,
    top: topRows.map(row => ({
      id: row.id,
      name: row.name,
      runs: n(row.runs),
      successRate: pct(n(row.succeeded), n(row.finished)),
      medianMs: row.median_ms === null ? null : Number(row.median_ms),
    })),
  };
}

// ---------------------------------------------------------------- Status pages

export type StatusPageSection = {
  active: number;
  newInWindow: number;
  undeliverable: number;
  bounceRate: number | null;
  announcements: number;
};

/** Workspace-wide subscriber reach; callers check status-page subscriber read access. */
export async function queryStatusPages(window: AnalyticsWindow): Promise<StatusPageSection> {
  const [byState, newInWindow, announcements] = await Promise.all([
    prisma.statusPageSubscription.groupBy({ by: ['state'], _count: { _all: true } }),
    prisma.statusPageSubscription.count({
      where: { subscribedAt: { gte: window.start, lt: window.end } },
    }),
    prisma.statusPageAnnouncement.count({
      where: { publishAt: { gte: window.start, lt: window.end } },
    }),
  ]);
  const count = (...states: string[]) =>
    byState
      .filter(row => states.includes(row.state))
      .reduce((sum, row) => sum + row._count._all, 0);
  const active = count('ACTIVE');
  const undeliverable = count('BOUNCED', 'COMPLAINED', 'SUPPRESSED');
  return {
    active,
    newInWindow,
    undeliverable,
    bounceRate: pct(undeliverable, active + undeliverable),
    announcements,
  };
}

// ---------------------------------------------------------------- MCP

/** Outcomes that mean the request did what it was asked (mirrors the MCP settings usage tab). */
const MCP_SUCCESS = ['served', 'task_created', 'subscription_opened'];
const MCP_TIMED = ['served', 'tool_error', 'task_created', 'result_too_large'];

export type McpSection = {
  calls: number;
  failed: number;
  errorRate: number | null;
  p95Ms: number | null;
  byTool: Array<{ tool: string; calls: number; failed: number }>;
};

/** Fleet-wide MCP usage; administrators only (callers check). */
export async function queryMcp(window: AnalyticsWindow): Promise<McpSection> {
  const where = Prisma.sql`"at" >= ${window.start} AND "at" < ${window.end}`;
  const [totals, byTool] = await Promise.all([
    run<Array<{ calls: number; failed: number; p95: number | null }>>(Prisma.sql`
      SELECT COUNT(*)::int AS calls,
        COUNT(*) FILTER (WHERE NOT ("outcome" = ANY(${MCP_SUCCESS}::text[])))::int AS failed,
        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY "durationMs")
          FILTER (WHERE "outcome" = ANY(${MCP_TIMED}::text[])) AS p95
      FROM "McpCallLog" WHERE ${where}`),
    run<Array<{ tool: string; calls: number; failed: number }>>(Prisma.sql`
      SELECT "tool", COUNT(*)::int AS calls,
        COUNT(*) FILTER (WHERE NOT ("outcome" = ANY(${MCP_SUCCESS}::text[])))::int AS failed
      FROM "McpCallLog" WHERE ${where} AND "tool" <> 'none'
      GROUP BY 1 ORDER BY 2 DESC LIMIT 15`),
  ]);
  const calls = n(totals[0]?.calls);
  const failed = n(totals[0]?.failed);
  return {
    calls,
    failed,
    errorRate: pct(failed, calls),
    p95Ms: totals[0]?.p95 === null || totals[0]?.p95 === undefined ? null : Number(totals[0].p95),
    byTool: byTool.map(row => ({ tool: row.tool, calls: n(row.calls), failed: n(row.failed) })),
  };
}

// ---------------------------------------------------------------- SLO burn alerts

/** Burn-rate alerts that escalated to a ticket or a page in the window, on services in scope. */
export async function querySloBurnAlerts(
  scope: AnalyticsScope,
  window: AnalyticsWindow
): Promise<{ alerts: number; pages: number; policies: number; previous: number }> {
  const where = (from: Date, to: Date) => ({
    to: { in: ['TICKET', 'PAGE'] },
    at: { gte: from, lt: to },
    policy: { service: scope.serviceWhere },
  });
  const [byState, previous, policies] = await Promise.all([
    prisma.sloAlertTransition.groupBy({
      by: ['to'],
      where: where(window.start, window.end),
      _count: { _all: true },
    }),
    window.hasPrevious
      ? prisma.sloAlertTransition.count({ where: where(window.previousStart, window.previousEnd) })
      : Promise.resolve(0),
    prisma.sloAlertPolicy.count({ where: { enabled: true, service: scope.serviceWhere } }),
  ]);
  const alerts = byState.reduce((sum, row) => sum + row._count._all, 0);
  const pages = byState.find(row => row.to === 'PAGE')?._count._all ?? 0;
  return { alerts, pages, policies, previous };
}
