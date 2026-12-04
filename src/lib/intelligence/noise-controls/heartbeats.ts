import 'server-only';
import type { IncidentUrgency } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { addOperationalMetric, setOperationalGauge } from '@/lib/metrics/operational/registry';
import { getIntelligenceSettings } from '../settings/service';
import { purgePrePagingDecisions } from './decisions';
import { hashHeartbeatToken } from './manage';
import { backfillNoiseControlPolicyVersions } from './policy-versions';

type SweepClient = {
  $queryRaw: typeof prisma.$queryRaw;
  heartbeatMonitor: Pick<typeof prisma.heartbeatMonitor, 'updateMany' | 'count'>;
};

/** Heartbeat incidents are ingested under this integration id, so trigger and resolve share one dedup scope. */
export const HEARTBEAT_INTEGRATION_ID = 'noise-controls:heartbeat';
const SWEEP_LIMIT = 500;

async function resolveMonitorIncident(monitor: {
  id: string;
  name: string;
  serviceId: string;
}): Promise<boolean> {
  try {
    const { processEvent } = await import('@/lib/events');
    await processEvent(
      {
        event_action: 'resolve',
        dedup_key: `heartbeat:${monitor.id}`,
        payload: {
          summary: `Heartbeat "${monitor.name}" recovered`,
          source: 'heartbeat',
          severity: 'info',
        },
      },
      monitor.serviceId,
      HEARTBEAT_INTEGRATION_ID
    );
    return true;
  } catch (error) {
    logger.warn('[Intelligence] Heartbeat recovery could not resolve its incident', {
      monitorId: monitor.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

const SEVERITY_FOR: Record<IncidentUrgency, 'critical' | 'error' | 'warning'> = {
  HIGH: 'critical',
  MEDIUM: 'error',
  LOW: 'warning',
};

function describeDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 120) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) return `${minutes}m`;
  return `${Math.round(minutes / 60)}h`;
}

export type HeartbeatPingOutcome = 'ok' | 'recovered' | 'unknown' | 'paused';

/**
 * A ping from the monitored job. Unknown tokens answer the same as paused monitors so the endpoint cannot
 * be used to enumerate monitors. A ping after a miss resolves the open heartbeat incident through the
 * normal event path.
 */
export async function recordHeartbeat(
  token: string,
  now: Date = new Date()
): Promise<HeartbeatPingOutcome> {
  const monitor = await prisma.heartbeatMonitor.findUnique({
    where: { tokenHash: hashHeartbeatToken(token) },
    select: {
      id: true,
      name: true,
      serviceId: true,
      enabled: true,
      state: true,
      lastIncidentId: true,
    },
  });
  if (!monitor) {
    addOperationalMetric('opsknight_heartbeat_pings_total', 1, { outcome: 'unknown' });
    return 'unknown';
  }
  if (!monitor.enabled) {
    addOperationalMetric('opsknight_heartbeat_pings_total', 1, { outcome: 'paused' });
    return 'paused';
  }
  await prisma.heartbeatMonitor.update({
    where: { id: monitor.id },
    data: { lastPingAt: now, state: 'HEALTHY', missingSince: null },
  });
  if (monitor.state === 'MISSING') {
    await resolveMonitorIncident(monitor);
    addOperationalMetric('opsknight_heartbeat_pings_total', 1, { outcome: 'recovered' });
    return 'recovered';
  }
  if (monitor.lastIncidentId) {
    const stillOpen = await prisma.incident.findFirst({
      where: { id: monitor.lastIncidentId, status: { not: 'RESOLVED' } },
      select: { id: true },
    });
    if (stillOpen) {
      await resolveMonitorIncident(monitor);
    }
  }
  addOperationalMetric('opsknight_heartbeat_pings_total', 1, { outcome: 'ok' });
  return 'ok';
}

export interface HeartbeatSweepResult {
  checked: number;
  late: number;
  missing: number;
  raised: number;
  resolved: number;
}

type SweepMonitorRow = {
  id: string;
  name: string;
  serviceId: string;
  intervalSeconds: number;
  graceSeconds: number;
  urgency: IncidentUrgency;
  state: 'PENDING' | 'HEALTHY' | 'LATE';
  lastPingAt: Date | null;
  lastIncidentId: string | null;
  createdAt: Date;
};

/**
 * Marks monitors LATE past their interval and MISSING past interval + grace; a newly missing monitor
 * raises an incident through `processEvent` (the normal ingestion path, with the normal paging).
 * Monitors are scanned by due time (`COALESCE(lastPingAt, createdAt) + intervalSeconds`) excluding
 * already-MISSING monitors so dead monitors never starve later due checks, and any recovered HEALTHY
 * monitor whose incident resolution previously failed is retried until resolved.
 */
export async function sweepHeartbeatMonitors(
  now: Date = new Date(),
  client: SweepClient = prisma
): Promise<HeartbeatSweepResult> {
  const [monitors, unresolvedRecoveries] = await Promise.all([
    client.$queryRaw<SweepMonitorRow[]>`
      SELECT "id", "name", "serviceId", "intervalSeconds", "graceSeconds", "urgency",
             "state"::text AS "state", "lastPingAt", "lastIncidentId", "createdAt"
      FROM "HeartbeatMonitor"
      WHERE "enabled" = true AND "state" IN ('PENDING', 'HEALTHY', 'LATE')
      ORDER BY (COALESCE("lastPingAt", "createdAt") + make_interval(secs => "intervalSeconds")) ASC, "id" ASC
      LIMIT ${SWEEP_LIMIT}
    `,
    client.$queryRaw<Array<{ id: string; name: string; serviceId: string; lastIncidentId: string }>>`
      SELECT m."id", m."name", m."serviceId", m."lastIncidentId"
      FROM "HeartbeatMonitor" m
      JOIN "Incident" i ON i."id" = m."lastIncidentId"
      WHERE m."enabled" = true
        AND m."state" = 'HEALTHY'
        AND m."lastIncidentId" IS NOT NULL
        AND i."status" <> 'RESOLVED'
      ORDER BY m."updatedAt" ASC, m."id" ASC
      LIMIT ${SWEEP_LIMIT}
    `,
  ]);
  const result: HeartbeatSweepResult = {
    checked: monitors.length,
    late: 0,
    missing: 0,
    raised: 0,
    resolved: 0,
  };
  for (const recovered of unresolvedRecoveries) {
    if (await resolveMonitorIncident(recovered)) {
      result.resolved += 1;
    } else {
      // Push failing recoveries to the back of `ORDER BY updatedAt ASC` so persistent resolve
      // failures cannot starve healthy recoveries further back in the backlog.
      await client.heartbeatMonitor
        .updateMany({
          where: { id: recovered.id, state: 'HEALTHY', lastIncidentId: recovered.lastIncidentId },
          data: { updatedAt: now },
        })
        .catch(() => undefined);
    }
  }
  for (const monitor of monitors) {
    const anchor = monitor.lastPingAt ?? monitor.createdAt;
    const dueAt = anchor.getTime() + monitor.intervalSeconds * 1000;
    const missingAt = dueAt + monitor.graceSeconds * 1000;
    if (now.getTime() >= missingAt) {
      // Fence both `state` and `lastPingAt` so a concurrent ping (`recordHeartbeat`) or parallel sweep
      // cannot lose to a stale miss transition.
      const markedMissing = await client.heartbeatMonitor.updateMany({
        where: {
          id: monitor.id,
          enabled: true,
          state: monitor.state,
          lastPingAt: monitor.lastPingAt,
        },
        data: { state: 'MISSING', missingSince: now },
      });
      if (markedMissing.count !== 1) {
        continue;
      }
      try {
        const { processEvent } = await import('@/lib/events');
        const outcome = await processEvent(
          {
            event_action: 'trigger',
            dedup_key: `heartbeat:${monitor.id}`,
            payload: {
              summary: `Heartbeat "${monitor.name}" missing: no ping for ${describeDuration(now.getTime() - anchor.getTime())}`,
              source: 'heartbeat',
              severity: SEVERITY_FOR[monitor.urgency],
              custom_details: {
                heartbeat_monitor: monitor.id,
                expected_interval_seconds: monitor.intervalSeconds,
                grace_seconds: monitor.graceSeconds,
                last_ping_at: monitor.lastPingAt?.toISOString() ?? null,
              },
            },
          },
          monitor.serviceId,
          HEARTBEAT_INTEGRATION_ID
        );
        if ('incident' in outcome && outcome.incident) {
          const linked = await client.heartbeatMonitor.updateMany({
            where: { id: monitor.id, state: 'MISSING', missingSince: now },
            data: { lastIncidentId: outcome.incident.id },
          });
          if (linked.count === 1) {
            result.raised += 1;
          } else {
            // A recovery ping arrived mid-incident-creation: replace the previously read incident ID
            // (null or a prior resolved incident) while still fencing against a newer miss cycle.
            const recoveredLink = await client.heartbeatMonitor
              .updateMany({
                where: {
                  id: monitor.id,
                  state: 'HEALTHY',
                  lastIncidentId: monitor.lastIncidentId,
                },
                data: { lastIncidentId: outcome.incident.id },
              })
              .catch(() => ({ count: 0 }));
            if (recoveredLink.count === 1) {
              await resolveMonitorIncident(monitor);
            }
          }
        }
      } catch (error) {
        logger.warn(
          '[Intelligence] Heartbeat miss could not raise its incident; will retry next sweep',
          {
            monitorId: monitor.id,
            error: error instanceof Error ? error.message : String(error),
          }
        );
        // Fence error recovery against our own missing claim so a stale failure never overwrites HEALTHY.
        await client.heartbeatMonitor.updateMany({
          where: { id: monitor.id, state: 'MISSING', missingSince: now },
          data: { state: 'LATE', missingSince: null },
        });
      }
    } else if (now.getTime() >= dueAt) {
      if (monitor.state !== 'LATE') {
        const markedLate = await client.heartbeatMonitor.updateMany({
          where: {
            id: monitor.id,
            enabled: true,
            state: monitor.state,
            lastPingAt: monitor.lastPingAt,
          },
          data: { state: 'LATE' },
        });
        if (markedLate.count === 1) result.late += 1;
      } else {
        result.late += 1;
      }
    }
  }
  const totalMissing = await client.heartbeatMonitor.count({
    where: { enabled: true, state: 'MISSING' },
  });
  result.missing = totalMissing;
  setOperationalGauge('opsknight_heartbeat_monitors_missing', totalMissing);
  return result;
}

export interface PrePagingSweepResult {
  heartbeats: HeartbeatSweepResult;
  expiredRulesDisabled: number;
  decisionsPurged: number;
  /** Policy rows captured as versions by the bounded backfill this tick. */
  policyVersionsCaptured: number;
}

/**
 * The cron tick's bounded sweep for the noise controls: heartbeat misses, expired suppression rules and
 * decision retention, plus the bounded policy-version backfill. Each part is isolated so one failure never stops the others.
 */
export async function sweepPrePagingControls(
  now: Date = new Date()
): Promise<PrePagingSweepResult> {
  const result: PrePagingSweepResult = {
    heartbeats: { checked: 0, late: 0, missing: 0, raised: 0, resolved: 0 },
    expiredRulesDisabled: 0,
    decisionsPurged: 0,
    policyVersionsCaptured: 0,
  };
  try {
    result.heartbeats = await sweepHeartbeatMonitors(now);
  } catch (error) {
    logger.warn('[Intelligence] Heartbeat sweep failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  try {
    result.expiredRulesDisabled = (
      await prisma.suppressionRule.updateMany({
        where: { enabled: true, expiresAt: { lt: now } },
        data: { enabled: false },
      })
    ).count;
  } catch (error) {
    logger.warn('[Intelligence] Expired suppression rule sweep failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  try {
    // Bounded: captures policy rows saved before versioning (or by an older replica) as versions.
    result.policyVersionsCaptured = (await backfillNoiseControlPolicyVersions()).captured;
  } catch (error) {
    logger.warn('[Intelligence] Noise policy version backfill failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  try {
    const settings = await getIntelligenceSettings();
    const cutoff = new Date(now.getTime() - settings.correlationRetentionDays * 86_400_000);
    result.decisionsPurged = await purgePrePagingDecisions(cutoff, 1_000);
  } catch (error) {
    logger.warn('[Intelligence] Pre-paging decision retention failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return result;
}
