import 'server-only';

import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { runSerializableTransaction } from '@/lib/db-utils';
import { logger } from '@/lib/logger';
import { applyIncidentLifecycleCommand } from '@/lib/incidents/lifecycle';
import { AppError } from '@/lib/errors';
import { formatInactivityWindow } from '@/lib/incidents/service-hygiene';

const AUTO_RESOLVE_BATCH_SIZE = 100;

type Candidate = { id: string; status: 'OPEN' | 'ACKNOWLEDGED'; minutes: number };

export type AutoResolveOutcome = 'resolved' | 'not_eligible';

/**
 * OPEN/ACKNOWLEDGED incidents on services with auto-resolve on, quiet for the service's window:
 * no alert, note or timeline entry (SLA clock entries excepted, they are not activity) and no
 * runbook execution still in flight. SNOOZED/SUPPRESSED (incl. maintenance-held) never match.
 * Every subquery is a top-1 probe on an (incidentId, createdAt) index; incidents use (serviceId, status).
 */
function inactiveIncidentsSql(now: Date, scope: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    SELECT i.id, i.status::text AS status, s."autoResolveAfterMinutes" AS minutes
    FROM "Service" s
    JOIN "Incident" i ON i."serviceId" = s.id AND i.status IN ('OPEN', 'ACKNOWLEDGED')
    CROSS JOIN LATERAL (
      SELECT (${now}::timestamptz AT TIME ZONE 'UTC') - make_interval(mins => s."autoResolveAfterMinutes") AS cutoff
    ) w
    WHERE s."autoResolveAfterMinutes" IS NOT NULL
      AND i."createdAt" <= w.cutoff
      -- A declared major incident is closed by people, never by a quiet spell.
      AND i."majorDeclaredAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "Alert" a WHERE a."incidentId" = i.id AND a."createdAt" > w.cutoff
      )
      AND NOT EXISTS (
        SELECT 1 FROM "IncidentNote" n WHERE n."incidentId" = i.id AND n."createdAt" > w.cutoff
      )
      AND NOT EXISTS (
        SELECT 1 FROM "IncidentEvent" e
        WHERE e."incidentId" = i.id AND e."createdAt" > w.cutoff
          AND (e.type IS NULL OR e.type NOT IN ('SLA_WARNING', 'SLA_BREACHED'))
      )
      AND NOT EXISTS (
        SELECT 1 FROM "RunbookExecution" r
        WHERE r."incidentId" = i.id
          AND r.status NOT IN ('SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT')
      )
      ${scope}`;
}

/**
 * Re-checks inactivity inside a serializable transaction and resolves with the status it saw as
 * `expectedStatus`, so a note, alert, ack or manual resolve racing the sweep wins.
 */
export async function autoResolveIncidentIfInactive(
  incidentId: string,
  now: Date = new Date()
): Promise<AutoResolveOutcome> {
  return runSerializableTransaction(async tx => {
    const [candidate] = await tx.$queryRaw<Candidate[]>(
      inactiveIncidentsSql(now, Prisma.sql`AND i.id = ${incidentId}`)
    );
    if (!candidate) return 'not_eligible';

    const result = await applyIncidentLifecycleCommand(tx, {
      incidentId,
      command: 'RESOLVE',
      source: 'SYSTEM',
      resolutionKind: 'AUTO_TIMEOUT',
      expectedStatus: candidate.status,
      eventMessage: `Auto-resolved after ${formatInactivityWindow(candidate.minutes)} of inactivity`,
      now,
    });
    return result.changed ? 'resolved' : 'not_eligible';
  });
}

export async function processInactiveIncidentAutoResolve(
  now: Date = new Date()
): Promise<{ resolved: number; candidates: number }> {
  const candidates = await prisma.$queryRaw<Candidate[]>(
    inactiveIncidentsSql(
      now,
      Prisma.sql`ORDER BY i."createdAt" ASC LIMIT ${AUTO_RESOLVE_BATCH_SIZE}`
    )
  );

  let resolved = 0;
  for (const candidate of candidates) {
    try {
      if ((await autoResolveIncidentIfInactive(candidate.id, now)) === 'resolved') resolved += 1;
    } catch (error) {
      // A concurrent lifecycle change is the fence doing its job; anything else is worth a log.
      if (error instanceof AppError && error.code === 'INCIDENT_TRANSITION_CONFLICT') continue;
      logger.error('Failed to auto-resolve inactive incident', {
        component: 'auto-resolve',
        incidentId: candidate.id,
        error,
      });
    }
  }

  return { resolved, candidates: candidates.length };
}
