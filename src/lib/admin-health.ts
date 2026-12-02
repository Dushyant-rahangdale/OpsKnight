import 'server-only';

import fs from 'node:fs';
import path from 'node:path';
import prisma from '@/lib/prisma';
import { APP_VERSION } from '@/lib/version';
import { getMetricsByIntegration, getMetricsSummary } from '@/lib/integrations/metrics';
import { getJobWorkerStatus } from '@/lib/job-worker';
import { collectIngestionQueueMetrics } from '@/lib/ingestion/metrics';
import { getRealtimeControlPlaneStatus } from '@/lib/realtime-change-control-plane';
import { isProductionAuthOriginSafe, resolveAuthPublicOrigin } from '@/lib/auth-public-origin';
import { validateEncryptionKeyConfiguration } from '@/lib/encryption-key-validation';

export type HealthLevel = 'healthy' | 'degraded' | 'unhealthy' | 'unknown' | 'informational';
export type HealthCategory = 'database' | 'workers' | 'alerting' | 'security' | 'platform';

/** Stable documentation channel using the current operator-guide structure. */
export const ADMIN_HEALTH_GUIDES = {
  monitoring: 'https://opsknight.com/docs/latest/operate/reliability/health-and-metrics/',
  scalability: 'https://opsknight.com/docs/latest/operate/capacity/scaling-signals/',
  migrations: 'https://opsknight.com/docs/latest/operate/upgrades/database-migrations/',
  maintenance: 'https://opsknight.com/docs/latest/operate/data/maintenance-and-retention/',
  sla: 'https://opsknight.com/docs/latest/guides/incidents/configure-incident-sla/',
  encryption: 'https://opsknight.com/docs/latest/operate/security/hardening/',
  upgrades: 'https://opsknight.com/docs/latest/operate/upgrades/upgrade/',
} as const;

export type CheckTelemetry = {
  latencyMs?: number;
  latencyThresholdMs?: number;
  poolUtilization?: {
    used: number;
    max: number;
    percent: number;
    active: number;
    sizeFormatted: string;
    longTx: number;
  };
  queueDistribution?: {
    pending: number;
    processing: number;
    failed: number;
    overdue: number;
    stale: number;
  };
  slaMetrics?: {
    p95Ms: number | null;
    p50Ms: number | null;
    avgMs: number | null;
    sampleCount: number;
    windowLabel?: '1h' | '24h';
    p95Ms24h?: number | null;
    sampleCount24h?: number;
    maxMs?: number | null;
    slowCount?: number;
    slowRate24h?: number;
    trend?: 'improving' | 'stable' | 'regressing' | 'insufficient-data';
    byDataSource?: Record<
      'live' | 'rollup' | 'hybrid',
      {
        sampleCount1h: number;
        sampleCount24h: number;
        p95Ms1h: number | null;
        p95Ms24h: number | null;
      }
    >;
  };
  rawPayload?: Record<string, unknown>;
};

export type AdminHealthCheck = {
  id: string;
  label: string;
  category: HealthCategory;
  status: HealthLevel;
  summary: string;
  details: string[];
  action?: { label: string; href: string };
  commandSnippet?: {
    command: string;
    description?: string;
    steps?: string[];
  };
  telemetry?: CheckTelemetry;
  /** Where the evidence originates. Prevents replica-local state being mistaken for cluster truth. */
  scope?: 'cluster' | 'replica' | 'configuration' | 'external';
  observedAt?: string;
  impact?: string;
  /** False for informative signals that are not expected on every deployment role. */
  required?: boolean;
  /** Set when the check was not run because a check it depends on failed. */
  blockedBy?: string;
};

export type HealthHistorySample = {
  timestamp: string;
  hourLabel: string;
  status: HealthLevel;
  scorePercent: number;
  reason?: string;
  /** Ids of the checks that were not passing in this period. */
  issues?: string[];
  /** True when no recorded sample covers the period and it was inferred from failure counts. */
  estimated?: boolean;
};

export type AdminHealthReport = {
  generatedAt: string;
  durationMs?: number;
  overall: HealthLevel;
  scorePercent?: number;
  knownSignalPercent?: number;
  checks: AdminHealthCheck[];
  history?: HealthHistorySample[];
  /** Seven daily bars built from recorded samples only. */
  history7d?: HealthHistorySample[];
};

type MigrationRow = {
  migration_name: string;
  started_at: Date;
  finished_at: Date | null;
  rolled_back_at: Date | null;
};

type DatabaseCapacityRow = {
  databaseName: string;
  sizeBytes: string;
  maxConnections: number;
  usedConnections: number;
  activeConnections: number;
  longTransactions: number;
};

type SlaPerformanceSummaryRow = {
  dataSource: string | null;
  sampleCount24h: number;
  sampleCount1h: number;
  p50Ms24h: number | null;
  p95Ms24h: number | null;
  avgMs24h: number | null;
  maxMs24h: number | null;
  slowCount24h: number;
  avgIncidents24h: number | null;
  p50Ms1h: number | null;
  p95Ms1h: number | null;
  p95MsPrior23h: number | null;
  avgMs1h: number | null;
  maxMs1h: number | null;
  slowCount1h: number;
  avgIncidents1h: number | null;
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Jobs this long past their schedule are late; ordinary queue latency is not. */
const JOB_OVERDUE_GRACE_MS = 5 * MINUTE;
/** Escalation timers fire on the scheduler tick; this much lateness is normal. */
export const ESCALATION_OVERDUE_GRACE_MS = 2 * MINUTE;
/** Failures in the last hour that turn the jobs check from degraded to unhealthy. */
export const JOB_FAILURES_UNHEALTHY_PER_HOUR = 5;
/** Notifications due but unsent for 5+ minutes that turn the check from degraded to unhealthy. */
export const NOTIFICATIONS_STUCK_UNHEALTHY = 10;

/** One transient failure or a moment of queue latency must not flip the card; a pattern does. */
export function backgroundJobsStatus(input: {
  staleProcessing: number;
  failedLastHour: number;
  overdue: number;
}): HealthLevel {
  if (input.staleProcessing > 0 || input.failedLastHour >= JOB_FAILURES_UNHEALTHY_PER_HOUR) {
    return 'unhealthy';
  }
  return input.failedLastHour > 0 || input.overdue > 0 ? 'degraded' : 'healthy';
}

/** Share of a day's notifications that may fail (bad numbers, bounced mail) before the card degrades. */
export const NOTIFICATION_FAILURE_RATE_DEGRADED = 0.05;

/** A failure in the last hour or a high daily failure rate degrades; one old failure does not. */
export function notificationsStatus(input: {
  incompleteProviders: number;
  stuck: number;
  failedLastHour: number;
  failed24h: number;
  total24h: number;
}): HealthLevel {
  if (input.incompleteProviders > 0 || input.stuck >= NOTIFICATIONS_STUCK_UNHEALTHY) {
    return 'unhealthy';
  }
  const failureRate24h = input.total24h > 0 ? input.failed24h / input.total24h : 0;
  return input.stuck > 0 ||
    input.failedLastHour > 0 ||
    failureRate24h >= NOTIFICATION_FAILURE_RATE_DEGRADED
    ? 'degraded'
    : 'healthy';
}

/** Received events older than this and still waiting mean the ingestion consumer is not keeping up. */
export const INGESTION_BACKLOG_DEGRADED_SECONDS = 5 * 60;

/**
 * A DEAD receipt is a dead letter: it also blocks every later event for the same alert identity
 * until someone replays or archives it, so one is already an outage for that source.
 */
export function ingestionStatus(input: {
  dead: number;
  oldestWaitingSeconds: number;
}): HealthLevel {
  if (input.dead > 0) return 'unhealthy';
  return input.oldestWaitingSeconds > INGESTION_BACKLOG_DEGRADED_SECONDS ? 'degraded' : 'healthy';
}

function ageLabel(date: Date | null): string {
  if (!date) return 'never';
  const ageMs = Math.max(0, Date.now() - date.getTime());
  if (ageMs < MINUTE) return 'less than a minute ago';
  if (ageMs < HOUR) return `${Math.floor(ageMs / MINUTE)} minutes ago`;
  if (ageMs < 24 * HOUR) return `${Math.floor(ageMs / HOUR)} hours ago`;
  return `${Math.floor(ageMs / (24 * HOUR))} days ago`;
}

function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin.toLowerCase();
  } catch {
    return null;
  }
}

export function compareVersions(current: string, latest: string): number {
  const parts = (version: string) =>
    version
      .replace(/^v/, '')
      .split('-')[0]
      .split('.')
      .map(value => Number.parseInt(value, 10) || 0);
  const left = parts(current);
  const right = parts(latest);
  const maxLen = Math.max(left.length, right.length);
  for (let index = 0; index < maxLen; index += 1) {
    const lVal = left.at(index) ?? 0;
    const rVal = right.at(index) ?? 0;
    const difference = lVal - rVal;
    if (difference !== 0) return difference;
  }
  // Semver: a pre-release (2.2.0-rc.1) is older than its release (2.2.0).
  const preRelease = (version: string) => version.replace(/^v/, '').split('-').slice(1).join('-');
  const leftPre = preRelease(current);
  const rightPre = preRelease(latest);
  if (leftPre === rightPre) return 0;
  if (!leftPre) return 1;
  if (!rightPre) return -1;
  return leftPre.localeCompare(rightPre, undefined, { numeric: true });
}

function byteLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GiB`;
}

export function healthDurationLabel(milliseconds: number | null | undefined): string {
  if (milliseconds === null || milliseconds === undefined) return 'no samples';
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  if (milliseconds < MINUTE) return `${(milliseconds / 1000).toFixed(1)} s`;
  const minutes = Math.floor(milliseconds / MINUTE);
  const seconds = Math.round((milliseconds % MINUTE) / 1000);
  return `${minutes}m ${seconds}s`;
}

/** Keep diagnostics actionable without reflecting credentials, URLs, or driver internals. */
function safeErrorKind(error: unknown): string {
  if (!(error instanceof Error)) return 'Unexpected database error';
  const name = error.name.replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 80);
  return name
    ? `${name} (see restricted server logs)`
    : 'Database error (see restricted server logs)';
}

/** Release lookups are cached so live refresh never hits GitHub (60/h/IP) or waits out a dead network. */
const RELEASE_CACHE_TTL_MS = 6 * HOUR;
const RELEASE_FAILURE_TTL_MS = 15 * MINUTE;
let releaseCache: { value: string | null; expiresAt: number } | null = null;

async function latestRelease(): Promise<string | null> {
  if (releaseCache && releaseCache.expiresAt > Date.now()) return releaseCache.value;
  const value = await fetchLatestRelease();
  releaseCache = {
    value,
    expiresAt: Date.now() + (value ? RELEASE_CACHE_TTL_MS : RELEASE_FAILURE_TTL_MS),
  };
  return value;
}

async function fetchLatestRelease(): Promise<string | null> {
  try {
    const response = await fetch(
      'https://api.github.com/repos/opsknight-labs/OpsKnight/releases/latest',
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'OpsKnight-Health-Center' },
        signal: AbortSignal.timeout(3000),
      }
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { tag_name?: string };
    return body.tag_name || null;
  } catch {
    return null;
  }
}

export const CHECK_WEIGHTS: Record<string, number> = {
  database: 10,
  migrations: 10,
  encryption: 10,
  scheduler: 10,
  jobs: 5,
  escalations: 5,
  'database-capacity': 5,
  rollups: 5,
  'integration-control-plane': 5,
  'worker-replica': 3,
  realtime: 3,
  notifications: 3,
  ingestion: 5,
  'maintenance-windows': 5,
  integrations: 3,
  'public-url': 3,
  'sla-performance': 1,
  'paging-configuration': 1,
  version: 1,
};

/** Checks that read PostgreSQL; listed as "not checked" when the database is down. */
const DATABASE_BACKED_CHECKS: Pick<AdminHealthCheck, 'id' | 'label' | 'category'>[] = [
  { id: 'database-capacity', label: 'Database capacity', category: 'database' },
  { id: 'migrations', label: 'Database migrations', category: 'database' },
  { id: 'scheduler', label: 'Scheduler and workers', category: 'workers' },
  { id: 'jobs', label: 'Background jobs', category: 'workers' },
  { id: 'sla-performance', label: 'SLA query performance', category: 'workers' },
  { id: 'escalations', label: 'Escalation backlog', category: 'workers' },
  { id: 'paging-configuration', label: 'Paging configuration coverage', category: 'alerting' },
  { id: 'notifications', label: 'Notification providers', category: 'alerting' },
  { id: 'integrations', label: 'Inbound integrations', category: 'alerting' },
  { id: 'ingestion', label: 'Event ingestion', category: 'alerting' },
  { id: 'maintenance-windows', label: 'Maintenance windows', category: 'alerting' },
  { id: 'public-url', label: 'Public authentication origin', category: 'security' },
  { id: 'rollups', label: 'Analytics rollup freshness', category: 'workers' },
  {
    id: 'integration-control-plane',
    label: 'Integration delivery control plane',
    category: 'alerting',
  },
];

/** Display order of the report; checks run concurrently, so completion order is not stable. */
export const CHECK_ORDER: string[] = [
  'database',
  ...DATABASE_BACKED_CHECKS.slice(0, 12).map(check => check.id),
  'encryption',
  'version',
  'rollups',
  'integration-control-plane',
  'worker-replica',
  'realtime',
];

export type OperationalScoreResult = {
  scorePercent: number;
  overall: HealthLevel;
  criticalIssues: AdminHealthCheck[];
  warningIssues: AdminHealthCheck[];
};

export function calculateOperationalScore(checks: AdminHealthCheck[]): OperationalScoreResult {
  if (checks.length === 0) {
    return { scorePercent: 100, overall: 'unknown', criticalIssues: [], warningIssues: [] };
  }

  let totalWeight = 0;
  let weightedScore = 0;
  const criticalIssues: AdminHealthCheck[] = [];
  const warningIssues: AdminHealthCheck[] = [];

  for (const check of checks) {
    const weight = CHECK_WEIGHTS[check.id] ?? 3;
    const isCritical = weight >= 10;
    totalWeight += weight;

    if (check.status === 'unhealthy') {
      if (isCritical) criticalIssues.push(check);
      else warningIssues.push(check);
    } else if (check.status === 'degraded') {
      warningIssues.push(check);
      weightedScore += weight * 0.75;
    } else if (check.status === 'healthy' || check.status === 'informational') {
      weightedScore += weight;
    } else if (check.required === false) {
      weightedScore += weight;
    } else {
      warningIssues.push(check);
      weightedScore += weight * 0.5;
    }
  }

  const scorePercent =
    totalWeight > 0 ? Math.round((weightedScore / totalWeight) * 1000) / 10 : 100;
  let overall: HealthLevel = 'healthy';
  if (criticalIssues.length > 0 || scorePercent < 80) overall = 'unhealthy';
  else if (warningIssues.length > 0 || scorePercent < 98) overall = 'degraded';
  return { scorePercent, overall, criticalIssues, warningIssues };
}

export function overallStatus(checks: AdminHealthCheck[]): HealthLevel {
  return calculateOperationalScore(checks).overall;
}

/** Higher is worse; a bar shows the worst status that applies to its hour. */
function healthSeverity(level: HealthLevel): number {
  return level === 'unhealthy' ? 3 : level === 'degraded' ? 2 : level === 'unknown' ? 1 : 0;
}

const LEVEL_BY_SEVERITY: HealthLevel[] = ['healthy', 'unknown', 'degraded', 'unhealthy'];
/** Recorded samples are kept this long; the scheduler prunes older rows. */
export const HEALTH_SAMPLE_RETENTION_MS = 7 * 24 * HOUR;
/** How often the scheduler records a sample. */
export const HEALTH_SAMPLE_INTERVAL_MS = 5 * MINUTE;

type RecordedHour = { severity: number; minScore: number; failing: string[]; samples: number };

function failingReason(ids: string[], checks: AdminHealthCheck[]): string {
  if (ids.length === 0) return 'All recorded checks passing';
  const labels = ids.map(id => checks.find(check => check.id === id)?.label ?? id);
  return `Not passing: ${labels.slice(0, 3).join(', ')}${labels.length > 3 ? ` (+${labels.length - 3} more)` : ''}`;
}

/** Store this verdict so later history shows what was actually true, not an estimate. */
export async function recordHealthSample(report: AdminHealthReport): Promise<void> {
  const failingCheckIds = report.checks
    .filter(
      check =>
        check.required !== false && check.status !== 'healthy' && check.status !== 'informational'
    )
    .map(check => check.id);
  await prisma.systemHealthSample.create({
    data: {
      at: new Date(report.generatedAt),
      overall: report.overall,
      scorePercent: report.scorePercent ?? 0,
      failingCheckIds,
    },
  });
  await prisma.systemHealthSample.deleteMany({
    where: { at: { lt: new Date(Date.now() - HEALTH_SAMPLE_RETENTION_MS) } },
  });
}

export async function generate24HourHistory(
  checks: AdminHealthCheck[],
  overall: HealthLevel,
  now: Date
): Promise<HealthHistorySample[]> {
  return (await generateHealthHistory(checks, overall, now)).history;
}

export async function generateHealthHistory(
  checks: AdminHealthCheck[],
  overall: HealthLevel,
  now: Date
): Promise<{ history: HealthHistorySample[]; history7d: HealthHistorySample[] }> {
  // Fixed clock-hour buckets (UTC); the viewer's time zone is applied in the browser from `timestamp`.
  const currentHourStart = Math.floor(now.getTime() / HOUR) * HOUR;
  const since = new Date(currentHourStart - 23 * HOUR);
  const since7d = new Date(currentHourStart - (7 * 24 - 1) * HOUR);
  // Counted per hour in SQL: a provider outage must not load every failed row on each refresh.
  type HourlyFailures = { hour: Date; failures: number };
  type HourlySamples = {
    hour: Date;
    severity: number;
    minScore: number;
    samples: number;
    failing: string[] | null;
  };

  const historyResults = await Promise.allSettled([
    prisma.$queryRaw<HourlyFailures[]>`
      SELECT date_trunc('hour', "failedAt") AS hour, COUNT(*)::int AS failures
      FROM "BackgroundJob"
      WHERE status = 'FAILED' AND "failedAt" >= ${since}
      GROUP BY 1`,
    prisma.$queryRaw<HourlyFailures[]>`
      SELECT date_trunc('hour', "createdAt") AS hour, COUNT(*)::int AS failures
      FROM "InboundDelivery"
      WHERE status = 'FAILED' AND "createdAt" >= ${since}
      GROUP BY 1`,
    prisma.$queryRaw<HourlyFailures[]>`
      SELECT date_trunc('hour', "startedAt") AS hour, COUNT(*)::int AS failures
      FROM "NotificationDeliveryAttempt"
      WHERE outcome = 'FAILED' AND "startedAt" >= ${since}
      GROUP BY 1`,
  ]);
  // Its own query so a missing table (migration not applied yet) only falls back to estimates.
  const recordedRows = await prisma.$queryRaw<HourlySamples[]>`
      SELECT date_trunc('hour', s."at") AS hour,
        MAX(CASE s.overall WHEN 'unhealthy' THEN 3 WHEN 'degraded' THEN 2
          WHEN 'unknown' THEN 1 ELSE 0 END)::int AS severity,
        MIN(s."scorePercent")::double precision AS "minScore",
        COUNT(DISTINCT s.id)::int AS samples,
        array_remove(array_agg(DISTINCT f.id), NULL) AS failing
      FROM "SystemHealthSample" s
      LEFT JOIN LATERAL unnest(s."failingCheckIds") AS f(id) ON true
      WHERE s."at" >= ${since7d}
      GROUP BY 1`.catch(() => [] as HourlySamples[]);
  const recorded = new Map<number, RecordedHour>();
  for (const row of Array.isArray(recordedRows) ? recordedRows : []) {
    recorded.set(new Date(row.hour).getTime(), {
      severity: row.severity,
      minScore: Math.round(row.minScore * 10) / 10,
      failing: row.failing ?? [],
      samples: row.samples,
    });
  }
  const firstRecordedHour = recorded.size > 0 ? Math.min(...recorded.keys()) : null;
  const failuresPerHour = (result: PromiseSettledResult<HourlyFailures[]>) => {
    const counts = new Map<number, number>();
    if (result.status === 'fulfilled') {
      for (const row of result.value) counts.set(new Date(row.hour).getTime(), row.failures);
    }
    return counts;
  };
  const [jobResult, deliveryResult, notificationResult] = historyResults;
  const failedJobs = failuresPerHour(jobResult);
  const failedDeliveries = failuresPerHour(deliveryResult);
  const failedNotifications = failuresPerHour(notificationResult);
  const unavailableSources = historyResults.filter(result => result.status === 'rejected').length;
  const {
    scorePercent: liveScorePercent,
    criticalIssues,
    warningIssues,
  } = calculateOperationalScore(checks);
  const topCriticalIssue = criticalIssues[0]?.summary;
  const topWarningIssue = warningIssues[0]?.summary;
  const liveIssues = [...criticalIssues, ...warningIssues].map(check => check.id);

  const samples: HealthHistorySample[] = [];
  for (let i = 23; i >= 0; i--) {
    const windowStart = new Date(currentHourStart - i * HOUR);
    const hourLabel = `${windowStart.getUTCHours().toString().padStart(2, '0')}:00 UTC`;
    const hourlyFailedJobs = failedJobs.get(windowStart.getTime()) ?? 0;
    const hourlyFailedDeliveries = failedDeliveries.get(windowStart.getTime()) ?? 0;
    const hourlyFailedNotifications = failedNotifications.get(windowStart.getTime()) ?? 0;
    const recordedHour = recorded.get(windowStart.getTime());

    let status: HealthLevel = 'healthy';
    let scorePercent = 100;
    let reason = 'All systems operating normally';
    let issues: string[] | undefined;
    let estimated = false;
    let failuresSeen = true;
    if (recordedHour) {
      // What the checks actually said this hour, as recorded by the scheduler.
      status = LEVEL_BY_SEVERITY.at(recordedHour.severity) ?? 'unknown';
      scorePercent = recordedHour.minScore;
      reason = failingReason(recordedHour.failing, checks);
      issues = recordedHour.failing;
      failuresSeen = status !== 'healthy';
    } else if (firstRecordedHour !== null && windowStart.getTime() > firstRecordedHour && i > 0) {
      // Recording was running before this hour; a silent hour means the scheduler or database was down.
      status = 'unknown';
      scorePercent = 0;
      reason = 'No health sample was recorded; the scheduler or database was unavailable.';
      failuresSeen = false;
    } else {
      estimated = true;
      if (hourlyFailedJobs > 0) {
        status = 'degraded';
        scorePercent = Math.max(70, 100 - hourlyFailedJobs * 10);
        reason = `${hourlyFailedJobs} background job failure(s)`;
      } else if (hourlyFailedDeliveries > 0 || hourlyFailedNotifications > 0) {
        status = 'degraded';
        const totalErrors = hourlyFailedDeliveries + hourlyFailedNotifications;
        scorePercent = Math.max(75, 100 - totalErrors * 5);
        reason = `${totalErrors} delivery error(s)`;
      } else {
        failuresSeen = false;
      }
    }
    if (i === 0) {
      // The hour in progress shows the worst of what was seen this hour and what is true right now.
      const liveStatus = overall;
      if (!failuresSeen || healthSeverity(liveStatus) >= healthSeverity(status)) {
        status = liveStatus;
        scorePercent = failuresSeen ? Math.min(scorePercent, liveScorePercent) : liveScorePercent;
        issues = [...new Set([...(issues ?? []), ...liveIssues])];
        estimated = false;
        reason =
          liveStatus === 'healthy'
            ? 'All diagnostic signals passing'
            : topCriticalIssue ||
              topWarningIssue ||
              (liveStatus === 'degraded'
                ? 'Operational with warnings'
                : 'Critical diagnostic error');
      }
    } else if (estimated && !failuresSeen && unavailableSources > 0) {
      status = 'unknown';
      scorePercent = 0;
      reason = `${unavailableSources} historical evidence source(s) unavailable`;
    } else if (estimated && !failuresSeen) {
      reason = 'No durable job or delivery failures recorded';
    }
    samples.push({
      timestamp: windowStart.toISOString(),
      hourLabel,
      status,
      scorePercent,
      reason,
      ...(issues ? { issues } : {}),
      ...(estimated ? { estimated } : {}),
    });
  }

  // Seven 24-hour bars ending with the current hour, from recorded samples only.
  const history7d: HealthHistorySample[] = [];
  for (let day = 6; day >= 0; day--) {
    const lastHour = currentHourStart - day * 24 * HOUR;
    const firstHour = lastHour - 23 * HOUR;
    let severity = day === 0 ? healthSeverity(overall) : -1;
    let minScore = day === 0 ? liveScorePercent : 100;
    const failing = new Set<string>(day === 0 ? liveIssues : []);
    let recordedHours = 0;
    for (let hour = firstHour; hour <= lastHour; hour += HOUR) {
      const entry = recorded.get(hour);
      if (!entry) continue;
      recordedHours += 1;
      severity = Math.max(severity, entry.severity);
      minScore = Math.min(minScore, entry.minScore);
      entry.failing.forEach(id => failing.add(id));
    }
    const start = new Date(firstHour);
    const known = severity >= 0;
    history7d.push({
      timestamp: start.toISOString(),
      hourLabel: start.toISOString().slice(0, 10),
      status: known ? (LEVEL_BY_SEVERITY.at(severity) ?? 'unknown') : 'unknown',
      scorePercent: known ? minScore : 0,
      reason: known
        ? `${failingReason([...failing], checks)} (${recordedHours} of 24 hours recorded)`
        : 'No health samples were recorded for this day.',
      issues: [...failing],
    });
  }
  return { history: samples, history7d };
}

const HEALTH_CACHE_TTL_MS = 15_000;
let cachedHealthReport: { report: AdminHealthReport; expiresAt: number } | null = null;
let healthCollectionInFlight: Promise<AdminHealthReport> | null = null;

async function collectAdminHealthUncached(): Promise<AdminHealthReport> {
  const collectionStartedAt = Date.now();
  const now = new Date();
  const checks: AdminHealthCheck[] = [];
  // Independent checks run concurrently; `checks` is put back into CHECK_ORDER before scoring.
  const dbChecks: Promise<void>[] = [];
  const latestReleasePromise = latestRelease();
  let databaseAvailable = false;

  try {
    const startedAt = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    const latency = Date.now() - startedAt;
    databaseAvailable = true;
    checks.push({
      id: 'database',
      label: 'PostgreSQL Database',
      category: 'database',
      status: latency > 1000 ? 'degraded' : 'healthy',
      summary: `PostgreSQL responded in ${latency} ms.`,
      details: [
        `Connection latency: ${latency} ms`,
        latency > 1000
          ? 'Latency exceeds the 1-second health threshold.'
          : 'Connection check passed.',
      ],
      telemetry: {
        latencyMs: latency,
        latencyThresholdMs: 1000,
        rawPayload: {
          latencyMs: latency,
          thresholdMs: 1000,
          driver: 'Prisma Client PostgreSQL',
          pingQuery: 'SELECT 1',
        },
      },
      action: { label: 'Monitoring guide', href: ADMIN_HEALTH_GUIDES.monitoring },
    });
  } catch (error) {
    checks.push({
      id: 'database',
      label: 'PostgreSQL Database',
      category: 'database',
      status: 'unhealthy',
      summary: 'PostgreSQL is unavailable to this application instance.',
      details: [
        'Check DATABASE_URL, network policy, credentials, TLS, capacity, and PostgreSQL logs.',
        `Error class: ${safeErrorKind(error)}`,
      ],
      telemetry: { rawPayload: { errorClass: safeErrorKind(error) } },
    });
  }

  if (databaseAvailable) {
    dbChecks.push(
      (async () => {
        try {
          const [capacity] = await prisma.$queryRaw<DatabaseCapacityRow[]>`
        SELECT
          current_database() AS "databaseName",
          pg_database_size(current_database())::bigint::text AS "sizeBytes",
          current_setting('max_connections')::int AS "maxConnections",
          (SELECT count(*)::int FROM pg_stat_activity
            WHERE backend_type = 'client backend') AS "usedConnections",
          (SELECT count(*)::int FROM pg_stat_activity
            WHERE backend_type = 'client backend' AND state = 'active') AS "activeConnections",
          (SELECT count(*)::int FROM pg_stat_activity
            WHERE datname = current_database()
              AND backend_type = 'client backend'
              AND state = 'active'
              AND xact_start < NOW() - INTERVAL '5 minutes'
              AND application_name NOT IN ('pg_dump', 'pg_basebackup')) AS "longTransactions"
      `;
          const sizeBytesNum = capacity ? Number(capacity.sizeBytes) : 0;
          const sizeFormatted = capacity ? byteLabel(sizeBytesNum) : 'Unknown';
          const utilization = capacity
            ? Math.round((capacity.usedConnections / Math.max(1, capacity.maxConnections)) * 100)
            : 0;
          checks.push({
            id: 'database-capacity',
            label: 'Database capacity',
            category: 'database',
            scope: 'cluster',
            observedAt: now.toISOString(),
            status: !capacity
              ? 'unknown'
              : utilization >= 95 || capacity.longTransactions > 0
                ? 'unhealthy'
                : utilization >= 80
                  ? 'degraded'
                  : 'healthy',
            summary: capacity
              ? `${capacity.usedConnections} of ${capacity.maxConnections} connections in use (${utilization}%).`
              : 'Database capacity could not be measured.',
            details: capacity
              ? [
                  `Active connections: ${capacity.activeConnections}`,
                  `Active transactions running longer than 5 minutes (backups excluded): ${capacity.longTransactions}`,
                  `Database size: ${sizeFormatted}`,
                  'Host CPU, memory, storage capacity, replicas, and pool wait require external telemetry.',
                ]
              : ['Check PostgreSQL statistics permissions.'],
            telemetry: capacity
              ? {
                  poolUtilization: {
                    used: capacity.usedConnections,
                    max: capacity.maxConnections,
                    percent: utilization,
                    active: capacity.activeConnections,
                    sizeFormatted,
                    longTx: capacity.longTransactions,
                  },
                  rawPayload: {
                    databaseName: capacity.databaseName,
                    sizeBytes: capacity.sizeBytes,
                    sizeFormatted,
                    maxConnections: capacity.maxConnections,
                    usedConnections: capacity.usedConnections,
                    activeConnections: capacity.activeConnections,
                    longTransactions: capacity.longTransactions,
                    utilizationPercent: utilization,
                  },
                }
              : undefined,
            action: { label: 'Capacity guide', href: ADMIN_HEALTH_GUIDES.scalability },
          });
        } catch {
          checks.push({
            id: 'database-capacity',
            label: 'Database capacity',
            category: 'database',
            status: 'unknown',
            summary: 'Database capacity statistics could not be read.',
            details: [
              'The application remains usable; inspect PostgreSQL and platform telemetry directly.',
            ],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          const rows = await prisma.$queryRaw<MigrationRow[]>`
        SELECT migration_name, started_at, finished_at, rolled_back_at
        FROM "_prisma_migrations"
        ORDER BY started_at DESC
      `;
          const unfinished = rows.filter(row => !row.finished_at && !row.rolled_back_at);
          // An unfinished record from the last 30 minutes is most likely a deploy still migrating.
          const inProgress = unfinished.filter(
            row => new Date(row.started_at).getTime() > now.getTime() - 30 * MINUTE
          );
          const failed = unfinished.filter(row => !inProgress.includes(row));
          const applied = new Set(
            rows.filter(row => row.finished_at).map(row => row.migration_name)
          );
          const migrationRoot = path.join(process.cwd(), 'prisma', 'migrations');
          const packagedKnown = fs.existsSync(migrationRoot);
          const packaged = packagedKnown
            ? fs
                .readdirSync(migrationRoot, { withFileTypes: true })
                .filter(entry => entry.isDirectory())
                .map(entry => entry.name)
            : [];
          const pending = packaged.filter(name => !applied.has(name));
          const lastApplied = rows.find(row => row.finished_at)?.finished_at || null;
          checks.push({
            id: 'migrations',
            label: 'Database migrations',
            category: 'database',
            status:
              failed.length > 0
                ? 'unhealthy'
                : inProgress.length > 0 || pending.length > 0
                  ? 'degraded'
                  : packagedKnown
                    ? 'healthy'
                    : 'unknown',
            summary:
              failed.length > 0
                ? `${failed.length} failed migration record(s).`
                : inProgress.length > 0
                  ? `${inProgress.length} migration(s) are being applied.`
                  : pending.length > 0
                    ? `${pending.length} packaged migration(s) are not applied.`
                    : packagedKnown
                      ? 'Packaged migrations match the database history.'
                      : 'No packaged migrations were found to compare with the database history.',
            details: [
              `Applied records: ${applied.size}`,
              `Last applied: ${lastApplied ? ageLabel(lastApplied) : 'none recorded'}`,
              ...(failed.length
                ? [
                    `Failed: ${failed
                      .slice(0, 3)
                      .map(row => row.migration_name)
                      .join(', ')}`,
                  ]
                : []),
              ...(pending.length
                ? [
                    `Pending: ${pending.slice(0, 3).join(', ')}${pending.length > 3 ? ` (+${pending.length - 3} more)` : ''}`,
                  ]
                : []),
            ],
            commandSnippet:
              pending.length > 0 || failed.length > 0
                ? {
                    command: 'npx prisma migrate deploy',
                    description: 'Deploy packaged Prisma migrations to PostgreSQL',
                    steps: [
                      'Take a full database snapshot or backup before migrating.',
                      'Run "npx prisma migrate deploy" in your terminal or container.',
                      'Run "npx prisma migrate status" to confirm all migrations applied successfully.',
                    ],
                  }
                : undefined,
            telemetry: {
              rawPayload: {
                appliedCount: applied.size,
                packagedCount: packaged.length,
                pendingCount: pending.length,
                failedCount: failed.length,
                pendingNames: pending,
                lastApplied: lastApplied?.toISOString() || null,
              },
            },
            action: { label: 'Migration runbook', href: ADMIN_HEALTH_GUIDES.migrations },
          });
        } catch {
          checks.push({
            id: 'migrations',
            label: 'Database migrations',
            category: 'database',
            status: 'unknown',
            summary: 'Migration history could not be inspected.',
            details: [
              'Confirm that the Prisma migration table exists and the application role can read it.',
            ],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          const schedulerEnabled = process.env.ENABLE_INTERNAL_CRON !== 'false';
          const state = await prisma.cronSchedulerState.findUnique({ where: { id: 'singleton' } });
          const age = state?.lastSuccessAt ? now.getTime() - state.lastSuccessAt.getTime() : null;
          const stale = schedulerEnabled && (age === null || age > 10 * MINUTE);
          checks.push({
            id: 'scheduler',
            label: 'Scheduler and workers',
            category: 'workers',
            // Disabled by configuration (split web/worker): an absent heartbeat here is expected. The
            // jobs check degrades when the externally driven work is actually overdue.
            required: schedulerEnabled,
            status: !schedulerEnabled
              ? 'informational'
              : state?.lastError || stale
                ? 'unhealthy'
                : 'healthy',
            summary: !schedulerEnabled
              ? 'External scheduler: the internal scheduler is disabled (ENABLE_INTERNAL_CRON=false); an external worker owns scheduled work.'
              : state?.lastError
                ? 'The scheduler recorded an error.'
                : stale
                  ? 'No recent successful scheduler heartbeat.'
                  : `Last successful cycle ${ageLabel(state?.lastSuccessAt || null)}.`,
            details: [
              `Last run: ${ageLabel(state?.lastRunAt || null)}`,
              `Next run: ${state?.nextRunAt?.toISOString() || 'not scheduled'}`,
              `Lock holder: ${state?.lockedBy || 'none'}`,
              ...(state?.lastError
                ? ['A last-error marker is present; review restricted server logs for details.']
                : []),
            ],
            telemetry: {
              rawPayload: {
                schedulerEnabled,
                lockedBy: state?.lockedBy || null,
                lastRunAt: state?.lastRunAt?.toISOString() || null,
                lastSuccessAt: state?.lastSuccessAt?.toISOString() || null,
                nextRunAt: state?.nextRunAt?.toISOString() || null,
                lastError: state?.lastError || null,
              },
            },
            action: { label: 'Maintenance guide', href: ADMIN_HEALTH_GUIDES.maintenance },
          });
        } catch {
          checks.push({
            id: 'scheduler',
            label: 'Scheduler and workers',
            category: 'workers',
            status: 'unknown',
            summary: 'Scheduler state could not be read.',
            details: ['Check migration state and scheduler logs.'],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          const since24h = new Date(now.getTime() - 24 * HOUR);
          const [pending, processing, failed, failedLastHour, overdue, stale] = await Promise.all([
            prisma.backgroundJob.count({ where: { status: 'PENDING' } }),
            prisma.backgroundJob.count({ where: { status: 'PROCESSING' } }),
            // failedAt, as the history ribbon uses: a later touch of a failed row is not a new failure.
            prisma.backgroundJob.count({
              where: { status: 'FAILED', failedAt: { gte: since24h } },
            }),
            prisma.backgroundJob.count({
              where: { status: 'FAILED', failedAt: { gte: new Date(now.getTime() - HOUR) } },
            }),
            prisma.backgroundJob.count({
              where: {
                status: 'PENDING',
                scheduledAt: { lt: new Date(now.getTime() - JOB_OVERDUE_GRACE_MS) },
              },
            }),
            prisma.backgroundJob.count({
              where: {
                status: 'PROCESSING',
                startedAt: { lt: new Date(now.getTime() - 10 * MINUTE) },
              },
            }),
          ]);
          checks.push({
            id: 'jobs',
            label: 'Background jobs',
            category: 'workers',
            status: backgroundJobsStatus({
              staleProcessing: stale,
              failedLastHour,
              overdue,
            }),
            summary: `${pending} pending, ${processing} processing, ${failed} failed in 24 hours.`,
            details: [
              `Failed in the last hour: ${failedLastHour}`,
              `Overdue pending (more than 5 minutes late): ${overdue}`,
              `Processing longer than 10 minutes: ${stale}`,
            ],
            telemetry: {
              queueDistribution: { pending, processing, failed, overdue, stale },
              rawPayload: {
                pendingJobs: pending,
                processingJobs: processing,
                failedJobs: failed,
                failedJobsLastHour: failedLastHour,
                overduePending: overdue,
                staleProcessing: stale,
              },
            },
          });
        } catch {
          checks.push({
            id: 'jobs',
            label: 'Background jobs',
            category: 'workers',
            status: 'unknown',
            summary: 'Background-job state could not be read.',
            details: ['Check database migration and scheduler health.'],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          const since24h = new Date(now.getTime() - 24 * HOUR);
          const since1h = new Date(now.getTime() - HOUR);
          const metricRows = await prisma.$queryRaw<SlaPerformanceSummaryRow[]>`
        SELECT
          "dataSource",
          COUNT(*)::int AS "sampleCount24h",
          COUNT(*) FILTER (WHERE timestamp >= ${since1h})::int AS "sampleCount1h",
          percentile_cont(0.50) WITHIN GROUP (ORDER BY "durationMs")::double precision AS "p50Ms24h",
          percentile_cont(0.95) WITHIN GROUP (ORDER BY "durationMs")::double precision AS "p95Ms24h",
          AVG("durationMs")::double precision AS "avgMs24h",
          MAX("durationMs")::int AS "maxMs24h",
          COUNT(*) FILTER (WHERE "durationMs" > 10000)::int AS "slowCount24h",
          AVG("incidentCount")::double precision AS "avgIncidents24h",
          percentile_cont(0.50) WITHIN GROUP (ORDER BY "durationMs") FILTER (WHERE timestamp >= ${since1h})::double precision AS "p50Ms1h",
          percentile_cont(0.95) WITHIN GROUP (ORDER BY "durationMs") FILTER (WHERE timestamp >= ${since1h})::double precision AS "p95Ms1h",
          percentile_cont(0.95) WITHIN GROUP (ORDER BY "durationMs") FILTER (WHERE timestamp < ${since1h})::double precision AS "p95MsPrior23h",
          AVG("durationMs") FILTER (WHERE timestamp >= ${since1h})::double precision AS "avgMs1h",
          MAX("durationMs") FILTER (WHERE timestamp >= ${since1h})::int AS "maxMs1h",
          COUNT(*) FILTER (WHERE timestamp >= ${since1h} AND "durationMs" > 10000)::int AS "slowCount1h",
          AVG("incidentCount") FILTER (WHERE timestamp >= ${since1h})::double precision AS "avgIncidents1h"
        FROM sla_performance_logs
        WHERE timestamp >= ${since24h}
        GROUP BY GROUPING SETS ((), ("dataSource"))
        ORDER BY "dataSource" NULLS FIRST
      `;
          const metrics = metricRows.find(row => row.dataSource === null);
          const sourceSummary = (dataSource: 'live' | 'rollup' | 'hybrid') => {
            const row = metricRows.find(candidate => candidate.dataSource === dataSource);
            return {
              sampleCount1h: row?.sampleCount1h ?? 0,
              sampleCount24h: row?.sampleCount24h ?? 0,
              p95Ms1h: row?.p95Ms1h ?? null,
              p95Ms24h: row?.p95Ms24h ?? null,
            };
          };
          const byDataSource = {
            live: sourceSummary('live'),
            rollup: sourceSummary('rollup'),
            hybrid: sourceSummary('hybrid'),
          };
          const sampleCount24h = metrics?.sampleCount24h ?? 0;
          const sampleCount1h = metrics?.sampleCount1h ?? 0;
          const recentP95 = metrics?.p95Ms1h ?? null;
          const dailyP95 = metrics?.p95Ms24h ?? null;
          const priorP95 = metrics?.p95MsPrior23h ?? null;
          const trend =
            recentP95 === null || priorP95 === null || priorP95 === 0
              ? 'insufficient-data'
              : recentP95 > priorP95 * 1.2
                ? 'regressing'
                : recentP95 < priorP95 * 0.8
                  ? 'improving'
                  : 'stable';
          const displayedP95 = recentP95 ?? dailyP95;
          const displayedP50 = metrics?.p50Ms1h ?? metrics?.p50Ms24h ?? null;
          const displayedAverage = metrics?.avgMs1h ?? metrics?.avgMs24h ?? null;
          const displayWindow = sampleCount1h > 0 ? '1h' : '24h';
          const slowRate24h =
            sampleCount24h > 0
              ? Math.round(((metrics?.slowCount24h ?? 0) / sampleCount24h) * 1000) / 10
              : 0;

          checks.push({
            id: 'sla-performance',
            label: 'SLA query performance',
            category: 'workers',
            // No SLA calculations yet is a quiet install, not missing evidence.
            required: sampleCount24h > 0,
            status:
              sampleCount24h === 0
                ? 'unknown'
                : (metrics?.slowCount1h ?? 0) > 0 ||
                    (displayedP95 !== null && displayedP95 > 10_000)
                  ? 'degraded'
                  : 'healthy',
            summary:
              sampleCount24h === 0
                ? 'No recent SLA query timing data.'
                : sampleCount1h > 0
                  ? `${sampleCount1h} queries in the last hour; p95 ${healthDurationLabel(displayedP95)} (${trend} vs prior 23h).`
                  : `No executions in the last hour; historical 24h p95 was ${healthDurationLabel(dailyP95)}.`,
            details:
              sampleCount24h === 0
                ? [
                    'SLA performance metrics require real calculation requests; no synthetic probe is generated.',
                  ]
                : [
                    `24 hours: ${sampleCount24h} queries, p50 ${healthDurationLabel(metrics?.p50Ms24h)}, p95 ${healthDurationLabel(dailyP95)}, max ${healthDurationLabel(metrics?.maxMs24h)}`,
                    `Slow queries over 10s: ${metrics?.slowCount24h ?? 0} (${slowRate24h}%) in 24h`,
                    ...(sampleCount1h > 0
                      ? [
                          `Last hour: p50 ${healthDurationLabel(metrics?.p50Ms1h)}, average ${healthDurationLabel(metrics?.avgMs1h)}, max ${healthDurationLabel(metrics?.maxMs1h)}`,
                          `Last-hour slow queries: ${metrics?.slowCount1h ?? 0}; execution rate: ${(sampleCount1h / 60).toFixed(1)} per minute`,
                          `Average incidents scanned: ${Math.round(metrics?.avgIncidents1h ?? 0)} in 1h / ${Math.round(metrics?.avgIncidents24h ?? 0)} in 24h`,
                        ]
                      : [
                          'Last hour: no timing samples; current SLA-query performance is not established.',
                          `Average incidents scanned per historical run: ${Math.round(metrics?.avgIncidents24h ?? 0)}`,
                        ]),
                    ...Object.entries(byDataSource).map(([dataSource, source]) =>
                      source.sampleCount24h === 0
                        ? `${dataSource}: no measured requests in 24h`
                        : `${dataSource}: ${source.sampleCount1h} requests / p95 ${healthDurationLabel(source.p95Ms1h)} in 1h; ${source.sampleCount24h} requests / p95 ${healthDurationLabel(source.p95Ms24h)} in 24h`
                    ),
                  ],
            telemetry: {
              slaMetrics: {
                p95Ms: displayedP95,
                p50Ms: displayedP50,
                avgMs: displayedAverage === null ? null : Math.round(displayedAverage),
                sampleCount: displayWindow === '1h' ? sampleCount1h : sampleCount24h,
                windowLabel: displayWindow,
                p95Ms24h: dailyP95,
                sampleCount24h,
                maxMs: metrics?.maxMs1h ?? metrics?.maxMs24h ?? null,
                slowCount:
                  displayWindow === '1h'
                    ? (metrics?.slowCount1h ?? 0)
                    : (metrics?.slowCount24h ?? 0),
                trend,
                slowRate24h,
                byDataSource,
              },
              rawPayload: {
                window1h: {
                  sampleCount: sampleCount1h,
                  p50Ms: metrics?.p50Ms1h ?? null,
                  p95Ms: recentP95,
                  p95MsPrior23h: priorP95,
                  averageMs: metrics?.avgMs1h ?? null,
                  maxMs: metrics?.maxMs1h ?? null,
                  slowQueriesCount: metrics?.slowCount1h ?? 0,
                  averageIncidentsScanned: metrics?.avgIncidents1h ?? null,
                  executionsPerMinute: sampleCount1h / 60,
                },
                window24h: {
                  sampleCount: sampleCount24h,
                  p50Ms: metrics?.p50Ms24h ?? null,
                  p95Ms: dailyP95,
                  averageMs: metrics?.avgMs24h ?? null,
                  maxMs: metrics?.maxMs24h ?? null,
                  slowQueriesCount: metrics?.slowCount24h ?? 0,
                  averageIncidentsScanned: metrics?.avgIncidents24h ?? null,
                },
                trend,
                byDataSource,
              },
            },
            action: { label: 'SLA guide', href: ADMIN_HEALTH_GUIDES.sla },
          });
        } catch {
          checks.push({
            id: 'sla-performance',
            label: 'SLA query performance',
            category: 'workers',
            status: 'unknown',
            summary: 'SLA performance data could not be queried.',
            details: ['Review database migration status and query logs.'],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          const overdue = await prisma.incident.count({
            // A timer due since the last scheduler tick is on time; only a missed tick is overdue.
            // Same incidents as the escalation worker and /api/metrics: open and still escalating.
            where: {
              status: 'OPEN',
              escalationStatus: 'ESCALATING',
              nextEscalationAt: { lt: new Date(now.getTime() - ESCALATION_OVERDUE_GRACE_MS) },
            },
          });
          const recentEvents = await prisma.incidentEvent.count({
            where: { createdAt: { gte: new Date(now.getTime() - 24 * HOUR) } },
          });
          checks.push({
            id: 'escalations',
            label: 'Escalation backlog',
            category: 'workers',
            status: overdue > 0 ? 'degraded' : 'healthy',
            summary:
              overdue > 0
                ? `${overdue} escalation step(s) are more than 2 minutes overdue.`
                : 'No escalation steps are overdue.',
            details: [
              `Next-escalation timers more than 2 minutes overdue: ${overdue}`,
              `Incident events in 24 hours: ${recentEvents}`,
            ],
            telemetry: {
              rawPayload: { overdueEscalations: overdue, recentEvents24h: recentEvents },
            },
            action: { label: 'Incident queue', href: '/incidents' },
          });
        } catch {
          checks.push({
            id: 'escalations',
            label: 'Escalation backlog',
            category: 'workers',
            status: 'unknown',
            summary: 'Escalation state could not be read.',
            details: ['Review incident table health and database migrations.'],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          const services = await prisma.service.findMany({
            select: {
              name: true,
              escalationPolicyId: true,
              policy: { select: { steps: { select: { id: true }, take: 1 } } },
            },
            orderBy: { name: 'asc' },
          });
          const withoutPolicy = services.filter(service => !service.escalationPolicyId);
          const withoutSteps = services.filter(
            service => service.escalationPolicyId && service.policy?.steps.length === 0
          );
          const gaps = withoutPolicy.length + withoutSteps.length;
          checks.push({
            id: 'paging-configuration',
            label: 'Paging configuration coverage',
            category: 'alerting',
            required: services.length > 0,
            status: services.length === 0 ? 'unknown' : gaps > 0 ? 'degraded' : 'healthy',
            summary:
              services.length === 0
                ? 'No services exist yet.'
                : gaps === 0
                  ? `All ${services.length} services have an escalation policy with at least one step.`
                  : `${gaps} of ${services.length} services cannot start policy-based paging.`,
            details: [
              `Without an escalation policy: ${withoutPolicy.map(service => service.name).join(', ') || 'none'}`,
              `Policy has no steps: ${withoutSteps.map(service => service.name).join(', ') || 'none'}`,
            ],
            telemetry: {
              rawPayload: {
                totalServices: services.length,
                withoutPolicyCount: withoutPolicy.length,
                withoutStepsCount: withoutSteps.length,
                uncoveredTotal: gaps,
              },
            },
            action: { label: 'Services', href: '/services' },
          });
        } catch {
          checks.push({
            id: 'paging-configuration',
            label: 'Paging configuration coverage',
            category: 'alerting',
            status: 'unknown',
            summary: 'Service paging coverage could not be calculated.',
            details: ['Review service escalation policies directly.'],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          const since = new Date(now.getTime() - 24 * HOUR);
          const [providers, failed, pending, failedLastHour, total24h] = await Promise.all([
            prisma.notificationProvider.findMany({
              select: { provider: true, enabled: true, config: true, updatedAt: true },
              orderBy: { provider: 'asc' },
            }),
            prisma.notification.count({ where: { status: 'FAILED', createdAt: { gte: since } } }),
            // Due for 5+ minutes and still unsent. A later nextAttemptAt is a deliberate hold
            // (provider backoff, quiet hours), not a stuck queue.
            prisma.notification.count({
              where: {
                status: 'PENDING',
                nextAttemptAt: { lt: new Date(now.getTime() - 5 * MINUTE) },
              },
            }),
            prisma.notification.count({
              where: { status: 'FAILED', createdAt: { gte: new Date(now.getTime() - HOUR) } },
            }),
            prisma.notification.count({ where: { createdAt: { gte: since } } }),
          ]);
          const enabled = providers.filter(provider => provider.enabled);
          const incomplete = enabled.filter(provider => {
            const config = provider.config as Record<string, unknown> | null;
            return !config || Object.keys(config).length === 0;
          });
          checks.push({
            id: 'notifications',
            label: 'Notification providers',
            category: 'alerting',
            status: notificationsStatus({
              incompleteProviders: incomplete.length,
              stuck: pending,
              failedLastHour,
              failed24h: failed,
              total24h,
            }),
            summary: `${enabled.length} enabled provider(s); ${failed} of ${total24h} notification(s) failed in 24 hours.`,
            details: [
              `Failed in the last hour: ${failedLastHour}`,
              `Due and unsent for more than 5 minutes: ${pending}`,
              `Enabled without configuration: ${incomplete.map(item => item.provider).join(', ') || 'none'}`,
            ],
            telemetry: {
              rawPayload: {
                enabledProvidersCount: enabled.length,
                failedDeliveries24h: failed,
                failedDeliveriesLastHour: failedLastHour,
                totalNotifications24h: total24h,
                pendingStaleDeliveries: pending,
                incompleteProviders: incomplete.map(item => item.provider),
              },
            },
            action: { label: 'Notification history', href: '/settings/notifications/history' },
          });
        } catch {
          checks.push({
            id: 'notifications',
            label: 'Notification providers',
            category: 'alerting',
            status: 'unknown',
            summary: 'Notification health could not be measured.',
            details: ['Open Notification History and provider settings.'],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          const enabledIntegrations = await prisma.integration.findMany({
            where: { enabled: true },
            select: { id: true, name: true, type: true },
          });
          const metrics = getMetricsSummary();
          const failingIntegrations = enabledIntegrations.filter(integration => {
            const current = getMetricsByIntegration(integration.id);
            return current.totalErrors > 0 && current.lastError;
          });
          checks.push({
            id: 'integrations',
            label: 'Inbound integrations',
            category: 'alerting',
            // Process-local counters: they reset on restart and differ per replica.
            scope: 'replica',
            required: false,
            status: metrics.healthStatus,
            summary: `${enabledIntegrations.length} enabled integration(s); ${metrics.errorRate}% in-process error rate.`,
            details: [
              `Integrations with recorded errors: ${failingIntegrations.map(item => item.name).join(', ') || 'none'}`,
              'Metrics are process-local and reset on restart; durable logs remain authoritative.',
            ],
            telemetry: {
              rawPayload: {
                enabledIntegrationsCount: enabledIntegrations.length,
                errorRatePercent: metrics.errorRate,
                failingIntegrations: failingIntegrations.map(item => ({
                  id: item.id,
                  name: item.name,
                })),
              },
            },
            action: { label: 'Inbound services', href: '/services' },
          });
        } catch {
          checks.push({
            id: 'integrations',
            label: 'Inbound integrations',
            category: 'alerting',
            status: 'unknown',
            summary: 'Integration health could not be measured.',
            details: ['Review integration test results and system logs.'],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          const rows = await collectIngestionQueueMetrics();
          const dead = rows.find(row => row.status === 'DEAD')?.count ?? 0;
          const waiting = rows.filter(row => row.status !== 'DEAD');
          const oldestWaitingSeconds = Math.max(0, ...waiting.map(row => row.oldestAgeSeconds));
          const backlog = waiting.reduce((sum, row) => sum + row.count, 0);
          checks.push({
            id: 'ingestion',
            label: 'Event ingestion',
            category: 'alerting',
            status: ingestionStatus({ dead, oldestWaitingSeconds }),
            summary:
              dead > 0
                ? `${dead} accepted event(s) failed permanently and are blocking later events for the same alert.`
                : `${backlog} event(s) waiting; none failed permanently.`,
            details: [
              `Failed permanently (dead letters): ${dead}`,
              `Oldest event still waiting: ${Math.round(oldestWaitingSeconds)}s`,
              'Replay a dead letter once the cause is fixed, or archive it with a reason; later events for the same alert wait until you do.',
            ],
            impact:
              dead > 0
                ? 'Resolves and re-triggers for the affected alerts are not being applied.'
                : undefined,
            telemetry: { rawPayload: { dead, backlog, oldestWaitingSeconds } },
            scope: 'cluster',
            action: { label: 'Ingestion queue', href: '/settings/system/health' },
          });
        } catch {
          checks.push({
            id: 'ingestion',
            label: 'Event ingestion',
            category: 'alerting',
            status: 'unknown',
            summary: 'Ingestion queue health could not be measured.',
            details: ['Open the ingestion panel on this page.'],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          // A window that ended but still holds incidents means paging is being withheld.
          const overdueBefore = new Date(Date.now() - 5 * 60_000);
          const [backlog, oldest, active, scheduler] = await Promise.all([
            prisma.maintenanceWindow.count({
              where: { endProcessedAt: null, endsAt: { lt: overdueBefore } },
            }),
            prisma.maintenanceWindow.findFirst({
              where: { endProcessedAt: null, endsAt: { lt: overdueBefore } },
              orderBy: { endsAt: 'asc' },
              select: { title: true, endsAt: true },
            }),
            prisma.maintenanceWindowService.count({
              where: { startsAt: { lte: new Date() }, endsAt: { gt: new Date() } },
            }),
            prisma.cronSchedulerState.findUnique({
              where: { id: 'singleton' },
              select: { lastMaintenanceSweepAt: true },
            }),
          ]);
          checks.push({
            id: 'maintenance-windows',
            label: 'Maintenance windows',
            category: 'alerting',
            status: backlog > 0 ? 'degraded' : 'healthy',
            summary:
              backlog > 0
                ? `${backlog} ended maintenance window(s) still hold incidents; paging for them is delayed.`
                : `${active} service(s) currently in maintenance; held incidents are released on time.`,
            details: [
              `Last end-of-window sweep: ${scheduler?.lastMaintenanceSweepAt?.toISOString() ?? 'never'}`,
              ...(oldest
                ? [`Oldest overdue window: "${oldest.title}" ended ${oldest.endsAt.toISOString()}`]
                : []),
              'The scheduler releases held incidents every tick; check scheduler health if this stays degraded.',
            ],
            telemetry: {
              rawPayload: {
                overdueWindows: backlog,
                servicesInMaintenance: active,
                lastSweepAt: scheduler?.lastMaintenanceSweepAt ?? null,
              },
            },
            action: { label: 'Services', href: '/services' },
          });
        } catch {
          checks.push({
            id: 'maintenance-windows',
            label: 'Maintenance windows',
            category: 'alerting',
            status: 'unknown',
            summary: 'Maintenance window state could not be read.',
            details: ['Check database migration and scheduler health.'],
          });
        }
      })()
    );

    dbChecks.push(
      (async () => {
        try {
          const settings = await prisma.systemSettings.findUnique({
            where: { id: 'default' },
            select: { appUrl: true },
          });
          const authOrigin = resolveAuthPublicOrigin({ dbAppUrl: settings?.appUrl });
          const productionHttps = isProductionAuthOriginSafe(authOrigin);
          const hasConfiguredOrigin = authOrigin.source !== 'DEVELOPMENT_FALLBACK';
          const consistent = authOrigin.conflicts.length === 0;
          checks.push({
            id: 'public-url',
            label: 'Public authentication origin',
            category: 'security',
            status:
              !hasConfiguredOrigin || !productionHttps
                ? 'unhealthy'
                : consistent
                  ? 'healthy'
                  : 'degraded',
            summary: !hasConfiguredOrigin
              ? 'No public authentication origin is configured.'
              : !productionHttps
                ? `Authentication origin ${authOrigin.origin} is not HTTPS in production.`
                : consistent
                  ? `Canonical authentication origin: ${authOrigin.origin}`
                  : `Canonical authentication origin is ${authOrigin.origin}, but other configured public origins conflict.`,
            details: [
              `Selected source: ${authOrigin.source}`,
              `Expected OIDC callback: ${authOrigin.callbackUrl}`,
              `Database setting: ${normalizeOrigin(settings?.appUrl) || 'unset'}`,
              `NEXT_PUBLIC_APP_URL: ${normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL) || 'unset'}`,
              `NEXTAUTH_URL: ${normalizeOrigin(process.env.NEXTAUTH_URL) || 'unset'}`,
              ...(authOrigin.conflicts.length > 0
                ? authOrigin.conflicts.map(
                    conflict => `${conflict.source} conflicts: ${conflict.origin}`
                  )
                : []),
            ],
            telemetry: {
              rawPayload: {
                canonicalOrigin: authOrigin.origin,
                callbackUrl: authOrigin.callbackUrl,
                selectedSource: authOrigin.source,
                conflictCount: authOrigin.conflicts.length,
                isConsistent: consistent,
                isProductionHttps: productionHttps,
              },
            },
            action: { label: 'System settings', href: '/settings/system' },
          });
        } catch {
          checks.push({
            id: 'public-url',
            label: 'Public authentication origin',
            category: 'security',
            status: 'unknown',
            summary: 'Public authentication origin could not be evaluated.',
            details: ['Review system settings and deployment environment.'],
          });
        }
      })()
    );
  }

  const encryptionKey = process.env.ENCRYPTION_KEYS || process.env.ENCRYPTION_KEY;
  const encryptionValidation = validateEncryptionKeyConfiguration(encryptionKey);
  const encryptionValid = encryptionValidation.valid;
  checks.push({
    id: 'encryption',
    label: 'Encryption configuration',
    category: 'security',
    scope: 'configuration',
    observedAt: now.toISOString(),
    status: encryptionValid
      ? 'healthy'
      : process.env.NODE_ENV === 'development'
        ? 'degraded'
        : 'unhealthy',
    summary: encryptionValid
      ? 'A valid 32-byte hexadecimal encryption key (or keyring) is configured.'
      : 'A valid ENCRYPTION_KEYS / ENCRYPTION_KEY is not configured.',
    details: ['Key material and fingerprints are never displayed on this page.'],
    commandSnippet: !encryptionValid
      ? {
          command: 'openssl rand -hex 32',
          description: 'Generate 32-byte hexadecimal key for ENCRYPTION_KEYS or ENCRYPTION_KEY',
          steps: [
            'Generate a secure 32-byte hexadecimal key with "openssl rand -hex 32".',
            'Set "ENCRYPTION_KEYS=k1:<generated-key>" or "ENCRYPTION_KEY=<generated-key>" in your deployment environment.',
            'Restart the OpsKnight application service.',
          ],
        }
      : undefined,
    telemetry: {
      rawPayload: {
        isConfigured: Boolean(encryptionKey),
        validationFormat: encryptionValidation.valid ? encryptionValidation.format : null,
        entryCount: encryptionValidation.valid ? encryptionValidation.entryCount : 0,
        invalidReason: encryptionValidation.valid ? null : encryptionValidation.reason,
        nodeEnv: process.env.NODE_ENV,
      },
    },
    action: { label: 'Encryption guide', href: ADMIN_HEALTH_GUIDES.encryption },
  });

  const latest = await latestReleasePromise;
  const comparison = latest ? compareVersions(APP_VERSION, latest) : 0;
  checks.push({
    id: 'version',
    label: 'Version and upgrades',
    category: 'platform',
    scope: 'external',
    // Air-gapped installs cannot reach GitHub; that says nothing about this deployment's health.
    required: Boolean(latest),
    observedAt: now.toISOString(),
    status: !latest ? 'unknown' : comparison < 0 ? 'degraded' : 'healthy',
    summary: !latest
      ? `Running ${APP_VERSION}; the latest release could not be checked.`
      : comparison < 0
        ? `Running ${APP_VERSION}; ${latest} is available.`
        : `Running ${APP_VERSION}; no newer stable release was found.`,
    details: [
      'Release discovery uses the public GitHub Releases API and can be unavailable in restricted networks.',
    ],
    telemetry: {
      rawPayload: {
        runningVersion: APP_VERSION,
        latestUpstreamRelease: latest,
        isLatest: comparison >= 0,
      },
    },
    action: { label: 'Upgrade runbook', href: ADMIN_HEALTH_GUIDES.upgrades },
  });

  if (databaseAvailable) {
    dbChecks.push(
      (async () => {
        try {
          const [rollup, staleExternalOperations, failedExternalOperations, staleInbound] =
            await Promise.all([
              prisma.incidentMetricRollup.findFirst({
                where: { granularity: 'daily', serviceId: null, teamId: null },
                orderBy: { date: 'desc' },
                select: { date: true, updatedAt: true },
              }),
              prisma.externalOperation.count({
                where: {
                  status: { in: ['PENDING', 'PROCESSING', 'AMBIGUOUS'] },
                  updatedAt: { lt: new Date(now.getTime() - 15 * MINUTE) },
                },
              }),
              prisma.externalOperation.count({
                where: {
                  status: 'FAILED',
                  updatedAt: { gte: new Date(now.getTime() - 24 * HOUR) },
                },
              }),
              prisma.inboundDelivery.count({
                where: {
                  status: 'PROCESSING',
                  updatedAt: { lt: new Date(now.getTime() - 10 * MINUTE) },
                },
              }),
            ]);
          const expectedLatestDay = new Date(now);
          expectedLatestDay.setUTCHours(0, 0, 0, 0);
          expectedLatestDay.setUTCDate(expectedLatestDay.getUTCDate() - 1);
          const rollupLagDays = rollup
            ? Math.max(
                0,
                Math.floor((expectedLatestDay.getTime() - rollup.date.getTime()) / (24 * HOUR))
              )
            : null;
          checks.push({
            id: 'rollups',
            label: 'Analytics rollup freshness',
            category: 'workers',
            scope: 'cluster',
            // A new install has no completed day to roll up yet.
            required: rollup !== null,
            observedAt: now.toISOString(),
            status:
              rollupLagDays === null
                ? 'unknown'
                : rollupLagDays > 1
                  ? 'unhealthy'
                  : rollupLagDays > 0
                    ? 'degraded'
                    : 'healthy',
            summary: rollup
              ? `Latest complete daily rollup is ${rollupLagDays} day(s) behind.`
              : 'No complete daily analytics rollup was found.',
            details: [
              `Latest rollup day: ${rollup?.date.toISOString() || 'none'}`,
              `Last materialized: ${rollup?.updatedAt.toISOString() || 'never'}`,
            ],
            impact:
              'Stale rollups can make historical reports and executive dashboards incomplete.',
            telemetry: {
              rawPayload: { rollupLagDays, latestDate: rollup?.date.toISOString() || null },
            },
          });
          checks.push({
            id: 'integration-control-plane',
            label: 'Integration delivery control plane',
            category: 'alerting',
            scope: 'cluster',
            observedAt: now.toISOString(),
            status:
              staleExternalOperations > 0 || staleInbound > 0
                ? 'unhealthy'
                : failedExternalOperations > 0
                  ? 'degraded'
                  : 'healthy',
            summary: `${staleExternalOperations} stale external operation(s), ${staleInbound} stale inbound delivery lease(s).`,
            details: [
              `Terminal external failures in 24 hours: ${failedExternalOperations}`,
              'Durable database state is cluster-wide and survives replica restarts.',
            ],
            impact:
              'Stale work delays inbound alerts, ChatOps responses, or external issue synchronization.',
            telemetry: {
              rawPayload: {
                staleExternalOperations,
                failedExternalOperations24h: failedExternalOperations,
                staleInboundDeliveries: staleInbound,
              },
            },
          });
        } catch {
          // Both cards stay visible under their own ids, so neither silently disappears.
          for (const id of ['rollups', 'integration-control-plane']) {
            const known = DATABASE_BACKED_CHECKS.find(check => check.id === id);
            if (!known) continue;
            checks.push({
              ...known,
              scope: 'cluster',
              observedAt: now.toISOString(),
              status: 'unknown',
              summary: 'Durable rollup and integration state could not be inspected.',
              details: ['Verify migrations and database permissions for control-plane tables.'],
            });
          }
        }
      })()
    );
  }

  const worker = getJobWorkerStatus();
  const workerSuccessAgeMs = worker.lastSuccessAt
    ? now.getTime() - worker.lastSuccessAt.getTime()
    : null;
  checks.push({
    id: 'worker-replica',
    label: 'Local durable-job worker',
    category: 'workers',
    scope: 'replica',
    required: false,
    observedAt: now.toISOString(),
    status: !worker.running
      ? 'informational'
      : worker.lastError || workerSuccessAgeMs === null || workerSuccessAgeMs > 5 * MINUTE
        ? 'degraded'
        : 'healthy',
    summary: !worker.running
      ? 'This web replica does not run the durable-job worker.'
      : workerSuccessAgeMs === null
        ? 'The local worker has not completed a successful cycle.'
        : `The local worker last succeeded ${ageLabel(worker.lastSuccessAt)}.`,
    details: [
      `Running on this replica: ${worker.running ? 'yes' : 'no'}`,
      `In flight: ${worker.inFlight ? 'yes' : 'no'}`,
      'A non-running local worker is informational when dedicated worker replicas are deployed.',
    ],
    impact:
      'Use cluster queue age together with this replica signal to determine actual delivery health.',
    telemetry: {
      rawPayload: {
        running: worker.running,
        inFlight: worker.inFlight,
        lastRunAt: worker.lastRunAt?.toISOString() || null,
        lastSuccessAt: worker.lastSuccessAt?.toISOString() || null,
        hasLastError: Boolean(worker.lastError),
      },
    },
  });

  const realtime = getRealtimeControlPlaneStatus();
  checks.push({
    id: 'realtime',
    label: 'Realtime event control plane',
    category: 'workers',
    scope: 'replica',
    observedAt: now.toISOString(),
    status:
      realtime.consecutiveFailures > 2
        ? 'unhealthy'
        : realtime.consecutiveFailures > 0
          ? 'degraded'
          : 'healthy',
    summary:
      realtime.consecutiveFailures > 0
        ? `${realtime.consecutiveFailures} consecutive change-feed polling failure(s) on this replica.`
        : 'The local realtime change feed has no recorded polling failures.',
    details: [
      `Connected subscribers on this replica: ${realtime.subscribers}`,
      `Observed generation: ${realtime.observedGeneration || 'not yet observed'}`,
      `Last temporal reconciliation: ${realtime.lastReconciliationAt || 'not started'}`,
    ],
    impact:
      'Repeated failures delay dashboard and widget refreshes; durable data remains authoritative.',
    telemetry: { rawPayload: realtime },
  });

  await Promise.all(dbChecks);
  if (!databaseAvailable) {
    // Keep every database-backed card visible so a dead database cannot look like full coverage.
    for (const skipped of DATABASE_BACKED_CHECKS) {
      checks.push({
        ...skipped,
        status: 'unknown',
        blockedBy: 'database',
        summary: 'Not checked: PostgreSQL is unavailable.',
        details: [
          'This signal is read from the database; it is re-checked once PostgreSQL responds.',
        ],
      });
    }
  }
  const orderOf = (id: string) => {
    const index = CHECK_ORDER.indexOf(id);
    return index === -1 ? CHECK_ORDER.length : index;
  };
  checks.sort((left, right) => orderOf(left.id) - orderOf(right.id));

  for (const check of checks) {
    check.observedAt ??= now.toISOString();
    check.scope ??=
      check.id === 'version'
        ? 'external'
        : check.id === 'integrations'
          ? 'replica'
          : check.id === 'public-url' || check.id === 'encryption'
            ? 'configuration'
            : 'cluster';
  }

  const score = calculateOperationalScore(checks);
  const overall = score.overall;
  const { history, history7d } = await generateHealthHistory(checks, overall, now);
  const requiredChecks = checks.filter(check => check.required !== false);
  const knownChecks = requiredChecks.filter(check => check.status !== 'unknown').length;

  return {
    generatedAt: now.toISOString(),
    durationMs: Date.now() - collectionStartedAt,
    overall,
    scorePercent: score.scorePercent,
    knownSignalPercent: Math.round((knownChecks / Math.max(1, requiredChecks.length)) * 1000) / 10,
    checks,
    history,
    history7d,
  };
}

export async function collectAdminHealth(options?: {
  force?: boolean;
}): Promise<AdminHealthReport> {
  const now = Date.now();
  if (!options?.force && cachedHealthReport && cachedHealthReport.expiresAt > now) {
    return cachedHealthReport.report;
  }
  if (healthCollectionInFlight) return healthCollectionInFlight;

  healthCollectionInFlight = collectAdminHealthUncached()
    .then(report => {
      cachedHealthReport = { report, expiresAt: Date.now() + HEALTH_CACHE_TTL_MS };
      return report;
    })
    .finally(() => {
      healthCollectionInFlight = null;
    });
  return healthCollectionInFlight;
}

export function resetAdminHealthCacheForTests(): void {
  releaseCache = null;
  cachedHealthReport = null;
  healthCollectionInFlight = null;
}
