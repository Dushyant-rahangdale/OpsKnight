import 'server-only';
import { Prisma } from '@prisma/client';
import { withDbBudget, dbNow } from '../jobs/db-budget';
import { enqueueWorkItems, WORK_KINDS } from '../jobs/work-queue';
import { getAiSettings } from '../ai/settings';
import { findReassessCandidates } from '../memory/proactive-live';
import { AUTO_INVESTIGATION_LIMITS } from './contract';
import { DELIVERY_RETRY_MAX_ATTEMPTS } from './deliver';
import { autoInvestigationConfigured } from './policy';

type Budget = { maxDbMs: number };

/**
 * Queue priority (lower is served first): during a storm, P1/P2 and high-urgency incidents get their evidence
 * before the rest; everything stays behind paging work and first analysis.
 */
export function autoInvestigationPriority(urgency: string, priority: string | null): number {
  if (priority && /^p[12]$/i.test(priority.trim())) return 24;
  return urgency === 'HIGH' ? 26 : urgency === 'MEDIUM' ? 30 : 34;
}

/** A new incident is evaluated only while it is fresh; older ones are never investigated after the fact. */
export const FIRST_EVALUATION_WINDOW_MS = 30 * 60_000;
const LINKED_WAIT_DEADLINE_MS = 2 * 180_000;

/**
 * Whether a freshly indexed incident should be handed to the auto-investigation lane. Called from the
 * INDEX_INCIDENT handler (the event-driven start); costs one cached read while no policy is configured.
 */
export async function shouldEvaluateIncident(createdAt: Date, now = new Date()): Promise<boolean> {
  if (now.getTime() - createdAt.getTime() > FIRST_EVALUATION_WINDOW_MS) return false;
  return autoInvestigationConfigured();
}

/**
 * The once-a-minute safety net beside the event-driven start: fresh open incidents never evaluated (a missed
 * enqueue), open incidents whose urgency or priority changed or that reopened since their last decision, and
 * auto runs due a live re-assessment. Bounded statements; an incident already queued is left alone, so a
 * deliberate start delay is never pulled forward.
 */
export async function scanAutoInvestigations(budget: Budget): Promise<number> {
  if (!(await autoInvestigationConfigured())) return 0;
  const aiReady = await getAiSettings()
    .then(ai => ai.enabled && ai.squireEnabled)
    .catch(() => false);
  const subjects = await withDbBudget(budget, async tx => {
    const now = await dbNow(tx);
    const fresh = new Date(now.getTime() - FIRST_EVALUATION_WINDOW_MS);
    const recent = new Date(now.getTime() - AUTO_INVESTIGATION_LIMITS.scanWindowMs);
    const linkedDeadline = new Date(now.getTime() - LINKED_WAIT_DEADLINE_MS);
    const notQueued = Prisma.sql`NOT EXISTS (
      SELECT 1 FROM "IntelligenceWorkItem" w
      WHERE w."kind" = ${WORK_KINDS.AUTO_INVESTIGATION} AND w."subjectKey" = i."id")`;
    const [missed, changed, recoverLinked, retryDelivery, reassess] = await Promise.all([
      tx.$queryRaw<Array<{ id: string; urgency: string; priority: string | null }>>(Prisma.sql`
        SELECT i."id", i."urgency"::text AS urgency, i."priority" FROM "Incident" i
        WHERE i."status"::text IN ('OPEN', 'ACKNOWLEDGED') AND i."createdAt" >= ${fresh}
          AND NOT EXISTS (SELECT 1 FROM "AutoInvestigationDecision" d WHERE d."incidentId" = i."id")
          AND ${notQueued}
        ORDER BY i."createdAt" ASC
        LIMIT ${AUTO_INVESTIGATION_LIMITS.scanBatch}`),
      tx.$queryRaw<Array<{ id: string; urgency: string; priority: string | null }>>(Prisma.sql`
        SELECT i."id", i."urgency"::text AS urgency, i."priority" FROM "Incident" i
        CROSS JOIN LATERAL (
          SELECT d."urgency", d."priority", d."createdAt" FROM "AutoInvestigationDecision" d
          WHERE d."incidentId" = i."id" ORDER BY d."createdAt" DESC LIMIT 1
        ) last
        WHERE i."status"::text IN ('OPEN', 'ACKNOWLEDGED') AND i."createdAt" >= ${recent}
          AND (
            last."urgency" IS DISTINCT FROM i."urgency"::text
            OR last."priority" IS DISTINCT FROM i."priority"
            OR EXISTS (
              SELECT 1 FROM "IncidentEvent" e
              WHERE e."incidentId" = i."id" AND e."type"::text = 'REOPENED' AND e."createdAt" > last."createdAt"
            )
          )
          AND ${notQueued}
        ORDER BY i."createdAt" ASC
        LIMIT ${AUTO_INVESTIGATION_LIMITS.scanBatch}`),
      tx.$queryRaw<Array<{ id: string; urgency: string; priority: string | null }>>(Prisma.sql`
        SELECT i."id", i."urgency"::text AS urgency, i."priority" FROM "Incident" i
        CROSS JOIN LATERAL (
          SELECT d."outcome", d."linkedIncidentId", d."createdAt" FROM "AutoInvestigationDecision" d
          WHERE d."incidentId" = i."id" ORDER BY d."createdAt" DESC LIMIT 1
        ) last
        LEFT JOIN LATERAL (
          SELECT p."outcome", p."createdAt" FROM "AutoInvestigationDecision" p
          WHERE p."incidentId" = last."linkedIncidentId" ORDER BY p."createdAt" DESC LIMIT 1
        ) peer ON true
        WHERE i."status"::text IN ('OPEN', 'ACKNOWLEDGED') AND i."createdAt" >= ${recent}
          AND last."linkedIncidentId" IS NOT NULL
          AND (
            (
              last."outcome" = 'WAITING_LINKED'
              AND (
                last."createdAt" <= ${linkedDeadline}
                OR peer."outcome" IS NULL
                OR peer."outcome" <> 'RUNNING'
                OR peer."createdAt" <= ${linkedDeadline}
              )
            )
            OR (
              last."outcome" = 'DEDUPED'
              AND NOT EXISTS (
                SELECT 1 FROM "SquireProactiveNote" pn
                WHERE pn."incidentId" = last."linkedIncidentId" AND pn."kind" = 'INVESTIGATION'
              )
              AND (
                peer."outcome" IS NULL
                OR peer."outcome" <> 'RUNNING'
                OR peer."createdAt" <= ${linkedDeadline}
              )
            )
          )
          AND ${notQueued}
        ORDER BY i."createdAt" ASC
        LIMIT ${AUTO_INVESTIGATION_LIMITS.scanBatch}`),
      tx.$queryRaw<Array<{ id: string; urgency: string; priority: string | null }>>(Prisma.sql`
        SELECT i."id", i."urgency"::text AS urgency, i."priority" FROM "Incident" i
        CROSS JOIN LATERAL (
          SELECT d."mode", d."outcome", d."facts" FROM "AutoInvestigationDecision" d
          WHERE d."incidentId" = i."id"
            AND (
              d."outcome" LIKE 'DONE%'
              OR d."outcome" LIKE 'REUSED%'
              OR d."outcome" LIKE 'EVIDENCE_ONLY%'
              OR d."outcome" IN ('INTELLIGENCE_OFF', 'POLICY_OFF')
            )
          ORDER BY d."createdAt" DESC LIMIT 1
        ) last
        WHERE i."createdAt" >= ${recent}
          AND last."mode" = 'ON'
          AND (
            last."outcome" LIKE 'DONE%'
            OR last."outcome" LIKE 'REUSED%'
            OR last."outcome" LIKE 'EVIDENCE_ONLY%'
          )
          AND (
            (last."facts"->'delivery'->>'hasFailed') = 'true'
            OR (last."facts"->'delivery'->>'pendingDispatch') = 'true'
          )
          AND COALESCE((last."facts"->'delivery'->>'attempts')::int, 0) < ${DELIVERY_RETRY_MAX_ATTEMPTS}
          AND (
            (last."facts"->'delivery'->>'nextRetryAt') IS NULL
            OR (last."facts"->'delivery'->>'nextRetryAt')::timestamptz <= ${now}
          )
          AND ${notQueued}
        ORDER BY i."createdAt" ASC
        LIMIT ${AUTO_INVESTIGATION_LIMITS.scanBatch}`),
      aiReady ? findReassessCandidates(tx, [], now, { auto: true }) : Promise.resolve([]),
    ]);
    const items = new Map<string, number>();
    for (const row of [...missed, ...changed, ...recoverLinked, ...retryDelivery])
      items.set(row.id, autoInvestigationPriority(row.urgency, row.priority));
    for (const id of reassess) if (!items.has(id)) items.set(id, 32);
    return [...items];
  });
  if (subjects.length)
    await enqueueWorkItems(
      subjects.map(([subjectKey, priority]) => ({
        kind: WORK_KINDS.AUTO_INVESTIGATION,
        subjectKey,
        priority,
      }))
    );
  return subjects.length;
}
