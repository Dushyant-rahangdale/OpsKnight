import 'server-only';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';

/**
 * Backpressure signal: how long the oldest due paging-critical job has been waiting. Intelligence
 * yields whenever this grows, so a flood of analysis can never delay escalation or notifications.
 * Uses the existing (type, status, scheduledAt) index and reads at most one row.
 */
export async function getCriticalBacklogLagMs(client: typeof prisma = prisma): Promise<number> {
  const [row] = await client.$queryRaw<Array<{ lag_ms: number | null }>>(Prisma.sql`
    WITH oldest AS (
      (SELECT "scheduledAt" FROM "BackgroundJob"
       WHERE "type" IN ('ESCALATION'::"JobType", 'NOTIFICATION'::"JobType")
         AND "status" IN ('PENDING'::"JobStatus", 'PENDING_V2'::"JobStatus") AND "scheduledAt" <= now()
       ORDER BY "scheduledAt" LIMIT 1)
      UNION ALL
      (SELECT "scheduledAt" FROM "BackgroundJob"
       WHERE "type" = 'SCHEDULED_TASK' AND "status" IN ('PENDING', 'PENDING_V2')
         AND "scheduledAt" <= now() AND "payload"->>'task' = 'EVENT_SIDE_EFFECT'
         AND "payload"->>'lane' IN ('PERSONAL_NOTIFICATION', 'ORDINARY_DISPATCH')
         -- Only the head of each incident's queue: work waiting behind a retrying predecessor is not
         -- capacity lag, and counting it would let one stuck incident pause Intelligence everywhere.
         AND NOT EXISTS (
           SELECT 1 FROM "BackgroundJob" AS older
           WHERE older."type" = 'SCHEDULED_TASK' AND older."status" IN ('PENDING', 'PROCESSING', 'PENDING_V2', 'PROCESSING_V2')
             AND older."payload"->>'task' = 'EVENT_SIDE_EFFECT'
             AND older."payload"->>'incidentId' = "BackgroundJob"."payload"->>'incidentId'
             -- Mirrors the claim order in jobs/queue.ts: paging waits only behind paging.
             AND (older."payload"->>'lane' = "BackgroundJob"."payload"->>'lane'
               OR ("BackgroundJob"."payload"->>'lane' <> 'PERSONAL_NOTIFICATION'
                 AND older."payload"->>'lane' = 'ORDINARY_DISPATCH'))
             AND older."id" <> "BackgroundJob"."id"
             AND (
               (older."payload"->>'eventOrderAt')::timestamptz < ("BackgroundJob"."payload"->>'eventOrderAt')::timestamptz
               OR ((older."payload"->>'eventOrderAt')::timestamptz = ("BackgroundJob"."payload"->>'eventOrderAt')::timestamptz
                 AND (older."createdAt" < "BackgroundJob"."createdAt"
                   OR (older."createdAt" = "BackgroundJob"."createdAt" AND (
                     COALESCE(older."payload"->>'dispatchOrderId', older."id") < COALESCE("BackgroundJob"."payload"->>'dispatchOrderId', "BackgroundJob"."id")
                     OR (COALESCE(older."payload"->>'dispatchOrderId', older."id") = COALESCE("BackgroundJob"."payload"->>'dispatchOrderId', "BackgroundJob"."id")
                       AND older."id" < "BackgroundJob"."id")))))))
       ORDER BY "scheduledAt" LIMIT 1)
    ) SELECT (EXTRACT(EPOCH FROM (now() - min("scheduledAt"))) * 1000)::float8 AS lag_ms FROM oldest
  `);
  return Math.max(0, row?.lag_ms ?? 0);
}

export interface PauseState {
  paused: boolean;
  criticalPaused?: boolean;
  poolRecoverySamples?: number;
}

/**
 * Pause when the critical lag exceeds the configured threshold; resume only once it falls below
 * half of it, so the lane does not flap on and off around the boundary.
 */
export function evaluatePause(
  state: PauseState,
  lagMs: number,
  thresholdMs: number
): { paused: boolean; changed: boolean } {
  const paused = state.paused ? lagMs > thresholdMs / 2 : lagMs > thresholdMs;
  return { paused, changed: paused !== state.paused };
}

/** Resume only after two consecutive measured quiet pool samples and recovered paging lag. */
export function evaluateLanePause(
  state: PauseState,
  lagMs: number,
  thresholdMs: number,
  waitingQueries: number | null
): PauseState & { changed: boolean } {
  const critical = evaluatePause(
    { paused: state.criticalPaused ?? state.paused },
    lagMs,
    thresholdMs
  );
  const poolRecoverySamples =
    waitingQueries === null
      ? (state.poolRecoverySamples ?? 0)
      : waitingQueries > 0
        ? 2
        : Math.max(0, (state.poolRecoverySamples ?? 0) - 1);
  const paused = critical.paused || poolRecoverySamples > 0;
  return {
    paused,
    criticalPaused: critical.paused,
    poolRecoverySamples,
    changed: paused !== state.paused,
  };
}
