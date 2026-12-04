import 'server-only';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { addOperationalMetric } from '@/lib/metrics/operational/registry';

/** The lane's job budget for this kind; the investigation concludes this long before it ends. */
export const AUTO_INVESTIGATION_BUDGET_MS = 180_000;
/** A RUNNING or WAITING_LINKED decision older than this outlived any live run. */
export const ABANDONED_AFTER_MS = 2 * AUTO_INVESTIGATION_BUDGET_MS;

type DbClient = Prisma.TransactionClient | typeof prisma;

/** Whether a peer investigation outcome completed with a usable brief (`DONE` or `DONE:*`). */
export function isTerminalCompletedOutcome(outcome: string | null | undefined): boolean {
  return Boolean(outcome && (outcome === 'DONE' || outcome.startsWith('DONE:')));
}

/**
 * Shared SQL lateral predicate matching `reconcileWaitingOrDedupedRun` / `correlatedRun` for finding
 * incidents waiting on an expired, failed, or missing linked incident run.
 */
export function linkedRunRecoveryConditionSql(linkedDeadline: Date): Prisma.Sql {
  return Prisma.sql`
    last."linkedIncidentId" IS NOT NULL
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
    )`;
}

/**
 * A run already concluded (or under way) on a correlated incident in the same group or the storm's
 * parent, recent enough for this rule: its id, so this incident links to it instead of paying again.
 */
export async function correlatedRun(
  incidentId: string,
  windowMinutes: number,
  now: Date,
  client: DbClient = prisma
): Promise<{ status: 'DONE' | 'RUNNING'; incidentId: string } | null> {
  if (windowMinutes <= 0) return null;
  const [members, parent] = await Promise.all([
    client.correlationMember.findMany({
      where: { incidentId, decision: 'ACCEPTED' },
      select: { groupId: true },
      take: 5,
    }),
    client.incidentRelationship.findFirst({
      where: { sourceIncidentId: incidentId, type: 'PARENT_CHILD', decision: 'ACCEPTED' },
      select: { targetIncidentId: true },
    }),
  ]);
  const related = new Set<string>(parent ? [parent.targetIncidentId] : []);
  if (members.length) {
    const peers = await client.correlationMember.findMany({
      where: {
        groupId: { in: members.map(member => member.groupId) },
        decision: 'ACCEPTED',
        incidentId: { not: incidentId },
      },
      select: { incidentId: true },
      take: 50,
    });
    for (const peer of peers) related.add(peer.incidentId);
  }
  if (!related.size) return null;
  const windowStart = new Date(now.getTime() - windowMinutes * 60_000);
  const runningCutoff = new Date(now.getTime() - ABANDONED_AFTER_MS);
  const latestPerPeer = await client.autoInvestigationDecision.findMany({
    where: { incidentId: { in: [...related] } },
    distinct: ['incidentId'],
    orderBy: { createdAt: 'desc' },
    select: { incidentId: true, mode: true, ranDepth: true, outcome: true, createdAt: true },
  });
  const eligible = latestPerPeer.filter(
    row =>
      row.mode === 'ON' &&
      row.ranDepth &&
      ['SUMMARY', 'INVESTIGATE', 'ESCALATING'].includes(row.ranDepth) &&
      row.createdAt >= windowStart
  );
  const doneIds = eligible
    .filter(row => isTerminalCompletedOutcome(row.outcome))
    .map(row => row.incidentId);
  if (doneIds.length) {
    const doneNote = await client.squireProactiveNote.findFirst({
      where: { incidentId: { in: doneIds }, kind: 'INVESTIGATION' },
      select: { incidentId: true },
    });
    if (doneNote) return { status: 'DONE', incidentId: doneNote.incidentId };
  }
  const running = eligible.find(
    row => row.outcome === 'RUNNING' && row.createdAt >= runningCutoff
  );
  return running ? { status: 'RUNNING', incidentId: running.incidentId } : null;
}

/**
 * Re-evaluates a WAITING_LINKED or DEDUPED incident against its linked parent run: transitions cleanly
 * to DEDUPED once the linked investigation finishes, stays waiting while it runs within the deadline,
 * or triggers local recovery when the linked run failed or expired.
 */
export async function reconcileWaitingOrDedupedRun(
  previous: {
    id: string;
    outcome: string;
    depth: string;
    linkedIncidentId: string | null;
    createdAt: Date;
  } | null,
  options: { now: Date; force?: boolean; reopened: boolean },
  client: DbClient = prisma
): Promise<'deduped' | 'waiting' | 'recover' | 'none'> {
  if (
    !previous ||
    (previous.outcome !== 'WAITING_LINKED' && previous.outcome !== 'DEDUPED') ||
    !previous.linkedIncidentId
  ) {
    return 'none';
  }
  const { now, force, reopened } = options;
  const [peerLast, peerNote] = await Promise.all([
    client.autoInvestigationDecision.findFirst({
      where: { incidentId: previous.linkedIncidentId },
      orderBy: { createdAt: 'desc' },
      select: { outcome: true, createdAt: true },
    }),
    client.squireProactiveNote.findUnique({
      where: {
        incidentId_kind: { incidentId: previous.linkedIncidentId, kind: 'INVESTIGATION' },
      },
      select: { incidentId: true },
    }),
  ]);
  const peerDone = Boolean(peerNote && isTerminalCompletedOutcome(peerLast?.outcome));
  const peerRunning =
    peerLast?.outcome === 'RUNNING' &&
    now.getTime() - peerLast.createdAt.getTime() <= ABANDONED_AFTER_MS &&
    now.getTime() - previous.createdAt.getTime() <= ABANDONED_AFTER_MS;

  if (previous.outcome === 'WAITING_LINKED') {
    if (peerDone && !force && !reopened) {
      await client.autoInvestigationDecision.update({
        where: { id: previous.id },
        data: { outcome: 'DEDUPED', completedAt: now },
      });
      try {
        addOperationalMetric('opsknight_squire_auto_investigations_total', 1, {
          mode: 'ON',
          depth: previous.depth,
          outcome: 'DEDUPED',
        });
      } catch {
        // Metrics never break the lane.
      }
      return 'deduped';
    }
    if (peerRunning && !force && !reopened) {
      return 'waiting';
    }
    return 'recover';
  }
  return !peerDone && !peerRunning ? 'recover' : 'none';
}
