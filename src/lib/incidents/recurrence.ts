import 'server-only';

import type { Prisma } from '@prisma/client';
import { INTELLIGENCE_ENGINE_VERSION } from '@/lib/intelligence/contract';
import { incidentRef } from '@/lib/intelligence/incident-ux/explain';

/** A new incident on the same service and dedup key within this long of a resolve is linked as its recurrence. */
export const RECURRENCE_LINK_WINDOW_MS = 24 * 60 * 60 * 1000;

/** SLA pause reasons of incidents held by a maintenance window or noise/flap suppression. */
const HELD_PAUSE_REASONS = [
  'maintenance-window',
  'noise-control-suppression',
  'flapping-suppression',
];

export type RecurrenceCandidate = { id: string; title: string; resolvedAt: Date | null };

/**
 * The most recently resolved incident on this service and dedup identity resolved in [`since`, `before`),
 * for a recurrence link or an auto-reopen. `before` is the triggering event's time: an incident resolved
 * after the event was received (a queued event processed late) did not recur, the event predates it. Incidents that were ever maintenance-held or suppressed by noise/flap controls
 * never qualify: they paged nobody, so a new alert must not revive or reference them.
 */
export function findRecurrenceCandidate(
  tx: Prisma.TransactionClient,
  input: {
    serviceId: string;
    dedupKeys: string[];
    since: Date;
    before: Date;
    excludeIncidentId?: string;
  }
): Promise<RecurrenceCandidate | null> {
  return tx.incident.findFirst({
    where: {
      serviceId: input.serviceId,
      dedupKey: { in: input.dedupKeys },
      status: 'RESOLVED',
      resolvedAt: { gte: input.since, lt: input.before },
      maintenanceWindowId: null,
      slaPauses: { none: { reason: { in: HELD_PAUSE_REASONS } } },
      ...(input.excludeIncidentId ? { id: { not: input.excludeIncidentId } } : {}),
    },
    orderBy: [{ resolvedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, title: true, resolvedAt: true },
  });
}

function quoted(title: string): string {
  return `“${title.length > 120 ? `${title.slice(0, 119)}…` : title}”`;
}

/**
 * Links a newly created incident to the resolved one it repeats (RECURRENCE, new -> previous) with a
 * timeline entry on both. Idempotent: a second call for the same pair writes nothing.
 */
export async function linkRecurrence(
  tx: Prisma.TransactionClient,
  input: {
    incident: { id: string; title: string };
    previous: RecurrenceCandidate;
    dedupKey: string;
  }
): Promise<boolean> {
  const created = await tx.incidentRelationship.createManyAndReturn({
    data: [
      {
        sourceIncidentId: input.incident.id,
        targetIncidentId: input.previous.id,
        type: 'RECURRENCE',
        origin: 'RULE',
        decision: 'ACCEPTED',
        score: 1,
        evidence: {
          kind: 'recurrence',
          dedupKey: input.dedupKey,
          previousResolvedAt: input.previous.resolvedAt?.toISOString() ?? null,
        },
        engineVersion: INTELLIGENCE_ENGINE_VERSION,
      },
    ],
    skipDuplicates: true,
    select: { id: true },
  });
  if (!created[0]) return false;
  await tx.incidentRelationshipEvent.create({
    data: {
      relationshipId: created[0].id,
      toDecision: 'ACCEPTED',
      actorType: 'SYSTEM',
      reasonCode: 'RECURRENCE_LINKED',
    },
  });
  await tx.incidentEvent.createMany({
    data: [
      {
        incidentId: input.incident.id,
        message: `Recurrence of ${quoted(input.previous.title)} (${incidentRef(input.previous.id)}), resolved earlier on the same alert.`,
      },
      {
        incidentId: input.previous.id,
        message: `Recurred as ${quoted(input.incident.title)} (${incidentRef(input.incident.id)}).`,
      },
    ],
  });
  return true;
}

/** For the incident page: the incident this one recurs, and the latest recurrences of this one. */
export async function loadRecurrenceLinks(
  db: Prisma.TransactionClient,
  incidentId: string,
  readable: Prisma.IncidentWhereInput
) {
  const [recurrenceOf, recurredAs] = await Promise.all([
    db.incidentRelationship.findFirst({
      where: { sourceIncidentId: incidentId, type: 'RECURRENCE', target: readable },
      orderBy: { createdAt: 'desc' },
      select: { target: { select: { id: true, title: true } } },
    }),
    db.incidentRelationship.findMany({
      where: { targetIncidentId: incidentId, type: 'RECURRENCE', source: readable },
      orderBy: { createdAt: 'desc' },
      take: 3,
      select: { source: { select: { id: true, title: true } } },
    }),
  ]);
  return {
    recurrenceOf: recurrenceOf?.target ?? null,
    recurredAs: recurredAs.map(link => link.source),
  };
}
